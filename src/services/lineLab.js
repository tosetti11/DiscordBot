// Lines Lab: a private archive of every line the boards pull, graded against final scores, to look for an edge.
// Owner-only. SharpAPI's terms (5.3) allow keeping data for our own analysis for as long as we like, but showing
// closing lines, closing-line value or line history to anyone else needs a separate agreement, so none of this
// leaves the owner's page, and there is no export.
const fs = require('fs');
const path = require('path');
const espn = require('./espn');
const M = require('./lineLabMath');

const DIR = process.env.LINE_LAB_DIR || path.join(__dirname, '..', '..', 'data', 'lab'); // the env var points tests at a copy
const GAMES = path.join(DIR, 'games'); // one file per game day (Eastern), keyed by the book's game id
const FINALS = path.join(DIR, 'finals.json');
const LEANS = path.join(DIR, 'leans.json'); // every Move Watch pick, kept for good (the boards' own log keeps 2,000)
const META = path.join(DIR, 'meta.json');
const INJURIES = path.join(DIR, 'injuries.json'); // NBA injury list changes, by ESPN game id (free ESPN data, not SharpAPI)
const SIGNALS = path.join(DIR, '..', 'line-signals.json');
const SNAPSHOTS = path.join(DIR, '..', 'line-snapshots.json');

const HOUR = 3600_000;
const MAX_SNAPS = 400;
const SPORT = { nfl: 'nfl', nba: 'nba', nhl: 'nhl', ncaab: 'ncaa_mbb' }; // fights aren't graded yet
const CREDIT = 'Data provided by SharpAPI';

// Until 2027-01-02 the feed's hockey moneylines were 3-way regulation prices (see sharpApi.js). They are dropped, not
// graded: a hockey game saved before the fix keeps its puck lines and totals, and has no moneyline until a real one comes in.
function dropRegulationMl(rec) {
  if (rec.league !== 'nhl' || rec.realMl) return rec;
  for (const s of rec.snaps || []) for (const b of [s.dk, s.fd]) if (b) { b[6] = null; b[7] = null; }
  rec.realMl = true;
  return rec;
}
const oldHockeyMl = (l, from) => l.league === 'nhl' && l.market === 'ml' && !(l.t >= from); // a Move Watch pick made at a regulation price
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v));
  fs.renameSync(`${f}.tmp`, f); // a crash mid-write never leaves half a file
}
const etDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const dayFile = (day) => path.join(GAMES, `${day}.json`);
const ms = (iso) => new Date(iso).getTime();

/** Saves a snapshot of every game a board pulled. Called by the boards on each refresh; never throws. */
function archive(league, games) {
  try {
    const now = Date.now();
    const touched = new Map();
    for (const g of games || []) {
      if (!g?.id || !g.start) continue;
      const day = etDay(g.start);
      if (!touched.has(day)) touched.set(day, readJson(dayFile(day), {}));
      const store = touched.get(day);
      const rec = store[g.id] || (store[g.id] = { id: g.id, league, away: g.away, home: g.home, start: g.start, snaps: [], realMl: true });
      dropRegulationMl(rec);
      Object.assign(rec, { away: g.away, home: g.home, start: g.start });
      delete rec.guessed; // the book's own names replace the ones read from the id
      const snap = { t: now, dk: M.pack(g), fd: M.pack(g.fd) };
      if (!M.sameSnap(rec.snaps[rec.snaps.length - 1], snap)) rec.snaps.push(snap);
      if (rec.snaps.length > MAX_SNAPS) rec.snaps.splice(1, rec.snaps.length - MAX_SNAPS); // the opener stays
    }
    for (const [day, store] of touched) writeJson(dayFile(day), store);
  } catch (e) {
    console.error('[Lab] Archive failed:', e.message);
  }
}

function loadAll() {
  const all = {};
  let files = [];
  try { files = fs.readdirSync(GAMES).filter(f => f.endsWith('.json')); } catch { return all; }
  for (const f of files) {
    for (const rec of Object.values(readJson(path.join(GAMES, f), {}))) {
      const had = all[rec.id];
      // A game moved to another day is in two files: keep the newer copy
      if (!had || (rec.snaps.at(-1)?.t || 0) > (had.snaps.at(-1)?.t || 0)) all[rec.id] = rec;
    }
  }
  return all;
}

