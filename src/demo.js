// DEMO DATA ONLY. Creates fictional participants (codes D01-D09), synthetic audio and fictional ratings
// so the app can be tried out. Demo data are flagged is_demo = 1, kept apart from real data in scoring,
// results and exports, and must never be reported as findings.
const fs = require('fs');
const path = require('path');
const { planFor } = require('./plan');

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pick(weights, rand) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let x = rand() * total;
  for (const [k, w] of entries) {
    x -= w;
    if (x <= 0) return k;
  }
  return entries[entries.length - 1][0];
}

// Synthetic "vowel + /r/ + vowel" signal whose /r/ part shows the chosen realisation on a waveform.
function makeWav(kind, rand) {
  const sr = 16000;
  const n = Math.floor(sr * 0.9);
  const s = new Float32Array(n);
  const f0 = 105 + rand() * 45;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    let v = 0;
    for (let h = 1; h <= 14; h += 1) {
      const f = f0 * h;
      const w = Math.exp(-((f - 700) ** 2) / (2 * 300 ** 2)) + 0.6 * Math.exp(-((f - 1200) ** 2) / (2 * 400 ** 2)) + 0.12;
      v += w * Math.sin(2 * Math.PI * f * t + h);
    }
    s[i] = v;
  }
  const env = new Float32Array(n).fill(1);
  const at = (sec) => Math.floor(sec * sr);
  const r0 = 0.42 + rand() * 0.06;
  const closures = { trill3: 3 + Math.floor(rand() * 2), trill2: 2, tap: 1 }[kind] || 0;
  if (closures) {
    const close = kind === 'tap' ? 0.022 : 0.017;
    const open = 0.021;
    for (let c = 0; c < closures; c += 1) {
      const a = r0 + c * (close + open);
      for (let i = at(a); i < at(a + close); i += 1) env[i] = 0.07;
    }
  } else if (kind === 'lateral') {
    for (let i = at(r0); i < at(r0 + 0.08); i += 1) env[i] = 0.45;
  } else if (kind === 'approximant') {
    for (let i = at(r0); i < at(r0 + 0.1); i += 1) env[i] = 1 - 0.4 * Math.sin((Math.PI * (i - at(r0))) / at(0.1));
  } else if (kind === 'uvular') {
    for (let i = at(r0); i < at(r0 + 0.08); i += 1) {
      env[i] = 0.5;
      s[i] += (rand() - 0.5) * 3;
    }
  }
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    const fade = Math.min(1, i / at(0.05), (n - i) / at(0.08));
    s[i] = s[i] * env[i] * fade + (rand() - 0.5) * 0.02;
    peak = Math.max(peak, Math.abs(s[i]));
  }
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) buf.writeInt16LE(Math.round((s[i] / peak) * 0.7 * 32767), 44 + i * 2);
  return buf;
}

const DEMO_PEOPLE = [
  { id: 'D01', group_code: 'AFR', stage: 'arrived', afrikaans_level: 'Fluent', months: 1, years: 0.1 },
  { id: 'D02', group_code: 'AFR', stage: 'prep_done', afrikaans_level: 'Intermediate', months: 10, years: 1 },
  { id: 'D03', group_code: 'AFR', stage: 'over5', afrikaans_level: 'Fluent', months: 66, years: 5.5 },
  { id: 'D04', group_code: 'NOAFR', stage: 'arrived', afrikaans_level: 'None', months: 1, years: 0.1 },
  { id: 'D05', group_code: 'NOAFR', stage: 'prep_start', afrikaans_level: 'Basic', months: 3, years: 0.3 },
  { id: 'D06', group_code: 'NOAFR', stage: 'over5', afrikaans_level: 'None', months: 70, years: 6 },
  { id: 'D07', group_code: 'NATIVE', stage: 'native', afrikaans_level: 'None' },
  { id: 'D08', group_code: 'NATIVE', stage: 'native', afrikaans_level: 'None' },
  { id: 'D09', group_code: 'NATIVE', stage: 'native', afrikaans_level: 'None' },
];

