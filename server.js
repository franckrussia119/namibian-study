// [р] study app: self-recording link for participants, plus a password-protected area
// for in-person recording, blind scoring, results and export.
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const Database = require('better-sqlite3');
const archiver = require('archiver');
const config = require('./src/config');
const { planFor } = require('./src/plan');
const { computeResults, listRaters } = require('./src/stats');
const { seedDemo, deleteDemo } = require('./src/demo');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const APP_PASSWORD = process.env.APP_PASSWORD || '';

fs.mkdirSync(AUDIO_DIR, { recursive: true });

// The participant link is /join/<STUDY_KEY>. Set STUDY_KEY, or a random one is created once and kept in /data.
const STUDY_KEY = (() => {
  if (process.env.STUDY_KEY) return process.env.STUDY_KEY;
  const f = path.join(DATA_DIR, 'study_key.txt');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  const k = crypto.randomBytes(9).toString('base64url');
  fs.writeFileSync(f, k);
  return k;
})();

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
  is_demo INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'admin',
  session_token TEXT,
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
// Upgrade databases created by the first version of the app.
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('participants', 'is_demo', 'INTEGER NOT NULL DEFAULT 0');
addColumn('participants', 'source', "TEXT NOT NULL DEFAULT 'admin'");
addColumn('participants', 'session_token', 'TEXT');
addColumn('participants', 'display_name', 'TEXT');

// ---------- Helpers ----------
const ID_RE = /^[A-Z]{1,3}[0-9]{1,4}$/; // codes only, never names
const RATER_RE = /^[A-Za-z0-9_-]{1,20}$/;
const demoFlag = (req) => (req.query.demo === '1' ? 1 : 0);
const numOrNull = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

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

function nextCode(prefix) {
  const rows = db.prepare('SELECT id FROM participants WHERE id LIKE ?').all(`${prefix}%`);
  const max = rows.reduce((m, r) => Math.max(m, Number(r.id.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(2, '0')}`;
}

function saveRecording(participant, wordId, rep, file) {
  const word = config.WORDS.find((w) => w.id === wordId);
  if (!word || !config.wordsForGroup(participant.group_code).includes(word)) throw new Error('Bad word.');
  if (!Number.isInteger(rep) || rep < 1 || rep > config.REPETITIONS) throw new Error('Bad repetition.');
  if (!file || !file.size) throw new Error('No audio received.');
  const mime = file.mimetype && file.mimetype.startsWith('audio/') ? file.mimetype : 'audio/webm';
  const name = `${participant.id}_${word.id}_r${rep}.${extFor(mime)}`;
  const old = db.prepare('SELECT id, file FROM tokens WHERE participant_id = ? AND word_id = ? AND repetition = ?').get(participant.id, word.id, rep);
  if (old && old.file !== name) fs.rmSync(path.join(AUDIO_DIR, old.file), { force: true });
  fs.writeFileSync(path.join(AUDIO_DIR, name), file.buffer);
  if (old) {
    // New audio means earlier ratings of this token no longer apply.
    db.prepare('DELETE FROM ratings WHERE token_id = ?').run(old.id);
    db.prepare("UPDATE tokens SET file = ?, mime = ?, created_at = datetime('now') WHERE id = ?").run(name, mime, old.id);
  } else {
    db.prepare(
      `INSERT INTO tokens (participant_id, word_id, word, lang, r_type, position, repetition, file, mime)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(participant.id, word.id, word.word, word.lang, word.rType, word.position, rep, name, mime);
  }
}

function planWithStatus(p) {
  const done = new Set(db.prepare('SELECT word_id, repetition FROM tokens WHERE participant_id = ?').all(p.id).map((t) => `${t.word_id}#${t.repetition}`));
  return planFor(p).map((item) => ({ ...item, recorded: done.has(`${item.id}#${item.repetition}`) }));
}

// Small in-memory rate limit for the public registration endpoint.
const hits = new Map();
function rateLimited(ip, max = 30, windowMs = 60 * 60 * 1000) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  return list.length > max;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

// ---------- App ----------
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (req, res) => res.json({ ok: true }));

// ===== Participant side (no password; protected by the study key and a per-participant session token) =====
app.use('/static', express.static(path.join(__dirname, 'public')));

app.get('/join/:key', (req, res) => {
  if (req.params.key !== STUDY_KEY) return res.status(404).send('This link is not valid.');
  res.sendFile(path.join(__dirname, 'public', 'join.html'));
});

app.get('/api/p/config', (req, res) => {
  res.json({ carriers: config.CARRIERS, positions: config.POSITION_LABELS, stages: config.STAGES });
});

