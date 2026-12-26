// Run: node --test test/
// A player leg saved without its teams is linked by the player, and only when it's sure (ticket THE-172).
const test = require('node:test');
const assert = require('node:assert');
const { matchPlayer } = require('../src/services/gameMatch');
const { parseStart } = require('../src/services/espn');

const kick = parseStart('Fri Dec 25 8:15 PM ET').getTime();
const HOUR = 3600_000;
const t = (id, location, nick) => ({ id, location, name: `${location} ${nick}`, shortName: nick, abbreviation: '' });
const RAMS = t('14', 'Los Angeles', 'Rams'), SEA = t('26', 'Seattle', 'Seahawks');
const BUF = t('2', 'Buffalo', 'Bills'), DEN = t('7', 'Denver', 'Broncos'), ARI = t('22', 'Arizona', 'Cardinals'), LV = t('13', 'Las Vegas', 'Raiders');
const game = (id, away, home, hours = 0) => ({ id, away, home, state: 'pre', startTime: new Date(kick + hours * HOUR).toISOString() });
const RAMS_GAME = game('401873143', RAMS, SEA);
const BILLS_GAME = game('401873142', BUF, DEN, -4);
const CARDS_GAME = game('401873200', ARI, LV, -4);

const ROSTERS = { 14: ['Matthew Stafford', 'Blake Corum', 'Puka Nacua'], 26: ['Sam Darnold', 'Jaxon Smith-Njigba'], 2: ['Josh Allen'], 22: ['Josh Allen'], 7: ['Bo Nix'], 13: [] };
const SEARCH = { 'Blake Corum': [{ id: '14' }], 'Josh Allen': [{ id: '2' }, { id: '22' }], 'Bo Nix': [{ id: '7' }] };
const deps = ({ slate = [RAMS_GAME, BILLS_GAME], rosters = ROSTERS, search = SEARCH } = {}) => ({
  findGameById: async (s, id) => slate.find(g => g.id === id) || null,
  getTodaysGames: async () => (slate === 'down' ? Object.assign([], { failed: true }) : slate),
  getTeamRoster: async (s, id) => (rosters === 'down' ? null : rosters[id] || []),
  searchPlayerTeams: async (s, name) => (search === 'down' ? null : search[name] || []),
});
const placedAt = new Date(kick - 3 * HOUR).toISOString();

test('THE-172: a player leg with no teams takes the game of another leg in the same parlay', async () => {
  const r = await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', siblingGames: [{ sport: 'nfl', gameId: '401873143' }] }, deps({ search: {} }));
  assert.equal(r.gameId, '401873143');
  assert.deepEqual([r.fix.team_a, r.fix.team_b], ['Los Angeles Rams', 'Seattle Seahawks']);
  assert.match(r.note, /another leg of this parlay/);
});

test('no other leg to borrow from: the player\'s own team and its one game that day', async () => {
  const r = await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt }, deps());
  assert.equal(r.gameId, '401873143');
  assert.match(r.note, /ESPN lists him on the Los Angeles Rams/);
  const dated = await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', eventStartTime: 'Fri Dec 25 8:15 PM ET' }, deps());
  assert.equal(dated.gameId, '401873143');
});

test('the parlay\'s other game doesn\'t have him: falls through to his own team', async () => {
  const r = await matchPlayer({ sport: 'nfl', playerName: 'Bo Nix', placedAt, siblingGames: [{ sport: 'nfl', gameId: '401873143' }] }, deps());
  assert.equal(r.gameId, '401873142');
});

test('two players with the same name and both their teams play: nothing is linked', async () => {
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Josh Allen', placedAt }, deps({ slate: [RAMS_GAME, BILLS_GAME, CARDS_GAME] })), null);
  // Only one of them plays that day: that one
  const r = await matchPlayer({ sport: 'nfl', playerName: 'Josh Allen', placedAt }, deps());
  assert.equal(r.gameId, '401873142');
});

test('a player on neither team, or not found at all, links nothing', async () => {
  const notOnRoster = { ...ROSTERS, 14: ['Matthew Stafford'] };
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt, siblingGames: [{ sport: 'nfl', gameId: '401873143' }] }, deps({ rosters: notOnRoster })), null);
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Nobody Real', placedAt }, deps()), null);
});

test('a team the slip did give must be in the game', async () => {
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', teamA: 'Dallas Cowboys', placedAt }, deps()), null);
  const r = await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', teamA: 'Rams', placedAt }, deps());
  assert.equal(r.gameId, '401873143');
});

test('his team plays twice in the window (back-to-back): nothing is linked', async () => {
  const twice = [RAMS_GAME, game('401873999', SEA, RAMS, 24)];
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt }, deps({ slate: twice })), null);
});

test('ESPN down, or golf and tennis (the player is the side there): nothing is linked', async () => {
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt }, deps({ slate: 'down' })), null);
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt }, deps({ search: 'down' })), null);
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt }, deps({ rosters: 'down' })), null);
  assert.equal(await matchPlayer({ sport: 'golf_pga', playerName: 'Scottie Scheffler', placedAt }, deps()), null);
});

test('a game long over before the bet was placed is not his game', async () => {
  const lateBet = new Date(kick + 10 * HOUR).toISOString();
  assert.equal(await matchPlayer({ sport: 'nfl', playerName: 'Blake Corum', placedAt: lateBet }, deps()), null);
});
