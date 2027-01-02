// Lines Lab math: no files, no network, so all of it can be tested.
// A game record is { id, league, away, home, start, snaps: [{ t, dk, fd }] }, where dk and fd are packed lines (see pack).
// The last snapshot is the closing line: the boards only see games that haven't started.

// Packed line: [home spread, home spread price, away spread price, total, over price, under price, home ML, away ML]
const S = 0, SHO = 1, SAO = 2, T = 3, OV = 4, UN = 5, MH = 6, MA = 7;
const pack = (b = {}) => {
  const s = b.spread || {}, t = b.total || {}, m = b.ml || {};
  const homeLine = s.homeLine ?? (s.awayLine == null ? null : -s.awayLine);
  return [homeLine, s.homeOdds, s.awayOdds, t.line, t.overOdds, t.underOdds, m.home, m.away].map(v => (v == null || Number.isNaN(v) ? null : v));
};
const sameSnap = (a, b) => !!a && !!b && JSON.stringify(a.dk) === JSON.stringify(b.dk) && JSON.stringify(a.fd) === JSON.stringify(b.fd);

const prob = (p) => (p == null ? null : p < 0 ? -p / (-p + 100) : 100 / (p + 100));
const win = (p) => (p == null ? 100 / 110 : p > 0 ? p / 100 : 100 / -p);
const round = (n, step) => Math.round(n / step) * step;
const other = (k) => ({ home: 'away', away: 'home', over: 'under', under: 'over' }[k]);

// Smallest move that counts, by league (same as the boards' Move Watch)
const MIN = {
  default: { spread: 1, total: 1.5, ml: 3 },
  nhl: { spread: Infinity, total: 0.5, ml: 3 },
  ufc: { spread: Infinity, total: Infinity, ml: 4 },
};
const min = (league) => MIN[league] || MIN.default;

/** How one book moved from open to now: spread and total in points, moneyline in win-chance points. */
function move(open, now) {
  if (!open || !now) return {};
  const d = {};
  if (open[S] != null && now[S] != null) d.spread = round(now[S] - open[S], 0.5);
  if (open[T] != null && now[T] != null) d.total = round(now[T] - open[T], 0.5);
  for (const [k, i] of [['home', MH], ['away', MA]]) {
    const a = prob(open[i]), b = prob(now[i]);
    if (a != null && b != null) d[k] = Math.round((b - a) * 1000) / 10;
  }
  return d;
}
// DraftKings leads, as on the boards; FanDuel stands in when DraftKings has no line
const lead = (rec, i) => {
  const o = rec.snaps[0], n = rec.snaps[i];
  const dk = move(o.dk, n.dk), fd = move(o.fd, n.fd);
  const pick = (k) => (dk[k] != null ? dk[k] : fd[k]);
  return { spread: pick('spread'), total: pick('total'), home: pick('home'), away: pick('away'), dk, fd };
};
/** The team whose win chance rose the most, if it rose by at least `need` points. */
function riser(m, need) {
  const h = m.home ?? 0, a = m.away ?? 0;
  const [side, pts] = h >= a ? ['home', h] : ['away', a]; // the bigger rise, not the bigger change (prices carry the book's cut)
  return pts > 0 && pts >= need ? { side, pts } : null;
}

/** Best number of the two books for one side at a snapshot: { line, price, book }. */
function best(snap, market, key) {
  const books = [['DraftKings', snap.dk], ['FanDuel', snap.fd]].filter(([, b]) => b);
  const offers = books.map(([book, b]) => {
    if (market === 'ml') return { book, line: null, price: b[key === 'home' ? MH : MA] };
    if (market === 'spread') return { book, line: b[S] == null ? null : (key === 'home' ? b[S] : -b[S]), price: b[key === 'home' ? SHO : SAO] };
    return { book, line: b[T], price: b[key === 'over' ? OV : UN] };
  }).filter(o => (market === 'ml' ? o.price != null : o.line != null));
  if (!offers.length) return null;
  // A higher spread is better for that side; over wants the lower total, under the higher; then the better price
  const better = (a, b) => {
    if (market !== 'ml' && a.line !== b.line) return market === 'total' && key === 'over' ? a.line < b.line : a.line > b.line;
    return (prob(a.price) ?? 0.5238) < (prob(b.price) ?? 0.5238);
  };
  return offers.reduce((x, y) => (better(y, x) ? y : x));
}

