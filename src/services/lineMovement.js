// Remembers the first line we saw for each game and works out how far it has moved since.
// Stored privately in data/ (never shown as a history or export, per SharpAPI's terms); boards only show the change.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'line-snapshots.json');
const KEEP_MS = 36 * 3600_000; // drop games well after they've started
const TRAIL_MAX = 120;

const prob = (american) => (american == null ? null : american < 0 ? -american / (-american + 100) : 100 / (american + 100));

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; }
}
function save(store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(store));
}

const snap = (b) => ({
  spread: b.spread.homeLine ?? null,
  total: b.total.line ?? null,
  mlHome: b.ml.home ?? null,
  mlAway: b.ml.away ?? null,
});
// DraftKings is the main set; FanDuel is stored alongside it (internal only, for later alerts)
const snapshot = (g) => ({ ...snap(g), fd: snap(g.fd || { spread: {}, total: {}, ml: {} }) });

const round = (n, step) => Math.round(n / step) * step;

/** Change from the first line we saw. Spread is the home team's line; moneyline is the shift in implied chance (points). */
function diff(open, now) {
  const d = {};
  if (open.spread != null && now.spread != null) d.spread = round(now.spread - open.spread, 0.5);
  if (open.total != null && now.total != null) d.total = round(now.total - open.total, 0.5);
  for (const side of ['Home', 'Away']) {
    const a = prob(open[`ml${side}`]), b = prob(now[`ml${side}`]);
    if (a != null && b != null) d[`ml${side}`] = Math.round((b - a) * 1000) / 10; // e.g. +2.4 points
  }
  return d;
}

/**
 * Adds `move` to every game and saves the new snapshot.
 * @param {Array} games from sharpApi.fetchGames
 * @param {{persist?: boolean, store?: object}} [opts] persist:false leaves the file alone (previews); store is for tests
 */
function track(games, { persist = true, store = load() } = {}) {
  const now = Date.now();

  for (const g of games) {
    const cur = snapshot(g);
    const rec = store[g.id] || (store[g.id] = { open: cur, firstSeen: now, start: g.start, trail: [], realMl: true });
    rec.start = g.start;
    // Until 2027-01-02 hockey moneylines were 3-way regulation prices (see sharpApi.js): an opener from then is dropped, never compared
    if (g.league === 'nhl' && !rec.realMl) {
      for (const o of [rec.open, rec.open.fd]) if (o) { o.mlHome = null; o.mlAway = null; }
      rec.realMl = true;
    }
    // A moneyline we didn't have at first counts from when it first shows up
    for (const [o, c] of [[rec.open, cur], [rec.open.fd, cur.fd]]) {
      if (o && c) for (const k of ['mlHome', 'mlAway']) if (o[k] == null && c[k] != null) o[k] = c[k];
    }
    const last = rec.trail[rec.trail.length - 1];
    if (!last || JSON.stringify(last.s) !== JSON.stringify(cur)) rec.trail.push({ t: now, s: cur });
    if (rec.trail.length > TRAIL_MAX) rec.trail.splice(0, rec.trail.length - TRAIL_MAX);
    g.move = diff(rec.open, cur);
    g.moveFd = rec.open.fd ? diff(rec.open.fd, cur.fd) : {};
    g.trackedSince = rec.firstSeen;
  }

  for (const [id, rec] of Object.entries(store)) {
    if (now - new Date(rec.start).getTime() > KEEP_MS) delete store[id];
  }
  if (persist) save(store);
  return games;
}

module.exports = { track, diff, prob };