app.post('/api/p/register', (req, res) => {
  const b = req.body || {};
  if (b.key !== STUDY_KEY) return res.status(403).json({ error: 'This link is not valid.' });
  if (rateLimited(req.ip)) return res.status(429).json({ error: 'Too many registrations from this connection. Try again later.' });
  if (!b.consent) return res.status(400).json({ error: 'Please read and accept the consent statement.' });
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Please enter your name. · Введите имя.' });
  let group;
  let stage;
  if (b.role === 'native') {
    group = 'NATIVE';
    stage = 'native';
  } else if (b.role === 'learner') {
    group = ['Intermediate', 'Fluent'].includes(b.afrikaans_level) ? 'AFR' : 'NOAFR';
    stage = b.stage;
    if (!config.STAGES[stage] || stage === 'native') return res.status(400).json({ error: 'Please choose your stage of study.' });
  } else {
    return res.status(400).json({ error: 'Please say whether you are a learner of Russian or a native speaker.' });
  }
  const id = nextCode(group === 'NATIVE' ? 'R' : 'P');
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare(
    `INSERT INTO participants (id, group_code, home_language, afrikaans_level, stage, months_russian, years_in_russia, consent, notes, is_demo, source, session_token, display_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, 0, 'link', ?, ?)`
  ).run(id, group, (b.home_language || '').slice(0, 40) || null, b.afrikaans_level || null, stage, numOrNull(b.months_russian), numOrNull(b.years_in_russia), token, name);
  res.json({ code: id, token });
});

function participantFromToken(req) {
  const token = String(req.headers['x-session'] || '');
  if (token.length < 20) return null;
  return db.prepare('SELECT * FROM participants WHERE session_token = ? AND is_demo = 0').get(token) || null;
}

app.get('/api/p/plan', (req, res) => {
  const p = participantFromToken(req);
  if (!p) return res.status(401).json({ error: 'Session not found. Please open the link again.' });
  res.json({ code: p.id, plan: planWithStatus(p) });
});

