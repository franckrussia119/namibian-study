// Recording plan: every word of the participant's list, twice, in a random order fixed per participant.
const crypto = require('crypto');
const config = require('./config');

function seededShuffle(items, seed) {
  const out = [...items];
  let h = crypto.createHash('sha256').update(seed).digest();
  let k = 0;
  for (let i = out.length; i > 1; i -= 1) {
    if (k + 4 > h.length) {
      h = crypto.createHash('sha256').update(h).digest();
      k = 0;
    }
    const j = Math.floor((h.readUInt32BE(k) / 0x100000000) * i);
    k += 4;
    [out[i - 1], out[j]] = [out[j], out[i - 1]];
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

module.exports = { planFor, seededShuffle };
