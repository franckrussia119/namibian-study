// [р] study app: recording, blind scoring and results for the pilot study on the Russian trill.
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const Database = require('better-sqlite3');
const archiver = require('archiver');
const config = require('./src/config');
const { computeResults } = require('./src/stats');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const APP_PASSWORD = process.env.APP_PASSWORD || '';

fs.mkdirSync(AUDIO_DIR, { recursive: true });

// ---------- Database ----------
const db = new Database(path.join(DATA_DIR, 'study.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  group_code TEXT NOT NULL,
  home_language TEXT,
  afrikaans_level TEXT,
  stage TEXT NOT NULL,
  months_russian INTEGER,
  years_in_russia REAL,
  consent INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  word_id TEXT NOT NULL,
  word TEXT NOT NULL,
  lang TEXT NOT NULL,
  r_type TEXT NOT NULL,
  position TEXT NOT NULL,
  repetition INTEGER NOT NULL,
  file TEXT NOT NULL,
  mime TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (participant_id, word_id, repetition)
);
CREATE TABLE IF NOT EXISTS ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id INTEGER NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  rater TEXT NOT NULL,
  realisation TEXT NOT NULL,
  contacts INTEGER,
  duration_ms REAL,
  score INTEGER NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (token_id, rater)
);
`);

// ---------- Helpers ----------
const ID_RE = /^[A-Z]{1,3}[0-9]{1,4}$/; // e.g. P01, R01 - codes only, never names
const RATER_RE = /^[A-Za-z0-9_-]{1,20}$/;

function seededShuffle(items, seed) {
  // Deterministic shuffle so a participant always sees the same random order.
  const out = [...items];
  let h = crypto.createHash('sha256').update(seed).digest();
  let i = out.length;
  let k = 0;
  while (i > 1) {
    if (k + 4 > h.length) {
      h = crypto.createHash('sha256').update(h).digest();
      k = 0;
    }
    const r = h.readUInt32BE(k) / 0x100000000;
    k += 4;
    const j = Math.floor(r * i);
    i -= 1;
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function planFor(participant) {
  const words = config.wordsForGroup(participant.group_code);
  const plan = [];
  for (let rep = 1; rep <= config.REPETITIONS; rep += 1) {
    for (const w of seededShuffle(words, `${participant.id}-${rep}`)) plan.push({ ...w, repetition: rep });
  }
  return plan;
}

function extFor(mime) {
  if (!mime) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4') || mime.includes('aac') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------- App ----------
const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (req, res) => res.json({ ok: true }));

// Password protection (HTTP Basic). Recordings are personal data: always set APP_PASSWORD in production.
if (APP_PASSWORD) {
  app.use((req, res, next) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString();
      const pass = decoded.slice(decoded.indexOf(':') + 1);
      const a = Buffer.from(pass);
      const b = Buffer.from(APP_PASSWORD);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="r-study"');
    return res.status(401).send('Authentication required');
  });
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/config', (req, res) => {
  res.json({
    words: config.WORDS,
    carriers: config.CARRIERS,
    repetitions: config.REPETITIONS,
    groups: config.GROUPS,
    stages: config.STAGES,
    realisations: config.REALISATIONS,
    positions: config.POSITION_LABELS,
  });
});

// Participants
app.get('/api/participants', (req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM tokens t WHERE t.participant_id = p.id) AS recorded
       FROM participants p ORDER BY p.id`
    )
    .all();
  res.json(rows.map((p) => ({ ...p, planned: planFor(p).length })));
});

