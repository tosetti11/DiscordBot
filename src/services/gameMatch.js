/**
 * Links a bet to its real game, and corrects a slip that was read wrong.
 * Slip photos often don't say which college sport a game is, or shorten the opponent ("OSU"), so the sport or
 * opponent can be saved wrong. The schedule settles it: same team, same start time.
 */
const espn = require('./espn');

const COLLEGE = ['ncaa_football', 'ncaa_mbb', 'ncaa_wbb'];
const PRO = ['nfl', 'nba', 'nhl', 'mlb', 'wnba'];
const ALIAS = { cfb: 'ncaa_football', cbb: 'ncaa_mbb' };
const LABEL = { ncaa_football: 'college football', ncaa_mbb: "men's college basketball", ncaa_wbb: "women's college basketball", nfl: 'NFL', nba: 'NBA', nhl: 'NHL', mlb: 'MLB', wnba: 'WNBA' };
const MIN = 60_000;

const SAME_SCHOOL = { 'miami ohio': 'miami oh', 'miami florida': 'miami', 'miami fl': 'miami', umkc: 'kansas city', 'nicholls state': 'nicholls', 'ole miss': 'mississippi', uconn: 'connecticut', pitt: 'pittsburgh', 'southern cal': 'usc', 'nc state': 'north carolina state', 'n carolina state': 'north carolina state', 'app state': 'appalachian state', vandy: 'vanderbilt', mizzou: 'missouri', valpo: 'valparaiso', upenn: 'pennsylvania', cal: 'california', 'mc neese': 'mcneese', 'texas am cc': 'texas amcorpus christi', 'uwgreen bay': 'green bay', 'se missouri state': 'southeast missouri state' };
const clean = (n) => {
  const t = String(n || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().replace(/ st$/, ' state').replace(/^saint /, 'st ');
  return SAME_SCHOOL[t] || t;
};
// Full-name match only, so "Kansas" is never Kansas State or Arkansas
// Slips also write a short code and the nickname: "KU Jayhawks", "TENN Volunteers", "Miami (FL) Hurricanes"
const isShortForm = (name, team) => {
  const place = clean(team.location), full = clean(team.name);
  const nick = place && full.startsWith(place + ' ') ? full.slice(place.length + 1) : '';
  const typed = clean(String(name || '').replace(/\([^)]*\)/g, ''));
  if (!nick || !typed.endsWith(' ' + nick)) return false;
  const code = typed.slice(0, -nick.length - 1);
  // The code is the team's own, or its letters appear in order in the place name
  return code === clean(team.abbreviation) || code === place
    || (code.length > 1 && code[0] === place[0] && new RegExp([...code.replace(/ /g, '')].join('.*')).test(place));
};
const isTeam = (name, team) => !!clean(name) && ([team.name, team.shortName, team.location, team.abbreviation].some(n => clean(n) === clean(name)) || isShortForm(name, team));
const sideOf = (name, game) => ['home', 'away'].find(s => isTeam(name, game[s])) || null;
const loosely = (name, game) => !!espn.matchTeamToGame(name, [game]);

/**
 * College: the same schools play football and basketball in the same week, and many share part of a name
 * (Alabama, South Alabama). So look in every college sport and only take a game where BOTH names match,
 * on opposite sides. One team is never enough. No match: the owner is told and it is tried again later.
 */