function weightsFor(p, item) {
  let w;
  if (item.rType === 'af') {
    w = p.group_code === 'AFR'
      ? { tap: 0.7, trill2: 0.18, trill3: 0.04, approximant: 0.06, uvular: 0.02 }
      : { approximant: 0.4, tap: 0.3, lateral: 0.2, trill2: 0.1 };
  } else if (p.group_code === 'NATIVE') {
    w = { trill3: 0.45, trill2: 0.35, tap: 0.2 };
  } else if (p.group_code === 'AFR') {
    w = { trill3: 0.08, trill2: 0.2, tap: 0.55, lateral: 0.05, approximant: 0.1, uvular: 0.02 };
  } else {
    w = { trill3: 0.05, trill2: 0.12, tap: 0.25, lateral: 0.33, approximant: 0.23, uvular: 0.02 };
  }
  w = { ...w };
  if (item.position === 'intervocalic' && w.tap) w.tap *= 1.8;
  if (p.group_code !== 'NATIVE' && item.rType !== 'af') {
    const boost = { over5: 2, prep_done: 1.4 }[p.stage] || 1;
    const soft = item.rType === 'soft' ? 0.6 : 1;
    if (w.trill2) w.trill2 *= boost * soft;
    if (w.trill3) w.trill3 *= boost * soft;
  }
  return w;
}

const CODE = {
  trill3: { realisation: 'trill', contacts: 3, score: 3 },
  trill2: { realisation: 'trill', contacts: 2, score: 2 },
  tap: { realisation: 'tap', contacts: 1, score: 1 },
  lateral: { realisation: 'lateral', contacts: 0, score: 0 },
  approximant: { realisation: 'approximant', contacts: 0, score: 0 },
  uvular: { realisation: 'uvular', contacts: 0, score: 0 },
};

function seedDemo(db, audioDir) {
  deleteDemo(db, audioDir);
  const rand = rng(20261216);
  const insP = db.prepare(
    `INSERT INTO participants (id, group_code, home_language, afrikaans_level, stage, months_russian, years_in_russia, consent, notes, is_demo, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'DEMO - fictional participant', 1, 'demo')`
  );
  const insT = db.prepare(
    `INSERT INTO tokens (participant_id, word_id, word, lang, r_type, position, repetition, file, mime)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'audio/wav')`
  );
  const insR = db.prepare(
    `INSERT INTO ratings (token_id, rater, realisation, contacts, duration_ms, score, notes) VALUES (?, ?, ?, ?, ?, ?, 'DEMO')`
  );
  let tokens = 0;
  db.transaction(() => {
    for (const p of DEMO_PEOPLE) {
      insP.run(p.id, p.group_code, p.group_code === 'NATIVE' ? 'Russian' : 'Oshiwambo', p.afrikaans_level, p.stage, p.months ?? null, p.years ?? null);
      for (const item of planFor(p)) {
        const kind = pick(weightsFor(p, item), rand);
        const file = `${p.id}_${item.id}_r${item.repetition}.wav`;
        fs.writeFileSync(path.join(audioDir, file), makeWav(kind, rand));
        const tokenId = insT.run(p.id, item.id, item.word, item.lang, item.rType, item.position, item.repetition, file).lastInsertRowid;
        const a = CODE[kind];
        const dur = a.contacts ? Math.round(a.contacts * 38 + rand() * 10) : Math.round(70 + rand() * 30);
        insR.run(tokenId, 'DEMO1', a.realisation, a.contacts, dur, a.score);
        // Second demo rater agrees most of the time.
        const b = rand() < 0.85 ? a : CODE[pick({ trill3: 1, trill2: 1, tap: 1, lateral: 1, approximant: 1 }, rand)];
        insR.run(tokenId, 'DEMO2', b.realisation, b.contacts, dur + Math.round((rand() - 0.5) * 10), b.score);
        tokens += 1;
      }
    }
  })();
  return { participants: DEMO_PEOPLE.length, tokens };
}

function deleteDemo(db, audioDir) {
  const files = db.prepare('SELECT t.file FROM tokens t JOIN participants p ON p.id = t.participant_id WHERE p.is_demo = 1').all();
  db.prepare('DELETE FROM participants WHERE is_demo = 1').run();
  for (const f of files) fs.rmSync(path.join(audioDir, f.file), { force: true });
  return { deletedFiles: files.length };
}

module.exports = { seedDemo, deleteDemo };
