// Participant self-recording page.
const $ = (s) => document.querySelector(s);
const KEY = location.pathname.split('/').filter(Boolean).pop();
const STORE = `r-study-session-${KEY}`;
const MAX_SECONDS = 7;

const st = { cfg: null, token: null, code: null, plan: [], index: 0, stream: null, recorder: null, chunks: [], blob: null, timer: 0 };

function store(obj) {
  try { localStorage.setItem(STORE, JSON.stringify(obj)); } catch (e) { /* private mode: no resume */ }
}
function load() {
  try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return null; }
}

function show(step) {
  document.querySelectorAll('.step').forEach((s) => s.classList.toggle('hidden', s.id !== `step-${step}`));
  window.scrollTo(0, 0);
}

function msg(el, text, ok = true) {
  el.textContent = text;
  el.className = `msg ${ok ? 'ok' : 'err'}`;
}

async function api(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), ...(st.token ? { 'x-session': st.token } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ----- Step 1 -> 2
$('#to-questions').addEventListener('click', () => {
  if (!$('#consent').checked) return alertBox('Please tick the consent box to continue.');
  show('questions');
});

function alertBox(text) {
  const p = document.createElement('p');
  p.className = 'msg err';
  p.textContent = text;
  const card = document.querySelector('.step:not(.hidden)');
  card.querySelectorAll('.msg.err.tmp').forEach((n) => n.remove());
  p.classList.add('tmp');
  card.appendChild(p);
}

document.querySelectorAll('input[name="role"]').forEach((r) =>
  r.addEventListener('change', () => $('#learner-fields').classList.toggle('hidden', r.value !== 'learner' || !r.checked))
);

// ----- Step 2 -> register -> 3
$('#to-mic').addEventListener('click', async () => {
  const role = document.querySelector('input[name="role"]:checked')?.value;
  if (!role) return msg($('#q-msg'), 'Please choose one option. · Выберите вариант.', false);
  const name = $('#name').value.trim();
  if (!name) return msg($('#q-msg'), 'Please enter your name. · Введите имя.', false);
  const body = { key: KEY, consent: true, role, name };
  if (role === 'learner') {
    Object.assign(body, {
      home_language: $('#home_language').value,
      afrikaans_level: $('#afrikaans_level').value,
      stage: $('#stage').value,
      months_russian: $('#months_russian').value,
      years_in_russia: $('#years_in_russia').value,
    });
    if (!body.home_language || !body.afrikaans_level || !body.stage) return msg($('#q-msg'), 'Please answer the first three questions.', false);
  }
  try {
    $('#to-mic').disabled = true;
    const r = await api('/api/p/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    st.token = r.token;
    st.code = r.code;
    store({ token: r.token, code: r.code });
    await loadPlan();
    show('mic');
  } catch (err) {
    $('#to-mic').disabled = false;
    msg($('#q-msg'), err.message, false);
  }
});

// ----- Step 3: microphone
function meter(el) {
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(st.stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  let peakSeen = 0;
  const tick = () => {
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    peakSeen = Math.max(peakSeen, peak);
    document.querySelectorAll('#mic-level, #rec-level').forEach((m) => {
      m.style.width = `${Math.min(100, peak * 140)}%`;
      m.style.background = peak > 0.95 ? 'var(--err)' : 'var(--ok)';
    });
    if (peakSeen > 0.05) $('#to-record').disabled = false;
    requestAnimationFrame(tick);
  };
  tick();
}

$('#mic-start').addEventListener('click', async () => {
  try {
    st.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    meter();
    $('#mic-start').disabled = true;
    msg($('#mic-msg'), 'Microphone on. Say something. · Микрофон включён.');
  } catch (err) {
    msg($('#mic-msg'), 'The microphone is blocked. Allow it in your browser settings and try again. · Разрешите доступ к микрофону.', false);
  }
});

$('#to-record').addEventListener('click', () => {
  show('record');
  showItem();
});

// ----- Step 4: recording
async function loadPlan() {
  const r = await api('/api/p/plan');
  st.code = r.code;
  st.plan = r.plan;
  const first = st.plan.findIndex((i) => !i.recorded);
  st.index = first === -1 ? 0 : first;
  $('#restart').classList.remove('hidden');
  return first === -1;
}

function showItem() {
  const item = st.plan[st.index];
  const c = st.cfg.carriers[item.lang];
  $('#item-lang').textContent = item.lang === 'ru' ? 'Russian · по-русски' : 'Afrikaans';
  $('#item-before').textContent = c.before;
  $('#item-word').textContent = item.word;
  $('#item-after').textContent = c.after;
  const done = st.plan.filter((i) => i.recorded).length;
  $('#code-pill').textContent = `Your code: ${st.code}`;
  $('#progress-pill').textContent = `${done} / ${st.plan.length}`;
  $('#progress-bar').style.width = `${(100 * done) / st.plan.length}%`;
  st.blob = null;
  setButtons('idle');
  $('#rec-msg').textContent = '';
}

function setButtons(state) {
  const rec = $('#rec-btn');
  rec.classList.toggle('on', state === 'recording');
  rec.textContent = state === 'recording' ? '■ Stop · Стоп' : '● Record · Запись';
  rec.disabled = state === 'saving';
  $('#listen').disabled = state !== 'recorded';
  $('#again').disabled = state !== 'recorded';
  $('#save').disabled = state !== 'recorded';
}

function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return opts.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

function startRecording() {
  const mime = pickMime();
  st.chunks = [];
  st.recorder = new MediaRecorder(st.stream, mime ? { mimeType: mime } : undefined);
  st.recorder.ondataavailable = (e) => e.data.size && st.chunks.push(e.data);
  st.recorder.onstop = () => {
    clearTimeout(st.timer);
    st.blob = new Blob(st.chunks, { type: st.recorder.mimeType || mime || 'audio/webm' });
    setButtons('recorded');
    msg($('#rec-msg'), 'Listen if you like, then press "Save & next". · Прослушайте и нажмите «Далее».');
  };
  st.recorder.start();
  setButtons('recording');
  msg($('#rec-msg'), 'Recording… · Идёт запись…');
  st.timer = setTimeout(stopRecording, MAX_SECONDS * 1000);
}

function stopRecording() {
  if (st.recorder && st.recorder.state === 'recording') st.recorder.stop();
}

$('#rec-btn').addEventListener('click', () => {
  if (!st.stream) return msg($('#rec-msg'), 'Microphone is off. Reload the page.', false);
  if (st.recorder && st.recorder.state === 'recording') stopRecording();
  else startRecording();
});

$('#listen').addEventListener('click', () => st.blob && new Audio(URL.createObjectURL(st.blob)).play());
$('#again').addEventListener('click', () => startRecording());

$('#save').addEventListener('click', async () => {
  const item = st.plan[st.index];
  const fd = new FormData();
  fd.append('word_id', item.id);
  fd.append('repetition', item.repetition);
  fd.append('audio', st.blob, 'token');
  setButtons('saving');
  try {
    await api('/api/p/tokens', { method: 'POST', body: fd });
    item.recorded = true;
    const next = st.plan.findIndex((i) => !i.recorded);
    if (next === -1) return finish();
    st.index = next;
    showItem();
  } catch (err) {
    setButtons('recorded');
    msg($('#rec-msg'), `Not saved: ${err.message}. Check your connection and press Save again.`, false);
  }
});

function finish() {
  $('#done-code').textContent = st.code;
  $('#done-code-ru').textContent = st.code;
  show('done');
  if (st.stream) st.stream.getTracks().forEach((t) => t.stop());
}

$('#restart').addEventListener('click', () => {
  if (!window.confirm('Start again as a new participant on this device?')) return;
  try { localStorage.removeItem(STORE); } catch (e) { /* ignore */ }
  location.reload();
});

// ----- Start: resume an unfinished session on this device
(async function init() {
  st.cfg = await api('/api/p/config');
  const saved = load();
  if (saved && saved.token) {
    st.token = saved.token;
    try {
      const allDone = await loadPlan();
      if (allDone) return finish();
      show('mic');
      msg($('#mic-msg'), `Welcome back, ${st.code}. Turn on the microphone to continue. · С возвращением!`);
    } catch (err) {
      st.token = null;
      try { localStorage.removeItem(STORE); } catch (e) { /* ignore */ }
    }
  }
})();
