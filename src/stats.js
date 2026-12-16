// Calculations for the results page: Table 2, breakdowns and Cohen's kappa.
const { GROUPS, STAGES, POSITIONS } = require('./config');

// Realisations are grouped into the four columns of Table 2.
const CATEGORY = {
  trill: 'trill',
  tap: 'tap',
  lateral: 'latAppr',
  approximant: 'latAppr',
  uvular: 'other',
  other: 'other',
};

function round(x, digits) {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function pct(n, d) {
  return d ? round((100 * n) / d, 1) : null;
}

function mean(values) {
  const v = values.filter((x) => x !== null && x !== undefined);
  return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length, 2) : null;
}

function summarise(rows) {
  const n = rows.length;
  const count = (cat) => rows.filter((r) => CATEGORY[r.realisation] === cat).length;
  return {
    n,
    trill: pct(count('trill'), n),
    tap: pct(count('tap'), n),
    latAppr: pct(count('latAppr'), n),
    other: pct(count('other'), n),
    meanScore: mean(rows.map((r) => r.score)),
    meanContacts: mean(rows.map((r) => r.contacts)),
  };
}

function cohenKappa(pairs) {
  // pairs: [[labelA, labelB], ...]
  const n = pairs.length;
  if (n === 0) return null;
  const labels = [...new Set(pairs.flat())];
  const agree = pairs.filter(([a, b]) => a === b).length / n;
  let expected = 0;
  for (const l of labels) {
    const pa = pairs.filter(([a]) => a === l).length / n;
    const pb = pairs.filter(([, b]) => b === l).length / n;
    expected += pa * pb;
  }
  if (expected === 1) return 1;
  return round((agree - expected) / (1 - expected), 3);
}

function listRaters(db, demo) {
  return db
    .prepare(
      `SELECT r.rater, COUNT(*) AS n FROM ratings r JOIN tokens t ON t.id = r.token_id
       JOIN participants p ON p.id = t.participant_id WHERE p.is_demo = ? GROUP BY r.rater ORDER BY r.rater`
    )
    .all(demo);
}

// demo = 0 for real data, 1 for the fictional demo dataset. The two are never mixed.
function computeResults(db, rater, rater2, demo = 0) {
  const raters = listRaters(db, demo);

  const rows = db
    .prepare(
      `SELECT t.id AS tokenId, t.word, t.lang, t.r_type AS rType, t.position,
              p.id AS participant, p.group_code AS grp, p.stage, p.home_language AS homeLanguage,
              r.realisation, r.contacts, r.score
       FROM tokens t
       JOIN participants p ON p.id = t.participant_id
       JOIN ratings r ON r.token_id = t.id AND r.rater = ?
       WHERE p.is_demo = ?`
    )
    .all(rater, demo);

  const participantsByGroup = db
    .prepare('SELECT group_code AS grp, COUNT(*) AS n FROM participants WHERE is_demo = ? GROUP BY group_code')
    .all(demo);
  const tokensRecorded = db
    .prepare('SELECT COUNT(*) AS n FROM tokens t JOIN participants p ON p.id = t.participant_id WHERE p.is_demo = ?')
    .get(demo).n;

  const groups = Object.keys(GROUPS);
  const of = (filter) => rows.filter(filter);

  // Table 2: hard [р] by group
  const table2 = groups.map((g) => ({
    group: g,
    label: GROUPS[g],
    ...summarise(of((r) => r.grp === g && r.rType === 'hard')),
  }));

  // Hard vs soft by group
  const hardVsSoft = groups.map((g) => {
    const hard = summarise(of((r) => r.grp === g && r.rType === 'hard'));
    const soft = summarise(of((r) => r.grp === g && r.rType === 'soft'));
    return { group: g, hardN: hard.n, hardMean: hard.meanScore, softN: soft.n, softMean: soft.meanScore };
  });

  // By position: Russian (hard + soft) and the Afrikaans baseline
  const byPosition = [];
  for (const g of groups) {
    for (const pos of POSITIONS) {
      const ru = summarise(of((r) => r.grp === g && r.lang === 'ru' && r.position === pos));
      const af = summarise(of((r) => r.grp === g && r.lang === 'af' && r.position === pos));
      if (ru.n || af.n) byPosition.push({ group: g, position: pos, ru, af });
    }
  }

  // By stage (learners only, hard [р])
  const byStage = Object.keys(STAGES)
    .filter((s) => s !== 'native')
    .map((s) => {
      const sel = of((r) => r.stage === s && r.grp !== 'NATIVE' && r.rType === 'hard');
      return { stage: s, label: STAGES[s], participants: new Set(sel.map((r) => r.participant)).size, ...summarise(sel) };
    });

  // Per participant: Russian vs own Afrikaans baseline (transfer)
  const ids = [...new Set(rows.map((r) => r.participant))].sort();
  const perParticipant = ids.map((id) => {
    const mine = of((r) => r.participant === id);
    const hard = summarise(mine.filter((r) => r.rType === 'hard'));
    const soft = summarise(mine.filter((r) => r.rType === 'soft'));
    const af = summarise(mine.filter((r) => r.rType === 'af'));
    return {
      participant: id,
      group: mine[0].grp,
      stage: mine[0].stage,
      homeLanguage: mine[0].homeLanguage,
      hardMean: hard.meanScore,
      softMean: soft.meanScore,
      afMean: af.meanScore,
      hardTap: hard.tap,
      afTap: af.n ? af.tap : null,
    };
  });

  // Inter-rater agreement
  let kappa = null;
  if (rater2 && rater2 !== rater) {
    const pairs = db
      .prepare(
        `SELECT a.realisation AS ra, b.realisation AS rb, a.score AS sa, b.score AS sb
         FROM ratings a JOIN ratings b ON a.token_id = b.token_id
         JOIN tokens t ON t.id = a.token_id JOIN participants p ON p.id = t.participant_id
         WHERE a.rater = ? AND b.rater = ? AND p.is_demo = ?`
      )
      .all(rater, rater2, demo);
    kappa = {
      raterA: rater,
      raterB: rater2,
      n: pairs.length,
      realisation: cohenKappa(pairs.map((p) => [CATEGORY[p.ra], CATEGORY[p.rb]])),
      score: cohenKappa(pairs.map((p) => [String(p.sa), String(p.sb)])),
      percentAgreement: pairs.length ? pct(pairs.filter((p) => p.sa === p.sb).length, pairs.length) : null,
    };
  }

  return {
    demo: Boolean(demo),
    rater,
    raters,
    counts: { participantsByGroup, tokensRecorded, tokensRated: rows.length },
    table2,
    hardVsSoft,
    byPosition,
    byStage,
    perParticipant,
    kappa,
  };
}

module.exports = { computeResults, listRaters, cohenKappa, CATEGORY };
