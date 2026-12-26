/**
 * ESPN API Service
 * Fetches live scores, game summaries, and player stats from ESPN's unofficial API.
 * Free, no API key required.
 */

const { findGolfer } = require('../utils/golfScores');
const playStats = require('./playStats');

// ── Sport-to-ESPN path mapping ──
const ESPN_PATHS = {
  // Major US
  nba: 'basketball/nba',
  nfl: 'football/nfl',
  mlb: 'baseball/mlb',
  nhl: 'hockey/nhl',
  wnba: 'basketball/wnba',
  // College
  cfb: 'football/college-football',
  cbb: 'basketball/mens-college-basketball',
  ncaa_football: 'football/college-football',
  ncaa_mbb: 'basketball/mens-college-basketball',
  ncaa_wbb: 'basketball/womens-college-basketball',
  // Soccer
  mls: 'soccer/usa.1',
  epl: 'soccer/eng.1',
  la_liga: 'soccer/esp.1',
  serie_a: 'soccer/ita.1',
  bundesliga: 'soccer/ger.1',
  ligue_1: 'soccer/fra.1',
  ucl: 'soccer/uefa.champions',
  liga_mx: 'soccer/mex.1',
  eredivisie: 'soccer/ned.1',
  primeira_liga: 'soccer/por.1',
  europa_league: 'soccer/uefa.europa',
  // Combat
  mma: 'mma/ufc',
  ufc: 'mma/ufc',
  // Tennis
  tennis_atp: 'tennis/atp',
  tennis_wta: 'tennis/wta',
  // Obscure leagues (ESPN has no KBO/NPB feed, so those stay manual)
  nbl: 'basketball/nbl',
  fiba: 'basketball/fiba',
  gleague: 'basketball/nba-development',
  mex_baseball: 'baseball/mexican-winter-league',
  dr_baseball: 'baseball/dominican-winter-league',
  pr_baseball: 'baseball/puerto-rican-winter-league',
  ven_baseball: 'baseball/venezuelan-winter-league',
  // Golf
  golf_pga: 'golf/pga',
  // Motorsport
  nascar: 'racing/nascar',
  f1: 'racing/f1',
  // Other
  rugby: 'rugby/sixnations',
  cricket: 'cricket',
  cfl: 'football/cfl',
  afl: 'football/afl',
};

// Sports with ESPN scoreboard coverage — bets on these should always get an espn_game_id
const ESPN_SUPPORTED = new Set([
  'nba', 'nfl', 'mlb', 'nhl', 'wnba',
  'cfb', 'cbb', 'ncaa_football', 'ncaa_mbb', 'ncaa_wbb',
  'mls', 'epl', 'la_liga', 'serie_a', 'bundesliga', 'ligue_1',
  'ucl', 'liga_mx', 'eredivisie', 'primeira_liga', 'europa_league',
  'mma', 'ufc',
  'tennis_atp', 'tennis_wta',
  'nbl', 'fiba', 'gleague', 'mex_baseball', 'dr_baseball', 'pr_baseball', 'ven_baseball',
  'golf_pga',
  'nascar', 'f1',
  'rugby', 'cricket', 'cfl', 'afl',
]);

// ── Team keyword → sport mapping (for correcting GPT mis-classifications) ──
const TEAM_SPORT_KEYWORDS = {
  nhl: [
    'avalanche','blackhawks','blue jackets','blues','bruins','canadiens','canucks',
    'capitals','coyotes','devils','ducks','flames','flyers','golden knights',
    'hurricanes','islanders','jets','kings','kraken','lightning','maple leafs',
    'mammoth','oilers','panthers','penguins','predators','rangers','red wings',
    'sabres','senators','sharks','stars','wild','hockey club',
  ],
  nba: [
    'celtics','nets','knicks','76ers','raptors','bulls','cavaliers','pistons',
    'pacers','bucks','hawks','hornets','heat','magic','wizards','nuggets',
    'timberwolves','thunder','trail blazers','blazers','jazz','warriors','clippers',
    'lakers','suns','kings','mavericks','rockets','grizzlies','pelicans','spurs',
  ],
  mlb: [
    'diamondbacks','d-backs','braves','orioles','red sox','cubs','white sox',
    'reds','guardians','rockies','tigers','astros','royals','angels','dodgers',
    'marlins','brewers','twins','mets','yankees','athletics','phillies','pirates',
    'padres','giants','mariners','cardinals','rays','rangers','blue jays','nationals',
  ],
  nfl: [
    'cardinals','falcons','ravens','bills','panthers','bears','bengals','browns',
    'cowboys','broncos','lions','packers','texans','colts','jaguars','chiefs',
    'raiders','chargers','rams','dolphins','vikings','patriots','saints','giants',
    'jets','eagles','steelers','49ers','seahawks','buccaneers','titans','commanders',
  ],
};

/**
 * Infer sport from team names when GPT returns 'other'.
 * @param {string} teamA
 * @param {string} [teamB]
 * @returns {string|null} Corrected sport key, or null if no match
 */
function inferSportFromTeams(teamA, teamB) {
  const text = `${teamA || ''} ${teamB || ''}`.toLowerCase();
  for (const [sport, keywords] of Object.entries(TEAM_SPORT_KEYWORDS)) {
    for (const kw of keywords) {
      if (text.includes(kw)) return sport;
    }
  }
  return null;
}

// ── Response cache (avoid hammering ESPN) ──
const cache = new Map();
// Kept just under the 30s card refresh so every refresh gets new scores
const SCOREBOARD_TTL = 25_000;
const SUMMARY_TTL = 25_000;     // game summary (player stats)

function getCached(key, ttl) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.ts < ttl) return entry.data;
  return null;
}

function setCache(key, data) {
  cache.set(key, { data, ts: Date.now() });
}

/**
 * Get today's games for a sport
 * @param {string} sport - Our internal sport value (e.g. 'nba', 'nfl')
 * @param {string} [dateStr] - Optional YYYYMMDD date string
 * @returns {Array} Parsed game objects
 */
async function getTodaysGames(sport, dateStr) {
  const espnPath = ESPN_PATHS[sport];
  if (!espnPath) return [];
  if (espnPath.startsWith('tennis/')) return getTennisMatches(sport, dateStr);

  const today = dateStr || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  
  // College sports need group + limit params to get all games (not just featured)
  // Group 50 = NCAA D1 Basketball, Group 80 = NCAA D1 Football (FBS)
  let extraParams = '';
  if (sport === 'cbb' || sport === 'ncaa_mbb') extraParams = '&groups=50&limit=200';
  else if (sport === 'cfb' || sport === 'ncaa_football') extraParams = '&groups=80&limit=200';
  else if (sport === 'ncaa_wbb') extraParams = '&groups=50&limit=200';
  
  const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${today}${extraParams}`;
  // Group 80 is FBS only; FCS games (playoffs, Celebration Bowl, etc.) live in group 81
  const fcsUrl = (sport === 'cfb' || sport === 'ncaa_football') ? url.replace('groups=80', 'groups=81') : null;

  const cacheKey = `scoreboard:${sport}:${today}`;
  const cached = getCached(cacheKey, SCOREBOARD_TTL);
  if (cached) return cached;

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`ESPN API ${res.status}`);
    const json = await res.json();
    if (fcsUrl) {
      try {
        const r2 = await fetch(fcsUrl);
        if (r2.ok) { const j2 = await r2.json(); json.events = [...(json.events || []), ...(j2.events || [])]; }
      } catch (e) { /* FCS is best effort */ }
    }

    const games = (json.events || []).map(event => {
      const comp = event.competitions?.[0];
      if (!comp) return null;

      const home = comp.competitors?.find(c => c.homeAway === 'home');
      const away = comp.competitors?.find(c => c.homeAway === 'away');
      if (!home || !away) return null;

      const status = event.status || {};
      const statusType = status.type || {};

      return {
        id: event.id,
        sport,
        name: event.name || `${away.team?.displayName} at ${home.team?.displayName}`,
        shortName: event.shortName || '',
        startTime: event.date,
        // Teams
        home: {
          id: home.team?.id,
          name: home.team?.displayName || 'Home',
          abbreviation: home.team?.abbreviation || '',
          shortName: home.team?.shortDisplayName || home.team?.displayName || '',
          location: home.team?.location || '',
          score: parseInt(home.score) || 0,
          logo: home.team?.logo || null,
          color: home.team?.color ? `#${home.team.color}` : '#555',
          altColor: home.team?.alternateColor ? `#${home.team.alternateColor}` : '#333',
          record: home.records?.[0]?.summary || '',
        },
        away: {
          id: away.team?.id,
          name: away.team?.displayName || 'Away',
          abbreviation: away.team?.abbreviation || '',
          shortName: away.team?.shortDisplayName || away.team?.displayName || '',
          location: away.team?.location || '',
          score: parseInt(away.score) || 0,
          logo: away.team?.logo || null,
          color: away.team?.color ? `#${away.team.color}` : '#555',
          altColor: away.team?.alternateColor ? `#${away.team.alternateColor}` : '#333',
          record: away.records?.[0]?.summary || '',
        },
        // Game status
        state: statusType.state || 'pre',     // 'pre', 'in', 'post'
        completed: statusType.completed || false,
        status: statusType.name || '',
        period: status.period || 0,
        clock: status.displayClock || '',
        detail: statusType.shortDetail || statusType.detail || '',
        // Broadcast
        broadcast: comp.broadcasts?.[0]?.names?.[0] || '',
        // Odds (if available)
        odds: comp.odds?.[0] ? {
          spread: comp.odds[0].details || '',
          overUnder: comp.odds[0].overUnder || null,
        } : null,
        // Linescores for inning/quarter tracking
        linescores: {
          home: home.linescores || [],
          away: away.linescores || [],
        },
        // Raw event for advanced access
        _raw: event,
      };
    }).filter(Boolean);

    setCache(cacheKey, games);
    return games;
  } catch (err) {
    console.error(`[ESPN] Scoreboard fetch error (${sport}):`, err.message);
    return Object.assign([], { failed: true }); // empty, but not the same as a day with no games
  }
}

/**
 * Tennis: ESPN lists a whole tournament at once, so keep the matches that start on the day asked for.
 * The score is sets won; linescores hold the games in each set.
 */
async function getTennisMatches(sport, dateStr) {
  const etDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const day = dateStr || etDay(Date.now());
  const cacheKey = `tennis:${sport}:${day}`;
  const cached = getCached(cacheKey, SCOREBOARD_TTL);
  if (cached) return cached;
  try {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN_PATHS[sport]}/scoreboard?dates=${day}`);
    if (!res.ok) throw new Error(`ESPN API ${res.status}`);
    const json = await res.json();
    const otherTour = sport === 'tennis_atp' ? /^womens/ : /^mens/; // slams list both tours
    const matches = [];
    for (const event of json.events || []) {
      for (const group of event.groupings || []) {
        if (otherTour.test(group.grouping?.slug || '')) continue;
        for (const c of group.competitions || []) {
          if (!c.date || etDay(c.date) !== day) continue;
          const type = c.status?.type || {};
          const side = (x) => {
            const who = x?.athlete || x?.roster || {};
            return {
              id: x?.id, name: who.displayName || '', abbreviation: '', shortName: who.shortName || who.shortDisplayName || who.displayName || '',
              location: '', score: (x?.linescores || []).filter(s => s.winner).length, record: '', winner: !!x?.winner,
            };
          };
          const homeC = c.competitors?.find(x => x.homeAway === 'home') || c.competitors?.[0];
          const awayC = c.competitors?.find(x => x !== homeC);
          const home = side(homeC), away = side(awayC);
          if (!home.name || !away.name || /\bTBD\b/.test(home.name + away.name)) continue;
          matches.push({
            id: c.id, sport, name: `${away.name} vs ${home.name}`, shortName: `${away.shortName} vs ${home.shortName}`, startTime: c.date,
            home, away, state: type.state || 'pre', completed: type.completed || false, status: type.name || '', period: c.status?.period || 0,
            clock: '', detail: type.shortDetail || type.detail || '', broadcast: c.broadcast || '', odds: null, doubles: /doubles/.test(group.grouping?.slug || ''),
            linescores: { home: homeC?.linescores || [], away: awayC?.linescores || [] }, _raw: { competitions: [c] },
          });
        }
      }
    }
    setCache(cacheKey, matches);
    return matches;
  } catch (err) {
    console.error(`[ESPN] Tennis fetch error (${sport}):`, err.message);
    return Object.assign([], { failed: true });
  }
}

/**
 * Get a golf event as a lightweight game-like object for the pollers.
 * Golf events are filtered out by getTodaysGames() (no home/away teams),
 * so this fetches the tournament directly from the scoreboard API.
 * Returns an object shaped like a team game but with minimal dummy team data.
 * @param {string} gameId - ESPN event ID
 * @param {string} [dateStr] - YYYYMMDD date
 * @returns {Object|null} Game-like object with id, state, sport
 */
async function getGolfEventStatus(gameId, dateStr) {
  const espnPath = ESPN_PATHS.golf_pga;
  if (!espnPath) return null;

  const etDateStr = (offset) => {
    const [y,m,d] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).split('-').map(Number);
    const s = new Date(y, m-1, d+offset);
    return s.getFullYear()+String(s.getMonth()+1).padStart(2,'0')+String(s.getDate()).padStart(2,'0');
  };
  // Try provided date first, then today ±3 days — tournaments span multiple days and
  // the dateStr may be stale (computed from created_at when event_start_time is null)
  const datesToTry = [];
  if (dateStr) datesToTry.push(dateStr);
  for (const off of [0, 1, -1, 2, -2, 3, -3]) {
    const d = etDateStr(off);
    if (!datesToTry.includes(d)) datesToTry.push(d);
  }

  for (const ds of datesToTry) {
    const cacheKey = `golf-event:${ds}`;
    let events;
    const cached = getCached(cacheKey, SCOREBOARD_TTL);
    if (cached !== null) {
      events = cached;
    } else {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${ds}`;
        const res = await fetch(url);
        if (!res.ok) continue;
        const json = await res.json();
        events = json.events || [];
        setCache(cacheKey, events);
      } catch { continue; }
    }

    const event = gameId ? events.find(e => e.id === gameId) : events[0];
    if (!event) continue;

    const statusType = event.status?.type || {};
    return {
      id: event.id,
      sport: 'golf_pga',
      name: event.name || 'Golf Tournament',
      state: statusType.state || 'pre',
      completed: statusType.completed || false,
      detail: statusType.shortDetail || statusType.detail || '',
      // Dummy home/away so resolveResult doesn't crash — golf uses prop resolution only
      home: { name: event.name || 'Field', abbreviation: 'GOLF', score: 0 },
      away: { name: '', abbreviation: '', score: 0 },
      linescores: { home: [], away: [] },
    };
  }
  return null;
}

// ── Scorer / race bets ──
// Reads an ESPN summary and returns what happened, in order:
//   events: [{ kind, scorer, scorerId, teamId, special }]   kind: 'td' | 'basket' | 'goal' | 'hr'
//   all:    [{ side, home, away }]                          every scoring play, with the running score (side = who scored)
// Returns null when ESPN has no usable scoring data for this sport.
function extractScoring(espnPath, json) {
  const events = [];
  const comps = json.header?.competitions?.[0]?.competitors || [];
  const homeId = comps.find(c => c.homeAway === 'home')?.id || comps.find(c => c.homeAway === 'home')?.team?.id;
  const awayId = comps.find(c => c.homeAway === 'away')?.id || comps.find(c => c.homeAway === 'away')?.team?.id;
  const all = [];
  let prevHome = 0, prevAway = 0;
  const addScore = (p, ownGoal = false) => {
    const home = Number(p.homeScore), away = Number(p.awayScore);
    let side = null;
    if (Number.isFinite(home) && Number.isFinite(away)) {
      if (home > prevHome && away === prevAway) side = 'home';
      else if (away > prevAway && home === prevHome) side = 'away';
      prevHome = home; prevAway = away;
      if (side) { all.push({ side, home, away }); return; }
    }
    const t = String(p.team?.id || '');
    if (t && (t === String(homeId) || t === String(awayId))) {
      let s = t === String(homeId) ? 'home' : 'away';
      if (ownGoal) s = s === 'home' ? 'away' : 'home';
      all.push({ side: s, home: null, away: null });
    }
  };

  if (/^football\/(nfl|college-football)$/.test(espnPath)) {
    for (const p of json.scoringPlays || []) {
      addScore(p);
      const type = p.type?.text || '';
      if (!/touchdown/i.test(type) && !/\d+ yds? (?:pass|run|rush|[a-z ]*return|fumble recovery)/i.test(p.text || '')) continue;
      const m = String(p.text || '').match(/^(.+?)\s+\d+\s*Yd/i);
      events.push({ kind: 'td', scorer: m ? m[1].trim() : null, teamId: p.team?.id || null, special: /return|recovery/i.test(type) || /return|recovery/i.test(p.text || '') });
    }
    return { events, all };
  }
  if (/^basketball\//.test(espnPath)) {
    for (const p of json.plays || []) {
      if (!p.scoringPlay) continue;
      addScore(p);
      if (!/ makes /i.test(p.text || '') || /free throw/i.test(p.text || '')) continue;
      const m = String(p.text).match(/^(.+?) makes /i);
      events.push({ kind: 'basket', scorer: m ? m[1].trim() : null, teamId: p.team?.id || null });
    }
    return json.plays?.length ? { events, all } : null;
  }
  if (/^hockey\//.test(espnPath)) {
    for (const p of json.plays || []) {
      if (!p.scoringPlay || /shootout/i.test((p.text || '') + (p.type?.text || ''))) continue;
      addScore(p);
      const scorer = (p.participants || []).find(x => x.type === 'scorer')?.athlete?.displayName
        || String(p.text || '').match(/^(.+?) Goal/i)?.[1] || null;
      events.push({ kind: 'goal', scorer, teamId: p.team?.id || null });
    }
    return json.plays?.length ? { events, all } : null;
  }
  if (/^soccer\//.test(espnPath)) {
    const goals = (json.keyEvents || []).filter(k => k.scoringPlay && !/shootout/i.test(k.type?.text || ''));
    goals.sort((a, b) => (a.period?.number || 0) - (b.period?.number || 0) || (a.clock?.value || 0) - (b.clock?.value || 0));
    for (const k of goals) {
      const own = /own[- ]?goal/i.test((k.type?.type || '') + (k.type?.text || ''));
      addScore({ team: k.team }, own);
      if (own) continue;
      events.push({ kind: 'goal', scorer: k.participants?.[0]?.athlete?.displayName || null, teamId: k.team?.id || null });
    }
    return json.keyEvents ? { events, all } : null;
  }
  if (espnPath === 'baseball/mlb') {
    for (const p of json.plays || []) {
      if (!p.scoringPlay) continue;
      addScore(p);
      if (p.type?.text === 'Play Result' && /homered/i.test(p.text || '')) {
        const batter = (p.participants || []).find(x => x.type === 'batter');
        events.push({ kind: 'hr', scorer: null, scorerId: batter?.athlete?.id ? String(batter.athlete.id) : null, teamId: p.team?.id || null });
      }
    }
    return json.plays?.length ? { events, all } : null;
  }
  return null;
}

