const test = require('node:test');
const assert = require('node:assert');
const { sweep, findProblems, buildMessages, secondOpinion } = require('../src/services/propWatch');
const { getLivePropStat } = require('../src/services/propStat');

const leg = (over = {}) => ({
  key: 'l:1', slip: 'GAM-1', leg: 2, discord_id: '9', sport: 'nfl', bet_category: 'player_prop', wager_type: 'prop', status: 'open',
  team_a: 'SEA', team_b: 'PHI', espn_game_id: 'x', player_name: 'Zach Charbonnet', prop_description: '40+ Rush yds', pick: '40+ Rush yds', period: 'full_game', ...over,
});
const game = (state, players = {}) => ({
  getSummary: async () => ({ state, home: { id: '1' }, away: { id: '2' }, players }),
  getRoster: async (s, id) => (id === '1' ? ['zach charbonnet', 'aj brown'] : ['al brown', 'tj hockenson']),
});
const codes = async (item, deps) => (await findProblems(item, deps)).map(p => p.code);

test('a healthy prop is quiet before, during and after the game', async () => {
  const p = { 'zach charbonnet': { name: 'Zach Charbonnet', stats: { rushing_car: '15', rushing_yds: '60' } } };
  for (const s of ['pre', 'in', 'post']) assert.deepEqual(await codes(leg(), game(s, p)), [], s);
  assert.deepEqual(await codes(leg(), game('in')), []); // no stat yet is normal
  assert.deepEqual(await codes(leg({ player_name: 'T. Hockenson' }), game('pre')), []);
});

test('problems are found when the bet is placed', async () => {
  assert.deepEqual(await codes(leg({ prop_description: '40+ zorp units' }), game('pre')), ['manual']);
  assert.deepEqual(await codes(leg({ player_name: 'PHI D/ST', prop_description: '1+ touchdowns' }), game('pre')), []);
  assert.deepEqual(await codes(leg({ period: '1st_half' }), game('pre')), []);
  assert.deepEqual(await codes(leg({ period: '2nd_half' }), game('pre')), ['manual']);
  assert.deepEqual(await codes(leg({ player_name: 'Zack Sharbonay' }), game('pre')), ['name']);
  assert.deepEqual(await codes(leg({ player_name: 'A. Brown' }), game('pre')), ['name']);
  assert.deepEqual(await codes(leg({ espn_game_id: null })), ['nogame']);
  assert.deepEqual(await codes(leg({ espn_game_id: null, event_start_time: new Date(Date.now() - 3600e3).toISOString() })), ['started']);
  assert.deepEqual(await codes(leg({ bet_category: 'futures' })), []);
});

test('the second opinion disagrees with a wrong 0', () => {
  const stats = { rushing_yds: '60', receiving_yds: '7', receiving_rec: '7', rec: '0' };
  assert.equal(secondOpinion(leg(), stats), 60);
  assert.equal(secondOpinion(leg({ prop_description: '60+ Rush+Rec yds' }), stats), 67);
  assert.equal(secondOpinion(leg({ prop_description: '3+ Receptions' }), stats), 7);
});

test('live problems need two looks, and everything is sent once', async () => {
  const state = {}, run = async (item, deps) => { const r = await sweep([item], state, deps); r.commit(); return r.lines.length; };
  const down = { getSummary: async () => null };
  assert.equal(await run(leg(), down), 0);
  assert.equal(await run(leg(), down), 1);
  assert.equal(await run(leg(), down), 0);
  const bad = leg({ key: 'l:2', player_name: 'Zack Sharbonay' });
  assert.equal(await run(bad, game('pre')), 1);
  assert.equal(await run(bad, game('pre')), 0);
  assert.equal(await run({ ...bad, player_name: 'Zak Sharboney' }, game('pre')), 1); // edited, still wrong
  assert.equal(await run({ ...bad, player_name: 'Zach Charbonnet' }, game('pre')), 0);
});

test('a failed message is tried again', async () => {
  const state = {}, bad = leg({ player_name: 'Zack Sharbonay' });
  assert.equal((await sweep([bad], state, game('pre'))).lines.length, 1); // not committed
  assert.equal((await sweep([bad], state, game('pre'))).lines.length, 1);
});

test('messages stay under the Discord limit', () => {
  const lines = Array.from({ length: 80 }, (_, i) => ({ slip: `GAM-${i}`, who: '9', what: '**Some Player 40+ Rush yds**', text: 'the bot can\'t grade this kind of bet' }));
  const out = buildMessages(lines);
  assert.ok(out.length > 1 && out.every(m => m.length < 2000));
});

test('a first-half prop is never shown or graded on full-game stats', async () => {
  const espn = require('../src/services/espn');
  const players = { 'zach charbonnet': { name: 'Zach Charbonnet', stats: { rushing_yds: '60' } } };
  assert.equal((await getLivePropStat(leg({ period: '1st_half' }), { summary: { state: 'post', players } })).note, 'COULD NOT READ THE STAT');
  const g = { state: 'post', home: { name: 'A', score: 1 }, away: { name: 'B', score: 2 }, linescores: { home: [{ displayValue: '1' }, { displayValue: '0' }, { displayValue: '0' }, { displayValue: '0' }], away: [{ displayValue: '2' }, { displayValue: '0' }, { displayValue: '0' }, { displayValue: '0' }] } };
  assert.equal(espn.resolveResult({ wagerType: 'prop', pick: 'x', playerName: 'Zach Charbonnet', propDescription: '40+ Rush yds', sport: 'nfl', game: g, summary: { ...g, players }, period: '1st_half' }), null);
});
