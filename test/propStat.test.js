// Run: node --test test/
// Guards the rule that a player prop in a started game never falls back to just the game score.
const test = require('node:test');
const assert = require('node:assert');
const { getLivePropStat } = require('../src/services/propStat');

const summary = (players, state = 'in') => ({ state, home: { id: '1' }, away: { id: '2' }, players });
const roster = { getRoster: async () => ['mike evans', 'deebo samuel', 'dyson daniels'] };
const leg = (over = {}) => ({
  sport: 'nfl', bet_category: 'player_prop', wager_type: 'prop', espn_game_id: 'x',
  player_name: 'Mike Evans', prop_description: '50+ Receiving Yards', ...over,
});
const get = (item, players, state) => getLivePropStat(item, { summary: summary(players, state) }, roster);

test('player without a stat yet shows 0, not nothing', async () => {
  const r = await get(leg(), {});
  assert.equal(r.current, 0);
  assert.equal(r.line, 49.5);
  assert.equal(r.rawDisplay, '0 (NO STATS YET)');
});

test('suffix differences still match the roster', async () => {
  const r = await get(leg({ player_name: 'Deebo Samuel Sr.' }), {});
  assert.equal(r.note, null);
});

test('a misspelled name says so', async () => {
  assert.equal((await get(leg({ player_name: 'Mik Evens' }), {})).note, 'PLAYER NAME NOT FOUND');
});

test('combo props add up', async () => {
  const item = leg({ sport: 'nba', player_name: 'Dyson Daniels', prop_description: 'Over 15.5 Rebs+Assts' });
  const r = await get(item, { 'dyson daniels': { stats: { reb: '7', ast: '5' } } });
  assert.equal(r.current, 12);
});

test('anytime touchdown counts rushing and receiving scores', async () => {
  const item = leg({ prop_description: 'Anytime Touchdown Scorer' });
  const r = await get(item, { 'mike evans': { stats: { receiving_td: '1', rushing_td: '1' } } });
  assert.equal(r.current, 2);
});

test('every started player prop gets an answer, whatever goes wrong', async () => {
  const cases = [
    leg({ player_name: 'SF 49ers D/ST', prop_description: '1+ touchdowns' }),
    leg({ prop_description: 'something nobody can read' }),
    leg({ prop_description: 'First TD Scorer' }),
    leg({ bet_category: 'team_game' }),
    leg({ wager_type: 'other' }),
  ];
  for (const item of cases) assert.ok(await get(item, {}), item.prop_description);
  assert.ok(await getLivePropStat(leg(), { state: 'in' }, { getSummary: async () => null }));
});

test('nothing before the game, and nothing for team bets', async () => {
  assert.equal(await get(leg(), {}, 'pre'), null);
  assert.equal(await get(leg({ player_name: null }), {}), null);
});

const { formatStatLine } = require('../src/services/propStat');

test('stat lines read the right category for each sport', () => {
  // McCaffrey: plain "yds" is overwritten by the last category, so only prefixed keys are right
  const cmc = { rushing_car: '10', rushing_yds: '25', rushing_td: '0', receiving_rec: '6', receiving_yds: '97', receiving_td: '1', receiving_tgts: '6', yds: '97', td: '1' };
  assert.equal(formatStatLine('nfl', cmc, { espnKey: 'anytime_td' }), '10 CAR · 25 YDS · 0 TD   |   6 REC · 97 YDS · 1 TD · 6 TGT');
  assert.match(formatStatLine('nfl', cmc, { espnKey: 'receiving_yds' }), /^6 REC/);
  assert.equal(formatStatLine('nba', { min: '30', pts: '20', reb: '5', ast: '4', stl: '0', blk: '0', '3pt': '2-5', fg: '8-15' }), '30 MIN · 20 PTS · 5 REB · 4 AST · 3PT 2-5 · FG 8-15');
  assert.equal(formatStatLine('nhl', { g: '1', a: '2', sog: '4', toi: '18:00' }), '1 G · 2 A · 3 PTS · 4 SOG · 18:00 TOI');
  assert.equal(formatStatLine('nhl', { sv: '20', sa: '22', ga: '2', 'sv%': '.909' }), '20 SV · 22 SA · 2 GA · .909 SV%');
  assert.equal(formatStatLine('mlb', { batting_h: '2', batting_ab: '4', batting_k: '1' }), '2-FOR-4 · 1 K');
  assert.equal(formatStatLine('mlb', { pitching_ip: '6.1', pitching_h: '4', pitching_er: '2', pitching_k: '7', pitching_bb: '1' }), '6.1 IP · 4 H · 2 ER · 7 K · 1 BB');
  assert.equal(formatStatLine('nba', {}), null);
});