const sideName = (rec, key) => (key === 'over' ? 'Over' : key === 'under' ? 'Under' : rec[key]);
const make = (rec, market, key, at, why) => {
  const b = best(rec.snaps[at], market, key);
  if (!b || (market === 'ml' && b.price == null)) return null;
  return { gameId: rec.id, league: rec.league, start: rec.start, t: rec.snaps[at].t, market, key, side: sideName(rec, key), line: b.line, price: b.price, book: b.book, why, matchup: `${rec.away} @ ${rec.home}` };
};
const TEAM_LEAGUES = ['nfl', 'nba', 'ncaab', 'nhl'];
const HOUR = 3600_000;
const startMs = (rec) => new Date(rec.start).getTime();
const sameWay = (a, b, need) => a != null && b != null && Math.abs(a) >= need && Math.abs(b) >= need && Math.sign(a) === Math.sign(b);
const EARLY_HOURS = 3; // an early move has to show up at least this long before tip
const ACT_AFTER = 15 * 60_000; // an injury pick takes the line 15 minutes after the news, the time it takes to act on it

/**
 * Edge ideas. Each one looks at a game at one snapshot (the close, for grading; the latest, for "today")
 * and returns the picks it would make. `found` marks ideas that came out of digging through past data,
 * so their record from before tracking began proves nothing. `early` ideas bet at an earlier snapshot
 * of their own, at the price shown then, so how that price did against the close matters most.
 */
