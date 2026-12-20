/**
 * What a finished ticket pays.
 *  - A pushed or voided leg drops out and the parlay pays on the rest.
 *  - A 3-ball tie for the lead is a "dead heat": the bet pays its full odds on a share of the stake.
 */
const { toDecimal, toAmerican } = require('../utils/parlayMath');

// Checked against each book's house rules, December 2026. All three settle a 3-ball tie the same way:
// DraftKings divides the odds by the number tied, FanDuel and Fanatics divide the stake. The money back is equal.
// In a 2-ball, all three refund a tie.
const DEAD_HEAT_BOOKS = ['DraftKings', 'FanDuel', 'Fanatics'];
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Grade a golf 2-ball or 3-ball (a hole or a whole round). Lowest score wins.
 * @returns {null | {result: 'win'|'loss'|'push'} | {tied: number}} tied = golfers sharing the lead in a 3-ball
 */
function gradeGolfMatch(item, mp) {
  if (!mp || mp.overallStatus !== 'post') return null;
  const scores = item.golf_hole
    ? (mp.holeMode && mp.holeData ? [mp.holeData.holeA, mp.holeData.holeB, mp.holeData.holeC] : [])
    : [mp.groupA?.roundScore, mp.groupB?.roundScore, mp.groupC?.roundScore];
  const list = scores.slice(0, mp.is3Ball ? 3 : 2);
  if (list.length < 2 || list.some(s => s == null)) return null;
  const best = Math.min(...list), leaders = list.filter(s => s === best).length;
  if (item.team_a === 'Tie') return { result: leaders > 1 ? 'win' : 'loss' };
  if (list[0] !== best) return { result: 'loss' };
  if (leaders === 1) return { result: 'win' };
  return mp.is3Ball ? { tied: leaders } : { result: 'push' };
}

/** Units that come back on a single bet that tied for the lead */
const deadHeatReturn = (units, odds, tied) => round2(Number(units) * toDecimal(Number(odds)) / tied);

/**
 * @param {Object} bet - with parlay_legs
 * @param {Object} [ties] - { legId: golfers tied }
 * @returns {null | {status, odds?, returned?, needsPayout?, note?}} null while a leg is open.
 *   odds: the new price. returned: units back, when a tie makes it a part payment.
 *   needsPayout: a leg dropped out and the leg odds weren't saved, so a person has to enter the payout.
 */
function settleTicket(bet, ties = {}) {
  const legs = bet.parlay_legs || [];
  if (!legs.length) return null;
  if (legs.some(l => l.status === 'loss')) return { status: 'loss' };
  if (legs.some(l => l.status === 'open')) return null;
  const won = legs.filter(l => l.status === 'win'), dropped = legs.filter(l => l.status === 'push' || l.status === 'void');
  if (!won.length) return { status: legs.every(l => l.status === 'void') ? 'void' : 'push' };

  let decimal = bet.odds_american ? toDecimal(Number(bet.odds_american)) : null;
  if (dropped.length) {
    const priced = (list) => list.every(l => Number(l.odds_american));
    const product = (list) => list.reduce((t, l) => t * toDecimal(Number(l.odds_american)), 1);
    if (priced(won)) decimal = product(won);
    else if (decimal && priced(dropped)) decimal /= product(dropped);
    else return { status: 'win', needsPayout: true };
    // Leg odds that don't multiply out to the ticket's own odds (same-game parlays, boosts, misreads) can't be trusted
    const ticket = bet.odds_american ? toDecimal(Number(bet.odds_american)) : null;
    if (ticket && priced(legs) && Math.abs(product(legs) / ticket - 1) > 0.1) return { status: 'win', needsPayout: true };
    if (!(decimal > 1.001) || (ticket && decimal >= ticket)) return { status: 'win', needsPayout: true };
  }
  const tied = won.reduce((t, l) => t * (Number(ties[l.id]) || 1), 1);
  const was = `${bet.odds_american > 0 ? '+' : ''}${bet.odds_american}`;
  if (tied > 1) {
    if (!decimal) return { status: 'win', needsPayout: true };
    return { status: 'cashout', returned: round2(Number(bet.units) * decimal / tied), note: '3-ball tie: part of the bet paid at full odds' };
  }
  if (!dropped.length) return { status: 'win' };
  const odds = toAmerican(decimal);
  return { status: 'win', odds, note: `${dropped.length} leg${dropped.length > 1 ? 's' : ''} dropped out, was ${was}` };
}

/** The ticket's odds before a dropped leg changed them, read back from the note so reopening can undo it */
const originalOdds = (note) => { const m = String(note || '').match(/dropped out, was ([+-]?\d+)/); return m ? parseInt(m[1]) : null; };

module.exports = { originalOdds, DEAD_HEAT_BOOKS, gradeGolfMatch, deadHeatReturn, settleTicket };