const SCORER_SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b/g;
const scorerNorm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(SCORER_SUFFIX, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Same person? Full name, or same surname with a matching first initial ("D. Prescott"). */
function sameScorer(a, b) {
  const x = scorerNorm(a), y = scorerNorm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.split(' '), ys = y.split(' ');
  return xs[xs.length - 1] === ys[ys.length - 1] && xs[0][0] === ys[0][0] && (xs[0].length === 1 || ys[0].length === 1);
}

/**
 * Grade a "first / last TD, goal, basket or home run" bet.
 * Returns 'win' | 'loss' | 'push' | null (not decidable yet, or leave it for a person).
 */
function resolveFirstScorer({ eventKind, which = 'first', playerName, game, summary }) {
  const scoring = summary?.scoring;
  if (!scoring || !playerName) return null;
  const events = scoring.events.filter(e => e.kind === eventKind);
  const done = game.state === 'post';
  if (which === 'last' && !done) return null;        // the last one can still change until the final whistle
  if (!events.length) return done ? 'push' : null;   // nobody scored: bet is refunded
  const nth = typeof which === 'number' ? which : null; // "2nd Goalscorer", "3rd TD"
  if (nth && events.length < nth) return done ? 'push' : null; // that scoring play never happened: refunded
  const pick = nth ? events[nth - 1] : which === 'last' ? events[events.length - 1] : events[0];
  if ((!pick.scorer && !pick.scorerId) || pick.special) return null; // defensive / return TD or unreadable: a person decides
  const dressed = findPlayer(summary.players || {}, playerName);
  const same = (pick.scorerId && dressed?.id && String(dressed.id) === pick.scorerId) || (pick.scorer && sameScorer(pick.scorer, playerName));
  if (same) return 'win';
  if (done && !dressed && isShortName(playerName)) return null; // may be the name, not a DNP
  if (done && !dressed && Object.keys(summary.players || {}).length) return 'push'; // didn't play: refunded
  return done || dressed ? 'loss' : null;
}

/**
 * Grade "First Team to Score" and "Race to N points/runs" bets. `backed` is the team the bettor picked.
 */
function resolveTeamRace({ race, backed, teamA, teamB, game, summary }) {
  const all = summary?.scoring?.all;
  if (!all || !backed) return null;
  const side = identifyPickSide(backed, teamA, teamB, game);
  if (!side) return null;
  const done = game.state === 'post';
  let winner = null;
  if (race) {
    for (const s of all) {
      if (s.home != null && (s.home >= race || s.away >= race)) { winner = s.home >= race ? 'home' : 'away'; break; }
    }
    if (!winner && all.some(s => s.home == null)) return null; // score unknown: a person decides
  } else if (all.length) {
    winner = all[0].side;
  }
  if (!winner) return done ? 'push' : null;
  return winner === side ? 'win' : 'loss';
}

const halftimeSince = new Map(); // football gameId → when halftime was first seen

/**
 * Get detailed game summary with box score + player stats
 * @param {string} sport - Our internal sport value
 * @param {string} gameId - ESPN event ID
 * @returns {Object|null} Detailed game data
 */
async function getGameSummary(sport, gameId) {
  const espnPath = ESPN_PATHS[sport];
  // ESPN has no summary page for golf; golf is scored from the leaderboard instead
  if (!espnPath || sport.startsWith('golf') || espnPath.startsWith('tennis/')) return null;

  const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/summary?event=${gameId}`;

  const cacheKey = `summary:${gameId}`;
  const cached = getCached(cacheKey, SUMMARY_TTL);
  if (cached) return cached;

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`ESPN API ${res.status}`);
    const json = await res.json();

    // Parse header / game info
    const header = json.header?.competitions?.[0];
    const game = {
      id: gameId,
      sport,
    };

    // Score and status from header
    if (header) {
      const homeComp = header.competitors?.find(c => c.homeAway === 'home');
      const awayComp = header.competitors?.find(c => c.homeAway === 'away');
      game.home = {
        id: homeComp?.id,
        name: homeComp?.team?.displayName || '',
        abbreviation: homeComp?.team?.abbreviation || '',
        score: parseInt(homeComp?.score) || 0,
        logo: homeComp?.team?.logo || null,
        color: homeComp?.team?.color ? `#${homeComp.team.color}` : '#555',
        record: homeComp?.record?.[0]?.displayValue || '',
      };
      game.away = {
        id: awayComp?.id,
        name: awayComp?.team?.displayName || '',
        abbreviation: awayComp?.team?.abbreviation || '',
        score: parseInt(awayComp?.score) || 0,
        logo: awayComp?.team?.logo || null,
        color: awayComp?.team?.color ? `#${awayComp.team.color}` : '#555',
        record: awayComp?.record?.[0]?.displayValue || '',
      };
      game.state = header.status?.type?.state || 'pre';
      game.completed = header.status?.type?.completed || false;
      game.status = header.status?.type?.name || '';
      game.period = header.status?.period || 0;
      game.clock = header.status?.displayClock || '';
      game.detail = header.status?.type?.shortDetail || '';
    }

    // Parse player stats from box score
    game.players = {};
    const boxPlayers = json.boxscore?.players || [];
    for (const teamStats of boxPlayers) {
      for (const statGroup of (teamStats.statistics || [])) {
        const labels = statGroup.labels || [];
        const catName = (statGroup.name || statGroup.type || '').toLowerCase();
        for (const athlete of (statGroup.athletes || [])) {
          const name = athlete.athlete?.displayName || '';
          const playerId = athlete.athlete?.id || '';
          const newStats = {};
          (athlete.stats || []).forEach((val, i) => {
            if (labels[i]) {
              const key = labels[i].toLowerCase();
              newStats[key] = val;
              // Add category-prefixed version for disambiguation (e.g. passing_yds vs rushing_yds)
              if (catName) newStats[`${catName}_${key}`] = val;
            }
          });

          // Parse compound stat formats (NFL)
          if (newStats['c/att']) {
            const parts = newStats['c/att'].split('/');
            newStats['completions'] = parts[0];
            newStats['pass_attempts'] = parts[1];
          }
          if (typeof newStats['sacks'] === 'string' && newStats['sacks'].includes('-')) {
            const parts = newStats['sacks'].split('-');
            newStats['times_sacked'] = parts[0];
            newStats['sack_yards_lost'] = parts[1];
          }
          if (typeof newStats['fg'] === 'string' && newStats['fg'].includes('/')) {
            const parts = newStats['fg'].split('/');
            newStats['fg_made'] = parts[0];
            newStats['fg_attempted'] = parts[1];
          }
          if (typeof newStats['xp'] === 'string' && newStats['xp'].includes('/')) {
            const parts = newStats['xp'].split('/');
            newStats['xp_made'] = parts[0];
            newStats['xp_attempted'] = parts[1];
          }

          // Merge with existing player data (player may appear in multiple categories, e.g. NFL QB in passing + rushing)
          const existing = game.players[playerId];
          if (existing) {
            Object.assign(existing.stats, newStats);
          } else {
            const playerObj = {
              name,
              id: playerId,
              teamId: teamStats.team?.id,
              stats: newStats,
            };
            game.players[playerId] = playerObj;
            // Also index by normalized name for fuzzy matching
            const normName = name.toLowerCase().replace(/[^a-z ]/g, '').trim();
            game.players[normName] = playerObj;
          }
        }
      }
    }

    // Who scored, in order (first TD / goal / basket bets)
    game.scoring = extractScoring(espnPath, json);
    if (espnPath.startsWith('basketball/')) game.byPeriod = playStats.basketballByPeriod(json);
    if (espnPath.startsWith('football/')) {
      game.dst = playStats.dstTouchdowns(json, game.players);
      playStats.addLongestCompletion(json, game.players);
      // At halftime the box score is exactly the first half. Give ESPN a few minutes to finish it.
      if (game.status !== 'STATUS_HALFTIME') halftimeSince.delete(gameId);
      else if (!halftimeSince.has(gameId)) halftimeSince.set(gameId, Date.now());
      game.halftimeMs = halftimeSince.has(gameId) ? Date.now() - halftimeSince.get(gameId) : null;
    }

    // Capture linescores for period-based resolution
    const headerHome = header?.competitors?.find(c => c.homeAway === 'home');
    const headerAway = header?.competitors?.find(c => c.homeAway === 'away');
    game.linescores = {
      home: headerHome?.linescores || [],
      away: headerAway?.linescores || [],
    };

    setCache(cacheKey, game);
    return game;
  } catch (err) {
    console.error(`[ESPN] Summary fetch error (${gameId}):`, err.message);
    return null;
  }
}

/**
 * Get all live/today's games across all supported sports
 * @returns {Array} All games grouped by sport
 */
async function getAllTodaysGames() {
  // Use primary sport keys only (avoid duplicates from aliases)
  const primarySports = ['nba', 'nfl', 'mlb', 'nhl', 'cfb', 'cbb', 'wnba', 'mma'];
  const results = [];

  // Fetch in parallel (batches of 4 to be respectful)
  for (let i = 0; i < primarySports.length; i += 4) {
    const batch = primarySports.slice(i, i + 4);
    const batchResults = await Promise.all(
      batch.map(sport => getTodaysGames(sport).then(games => ({ sport, games })))
    );
    for (const { sport, games } of batchResults) {
      if (games.length > 0) {
        results.push({ sport, games });
      }
    }
  }

  return results;
}

/**
 * Find a game by matching team name (word-boundary matching)
 * @param {string} teamName - Team name to search for
 * @param {Array} games - List of game objects from getTodaysGames
 * @returns {Object|null} Matching game
 */