/** Copies the boards' Move Watch log into the lab's own permanent list. */
function syncLeans() {
  const kept = readJson(LEANS, []);
  const seen = new Set(kept.map(l => `${l.gameId}|${l.market}|${l.side}`));
  let added = 0;
  for (const l of readJson(SIGNALS, [])) {
    const k = `${l.gameId}|${l.market}|${l.side}`;
    if (seen.has(k)) continue;
    seen.add(k); kept.push(l); added++;
  }
  if (added) writeJson(LEANS, kept);
  return kept;
}

/** One time: the boards' last 36 hours of movement, so the lab doesn't start empty. Spread and total prices weren't kept. */
function seed() {
  const old = readJson(SNAPSHOTS, {});
  const byDay = new Map();
  // Old games kept no team names. The id lists the two teams in ABC order, not away then home, so which is home is unknown
  // until the board names it or ESPN has the final. The old prices are the real home team's.
  const title = (slug) => slug.replace(/[-+]/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()); // 'trail-blazers' -> 'Trail Blazers'
  const packOld = (s = {}) => [s.spread ?? null, null, null, s.total ?? null, null, null, s.mlHome ?? null, s.mlAway ?? null];
  for (const [id, r] of Object.entries(old)) {
    const m = id.match(/^([a-z]+)_([^_]+)_([^_]+)_\d{4}-\d{2}-\d{2}_b\d+$/);
    if (!m || !r?.trail?.length || !r.start) continue;
    const day = etDay(r.start);
    if (!byDay.has(day)) byDay.set(day, readJson(dayFile(day), {}));
    const store = byDay.get(day);
    if (store[id]) continue;
    store[id] = { id, league: m[1], away: title(m[2]), home: title(m[3]), start: r.start, seeded: true, guessed: true, snaps: r.trail.map(x => ({ t: x.t, dk: packOld(x.s), fd: packOld(x.s?.fd) })) };
  }
  for (const [day, store] of byDay) writeJson(dayFile(day), store);
}

// ── Final scores ──
const teamText = (t) => M.norm([t.name, t.location, t.abbreviation, t.shortName].join(' '));
const hits = (team, key) => { const k = M.norm(key); return !!k && (teamText(team).includes(k) || M.norm(String(team.name).split(' ').pop()) === k); };
const slugs = (id) => (id.match(/^[a-z]+_([^_]+)_([^_]+)_\d{4}-\d{2}-\d{2}_b\d+$/) || []).slice(1);

/** The ESPN game for a book's game: within 4 hours of its start, both teams matching, on opposite sides. */
function findEspn(g, games) {
  const [a, b] = slugs(g.id);
  const keys = [[g.away, g.home], [a, b]].filter(([x, y]) => x && y);
  return games.find(e => Math.abs(ms(e.startTime) - ms(g.start)) < 4 * HOUR
    && keys.some(([x, y]) => (hits(e.away, x) && hits(e.home, y)) || (hits(e.away, y) && hits(e.home, x))));
}
const team = (t) => ({ name: t.name, location: t.location, abbr: t.abbreviation, score: t.score });

/** True when the book lists the teams the other way round from ESPN. A guessed game's prices are the real home team's: ESPN's. */
function flippedFor(g, f, found) {
  if (g.guessed) return false;
  const side = g.home ? M.espnSide(g.home, f) : null;
  const [, slugHome] = slugs(g.id);
  return side ? side === 'away' : slugHome && found ? hits(found.away, slugHome) : null;
}

let finalsRunning = false;
/** Looks up final scores for games that should be over. Runs every 30 minutes. */
async function updateFinals() {
  if (finalsRunning) return;
  finalsRunning = true;
  try {
    const finals = readJson(FINALS, {});
    const games = new Map(Object.values(loadAll()).map(r => [r.id, r]));
    for (const l of syncLeans()) if (!games.has(l.gameId)) games.set(l.gameId, { id: l.gameId, league: l.league, start: l.start });
    const now = Date.now();
    const todo = [...games.values()].filter(g => {
      const f = finals[g.id];
      return SPORT[g.league] && !(f && ['final', 'none'].includes(f.status)) && now > ms(g.start) + 3 * HOUR && !(f?.checked && now - f.checked < 25 * 60_000);
    });
    const days = new Map();
    const schedule = async (sport, ymd) => {
      const k = `${sport}${ymd}`;
      if (!days.has(k)) days.set(k, await espn.getTodaysGames(sport, ymd).catch(() => Object.assign([], { failed: true })));
      return days.get(k);
    };
    for (const g of todo) {
      const sport = SPORT[g.league];
      const ymds = [...new Set([etDay(g.start), etDay(ms(g.start) - 24 * HOUR)])].map(d => d.replace(/-/g, ''));
      let found = null, failed = false;
      for (const d of ymds) {
        const list = await schedule(sport, d);
        if (list.failed) failed = true;
        found = findEspn(g, list || []);
        if (found) break;
      }
      const old = now - ms(g.start) > 3 * 24 * HOUR;
      if (found && found.completed && /FINAL/i.test(found.status)) {
        const f = { status: 'final', espnId: String(found.id), name: found.name, home: team(found.home), away: team(found.away), checked: now };
        f.flipped = flippedFor(g, f, found);
        finals[g.id] = f;
      } else {
        finals[g.id] = { status: old && !failed ? 'none' : 'pending', checked: now, ...(found ? { espnId: String(found.id), espnStatus: found.status } : {}) };
      }
    }
    if (todo.length) writeJson(FINALS, finals);
  } finally {
    finalsRunning = false;
  }
}

