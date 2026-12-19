// Run: node --test test/
// Guards against bets saved with the wrong sport, opponent or game (ticket THE-165).
const test = require('node:test');
const assert = require('node:assert');
const { matchBet } = require('../src/services/gameMatch');
const { parseStart, matchTeamToGame } = require('../src/services/espn');

const team = (location, nick) => ({ location, name: `${location} ${nick}`, shortName: location, abbreviation: '' });
const noon = parseStart('Sat Dec 19 12:00 PM ET').getTime();
const game = (id, away, home, hours = 0) => ({ id, away, home, state: 'pre', startTime: new Date(noon + hours * 3600_000).toISOString() });
const SLATE = {
  ncaa_football: [
    game('fcs', team('South Dakota', 'Coyotes'), team('South Dakota State', 'Jackrabbits'), 4),
    game('bowl', team('Iowa', 'Hawkeyes'), team('Tennessee', 'Volunteers')),
  ],
  ncaa_mbb: [
    game('ku', team('Kansas', 'Jayhawks'), team('Ohio State', 'Buckeyes')),
    game('usd', team('Chicago State', 'Cougars'), team('South Dakota', 'Coyotes')),
    game('umd', team('South Carolina', 'Gamecocks'), team('Maryland', 'Terrapins'), 1),
  ],
  ncaa_wbb: [game('kstate', team('Iowa State', 'Cyclones'), team('Kansas State', 'Wildcats'))],
};
// Same one-team fallback the live lookup has
const deps = (slate = SLATE) => ({
  getTodaysGames: async (s) => { return slate[s] === 'down' ? Object.assign([], { failed: true }) : slate[s] || []; },
  resolveGameId: async (s, a, b) => { const gs = Array.isArray(slate[s]) ? slate[s] : []; const g = gs.find(x => matchTeamToGame(a, [x]) && matchTeamToGame(b, [x])) || matchTeamToGame(a, gs); return g ? { gameId: g.id, game: g } : null; },
});
const go = (a, b, time = '12:00 PM', sport = 'ncaa_football', slate) => matchBet(sport, a, b, `Sat Dec 19 ${time} ET`, deps(slate));

test('right sport and teams: nothing is changed', async () => {
  const r = await go('Tennessee Volunteers', 'Iowa');
  assert.deepEqual([r.gameId, r.fix, r.note], ['bowl', {}, null]);
});
test('wrong sport is corrected', async () => {
  const r = await go('Maryland', 'South Carolina', '1:00 PM');
  assert.deepEqual([r.gameId, r.fix], ['umd', { sport: 'ncaa_mbb' }]);
});
test('wrong sport and opponent are corrected by team and start time', async () => {
  const r = await go('Kansas', 'Oklahoma State');
  assert.deepEqual([r.gameId, r.fix], ['ku', { sport: 'ncaa_mbb', team_b: 'Ohio State' }]);
});
test('short codes with a nickname are recognized, whichever sport was read', async () => {
  const ku = await go('KAN Jayhawks', 'OSU');
  assert.deepEqual([ku.gameId, ku.fix.sport], ['ku', 'ncaa_mbb']);
  const tn = await go('TENN Volunteers', 'IOWA', '12:00 PM', 'ncaa_mbb');
  assert.deepEqual([tn.gameId, tn.fix], ['bowl', { sport: 'ncaa_football' }]);
  assert.equal(await go('BAY Jayhawks', 'OSU'), null);
});
test('a game hours from the slip time is not used', async () => {
  const r = await go('South Dakota Coyotes', 'Charleston Southern');
  assert.deepEqual([r.gameId, r.fix.team_b], ['usd', 'Chicago State']);
  assert.equal(await go('South Dakota Coyotes', 'Charleston Southern', '9:00 AM'), null);
});
test('two possible games, or a schedule that did not load: no guess', async () => {
  const twice = { ...SLATE, ncaa_wbb: [game('ku-w', team('Kansas', 'Jayhawks'), team('Baylor', 'Bears'))] };
  assert.equal(await go('Kansas', 'Oklahoma State', '12:00 PM', 'ncaa_football', twice), null);
  assert.equal(await go('Kansas', 'Oklahoma State', '12:00 PM', 'ncaa_football', { ...SLATE, ncaa_wbb: 'down' }), null);
});
test('start times: Eastern time, and January seen in December is next year', () => {
  const now = new Date('2026-12-19T08:00:00Z');
  assert.equal(parseStart('Sat Dec 19 12:00 PM ET', now).toISOString(), '2026-12-19T17:00:00.000Z');
  assert.equal(parseStart('Sun Jan 3 1:00 PM ET', now).toISOString(), '2027-01-03T18:00:00.000Z');
  assert.equal(parseStart('Tue Jul 7 7:05 PM ET', now).toISOString(), '2026-07-07T23:05:00.000Z');
  assert.equal(parseStart('2026-12-19T17:00Z', now).toISOString(), '2026-12-19T17:00:00.000Z');
  assert.equal(parseStart('1020', now), null);
});
