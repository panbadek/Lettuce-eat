const $ = (id) => document.getElementById(id);
const STATUS = {
  pending: '⏳ W kolejce…', queued: '⏳ W kolejce…', in_progress: '🎬 Generuję wideo…',
  processing: '🎬 Generuję wideo…', completed: '✅ Gotowe!', failed: '❌ Nie udało się',
  cancelled: '❌ Anulowano', expired: '❌ Wygasło',
};
const DONE = ['completed', 'failed', 'cancelled', 'expired'];
let image = null, thumb = null, models = [], pollTimer = null;

async function api(url, init) {
  const r = await fetch(url, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Błąd ${r.status}`);
  return data;
}

function fill(select, values, label, preferred) {
  select.innerHTML = values.map((v) => `<option value="${v}">${label(v)}</option>`).join('');
  if (values.includes(preferred)) select.value = preferred;
}

function onModel() {
  const m = models.find((x) => x.id === $('model').value);
  if (!m) return;
  fill($('duration'), m.durations, (d) => `${d} s`, 5);
  fill($('aspect'), m.aspect_ratios, (a) => a, '9:16');
  $('modelTag').textContent = m.name.replace(/^.*?:\s*/, '');
}

async function init() {
  const cfg = await api('/api/config');
  $('noKey').hidden = cfg.hasKey;
  try {
    const { defaultModel, models: list } = await api('/api/models');
    models = list;
    fill($('model'), list.map((m) => m.id), (id) => list.find((m) => m.id === id).name, defaultModel);
    onModel();
  } catch (e) {
    $('err').textContent = 'Nie mogę pobrać listy modeli: ' + e.message;
  }
  loadHistory();
}

function readImage(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return void ($('err').textContent = 'To musi być PNG, JPG albo WebP');
  if (file.size > 10 * 1024 * 1024) return void ($('err').textContent = 'Zdjęcie jest większe niż 10 MB');
  $('err').textContent = '';
  const reader = new FileReader();
  reader.onload = () => {
    image = reader.result;
    $('preview').src = image;
    $('preview').hidden = false;
    $('dropText').hidden = true;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const s = 240 / Math.max(img.width, img.height);
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      thumb = c.toDataURL('image/jpeg', 0.7);
    };
    img.src = image;
  };
  reader.readAsDataURL(file);
}

$('file').addEventListener('change', (e) => readImage(e.target.files[0]));
$('drop').addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over'); });
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('over'));
$('drop').addEventListener('drop', (e) => {
  e.preventDefault(); $('drop').classList.remove('over'); readImage(e.dataTransfer.files[0]);
});
$('model').addEventListener('change', onModel);

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!image) return void ($('err').textContent = 'Najpierw dodaj zdjęcie');
  $('err').textContent = '';
  $('go').disabled = true;
  try {
    const job = await api('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image, thumb, prompt: $('prompt').value, model: $('model').value,
        duration: $('duration').value, aspect_ratio: $('aspect').value,
      }),
    });
    show(job);
    poll(job.id);
    loadHistory();
  } catch (err) {
    $('err').textContent = err.message;
  } finally {
    $('go').disabled = false;
  }
});

function show(job) {
  $('current').hidden = false;
  $('status').textContent = (STATUS[job.status] || job.status) + (job.error ? ` – ${job.error}` : '');
  $('status').classList.toggle('busy', !DONE.includes(job.status));
  const ready = Boolean(job.videoUrl);
  $('player').hidden = !ready;
  $('download').hidden = !ready;
  if (ready && !$('player').src.endsWith(job.videoUrl)) {
    $('player').src = job.videoUrl;
    $('download').href = job.videoUrl;
    $('player').play().catch(() => {});
  }
}

function poll(id) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    try {
      const job = await api(`/api/jobs/${id}`);
      show(job);
      if (!DONE.includes(job.status) || (job.status === 'completed' && !job.videoUrl)) return poll(id);
      loadHistory();
    } catch { poll(id); }
  }, 5000);
}

async function loadHistory() {
  const list = await api('/api/jobs').catch(() => []);
  $('history').innerHTML = list.length ? '' : '<li class="empty">Jeszcze nic – wygeneruj pierwszy film.</li>';
  for (const j of list) {
    const li = document.createElement('li');
    const media = j.videoUrl
      ? Object.assign(document.createElement('video'), { src: j.videoUrl, muted: true, loop: true, playsInline: true, poster: j.thumb || '' })
      : Object.assign(document.createElement('img'), { src: j.thumb || 'icon.svg', alt: '' });
    if (j.videoUrl) { li.onmouseenter = () => media.play(); li.onmouseleave = () => media.pause(); }
    li.append(media);
    const p = document.createElement('p');
    p.textContent = j.prompt;
    const s = document.createElement('small');
    s.textContent = STATUS[j.status] || j.status;
    li.append(p, s);
    li.onclick = () => { show(j); if (!DONE.includes(j.status)) poll(j.id); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    $('history').append(li);
    if (!DONE.includes(j.status)) poll(j.id);
  }
}

init();