// ── NBA injury news ──
const NBA_API = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const ROLE = { pointsPerGame: 'top scorer', assistsPerGame: 'top passer', reboundsPerGame: 'top rebounder' };
const teamOf = (t) => ({ id: String(t.id), name: t.name, location: t.location, abbreviation: t.abbreviation, shortName: t.shortName });
const getJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`ESPN ${res.status}`);
  return res.json();
};
/** Each team's season leaders in points, assists and rebounds: their key players. Players who are out stay listed. */
function addLeaders(g, summary) {
  for (const t of summary?.leaders || []) {
    const side = String(t.team?.id) === g.home.id ? 'home' : String(t.team?.id) === g.away.id ? 'away' : null;
    if (!side) continue;
    for (const c of t.leaders || []) {
      const a = c.leaders?.[0]?.athlete;
      if (ROLE[c.name] && a?.displayName && !g.key[M.norm(a.displayName)]) g.key[M.norm(a.displayName)] = ROLE[c.name];
    }
  }
}

/**
 * Writes one check of the injury list into the log: a player's status is saved only when it changes, and null means
 * he came off the list. A team's list is about its next game, so a game only takes a team's list while it is that
 * team's next game (a back-to-back's second game waits until the first has started).
 */
function recordInjuries(store, games, lists, now) {
  const next = new Map();
  for (const g of [...games].sort((a, b) => ms(a.startTime) - ms(b.startTime))) {
    for (const t of [g.home, g.away]) if (!next.has(String(t.id))) next.set(String(t.id), g.id);
  }
  for (const e of games) {
    const g = store[e.id] || (store[e.id] = { start: e.startTime, home: teamOf(e.home), away: teamOf(e.away), since: {}, key: {}, players: {} });
    g.start = e.startTime;
    for (const side of ['home', 'away']) {
      const teamId = String(e[side].id);
      if (next.get(teamId) !== e.id || !lists.has(teamId)) continue;
      if (g.since[side] == null) g.since[side] = now;
      const listed = new Map();
      for (const i of lists.get(teamId)) if (i.athlete?.displayName) listed.set(M.norm(i.athlete.displayName), i);
      for (const [k, p] of Object.entries(g.players)) if (p.side === side && !listed.has(k) && p.hist.at(-1)[1] !== null) p.hist.push([now, null]);
      for (const [k, i] of listed) {
        const p = g.players[k] || (g.players[k] = { name: i.athlete.displayName, side, hist: [] });
        if (!p.hist.length || p.hist.at(-1)[1] !== i.status) p.hist.push([now, i.status || null]);
      }
    }
  }
  return store;
}

let injuriesRunning = false;
/** Every 15 minutes: ESPN's NBA injury list for games in the next 30 hours. Two requests, plus each game's page once. */
async function updateInjuries() {
  if (injuriesRunning) return;
  injuriesRunning = true;
  try {
    const now = Date.now();
    const days = [...new Set([etDay(now), etDay(now + 24 * HOUR)])].map(d => d.replace(/-/g, ''));
    const games = (await Promise.all(days.map(d => espn.getTodaysGames('nba', d)))).flat()
      .filter(g => g.state === 'pre' && ms(g.startTime) > now && ms(g.startTime) - now < 30 * HOUR);
    if (!games.length) return;
    const lists = new Map(((await getJson(`${NBA_API}/injuries`)).injuries || []).map(t => [String(t.id), t.injuries || []]));
    const store = recordInjuries(readJson(INJURIES, {}), games, lists, now);
    for (const e of games) {
      const g = store[e.id];
      if (g.leadersAt) continue;
      try { addLeaders(g, await getJson(`${NBA_API}/summary?event=${e.id}`)); g.leadersAt = now; } catch { /* tried again next time */ }
    }
    writeJson(INJURIES, store);
  } finally {
    injuriesRunning = false;
  }
}