function matchTeamToGame(teamName, games) {
  if (!teamName || !games?.length) return null;

  // Both the typed name and ESPN's names go through this, so "A&M-Corpus Christi" or "Saint Joseph's"
  // compare the same way on both sides
  const clean = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  const needle = clean(teamName);

  // Word-boundary match: ensures short abbreviations like "la" don't match
  // inside longer words like "colorado". Uses \b regex anchors so "la" matches
  // "la kings" but not "colorado avalanche".
  const wordMatch = (search, text) => {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`).test(text);
  };

  // "South Dakota St." must mean South Dakota State, not South Dakota: spell a trailing "st" out,
  // and prefer a game where a team's full name equals the needle before any partial match
  const needles = [needle];
  if (/ st$/.test(needle)) needles.push(needle.replace(/ st$/, ' state'));
  const namesOf = (g) => [g.home, g.away].flatMap(t => [t.abbreviation, t.shortName, t.name, t.location].map(clean).filter(Boolean));
  for (const game of games) {
    if (namesOf(game).some(n => needles.includes(n))) return game;
  }

  for (const game of games) {
    const homeNames = [game.home.abbreviation, game.home.shortName, game.home.name].map(clean).filter(Boolean);
    const awayNames = [game.away.abbreviation, game.away.shortName, game.away.name].map(clean).filter(Boolean);

    if (needles.some(nd => homeNames.some(n => n === nd || wordMatch(n, nd) || wordMatch(nd, n)))) return game;
    if (needles.some(nd => awayNames.some(n => n === nd || wordMatch(n, nd) || wordMatch(nd, n)))) return game;
  }

  return null;
}

/**
 * Map a stat category name from a bet prop to ESPN box score label.
 * Football stats use category-prefixed keys (passing_yds, rushing_yds, etc.)
 * because the same label (YDS, TD) appears in multiple ESPN box score categories.
 */
const STAT_MAP = {
  // Basketball
  'points': 'pts',
  'rebounds': 'reb',
  'assists': 'ast',
  '3-pointers': '3pt',
  '3 pointers': '3pt',
  'threes': '3pt',
  'three pointers': '3pt',
  'three pointers made': '3pt',
  'three-pointers': '3pt',
  'three-pointers made': '3pt',
  'three point made': '3pt',
  'three points made': '3pt',
  '3-pointers made': '3pt',
  '3 pointers made': '3pt',
  '3pt made': '3pt',
  '3pts made': '3pt',
  '3s made': '3pt',
  'steals': 'stl',
  'blocks': 'blk',
  'turnovers': 'to',
  // Football — category-prefixed to avoid YDS/TD collisions across passing/rushing/receiving
  'passing yards': 'passing_yds',
  'pass yards': 'passing_yds',
  'rushing yards': 'rushing_yds',
  'rush yards': 'rushing_yds',
  'receiving yards': 'receiving_yds',
  'rec yards': 'receiving_yds',
  'completions': 'completions',           // parsed from C/ATT
  'pass attempts': 'pass_attempts',       // parsed from C/ATT
  'passing attempts': 'pass_attempts',
  // Always the prefixed key: a plain "rec" is overwritten by fumble recoveries
  'rush attempts': 'rushing_car',
  'carries': 'rushing_car',
  'rushing attempts': 'rushing_car',
  'receptions': 'receiving_rec',
  'targets': 'receiving_tgts',
  'passing touchdowns': 'passing_td',
  'passing tds': 'passing_td',
  'pass touchdowns': 'passing_td',
  'rushing touchdowns': 'rushing_td',
  'rushing tds': 'rushing_td',
  'rush touchdowns': 'rushing_td',
  'receiving touchdowns': 'receiving_td',
  'receiving tds': 'receiving_td',
  'touchdowns': 'anytime_td',            // computed: sum of all non-passing _td keys
  'tds': 'anytime_td',
  'anytime td': 'anytime_td',
  'anytime touchdown': 'anytime_td',
  'interceptions': 'int',
  'interceptions thrown': 'passing_int',
  'ints thrown': 'passing_int',
  'field goals made': 'fg_made',          // parsed from FG "5/5"
  'fg made': 'fg_made',
  'fgs made': 'fg_made',
  'field goals attempted': 'fg_attempted',
  'fg attempted': 'fg_attempted',
  'fgs attempted': 'fg_attempted',
  'extra points': 'xp_made',             // parsed from XP "2/2"
  'extra points made': 'xp_made',
  'xp made': 'xp_made',
  'passer rating': 'rtg',
  'qbr': 'qbr',
  'tackles': 'defensive_tot',
  'solo tackles': 'defensive_solo',
  'sacks': 'defensive_sacks',
  'kicking points': 'kicking_pts',
  // Baseball (ESPN keys)
  'strikeouts': 'k',
  'hits': 'h',
  'home runs': 'hr',
  'rbis': 'rbi',
  'runs': 'r',
  'walks': 'bb',
  // Baseball (MLB Stats API keys — not in ESPN box score)
  'total bases': 'totalBases',
  'stolen bases': 'stolenBases',
  'doubles': 'doubles',
  'triples': 'triples',
  'caught stealing': 'caughtStealing',
  // Hockey
  'goals': 'g',
  'saves': 'sv',
  'shots': 's',
  'shots on goal': 's',
  'blocked shots': 'bs',
  'penalty minutes': 'pim',
  'pims': 'pim',
  'faceoff wins': 'fw',
  'faceoffs won': 'fw',
  'plus minus': '+/-',
  'plus/minus': '+/-',
  'takeaways': 'tk',
  'giveaways': 'gv',
  'time on ice': 'toi',
  'goals against': 'ga',
  'shots against': 'sa',
  'save percentage': 'sv%',
  // Golf — all round-qualified variants map to same key; golf_round field on the bet carries the round number
  'round score': 'golf_round_score',
  'score': 'golf_round_score',
  'round score - round 1': 'golf_round_score',
  'round score - round 2': 'golf_round_score',
  'round score - round 3': 'golf_round_score',
  'round score - round 4': 'golf_round_score',
  'round 1 score': 'golf_round_score',
  'round 2 score': 'golf_round_score',
  'round 3 score': 'golf_round_score',
  'round 4 score': 'golf_round_score',
};

// Stats that require special golf handling (not in standard box score)
const GOLF_STATS = new Set(['golf_round_score']);

/**
 * Sport-specific stat key overrides.
 * Some stat names (assists, blocks, hits) map to different ESPN labels per sport.
 */
const BASKETBALL_STATS = {
  'field goals': 'fg', 'field goals made': 'fg', 'free throws': 'ft', 'free throws made': 'ft', 'minutes': 'min',
  'offensive rebounds': 'oreb', 'defensive rebounds': 'dreb', 'stocks': 'sum:stl+blk',
};
// Yards with no kind given means rushing + receiving, for a quarterback too. Passing yards have to say passing.
const FOOTBALL_STATS = {
  'field goals': 'fg_made', 'field goals made': 'fg_made', 'fg made': 'fg_made', 'longest reception': 'receiving_long', 'longest receptions': 'receiving_long', 'longest receiving': 'receiving_long', 'longest rushing': 'rushing_long', 'longest rush': 'rushing_long',
  'longest completion': 'passing_long', 'longest completions': 'passing_long', 'longest passing': 'passing_long', 'longest passing completions': 'passing_long',
  'fumbles': 'fumbles', 'fumbles lost': 'fumbles_lost', 'yards': 'sum:rushing_yds+receiving_yds',
};
const SPORT_STAT_OVERRIDES = {
  nba: BASKETBALL_STATS, wnba: BASKETBALL_STATS, ncaa_mbb: BASKETBALL_STATS, ncaa_wbb: BASKETBALL_STATS,
  nhl: { 'assists': 'a', 'blocks': 'bs', 'hits': 'ht', 'points': 'pts' },
  nfl: FOOTBALL_STATS, ncaa_football: FOOTBALL_STATS, cfb: FOOTBALL_STATS,
  // batting_ keys: for a two-way player the plain ones hold his pitching line
  mlb: { 'hits': 'batting_h', 'home runs': 'batting_hr', 'rbis': 'batting_rbi', 'runs': 'batting_r', 'hrr': 'sum:batting_h+batting_r+batting_rbi', 'walks allowed': 'pitching_bb', 'stolen base': 'stolenBases', 'total base': 'totalBases', 'earned run': 'er', 'earned runs': 'er', 'earned runs allowed': 'er', 'hits allowed': 'pitching_h', 'outs': 'pitching_outs', 'pitching outs': 'pitching_outs', 'outs recorded': 'pitching_outs' },
};

/**
 * Computed/derived stats — used when the raw ESPN key doesn't exist in box score.
 * Each function receives the player's full stats object and returns a numeric value or null.
 */
const COMPUTED_STATS = {
  'pts': (stats) => {
    // Hockey: goals + assists (PTS not in ESPN hockey box score)
    if (stats.g !== undefined || stats.a !== undefined) {
      return (parseFloat(stats.g) || 0) + (parseFloat(stats.a) || 0);
    }
    return null;
  },
  'double_double': (stats) => ['pts', 'reb', 'ast', 'stl', 'blk'].filter(k => (parseFloat(stats[k]) || 0) >= 10).length >= 2 ? 1 : 0,
  'triple_double': (stats) => ['pts', 'reb', 'ast', 'stl', 'blk'].filter(k => (parseFloat(stats[k]) || 0) >= 10).length >= 3 ? 1 : 0,
  // Innings pitched "6.1" means 6 innings and 1 out
  'pitching_outs': (stats) => {
    const ip = parseFloat(stats.ip);
    return Number.isFinite(ip) ? Math.floor(ip) * 3 + Math.round((ip % 1) * 10) : null;
  },
  // ESPN only lists a player under fumbles once he has one
  'fumbles': (stats) => parseFloat(stats.fumbles_fum) || 0,
  'anytime_td': (stats) => {
    // Football: sum of all scoring TDs (rushing + receiving + return TDs, NOT passing TDs)
    let total = 0;
    for (const [key, val] of Object.entries(stats)) {
      if (key.endsWith('_td') && key !== 'passing_td') {
        total += parseFloat(val) || 0;
      }
    }
    return total > 0 ? total : null;
  },
};

// Stats that require MLB Stats API (not available in ESPN box score)
const MLB_API_STATS = new Set(['totalBases', 'stolenBases', 'doubles', 'triples', 'caughtStealing']);

// Short forms bettors and sportsbooks use for stat names
const STAT_ABBR = { pts: 'points', pt: 'points', reb: 'rebounds', rebs: 'rebounds', rbs: 'rebounds', rb: 'rebounds', ast: 'assists', asts: 'assists', assts: 'assists', ass: 'assists', stl: 'steals', blk: 'blocks', '3pm': 'three pointers made', '3ptm': 'three pointers made', '3s': 'three pointers made' };

// One spelling per word, so "rush yds", "rushing yd" and "rush yards" are all "rushing yards"
const STAT_WORDS = {
  yds: 'yards', yd: 'yards', yard: 'yards', yrds: 'yards', tds: 'touchdowns', td: 'touchdowns', touchdown: 'touchdowns',
  rush: 'rushing', rushes: 'rushing', pass: 'passing', passes: 'passing', rec: 'receiving', receive: 'receiving', att: 'attempts', atts: 'attempts', attempt: 'attempts',
  recs: 'receptions', reception: 'receptions', catches: 'receptions', comp: 'completions', comps: 'completions', completion: 'completions',
  ints: 'interceptions', int: 'interceptions', interception: 'interceptions', carry: 'carries', target: 'targets', tackle: 'tackles', sack: 'sacks',
  fumble: 'fumbles', point: 'points', rebound: 'rebounds', assist: 'assists', steal: 'steals', block: 'blocks', three: 'threes', turnover: 'turnovers',
  ks: 'strikeouts', so: 'strikeouts', strikeout: 'strikeouts', hit: 'hits', hr: 'home runs', hrs: 'home runs', homer: 'home runs', homers: 'home runs',
  rbi: 'rbis', run: 'runs', walk: 'walks', tb: 'total bases', sb: 'stolen bases', double: 'doubles', triple: 'triples',
  goal: 'goals', save: 'saves', shot: 'shots', sog: 'shots on goal', fgs: 'field goals made', fg: 'field goals made',
};
function plainStatName(name) {
  if (name.replace(/^alt\s+/, '') === 'rec') return 'receptions'; // house rule: "rec" with no yardage word is catches
  const t = name.replace(/\./g, '').replace(/^(?:player|total|alt)\s+(?!bases)/, '')
    .split(' ').map(w => STAT_WORDS[w] || w).join(' ')
    .replace(/^home runs? runs?$/, 'home runs').replace(/^home runs$/, 'home runs')
    .replace(/^(yards|touchdowns|attempts) (rushing|receiving|passing)$/, '$2 $1')
    .replace(/^(?:passing (?:completions|completed)|completed passing)$/, 'completions').replace(/^passing interceptions$/, 'interceptions thrown');
  return t;
}

const playerKey = (name) => String(name || '').normalize('NFD').toLowerCase().replace(/[^a-z ]/g, '')
  .replace(/\s+(jr|sr|ii|iii|iv|v)$/, '').replace(/\s+/g, ' ').trim();
/** "T. Hockenson": slips often shorten the first name to one letter */
const isShortName = (name) => /^[a-z] [a-z]/.test(playerKey(name));
function playerNameMatches(wanted, full) {
  const a = playerKey(wanted), b = playerKey(full);
  if (!a || !b) return false;
  if (a === b) return true;
  return isShortName(wanted) && b[0] === a[0] && b.slice(b.indexOf(' ') + 1) === a.slice(2);
}

/**
 * Turn a stat name into an ESPN box score key. Combos ("Points + Rebounds + Assists", "Pts+Reb") become
 * "sum:pts+reb+ast". Returns null when part of a combo isn't understood, so nothing is graded wrongly.
 */
function resolveStatKey(raw, overrides = {}) {
  const n = String(raw || '').toLowerCase().replace(/\s*o\/u\s*$/, '').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  const COMBO_ONLY = { p: 'points', r: 'rebounds', a: 'assists' }; // "P+R+A" (alone, "r" would mean runs)
  const look = (t) => { for (const a of [STAT_ABBR[t] || t, plainStatName(t)]) if (overrides[a] || STAT_MAP[a]) return overrides[a] || STAT_MAP[a]; return null; };
  const one = (t) => look(COMBO_ONLY[t] || t);
  const parts = n.split(/\s*(?:\+|&|\band\b)\s*/).filter(Boolean);
  if (parts.length > 1) { const keys = parts.map(one); return keys.every(Boolean) ? 'sum:' + keys.map(k => k.replace(/^sum:/, '')).join('+') : null; }
  // Already a box score key ("k", "pts")? Anything else is not understood: say so, never read it as 0
  const isKey = Object.values(overrides).includes(n) || Object.values(STAT_MAP).includes(n) || COMPUTED_STATS[n] || MLB_API_STATS.has(n);
  // House rule: "60+ rushing", "250+ pass", "40+ receiving" with nothing after it is yards. Never inside a combo.
  const bare = { rushing: 'rushing_yds', receiving: 'receiving_yds', passing: 'passing_yds' }[plainStatName(n)];
  return look(n) || bare || (isKey ? n : null);
}

/**
 * Parse a prop description into structured data
 * e.g. "Over 25.5 Points" → { direction: 'over', line: 25.5, stat: 'points', espnKey: 'pts' }
 * @param {string} propDesc - The prop description text
 * @param {string} [sport] - Sport key for sport-specific stat key overrides
 */
const plainWord = (w) => w.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');

/**
 * Removes the player's own name from around a prop ("Deni Avdija: 3+ threes" → "3+ threes").
 * Only words that are part of this player's name are removed, so stat and period words are never lost.
 */
function stripPlayerName(propDesc, playerName) {
  const name = new Set(String(playerName || '').split(/\s+/).map(plainWord).filter(Boolean));
  if (!name.size) return propDesc;
  let words = propDesc.trim().split(/\s+/);
  const full = String(playerName).split(/\s+/).map(plainWord).filter(Boolean);
  if (full.length > 1) { // the whole name, wherever it sits: "12+ Jayson Tatum Points"
    const at = words.findIndex((_, i) => full.every((n, j) => plainWord(words[i + j] || '') === n));
    if (at >= 0 && words.length > full.length) words = [...words.slice(0, at), ...words.slice(at + full.length)];
  }
  const isName = (w) => { const p = plainWord(w.replace(/['’]s\b/, '')); return !!p && name.has(p); };
  let start = 0, end = words.length;
  while (start < end && isName(words[start])) start++;
  while (end > start && isName(words[end - 1])) end--;
  const rest = words.slice(start, end).join(' ').replace(/^[\s:|,()\-–—]+|[\s:|,(\-–—]+$/g, '');
  return rest || propDesc;
}

/**
 * Football props written loosely, spelled out: "rush + rec yds", "rushing yards + receiving", "scrimmage yards",
 * and "110+ rushing + receiving" with no unit at all. House rule: a combo with no unit is always yards.
 * (On its own, "rec" is receptions and "rush" / "pass" / "receiving" are yards: see resolveStatKey.)
 */
function plainFootballProp(desc) {
  const family = (w) => (/^rush/i.test(w) ? 'rushing' : /^pass/i.test(w) ? 'passing' : 'receiving');
  const member = '(?:rush|rec|receiv|pass)(?:ing|e)?(?:\\s+(?:yards?|yds?|touchdowns?|tds?))?';
  const list = new RegExp(`\\b(?:(?:total|combined|combo)\\s+)?(${member}(?:\\s*(?:\\+|&|/|\\band\\b|\\bplus\\b)\\s*${member})+)\\b(?:\\s+(?:combined|combo|total))?(\\s+(?:yards?|yds?|touchdowns?|tds?))?(?!\\s*(?:att|carr|compl|[+&/]))`, 'i');
  return desc
    .replace(/\b(?:combined\s+|total\s+)?tackles?\s*(?:\+|&|\/|\band\b)\s*(?:assists?|asts?|ast)\b/i, 'tackles') // ESPN's tackle total includes assists
    .replace(/\b(?:(?:total\s+)?(?:yards?|yds?) from scrimmage|(?:total\s+)?scrimmage (?:yards?|yds?))\b/i, 'rushing yards + receiving yards')
    .replace(list, (all, members, after) => {
      const words = `${members} ${after || ''}`;
      const yards = /\by(?:ar)?ds?\b/i.test(words), tds = /\btds?\b|touchdown/i.test(words);
      if (yards && tds) return all; // two different stats
      return members.split(/\s*(?:\+|&|\/|\band\b|\bplus\b)\s*/i).map(m => `${family(m)} ${tds ? 'touchdowns' : 'yards'}`).join(' + ');
    });
}

function parsePropDescription(propDesc, sport, playerName) {
  if (!propDesc) return null;
  propDesc = stripPlayerName(propDesc, playerName)
    .replace(/(\d+)\s+or more\b/i, '$1+')                                      // "3 or more threes"
    .replace(/^to (?:record|have|get|make)\s+(?:a\s+)?(?=\d|double|triple)/i, '') // "To record a triple double"
    .replace(/(\d+\+)\s+made\s+/i, '$1 ')                                         // "3+ made threes"
    .replace(/(\d+\+)\s+alt\s+/i, '$1 ')                                          // "1+ ALT Hits"
    .replace(/\s+(?:made|thrown|recorded)\s*$/i, '')                              // "6+ Strikeouts Thrown"
    .replace(/\bPRA\b/i, 'points + rebounds + assists');
  if (String(ESPN_PATHS[sport] || 'football/').startsWith('football/')) propDesc = plainFootballProp(propDesc);
  const overrides = (sport && SPORT_STAT_OVERRIDES[sport]) || {};

  // First / last scorer: "First TD Scorer", "Last Goal Scorer", "First Basket", "First Home Run Hitter"
  const firstMatch = propDesc.trim().match(/^(first|1st|2nd|second|3rd|third|last)\s+(td|touchdown|goal|goalscorer|goal scorer|basket|field goal|fg|home run|homer|hr)(?:\s+(?:scorer|hitter))?$/i);
  if (firstMatch) {
    const word = firstMatch[2].toLowerCase();
    const eventKind = /^(td|touchdown)$/.test(word) ? 'td' : /^(home run|homer|hr)$/.test(word) ? 'hr' : /goal/.test(word) && word !== 'field goal' ? 'goal' : 'basket';
    const w = firstMatch[1].toLowerCase();
    const which = w === 'last' ? 'last' : /^(2nd|second)$/.test(w) ? 2 : /^(3rd|third)$/.test(w) ? 3 : 'first';
    return { first: true, which, eventKind, stat: 'first scorer', espnKey: 'first_scorer' };
  }

  // Double-double / triple-double
  const dd = propDesc.trim().match(/^(double|triple)[- ]double(?:\s*[:\-]?\s*yes)?$/i);
  if (dd) return { direction: 'over', line: 0.5, stat: `${dd[1].toLowerCase()} double`, espnKey: `${dd[1].toLowerCase()}_double`.replace('double_double', 'double_double') };

  // Team races: "First Team to Score: Lakers", "Race to 20 Points: Lakers" (the team after the colon is the one backed)
  const teamFirst = propDesc.trim().match(/^first team to score\s*:\s*(.+)$/i);
  if (teamFirst) return { teamRace: true, race: null, backed: teamFirst[1].trim(), stat: 'first team to score', espnKey: 'team_race' };
  const raceMatch = propDesc.trim().match(/^race to (\d+)\s+(?:points?|runs?)\s*:\s*(.+)$/i);
  if (raceMatch) return { teamRace: true, race: parseInt(raceMatch[1], 10), backed: raceMatch[2].trim(), stat: 'race', espnKey: 'team_race' };

  // Anytime scorer props: "Anytime Touchdown Scorer", "Anytime TD", "To Score a Touchdown", "Anytime Goalscorer"
  // These win with at least one TD / goal, so they grade as Over 0.5.
  const anyTd = propDesc.trim().match(/^(?:(?:anytime|any time)\s+(?:td|touchdown)s?(?:\s+scorer)?|to score (?:a|an|any)\s+(?:anytime\s+)?(?:td|touchdown))$/i);
  if (anyTd) return parsePropDescription('Over 0.5 touchdowns', sport);
  const anyHr = propDesc.trim().match(/^(?:(?:anytime|any time)\s+(?:home run|homer|hr)(?:\s+hitter)?|to hit a (?:home run|homer|hr))$/i);
  if (anyHr) return parsePropDescription('Over 0.5 home runs', sport);
  const anyGoal = propDesc.trim().match(/^(?:(?:anytime|any time)\s+(?:goal\s*scorer|goalscorer|goal)|to score (?:a|an|any)\s+(?:anytime\s+)?goal)$/i);
  if (anyGoal) return parsePropDescription('Over 0.5 goals', sport);

  // Only part of the game ("2nd AB - Over 3.5 ...", "1st half points"): the box score has full-game numbers only
  if (/\b(?:1st|2nd|3rd|4th|first|second|third|fourth|half|quarter|period|innings?|1h|2h|[1-4]q|q[1-4]|at[- ]bat|ab|plate)\b/i.test(propDesc)) return null;

  // Standard: "Over 2.5 Hits", "Under 4.5 Strikeouts"
  // Also: "More 11.5 AST+REB", "MORE | 21.5 PTS", "Over 17.5pts", "LeBron James Over 22.5 Points"
  const cleaned = propDesc.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/^(?:.+?\s+)?(over|under|more|less)\s+(\d+(?:\.\d+)?)\.?\s*(-?\s*[a-zA-Z].*)$/i)
    || cleaned.match(/^(?:.+?\s+)?(over|under|more|less)\s+(\d+(?:\.\d+)?)\s+(\d.*)$/i); // second form: stat starts with a digit (3-Pointers)
  if (match) {
    const direction = /^(over|more)$/i.test(match[1]) ? 'over' : 'under';
    const line = parseFloat(match[2]);
    let statName = match[3].toLowerCase().trim();
    // Golf: "Under 70.5 - Round 1" is a round score
    if (/^-?\s*round \d$/.test(statName)) statName = 'round score';
    const espnKey = resolveStatKey(statName, overrides);
    if (!espnKey) return null;
    return { direction, line, stat: statName, espnKey };
  }

  // Over/Under with no stat name — golf: "Under 71.5", "Over 69.5"
  const bareOU = propDesc.match(/^(over|under)\s+([\d.]+)$/i);
  if (bareOU && (!sport || String(sport).startsWith('golf'))) {
    const direction = bareOU[1].toLowerCase();
    const line = parseFloat(bareOU[2]);
    // Infer stat from sport context
    const statName = sport === 'golf_pga' ? 'score' : 'score';
    const espnKey = overrides[statName] || STAT_MAP[statName] || statName;
    return { direction, line, stat: statName, espnKey };
  }

  // ALT props: "ALT Hits 1+", "ALT Total Bases 2+", "ALT Strikeouts 5+"
  const altMatch = propDesc.match(/^ALT\s+(.+?)\s+(\d+)\+$/i);
  if (altMatch) {
    const statName = altMatch[1].toLowerCase().trim();
    const threshold = parseInt(altMatch[2], 10);
    const espnKey = resolveStatKey(statName, overrides);
    if (!espnKey) return null;
    // "ALT Hits 1+" means >= 1, which is equivalent to Over 0.5
    return { direction: 'over', line: threshold - 0.5, stat: statName, espnKey };
  }

  // Threshold props: "1+ Home Runs", "2+ Hits", "1+ Stolen Bases"
  const threshMatch = propDesc.match(/^(\d+)\+\s+(.+)$/i);
  if (threshMatch) {
    const threshold = parseInt(threshMatch[1], 10);
    const statName = threshMatch[2].toLowerCase().trim();
    const espnKey = resolveStatKey(statName, overrides);
    if (!espnKey) return null;
    // "1+ Home Runs" means >= 1, equivalent to Over 0.5
    return { direction: 'over', line: threshold - 0.5, stat: statName, espnKey };
  }

  // Stat first, then threshold: "Rebounds 6+", "Pts+Reb 30+"
  const revThresh = cleaned.match(/^([a-z][a-z +&\-\/]*?)\s+(\d+)\+$/i);
  if (revThresh) {
    const statName = revThresh[1].toLowerCase().trim();
    const espnKey = resolveStatKey(statName, overrides);
    if (!espnKey) return null;
    return { direction: 'over', line: parseInt(revThresh[2], 10) - 0.5, stat: statName, espnKey };
  }

  return null;
}

/** Does this box score carry the stat at all (directly, or as something it can be worked out from)? */
function boxScoreHasStat(players, espnKey) {
  if (espnKey.startsWith('sum:')) return espnKey.slice(4).split('+').every(k => boxScoreHasStat(players, k));
  if (MLB_API_STATS.has(espnKey)) return true; // filled in from the MLB Stats API
  const all = Object.values(players || {}).map(p => p.stats || {});
  if (espnKey === 'double_double' || espnKey === 'triple_double') return all.some(st => st.pts !== undefined && st.reb !== undefined);
  if (espnKey === 'pitching_outs') return all.some(st => st.ip !== undefined);
  if (espnKey === 'anytime_td') return all.some(st => Object.keys(st).some(k => k.endsWith('_td')));
  if (espnKey === 'fumbles' || espnKey === 'fumbles_lost') return all.some(st => st.rushing_yds !== undefined || st.receiving_yds !== undefined);
  if (espnKey === 'pts') return all.some(st => st.pts !== undefined || st.g !== undefined);
  return all.some(st => st[espnKey] !== undefined);
}

/**
 * True when a player prop is on an ESPN-tracked sport but its wording isn't one the grader understands,
 * so it will never grade on its own and a person has to close it.
 */
function needsManualGrade(sport, betCategory, propDescription, playerName, period) {
  if (betCategory !== 'player_prop' || !propDescription || !ESPN_SUPPORTED.has(sport)) return false;
  const special = readSpecialProp({ playerName, propDescription, sport, period });
  if (special) return !special.parsed;
  const parsed = parsePropDescription(propDescription, sport, playerName);
  if (!parsed) return true;
  if (parsed.teamRace || parsed.first) return false;
  if (/^(soccer|tennis)\//.test(ESPN_PATHS[sport] || '')) return true; // ESPN gives no soccer player stats
  const known = new Set([...Object.values(STAT_MAP), ...Object.values(SPORT_STAT_OVERRIDES[sport] || {}), ...Object.keys(COMPUTED_STATS), ...MLB_API_STATS, ...GOLF_STATS]);
  const keys = parsed.espnKey.startsWith('sum:') ? parsed.espnKey.slice(4).split('+') : [parsed.espnKey];
  return !keys.every(k => known.has(k));
}

/**
 * A bet's saved start time as a Date: ISO, or "Sat Dec 19 12:00 PM ET" (noon if no time is given).
 * The text has no year, so take the one that puts the date closest to now ("Jan 3" seen in December is next year).
 */
function parseStart(text, now = new Date()) {
  if (!text) return null;
  const m = String(text).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\b(?!:)(?:.*?\b(\d{1,2}):(\d{2})\s*([AP])M)?/i);
  if (!m || /^\d{4}-/.test(text)) {
    const d = new Date(text);
    return !isNaN(d.getTime()) && Math.abs(d.getFullYear() - now.getFullYear()) <= 5 ? d : null;
  }
  const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3;
  const hour = m[3] ? (Number(m[3]) % 12) + (m[5].toUpperCase() === 'P' ? 12 : 0) : 12;
  const inYear = (y) => {
    const utc = new Date(Date.UTC(y, month, Number(m[2]), hour, Number(m[4] || 0)));
    const eastern = new Date(utc.toLocaleString('en-US', { timeZone: 'America/New_York' }) + ' UTC');
    return new Date(utc.getTime() + (utc.getTime() - eastern.getTime()));
  };
  const y = now.getFullYear();
  return [y - 1, y, y + 1].map(inYear).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

/**
 * Resolve ESPN game ID for a bet based on team names, sport, and date.
 * Tries the event_start_time date first, then today.
 * @param {string} sport - Our internal sport key
 * @param {string} teamA - Team A name
 * @param {string} teamB - Team B name (optional)
 * @param {string} [eventStartTime] - ISO/free-text start time (used to derive date)
 * @returns {Object|null} { gameId, game } or null
 */
async function resolveGameId(sport, teamA, teamB, eventStartTime) {
  if (!sport) return null;

  const start = parseStart(eventStartTime);
  const dateStr = start ? start.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '') : null;

  // UFC/MMA: each fight on a card is its own game — match by fighter name
  if (sport === 'ufc' || sport === 'mma') {
    if (!teamA) return null;
    const etDate2 = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, ''); };
    const ufcDates = [];
    if (dateStr) ufcDates.push(dateStr);
    for (const off of [-1, 0, 1, 2]) { const d = etDate2(off); if (!ufcDates.includes(d)) ufcDates.push(d); }
    for (const d of ufcDates) {
      const fights = await getUFCFights(d);
      let fight = matchTeamToGame(teamA, fights);
      if (!fight && teamB) fight = matchTeamToGame(teamB, fights);
      if (fight) return { gameId: fight.id, game: fight };
    }
    return null;
  }

  // Golf: tournament is a single event, return it directly.
  // Try a range of dates — tournaments span 4 days and ESPN may not list the event
  // until round 1 begins, so a bet placed the day before needs adjacent-date fallback.
  if (sport === 'golf_pga' || sport === 'golf_liv' || sport === 'golf_dp' || sport === 'golf_lpga' || sport === 'golf_champions') {
    const espnPath = ESPN_PATHS[sport];
    if (!espnPath) return null;
    const etDateStr = (offset) => {
      const [y,m,d] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).split('-').map(Number);
      const s = new Date(y, m-1, d+offset);
      return s.getFullYear()+String(s.getMonth()+1).padStart(2,'0')+String(s.getDate()).padStart(2,'0');
    };
    // Build ordered candidate dates: derived date first, then today ±3 days
    const golfDates = [];
    if (dateStr) golfDates.push(dateStr);
    for (const off of [0, 1, -1, 2, -2, 3, -3]) {
      const d = etDateStr(off);
      if (!golfDates.includes(d)) golfDates.push(d);
    }
    for (const ds of golfDates) {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${ds}`;
        const res = await fetch(url);
        if (!res.ok) continue;
        const json = await res.json();
        const event = json.events?.[0];
        if (event) return { gameId: event.id, game: { id: event.id, sport, name: event.name, state: event.status?.type?.state || 'pre' } };
      } catch {}
    }
    return null;
  }

  if (!teamA) return null;

  // Helper: ET date string with day offset
  const etDate = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  };

  // Build ordered list of dates to try: derived date first, then yesterday/today/tomorrow/+2
  const datesToTry = [];
  if (dateStr) datesToTry.push(dateStr);
  for (const offset of [-1, 0, 1, 2]) {
    const d = etDate(offset);
    if (!datesToTry.includes(d)) datesToTry.push(d);
  }

  // Search each candidate date and keep the best match. A game with BOTH teams beats one
  // that only matches a single team (so "Purdue" can't grab Purdue Fort Wayne), and a live
  // or finished game beats one that hasn't started. Later dates never overwrite a better match.
  // A single-team match is accepted only for a game that hasn't finished.
  const bothTeams = (g) => !!teamB && !!matchTeamToGame(teamA, [g]) && !!matchTeamToGame(teamB, [g]);
  let best = null;
  const gamesForA = new Set(), gamesForB = new Set(); // every game each name matched, on any day
  for (const d of datesToTry) {
    try {
      const games = await getTodaysGames(sport, d);
      if (!games.length) continue;
      const exact = games.find(bothTeams) || null;
      const forA = matchTeamToGame(teamA, games), forB = teamB ? matchTeamToGame(teamB, games) : null;
      if (forA) gamesForA.add(forA.id);
      if (forB) gamesForB.add(forB.id);
      const found = exact || matchTeamToGame(teamA, games) || (teamB && matchTeamToGame(teamB, games)) || null;
      if (!found) continue;
      // Only one team matched: too weak to trust a finished game, or a different day than the user gave
      if (!exact && (found.state === 'post' || (dateStr && d !== dateStr))) continue;
      const score = (exact ? 10 : 0) + (found.state !== 'pre' ? 1 : 0);
      if (!best || score > best.score) best = { game: found, score };
      // Right game, and either under way or on the date the user gave: no need to look further
      if (exact && (found.state !== 'pre' || d === dateStr)) break;
    } catch {}
  }
  // Each team matched a different game and none has both: the bet's real game isn't on the
  // schedule yet, so match nothing and let the retry try again later
  if (best && best.score < 10 && gamesForA.size && gamesForB.size) best = null;
  const game = best?.game || null;

  if (game) return { gameId: game.id, game };
  return null;
}

