// Matching and scoring rules for grading golf round over/under picks.

// Letters that Unicode decomposition leaves alone
const LETTERS = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ł: 'l', đ: 'd', ð: 'd', þ: 'th' };

// "Nicolai Højgaard" and "Nicolai Hojgaard" both become "nicolai hojgaard"
function normalizeGolferName(name) {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[øæœßłđðþ]/g, c => LETTERS[c])
    .replace(/-/g, ' ')
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Returns the ESPN competitor for a name, or null if there is no single clear match
function findGolfer(competitors, playerName) {
  const wanted = normalizeGolferName(playerName);
  if (!wanted) return null;
  const squash = s => s.replace(/ /g, '');
  const named = competitors.map(c => ({
    competitor: c,
    names: [c.athlete?.displayName, c.athlete?.fullName].map(normalizeGolferName).filter(Boolean),
  }));
  const matching = test => named.filter(n => n.names.some(test));

  let hits = matching(n => squash(n) === squash(wanted));
  if (hits.length === 0) hits = matching(n => n.includes(wanted) || wanted.includes(n));
  return hits.length === 1 ? hits[0].competitor : null;
}

// Strokes for a round the golfer has finished, otherwise null
function finishedRoundScore(competitor, roundNum, status) {
  const round = competitor?.linescores?.[roundNum - 1];
  if (round?.value == null) return null;

  const holes = round.linescores?.length;
  if (holes) return holes === 18 ? round.value : null;

  // No hole-by-hole data: only trust a past round with a believable total.
  // ESPN gives cut and withdrawn golfers small placeholder values.
  const roundOver = status?.type?.state === 'post' || status?.period > roundNum;
  return roundOver && round.value >= 55 ? round.value : null;
}

module.exports = { normalizeGolferName, findGolfer, finishedRoundScore };
