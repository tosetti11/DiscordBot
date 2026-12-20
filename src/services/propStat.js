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
  'batting_h': 'Hits',
  'batting_hr': 'HR',
  'batting_rbi': 'RBI',
};

const ROSTER_TTL = 60 * 60_000;
const rosterCache = new Map();

/** "SF 49ers D/ST" and the like are a team unit, not a player in the box score */
const isTeamUnit = espn.isTeamDefense;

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

/** Before the game: 'ok', 'missing' (on neither roster) or 'two' (a short name that fits several players) */
async function checkPlayerName(item, summary, getRoster = fetchRoster) {
  const kind = String(espn.ESPN_PATHS[item.sport] || '').split('/')[0];
  const ids = [summary.home?.id, summary.away?.id].filter(Boolean);
  if (!['football', 'basketball', 'hockey', 'baseball'].includes(kind) || ids.length < 2) return 'ok';
  const rosters = await Promise.all(ids.map(id => getRoster(item.sport, id)));
  if (rosters.some(r => !r)) return 'ok';
  const name = normName(item.player_name), all = rosters.flat();
  if (all.includes(name)) return 'ok';
  const fits = all.filter(p => espn.playerNameMatches(item.player_name, p));
  if (fits.length) return fits.length > 1 ? 'two' : 'ok';
  return all.some(p => p.includes(name) || name.includes(p)) ? 'ok' : 'missing';
}

/** Two players in one prop: the grader needs both teams' rosters to tell "didn't play" from "not in this game" */
async function addTeamNames(item, summary, getRoster = fetchRoster) {
  if (!summary || summary.teamNames || !espn.combinedPlayers(item.player_name)) return summary;
  const ids = [summary.home?.id, summary.away?.id].filter(Boolean);
  const rosters = await Promise.all(ids.map(id => getRoster(item.sport, id)));
  if (rosters.length === 2 && rosters.every(Boolean)) summary.teamNames = rosters.flat();
  return summary;
}

