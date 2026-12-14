// Move Watch: turns line movement into "where the market is moving" leans.
// A lean follows the side a line moved toward, at the better of the two books' prices. It is a signal from
// movement only (injuries and news also move lines), so the board always labels it as not advice.
const fs = require('fs');
const path = require('path');
const { prob } = require('./lineMovement');

const LOG = path.join(__dirname, '..', '..', 'data', 'line-signals.json');
const SHOW = 2; // leans per board

// Smallest move worth a lean, by league. A move at both books counts for more.
const MIN = {
  default: { spread: 1, total: 1.5, ml: 3 },
  nhl: { spread: Infinity, total: 0.5, ml: 3 }, // puck lines are almost always +-1.5, so the price moves instead
  ufc: { spread: Infinity, total: Infinity, ml: 4 },
};

const BOOKS = { dk: 'DraftKings', fd: 'FanDuel' };
const signed = (n) => (n > 0 ? `+${n}` : n === 0 ? 'PK' : `${n}`);
const odds = (n) => (n == null ? '' : n > 0 ? `+${n}` : `${n}`);

// Best number for a bettor between the two books: [line, price]; higher line is better when higherLine.
function pickBook(dk, fd, higherLine) {
  const a = dk, b = fd;
  if (a[0] == null && b[0] == null) return null;
  if (a[0] == null) return { book: 'fd', line: b[0], price: b[1] };
  if (b[0] == null) return { book: 'dk', line: a[0], price: a[1] };
  if (a[0] !== b[0]) return (a[0] > b[0]) === higherLine ? { book: 'dk', line: a[0], price: a[1] } : { book: 'fd', line: b[0], price: b[1] };
  const dkBetter = a[1] == null || b[1] == null ? true : prob(a[1]) <= prob(b[1]);
  return dkBetter ? { book: 'dk', line: a[0], price: a[1] } : { book: 'fd', line: b[0], price: b[1] };
}
const bestMl = (dk, fd) => {
  if (dk == null && fd == null) return null;
  if (dk == null) return { book: 'fd', price: fd };
  if (fd == null) return { book: 'dk', price: dk };
  return prob(dk) <= prob(fd) ? { book: 'dk', price: dk } : { book: 'fd', price: fd };
};

const sameWay = (a, b) => a != null && b != null && a !== 0 && Math.sign(a) === Math.sign(b);
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** Every lean one game offers (spread, total, moneyline), each with a strength score. */
function candidates(g, league) {
  const t = MIN[league] || MIN.default;
  const m = g.move || {}, f = g.moveFd || {};
  const fd = g.fd || { spread: {}, total: {}, ml: {} };
  const out = [];
  const matchup = `${g.away} @ ${g.home}`;
  const base = { matchup, when: when(g.start), gameId: g.id, start: g.start };

  // Spread: the home line moving down means the market is backing the home team
  if (m.spread && Math.abs(m.spread) >= t.spread) {
    const homeSide = m.spread < 0;
    const team = homeSide ? g.home : g.away;
    const dk = homeSide ? [g.spread.homeLine, g.spread.homeOdds] : [g.spread.awayLine ?? (g.spread.homeLine == null ? null : -g.spread.homeLine), g.spread.awayOdds];
    const fdv = homeSide ? [fd.spread.homeLine, fd.spread.homeOdds] : [fd.spread.awayLine ?? (fd.spread.homeLine == null ? null : -fd.spread.homeLine), fd.spread.awayOdds];
    const best = pickBook(dk, fdv, true);
    if (best) {
      const both = sameWay(m.spread, f.spread);
      out.push({ ...base, market: 'spread', side: team, score: Math.abs(m.spread) / t.spread + (both ? 0.5 : 0), both,
        pick: `${team} ${signed(best.line)} ${odds(best.price)}`.trim(), book: BOOKS[best.book], line: best.line, price: best.price,
        why: `Spread moved ${Math.abs(m.spread)} toward ${team}${both ? ' at both books' : ''}` });
    }
  }

  // Total: a rising total is money on the over, a falling one on the under
  if (m.total && Math.abs(m.total) >= t.total) {
    const over = m.total > 0;
    const dk = [g.total.line, over ? g.total.overOdds : g.total.underOdds];
    const fdv = [fd.total.line, over ? fd.total.overOdds : fd.total.underOdds];
    const best = pickBook(dk, fdv, !over); // over wants the lower line, under the higher
    if (best) {
      const both = sameWay(m.total, f.total);
      out.push({ ...base, market: 'total', side: over ? 'Over' : 'Under', score: Math.abs(m.total) / t.total + (both ? 0.5 : 0), both,
        pick: `${over ? 'Over' : 'Under'} ${best.line} ${odds(best.price)}`.trim(), book: BOOKS[best.book], line: best.line, price: best.price,
        why: `Total moved ${Math.abs(m.total)} ${over ? 'up' : 'down'}${both ? ' at both books' : ''}` });
    }
  }

  // Moneyline: the side whose implied chance rose the most
  const homeUp = m.mlHome ?? 0, awayUp = m.mlAway ?? 0;
  const lead = Math.abs(homeUp) >= Math.abs(awayUp) ? ['home', homeUp] : ['away', awayUp];
  if (lead[1] > 0 && lead[1] >= t.ml) {
    const team = lead[0] === 'home' ? g.home : g.away;
    const best = bestMl(g.ml[lead[0]], fd.ml[lead[0]]);
    const fdShift = lead[0] === 'home' ? f.mlHome : f.mlAway;
    const both = fdShift != null && fdShift > 0;
    if (best) {
      out.push({ ...base, market: 'ml', side: team, score: lead[1] / t.ml + (both ? 0.5 : 0), both,
        pick: `${team} ML ${odds(best.price)}`.trim(), book: BOOKS[best.book], line: null, price: best.price,
        why: `${team} up ${lead[1]} points in win chance${both ? ' at both books' : ''}` });
    }
  }
  return out;
}

/** The strongest lean per game, best first. */
function topMoves(games, league, count = SHOW) {
  const best = [];
  for (const g of games) {
    const c = candidates(g, league).sort((a, b) => b.score - a.score)[0];
    if (c) best.push(c);
  }
  return best.sort((a, b) => b.score - a.score).slice(0, count);
}

/** Quietly remembers each lean once so a record can be graded later. Never shown. */
function record(leagueKey, moves) {
  if (!moves.length) return;
  let log = [];
  try { log = JSON.parse(fs.readFileSync(LOG, 'utf8')); } catch { /* first run */ }
  const seen = new Set(log.map(l => `${l.gameId}|${l.market}|${l.side}`));
  for (const mv of moves) {
    const key = `${mv.gameId}|${mv.market}|${mv.side}`;
    if (seen.has(key)) continue;
    log.push({ t: Date.now(), league: leagueKey, gameId: mv.gameId, start: mv.start, market: mv.market, side: mv.side, pick: mv.pick, book: mv.book, line: mv.line, price: mv.price, score: Math.round(mv.score * 100) / 100 });
  }
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.writeFileSync(LOG, JSON.stringify(log.slice(-2000)));
}

module.exports = { topMoves, record, candidates };
