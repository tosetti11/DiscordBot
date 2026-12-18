// The one place a player prop's live number is worked out. The Discord card, the app's live
// tracker and the card refresh poller all use it, so they can't disagree.
// Rule: once a game has started, a player prop always gets an answer (a number or a reason),
// never a silent fall back to the game score.
const espn = require('./espn');

const STAT_SHORT_LABELS = {
  '3pt': '3P FG',
  'pts': 'PTS',
  'reb': 'REB',
  'ast': 'AST',
  'stl': 'STL',
  'blk': 'BLK',
  'to': 'TO',
  'g': 'Goals',
  'sv': 'Saves',
  's': 'Shots',
  'k': 'K',
  'h': 'Hits',
  'hr': 'HR',
  'rbi': 'RBI',
};

const ROSTER_TTL = 60 * 60_000;
const rosterCache = new Map();

/** "SF 49ers D/ST" and the like are a team unit, not a player in the box score */
const isTeamUnit = (name) => /\b(d\s*\/\s*st|dst|defense|special teams)\b/i.test(String(name || ''));

const isPlayerProp = (item) => !!item?.player_name
  && (item.wager_type === 'prop' || item.bet_category === 'player_prop')
  && !!(item.prop_description || item.wager_type === 'homerun')
  && !String(item.sport || '').startsWith('golf'); // golf is scored from the leaderboard

const normName = (n) => String(n || '').toLowerCase().normalize('NFD')
  .replace(/[^a-z ]/g, '').replace(/\s+(jr|sr|ii|iii|iv)$/, '').replace(/\s+/g, ' ').trim();

async function fetchRoster(sport, teamId) {
  const key = `${sport}:${teamId}`;
  const hit = rosterCache.get(key);
  if (hit && Date.now() - hit.at < ROSTER_TTL) return hit.names;
  try {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${espn.ESPN_PATHS[sport]}/teams/${teamId}/roster`);
    if (!res.ok) return null;
    const json = await res.json();
    const names = (json.athletes || []).flatMap(a => a.items || [a]).map(a => normName(a.displayName || a.fullName)).filter(Boolean);
    if (!names.length) return null;
    rosterCache.set(key, { names, at: Date.now() });
    return names;
  } catch { return null; }
}

/** False only when both rosters loaded and neither has the name (most likely a typo on the slip) */
async function onEitherRoster(sport, summary, playerName, getRoster) {
  const ids = [summary.home?.id, summary.away?.id].filter(Boolean);
  if (ids.length < 2) return true;
  const rosters = await Promise.all(ids.map(id => getRoster(sport, id)));
  if (rosters.some(r => !r)) return true;
  const name = normName(playerName);
  return rosters.flat().some(n => n === name || n.includes(name) || name.includes(n));
}

function statValue(stats, key) {
  const raw = stats[key];
  if (typeof raw === 'string' && /^\d+-\d+$/.test(raw)) return { value: parseFloat(raw) || 0, display: raw };
  let value = parseFloat(raw) || 0;
  if (!value && espn.COMPUTED_STATS[key]) value = espn.COMPUTED_STATS[key](stats) ?? 0;
  return { value, display: null };
}

async function mlbValue({ summary, key, playerName, espnGameId, eventStartTime }) {
  try {
    const when = new Date(eventStartTime);
    const date = (Number.isNaN(when.getTime()) || when.getFullYear() < 2020 ? new Date() : when)
      .toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const gamePk = await espn.findMlbGamePk(espnGameId, date, summary.home?.name, summary.away?.name);
    const stats = gamePk ? await espn.getMlbPlayerStats(gamePk, playerName) : null;
    return stats ? parseFloat(stats[key]) || 0 : null;
  } catch { return null; }
}

/**
 * @param {Object} item - A single bet or a parlay leg
 * @param {Object} [opts]
 * @param {Object} [opts.summary] - espn.getGameSummary result, if the caller already has it
 * @param {string} [opts.state] - Game state the caller knows, used when the summary won't load
 * @param {string} [opts.eventStartTime] - For parlay legs without their own start time
 * @returns {Object|null} null when not a player prop or the game hasn't started
 */
async function getLivePropStat(item, opts = {}, deps = {}) {
  if (!isPlayerProp(item) || !item.espn_game_id) return null;
  const summary = opts.summary || await (deps.getSummary || espn.getGameSummary)(item.sport, item.espn_game_id);
  const state = summary?.state || opts.state;
  if (!state || state === 'pre') return null;

  const parsed = espn.parsePropDescription(item.prop_description || 'Anytime Home Run', item.sport, item.player_name);
  const base = {
    playerName: item.player_name,
    stat: parsed?.stat || item.prop_description,
    label: parsed ? (STAT_SHORT_LABELS[parsed.espnKey] || parsed.stat.replace(/\b\w/g, c => c.toUpperCase())) : item.prop_description,
    line: parsed?.line ?? null,
    direction: parsed?.direction || 'over',
    current: 0,
    rawDisplay: null,
    note: null,
  };
  const noted = (note) => ({ ...base, rawDisplay: note, note });

  if (isTeamUnit(item.player_name)) return noted('GRADED BY HAND');
  if (!parsed || parsed.first || parsed.teamRace) return noted(parsed?.first ? 'GRADES ON THE FIRST SCORE' : 'NOT AUTO-TRACKED');
  if (!summary) return noted('STATS UNAVAILABLE');
  if (espn.ESPN_PATHS[item.sport]?.startsWith('soccer/')) return noted('NO LIVE STATS FOR SOCCER');

  const player = espn.findPlayer(summary.players, item.player_name);
  if (!player) {
    if (!await onEitherRoster(item.sport, summary, item.player_name, deps.getRoster || fetchRoster)) return noted('PLAYER NAME NOT FOUND');
    // ESPN only lists a player once they have a stat
    return { ...base, rawDisplay: state === 'post' ? '0 (NO STATS)' : '0 (NO STATS YET)' };
  }

  const stats = player.stats || {};
  if (!Object.keys(stats).length) return { ...base, rawDisplay: state === 'post' ? '— DID NOT PLAY' : '0 (NOT IN YET)' };

  let current, rawDisplay = null;
  if (parsed.espnKey.startsWith('sum:')) {
    current = parsed.espnKey.slice(4).split('+').reduce((total, key) => total + statValue(stats, key).value, 0);
  } else {
    ({ value: current, display: rawDisplay } = statValue(stats, parsed.espnKey));
  }
  if (!current && espn.MLB_API_STATS.has(parsed.espnKey) && ['mlb', 'kbo', 'npb'].includes(item.sport)) {
    current = await mlbValue({
      summary, key: parsed.espnKey, playerName: item.player_name,
      espnGameId: item.espn_game_id, eventStartTime: item.event_start_time || opts.eventStartTime,
    }) ?? 0;
  }
  return { ...base, current, rawDisplay };
}

module.exports = { getLivePropStat, isPlayerProp, isTeamUnit };