app.post('/api/participants', (req, res) => {
  const b = req.body || {};
  const id = String(b.id || '').trim().toUpperCase();
  if (!ID_RE.test(id)) return res.status(400).json({ error: 'Use a code such as P01 or R01, never a name.' });
  if (!config.GROUPS[b.group_code]) return res.status(400).json({ error: 'Unknown group.' });
  if (!config.STAGES[b.stage]) return res.status(400).json({ error: 'Unknown stage.' });
  if (!b.consent) return res.status(400).json({ error: 'Written consent is required before recording.' });
  db.prepare(
    `INSERT INTO participants (id, group_code, home_language, afrikaans_level, stage, months_russian, years_in_russia, consent, notes)
     VALUES (@id, @group_code, @home_language, @afrikaans_level, @stage, @months_russian, @years_in_russia, 1, @notes)
     ON CONFLICT(id) DO UPDATE SET group_code=@group_code, home_language=@home_language, afrikaans_level=@afrikaans_level,
       stage=@stage, months_russian=@months_russian, years_in_russia=@years_in_russia, notes=@notes`
  ).run({
    id,
    group_code: b.group_code,
    home_language: b.home_language || null,
    afrikaans_level: b.afrikaans_level || null,
    stage: b.stage,
    months_russian: b.months_russian === '' || b.months_russian == null ? null : Number(b.months_russian),
    years_in_russia: b.years_in_russia === '' || b.years_in_russia == null ? null : Number(b.years_in_russia),
    notes: b.notes || null,
  });
  res.json({ ok: true, id });
});

app.delete('/api/participants/:id', (req, res) => {
  const id = req.params.id.toUpperCase();
  const files = db.prepare('SELECT file FROM tokens WHERE participant_id = ?').all(id);
  db.prepare('DELETE FROM participants WHERE id = ?').run(id);
  for (const f of files) fs.rm(path.join(AUDIO_DIR, f.file), { force: true }, () => {});
  res.json({ ok: true });
});

app.get('/api/participants/:id/plan', (req, res) => {
  const p = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id.toUpperCase());
  if (!p) return res.status(404).json({ error: 'Participant not found.' });
  const done = new Set(
    db.prepare('SELECT word_id, repetition FROM tokens WHERE participant_id = ?').all(p.id).map((t) => `${t.word_id}#${t.repetition}`)
  );
  res.json(planFor(p).map((item) => ({ ...item, recorded: done.has(`${item.id}#${item.repetition}`) })));
});

// Recording upload
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

