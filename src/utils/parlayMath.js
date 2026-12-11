// Odds arithmetic and parlay settlement.

const toDecimal = (american) => (american > 0 ? 1 + american / 100 : 1 + 100 / Math.abs(american));
const toAmerican = (decimal) => (decimal >= 2 ? Math.round((decimal - 1) * 100) : Math.round(-100 / (decimal - 1)));

// Royal Robot legs are stored as JSON in ai_picks.prop_description
function parseLegs(pick) {
  try {
    return JSON.parse(pick.prop_description).legs || [];
  } catch {
    return [];
  }
}

/**
 * @param {Array<{odds:number, result?:'win'|'loss'|'push'|'void'}>} legs
 * @returns {null | {status:'win'|'loss'|'push', odds:number|null}} null while still open
 */
function settleParlay(legs) {
  if (!legs.length) return null;
  if (legs.some(l => l.result === 'loss')) return { status: 'loss', odds: null };
  if (legs.some(l => !l.result)) return null;
  const winners = legs.filter(l => l.result === 'win');
  if (!winners.length) return { status: 'push', odds: null };
  // A pushed or voided leg drops out and the parlay pays on what is left
  const odds = winners.length === legs.length ? null : toAmerican(winners.reduce((acc, l) => acc * toDecimal(l.odds), 1));
  return { status: 'win', odds };
}

module.exports = { toDecimal, toAmerican, parseLegs, settleParlay };
