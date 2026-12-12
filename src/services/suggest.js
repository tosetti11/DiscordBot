// Autofill for the bet slip: upcoming games, team / player / fighter suggestions.
// Sources: ESPN team lists, ESPN scoreboard, ESPN search, and names already used in this server.
const espn = require('./espn');
const manualEvents = require('./manualEvents');
const { supabase } = require('../config/supabase');

const WINDOW_DAYS = 4;          // today plus the next three days
const GAMES_TTL = 60_000;       // schedules move: keep them fresh
const TEAMS_TTL = 24 * 60 * 60_000;
const SEARCH_TTL = 10 * 60_000;

// Sports whose "team" boxes hold fighters / individual athletes instead of teams
const FIGHTER_SPORTS = new Set(['ufc', 'mma']);
const ATHLETE_SPORTS = new Set(['tennis_atp', 'tennis_wta', 'tennis_gs', 'golf_pga', 'golf_liv', 'golf_dp', 'golf_lpga', 'golf_champions', 'nascar', 'f1']);
// ESPN search labels each athlete with a league slug
const SEARCH_LEAGUES = {
  ufc: ['mma'], mma: ['mma'],
  tennis_atp: ['atp'], tennis_wta: ['wta'], tennis_gs: ['atp', 'wta'],
  golf_pga: ['pga'], golf_liv: ['liv'], golf_dp: ['eur'], golf_lpga: ['lpga'], golf_champions: ['champions-tour'],
  nascar: ['nascar-premier', 'nascar-secondary', 'nascar-truck'], f1: ['f1'],
};

const SPORT_RE = /^[a-z0-9_]{2,24}$/;
const validSport = (sport) => SPORT_RE.test(sport || '');

function kindOf(sport) {
  if (FIGHTER_SPORTS.has(sport)) return 'fighter';
  if (ATHLETE_SPORTS.has(sport)) return 'athlete';
  if (espn.ESPN_PATHS[sport]) return 'team';
  return 'none'; // boxing, darts, esports, other: only names from past bets
}

const leagueSlugs = (sport) => SEARCH_LEAGUES[sport] || (espn.ESPN_PATHS[sport] ? [espn.ESPN_PATHS[sport].split('/').pop()] : []);

// ── tiny cache ──
const cache = new Map();
async function cached(key, ttl, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = load().then(value => { cache.set(key, { at: Date.now(), value }); return value; })
    .catch(err => { cache.delete(key); throw err; });
  cache.set(key, { ...(hit || {}), pending });
  return pending;
}

const etDate = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
};

// ── upcoming games ──
const slimSide = (s) => ({ name: s.name, short: s.shortName || s.name, abbr: s.abbreviation || '', logo: s.logo || null, record: s.record || null });

function slimGame(g, dateEt) {
  let spread = null;
  const m = g.odds?.spread && String(g.odds.spread).match(/^(.+?)\s+([+-]?\d+(?:\.\d+)?)$/);
  if (m) spread = { team: m[1], line: Number(m[2]) };
  return {
    id: g.id, sport: g.sport, away: slimSide(g.away), home: slimSide(g.home),
    start: g.startTime, state: g.state, detail: g.detail || '', dateEt,
    spread, total: g.odds?.overUnder ?? null,
  };
}

/** ESPN games plus any added by hand, soonest first. */
async function upcomingGames(sport, days = WINDOW_DAYS, userId = null) {
  if (!validSport(sport)) return [];
  const feed = await espnGames(sport, days);
  const manual = manualEvents.listFor(sport).map(e => manualEvents.asGame(e, userId));
  return [...feed, ...manual].sort((a, b) => new Date(a.start) - new Date(b.start));
}

/** Games that haven't finished, over the next few days, soonest first. */
async function espnGames(sport, days = WINDOW_DAYS) {
  if (kindOf(sport) === 'none' || kindOf(sport) === 'athlete') return [];
  return cached(`games:${sport}:${etDate(0)}`, GAMES_TTL, async () => {
    const dates = Array.from({ length: days }, (_, i) => etDate(i));
    const perDay = await Promise.all(dates.map(async d => {
      try {
        const games = FIGHTER_SPORTS.has(sport) ? await espn.getUFCFights(d) : await espn.getTodaysGames(sport, d);
        return games.map(g => slimGame(g, d));
      } catch { return []; }
    }));
    const seen = new Set();
    return perDay.flat()
      .filter(g => g.state !== 'post' && !seen.has(g.id) && seen.add(g.id))
      .sort((a, b) => new Date(a.start) - new Date(b.start));
  });
}

