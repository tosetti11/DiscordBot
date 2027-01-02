// SharpAPI client (free tier: DraftKings + FanDuel, 12 requests a minute, 60s delay).
// Terms: https://sharpapi.io/terms. Anything we show from this must carry the credit "Data provided by SharpAPI".
const { readSecret } = require('../config/secrets');

const BASE = 'https://api.sharpapi.io/api/v1';
const PRIMARY = 'draftkings'; // the book the movement arrows follow
const SECOND = 'fanduel';
const MIN_GAP_MS = 6000; // 12 a minute is the cap, so one call every 6 seconds is the most we make
const CREDIT = 'Data provided by SharpAPI';
const CREDIT_URL = 'https://sharpapi.io';

// The spread market has a different name in some leagues
const SPREAD_MARKET = { nhl: 'puck_line', mlb: 'run_line' };
const TOTAL_MARKET = { nhl: 'total_goals', mlb: 'total_runs' };

let lastCall = 0;
let queue = Promise.resolve();

function get(pathAndQuery) {
  // One at a time, spaced out, so a slow refresh can never trip the rate limit
  queue = queue.then(async () => {
    const key = readSecret('SHARPAPI_KEY', 'sharpapi.key');
    if (!key) throw new Error('SharpAPI key not found');
    const wait = lastCall + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
    const res = await fetch(`${BASE}/${pathAndQuery}`, { headers: { 'X-API-Key': key } });
    if (res.status === 429) throw new Error('SharpAPI rate limited');
    if (!res.ok) throw new Error(`SharpAPI ${res.status}`);
    return res.json();
  });
  const result = queue;
  queue = queue.catch(() => {}); // a failure must not block the next call
  return result;
}

async function mainLines(league, market) {
  const rows = [];
  let offset = 0;
  for (let page = 0; page < 5; page++) {
    const j = await get(`odds?league=${league}&market=${market}&is_main_line=true&limit=200&offset=${offset}`);
    rows.push(...(j.data || []));
    if (!j.pagination?.has_more) break;
    offset = j.pagination.next_offset;
  }
  return rows.filter(r => !r.is_alternate_line);
}

/**
 * Upcoming (not yet started) games for a league, each with its main spread, total and moneyline
 * from DraftKings (top level) and FanDuel (g.fd).
 * @returns {Promise<Array>} sorted by start time
 */
async function fetchGames(league, { moneylineOnly = false } = {}) {
  const [ml, spread, total] = await Promise.all([
    mainLines(league, 'moneyline'),
    moneylineOnly ? [] : mainLines(league, SPREAD_MARKET[league] || 'point_spread'),
    moneylineOnly ? [] : mainLines(league, TOTAL_MARKET[league] || 'total_points'),
  ]);
  return buildGames(league, ml, spread, total);
}

/** The feed's rows for one league, put together into games. Kept apart from the requests so it can be tested. */
function buildGames(league, ml, spread, total, now = Date.now()) {
  const games = new Map();
  const blank = () => ({ ml: {}, spread: {}, total: {} });
  const game = (r) => {
    if (!games.has(r.event_id)) {
      games.set(r.event_id, { id: r.event_id, league, away: r.away_team, home: r.home_team, start: r.event_start_time, live: !!r.is_live, ...blank(), fd: blank() });
    }
    return games.get(r.event_id);
  };
  // DraftKings fills the main fields, FanDuel fills g.fd; any other book on the account is ignored
  const slot = (g, r) => (r.sportsbook === PRIMARY ? g : r.sportsbook === SECOND ? g.fd : null);

  for (const r of ml) {
    // Hockey's moneyline request also sends the 3-way regulation-time line (a draw, and plus money on both teams).
    // Until 2027-01-02 that one won here by coming last; only the real moneyline, which counts overtime, is kept.
    if (r.market_type && r.market_type !== 'moneyline') continue;
    const g = game(r), t = slot(g, r), side = r.team_side || r.selection_type;
    if (t && side !== 'draw') t.ml[side] = r.odds_american;
  }
  for (const r of spread) {
    const g = game(r), t = slot(g, r);
    if (!t) continue;
    if (r.team_side === 'home') { t.spread.homeLine = r.line; t.spread.homeOdds = r.odds_american; }
    else if (r.team_side === 'away') { t.spread.awayLine = r.line; t.spread.awayOdds = r.odds_american; }
  }
  for (const r of total) {
    const g = game(r), t = slot(g, r);
    if (!t) continue;
    t.total.line = r.line;
    if (/over/i.test(r.selection)) t.total.overOdds = r.odds_american; else t.total.underOdds = r.odds_american;
  }

  return mergeSplitEvents([...games.values()])
    .filter(g => !g.live && new Date(g.start).getTime() > now && (g.ml.home != null || g.ml.away != null || g.fd.ml.home != null || g.fd.ml.away != null))
    .sort((a, b) => new Date(a.start) - new Date(b.start));
}

// The books sometimes list one matchup as two events (different date or spelling), each with only one book's lines
const norm = (name) => String(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
const pairKey = (g) => [norm(g.away), norm(g.home)].sort().join('|');
const hasLines = (b) => b.ml.home != null || b.ml.away != null || b.spread.homeLine != null || b.total.line != null;

function mergeSplitEvents(list) {
  const dkOnly = list.filter(g => hasLines(g) && !hasLines(g.fd));
  const fdOnly = list.filter(g => !hasLines(g) && hasLines(g.fd));
  const gone = new Set();
  for (const g of dkOnly) {
    const partner = fdOnly.find(p => !gone.has(p) && pairKey(p) === pairKey(g));
    if (!partner) continue;
    const flipped = norm(partner.home) === norm(g.away); // the other book lists the teams the other way round
    const f = partner.fd;
    g.fd = flipped
      ? {
        ml: { home: f.ml.away, away: f.ml.home },
        spread: { homeLine: f.spread.awayLine, awayLine: f.spread.homeLine, homeOdds: f.spread.awayOdds, awayOdds: f.spread.homeOdds },
        total: f.total,
      }
      : f;
    gone.add(partner);
  }
  return list.filter(g => !gone.has(g));
}

module.exports = { fetchGames, buildGames, CREDIT, CREDIT_URL };