async function matchCollege(own, teamA, teamB, eventStartTime, deps) {
  if (!teamA) return null;
  const start = espn.parseStart(eventStartTime);
  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const DAY = 24 * 60 * MIN;
  const around = [-1, 0, 1, 2].map(n => ymd(new Date(Date.now() + n * DAY)));
  const days = start ? [ymd(start)] : around;
  const sports = teamB ? COLLEGE : [own]; // only one team on the slip: its own sport, and only if one game fits
  const load = async (ds) => {
    const lists = await Promise.all(sports.flatMap(s => ds.map(d => deps.getTodaysGames(s, d).then(gs => (gs.failed ? null : gs.map(g => ({ s, g })))))));
    return lists.includes(null) ? null : [...new Map(lists.flat().map(x => [`${x.s}:${x.g.id}`, x])).values()];
  };
  let all = await load(days);
  if (!all) return null; // a schedule didn't load, so don't guess
  const opposite = (test) => all.filter(({ g }) => ['home', 'away'].some(s => test(teamA, g[s]) && test(teamB, g[s === 'home' ? 'away' : 'home'])));
  const near = (name, team) => isTeam(name, team) || looseTeam(name, team);
  // Exact names, then shortened words ("Hou Christian"), then short codes ("TAMU"): always both teams, on opposite sides
  // A different sport than the slip says needs the start time to agree too, when the slip has one
  const off = ({ g }) => Math.abs(new Date(g.startTime).getTime() - start.getTime());
  const timed = !!start && /\d:\d\d|T\d\d/.test(eventStartTime);
  const find = () => {
    if (!teamB) return all.filter(({ g }) => sideOf(teamA, g));
    for (const test of [isTeam, near, (name, team) => near(name, team) || codeFor(name, team)]) { const f = opposite(test).filter(x => x.s === own || (timed ? off(x) <= 90 * MIN : x.s !== 'ncaa_wbb')); if (f.length) return f; }
    return [];
  };
  let fits = find();
  if (!fits.length && start && teamB) { // the date on a slip is often misread, so try the days around it and around today
    all = await load([...new Set([ymd(new Date(start.getTime() - DAY)), ymd(new Date(start.getTime() + DAY)), ...around])].filter(d => d !== days[0]));
    if (!all) return null;
    all = all.filter(({ g }) => g.state !== 'post');
    fits = find();
  }
  if (timed) fits = fits.length > 1 && fits.some(x => off(x) <= 90 * MIN) ? fits.filter(x => off(x) <= 90 * MIN) : fits;
  if (!start && fits.length > 1 && fits.some(({ g }) => g.state !== 'post')) fits = fits.filter(({ g }) => g.state !== 'post');
  if (fits.length > 1 && fits.filter(x => x.s === own).length === 1) fits = fits.filter(x => x.s === own);
  if (fits.length !== 1) return null;
  const [{ s, g }] = fits;
  return { gameId: g.id, game: g, fix: s !== own ? { sport: s } : {}, note: s !== own ? `Corrected ${teamA} from the schedule: the sport is ${LABEL[s]}, not ${LABEL[own]}. Check it against your slip.` : null };
}
/** A short code whose letters run in order through the school's name: TAMU, SACST, BSU, "PR VW" */
function codeFor(name, team) {
  const code = clean(name).replace(/ /g, ''), place = `${clean(team.location).replace(/ /g, '')}u`;
  return code.length >= 3 && code.length <= 6 && code.slice(0, 1) === place[0] && new RegExp([...code].join('.*')).test(place);
}
/** Each word may be shortened ("Hou Christian", "C Michigan"), but the whole place name has to be there */
function looseTeam(name, team) {
  const typed = clean(name).split(' '), full = clean(team.name).split(' ');
  return typed.length >= clean(team.location).split(' ').length && typed.every((w, i) => full[i]?.startsWith(w));
}

/**
 * @returns {Promise<{gameId, game, fix: {sport?, team_b?}, note: string|null}|null>}
 *   fix holds the columns to correct on the bet; note says so in plain words.
 */
async function matchBet(sport, teamA, teamB, eventStartTime, deps = espn) {
  return withKickoff(await findMatch(sport, teamA, teamB, eventStartTime, deps), sport, eventStartTime);
}

// "Wed Dec 23 9:00 PM ET", the same form the app saves
function etText(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).formatToParts(date).map(x => [x.type, x.value]));
  return `${p.weekday} ${p.month} ${p.day} ${p.hour}:${p.minute} ${p.dayPeriod} ET`;
}