// ── team list (cached a day) ──
async function teamList(sport) {
  const path = espn.ESPN_PATHS[sport];
  if (!path) return [];
  return cached(`teams:${sport}`, TEAMS_TTL, async () => {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/teams?limit=500`);
    if (!res.ok) return [];
    const json = await res.json();
    const raw = json.sports?.[0]?.leagues?.[0]?.teams || [];
    return raw.map(({ team }) => ({
      name: team.displayName, short: team.shortDisplayName || team.displayName, abbr: team.abbreviation || '',
      location: team.location || '', nickname: team.name || '', logo: team.logos?.[0]?.href || null,
    }));
  });
}

// ── matching ──
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

/** 0 = no match. Higher is better. Every typed word must match the start of a word in the name. */
function scoreName(query, names) {
  const q = norm(query);
  if (!q) return 0;
  const tokens = q.split(' ');
  let best = 0;
  for (const name of names.map(norm).filter(Boolean)) {
    const words = name.split(' ');
    let total = 0;
    for (const t of tokens) {
      let s = 0;
      for (const w of words) {
        if (w === t) s = Math.max(s, 10);
        else if (w.startsWith(t)) s = Math.max(s, 8);
        else if (t.length >= 4) {
          // typo tolerance: compare against the same-length start of the word
          const allowed = t.length >= 7 ? 2 : 1;
          const slice = w.slice(0, t.length);
          if (Math.abs(w.length - t.length) <= 3 && editDistance(t, slice) <= allowed) s = Math.max(s, 5);
        }
      }
      if (!s) { total = 0; break; }
      total += s;
    }
    if (name === q) total += 20;
    else if (name.startsWith(q)) total += 6;
    // On a tie the shorter name is the main school or club ("Tennessee Volunteers", not "Tennessee State Tigers")
    if (total) best = Math.max(best, total - words.length * 0.4);
  }
  return best;
}

const nextGameFor = (games, team) => {
  const g = games.find(x => [x.home, x.away].some(s => s.name === team.name || (s.abbr && s.abbr === team.abbr && s.short === team.short)));
  if (!g) return null;
  const home = g.home.name === team.name || (g.home.abbr === team.abbr && g.home.short === team.short);
  const opp = home ? g.away : g.home;
  return { gameId: g.id, opponent: opp.short, opponentName: opp.name, home, start: g.start, state: g.state, dateEt: g.dateEt };
};

async function searchAthletes(sport, q) {
  const leagues = new Set(leagueSlugs(sport));
  if (!leagues.size) return [];
  const rows = await cached(`search:${q.toLowerCase()}`, SEARCH_TTL, async () => {
    const res = await fetch(`https://site.web.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(q)}&limit=30&type=player`);
    if (!res.ok) return [];
    return (await res.json()).items || [];
  });
  return rows.filter(r => leagues.has(r.league || r.defaultLeagueSlug) && r.isActive !== false)
    .map(r => ({ name: r.displayName, detail: r.label || '', headshot: r.headshot?.href || null }));
}

// ── names already used in this server ──
async function history(guildId, sport, q) {
  if (!guildId || !/^\d{5,25}$/.test(guildId)) return [];
  const term = q.replace(/[%_,()*\\"']/g, ' ').trim();
  if (term.length < 2) return [];
  const { data } = await supabase.from('bets')
    .select('team_a, team_b, player_name, match_player_a, match_player_b')
    .eq('guild_id', guildId).eq('sport', sport)
    .or(['team_a', 'team_b', 'player_name', 'match_player_a', 'match_player_b'].map(c => `${c}.ilike.%${term}%`).join(','))
    .order('created_at', { ascending: false }).limit(200);
  const counts = new Map();
  for (const row of data || []) {
    for (const v of Object.values(row)) {
      if (v && norm(v).includes(norm(term))) counts.set(v.trim(), (counts.get(v.trim()) || 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name]) => ({ name, detail: 'Used here before' }));
}

/**
 * @param {{sport:string, q:string, role:'team'|'player', guildId?:string}} p
 * @returns {Promise<Array<{value:string,label:string,detail:string,logo?:string,tag?:string,next?:object}>>}
 */
async function suggest({ sport, q, role = 'team', guildId }) {
  if (!validSport(sport)) return [];
  q = String(q || '').slice(0, 60).trim();
  if (q.length < 2) return [];
  const kind = kindOf(sport);
  const out = [];

  if (kind === 'team' && role === 'team') {
    const [teams, games] = await Promise.all([teamList(sport), upcomingGames(sport)]);
    const scored = teams
      .map(t => ({ t, s: scoreName(q, [t.name, t.short, t.abbr, t.location, `${t.location} ${t.nickname}`]) }))
      .filter(x => x.s > 0)
      .map(x => ({ ...x, next: nextGameFor(games, x.t) }))
      // best text match first, then whoever plays soonest
      .sort((a, b) => b.s - a.s || (a.next ? new Date(a.next.start) : Infinity) - (b.next ? new Date(b.next.start) : Infinity) || a.t.name.localeCompare(b.t.name))
      .slice(0, 8);
    for (const { t, next } of scored) {
      out.push({ value: t.short, label: t.name, detail: next ? `${next.home ? 'vs' : 'at'} ${next.opponent}` : t.abbr, logo: t.logo, next: next || undefined, tag: next?.dateEt === etDate(0) ? 'TODAY' : undefined });
    }
  } else if (kind === 'fighter' || kind === 'athlete' || role === 'player') {
    const rows = [];
    if (kind === 'fighter') {
      // fighters on the upcoming card come first
      for (const g of await upcomingGames(sport)) {
        for (const side of [g.away, g.home]) {
          if (scoreName(q, [side.name]) > 0) rows.push({ name: side.name, detail: `Fights ${side === g.away ? g.home.name : g.away.name}`, tag: 'UPCOMING' });
        }
      }
    }
    rows.push(...await searchAthletes(sport, q).catch(() => []));
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.name)) continue;
      seen.add(r.name);
      out.push({ value: r.name, label: r.name, detail: r.detail, logo: r.headshot, tag: r.tag });
      if (out.length >= 8) break;
    }
  }

  // Names people here have used before (the only source for boxing, darts, esports, etc.)
  try {
    const seen = new Set(out.map(o => norm(o.value)));
    for (const h of await history(guildId, sport, q)) {
      if (!seen.has(norm(h.name)) && out.length < 8) out.push({ value: h.name, label: h.name, detail: h.detail, tag: 'RECENT' });
    }
  } catch { /* history is a bonus */ }
  return out;
}

module.exports = { suggest, upcomingGames, kindOf, validSport, scoreName };