/** Puts each NBA game's injury news on its record, turned to the book's home and away. */
function attachNews(recs) {
  const log = readJson(INJURIES, {});
  const games = Object.entries(log).map(([id, g]) => ({ id, startTime: g.start, home: g.home, away: g.away }));
  if (!games.length) return;
  for (const r of recs) {
    if (r.league !== 'nba' || r.guessed) continue;
    const e = findEspn(r, games);
    const side = e && M.espnSide(r.home, e);
    if (!side) continue;
    r.news = M.injuryNews(log[e.id]).map(n => ({ ...n, side: side === 'home' ? n.side : M.other(n.side) }));
  }
}

// ── The page's report ──
const odds = (n) => (n == null ? '' : n > 0 ? `+${n}` : `${n}`);
const signed = (n) => (n == null ? '' : n > 0 ? `+${n}` : n === 0 ? 'PK' : `${n}`);
const pickText = (p) => (p.market === 'ml' ? `${p.side} ML ${odds(p.price)}` : p.market === 'spread' ? `${p.side} ${signed(p.line)} ${odds(p.price)}` : `${p.side} ${p.line} ${odds(p.price)}`).trim();
const finalText = (f) => (f?.status === 'final' ? `${f.away.abbr} ${f.away.score}-${f.home.score} ${f.home.abbr}` : null);
const bucket = (rows, keyFn) => {
  const g = {};
  for (const r of rows) { const k = keyFn(r); if (k != null) (g[k] = g[k] || []).push(r); }
  return Object.entries(g).map(([label, list]) => ({ label, ...M.stats(list) })).sort((a, b) => a.label.localeCompare(b.label));
};
const LEAGUE = { nfl: 'NFL', nba: 'NBA', nhl: 'NHL', ncaab: 'College', ufc: 'UFC', fights: 'UFC' };
const MARKET = { ml: 'moneyline', spread: 'spread', total: 'total' };