app.post('/api/p/tokens', upload.single('audio'), (req, res) => {
  const p = participantFromToken(req);
  if (!p) return res.status(401).json({ error: 'Session not found. Please open the link again.' });
  try {
    saveRecording(p, req.body.word_id, Number(req.body.repetition), req.file);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ===== Researcher side (password) =====
if (APP_PASSWORD) {
  app.use((req, res, next) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString();
      const a = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
      const b = Buffer.from(APP_PASSWORD);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="r-study researcher area"');
    return res.status(401).send('Authentication required');
  });
}

app.use(express.static(path.join(__dirname, 'admin')));

app.get('/api/config', (req, res) => {
  res.json({
    words: config.WORDS,
    carriers: config.CARRIERS,
    repetitions: config.REPETITIONS,
    groups: config.GROUPS,
    stages: config.STAGES,
    realisations: config.REALISATIONS,
    positions: config.POSITION_LABELS,
    studyKey: STUDY_KEY,
    passwordSet: Boolean(APP_PASSWORD),
  });
});

app.get('/api/participants', (req, res) => {
  const rows = db
    .prepare(
      `SELECT p.id, p.display_name, p.group_code, p.home_language, p.afrikaans_level, p.stage, p.months_russian, p.years_in_russia,
              p.is_demo, p.source, p.created_at, (SELECT COUNT(*) FROM tokens t WHERE t.participant_id = p.id) AS recorded
       FROM participants p WHERE p.is_demo = ? ORDER BY p.id`
    )
    .all(demoFlag(req));
  res.json(rows.map((p) => ({ ...p, planned: planFor(p).length })));
});

app.post('/api/participants', (req, res) => {
  const b = req.body || {};
  const id = String(b.id || '').trim().toUpperCase();
  if (!ID_RE.test(id) || id.startsWith('D')) return res.status(400).json({ error: 'Use a code such as P01 or R01 (D is reserved for demo data). Never a name.' });
  if (!config.GROUPS[b.group_code]) return res.status(400).json({ error: 'Unknown group.' });
  if (!config.STAGES[b.stage]) return res.status(400).json({ error: 'Unknown stage.' });
  if (!b.consent) return res.status(400).json({ error: 'Written consent is required before recording.' });
  const existing = db.prepare('SELECT is_demo FROM participants WHERE id = ?').get(id);
  if (existing && existing.is_demo) return res.status(400).json({ error: 'That code belongs to demo data.' });
  db.prepare(
    `INSERT INTO participants (id, display_name, group_code, home_language, afrikaans_level, stage, months_russian, years_in_russia, consent, notes, is_demo, source)
     VALUES (@id, @display_name, @group_code, @home_language, @afrikaans_level, @stage, @months_russian, @years_in_russia, 1, @notes, 0, 'admin')
     ON CONFLICT(id) DO UPDATE SET display_name=@display_name, group_code=@group_code, home_language=@home_language, afrikaans_level=@afrikaans_level,
       stage=@stage, months_russian=@months_russian, years_in_russia=@years_in_russia, notes=@notes`
  ).run({
    id,
    display_name: String(b.display_name || '').trim().slice(0, 60) || null,
    group_code: b.group_code,
    home_language: b.home_language || null,
    afrikaans_level: b.afrikaans_level || null,
    stage: b.stage,
    months_russian: numOrNull(b.months_russian),
    years_in_russia: numOrNull(b.years_in_russia),
    notes: b.notes || null,
  });
  res.json({ ok: true, id });
});

app.delete('/api/participants/:id', (req, res) => {
  const id = req.params.id.toUpperCase();
  const files = db.prepare('SELECT file FROM tokens WHERE participant_id = ?').all(id);
  db.prepare('DELETE FROM participants WHERE id = ?').run(id);
  for (const f of files) fs.rmSync(path.join(AUDIO_DIR, f.file), { force: true });
  res.json({ ok: true });
});

app.get('/api/participants/:id/plan', (req, res) => {
  const p = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id.toUpperCase());
  if (!p) return res.status(404).json({ error: 'Participant not found.' });
  res.json(planWithStatus(p));
});

app.post('/api/tokens', upload.single('audio'), (req, res) => {
  const p = db.prepare('SELECT * FROM participants WHERE id = ?').get(String(req.body.participant_id || '').toUpperCase());
  if (!p || !p.consent || p.is_demo) return res.status(400).json({ error: 'Unknown participant, no consent, or demo participant.' });
  try {
    saveRecording(p, req.body.word_id, Number(req.body.repetition), req.file);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Blind scoring: no participant code or group is sent.
app.get('/api/scoring', (req, res) => {
  const rater = String(req.query.rater || '');
  if (!RATER_RE.test(rater)) return res.status(400).json({ error: 'Enter a rater code such as R1.' });
  const rows = db
    .prepare(
      `SELECT t.id, t.word, t.lang, t.r_type AS rType, t.position,
              r.realisation, r.contacts, r.duration_ms AS durationMs, r.score, r.notes
       FROM tokens t JOIN participants p ON p.id = t.participant_id
       LEFT JOIN ratings r ON r.token_id = t.id AND r.rater = ?
       WHERE p.is_demo = ?`
    )
    .all(rater, demoFlag(req));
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
    contacts: numOrNull(b.contacts),
    duration_ms: numOrNull(b.duration_ms),
    score,
    notes: b.notes || null,
  });
  res.json({ ok: true });
});

app.get('/api/results', (req, res) => {
  const demo = demoFlag(req);
  let rater = String(req.query.rater || '');
  if (!rater) {
    const first = listRaters(db, demo)[0];
    if (!first) return res.json({ empty: true, demo: Boolean(demo) });
    rater = first.rater;
  }
  res.json(computeResults(db, rater, req.query.rater2 ? String(req.query.rater2) : null, demo));
});

// Demo data: fictional, for trying the app only.
app.post('/api/demo/seed', (req, res) => res.json(seedDemo(db, AUDIO_DIR)));
app.delete('/api/demo', (req, res) => res.json(deleteDemo(db, AUDIO_DIR)));

// Exports (real data by default; ?demo=1 exports the demo dataset, clearly named)
app.get('/api/export/tokens.csv', (req, res) => {
  const demo = demoFlag(req);
  const rows = db
    .prepare(
      `SELECT CASE p.is_demo WHEN 1 THEN 'DEMO (fictional)' ELSE 'real' END AS dataset,
              t.id AS token_id, p.id AS participant, p.group_code, p.stage, p.home_language, p.afrikaans_level,
              p.months_russian, p.years_in_russia, p.source, t.word_id, t.word, t.lang, t.r_type, t.position, t.repetition, t.file,
              r.rater, r.realisation, r.contacts, r.duration_ms, r.score, r.notes AS rating_notes
       FROM tokens t JOIN participants p ON p.id = t.participant_id
       LEFT JOIN ratings r ON r.token_id = t.id
       WHERE p.is_demo = ?
       ORDER BY p.id, t.word_id, t.repetition, r.rater`
    )
    .all(demo);
  const cols = ['dataset', 'token_id', 'participant', 'group_code', 'stage', 'home_language', 'afrikaans_level', 'months_russian', 'years_in_russia', 'source', 'word_id', 'word', 'lang', 'r_type', 'position', 'repetition', 'file', 'rater', 'realisation', 'contacts', 'duration_ms', 'score', 'rating_notes'];
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
  res.set('Content-Disposition', `attachment; filename="${demo ? 'DEMO_fictional_r_study_tokens.csv' : 'r_study_tokens.csv'}"`);
  res.type('text/csv; charset=utf-8').send('﻿' + csv);
});

app.get('/api/export/audio.zip', (req, res) => {
  const demo = demoFlag(req);
  const files = db.prepare('SELECT t.file FROM tokens t JOIN participants p ON p.id = t.participant_id WHERE p.is_demo = ?').all(demo);
  res.set('Content-Disposition', `attachment; filename="${demo ? 'DEMO_fictional_r_study_audio.zip' : 'r_study_audio.zip'}"`);
  res.type('application/zip');
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', () => res.end());
  zip.pipe(res);
  for (const f of files) {
    const full = path.join(AUDIO_DIR, f.file);
    if (fs.existsSync(full)) zip.file(full, { name: `audio/${f.file}` });
  }
  zip.finalize();
});

app.listen(PORT, () => {
  console.log(`r-study on port ${PORT}; data in ${DATA_DIR}; participant link: /join/${STUDY_KEY}${APP_PASSWORD ? '' : ' (WARNING: no APP_PASSWORD set)'}`);
});
