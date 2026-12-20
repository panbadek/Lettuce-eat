import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';

const PNG = 'data:image/png;base64,iVBORw0KGkgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function fakeOpenRouter() {
  const calls = [];
  let polls = 0;
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/api/v1/videos/models')) return json({ data: [
      { id: 'alibaba/happywan', name: 'Alibaba: HappyWan', supported_durations: [2, 5], supported_aspect_ratios: ['9:16'], supported_frame_images: ['first_frame'] },
      { id: 'x/no-frames', supported_frame_images: [] },
    ] });
    if (url.endsWith('/api/v1/videos') && init.method === 'POST') return json({ id: 'or1', polling_url: 'https://openrouter.ai/api/v1/videos/or1', status: 'pending' }, 202);
    if (url.endsWith('/videos/or1')) return json(++polls < 2 ? { status: 'in_progress' } : { status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/or1/content'] });
    if (url.endsWith('/content')) return new Response(new Uint8Array([1, 2, 3]));
    return json({ error: 'nie' }, 404);
  };
  return { calls, fetchImpl };
}

async function start(opts) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'filmai-'));
  const server = createApp({ apiKey: 'k', dataDir, ...opts }).listen(0);
  await new Promise((r) => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('pełny przebieg: zdjęcie → zadanie → gotowe MP4', async () => {
  const or = fakeOpenRouter();
  const { server, base } = await start({ fetchImpl: or.fetchImpl });
  try {
    const models = await (await fetch(base + '/api/models')).json();
    assert.deepEqual(models.models.map((m) => m.id), ['alibaba/happywan']);

    const r = await fetch(base + '/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: PNG, prompt: 'Przelot dronem', duration: 5, aspect_ratio: '9:16' }) });
    assert.equal(r.status, 201);
    const job = await r.json();
    const sent = JSON.parse(or.calls.find((c) => c.init.method === 'POST').init.body);
    assert.equal(sent.model, 'alibaba/happywan');
    assert.equal(sent.frame_images[0].image_url.url, PNG);
    assert.equal(sent.frame_images[0].frame_type, 'first_frame');
    assert.equal(sent.duration, 5);

    assert.equal((await (await fetch(`${base}/api/jobs/${job.id}`)).json()).status, 'in_progress');
    const done = await (await fetch(`${base}/api/jobs/${job.id}`)).json();
    assert.equal(done.status, 'completed');
    const mp4 = await fetch(base + done.videoUrl);
    assert.deepEqual([...new Uint8Array(await mp4.arrayBuffer())], [1, 2, 3]);
    assert.ok(or.calls.every((c) => c.url.includes('/models') || c.init.headers.Authorization === 'Bearer k'));
    assert.equal((await (await fetch(base + '/api/jobs')).json()).length, 1);
  } finally { server.close(); }
});

test('odrzuca złe dane i brak klucza', async () => {
  const or = fakeOpenRouter();
  const { server, base } = await start({ fetchImpl: or.fetchImpl });
  const post = (b, url = base) => fetch(url + '/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    assert.equal((await post({ prompt: 'x' })).status, 400);
    assert.equal((await post({ image: 'data:text/html;base64,AAAA', prompt: 'x' })).status, 400);
    assert.equal((await post({ image: PNG, prompt: '  ' })).status, 400);
  } finally { server.close(); }
  const noKey = await start({ fetchImpl: or.fetchImpl, apiKey: '' });
  try { assert.equal((await post({ image: PNG, prompt: 'x' }, noKey.base)).status, 500); } finally { noKey.server.close(); }
});