const IDEAS = [
  {
    id: 'nhl-ml-follow', found: true, name: 'Hockey moneyline: follow the money',
    about: "NHL team whose win chance rose 3+ points since we first saw the line. Bet at the closing price.",
    picks(rec, at) {
      if (rec.league !== 'nhl') return [];
      const r = riser(lead(rec, at), 3);
      return r ? [make(rec, 'ml', r.side, at, `Win chance up ${r.pts} points`)] : [];
    },
  },
  {
    id: 'nhl-ml-dog', found: true, name: 'Hockey underdogs getting money',
    about: 'Same as above, but only underdogs at +150 or longer.',
    picks(rec, at) {
      return IDEAS[0].picks(rec, at).filter(p => p && p.price >= 150);
    },
  },
  {
    id: 'nhl-ml-flip', found: true, name: 'Hockey line flipped back',
    about: 'NHL moneyline moved 3+ points toward one team, then swung 3+ points to the other. Bet the late side (often goalie news).',
    picks(rec, at) {
      if (rec.league !== 'nhl') return [];
      const now = riser(lead(rec, at), 3);
      if (!now) return [];
      for (let j = 1; j < at; j++) {
        const then = riser(lead(rec, j), 3);
        if (then && then.side !== now.side) return [make(rec, 'ml', now.side, at, `Swung from ${sideName(rec, then.side)} to ${sideName(rec, now.side)}`)];
      }
      return [];
    },
  },
  {
    id: 'fade-moves', found: true, name: 'Bet against NBA, college and NFL moves',
    about: 'Spread moved 1+ point or total moved 1.5+: take the other side at the closing number.',
    picks(rec, at) { return spreadTotalMoves(rec, at, true); },
  },
  {
    id: 'follow-moves', found: false, control: true, name: 'Follow NBA, college and NFL moves',
    about: 'The opposite of the idea above, kept as a comparison.',
    picks(rec, at) { return spreadTotalMoves(rec, at, false); },
  },
  {
    id: 'both-books', found: false, name: 'Both books moved together',
    about: 'DraftKings and FanDuel both moved the same way past the Move Watch size. Follow it at the closing number.',
    picks(rec, at) {
      if (!TEAM_LEAGUES.includes(rec.league)) return [];
      const m = lead(rec, at), t = min(rec.league), out = [];
      if (sameWay(m.dk.spread, m.fd.spread, t.spread)) out.push(make(rec, 'spread', m.dk.spread < 0 ? 'home' : 'away', at, `Spread moved ${Math.abs(m.dk.spread)} at both books`));
      if (sameWay(m.dk.total, m.fd.total, t.total)) out.push(make(rec, 'total', m.dk.total > 0 ? 'over' : 'under', at, `Total moved ${Math.abs(m.dk.total)} at both books`));
      const rd = riser(m.dk, t.ml), rf = riser(m.fd, t.ml);
      if (rd && rf && rd.side === rf.side) out.push(make(rec, 'ml', rd.side, at, `Win chance up ${rd.pts} points at both books`));
      return out;
    },
  },
  {
    id: 'nba-early-move', found: false, early: true, name: 'NBA early movers',
    about: 'DraftKings and FanDuel both moved an NBA spread 1+ point the same way, 3+ hours before tip. Bet it right then, at that price, not at the close.',
    picks(rec, at) {
      if (rec.league !== 'nba') return [];
      const cut = startMs(rec) - EARLY_HOURS * HOUR;
      for (let j = 1; j <= at && rec.snaps[j].t <= cut; j++) {
        const m = lead(rec, j);
        if (!sameWay(m.dk.spread, m.fd.spread, 1)) continue;
        const hrs = Math.floor((startMs(rec) - rec.snaps[j].t) / HOUR);
        return [make(rec, 'spread', m.dk.spread < 0 ? 'home' : 'away', j, `Both books moved ${Math.abs(m.dk.spread)}, ${hrs} hours before tip`)];
      }
      return [];
    },
  },
  {
    id: 'nba-injury-news', found: false, early: true, name: 'NBA injury news',
    about: "A team's top scorer, passer or rebounder is ruled out after the line opened, and the spread hasn't moved 1 point for it yet. Bet the other team 15 minutes after the news, at that price.",
    picks(rec, at) {
      if (rec.league !== 'nba' || !rec.news?.length) return [];
      for (const n of [...rec.news].sort((a, b) => a.t - b.t)) {
        const act = n.t + ACT_AFTER;
        if (n.t <= rec.snaps[0].t || act >= startMs(rec)) continue; // news before the open is already in the line
        let j = 0;
        while (j < at && rec.snaps[j + 1].t <= act) j++; // the line still on offer when we act
        const bet = other(n.side);
        const moved = lead(rec, j).spread ?? 0; // home line, open to then
        const toward = bet === 'home' ? -moved : moved; // points it already moved for the team we'd bet
        if (toward >= 1) continue; // the books beat us to it
        const p = make(rec, 'spread', bet, j, `${n.player} (${n.role}) ruled out, line had moved ${Math.max(0, toward)}`);
        if (p) return [{ ...p, t: Math.max(p.t, act) }];
      }
      return [];
    },
  },
];
function spreadTotalMoves(rec, at, fade) {
  if (!['nfl', 'nba', 'ncaab'].includes(rec.league)) return [];
  const m = lead(rec, at), t = min(rec.league), out = [];
  if (m.spread != null && Math.abs(m.spread) >= t.spread) {
    const moved = m.spread < 0 ? 'home' : 'away'; // the home line dropping means money on the home team
    out.push(make(rec, 'spread', fade ? other(moved) : moved, at, `Spread moved ${Math.abs(m.spread)} toward ${sideName(rec, moved)}`));
  }
  if (m.total != null && Math.abs(m.total) >= t.total) {
    const moved = m.total > 0 ? 'over' : 'under';
    out.push(make(rec, 'total', fade ? other(moved) : moved, at, `Total moved ${Math.abs(m.total)} ${m.total > 0 ? 'up' : 'down'}`));
  }
  return out;
}
const ideaPicks = (idea, rec, at) => idea.picks(rec, at).filter(Boolean);

// ── Injury news ──
/**
 * Key players newly ruled out, from the lab's injury log for one ESPN game: [{ t, side, player, role }], with side in
 * ESPN's home/away. Newly means we saw the player listed as something else, or not listed at all, first: a player who
 * was already out when we started watching his team is in the opening line.
 */