app.post('/api/tokens', upload.single('audio'), (req, res) => {
  const pid = String(req.body.participant_id || '').toUpperCase();
  const rep = Number(req.body.repetition);
  const word = config.WORDS.find((w) => w.id === req.body.word_id);
  const p = db.prepare('SELECT * FROM participants WHERE id = ?').get(pid);
  if (!p || !p.consent) return res.status(400).json({ error: 'Unknown participant or no consent.' });
  if (!word || !Number.isInteger(rep) || rep < 1 || rep > config.REPETITIONS) return res.status(400).json({ error: 'Bad word or repetition.' });
  if (!req.file || !req.file.size) return res.status(400).json({ error: 'No audio received.' });

  const mime = req.file.mimetype || 'audio/webm';
  const file = `${pid}_${word.id}_r${rep}.${extFor(mime)}`;
  const old = db.prepare('SELECT id, file FROM tokens WHERE participant_id = ? AND word_id = ? AND repetition = ?').get(pid, word.id, rep);
  if (old && old.file !== file) fs.rm(path.join(AUDIO_DIR, old.file), { force: true }, () => {});
  fs.writeFileSync(path.join(AUDIO_DIR, file), req.file.buffer);

  if (old) {
    // Re-recording replaces the audio, so earlier ratings no longer apply.
    db.prepare('DELETE FROM ratings WHERE token_id = ?').run(old.id);
    db.prepare("UPDATE tokens SET file = ?, mime = ?, created_at = datetime('now') WHERE id = ?").run(file, mime, old.id);
  } else {
    db.prepare(
      `INSERT INTO tokens (participant_id, word_id, word, lang, r_type, position, repetition, file, mime)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(pid, word.id, word.word, word.lang, word.rType, word.position, rep, file, mime);
  }
  res.json({ ok: true, file });
});

// Scoring list: blind - no participant code or group is sent to the rater.
app.get('/api/scoring', (req, res) => {
  const rater = String(req.query.rater || '');
  if (!RATER_RE.test(rater)) return res.status(400).json({ error: 'Enter a rater code such as R1.' });
  const rows = db
    .prepare(
      `SELECT t.id, t.word, t.lang, t.r_type AS rType, t.position,
              r.realisation, r.contacts, r.duration_ms AS durationMs, r.score, r.notes
       FROM tokens t LEFT JOIN ratings r ON r.token_id = t.id AND r.rater = ?`
    )
    .all(rater);
  // Mix tokens from all participants in a fixed pseudo-random order per rater.
  const order = (id) => crypto.createHash('md5').update(`${rater}-${id}`).digest().readUInt32BE(0);
  rows.sort((a, b) => order(a.id) - order(b.id));
  res.json(rows.map((r, i) => ({ ...r, number: i + 1 })));
});

app.get('/api/audio/:tokenId', (req, res) => {
  const t = db.prepare('SELECT file, mime FROM tokens WHERE id = ?').get(Number(req.params.tokenId));
  if (!t) return res.status(404).end();
  res.type(t.mime || 'audio/webm');
  res.sendFile(path.join(AUDIO_DIR, t.file));
});

app.post('/api/ratings', (req, res) => {
  const b = req.body || {};
  if (!RATER_RE.test(String(b.rater || ''))) return res.status(400).json({ error: 'Bad rater code.' });
  if (!config.REALISATIONS[b.realisation]) return res.status(400).json({ error: 'Choose a realisation.' });
  const score = Number(b.score);
  if (![0, 1, 2, 3].includes(score)) return res.status(400).json({ error: 'Score must be 0-3.' });
  const token = db.prepare('SELECT id FROM tokens WHERE id = ?').get(Number(b.token_id));
  if (!token) return res.status(404).json({ error: 'Token not found.' });
  db.prepare(
    `INSERT INTO ratings (token_id, rater, realisation, contacts, duration_ms, score, notes)
     VALUES (@token_id, @rater, @realisation, @contacts, @duration_ms, @score, @notes)
     ON CONFLICT(token_id, rater) DO UPDATE SET realisation=@realisation, contacts=@contacts,
       duration_ms=@duration_ms, score=@score, notes=@notes, created_at=datetime('now')`
  ).run({
    token_id: token.id,
    rater: b.rater,
    realisation: b.realisation,
    contacts: b.contacts === '' || b.contacts == null ? null : Number(b.contacts),
    duration_ms: b.duration_ms === '' || b.duration_ms == null ? null : Number(b.duration_ms),
    score,
    notes: b.notes || null,
  });
  res.json({ ok: true });
});

// Results
app.get('/api/results', (req, res) => {
  const rater = String(req.query.rater || '');
  if (!rater) {
    const first = db.prepare('SELECT rater FROM ratings GROUP BY rater ORDER BY rater LIMIT 1').get();
    if (!first) return res.json({ empty: true });
    return res.redirect(`/api/results?rater=${encodeURIComponent(first.rater)}`);
  }
  res.json(computeResults(db, rater, req.query.rater2 ? String(req.query.rater2) : null));
});

// Exports
app.get('/api/export/tokens.csv', (req, res) => {
  const rows = db
    .prepare(
      `SELECT t.id AS token_id, p.id AS participant, p.group_code, p.stage, p.home_language, p.afrikaans_level,
              p.months_russian, p.years_in_russia, t.word_id, t.word, t.lang, t.r_type, t.position, t.repetition, t.file,
              r.rater, r.realisation, r.contacts, r.duration_ms, r.score, r.notes AS rating_notes
       FROM tokens t JOIN participants p ON p.id = t.participant_id
       LEFT JOIN ratings r ON r.token_id = t.id
       ORDER BY p.id, t.word_id, t.repetition, r.rater`
    )
    .all();
  const cols = rows.length ? Object.keys(rows[0]) : ['token_id'];
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
  res.set('Content-Disposition', 'attachment; filename="r_study_tokens.csv"');
  res.type('text/csv; charset=utf-8').send('﻿' + csv);
});

app.get('/api/export/audio.zip', (req, res) => {
  res.set('Content-Disposition', 'attachment; filename="r_study_audio.zip"');
  res.type('application/zip');
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', () => res.end());
  zip.pipe(res);
  zip.directory(AUDIO_DIR, 'audio');
  zip.finalize();
});

app.listen(PORT, () => {
  console.log(`r-study listening on port ${PORT}; data in ${DATA_DIR}${APP_PASSWORD ? '' : ' (WARNING: no APP_PASSWORD set)'}`);
});