/** False only when both rosters loaded and neither has the name (most likely a typo on the slip) */
async function onEitherRoster(sport, summary, playerName, getRoster) {
  const ids = [summary.home?.id, summary.away?.id].filter(Boolean);
  if (ids.length < 2) return true;
  const rosters = await Promise.all(ids.map(id => getRoster(sport, id)));
  if (rosters.some(r => !r)) return true;
  const name = normName(playerName);
  return rosters.flat().some(n => n === name || n.includes(name) || name.includes(n) || espn.playerNameMatches(playerName, n));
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

// ── The player's whole line, so a prop shows how he is playing, not just the one stat ──
const n = (stats, key) => parseFloat(stats[key]) || 0;
const has = (stats, ...keys) => keys.some(k => stats[k] !== undefined && stats[k] !== '');
const join = (parts) => parts.filter(Boolean).join(' · ');
const plural = (count, word) => `${count} ${word}`;

function footballLine(stats, parsed) {
  const key = parsed?.espnKey || '';
  const sections = {
    passing: has(stats, 'completions', 'pass_attempts') && join([
      `${stats.completions || 0}/${stats.pass_attempts || 0} PASS`, `${n(stats, 'passing_yds')} YDS`, plural(n(stats, 'passing_td'), 'TD'), n(stats, 'passing_int') ? plural(n(stats, 'passing_int'), 'INT') : '',
    ]),
    rushing: has(stats, 'rushing_car') && join([`${n(stats, 'rushing_car')} CAR`, `${n(stats, 'rushing_yds')} YDS`, plural(n(stats, 'rushing_td'), 'TD')]),
    receiving: has(stats, 'receiving_rec', 'receiving_tgts') && join([
      `${n(stats, 'receiving_rec')} REC`, `${n(stats, 'receiving_yds')} YDS`, plural(n(stats, 'receiving_td'), 'TD'), has(stats, 'receiving_tgts') ? `${n(stats, 'receiving_tgts')} TGT` : '',
    ]),
  };
  const first = /^(receiving|rec$|tgts)/.test(key) ? 'receiving' : /^(rushing|car$)/.test(key) ? 'rushing'
    : /^(passing|completions|pass_attempts|times_sacked)/.test(key) ? 'passing' : null;
  const order = [first, 'passing', 'rushing', 'receiving'].filter((k, i, a) => k && a.indexOf(k) === i);
  const parts = order.map(k => sections[k]).filter(Boolean);
  // Scores that aren't passing/rushing/receiving: returns, defense
  const other = Object.entries(stats).filter(([k, v]) => /_td$/.test(k) && !/^(passing|rushing|receiving)_td$/.test(k) && !/^defensive/.test(k)).reduce((t, [, v]) => t + (parseFloat(v) || 0), 0);
  const defensiveTd = n(stats, 'defensive_td');
  if (other + defensiveTd > 0) parts.push(`${other + defensiveTd} RET/DEF TD`);
  if (has(stats, 'fg_made') && n(stats, 'fg_attempted') + n(stats, 'xp_attempted') > 0) parts.push(`FG ${n(stats, 'fg_made')}/${n(stats, 'fg_attempted')} · XP ${n(stats, 'xp_made')}/${n(stats, 'xp_attempted')}`);
  return parts.join('   |   ') || null;
}

function basketballLine(stats) {
  if (!has(stats, 'pts', 'reb', 'ast')) return null;
  return join([
    has(stats, 'min') ? `${stats.min} MIN` : '', `${n(stats, 'pts')} PTS`, `${n(stats, 'reb')} REB`, `${n(stats, 'ast')} AST`,
    n(stats, 'stl') ? `${n(stats, 'stl')} STL` : '', n(stats, 'blk') ? `${n(stats, 'blk')} BLK` : '',
    has(stats, '3pt') ? `3PT ${stats['3pt']}` : '', has(stats, 'fg') ? `FG ${stats.fg}` : '',
  ]);
}

function hockeyLine(stats) {
  if (has(stats, 'sv', 'sa')) {
    return join([`${n(stats, 'sv')} SV`, `${n(stats, 'sa')} SA`, `${n(stats, 'ga')} GA`, has(stats, 'sv%') ? `${stats['sv%']} SV%` : '', has(stats, 'toi') ? `${stats.toi} TOI` : '']);
  }
  if (!has(stats, 'g', 'a')) return null;
  return join([
    `${n(stats, 'g')} G`, `${n(stats, 'a')} A`, `${n(stats, 'g') + n(stats, 'a')} PTS`, `${n(stats, 's')} SOG`,
    n(stats, 'ht') ? `${n(stats, 'ht')} HIT` : '', n(stats, 'bs') ? `${n(stats, 'bs')} BLK` : '', has(stats, 'toi') ? `${stats.toi} TOI` : '',
  ]);
}

function baseballLine(stats) {
  if (has(stats, 'pitching_ip')) {
    return join([`${stats.pitching_ip} IP`, `${n(stats, 'pitching_h')} H`, `${n(stats, 'pitching_er')} ER`, `${n(stats, 'pitching_k')} K`, `${n(stats, 'pitching_bb')} BB`, has(stats, 'pitching_pc') ? `${stats.pitching_pc} PC` : '']);
  }
  if (!has(stats, 'batting_ab', 'batting_h')) return null;
  return join([
    `${n(stats, 'batting_h')}-FOR-${n(stats, 'batting_ab')}`, n(stats, 'batting_r') ? `${n(stats, 'batting_r')} R` : '', n(stats, 'batting_hr') ? `${n(stats, 'batting_hr')} HR` : '',
    n(stats, 'batting_rbi') ? `${n(stats, 'batting_rbi')} RBI` : '', n(stats, 'batting_bb') ? `${n(stats, 'batting_bb')} BB` : '', n(stats, 'batting_k') ? `${n(stats, 'batting_k')} K` : '',
  ]);
}

/** One readable line of the player's stats in this game, or null when ESPN has nothing for this sport */
function formatStatLine(sport, stats, parsed) {
  const kind = String(espn.ESPN_PATHS[sport] || '').split('/')[0];
  try {
    if (kind === 'football') return footballLine(stats, parsed);
    if (kind === 'basketball') return basketballLine(stats);
    if (kind === 'hockey') return hockeyLine(stats);
    if (kind === 'baseball') return baseballLine(stats);
  } catch { /* a missing field shouldn't take the card down */ }
  return null;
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

  await addTeamNames(item, summary, deps.getRoster);
  const special = espn.readSpecialProp({ playerName: item.player_name, propDescription: item.prop_description, sport: item.sport, period: item.period, summary: summary || { state, players: {} } });
  if (special) {
    if (!special.parsed) return noted('GRADED BY HAND');
    const p = special.parsed;
    const shown = { ...base, stat: p.stat, label: STAT_SHORT_LABELS[p.espnKey] || p.stat.replace(/\b\w/g, c => c.toUpperCase()), line: p.line, direction: p.direction, statLine: special.statLine || null };
    if (special.outcome) return { ...shown, rawDisplay: special.outcome === 'void' ? 'VOID, ONE DID NOT PLAY' : '— DID NOT PLAY' };
    if (special.value == null) return { ...shown, rawDisplay: state === 'post' ? 'COULD NOT READ THE STAT' : 'WAITING ON STATS', note: state === 'post' ? 'COULD NOT READ THE STAT' : 'WAITING ON STATS' };
    return { ...shown, current: special.value };
  }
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

  // A finished box score that doesn't carry this stat at all must not read as 0
  if (state === 'post' && !espn.boxScoreHasStat(summary.players, parsed.espnKey)) {
    return { ...noted('STAT NOT IN THE BOX SCORE'), statLine: formatStatLine(item.sport, stats, parsed) };
  }

  let current, rawDisplay = null;
  if (parsed.espnKey === 'passing_long' && stats.passing_long === undefined && parseFloat(stats.completions) > 0) return { ...noted('COULD NOT READ THE STAT'), statLine: formatStatLine(item.sport, stats, parsed) };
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
  return { ...base, current, rawDisplay, statLine: formatStatLine(item.sport, stats, parsed) };
}

module.exports = { addTeamNames, checkPlayerName, formatStatLine, getLivePropStat, isPlayerProp, isTeamUnit };
