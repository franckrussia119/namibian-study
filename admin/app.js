// Front end for the [р] study app (no build step).
let CFG = null;
const isDemo = () => document.querySelector('#dataset').value === '1';
const demoQ = (sep = '&') => (isDemo() ? `${sep}demo=1` : '');

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 1) => (v === null || v === undefined ? '—' : Number(v).toFixed(d));

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function showMsg(el, text, ok = true) {
  el.textContent = text;
  el.className = `msg ${ok ? 'ok' : 'err'}`;
}

// ---------- Navigation ----------
document.querySelectorAll('nav button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${btn.dataset.view}`));
    if (btn.dataset.view === 'record') loadRecordParticipants();
    if (btn.dataset.view === 'results') loadResults();
  });
});

// ---------- Participants ----------
async function loadParticipants() {
  const rows = await api(`/api/participants${demoQ('?')}`);
  $('#participant-table tbody').innerHTML = rows
    .map(
      (p) => `<tr>
        <td><strong>${esc(p.id)}</strong></td><td>${esc(p.display_name)}</td><td>${esc(CFG.groups[p.group_code])}</td><td>${esc(CFG.stages[p.stage])}</td>
        <td>${esc(p.home_language)}</td><td>${esc(p.afrikaans_level)}</td>
        <td class="num">${esc(p.months_russian)}</td><td class="num">${esc(p.years_in_russia)}</td>
        <td>${esc({ link: 'Link', admin: 'In person', demo: 'DEMO' }[p.source] || p.source)}</td>
        <td class="num">${p.recorded} / ${p.planned}</td>
        <td><button class="danger" data-del="${esc(p.id)}">Delete</button></td></tr>`
    )
    .join('');
  return rows;
}

$('#participant-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  body.consent = fd.get('consent') === 'on';
  try {
    const r = await api('/api/participants', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    showMsg($('#participant-msg'), `Saved ${r.id}.`);
    e.target.reset();
    loadParticipants();
  } catch (err) {
    showMsg($('#participant-msg'), err.message, false);
  }
});

$('#participant-table').addEventListener('click', async (e) => {
  const id = e.target.dataset.del;
  if (!id) return;
  if (!window.confirm(`Delete ${id} and all of their recordings and ratings? This cannot be undone.`)) return;
  await api(`/api/participants/${encodeURIComponent(id)}`, { method: 'DELETE' });
  loadParticipants();
});

// ---------- Recording ----------
const rec = { plan: [], index: 0, stream: null, recorder: null, chunks: [], blob: null, mime: '', meterRaf: 0 };

async function loadRecordParticipants() {
  const rows = await api('/api/participants');
  const sel = $('#rec-participant');
  const current = sel.value;
  sel.innerHTML = '<option value="">— choose —</option>' + rows.map((p) => `<option value="${esc(p.id)}">${esc(p.id)} (${p.recorded}/${p.planned})</option>`).join('');
  if (current) sel.value = current;
}

$('#rec-participant').addEventListener('change', async (e) => {
  if (!e.target.value) return $('#rec-card').classList.add('hidden');
  rec.plan = await api(`/api/participants/${encodeURIComponent(e.target.value)}/plan`);
  const firstOpen = rec.plan.findIndex((i) => !i.recorded);
  rec.index = firstOpen === -1 ? 0 : firstOpen;
  $('#rec-card').classList.remove('hidden');
  showItem();
});

function showItem() {
  const item = rec.plan[rec.index];
  if (!item) return;
  const carrier = CFG.carriers[item.lang];
  $('#rec-lang').textContent = item.lang === 'ru' ? 'Russian' : 'Afrikaans (baseline)';
  $('#rec-before').textContent = carrier.before;
  $('#rec-word').textContent = item.word;
  $('#rec-after').textContent = carrier.after;
  $('#rec-meta').textContent = `Repetition ${item.repetition} · ${CFG.positions[item.position]} · ${item.rType === 'af' ? 'Afrikaans /r/' : item.rType === 'hard' ? 'hard [р]' : "soft [р']"}${item.recorded ? ' · already recorded (recording again replaces it)' : ''}`;
  const done = rec.plan.filter((i) => i.recorded).length;
  $('#rec-progress').textContent = `Item ${rec.index + 1} of ${rec.plan.length} · ${done} saved`;
  rec.blob = null;
  $('#rec-play').disabled = true;
  $('#rec-save').disabled = true;
  $('#rec-msg').textContent = '';
  $('#rec-list').innerHTML = rec.plan
    .map((i, n) => `<span data-i="${n}" class="${i.recorded ? 'done' : ''} ${n === rec.index ? 'current' : ''}">${esc(i.word)}·${i.repetition}</span>`)
    .join('');
}

