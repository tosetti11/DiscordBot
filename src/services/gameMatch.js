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

const clean = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().replace(/ st$/, ' state');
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
 * @returns {Promise<{gameId, game, fix: {sport?, team_b?}, note: string|null}|null>}
 *   fix holds the columns to correct on the bet; note says so in plain words.
 */
async function matchBet(sport, teamA, teamB, eventStartTime, deps = espn) {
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

module.exports = { matchBet };