let cached = null;
function report() {
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.data;
  const now = Date.now();
  const meta = readJson(META, {});
  const since = meta.labStart ? ms(meta.labStart) : now;
  const recs = loadAll();
  Object.values(recs).forEach(dropRegulationMl);
  const finals = readJson(FINALS, {});
  const realMlFrom = meta.nhlRealMlFrom ? ms(meta.nhlRealMlFrom) : Infinity;
  const leans = syncLeans().filter(l => !oldHockeyMl(l, realMlFrom));
  for (const r of Object.values(recs)) {
    const f = finals[r.id];
    if (r.guessed && f?.status === 'final') Object.assign(r, { away: f.away.name, home: f.home.name, guessed: false });
  }
  const list = Object.values(recs);
  try { attachNews(list); } catch (e) { console.error('[Lab] Injury news failed:', e.message); }
  const started = list.filter(r => r.snaps?.length && ms(r.start) <= now);
  const upcoming = list.filter(r => r.snaps?.length && ms(r.start) > now && !r.guessed); // a guessed game waits for the board to name its teams
  const grade = (p) => { const res = M.grade(p, finals[p.gameId]); return { res, units: res ? M.units(res, p.price) : 0 }; };
  const clvOf = (rows) => { const c = rows.filter(r => r.clv != null); return { n: c.length, avg: c.length ? Math.round((c.reduce((s, r) => s + r.clv, 0) / c.length) * 100) / 100 : null, beat: c.length ? Math.round((c.filter(r => r.clv > 0).length / c.length) * 100) : null }; };

  const ideas = M.IDEAS.map(idea => {
    const rows = started.flatMap(r => M.ideaPicks(idea, r, r.snaps.length - 1).map(p => ({ ...p, ...grade(p), clv: idea.early ? M.clv(p, r) : null, tracked: p.t >= since, final: finalText(finals[r.id]) })));
    const tracked = rows.filter(r => r.tracked);
    const s = M.stats(tracked);
    return {
      id: idea.id, name: idea.name, about: idea.about, found: !!idea.found, control: !!idea.control, early: !!idea.early,
      clv: idea.early ? clvOf(tracked) : null, tracked: s, before: M.stats(rows.filter(r => !r.tracked)), verdict: M.verdict(s), curve: M.curve(tracked),
      waiting: rows.filter(r => !r.res).length,
      recent: rows.filter(r => r.res).sort((a, b) => ms(b.start) - ms(a.start)).slice(0, 6).map(r => ({ start: r.start, matchup: r.matchup, pick: pickText(r), res: r.res, units: Math.round(r.units * 100) / 100, final: r.final })),
    };
  });

  // Move Watch: every pick the boards showed, graded at the price it showed
  const flips = new Map();
  for (const l of [...leans].sort((a, b) => a.t - b.t)) {
    const k = `${l.gameId}|${l.market}`;
    const sides = flips.get(k) || new Set();
    l.flip = sides.size > 0 && !sides.has(l.side);
    sides.add(l.side); flips.set(k, sides);
  }
  const mw = leans.map(l => ({ ...l, ...grade(l), clv: recs[l.gameId] ? M.clv(l, recs[l.gameId]) : null }));
  const g = mw.filter(r => r.res);
  const all = M.stats(g);
  const moveWatch = {
    all, verdict: M.verdict(all), before: M.stats(g.filter(r => r.t < since)), tracked: M.stats(g.filter(r => r.t >= since)),
    curve: M.curve(g), waiting: mw.filter(r => !r.res && ms(r.start) <= now).length,
    clv: { ml: clvOf(mw.filter(r => r.market === 'ml')), lines: clvOf(mw.filter(r => r.market !== 'ml')) },
    byLeague: bucket(g, r => `${LEAGUE[r.league] || r.league} ${MARKET[r.market]}`),
    nhlPrice: bucket(g.filter(r => r.league === 'nhl' && r.market === 'ml'), r => (r.price <= -150 ? 'a. Favorite -150 or more' : r.price < 0 ? 'b. Favorite -101 to -149' : r.price < 150 ? 'c. Underdog +100 to +149' : r.price < 200 ? 'd. Underdog +150 to +199' : 'e. Underdog +200 or longer')),
    flip: bucket(g, r => (r.flip ? 'Line flipped back: later pick' : 'First pick on that game')),
  };

  const today = upcoming.flatMap(r => M.IDEAS.filter(i => !i.control).flatMap(i => M.ideaPicks(i, r, r.snaps.length - 1).map(p => ({ idea: i.name, start: r.start, matchup: p.matchup, pick: pickText(p), book: p.book, why: p.why })))).sort((a, b) => ms(a.start) - ms(b.start));

  const leagues = {};
  for (const r of list) leagues[LEAGUE[r.league] || r.league] = (leagues[LEAGUE[r.league] || r.league] || 0) + 1;
  const firstSnap = Math.min(...list.map(r => r.snaps?.[0]?.t || Infinity));
  const data = {
    updatedAt: new Date(now).toISOString(), since: new Date(since).toISOString(), credit: CREDIT, nhlRealMlFrom: meta.nhlRealMlFrom || null,
    coverage: { games: list.length, graded: Object.values(finals).filter(f => f.status === 'final').length, leagues, from: Number.isFinite(firstSnap) ? new Date(firstSnap).toISOString() : null, leans: leans.length },
    ideas, moveWatch, today,
    recentMoveWatch: g.sort((a, b) => ms(b.start) - ms(a.start)).slice(0, 15).map(r => ({ start: r.start, league: LEAGUE[r.league] || r.league, pick: r.pick, res: r.res, units: Math.round(r.units * 100) / 100, final: finalText(finals[r.gameId]), matchup: recs[r.gameId] ? `${recs[r.gameId].away} @ ${recs[r.gameId].home}` : finals[r.gameId]?.name || '' })),
  };
  cached = { at: now, data };
  return data;
}

let timer = null;
function start() {
  if (timer) return;
  try {
    const meta = readJson(META, {});
    if (!meta.labStart) meta.labStart = new Date().toISOString();
    if (!meta.nhlRealMlFrom) meta.nhlRealMlFrom = new Date().toISOString(); // the restart that brought in real hockey moneylines
    if (!meta.seeded) { seed(); meta.seeded = true; }
    writeJson(META, meta);
  } catch (e) {
    console.error('[Lab] Setup failed:', e.message); // the lab must never stop the bot from starting
  }
  const run = () => updateFinals().catch(e => console.error('[Lab] Final scores failed:', e.message));
  const injuries = () => updateInjuries().catch(e => console.error('[Lab] Injury check failed:', e.message));
  setTimeout(run, 2 * 60_000);
  setTimeout(injuries, 60_000);
  timer = setInterval(run, 30 * 60_000);
  setInterval(injuries, 15 * 60_000);
  console.log('   🧪 Lines Lab started (private archive, finals every 30 min, NBA injuries every 15 min)');
}

module.exports = { start, archive, updateFinals, updateInjuries, recordInjuries, addLeaders, report, findEspn, flippedFor, dropRegulationMl, oldHockeyMl };