$('#rec-list').addEventListener('click', (e) => {
  if (e.target.dataset.i === undefined) return;
  rec.index = Number(e.target.dataset.i);
  showItem();
});

async function ensureMic() {
  if (rec.stream) return;
  // Processing switched off so the signal is suitable for phonetic analysis.
  rec.stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(rec.stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const tick = () => {
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    $('#rec-level').style.width = `${Math.min(100, peak * 140)}%`;
    $('#rec-level').style.background = peak > 0.95 ? 'var(--err)' : 'var(--ok)';
    rec.meterRaf = requestAnimationFrame(tick);
  };
  tick();
}

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return options.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

$('#rec-start').addEventListener('click', async () => {
  try {
    await ensureMic();
  } catch (err) {
    return showMsg($('#rec-msg'), 'Microphone not available. Allow microphone access (the site must use HTTPS).', false);
  }
  rec.mime = pickMime();
  rec.chunks = [];
  rec.recorder = new MediaRecorder(rec.stream, rec.mime ? { mimeType: rec.mime } : undefined);
  rec.recorder.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.recorder.onstop = () => {
    rec.blob = new Blob(rec.chunks, { type: rec.recorder.mimeType || rec.mime || 'audio/webm' });
    $('#rec-play').disabled = false;
    $('#rec-save').disabled = false;
    showMsg($('#rec-msg'), 'Recorded. Listen, then save.');
  };
  rec.recorder.start();
  $('#rec-start').disabled = true;
  $('#rec-stop').disabled = false;
  showMsg($('#rec-msg'), 'Recording…');
});

$('#rec-stop').addEventListener('click', () => {
  if (rec.recorder && rec.recorder.state === 'recording') rec.recorder.stop();
  $('#rec-start').disabled = false;
  $('#rec-stop').disabled = true;
});

$('#rec-play').addEventListener('click', () => {
  if (rec.blob) new Audio(URL.createObjectURL(rec.blob)).play();
});

$('#rec-save').addEventListener('click', async () => {
  const item = rec.plan[rec.index];
  const fd = new FormData();
  fd.append('participant_id', $('#rec-participant').value);
  fd.append('word_id', item.id);
  fd.append('repetition', item.repetition);
  fd.append('audio', rec.blob, 'token');
  try {
    $('#rec-save').disabled = true;
    await api('/api/tokens', { method: 'POST', body: fd });
    item.recorded = true;
    const next = rec.plan.findIndex((i, n) => n > rec.index && !i.recorded);
    if (next === -1 && rec.plan.every((i) => i.recorded)) {
      showItem();
      showMsg($('#rec-msg'), 'All items recorded for this participant. Thank you!');
      return;
    }
    rec.index = next === -1 ? rec.plan.findIndex((i) => !i.recorded) : next;
    showItem();
  } catch (err) {
    $('#rec-save').disabled = false;
    showMsg($('#rec-msg'), err.message, false);
  }
});

$('#rec-skip').addEventListener('click', () => {
  rec.index = (rec.index + 1) % rec.plan.length;
  showItem();
});

// ---------- Scoring ----------
const sc = { tokens: [], index: 0, ctx: null, buffer: null, data: null, zoom: 1, scroll: 0, sel: null, dragging: false, source: null, playStart: 0, playOffset: 0, playRate: 1, raf: 0 };

$('#rater').value = localStorage.getItem('rater') || '';

$('#score-load').addEventListener('click', loadTokens);

async function loadTokens() {
  const rater = $('#rater').value.trim();
  if (!rater) return showMsg($('#score-msg'), 'Enter your rater code first.', false);
  try { localStorage.setItem('rater', rater); } catch (e) { /* storage unavailable */ }
  try {
    const all = await api(`/api/scoring?rater=${encodeURIComponent(rater)}${demoQ()}`);
    const rated = all.filter((t) => t.realisation).length;
    sc.tokens = $('#only-unrated').checked ? all.filter((t) => !t.realisation) : all;
    $('#score-progress').textContent = `${isDemo() ? 'DEMO · ' : ''}${rated} of ${all.length} tokens rated by ${rater}`;
    sc.index = 0;
    if (!sc.tokens.length) {
      $('#score-card').classList.add('hidden');
      return showMsg($('#score-msg'), 'Nothing to score.', true);
    }
    $('#score-card').classList.remove('hidden');
    showToken();
  } catch (err) {
    showMsg($('#score-msg'), err.message, false);
  }
}

async function showToken() {
  stopPlayback();
  const t = sc.tokens[sc.index];
  $('#score-number').textContent = `#${t.number}`;
  $('#score-word').textContent = t.word;
  $('#score-meta').textContent = `${t.lang === 'ru' ? 'Russian' : 'Afrikaans'} · ${CFG.positions[t.position]} · ${t.rType === 'af' ? 'Afrikaans /r/' : t.rType === 'hard' ? 'hard [р]' : "soft [р']"} · ${sc.index + 1} of ${sc.tokens.length} in this list`;
  const form = $('#rating-form');
  form.reset();
  if (t.realisation) form.querySelector(`input[name="realisation"][value="${t.realisation}"]`).checked = true;
  form.contacts.value = t.contacts ?? '';
  form.duration_ms.value = t.durationMs ?? '';
  form.score.value = t.score ?? '';
  form.notes.value = t.notes ?? '';
  $('#score-msg').textContent = '';
  sc.sel = null;
  sc.zoom = 1;
  sc.scroll = 0;
  $('#zoom').value = 1;
  $('#scroll').value = 0;
  $('#sel-info').textContent = '';
  try {
    sc.ctx = sc.ctx || new AudioContext();
    const res = await fetch(`/api/audio/${t.id}`);
    sc.buffer = await sc.ctx.decodeAudioData(await res.arrayBuffer());
    sc.data = sc.buffer.getChannelData(0);
  } catch (err) {
    sc.buffer = null;
    sc.data = null;
    showMsg($('#score-msg'), 'This browser cannot decode the recording. Download the audio and use Praat.', false);
  }
  drawWave();
}

function view() {
  const dur = sc.buffer ? sc.buffer.duration : 1;
  const visible = dur / sc.zoom;
  const start = (sc.scroll / 1000) * (dur - visible);
  return { dur, visible, start };
}

function drawWave(playhead) {
  const canvas = $('#wave');
  const dpr = window.devicePixelRatio || 1;
  const W = Math.floor(canvas.clientWidth * dpr);
  const H = Math.floor(180 * dpr);
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, W, H);
  if (!sc.data) return;
  const { visible, start } = view();
  const sr = sc.buffer.sampleRate;
  const x = (t) => ((t - start) / visible) * W;
  if (sc.sel) {
    const a = Math.min(sc.sel.a, sc.sel.b);
    const b = Math.max(sc.sel.a, sc.sel.b);
    g.fillStyle = 'rgba(31, 95, 168, 0.15)';
    g.fillRect(x(a), 0, x(b) - x(a), H);
  }
  g.strokeStyle = '#1d2433';
  g.lineWidth = 1;
  g.beginPath();
  const mid = H / 2;
  for (let px = 0; px < W; px += 1) {
    const i0 = Math.floor((start + (px / W) * visible) * sr);
    const i1 = Math.max(i0 + 1, Math.floor((start + ((px + 1) / W) * visible) * sr));
    let lo = 1;
    let hi = -1;
    for (let i = i0; i < i1 && i < sc.data.length; i += 1) {
      const v = sc.data[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi < lo) continue;
    g.moveTo(px + 0.5, mid - hi * mid * 0.95);
    g.lineTo(px + 0.5, mid - lo * mid * 0.95);
  }
  g.stroke();
  // time ticks every 50 ms when zoomed in, else every 250 ms
  const step = visible < 0.6 ? 0.05 : 0.25;
  g.fillStyle = '#5f6b7a';
  g.font = `${11 * dpr}px system-ui`;
  for (let t = Math.ceil(start / step) * step; t < start + visible; t += step) {
    g.fillRect(x(t), H - 6 * dpr, 1, 6 * dpr);
    g.fillText(`${Math.round(t * 1000)}`, x(t) + 2, H - 8 * dpr);
  }
  if (playhead !== undefined) {
    g.fillStyle = '#b3261e';
    g.fillRect(x(playhead), 0, 2 * dpr, H);
  }
}

function timeAt(evt) {
  const rect = $('#wave').getBoundingClientRect();
  const { visible, start, dur } = view();
  return Math.min(dur, Math.max(0, start + ((evt.clientX - rect.left) / rect.width) * visible));
}

$('#wave').addEventListener('pointerdown', (e) => {
  if (!sc.data) return;
  sc.dragging = true;
  sc.sel = { a: timeAt(e), b: timeAt(e) };
  $('#wave').setPointerCapture(e.pointerId);
});
$('#wave').addEventListener('pointermove', (e) => {
  if (!sc.dragging) return;
  sc.sel.b = timeAt(e);
  drawWave();
});
$('#wave').addEventListener('pointerup', () => {
  if (!sc.dragging) return;
  sc.dragging = false;
  const ms = Math.round(Math.abs(sc.sel.b - sc.sel.a) * 1000);
  if (ms < 3) {
    sc.sel = null;
    $('#sel-info').textContent = '';
  } else {
    $('#sel-info').textContent = `Selection: ${ms} ms`;
    $('#rating-form').duration_ms.value = ms;
  }
  drawWave();
});

$('#zoom').addEventListener('input', (e) => { sc.zoom = Number(e.target.value); drawWave(); });
$('#scroll').addEventListener('input', (e) => { sc.scroll = Number(e.target.value); drawWave(); });
window.addEventListener('resize', () => drawWave());

function stopPlayback() {
  if (sc.source) { try { sc.source.stop(); } catch (e) { /* already stopped */ } }
  sc.source = null;
  cancelAnimationFrame(sc.raf);
}

function play(rate, from, to) {
  if (!sc.buffer) return;
  stopPlayback();
  const src = sc.ctx.createBufferSource();
  src.buffer = sc.buffer;
  src.playbackRate.value = rate;
  src.connect(sc.ctx.destination);
  const offset = from || 0;
  const length = (to || sc.buffer.duration) - offset;
  src.start(0, offset, length);
  sc.source = src;
  const t0 = sc.ctx.currentTime;
  const tick = () => {
    const pos = offset + (sc.ctx.currentTime - t0) * rate;
    if (pos >= offset + length) return drawWave();
    drawWave(pos);
    sc.raf = requestAnimationFrame(tick);
  };
  tick();
}

$('#play').addEventListener('click', () => play(1));
$('#play-slow').addEventListener('click', () => play(0.5));
$('#play-sel').addEventListener('click', () => {
  if (!sc.sel) return play(1);
  play(0.5, Math.min(sc.sel.a, sc.sel.b), Math.max(sc.sel.a, sc.sel.b));
});

// Suggested score from realisation and contacts (the rater can change it).
function suggestScore() {
  const form = $('#rating-form');
  const real = form.querySelector('input[name="realisation"]:checked')?.value;
  const contacts = Number(form.contacts.value);
  if (['lateral', 'approximant', 'uvular'].includes(real)) form.score.value = '0';
  else if (real === 'tap') {
    form.score.value = '1';
    if (!form.contacts.value) form.contacts.value = 1;
  } else if (real === 'trill') {
    if (!form.contacts.value) form.contacts.value = 2;
    form.score.value = Number(form.contacts.value) >= 3 ? '3' : '2';
  } else if (real === 'other' && form.contacts.value) {
    form.score.value = String(Math.min(3, Math.max(0, contacts)));
  }
}

$('#rating-form').addEventListener('change', (e) => {
  if (e.target.name === 'realisation' || e.target.name === 'contacts') suggestScore();
});

$('#rating-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const t = sc.tokens[sc.index];
  const body = {
    token_id: t.id,
    rater: $('#rater').value.trim(),
    realisation: form.querySelector('input[name="realisation"]:checked')?.value,
    contacts: form.contacts.value,
    duration_ms: form.duration_ms.value,
    score: form.score.value,
    notes: form.notes.value,
  };
  try {
    await api('/api/ratings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    Object.assign(t, { realisation: body.realisation, contacts: body.contacts, durationMs: body.duration_ms, score: Number(body.score), notes: body.notes });
    if (sc.index < sc.tokens.length - 1) {
      sc.index += 1;
      showToken();
    } else {
      showMsg($('#score-msg'), 'Saved. End of the list.');
    }
  } catch (err) {
    showMsg($('#score-msg'), err.message, false);
  }
});

$('#prev-token').addEventListener('click', () => { if (sc.index > 0) { sc.index -= 1; showToken(); } });
$('#next-token').addEventListener('click', () => { if (sc.index < sc.tokens.length - 1) { sc.index += 1; showToken(); } });

// ---------- Results ----------
function table(headers, rows, numericFrom = 1) {
  return `<table class="data"><thead><tr>${headers.map((h, i) => `<th class="${i >= numericFrom ? 'num' : ''}">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i >= numericFrom ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

async function loadResults(evt) {
  const box = $('#results');
  const r1 = evt ? $('#res-rater').value : '';
  const r2 = evt ? $('#res-rater2').value : '';
  let data;
  try {
    const qs = [r1 && `rater=${encodeURIComponent(r1)}`, r1 && r2 && `rater2=${encodeURIComponent(r2)}`, isDemo() && 'demo=1'].filter(Boolean).join('&');
    data = await api(`/api/results${qs ? `?${qs}` : ''}`);
  } catch (err) {
    box.innerHTML = `<p class="msg err">${esc(err.message)}</p>`;
    return;
  }
  if (data.empty) {
    box.innerHTML = isDemo()
      ? '<p class="hint">No demo data loaded. Use "Load demo data" on the Participants tab.</p>'
      : '<p class="hint">No ratings yet. Record and score some tokens first.</p>';
    return;
  }
  const opts = data.raters.map((r) => `<option value="${esc(r.rater)}">${esc(r.rater)} (${r.n})</option>`).join('');
  $('#res-rater').innerHTML = opts;
  $('#res-rater').value = data.rater;
  const keep2 = r2;
  $('#res-rater2').innerHTML = '<option value="">—</option>' + opts;
  $('#res-rater2').value = keep2;

  const g = (code) => esc(CFG.groups[code]);
  const pc = data.counts.participantsByGroup.map((p) => `${g(p.grp)}: ${p.n}`).join(' · ');
  let html = data.demo ? '<div class="demo-banner">DEMO DATA – fictional values generated to show how the app works. Do not report.</div>' : '';
  html += `<p class="hint">Calculated from the ratings of <strong>${esc(data.rater)}</strong>. Participants – ${pc || 'none'}. Tokens recorded: ${data.counts.tokensRecorded}; rated by ${esc(data.rater)}: ${data.counts.tokensRated}.</p>`;

  html += '<h3>Table 2. Realisations of hard [р] by group (% of tokens)</h3>';
  html += table(
    ['Group', 'Tokens', 'Trill (2+ contacts)', 'Single tap', '[л] or [ɹ]', 'Other', 'Mean score (0–3)'],
    data.table2.map((r) => [r.label, r.n, fmt(r.trill), fmt(r.tap), fmt(r.latAppr), fmt(r.other), fmt(r.meanScore, 2)])
  );
  html += '<p class="note">Percentages are shares of the group\'s rated hard-[р] tokens; each row adds up to 100.</p>';

  html += "<h3>Hard [р] and soft [р'] (mean score)</h3>";
  html += table(
    ['Group', 'Hard: tokens', 'Hard: mean', 'Soft: tokens', 'Soft: mean'],
    data.hardVsSoft.map((r) => [g(r.group), r.hardN, fmt(r.hardMean, 2), r.softN, fmt(r.softMean, 2)])
  );

  html += '<h3>By position: Russian [р]/[р\'] and the Afrikaans baseline</h3>';
  html += table(
    ['Group', 'Position', 'RU tokens', 'RU % trill', 'RU % tap', 'RU mean', 'AF tokens', 'AF % tap', 'AF mean'],
    data.byPosition.map((r) => [g(r.group), esc(CFG.positions[r.position]), r.ru.n, fmt(r.ru.trill), fmt(r.ru.tap), fmt(r.ru.meanScore, 2), r.af.n, fmt(r.af.tap), fmt(r.af.meanScore, 2)]),
    2
  );

  html += '<h3>Learners by stage (hard [р])</h3>';
  html += table(
    ['Stage', 'Participants', 'Tokens', '% trill', '% tap', '% [л]/[ɹ]', 'Mean score'],
    data.byStage.map((r) => [esc(r.label), r.participants, r.n, fmt(r.trill), fmt(r.tap), fmt(r.latAppr), fmt(r.meanScore, 2)])
  );
  html += '<p class="note">With a few participants per stage, read this as a description, not a statistical test.</p>';

  html += '<h3>Per participant: Russian vs own Afrikaans /r/</h3>';
  html += table(
    ['Code', 'Group', 'Stage', 'Hard mean', 'Soft mean', 'Afrikaans mean', '% tap (hard)', '% tap (Afrikaans)'],
    data.perParticipant.map((r) => [esc(r.participant), g(r.group), esc(CFG.stages[r.stage]), fmt(r.hardMean, 2), fmt(r.softMean, 2), fmt(r.afMean, 2), fmt(r.hardTap), fmt(r.afTap)]),
    3
  );

  if (data.kappa) {
    const k = data.kappa;
    html += '<h3>Inter-rater agreement</h3>';
    html += table(
      ['Raters', 'Tokens rated by both', "Cohen's κ (realisation, 4 categories)", "Cohen's κ (score 0–3)", '% same score'],
      [[`${esc(k.raterA)} – ${esc(k.raterB)}`, k.n, fmt(k.realisation, 2), fmt(k.score, 2), fmt(k.percentAgreement)]]
    );
  } else {
    html += '<p class="hint">Choose a second rater to calculate Cohen\'s kappa.</p>';
  }
  box.innerHTML = html;
  box.classList.toggle('watermark', Boolean(data.demo));
}

$('#res-load').addEventListener('click', loadResults);

// ---------- Start ----------
(async function init() {
  CFG = await api('/api/config');
  const opt = (obj) => Object.entries(obj).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  document.querySelector('#participant-form select[name="group_code"]').innerHTML = opt(CFG.groups);
  document.querySelector('#participant-form select[name="stage"]').innerHTML = opt(CFG.stages);
  $('#realisations').innerHTML = Object.entries(CFG.realisations)
    .map(([k, v]) => `<label><input type="radio" name="realisation" value="${k}" required> ${esc(v)}</label>`)
    .join('');
  $('#join-link').value = `${location.origin}/join/${CFG.studyKey}`;
  $('#open-link').href = `/join/${CFG.studyKey}`;
  applyDataset();
})();

function applyDataset() {
  const demo = isDemo();
  $('#demo-banner').classList.toggle('hidden', !demo);
  document.body.classList.toggle('demo-mode', demo);
  $('#dl-csv').href = `/api/export/tokens.csv${demoQ('?')}`;
  $('#dl-zip').href = `/api/export/audio.zip${demoQ('?')}`;
  $('#dl-csv').textContent = demo ? 'Download DEMO CSV' : 'Download CSV';
  $('#dl-zip').textContent = demo ? 'Download DEMO audio (ZIP)' : 'Download audio (ZIP)';
  $('#score-card').classList.add('hidden');
  $('#score-progress').textContent = '';
  $('#results').innerHTML = '';
  loadParticipants();
  if ($('#view-results').classList.contains('active')) loadResults();
}

$('#dataset').addEventListener('change', applyDataset);

$('#copy-link').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#join-link').value);
    $('#copy-link').textContent = 'Copied';
  } catch (e) {
    $('#join-link').select();
  }
  setTimeout(() => { $('#copy-link').textContent = 'Copy link'; }, 1500);
});

$('#demo-load').addEventListener('click', async () => {
  showMsg($('#demo-msg'), 'Creating demo data…');
  const r = await api('/api/demo/seed', { method: 'POST' });
  showMsg($('#demo-msg'), `Demo data loaded: ${r.participants} fictional participants, ${r.tokens} synthetic recordings. Switch Dataset to DEMO to see them.`);
});

$('#demo-delete').addEventListener('click', async () => {
  if (!window.confirm('Delete all demo data? Real data are not affected.')) return;
  await api('/api/demo', { method: 'DELETE' });
  showMsg($('#demo-msg'), 'Demo data deleted.');
  if (isDemo()) applyDataset();
});
