// Study configuration: word list (Table 3 of the article), groups, stages and coding scheme.
// Edit this file to change the material; ids must stay ASCII and unique.

const POSITIONS = ['initial', 'intervocalic', 'cluster', 'final'];

const POSITION_LABELS = {
  initial: 'Word-initial',
  intervocalic: 'Between vowels',
  cluster: 'Consonant cluster',
  final: 'Word-final',
};

// rType: 'hard' = Russian hard [р], 'soft' = Russian soft [р'], 'af' = Afrikaans baseline /r/
const WORDS = [
  { id: 'ru-h-initial-1', word: 'рот', lang: 'ru', rType: 'hard', position: 'initial' },
  { id: 'ru-h-initial-2', word: 'рука', lang: 'ru', rType: 'hard', position: 'initial' },
  { id: 'ru-h-intervocalic-1', word: 'гора', lang: 'ru', rType: 'hard', position: 'intervocalic' },
  { id: 'ru-h-intervocalic-2', word: 'нора', lang: 'ru', rType: 'hard', position: 'intervocalic' },
  { id: 'ru-h-cluster-1', word: 'брат', lang: 'ru', rType: 'hard', position: 'cluster' },
  { id: 'ru-h-cluster-2', word: 'трава', lang: 'ru', rType: 'hard', position: 'cluster' },
  { id: 'ru-h-final-1', word: 'мир', lang: 'ru', rType: 'hard', position: 'final' },
  { id: 'ru-h-final-2', word: 'двор', lang: 'ru', rType: 'hard', position: 'final' },

  { id: 'ru-s-initial-1', word: 'ряд', lang: 'ru', rType: 'soft', position: 'initial' },
  { id: 'ru-s-initial-2', word: 'рис', lang: 'ru', rType: 'soft', position: 'initial' },
  { id: 'ru-s-intervocalic-1', word: 'море', lang: 'ru', rType: 'soft', position: 'intervocalic' },
  { id: 'ru-s-intervocalic-2', word: 'зори', lang: 'ru', rType: 'soft', position: 'intervocalic' },
  { id: 'ru-s-cluster-1', word: 'бревно', lang: 'ru', rType: 'soft', position: 'cluster' },
  { id: 'ru-s-cluster-2', word: 'трёх', lang: 'ru', rType: 'soft', position: 'cluster' },
  { id: 'ru-s-final-1', word: 'зверь', lang: 'ru', rType: 'soft', position: 'final' },
  { id: 'ru-s-final-2', word: 'дверь', lang: 'ru', rType: 'soft', position: 'final' },

  { id: 'af-initial-1', word: 'rooi', lang: 'af', rType: 'af', position: 'initial' },
  { id: 'af-initial-2', word: 'rug', lang: 'af', rType: 'af', position: 'initial' },
  { id: 'af-intervocalic-1', word: 'hare', lang: 'af', rType: 'af', position: 'intervocalic' },
  { id: 'af-intervocalic-2', word: 'ure', lang: 'af', rType: 'af', position: 'intervocalic' },
  { id: 'af-cluster-1', word: 'brug', lang: 'af', rType: 'af', position: 'cluster' },
  { id: 'af-cluster-2', word: 'drie', lang: 'af', rType: 'af', position: 'cluster' },
  { id: 'af-final-1', word: 'kar', lang: 'af', rType: 'af', position: 'final' },
  { id: 'af-final-2', word: 'deur', lang: 'af', rType: 'af', position: 'final' },
];

const CARRIERS = {
  ru: { before: 'Я говорю', after: '.' },
  af: { before: 'Ek sê', after: '.' },
};

const REPETITIONS = 2;

const GROUPS = {
  AFR: 'Namibian learner, Oshiwambo + Afrikaans',
  NOAFR: 'Namibian learner, Oshiwambo, no Afrikaans',
  NATIVE: 'Native speaker of Russian',
};

const STAGES = {
  arrived: 'Newly arrived in Russia',
  prep_start: 'Beginning the preparatory faculty',
  prep_done: 'Just completed the preparatory faculty',
  over5: 'In Russia for more than 5 years',
  namibia: 'Learning Russian in Namibia',
  native: 'Native speaker (not applicable)',
};

// Coding of each token. Score rule: 0 no tongue-tip contact, 1 single tap, 2 two-contact trill, 3 trill of 3+ contacts.
const REALISATIONS = {
  trill: 'Trill (2+ contacts)',
  tap: 'Single tap',
  lateral: 'Lateral [л]',
  approximant: 'Approximant [ɹ]',
  uvular: 'Uvular',
  other: 'Other / unclear',
};

// Which words a participant records: native speakers record Russian only.
function wordsForGroup(group) {
  return group === 'NATIVE' ? WORDS.filter((w) => w.lang === 'ru') : WORDS;
}

module.exports = {
  POSITIONS,
  POSITION_LABELS,
  WORDS,
  CARRIERS,
  REPETITIONS,
  GROUPS,
  STAGES,
  REALISATIONS,
  wordsForGroup,
};