/**
 * Once a bet is linked to an ESPN game, its card shows ESPN's start time rather than a time read off the slip
 * (a scanned slip can pick up the phone's clock: BNU-082). Golf is left alone, and so is ESPN's midnight
 * placeholder for a game whose time isn't set yet.
 */
function withKickoff(found, sport, eventStartTime) {
  const iso = found?.game?.startTime;
  if (!iso || String(sport || '').startsWith('golf')) return found;
  const start = new Date(iso);
  if (Number.isNaN(start.getTime())) return found;
  const text = etText(start);
  if (text.endsWith(' 12:00 AM ET')) return found;
  const had = espn.parseStart(eventStartTime);
  if (had && Math.abs(had.getTime() - start.getTime()) < 60_000) return found;
  return { ...found, fix: { ...(found.fix || {}), event_start_time: text } };
}

async function findMatch(sport, teamA, teamB, eventStartTime, deps) {
  if (COLLEGE.includes(ALIAS[sport] || sport)) return matchCollege(ALIAS[sport] || sport, teamA, teamB, eventStartTime, deps);
  const found = await deps.resolveGameId(sport, teamA, teamB, eventStartTime);
  const plain = found && { ...found, fix: {}, note: null };
  const own = ALIAS[sport] || sport;
  const family = [COLLEGE, PRO].find(f => f.includes(own));
  const start = espn.parseStart(eventStartTime);
  if (!family || !teamA || !teamB || !start) return plain;
  if (found && loosely(teamA, found.game) && loosely(teamB, found.game)) return plain;

  // Only one team matched, or nothing did: look at that day's games in the related sports too
  const off = (g) => Math.abs(new Date(g.startTime).getTime() - start.getTime());
  const day = start.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const lists = await Promise.all(family.map(s => deps.getTodaysGames(s, day).then(gs => (gs.failed ? null : gs.map(g => ({ s, g }))))));
  if (lists.includes(null)) return null; // a schedule didn't load, so don't guess; the retry tries again
  const all = lists.flat();
  const result = ({ s, g }, rename) => {
    const real = rename ? g[sideOf(teamA, g) === 'home' ? 'away' : 'home'].location || g[sideOf(teamA, g) === 'home' ? 'away' : 'home'].name : null;
    const fix = { ...(s !== own ? { sport: s } : {}), ...(real ? { team_b: real } : {}) };
    const changes = [fix.sport && `the sport is ${LABEL[s]}, not ${LABEL[own]}`, real && `the opponent is ${real}, not ${teamB}`].filter(Boolean);
    return { gameId: g.id, game: g, fix, note: changes.length ? `Corrected ${teamA} from the schedule: ${changes.join(' and ')}. Check it against your slip.` : null };
  };

  const both = all.filter(({ g }) => { const a = sideOf(teamA, g), b = sideOf(teamB, g); return a && b && a !== b && off(g) <= 90 * MIN; });
  if (both.length === 1) return result(both[0], false);
  if (both.length) return null;

  // Opponent doesn't match anything: trust it only if exactly one game has this team at this exact time.
  // Pro teams share city names across sports, so there it must also be the sport on the slip.
  const one = all.filter(({ s, g }) => sideOf(teamA, g) && off(g) <= 15 * MIN && (family === COLLEGE || s === own));
  if (one.length === 1) return result(one[0], true);

  // A one-team match hours away from the slip's time is a different game
  return plain && !one.length && off(found.game) <= 90 * MIN ? plain : null;
}

const NO_TEAMS = /^(golf|tennis)|^(ufc|mma)$/; // there the player is the side, so there's no team to look up
const HOUR = 60 * MIN;
const ymdET = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');

