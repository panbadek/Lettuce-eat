// FilmAI – zdjęcie + opis → wideo AI (OpenRouter Video API, domyślnie model Happy Wan).
import express from 'express';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const FINISHED = new Set(['completed', 'failed', 'cancelled', 'expired']);

export function createApp({
  apiKey = process.env.OPENROUTER_API_KEY,
  apiOrigin = process.env.OPENROUTER_API_ORIGIN || 'https://openrouter.ai',
  defaultModel = process.env.FILMAI_MODEL || 'alibaba/happywan',
  dataDir = process.env.FILMAI_DATA_DIR || path.join(here, 'data'),
  fetchImpl = globalThis.fetch,
} = {}) {
  const app = express();
  const videosDir = path.join(dataDir, 'videos');
  const jobsFile = path.join(dataDir, 'jobs.json');
  let jobs = null; // wczytywane leniwie
  let modelsCache = null;

  const orFetch = (url, init = {}) =>
    fetchImpl(url.startsWith('http') ? url : apiOrigin + url, {
      ...init,
      redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, ...(init.headers || {}) },
    });

  async function loadJobs() {
    if (jobs) return jobs;
    await mkdir(videosDir, { recursive: true });
    jobs = existsSync(jobsFile) ? JSON.parse(await readFile(jobsFile, 'utf8')) : [];
    return jobs;
  }
  async function saveJobs() {
    const tmp = jobsFile + '.tmp';
    await writeFile(tmp, JSON.stringify(jobs, null, 2));
    await rename(tmp, jobsFile);
  }
  const publicJob = (j) => ({
    id: j.id, status: j.status, prompt: j.prompt, model: j.model, duration: j.duration,
    aspect_ratio: j.aspect_ratio, createdAt: j.createdAt, error: j.error || null,
    thumb: j.thumb, videoUrl: j.status === 'completed' && j.file ? `/videos/${j.id}.mp4` : null,
  });

  async function refresh(job) {
    if (FINISHED.has(job.status) && (job.status !== 'completed' || job.file)) return job;
    if (job.status !== 'completed') {
      const r = await orFetch(job.pollingUrl);
      if (!r.ok) throw new Error(`OpenRouter ${r.status}: ${await r.text()}`);
      const s = await r.json();
      job.status = s.status;
      job.error = s.error ? String(s.error.message || s.error) : null;
      job.outputUrl = s.unsigned_urls?.[0] || null;
    }
    if (job.status === 'completed' && !job.file) {
      if (!job.outputUrl) throw new Error('Brak adresu gotowego wideo');
      const v = await orFetch(job.outputUrl);
      if (!v.ok) throw new Error(`Pobieranie wideo: ${v.status}`);
      await writeFile(path.join(videosDir, `${job.id}.mp4`), Buffer.from(await v.arrayBuffer()));
      job.file = `${job.id}.mp4`;
    }
    await saveJobs();
    return job;
  }

  app.use(express.json({ limit: '16mb' }));
  app.use(express.static(path.join(here, 'public')));
  app.use('/videos', express.static(videosDir));

  app.get('/api/config', (_req, res) => res.json({ hasKey: Boolean(apiKey), defaultModel }));

  app.get('/api/models', async (_req, res) => {
    try {
      if (!modelsCache || Date.now() - modelsCache.at > 10 * 60_000) {
        const r = await fetchImpl(`${apiOrigin}/api/v1/videos/models`);
        if (!r.ok) throw new Error(`OpenRouter ${r.status}`);
        const { data } = await r.json();
        const list = data
          .filter((m) => m.supported_frame_images?.includes('first_frame'))
          .map((m) => ({
            id: m.id, name: m.name || m.id,
            durations: (m.supported_durations || []).filter((d) => d > 0).sort((a, b) => a - b),
            aspect_ratios: m.supported_aspect_ratios || [],
            resolutions: m.supported_resolutions || [],
          }));
        modelsCache = { at: Date.now(), list };
      }
      res.json({ defaultModel, models: modelsCache.list });
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  app.get('/api/jobs', async (_req, res) => {
    const all = await loadJobs();
    res.json(all.slice().reverse().map(publicJob));
  });

  app.get('/api/jobs/:id', async (req, res) => {
    const job = (await loadJobs()).find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'Nie ma takiego zadania' });
    try {
      res.json(publicJob(await refresh(job)));
    } catch (e) {
      res.json({ ...publicJob(job), pollError: e.message });
    }
  });

  app.post('/api/generate', async (req, res) => {
    if (!apiKey) return res.status(500).json({ error: 'Brak OPENROUTER_API_KEY na serwerze' });
    const { image, prompt, model = defaultModel, duration, aspect_ratio, resolution } = req.body || {};
    const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
    if (!m) return res.status(400).json({ error: 'Dodaj zdjęcie (PNG, JPG lub WebP)' });
    if (Buffer.byteLength(m[2], 'base64') > MAX_IMAGE_BYTES) {
      return res.status(400).json({ error: 'Zdjęcie jest większe niż 10 MB' });
    }
    const text = String(prompt || '').trim();
    if (!text || text.length > 2000) return res.status(400).json({ error: 'Opisz ruch (1–2000 znaków)' });

    const body = {
      model, prompt: text,
      frame_images: [{ type: 'image_url', image_url: { url: image }, frame_type: 'first_frame' }],
    };
    if (duration) body.duration = Number(duration);
    if (aspect_ratio) body.aspect_ratio = aspect_ratio;
    if (resolution) body.resolution = resolution;

    try {
      const r = await orFetch('/api/v1/videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) return res.status(r.status).json({ error: out.error?.message || `OpenRouter ${r.status}` });
      await loadJobs();
      const job = {
        id: randomUUID(), orId: out.id, pollingUrl: out.polling_url || `/api/v1/videos/${out.id}`,
        status: out.status || 'pending', prompt: text, model, duration: body.duration,
        aspect_ratio, createdAt: new Date().toISOString(), thumb: /^data:image\/jpeg;base64,/.test(req.body.thumb || '') && req.body.thumb.length < 300_000 ? req.body.thumb : null,
      };
      jobs.push(job);
      await saveJobs();
      res.status(201).json(publicJob(job));
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3100;
  createApp().listen(port, () => console.log(`FilmAI: http://localhost:${port}`));
}