function injuryNews(g) {
  const out = [];
  for (const [k, p] of Object.entries(g?.players || {})) {
    const role = g.key?.[k];
    const since = g.since?.[p.side];
    if (!role || since == null) continue;
    p.hist.forEach(([t, status], i) => {
      if (status !== 'Out') return;
      const isNew = i ? p.hist[i - 1][1] !== 'Out' : t > since;
      if (isNew) out.push({ t, side: p.side, player: p.name, role: `${g[p.side]?.abbreviation || 'team'}'s ${role}` });
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

// ── Grading ──
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const lastWord = (s) => norm(String(s || '').trim().split(/\s+/).pop());
/** Which ESPN team a book's name means: exact name, place, start of name, part of name, then nickname. One team must pass. */
function espnSide(name, final) {
  const k = norm(name);
  if (!k || !final) return null;
  const tests = [t => norm(t.name) === k, t => norm(t.location) === k, t => norm(t.name).startsWith(k), t => norm(t.name).includes(k), t => lastWord(t.name) === lastWord(name)];
  for (const test of tests) {
    const h = test(final.home), a = test(final.away);
    if (h !== a) return h ? 'home' : 'away';
  }
  return null;
}
/** win | loss | push | null (can't tell which team) for one pick against an ESPN final. */
function grade(pick, final) {
  if (!final || final.status !== 'final') return null;
  const hs = final.home.score, as = final.away.score;
  if (pick.market === 'total') {
    const over = pick.key ? pick.key === 'over' : /^over$/i.test(pick.side);
    const m = over ? hs + as - pick.line : pick.line - (hs + as);
    return m > 0 ? 'win' : m < 0 ? 'loss' : 'push';
  }
  // A lab pick knows its side; a logged Move Watch pick only has the team's name
  let side = pick.key && final.flipped != null ? (final.flipped ? other(pick.key) : pick.key) : null;
  if (!side) side = espnSide(pick.side, final);
  if (!side) return null;
  const mine = side === 'home' ? hs : as, theirs = side === 'home' ? as : hs;
  const m = pick.market === 'spread' ? mine + (pick.line ?? 0) - theirs : mine - theirs;
  return m > 0 ? 'win' : m < 0 ? 'loss' : 'push';
}
const units = (res, price) => (res === 'win' ? win(price) : res === 'loss' ? -1 : 0);

/**
 * Closing line value of a pick against its game's last line: positive means the pick got a better number
 * than the close. Spread and total in points; moneyline in win-chance points.
 */
function clv(pick, rec) {
  if (!rec?.snaps?.length) return null;
  const close = rec.snaps[rec.snaps.length - 1];
  if (close.t <= pick.t) return null; // nothing after the pick
  const key = pick.key || (pick.market === 'total' ? (/^over$/i.test(pick.side) ? 'over' : 'under') : norm(pick.side) === norm(rec.home) ? 'home' : norm(pick.side) === norm(rec.away) ? 'away' : null);
  if (!key) return null;
  const c = best(close, pick.market, key);
  if (!c) return null;
  if (pick.market === 'ml') return c.price == null || pick.price == null ? null : Math.round((prob(c.price) - prob(pick.price)) * 1000) / 10;
  if (pick.line == null || c.line == null) return null;
  return pick.market === 'total' && key === 'over' ? c.line - pick.line : pick.line - c.line;
}

// ── Records and verdicts ──
function stats(rows) {
  const g = rows.filter(r => r.res);
  const w = g.filter(r => r.res === 'win').length, l = g.filter(r => r.res === 'loss').length, p = g.filter(r => r.res === 'push').length;
  const u = g.map(r => r.units);
  const total = u.reduce((s, x) => s + x, 0);
  const n = g.length, mean = n ? total / n : 0;
  const sd = n > 1 ? Math.sqrt(u.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
  const z = n > 1 && sd > 0 ? mean / (sd / Math.sqrt(n)) : 0;
  return { n, w, l, p, units: Math.round(total * 100) / 100, roi: n ? Math.round(mean * 1000) / 10 : 0, winPct: w + l ? Math.round((w / (w + l)) * 1000) / 10 : 0, z: Math.round(z * 100) / 100 };
}
/** Plain-words verdict. An edge is only called when a result this good would come from luck about 1 time in 40. */
function verdict(s) {
  if (s.n < 40) return { tag: 'early', text: `Too early (${s.n} of 40 picks)` };
  if (s.z >= 2) return { tag: 'edge', text: 'Possible edge' };
  if (s.z >= 1) return { tag: 'watch', text: 'Worth watching' };
  if (s.z <= -1.5) return { tag: 'losing', text: 'Losing' };
  return { tag: 'none', text: 'No edge yet' };
}
/** Running units over time, oldest first, for a chart. */
function curve(rows) {
  let run = 0;
  return rows.filter(r => r.res).sort((a, b) => new Date(a.start) - new Date(b.start)).map(r => [new Date(r.start).getTime(), Math.round((run += r.units) * 100) / 100]);
}

module.exports = { pack, sameSnap, prob, move, riser, best, IDEAS, ideaPicks, injuryNews, other, espnSide, grade, units, clv, stats, verdict, curve, MIN, norm };