const playsHalves = (sport) => sport === 'cbb' || sport === 'ncaa_mbb' || String(ESPN_PATHS[sport] || '').startsWith('soccer/');
const isCalledOff = (game) => /POSTPONED|CANCELL?ED|ABANDONED|WALKOVER/.test(game?.status || '');

/**
 * Get scores for a specific period/quarter from linescore data.
 * @param {Object} game - Game object with linescores
 * @param {string} period - Period key (full_game, 1st_quarter, 1st_half, etc.)
 * @returns {Object|null} { home, away } scores for the period
 */
function getPeriodScores(game, period, sport) {
  if (!period || period === 'full_game') {
    return { home: game.home?.score ?? 0, away: game.away?.score ?? 0 };
  }

  const linescores = getLinescores(game);
  if (!linescores) return null;

  // Map period to linescore array indices
  const PERIOD_INDICES = {
    '1st_quarter': [0],
    '2nd_quarter': [1],
    '3rd_quarter': [2],
    '4th_quarter': [3],
    '1st_half': [0, 1],
    '1st_set': [0],
    '1st_period': [0],
    '2nd_period': [1],
    '3rd_period': [2],
    'first_3': [0, 1, 2],
    'first_5': [0, 1, 2, 3, 4],
    '1st_inning': [0],
    '2nd_inning': [1],
    '3rd_inning': [2],
    '4th_inning': [3],
    '5th_inning': [4],
  };

  // Men's college basketball and soccer play two halves, not four quarters
  const halves = playsHalves(sport || game.sport);
  if (halves && /quarter/.test(period)) return null;
  let indices = halves && period === '1st_half' ? [0] : PERIOD_INDICES[period];

  // 2nd_half: index 2 through end (includes OT)
  if (period === '2nd_half') {
    const maxLen = Math.max(linescores.home?.length || 0, linescores.away?.length || 0);
    indices = [];
    for (let i = halves ? 1 : 2; i < maxLen; i++) indices.push(i);
  }

  if (!indices || !indices.length) return null;
  if (indices.some(i => !linescores.home?.[i] && !linescores.away?.[i])) return null; // that part hasn't been played

  const sumScores = (ls, idxs) => idxs.reduce((sum, i) => {
    return sum + (parseFloat(ls?.[i]?.displayValue || ls?.[i]?.value || '0') || 0);
  }, 0);

  return {
    home: sumScores(linescores.home, indices),
    away: sumScores(linescores.away, indices),
  };
}

/** Win, loss or push against a line. Before it is settled, only a line already passed can be graded. */
function gradeLine({ direction, line }, value, settled) {
  if (value > line) return direction === 'over' ? 'win' : 'loss';
  if (!settled) return null;
  if (value < line) return direction === 'over' ? 'loss' : 'win';
  return 'push';
}

/** Round totals: the .5 is the halfway point of the round, so Over 2.5 needs the fight to pass 2:30 of round 3 */
function gradeFightRounds(game, line, isOver) {
  const clock = String(game.fightClock || '').match(/^(\d+):(\d\d)$/);
  if (game.state !== 'post' || !game.fightRound || !clock || isNaN(line)) return null;
  const seconds = Number(clock[1]) * 60 + Number(clock[2]);
  if (!game.home?.score && !game.away?.score && seconds < 300) return null; // stopped with no winner: a no contest
  return gradeLine({ direction: isOver ? 'over' : 'under', line }, game.fightRound - 1 + seconds / 300, true);
}

/**
 * Games (or sets) for a tennis spread or total. A line of 1.5 or 2.5 could mean sets or games,
 * so unless the slip says which, a person decides.
 */
function tennisGames(game, period, wagerType, line, pick) {
  const ls = getLinescores(game);
  if (!ls?.home?.length || isNaN(line) || game.state !== 'post') return null;
  const saysSets = /\bsets?\b/i.test(String(pick || '').replace(/1st set|\(1S\)/i, '')), saysGames = /\bgames?\b/i.test(pick || '');
  const total = wagerType !== 'spread';
  const full = !period || period === 'full_game';
  if (full && (saysSets || (total && line <= 5.5 && !saysGames))) return { home: game.home.score, away: game.away.score };
  if (full && !total && Math.abs(line) < 3 && !saysGames) return null;
  if (full && game.doubles) return null; // a match tiebreak is counted differently from book to book
  const sets = full ? ls.home.map((_, i) => i) : [0];
  const sum = (side) => sets.reduce((t, i) => t + (Number(ls[side]?.[i]?.value ?? ls[side]?.[i]?.displayValue) || 0), 0);
  return { home: sum('home'), away: sum('away') };
}

const DST_NAME = /\b(d\s*\/\s*st|dst|defen[cs]e|special teams)\b/i;
const isTeamDefense = (name) => DST_NAME.test(String(name || ''));
/** "Skenes / Peralta" → both names; anything that isn't two or more people → null */
function combinedPlayers(name) {
  if (!name || isTeamDefense(name)) return null;
  const parts = String(name).split(/\s*(?:\/|&|\+|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);
  return parts.length > 1 && parts.every(p => p.replace(/[^a-z]/gi, '').length >= 3) ? parts : null;
}
const PART_WORDS = [
  [/\b(?:1st|first)[- ]half\b|\b1h\b/i, '1st_half'], [/\b(?:2nd|second)[- ]half\b|\b2h\b/i, '2nd_half'],
  [/\b(?:1st|first)[- ](?:quarter|qtr)\b|\b(?:1q|q1)\b/i, '1st_quarter'], [/\b(?:2nd|second)[- ](?:quarter|qtr)\b|\b(?:2q|q2)\b/i, '2nd_quarter'],
  [/\b(?:3rd|third)[- ](?:quarter|qtr)\b|\b(?:3q|q3)\b/i, '3rd_quarter'], [/\b(?:4th|fourth)[- ](?:quarter|qtr)\b|\b(?:4q|q4)\b/i, '4th_quarter'],
];
function partOfGame(desc, period) {
  let part = period && period !== 'full_game' ? period : null, text = String(desc || '');
  for (const [re, key] of PART_WORDS) if (re.test(text)) { part = part || key; text = text.replace(re, ' '); }
  text = text.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s+in(?: the)?$/i, '').replace(/^[\s\-–:]+|[\s\-–:]+$/g, '');
  return { part, text };
}