/**
 * A player leg saved without its game (the slip scan can miss the matchup line: THE-172's Blake Corum leg).
 * Two ways to find it, and only a sure one links:
 *  1. Another leg of the same parlay is linked to a game, and the player is on one of its two rosters.
 *  2. ESPN's player search gives his team, and that team has exactly one game on the bet's day.
 * Teams the slip did give must be in the game. Two possible games, or none: null, so the owner is told
 * and the 15-minute retry tries again.
 * @param {{sport, playerName, teamA?, teamB?, eventStartTime?, placedAt?, siblingGames?: {sport, gameId}[]}} leg
 * @returns {Promise<{gameId, game, fix: {team_a, team_b, event_start_time?}, note}|null>}
 */
async function matchPlayer(leg, deps = espn) {
  const own = ALIAS[leg.sport] || leg.sport;
  const name = String(leg.playerName || '').trim();
  if (!own || !name || NO_TEAMS.test(own)) return null;
  const given = [leg.teamA, leg.teamB].filter(t => clean(t));
  const start = espn.parseStart(leg.eventStartTime);
  const onRoster = async (team) => {
    const roster = await deps.getTeamRoster(own, team.id);
    return !!roster?.some(n => espn.playerNameMatches(name, n));
  };
  const linked = ({ g, side }, how) => {
    if (!given.every(t => loosely(t, g))) return null; // the slip named a team that isn't in this game
    const other = side === 'home' ? 'away' : 'home';
    return withKickoff({
      gameId: String(g.id), game: g,
      fix: given.length === 2 ? {} : { team_a: g[side].name, team_b: g[other].name }, // teams the slip gave are kept
      note: `Linked ${name} to ${g.away.name} at ${g.home.name}: ${how}. Check it against your slip.`,
    }, own, leg.eventStartTime);
  };

  // 1. The parlay's other legs
  const ids = [...new Set((leg.siblingGames || []).filter(s => s?.gameId && (ALIAS[s.sport] || s.sport) === own).map(s => String(s.gameId)))];
  const fromParlay = [];
  for (const id of ids) {
    const g = await deps.findGameById(own, id, start ? ymdET(start) : undefined);
    if (!g) continue;
    for (const side of ['home', 'away']) if (await onRoster(g[side])) fromParlay.push({ g, side });
  }
  if (fromParlay.length === 1) return linked(fromParlay[0], `he's on the ${fromParlay[0].g[fromParlay[0].side].name}, and another leg of this parlay is on that game`);
  if (fromParlay.length > 1) return null; // same name on both teams, or in two games: don't guess

  // 2. His team's game on the bet's day
  const teams = await deps.searchPlayerTeams(own, name);
  if (!teams?.length) return null;
  const placed = leg.placedAt ? new Date(leg.placedAt) : new Date();
  // No start time on the slip: any game from shortly before the bet was placed to a day and a half after it
  const from = start ? null : placed.getTime() - 5 * HOUR, to = start ? null : placed.getTime() + 36 * HOUR;
  const days = start ? [ymdET(start)] : [...new Set([from, placed.getTime(), placed.getTime() + 24 * HOUR, to].map(t => ymdET(new Date(t))))];
  const lists = await Promise.all(days.map(d => deps.getTodaysGames(own, d)));
  if (lists.some(l => !l || l.failed)) return null; // a schedule didn't load, so don't guess
  const games = [...new Map(lists.flat().map(g => [String(g.id), g])).values()]
    .filter(g => start || (new Date(g.startTime).getTime() >= from && new Date(g.startTime).getTime() <= to));
  const fits = teams.flatMap(t => games.flatMap(g => ['home', 'away'].filter(s => String(g[s]?.id) === String(t.id)).map(side => ({ g, side }))));
  if (fits.length !== 1) return null;
  if (!(await onRoster(fits[0].g[fits[0].side]))) return null;
  return linked(fits[0], `ESPN lists him on the ${fits[0].g[fits[0].side].name}, and that's their only game that day`);
}

module.exports = { matchBet, matchPlayer, withKickoff };