/** The player's number for a plain stat or a "sum:" of stats */
function statNumber(stats, key) {
  if (key.startsWith('sum:')) return key.slice(4).split('+').reduce((t, k) => t + statNumber(stats, k), 0);
  const raw = stats?.[key];
  const v = parseFloat(String(raw ?? '').split('-')[0] || raw) || 0;
  return v || (COMPUTED_STATS[key] ? COMPUTED_STATS[key](stats || {}) || 0 : 0);
}
const sat = (p) => !Object.keys(p.stats || {}).length || parseFloat(p.stats.min ?? p.stats.minutes ?? 1) === 0;

/**
 * Props that aren't one player's full-game number: a team defense, two players added together, or part of a game.
 * The grader and the live card both use this, so they can't disagree.
 * @returns {null | {parsed, value, settled, outcome?, statLine?}} null for an ordinary prop; parsed null = by hand;
 *   value null = can't be read yet
 */
function readSpecialProp({ playerName, propDescription, sport, period, summary }) {
  const path = ESPN_PATHS[sport] || '', kind = path.split('/')[0];
  if (!playerName || !propDescription || !['football', 'basketball', 'baseball', 'hockey'].includes(kind)) return null;
  const byHand = { parsed: null, value: null, settled: false };
  const { part, text } = partOfGame(propDescription, period);
  const done = summary?.state === 'post';

  if (isTeamDefense(playerName)) {
    if (kind !== 'football' || part) return byHand;
    const words = stripPlayerName(text, playerName).replace(DST_NAME, ' ').replace(/\s+/g, ' ').trim();
    const parsed = parsePropDescription(/^(?:to score (?:a )?)?(?:td|touchdown)s?(?: scored)?(?:\s*:?\s*yes)?$/i.test(words) ? 'Anytime TD' : words, sport);
    if (parsed?.espnKey !== 'anytime_td') return byHand;
    const side = summary && ['home', 'away'].filter(s => isDefenseOf(playerName, summary[s]));
    if (!summary?.dst || side?.length !== 1) return { parsed, value: null, settled: done };
    const t = summary.dst[String(summary[side[0]].id)] || { td: 0, unclear: 0 };
    return { parsed, value: t.unclear && t.td <= parsed.line ? null : t.td, settled: done, statLine: `${t.td} DEF/ST TD` };
  }

  const names = combinedPlayers(playerName);
  if (names) {
    if (part || /\b(each|both|either)\b/i.test(text)) return byHand;
    const words = names.reduce((d, nm) => stripPlayerName(d, nm), text).replace(/\b(combined|total)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    const parsed = parsePropDescription(words, sport);
    if (!parsed || parsed.first || parsed.teamRace || parsed.espnKey.replace(/^sum:/, '').split('+').some(k => MLB_API_STATS.has(k) || k === 'passing_long')) return byHand;
    if (!summary) return { parsed, value: null, settled: false };
    const found = names.map(nm => findOne(summary.players, nm));
    // One of them didn't play: the whole bet is void. Only said when he is on a team in this game.
    if (done && found.some((p, i) => (p ? sat(p) : summary.teamNames && rosterHas(summary.teamNames, names[i])))) return { parsed, value: null, settled: true, outcome: 'void' };
    if (found.some(p => !p || sat(p)) || !boxScoreHasStat(summary.players, parsed.espnKey)) return { parsed, value: null, settled: done };
    const each = found.map(p => statNumber(p.stats, parsed.espnKey));
    return { parsed, value: each.reduce((a, b) => a + b, 0), settled: done, statLine: found.map((p, i) => `${p.name.split(' ').slice(-1)[0].toUpperCase()} ${each[i]}`).join(' · ') };
  }

  if (!part) return null;
  const parsed = parsePropDescription(text, sport, playerName);
  if (!parsed || parsed.first || parsed.teamRace) return byHand;
  const halves = playsHalves(sport);
  if (kind === 'basketball') {
    const keys = parsed.espnKey.replace(/^sum:/, '').split('+');
    if (!keys.every(k => playStats.PART_STATS.has(k)) || !playStats.periodNumbers(part, halves)) return byHand;
    const player = summary && findPlayer(summary.players, playerName);
    const settled = !!summary && playStats.partIsOver(summary, part, halves);
    if (done && player && sat(player)) return { parsed, value: null, settled, outcome: 'push' };
    return { parsed, value: player ? playStats.partStat(summary, player, parsed.espnKey, part, halves) : null, settled };
  }
  if (kind === 'football' && part === '1st_half') {
    const player = summary && findPlayer(summary.players, playerName);
    const firstHalf = summary?.state === 'in' && (summary.period <= 2 || summary.status === 'STATUS_HALFTIME');
    if (!player || !firstHalf || !boxScoreHasStat(summary.players, parsed.espnKey) || (parsed.espnKey === 'passing_long' && player.stats.passing_long === undefined)) return { parsed, value: null, settled: false };
    return { parsed, value: statNumber(player.stats, parsed.espnKey), settled: summary.halftimeMs >= 3 * 60_000 };
  }
  return byHand;
}

/** Is "NY Giants D/ST" this team's defense? Goes by the nickname, or the whole place name for "Houston D/ST" */
function isDefenseOf(name, team) {
  const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  const mine = words(String(name).replace(DST_NAME, ' ')), full = words(team?.name);
  if (!mine || !full) return false;
  return mine === words(team.abbreviation) || full === mine || full.startsWith(mine + ' ') || mine.split(' ').pop() === full.split(' ').pop();
}
/** One player by full name, or by last name when only one in the game has it */
function findOne(players, name) {
  if (/\s/.test(name.trim())) return findPlayer(players, name);
  const key = playerKey(name);
  const hits = [...new Set(Object.values(players || {}))].filter(p => playerKey(p?.name).split(' ').slice(1).join(' ') === key);
  return hits.length === 1 ? hits[0] : null;
}
const rosterHas = (names, who) => names.filter(nm => { const a = playerKey(nm), b = playerKey(who); return a === b || playerNameMatches(who, nm) || (!b.includes(' ') && a.endsWith(' ' + b)); }).length === 1;

/**
 * Auto-resolve a bet or parlay leg result based on ESPN final game data.
 * Supports period-based bets (1st_quarter, 1st_half, etc.) using linescore data.
 * Supports computed stats (hockey points = G+A, football anytime TD).
 */
function resolveResult({ wagerType, pick, teamA, teamB, spreadValue, playerName, propDescription, sport, game, summary, period, fightRound, fightMethod }) {
  if (!game) return null;
  // Never played: the bet is void. Stopped partway: books differ, so a person decides
  if (isCalledOff(game)) return 'void';
  if (/SUSPENDED|RETIRED|FORFEIT/.test(game.status || '') && game.state === 'post') return null;
  // Golf tournaments stay 'in' for days — resolve per-round via summary._golfRoundScore
  // NRFI/YRFI can resolve after 1st inning (game must be at least 'in', not 'pre')
  const isNrfiType = wagerType === 'nrfi' || wagerType === 'yrfi';
  if (isNrfiType && game.state === 'pre') return null;  // game hasn't started
  // Props/totals can early-resolve "over" direction mid-game (stat only goes up)
  const canEarlyOver = ['prop', 'homerun', 'total', 'team_total', 'mlb_live'].includes(wagerType);
  const earlyResolve = sport === 'golf_pga' || isNrfiType || canEarlyOver;
  if (game.state !== 'post' && !earlyResolve) return null;

  // Compute scores based on period — use linescore data for period bets
  let homeScore, awayScore;
  if (period && period !== 'full_game' && wagerType !== 'prop') { // player props read their own part of the game
    const periodGame = getLinescores(game)?.home?.length || !summary?.linescores ? game : { ...game, linescores: summary.linescores };
    const periodScores = getPeriodScores(periodGame, period, sport);
    if (!periodScores) return null; // Can't resolve period bet without linescore data
    homeScore = periodScores.home;
    awayScore = periodScores.away;
  } else {
    homeScore = game.home?.score ?? 0;
    awayScore = game.away?.score ?? 0;
  }

  const tennis = String(ESPN_PATHS[sport] || '').startsWith('tennis/');
  const fight = sport === 'ufc' || sport === 'mma';
  if (tennis && ['spread', 'total', 'team_total'].includes(wagerType)) {
    const games = tennisGames(game, period, wagerType, parseFloat(spreadValue), pick);
    if (!games) return null;
    ({ home: homeScore, away: awayScore } = games);
  }

  // Determine which team the user picked (home or away) — skip for golf (no teams)
  const pickTeamSide = sport === 'golf_pga' ? null : identifyPickSide(pick, teamA, teamB, game);

  switch (wagerType) {
    case 'moneyline': {
      const soccer = String(ESPN_PATHS[sport] || '').startsWith('soccer/');
      if (soccer && /^(?:the\s+)?(?:draw|tie)\b/i.test(pick || '')) return homeScore === awayScore ? 'win' : 'loss';
      if (!pickTeamSide) return null;
      const pickScore = pickTeamSide === 'home' ? homeScore : awayScore;
      const oppScore = pickTeamSide === 'home' ? awayScore : homeScore;

      // For fight bets with a specific round requirement, check the round too
      // ESPN provides the round the fight ended in via game.fightRound
      if (fightRound && (sport === 'ufc' || sport === 'mma' || sport === 'boxing')) {
        if (game.state !== 'post') return null;
        const endedInRound = game.fightRound === parseInt(fightRound);
        if (!endedInRound) return pickScore > oppScore ? 'loss' : null; // wrong round = loss if picked fighter won, wait if not
        // Correct round — still need the right fighter to have won
      }

      // Method bets (fightMethod set) can't be auto-resolved — ESPN doesn't expose KO/Sub/Decision
      if (fightMethod && (sport === 'ufc' || sport === 'mma' || sport === 'boxing')) {
        return null; // Leave for manual close
      }

      if (pickScore > oppScore) return 'win';
      if (pickScore < oppScore) return 'loss';
      return soccer ? 'loss' : 'push'; // a soccer moneyline is three-way, so a draw loses
    }

    case 'spread': {
      if (!pickTeamSide || spreadValue == null) return null;
      const pickScore = pickTeamSide === 'home' ? homeScore : awayScore;
      const oppScore = pickTeamSide === 'home' ? awayScore : homeScore;
      const adjusted = pickScore + parseFloat(spreadValue);
      if (adjusted > oppScore) return 'win';
      if (adjusted < oppScore) return 'loss';
      return 'push';
    }

    case 'total': {
      if (spreadValue == null) return null;
      if (fight) return gradeFightRounds(game, parseFloat(spreadValue), /over/i.test(pick));
      const totalScore = homeScore + awayScore;
      const line = parseFloat(spreadValue);
      const isOver = /over/i.test(pick);
      if (isOver && totalScore > line) return 'win';
      if (!isOver && totalScore > line) return 'loss';
      if (game.state !== 'post') return null; // live: score can still go up
      if (isOver && totalScore < line) return 'loss';
      if (!isOver && totalScore < line) return 'win';
      return 'push';
    }

    case 'team_total': {
      if (spreadValue == null || !pickTeamSide) return null;
      const teamScore = pickTeamSide === 'home' ? homeScore : awayScore;
      const line = parseFloat(spreadValue);
      const isOver = /over/i.test(pick);
      if (isOver && teamScore > line) return 'win';
      if (!isOver && teamScore > line) return 'loss';
      if (game.state !== 'post') return null; // live: score can still go up
      if (isOver && teamScore < line) return 'loss';
      if (!isOver && teamScore < line) return 'win';
      return 'push';
    }

    case 'nrfi': {
      // NRFI = No Run First Inning — need 1st inning linescore data to exist
      const linescores = getLinescores(game);
      if (!linescores) return null;
      // Make sure 1st inning data actually exists (not just empty arrays)
      const homeInning1 = linescores.home?.[0];
      const awayInning1 = linescores.away?.[0];
      if (!homeInning1 && !awayInning1) return null; // no 1st inning data yet
      const homeR1 = parseFloat(homeInning1?.displayValue || homeInning1?.value || '0');
      const awayR1 = parseFloat(awayInning1?.displayValue || awayInning1?.value || '0');
      // Only resolve once BOTH halves of the 1st inning are done (need bottom of 1st)
      // If game is still in the 1st inning, wait — unless game is already past inning 1
      if (game.state === 'in') {
        const inning = game._raw?.competitions?.[0]?.status?.period || 0;
        if (inning <= 1) return null; // still in 1st inning, wait
      }
      return (homeR1 === 0 && awayR1 === 0) ? 'win' : 'loss';
    }

    case 'yrfi': {
      const linescores = getLinescores(game);
      if (!linescores) return null;
      const homeInning1 = linescores.home?.[0];
      const awayInning1 = linescores.away?.[0];
      if (!homeInning1 && !awayInning1) return null;
      const homeR1 = parseFloat(homeInning1?.displayValue || homeInning1?.value || '0');
      const awayR1 = parseFloat(awayInning1?.displayValue || awayInning1?.value || '0');
      // YRFI can resolve early if a run scores in top of 1st
      if (homeR1 > 0 || awayR1 > 0) return 'win';
      // But can only confirm loss after full 1st inning
      if (game.state === 'in') {
        const inning = game._raw?.competitions?.[0]?.status?.period || 0;
        if (inning <= 1) return null; // still in 1st inning
      }
      return 'loss';
    }

    case 'homerun': {
      // Need box score for HR data
      if (!summary) return null;
      const totalHRs = countGameHomers(summary);
      if (totalHRs === null) return null;

      // Yes/No HR bet
      if (/^yes\b/i.test(pick)) {
        if (totalHRs > 0) return 'win';
        if (game.state !== 'post') return null; // live: HRs can still happen
        return 'loss';
      }
      if (/^no\b/i.test(pick)) {
        if (totalHRs > 0) return 'loss';
        if (game.state !== 'post') return null; // live: HRs can still happen
        return 'win';
      }

      // Over/Under HR bet
      if (spreadValue != null) {
        const line = parseFloat(spreadValue);
        const isOver = /over/i.test(pick);
        if (isOver && totalHRs > line) return 'win';
        if (!isOver && totalHRs > line) return 'loss';
        if (game.state !== 'post') return null; // live: HRs can still happen
        if (isOver && totalHRs < line) return 'loss';
        if (!isOver && totalHRs < line) return 'win';
        return 'push';
      }
      return null;
    }

    case 'prop': {
      // Player prop — need game summary with box score
      if (!summary || !propDescription) return null;
      const special = readSpecialProp({ playerName, propDescription, sport, period, summary });
      if (special) {
        if (special.outcome) return special.outcome;
        if (!special.parsed || special.value == null) return null;
        return gradeLine(special.parsed, special.value, special.settled);
      }
      const parsed = parsePropDescription(propDescription, sport, playerName);
      if (!parsed) return null;
      if (parsed.teamRace) return resolveTeamRace({ race: parsed.race, backed: parsed.backed, teamA, teamB, game, summary });
      if (!playerName) return null;
      // Box scores only have full-game numbers, so a first-half prop can't be graded from them
      if (period && period !== 'full_game' && !String(sport).startsWith('golf')) return null;
      if (parsed.first) return resolveFirstScorer({ eventKind: parsed.eventKind, which: parsed.which, playerName, game, summary });

      // Golf round score — resolved from golf scoreboard, not box score
      if (GOLF_STATS.has(parsed.espnKey) && sport === 'golf_pga') {
        if (summary?._golfRoundScore === undefined) return null;
        const statVal = summary._golfRoundScore;
        if (parsed.direction === 'over') {
          if (statVal > parsed.line) return 'win';
          if (statVal < parsed.line) return 'loss';
          return 'push';
        } else {
          if (statVal < parsed.line) return 'win';
          if (statVal > parsed.line) return 'loss';
          return 'push';
        }
      }

      // Never grade off data that isn't there: an empty box score (soccer) or a stat this box score doesn't
      // carry would otherwise read as 0 or "did not play" and settle the bet wrongly. Leave it open instead.
      if (!Object.keys(summary.players || {}).length) return null;
      if (!boxScoreHasStat(summary.players, parsed.espnKey)) return null;

      const playerData = findPlayer(summary.players, playerName);
      if (!playerData) {
        // Game over but player not in box score = DNP → push (a shortened name may just not have matched)
        if (isShortName(playerName)) return null;
        if (game.state === 'post') return 'push';
        return null;
      }

      // An empty stat line on a finished game means did not play → push, not a loss off a stat of 0
      if (game.state === 'post' && !Object.keys(playerData.stats || {}).length) return 'push';

      // Check for DNP: player in box score but played 0 minutes (NBA/NFL/NHL)
      const minRaw = playerData.stats?.min || playerData.stats?.minutes;
      if (game.state === 'post' && minRaw !== undefined) {
        const minVal = typeof minRaw === 'string' ? parseFloat(minRaw) : minRaw;
        if (minVal === 0) return 'push'; // DNP
      }

      // Two passers and no clear longest completion: leave it for a person, never read it as 0
      if (parsed.espnKey === 'passing_long' && playerData.stats?.passing_long === undefined && parseFloat(playerData.stats?.completions) > 0) return null;

      let statVal;
      const readStat = (key) => {
        const raw = playerData.stats?.[key];
        let v = (typeof raw === 'string' && /^\d+-\d+$/.test(raw)) ? (parseFloat(raw.split('-')[0]) || 0) : (parseFloat(raw) || 0);
        if (v === 0 && COMPUTED_STATS[key] && playerData.stats) { const c = COMPUTED_STATS[key](playerData.stats); if (c !== null) v = c; }
        return v;
      };
      if (parsed.espnKey.startsWith('sum:')) {
        // Combo prop (Pts + Reb + Ast): add up each part
        statVal = parsed.espnKey.slice(4).split('+').reduce((t, k) => t + readStat(k), 0);
      } else {
        const rawStat = playerData.stats?.[parsed.espnKey];
        // Handle "made-attempted" format (e.g. NBA 3pt: "3-7")
        if (typeof rawStat === 'string' && rawStat.includes('-') && /^\d+-\d+$/.test(rawStat)) {
          statVal = parseFloat(rawStat.split('-')[0]) || 0;
        } else {
          statVal = parseFloat(rawStat) || 0;
        }
      }

      // Try computed/derived stats if raw value is 0 (e.g. hockey points = G+A, anytime TD)
      if (statVal === 0 && COMPUTED_STATS[parsed.espnKey] && playerData.stats) {
        const computed = COMPUTED_STATS[parsed.espnKey](playerData.stats);
        if (computed !== null) statVal = computed;
      }

      // If ESPN doesn't have this stat and it's an MLB game, try MLB Stats API
      if (statVal === 0 && MLB_API_STATS.has(parsed.espnKey) && ['mlb', 'kbo', 'npb'].includes(sport)) {
        // Will be resolved by the poller which passes mlbPlayerStats
        if (summary._mlbStats) {
          statVal = parseFloat(summary._mlbStats[parsed.espnKey]) || 0;
        } else {
          return null; // Can't resolve yet — need MLB API data
        }
      }

      if (parsed.direction === 'over') {
        if (statVal > parsed.line) return 'win';
        if (game.state !== 'post') return null; // live: stat can still go up
        if (statVal < parsed.line) return 'loss';
        return 'push';
      } else {
        if (statVal > parsed.line) return 'loss';
        if (game.state !== 'post') return null; // live: stat can still go up
        if (statVal < parsed.line) return 'win';
        return 'push';
      }
    }

    case 'double_chance': {
      // Pick format: "Double Chance: Arsenal or Draw" — covers 2 of 3 outcomes
      if (homeScore === awayScore) {
        // Draw — win if bet includes draw option
        return /draw/i.test(pick) ? 'win' : 'loss';
      }
      // A team won — check if it's the team the user picked via identifyPickSide
      if (!pickTeamSide) return null;
      const pickScore = pickTeamSide === 'home' ? homeScore : awayScore;
      const oppScore  = pickTeamSide === 'home' ? awayScore : homeScore;
      return pickScore > oppScore ? 'win' : 'loss';
    }

    case 'draw_no_bet': {
      if (homeScore === awayScore) return 'push'; // Draw = push
      if (!pickTeamSide) return null;
      const pickScore = pickTeamSide === 'home' ? homeScore : awayScore;
      const oppScore = pickTeamSide === 'home' ? awayScore : homeScore;
      return pickScore > oppScore ? 'win' : 'loss';
    }

    case 'mlb_live': {
      // MLB Live bets — resolve using ESPN linescore + MLB Stats API play-by-play
      if (!pick) return null;

      // ── Next Pitch — resolve from play-by-play pitch events ──
      // Pick format: "Next Pitch: Strike (Called) — Cole to Trout (3rd AB, Pitch 2) | NYY vs LAA"
      const nextPitchMatch = pick.match(/Next Pitch:\s*(.+?)\s*—\s*(.+?)\s+to\s+(.+?)\s*\((?:(\d+)(?:st|nd|rd|th)\s+AB|AB\s+(\d+)),\s*Pitch\s+(\d+)\)/i);
      if (nextPitchMatch) {
        const expectedOutcome = nextPitchMatch[1].trim();
        const pitcherName = nextPitchMatch[2].trim();
        const batterName = nextPitchMatch[3].trim();
        const abNum = parseInt(nextPitchMatch[4] || nextPitchMatch[5]);
        const pitchNumInAB = parseInt(nextPitchMatch[6]);
        const pbp = summary?._mlbPlayByPlay;
        if (!pbp) return null;

        // Find the batter's Nth plate appearance (including in-progress ones)
        const atBat = findPlayerAtBatIncludeActive(pbp, batterName, abNum);
        if (!atBat) return null;

        // Find the specific pitch within this AB
        const pitchEvents = (atBat.playEvents || []).filter(e => e.isPitch);
        if (pitchNumInAB > pitchEvents.length) return null; // pitch hasn't happened yet
        const pitch = pitchEvents[pitchNumInAB - 1];
        if (!pitch) return null;

        const callDesc = (pitch.details?.description || pitch.details?.call?.description || '').toLowerCase();

        // Map MLB API pitch descriptions to our outcome values
        const outcomeMap = {
          'strike/foul': ['called strike', 'strike looking', 'swinging strike', 'swinging strike (blocked)', 'missed bunt', 'foul', 'foul tip', 'foul bunt', 'foul pitchout'],
          'ball/hbp': ['ball', 'ball in dirt', 'intent ball', 'pitchout', 'automatic ball', 'hit by pitch'],
          'in play': ['in play, out(s)', 'in play, no out', 'in play, run(s)', 'hit into play'],
        };

        const expectedNorm = expectedOutcome.toLowerCase();
        const matches = outcomeMap[expectedNorm];
        if (matches) {
          return matches.some(m => callDesc.includes(m)) ? 'win' : 'loss';
        }
        // Fallback direct comparison
        return callDesc.includes(expectedNorm) ? 'win' : 'loss';
      }
      // Next pitch without AB/Pitch context — can't resolve
      if (pick.startsWith('Next Pitch:')) return null;

      // ── At Bat: Pitch Count O/U ──
      // Pick format: "Player 1st AB — Pitch Count Over 4.5" or "AB #3 Pitch Count Over 4.5 (Player)"
      const abPitchMatch = pick.match(/(?:(\d+)(?:st|nd|rd|th) AB|AB #(\d+)).*Pitch Count (Over|Under) ([\d.]+)/i);
      if (abPitchMatch) {
        const abNum = parseInt(abPitchMatch[1] || abPitchMatch[2]);
        const dir = abPitchMatch[3].toLowerCase();
        const line = parseFloat(abPitchMatch[4]);
        const pbp = summary?._mlbPlayByPlay;
        if (!pbp) return null;

        // Extract player name from pick
        const nameMatch = pick.match(/^(.+?)\s+\d+(?:st|nd|rd|th)\s+AB/i) || pick.match(/\(([^)]+)\)\s*$/);
        const playerName = nameMatch ? nameMatch[1].trim() : null;
        if (!playerName) return null;

        const atBat = findPlayerAtBat(pbp, playerName, abNum);
        if (!atBat) return null; // AB hasn't happened yet or player not found

        // Count pitches in this at-bat
        const pitchCount = (atBat.playEvents || []).filter(e => e.isPitch).length;
        if (dir === 'over') {
          if (pitchCount > line) return 'win';
          if (pitchCount < line) return 'loss';
          return 'push';
        } else {
          if (pitchCount < line) return 'win';
          if (pitchCount > line) return 'loss';
          return 'push';
        }
      }

      // ── At Bat: Pitch Count Exact ──
      // Pick format: "AB #3 Pitch Count Exact: 4 (Player)" or "Player 1st AB — Pitch Count Exact: 7+"
      const abPitchExactMatch = pick.match(/(?:(\d+)(?:st|nd|rd|th) AB|AB #(\d+)).*Pitch Count Exact:\s*(\d+\+?)/i);
      if (abPitchExactMatch) {
        const abNum = parseInt(abPitchExactMatch[1] || abPitchExactMatch[2]);
        const expectedCount = abPitchExactMatch[3]; // e.g. "4" or "7+"
        const pbp = summary?._mlbPlayByPlay;
        if (!pbp) return null;

        const nameMatch = pick.match(/^(.+?)\s+\d+(?:st|nd|rd|th)\s+AB/i) || pick.match(/\(([^)]+)\)\s*$/);
        const playerName = nameMatch ? nameMatch[1].trim() : null;
        if (!playerName) return null;

        const atBat = findPlayerAtBat(pbp, playerName, abNum);
        if (!atBat) return null;

        const pitchCount = (atBat.playEvents || []).filter(e => e.isPitch).length;
        if (expectedCount === '7+') {
          return pitchCount >= 7 ? 'win' : 'loss';
        } else {
          return pitchCount === parseInt(expectedCount) ? 'win' : 'loss';
        }
      }

      // ── At Bat: Exact Outcome ──
      // Pick format: "Player 1st AB — Single" or "AB #3 Exact Outcome: Strikeout (Player)"
      const abOutcomeMatch = pick.match(/(?:(\d+)(?:st|nd|rd|th) AB|AB #(\d+)).*(?:—\s*(.+?)(?:\s*\|)|Exact Outcome:\s*(.+?)(?:\s*\(|\s*\|))/i);
      if (abOutcomeMatch) {
        const abNum = parseInt(abOutcomeMatch[1] || abOutcomeMatch[2]);
        const expectedOutcome = (abOutcomeMatch[3] || abOutcomeMatch[4] || '').trim().toLowerCase();
        if (!expectedOutcome) return null;
        const pbp = summary?._mlbPlayByPlay;
        if (!pbp) return null;

        const nameMatch = pick.match(/^(.+?)\s+\d+(?:st|nd|rd|th)\s+AB/i) || pick.match(/\(([^)]+)\)\s*$/);
        const playerName = nameMatch ? nameMatch[1].trim() : null;
        if (!playerName) return null;

        const atBat = findPlayerAtBat(pbp, playerName, abNum);
        if (!atBat) return null;

        const actualEvent = (atBat.result?.event || '').toLowerCase();
        const actualType = (atBat.result?.eventType || '').toLowerCase();

        // Normalize outcome comparisons
        const outcomeMap = {
          'in play out': ['groundout', 'grounded_into_double_play', 'ground_out', 'force_out', 'flyout', 'fly_out', 'field_out', 'lineout', 'line_out', 'pop_out', 'pop out', 'line out', 'foul_out', 'sac_fly', 'sac_bunt', 'sacrifice_fly', 'sacrifice_bunt', 'fielders_choice', 'fielders_choice_out', 'double_play'],
          'strikeout': ['strikeout', 'strikeout_looking', 'strikeout_swinging', 'called_strikeout'],
          'single': ['single'],
          'walk/hbp': ['walk', 'hit_by_pitch'],
          'double': ['double'],
          'home run': ['home_run', 'home run'],
          'reach on error': ['error', 'field_error'],
          'triple': ['triple'],
        };

        const matches = outcomeMap[expectedOutcome];
        if (matches) {
          return (matches.includes(actualType) || matches.includes(actualEvent)) ? 'win' : 'loss';
        }
        // Fallback: direct comparison
        return (actualEvent === expectedOutcome || actualType === expectedOutcome) ? 'win' : 'loss';
      }

      // ── At Bat: On Base ──
      // Pick format: "Player 1st AB — On Base: Yes" or "AB #3 On Base: Yes (Player)"
      const abOnBaseMatch = pick.match(/(?:(\d+)(?:st|nd|rd|th) AB|AB #(\d+)).*On Base:\s*(Yes|No)/i);
      if (abOnBaseMatch) {
        const abNum = parseInt(abOnBaseMatch[1] || abOnBaseMatch[2]);
        const expectedOnBase = abOnBaseMatch[3].toLowerCase() === 'yes';
        const pbp = summary?._mlbPlayByPlay;
        if (!pbp) return null;

        const nameMatch = pick.match(/^(.+?)\s+\d+(?:st|nd|rd|th)\s+AB/i) || pick.match(/\(([^)]+)\)\s*$/);
        const playerName = nameMatch ? nameMatch[1].trim() : null;
        if (!playerName) return null;

        const atBat = findPlayerAtBat(pbp, playerName, abNum);
        if (!atBat) return null;

        // Check if batter reached base — check runners for end base, or result.event type
        const reachedBase = (atBat.runners || []).some(r => {
          const batter = r.details?.runner?.fullName || '';
          const nameNorm = playerName.toLowerCase().replace(/[^a-z ]/g, '').trim();
          const runnerNorm = batter.toLowerCase().replace(/[^a-z ]/g, '').trim();
          if (runnerNorm !== nameNorm && !runnerNorm.includes(nameNorm) && !nameNorm.includes(runnerNorm)) return false;
          // Runner reached a base (not out)
          return r.movement?.end && !r.movement?.isOut;
        });

        if (expectedOnBase && reachedBase) return 'win';
        if (expectedOnBase && !reachedBase) return 'loss';
        if (!expectedOnBase && !reachedBase) return 'win';
        return 'loss';
      }

      // ── Pitch by Pitch: MPH ──
      // Pick format: "Pitcher — Pitch #42 Faster than 96 MPH" or "Pitcher Pitch #42 Faster 96 MPH"
      const pitchMatch = pick.match(/^(.+?)(?:\s*—\s*|\s+)Pitch #(\d+)\s+(Faster|Slower)(?:\s+than)?\s+([\d.]+)\s*MPH/i);
      if (pitchMatch) {
        const pitcherName = pitchMatch[1].trim();
        const pitchNum = parseInt(pitchMatch[2]);
        const dir = pitchMatch[3].toLowerCase();
        const mphLine = parseFloat(pitchMatch[4]);
        const pbp = summary?._mlbPlayByPlay;
        if (!pbp) return null;

        const pitch = findPitcherPitch(pbp, pitcherName, pitchNum);
        if (!pitch) return null; // pitch hasn't been thrown yet

        const speed = pitch.pitchData?.startSpeed;
        if (speed == null) return null;

        if (dir === 'faster') {
          if (speed > mphLine) return 'win';
          if (speed < mphLine) return 'loss';
          return 'push';
        } else {
          if (speed < mphLine) return 'win';
          if (speed > mphLine) return 'loss';
          return 'push';
        }
      }

      // ── Inning Runs O/U (existing linescore-based logic) ──
      const inningRunsMatch = pick.match(/Inning (\d+) Runs (Over|Under) ([\d.]+)/i);
      if (inningRunsMatch) {
        const innNum = parseInt(inningRunsMatch[1]);
        const dir = inningRunsMatch[2].toLowerCase();
        const line = parseFloat(inningRunsMatch[3]);
        const linescores = getLinescores(game);
        if (!linescores) return null;
        // Inning index is 0-based
        const homeInn = linescores.home?.[innNum - 1];
        const awayInn = linescores.away?.[innNum - 1];
        if (!homeInn && !awayInn) return null; // inning hasn't happened yet
        const homeR = parseFloat(homeInn?.displayValue || homeInn?.value || '0');
        const awayR = parseFloat(awayInn?.displayValue || awayInn?.value || '0');
        // Wait for full inning to complete
        if (game.state === 'in') {
          const currentInning = game._raw?.competitions?.[0]?.status?.period || 0;
          if (currentInning <= innNum) return null;
        }
        const totalRuns = homeR + awayR;
        if (dir === 'over') {
          if (totalRuns > line) return 'win';
          if (game.state !== 'post' && game._raw?.competitions?.[0]?.status?.period <= innNum) return null;
          if (totalRuns < line) return 'loss';
          return 'push';
        } else {
          if (totalRuns > line) return 'loss';
          if (game.state !== 'post' && game._raw?.competitions?.[0]?.status?.period <= innNum) return null;
          if (totalRuns < line) return 'win';
          return 'push';
        }
      }

      // ── Hits or a home run in an inning, from MLB's play-by-play ──
      const inningHits = pick.match(/^Inning (\d+) Hits (Over|Under) ([\d.]+)/i);
      const inningHR = pick.match(/^Inning (\d+) HR: (Yes|No)/i);
      if (inningHits || inningHR) {
        const inning = parseInt((inningHits || inningHR)[1]);
        const plays = summary?._mlbPlayByPlay?.allPlays || (Array.isArray(summary?._mlbPlayByPlay) ? summary._mlbPlayByPlay : []);
        const inIt = plays.filter(p => p.about?.inning === inning);
        if (!inIt.length) return null;
        const over = game.state === 'post' || plays.some(p => p.about?.inning > inning);
        const count = (re) => inIt.filter(p => re.test(p.result?.eventType || '')).length;
        if (inningHR) return gradeLine({ direction: /yes/i.test(inningHR[2]) ? 'over' : 'under', line: 0.5 }, count(/^home_run$/), over);
        return gradeLine({ direction: inningHits[2].toLowerCase(), line: parseFloat(inningHits[3]) }, count(/^(single|double|triple|home_run)$/), over);
      }

      // AB-level and pitch-level bets can't be resolved from ESPN
      return null;
    }

    case 'futures':
      return null; // Cannot auto-resolve futures

    default:
      return null;
  }
}

/**
 * Identify which side (home/away) the user's pick is on
 */
/** Which side of the game a team name means, when only one side fits it. "St." is State; "LA Dodgers" goes by the nickname. */
function sideOf(name, game) {
  const clean = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').trim().replace(/(\S)\s+st\b/g, '$1 state').replace(/\s+/g, ' ');
  const mine = clean(name);
  if (!mine) return null;
  const only = (test) => { const s = ['home', 'away'].filter(x => test(game[x] || {})); return s.length === 1 ? s[0] : null; };
  const place = (t, n) => clean(t.name).split(' ').slice(0, -n).join(' '); // the name without its nickname
  return only(t => [t.name, t.location, t.shortName, t.abbreviation].map(clean).includes(mine))
    || only(t => place(t, 1) === mine) || only(t => place(t, 2) === mine)
    || only(t => mine.includes(' ') && clean(t.name).split(' ').pop() === mine.split(' ').pop());
}

function identifyPickSide(pick, teamA, teamB, game) {
  if (!pick || !game) return null;

  // Whole names first, so "South Dakota" can't be taken for South Dakota State on the other side
  const a = sideOf(teamA, game), b = sideOf(teamB, game), other = { home: 'away', away: 'home' };
  if ((a || b) && a !== b) {
    const said = [[teamA, a || other[b]], [teamB, b || other[a]]].filter(([n]) => n && pick.toLowerCase().includes(n.toLowerCase())).sort((x, y) => y[0].length - x[0].length)[0];
    if (said) return said[1];
  }

  const pickLower = pick.toLowerCase();
  const homeNames = [
    game.home.name?.toLowerCase(),
    game.home.abbreviation?.toLowerCase(),
    game.home.shortName?.toLowerCase(),
  ].filter(Boolean);
  const awayNames = [
    game.away.name?.toLowerCase(),
    game.away.abbreviation?.toLowerCase(),
    game.away.shortName?.toLowerCase(),
  ].filter(Boolean);

  // Also check teamA/teamB against game sides
  if (teamA) {
    const tA = teamA.toLowerCase();
    if (homeNames.some(n => n.includes(tA) || tA.includes(n))) {
      // teamA is home — check if pick mentions teamA
      if (pickLower.includes(tA) || homeNames.some(n => pickLower.includes(n))) return 'home';
    }
    if (awayNames.some(n => n.includes(tA) || tA.includes(n))) {
      if (pickLower.includes(tA) || awayNames.some(n => pickLower.includes(n))) return 'away';
    }
  }
  if (teamB) {
    const tB = teamB.toLowerCase();
    if (homeNames.some(n => n.includes(tB) || tB.includes(n))) {
      if (pickLower.includes(tB) || homeNames.some(n => pickLower.includes(n))) return 'home';
    }
    if (awayNames.some(n => n.includes(tB) || tB.includes(n))) {
      if (pickLower.includes(tB) || awayNames.some(n => pickLower.includes(n))) return 'away';
    }
  }

  // Direct pick text match
  if (homeNames.some(n => pickLower.includes(n))) return 'home';
  if (awayNames.some(n => pickLower.includes(n))) return 'away';

  return null;
}

/**
 * Extract linescore data from a game object
 */
function getLinescores(game) {
  // Direct linescores from our parsed object
  if (game.linescores && (game.linescores.home?.length || game.linescores.away?.length)) {
    return game.linescores;
  }
  // Fallback to raw event
  if (!game._raw) return null;
  const comp = game._raw?.competitions?.[0];
  if (!comp) return null;
  const home = comp.competitors?.find(c => c.homeAway === 'home');
  const away = comp.competitors?.find(c => c.homeAway === 'away');
  return {
    home: home?.linescores || [],
    away: away?.linescores || [],
  };
}

/**
 * Count total home runs in a game from ESPN box score summary
 */
function countGameHomers(summary) {
  if (!summary?.players) return null;
  // Each player is listed twice (by id and by name), and a pitcher's line also counts the home runs he gave up
  const batters = [...new Set(Object.values(summary.players))].filter(p => p?.stats?.batting_hr !== undefined);
  return batters.length ? batters.reduce((t, p) => t + (parseInt(p.stats.batting_hr) || 0), 0) : null;
}

/**
 * Find player in game summary players object (fuzzy)
 */
function findPlayer(players, playerName) {
  if (!players || !playerName) return null;
  const norm = playerName.toLowerCase().replace(/[^a-z ]/g, '').trim();
  if (players[norm]) return players[norm];
  const matches = new Set(Object.entries(players).filter(([key, p]) => playerNameMatches(playerName, p?.name || key)).map(([, p]) => p));
  if (matches.size === 1) return [...matches][0];
  if (matches.size > 1 || isShortName(playerName)) return null; // two possible players, or none: don't guess
  for (const key of Object.keys(players)) {
    if (typeof key === 'string' && key.includes(norm)) return players[key];
    if (typeof key === 'string' && norm.includes(key)) return players[key];
  }
  return null;
}

/**
 * Get a golf player's round data from the ESPN scoreboard.
 * @param {string} playerName - Player display name (e.g. "Si Woo Kim")
 * @param {number} roundNum - Round number (1-4)
 * @param {string} [gameId] - ESPN event ID to target the correct tournament when multiple events exist
 * @returns {Object|null} { playerName, overallScore, roundNum, roundScore, roundDisplay, holesCompleted, totalHoles, holeScores, tournamentName, roundStatus }
 */
async function getGolfPlayerRound(playerName, roundNum, gameId) {
  if (!playerName) return null;
  const espnPath = ESPN_PATHS.golf_pga;
  if (!espnPath) return null;

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${today}`;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    // Prefer the event matching the known game ID; fall back to first event
    const event = (gameId ? json.events?.find(e => e.id === gameId) : null) || json.events?.[0];
    if (!event) return null;

    const competitors = event.competitions?.[0]?.competitors || [];
    const comp = findGolfer(competitors, playerName);
    if (!comp) return null;

    const rounds = comp.linescores || [];
    const rIdx = (roundNum || rounds.length) - 1;
    const round = rounds[rIdx];

    // Competition status shows current round info
    const compStatus = event.competitions?.[0]?.status;
    const competitionState = compStatus?.type?.state || 'pre'; // 'pre', 'in', 'post'
    const currentRound = compStatus?.period || rounds.length;

    let holesCompleted = 0;
    let runningScore = 0;
    const holeScores = [];

    if (round?.linescores?.length) {
      holesCompleted = round.linescores.length;
      for (const hole of round.linescores) {
        runningScore += hole.value || 0;
        holeScores.push({
          hole: hole.period,
          strokes: hole.value,
          toPar: hole.scoreType?.displayValue || '',
        });
      }
    }

    // Determine round status — only use period inference if competition is actually underway
    let roundStatus = 'pre'; // not started
    if (round?.linescores?.length === 18) roundStatus = 'post'; // complete (hole data present)
    else if (round?.linescores?.length > 0) roundStatus = 'in'; // in progress (hole data present)
    else if (competitionState !== 'pre' && roundNum < currentRound) roundStatus = 'post'; // past round, competition live/done

    return {
      playerName: comp.athlete?.displayName || playerName,
      overallScore: comp.score || 'E',
      roundNum: rIdx + 1,
      roundScore: round?.value || (roundStatus === 'in' ? runningScore : null),
      roundDisplay: round?.displayValue || null,
      holesCompleted,
      totalHoles: 18,
      holeScores,
      tournamentName: event.name || 'Tournament',
      roundStatus,
      position: comp.order || null,
    };
  } catch (err) {
    console.error('[ESPN] Golf player round error:', err.message);
    return null;
  }
}

// ── MLB Stats API (free, no auth) ──────────────────────────
// Used for stats ESPN doesn't provide: totalBases, stolenBases, doubles, triples
const MLB_API_TTL = 25_000;

/**
 * Find the MLB Stats API gamePk for a game using ESPN game ID or team names.
 * @param {string} espnGameId - ESPN event ID
 * @param {string} dateStr - YYYYMMDD date
 * @param {string} [teamA] - Team name for matching
 * @param {string} [teamB] - Team name for matching
 * @returns {number|null} MLB gamePk
 */
async function findMlbGamePk(espnGameId, dateStr, teamA, teamB) {
  const ds = dateStr || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const cacheKey = `mlb-schedule:${ds}`;
  let games;
  const cached = getCached(cacheKey, MLB_API_TTL);
  if (cached) {
    games = cached;
  } else {
    try {
      const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${ds}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const json = await res.json();
      games = json.dates?.[0]?.games || [];
      setCache(cacheKey, games);
    } catch { return null; }
  }
  if (!games.length) return null;

  // Match by team name
  const needle = (teamA || '').toLowerCase();
  const needle2 = (teamB || '').toLowerCase();
  for (const g of games) {
    const home = (g.teams?.home?.team?.name || '').toLowerCase();
    const away = (g.teams?.away?.team?.name || '').toLowerCase();
    if (needle && (home.includes(needle) || away.includes(needle) || needle.includes(home.split(' ').pop()) || needle.includes(away.split(' ').pop()))) return g.gamePk;
    if (needle2 && (home.includes(needle2) || away.includes(needle2) || needle2.includes(home.split(' ').pop()) || needle2.includes(away.split(' ').pop()))) return g.gamePk;
  }
  return games.length === 1 ? games[0].gamePk : null;
}

/**
 * Get player batting stats from MLB Stats API live feed.
 * Returns stats object with totalBases, stolenBases, etc.
 * @param {number} gamePk - MLB game primary key
 * @param {string} playerName - Player name for fuzzy match
 * @returns {Object|null} batting stats object
 */
async function getMlbPlayerStats(gamePk, playerName) {
  if (!gamePk || !playerName) return null;
  const cacheKey = `mlb-live:${gamePk}`;
  let liveData;
  const cached = getCached(cacheKey, MLB_API_TTL);
  if (cached) {
    liveData = cached;
  } else {
    try {
      const url = `https://statsapi.mlb.com/api/v1.1/game/${gamePk}/feed/live`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const json = await res.json();
      liveData = json.liveData;
      setCache(cacheKey, liveData);
    } catch { return null; }
  }

  const boxscore = liveData?.boxscore;
  if (!boxscore) return null;

  const norm = playerName.toLowerCase().replace(/[^a-z ]/g, '').trim();

  // Search both teams
  for (const side of ['home', 'away']) {
    const players = boxscore.teams?.[side]?.players || {};
    for (const p of Object.values(players)) {
      const pName = (p.person?.fullName || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
      if (pName === norm || pName.includes(norm) || norm.includes(pName)) {
        // Return batting stats with pitching fallback if no batting
        return p.stats?.batting || p.stats?.pitching || null;
      }
    }
  }
  return null;
}

/**
 * Get MLB play-by-play data for AB-level and pitch-level resolution.
 * @param {number} gamePk - MLB game primary key
 * @returns {Object|null} { allPlays, currentPlay, playsByInning }
 */
async function getMlbPlayByPlay(gamePk) {
  if (!gamePk) return null;
  const cacheKey = `mlb-pbp:${gamePk}`;
  const cached = getCached(cacheKey, 25_000); // live at-bat tracking
  if (cached) return cached;

  try {
    const url = `https://statsapi.mlb.com/api/v1/game/${encodeURIComponent(gamePk)}/playByPlay`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const pbp = {
      allPlays: json.allPlays || [],
      currentPlay: json.currentPlay || null,
      playsByInning: json.playsByInning || [],
    };
    setCache(cacheKey, pbp);
    return pbp;
  } catch { return null; }
}

/**
 * Find a specific at-bat in play-by-play data.
 * Matches by batter name + sequential AB number for that batter.
 * @param {Object} pbp - Play-by-play data from getMlbPlayByPlay
 * @param {string} playerName - Batter name
 * @param {number} abNumber - Which AB for this player (1st, 2nd, 3rd, etc.)
 * @returns {Object|null} The matching play object, or null
 */
/**
 * Find a player's Nth plate appearance, including in-progress ABs.
 * Unlike findPlayerAtBat which only counts completed ABs, this counts
 * all plate appearances so we can resolve pitch-level bets during an AB.
 */
function findPlayerAtBatIncludeActive(pbp, playerName, abNumber) {
  if (!pbp?.allPlays || !playerName || !abNumber) return null;
  const norm = playerName.toLowerCase().replace(/[^a-z ]/g, '').trim();
  let count = 0;
  for (const play of pbp.allPlays) {
    const batter = (play.matchup?.batter?.fullName || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
    if (!batter) continue;
    if (batter === norm || batter.includes(norm) || norm.includes(batter)) {
      count++;
      if (count === abNumber) return play;
    }
  }
  return null;
}

function findPlayerAtBat(pbp, playerName, abNumber) {
  if (!pbp?.allPlays || !playerName || !abNumber) return null;
  const norm = playerName.toLowerCase().replace(/[^a-z ]/g, '').trim();
  let count = 0;
  for (const play of pbp.allPlays) {
    const batter = (play.matchup?.batter?.fullName || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
    if (!batter) continue;
    if (batter === norm || batter.includes(norm) || norm.includes(batter)) {
      // Only count completed at-bats (result.type === 'atBat')
      if (play.result?.type === 'atBat' || play.about?.isComplete) {
        count++;
        if (count === abNumber) return play;
      }
    }
  }
  return null;
}

/**
 * Find a specific pitch in play-by-play data.
 * @param {Object} pbp - Play-by-play data from getMlbPlayByPlay
 * @param {string} pitcherName - Pitcher name
 * @param {number} pitchNumber - Pitch # overall for this pitcher in the game
 * @returns {Object|null} The matching pitch event, or null
 */
function findPitcherPitch(pbp, pitcherName, pitchNumber) {
  if (!pbp?.allPlays || !pitcherName || !pitchNumber) return null;
  const norm = pitcherName.toLowerCase().replace(/[^a-z ]/g, '').trim();
  let count = 0;
  for (const play of pbp.allPlays) {
    const pitcher = (play.matchup?.pitcher?.fullName || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
    if (!pitcher) continue;
    if (pitcher === norm || pitcher.includes(norm) || norm.includes(pitcher)) {
      // Count pitches from this pitcher's at-bats
      for (const evt of (play.playEvents || [])) {
        if (evt.isPitch) {
          count++;
          if (count === pitchNumber) return evt;
        }
      }
    }
  }
  return null;
}

/**
 * Find a specific game by ESPN game ID, trying multiple dates to handle:
 *  - Late-night games that cross midnight ET
 *  - event_start_time entered incorrectly / off by a day
 *  - UTC vs ET date mismatch in ESPN's API
 *
 * Tries: preferredDateStr → today (ET) → yesterday (ET) → tomorrow (ET)
 *
 * @param {string} sport - Internal sport key
 * @param {string} gameId - ESPN game/event ID
 * @param {string} [preferredDateStr] - YYYYMMDD date to try first
 * @returns {Object|null} Game object or null if not found
 */
async function findGameById(sport, gameId, preferredDateStr) {
  if (!sport || !gameId) return null;
  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const shift = (base, days) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + days); return d; };
  const now = new Date();
  // The event's own date and its neighbours, then today and yesterday: a game that runs past
  // midnight stays listed under the day it started.
  const dates = [preferredDateStr, ymd(now), ymd(shift(now, -1)), ymd(shift(now, 1))];
  if (/^\d{8}$/.test(preferredDateStr || '')) {
    const base = new Date(`${preferredDateStr.slice(0, 4)}-${preferredDateStr.slice(4, 6)}-${preferredDateStr.slice(6)}T17:00:00Z`);
    dates.push(ymd(shift(base, -1)), ymd(shift(base, 1)));
  }

  for (const ds of [...new Set(dates.filter(Boolean))]) {
    try {
      if (sport.startsWith('golf')) {
        const golf = await getGolfEventStatus(gameId, ds);
        if (golf) return golf;
        continue;
      }
      const games = (sport === 'ufc' || sport === 'mma') ? await getUFCFights(ds) : await getTodaysGames(sport, ds);
      const game = games.find(g => g.id === gameId);
      if (game) return game;
    } catch {}
  }
  return null;
}

const ROSTER_TTL = 6 * 60 * 60_000;
/**
 * A team's current roster, as player names. NFL, NHL and MLB group players by unit; NBA is one list.
 * @returns {Promise<string[]|null>} null when ESPN didn't answer, so nothing is linked on a guess
 */
async function getTeamRoster(sport, teamId) {
  const espnPath = ESPN_PATHS[sport];
  if (!espnPath || !teamId) return null;
  const key = `roster:${sport}:${teamId}`;
  const hit = getCached(key, ROSTER_TTL);
  if (hit) return hit;
  try {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${espnPath}/teams/${teamId}/roster`);
    if (!res.ok) return null;
    const list = (await res.json()).athletes || [];
    const names = list.flatMap(a => (Array.isArray(a.items) ? a.items : [a])).map(a => a.fullName || a.displayName).filter(Boolean);
    if (!names.length) return null;
    setCache(key, names);
    return names;
  } catch { return null; }
}

/**
 * The teams of every player in this sport's league whose name matches. Two players can share a name
 * (the NFL has two Josh Allens), so all of them come back and the caller decides.
 * @returns {Promise<{id: string, name: string}[]|null>} null when ESPN didn't answer
 */
async function searchPlayerTeams(sport, playerName) {
  const league = (ESPN_PATHS[sport] || '').split('/')[1];
  if (!league || !playerName) return null;
  const key = `psearch:${sport}:${playerKey(playerName)}`;
  const hit = getCached(key, ROSTER_TTL);
  if (hit) return hit;
  try {
    const res = await fetch(`https://site.web.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(playerName)}&type=player&limit=25`);
    if (!res.ok) return null;
    const items = (await res.json()).items || [];
    const teams = items.filter(i => i.league === league && playerNameMatches(playerName, i.displayName))
      .flatMap(i => (i.teamRelationships || []).filter(t => t.type === 'team' && t.core?.id).map(t => ({ id: String(t.core.id), name: t.core.displayName || t.displayName })));
    const unique = [...new Map(teams.map(t => [t.id, t])).values()];
    setCache(key, unique);
    return unique;
  } catch { return null; }
}

/**
 * Get all individual fights from the UFC card on a given date.
 * Returns each fight as a game-like object where score is 1 for the winner and 0 for the loser,
 * so the standard moneyline resolveResult() logic works without modification.
 * @param {string} [dateStr] - YYYYMMDD
 * @returns {Array} Fight objects shaped like team game objects
 */
async function getUFCFights(dateStr) {
  const today = dateStr || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const cacheKey = `ufc-fights:${today}`;
  const cached = getCached(cacheKey, SCOREBOARD_TTL);
  if (cached) return cached;

  const url = `https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=${today}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = await res.json();

    const fights = [];
    for (const event of (json.events || [])) {
      for (const comp of (event.competitions || [])) {
        const f1 = comp.competitors?.find(c => c.order === 1) || comp.competitors?.[0];
        const f2 = comp.competitors?.find(c => c.order === 2) || comp.competitors?.[1];
        if (!f1 || !f2) continue;

        const statusType = comp.status?.type || {};
        const state = statusType.state || 'pre';
        const round = comp.status?.period || 0;

        // Map winner to score=1, loser to score=0 so standard moneyline resolution works
        const f1Name = f1.athlete?.displayName || f1.athlete?.fullName || '';
        const f2Name = f2.athlete?.displayName || f2.athlete?.fullName || '';

        fights.push({
          id: comp.id,
          sport: 'ufc',
          eventId: event.id,
          name: `${f1Name} vs ${f2Name}`,
          shortName: `${f1.athlete?.shortName || f1Name} vs ${f2.athlete?.shortName || f2Name}`,
          startTime: event.date,
          state,
          completed: statusType.completed || false,
          status: statusType.name || '',
          detail: statusType.shortDetail || '',
          // Map fighter 1 (order=1) as "home", fighter 2 (order=2) as "away"
          // Score is 1 for winner, 0 for loser — makes moneyline resolution work
          home: {
            id: f1.id,
            name: f1Name,
            abbreviation: f1.athlete?.shortName || f1Name,
            shortName: f1.athlete?.shortName || f1Name,
            score: f1.winner ? 1 : 0,
            record: f1.records?.[0]?.summary || '',
          },
          away: {
            id: f2.id,
            name: f2Name,
            abbreviation: f2.athlete?.shortName || f2Name,
            shortName: f2.athlete?.shortName || f2Name,
            score: f2.winner ? 1 : 0,
            record: f2.records?.[0]?.summary || '',
          },
          // Fight-specific fields for round-bet resolution
          fightRound: round,
          fightClock: comp.status?.displayClock || '',
          linescores: { home: [], away: [] },
          _raw: { competitions: [comp] },
        });
      }
    }

    setCache(cacheKey, fights);
    return fights;
  } catch (err) {
    console.error('[ESPN] UFC fights fetch error:', err.message);
    return [];
  }
}

/**
 * Get live 2-ball or 3-ball golf match-play data.
 *
 * Fetches round scores for all players and calculates match-play
 * status (X Up / All Square / X Dn) relative to Group A.
 *
 * For team format (Zurich Classic): pass two players per side; their
 * round scores are combined (summed stroke total for the day).
 *
 * @param {Object} params
 * @param {string}  params.playerA  - Group A player 1 name
 * @param {string}  [params.playerA2] - Group A player 2 (team format)
 * @param {string}  params.playerB  - Group B / opponent player 1
 * @param {string}  [params.playerB2] - Group B player 2 (team format)
 * @param {string}  [params.playerC]  - 3rd player (3-ball only)
 * @param {number}  [params.roundNum] - Tournament round (1-4)
 * @returns {Object|null} match-play data structure
 */
async function getGolf2BallLive({ playerA, playerA2, playerB, playerB2, playerC, roundNum, holeNum } = {}) {
  if (!playerA || !playerB) return null;

  const espnPath = ESPN_PATHS.golf_pga;
  if (!espnPath) return null;

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const url = `https://site.api.espn.com/apis/site/v2/sports/${espnPath}/scoreboard?dates=${today}`;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const event = json.events?.[0];
    if (!event) return null;

    const competitors = event.competitions?.[0]?.competitors || [];
    const tournamentName = event.name || 'Tournament';
    const competitionState = event.competitions?.[0]?.status?.type?.state || 'pre';

    // Fuzzy player finder
    function normName(s) {
      // NFD decomposition converts diacritics to base+combining (Å → A + ̊), then strip combining marks
      // so "Åberg" and "Aberg" both normalize to "aberg"
      return (s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z ]/g, '')
        .trim();
    }

    function nameMatches(entryName, searchName) {
      if (!entryName || !searchName) return false;
      const dn = normName(entryName);
      const norm = normName(searchName);
      if (!dn || !norm) return false;
      if (dn === norm) return true;
      if (norm.includes(' ')) {
        // Multi-word search (full name): substring match only — no last-name fallback.
        // "Si Woo Kim" must NOT match "Tom Kim" by shared last name.
        return dn.includes(norm) || norm.includes(dn);
      }
      // Single word (last name or abbreviated): whole-word match only.
      // "Im" must NOT match "Kim" as a substring.
      return dn.split(' ').includes(norm);
    }

    function getCompName(c) {
      return c.athlete?.displayName || c.team?.displayName || c.team?.name || c.athlete?.fullName || '';
    }

    // For TEAM format (playerA2 specified), try to find a single ESPN entry containing BOTH names.
    // This handles Zurich Classic where pairs are stored as "LastA/LastB" team entries.
    function findTeamComp(nameA, nameB) {
      if (!nameA || !nameB) return null;
      return competitors.find(c => {
        const dn = normName(getCompName(c));
        return nameMatches(dn, nameA) && nameMatches(dn, nameB);
      });
    }

    function findComp(name) {
      if (!name) return null;
      return competitors.find(c => nameMatches(getCompName(c), name));
    }

    // Extract per-player round info
    function extractPlayer(comp, rNum) {
      if (!comp) return { name: null, found: false, roundScore: null, holesCompleted: 0, roundStatus: 'pre', overallScore: 'E', holeStrokes: null, holeCompleted: false };

      const rounds = comp.linescores || [];
      const currentRound = event.competitions?.[0]?.status?.period || rounds.length || 1;
      const rIdx = rNum ? rNum - 1 : currentRound - 1;
      const round = rounds[rIdx];

      let holesCompleted = 0;
      let toParScore = 0;
      let hasToParData = false;
      let strokeCount = 0;
      let holeStrokes = null;   // strokes on the specific holeNum (null = not yet played)
      let holeCompleted = false;

      if (round?.linescores?.length) {
        holesCompleted = round.linescores.length;
        for (const hole of round.linescores) {
          // hole.value = raw stroke count; scoreType.displayValue = to-par
          strokeCount += hole.value || 0;
          const tpStr = hole.scoreType?.displayValue ?? hole.t?.displayValue;
          if (tpStr !== undefined && tpStr !== null) {
            hasToParData = true;
            toParScore += tpStr === 'E' ? 0 : (parseInt(tpStr) || 0);
          }
          // Hole-specific: hole.period is the hole number (1-18)
          if (holeNum && hole.period === holeNum) {
            holeStrokes = hole.value || 0;
            holeCompleted = true;
          }
        }
      }

      let roundStatus = 'pre';
      if (holesCompleted === 18) roundStatus = 'post';
      else if (holesCompleted > 0) roundStatus = 'in';
      else if (competitionState !== 'pre' && rIdx < currentRound - 1) roundStatus = 'post';

      // Round score: use per-hole to-par sum (most reliable), or round.value only if it looks like to-par (small integer)
      let roundScore = null;
      if (holesCompleted > 0 && hasToParData) {
        roundScore = toParScore;
      } else if (holesCompleted > 0 && round?.value != null && Math.abs(round.value) <= 30) {
        // round.value is to-par only if small; large values (e.g. 47) are raw stroke counts
        roundScore = round.value;
      }

      // Name: athlete for individual events, team for team events (e.g. Zurich Classic)
      const name = comp.athlete?.displayName || comp.team?.displayName || comp.team?.name || null;

      return {
        name,
        found: true,
        roundScore,
        strokeCount: holesCompleted > 0 ? strokeCount : null,
        holesCompleted,
        roundStatus,
        overallScore: comp.score || 'E',
        position: comp.order || null,
        holeStrokes,
        holeCompleted,
      };
    }

    // For team format, try to find a SINGLE team entry containing BOTH players first;
    // fall back to individual lookups if not found.
    const compA  = (playerA2 ? findTeamComp(playerA, playerA2) : null) || findComp(playerA);
    const compA2 = playerA2 ? ((compA && nameMatches(getCompName(compA), playerA2)) ? compA : findComp(playerA2)) : null;
    const compB  = (playerB2 ? findTeamComp(playerB, playerB2) : null) || findComp(playerB);
    const compB2 = playerB2 ? ((compB && nameMatches(getCompName(compB), playerB2)) ? compB : findComp(playerB2)) : null;
    const compC  = playerC  ? findComp(playerC)  : null;

    const pA  = extractPlayer(compA,  roundNum);
    const pA2 = extractPlayer(compA2, roundNum);
    const pB  = extractPlayer(compB,  roundNum);
    const pB2 = extractPlayer(compB2, roundNum);
    const pC  = extractPlayer(compC,  roundNum);

    // Determine max holes completed across all players for context
    const allPlayers = [pA, pA2, pB, pB2, pC].filter(p => p.found);
    const maxHoles = Math.max(0, ...allPlayers.map(p => p.holesCompleted));
    const isTeamFormat = !!(playerA2 || playerB2);
    const is3Ball = !!playerC;

    // For team-format events (e.g. Zurich Classic), ESPN stores each PAIR as a single competitor.
    // If playerA and playerA2 both match the same competitor, don't double-count the score.
    const teamAisSingleEntry = isTeamFormat && compA != null && compA === compA2;
    const teamBisSingleEntry = isTeamFormat && compB != null && compB === compB2;

    const groupAScore = pA.roundScore != null
      ? pA.roundScore + (!teamAisSingleEntry && isTeamFormat && pA2.roundScore != null ? pA2.roundScore : 0)
      : null;
    const groupBScore = pB.roundScore != null
      ? pB.roundScore + (!teamBisSingleEntry && isTeamFormat && pB2.roundScore != null ? pB2.roundScore : 0)
      : null;
    const groupCScore = is3Ball ? pC.roundScore : null;

    // Display names: for team entries, use the ESPN team name directly; otherwise build from individual names
    const groupADisplayName = isTeamFormat
      ? (teamAisSingleEntry && pA.name ? pA.name : `${pA.name || playerA} / ${pA2.name || playerA2}`)
      : (pA.name || playerA);
    const groupBDisplayName = isTeamFormat
      ? (teamBisSingleEntry && pB.name ? pB.name : `${pB.name || playerB} / ${pB2.name || playerB2}`)
      : (pB.name || playerB);

    // Match play status relative to group A (lower score = better in golf)
    function matchStatus(scoreA, scoreB) {
      if (scoreA == null || scoreB == null) return null;
      const diff = scoreB - scoreA; // positive = A is winning
      if (diff > 0) return { up: diff, label: `${diff} Up`, ahead: true };
      if (diff < 0) return { down: Math.abs(diff), label: `${Math.abs(diff)} Dn`, ahead: false };
      return { label: 'AS', ahead: null }; // All Square
    }

    const statusVsB = matchStatus(groupAScore, groupBScore);
    const statusVsC = is3Ball ? matchStatus(groupAScore, groupCScore) : null;

    // Determine overall round status
    const statuses = allPlayers.map(p => p.roundStatus);
    let overallStatus = 'pre';
    if (statuses.every(s => s === 'post')) overallStatus = 'post';
    else if (statuses.some(s => s === 'in' || s === 'post')) overallStatus = 'in';

    // ── Hole-specific mode ──
    // When holeNum is set, compute per-group hole strokes and a hole winner.
    // For team format (A2/B2), lowest single-player stroke count on the hole wins (best-ball/alt-shot TBD).
    let holeMode = false;
    let holeData = null;
    if (holeNum) {
      holeMode = true;
      // Find holes completed for the target hole from each primary player
      const holeA = pA.holeCompleted ? pA.holeStrokes : (isTeamFormat && pA2.holeCompleted ? pA2.holeStrokes : null);
      const holeB = pB.holeCompleted ? pB.holeStrokes : (isTeamFormat && pB2.holeCompleted ? pB2.holeStrokes : null);
      const holeC = is3Ball && pC.holeCompleted ? pC.holeStrokes : null;

      // A hole is completed for a group once we have their strokes for it
      const holeADone = holeA != null;
      const holeBDone = holeB != null;
      const holeCDone = !is3Ball || holeC != null;
      const holeCompleted = holeADone && holeBDone && holeCDone;

      // Hole winner (lower strokes wins; tie = all square)
      let holeWinner = null; // 'A', 'B', 'C', or 'tie'
      if (holeCompleted) {
        const scores = [
          { group: 'A', strokes: holeA },
          { group: 'B', strokes: holeB },
          ...(is3Ball ? [{ group: 'C', strokes: holeC }] : []),
        ];
        const minStrokes = Math.min(...scores.map(s => s.strokes));
        const winners = scores.filter(s => s.strokes === minStrokes);
        holeWinner = winners.length === 1 ? winners[0].group : 'tie';
      }

      // Hole status: 'pre' if nobody on the hole yet, 'in' if some are done, 'post' if all done
      const anyStarted = holeADone || holeBDone || (is3Ball && holeC != null);
      const holeStatus = holeCompleted ? 'post' : (anyStarted ? 'in' : 'pre');
      // Also treat as post if everyone has passed the hole already (holesCompleted >= holeNum)
      const allPastHole = allPlayers.every(p => p.holesCompleted >= holeNum);
      const holeOverallStatus = (holeCompleted || allPastHole) ? 'post' : holeStatus;

      holeData = {
        holeNum,
        holeA, holeB, holeC,
        holeCompleted: holeCompleted || allPastHole,
        holeWinner,       // 'A', 'B', 'C', 'tie', or null
        overallStatus: holeOverallStatus,
      };

      // When in hole mode, overallStatus tracks the hole completion status
      if (holeOverallStatus === 'post') overallStatus = 'post';
      else if (holeOverallStatus === 'in' || holeOverallStatus === 'pre') {
        overallStatus = anyStarted ? 'in' : 'pre';
      }
    }

    return {
      tournamentName,
      roundNum: roundNum || (event.competitions?.[0]?.status?.period || 1),
      overallStatus,
      isTeamFormat,
      is3Ball,
      holeMode,
      holeData,
      maxHoles,
      groupA: {
        displayName: groupADisplayName,
        player1: pA,
        player2: isTeamFormat && !teamAisSingleEntry ? pA2 : null,
        roundScore: groupAScore,
        strokeCount: pA.strokeCount != null
          ? pA.strokeCount + (!teamAisSingleEntry && isTeamFormat && pA2.strokeCount != null ? pA2.strokeCount : 0)
          : null,
        holesCompleted: Math.max(pA.holesCompleted, isTeamFormat && !teamAisSingleEntry ? (pA2.holesCompleted || 0) : 0),
        holeStrokes: holeMode ? (holeData?.holeA ?? null) : null,
      },
      groupB: {
        displayName: groupBDisplayName,
        player1: pB,
        player2: isTeamFormat && !teamBisSingleEntry ? pB2 : null,
        roundScore: groupBScore,
        strokeCount: pB.strokeCount != null
          ? pB.strokeCount + (!teamBisSingleEntry && isTeamFormat && pB2.strokeCount != null ? pB2.strokeCount : 0)
          : null,
        holesCompleted: Math.max(pB.holesCompleted, isTeamFormat && !teamBisSingleEntry ? (pB2.holesCompleted || 0) : 0),
        holeStrokes: holeMode ? (holeData?.holeB ?? null) : null,
      },
      groupC: is3Ball ? {
        displayName: pC.name || playerC,
        player1: pC,
        player2: null,
        roundScore: groupCScore,
        holesCompleted: pC.holesCompleted,
        holeStrokes: holeMode ? (holeData?.holeC ?? null) : null,
      } : null,
      matchStatus: statusVsB,
      matchStatusVsC: statusVsC,
    };
  } catch (err) {
    console.error('[ESPN] Golf 2-ball live error:', err.message);
    return null;
  }
}

module.exports = {
  ESPN_PATHS,
  getTeamRoster,
  searchPlayerTeams,
  ESPN_SUPPORTED,
  needsManualGrade,
  readSpecialProp,
  isTeamDefense,
  combinedPlayers,
  isCalledOff,
  boxScoreHasStat,
  playerNameMatches,
  getTodaysGames,
  getUFCFights,
  findGameById,
  getGameSummary,
  extractScoring,
  resolveFirstScorer,
  resolveTeamRace,
  getAllTodaysGames,
  matchTeamToGame,
  parseStart,
  parsePropDescription,
  resolveGameId,
  resolveResult,
  identifyPickSide,
  findPlayer,
  getGolfEventStatus,
  getPeriodScores,
  getGolfPlayerRound,
  getGolf2BallLive,
  findMlbGamePk,
  getMlbPlayerStats,
  getMlbPlayByPlay,
  findPlayerAtBat,
  findPitcherPitch,
  inferSportFromTeams,
  MLB_API_STATS,
  GOLF_STATS,
  STAT_MAP,
  SPORT_STAT_OVERRIDES,
  COMPUTED_STATS,
};
