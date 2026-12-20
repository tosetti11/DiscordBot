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
  assert.equal(formatStatLine('nhl', { g: '1', a: '2', s: '4', sog: '0', toi: '18:00' }), '1 G · 2 A · 3 PTS · 4 SOG · 18:00 TOI');
  assert.equal(formatStatLine('nhl', { sv: '20', sa: '22', ga: '2', 'sv%': '.909' }), '20 SV · 22 SA · 2 GA · .909 SV%');
  assert.equal(formatStatLine('mlb', { batting_h: '2', batting_ab: '4', batting_k: '1' }), '2-FOR-4 · 1 K');
  assert.equal(formatStatLine('mlb', { pitching_ip: '6.1', pitching_h: '4', pitching_er: '2', pitching_k: '7', pitching_bb: '1' }), '6.1 IP · 4 H · 2 ER · 7 K · 1 BB');
  assert.equal(formatStatLine('nba', {}), null);
});

const espn = require('../src/services/espn');
const key = (desc, sport = 'nfl') => espn.parsePropDescription(desc, sport)?.espnKey ?? null;

test('every common way to write a football stat reads the same', () => {
  const same = {
    rushing_yds: ['40+ Rush yds', '40+ Rushing Yards', 'Over 39.5 Rush Yds', '40+ rush yd', '40+ yards rushing', 'Rush Yds 40+', 'ALT Rush Yds 40+'],
    receiving_yds: ['25+ Rec yds', '25+ Receiving Yds', 'Over 24.5 Rec Yards', '25+ ALT Rec Yds'],
    passing_yds: ['200+ Pass yds', 'Over 199.5 Passing Yds'],
    passing_td: ['2+ Pass TDs', '2+ Passing TD', 'Over 1.5 Pass Touchdowns'],
    rushing_td: ['1+ Rush TD', '1+ Rushing TDs'], receiving_td: ['1+ Rec TD', '1+ Receiving TDs'],
    receiving_rec: ['3+ Receptions', '3+ Catches', '3+ ALT Receptions', 'Over 2.5 Reception'],
    rushing_car: ['10+ Carries', '10+ Rush Att', '10+ Rushing Attempts'], pass_attempts: ['30+ Pass Att', '30+ Passing Attempts'],
    anytime_td: ['Anytime TD', '1+ touchdowns', '2+ TDs', '1+ TD'],
    'sum:rushing_yds+receiving_yds': ['60+ Rush+Rec yds', '60+ Rush + Rec Yards', 'Over 59.5 Rushing & Receiving Yds', '60+ Rushing Yards + Receiving Yards'],
    'sum:passing_yds+rushing_yds': ['250+ Pass+Rush Yds', '250+ Pass/Rush Yds'], 'sum:rushing_td+receiving_td': ['1+ Rush+Rec TDs'],
  };
  for (const [want, list] of Object.entries(same)) for (const d of list) assert.equal(key(d), want, d);
});

test('the other sports read their short forms too', () => {
  const cases = [['6+ Ks', 'mlb', 'k'], ['2+ Hits', 'mlb', 'batting_h'], ['1+ HR', 'mlb', 'batting_hr'], ['1+ RBI', 'mlb', 'batting_rbi'], ['2+ TB', 'mlb', 'totalBases'], ['2+ Total Bases', 'mlb', 'totalBases'],
    ['3+ SOG', 'nhl', 's'], ['3+ Shots on Goal', 'nhl', 's'], ['1+ Point', 'nhl', 'pts'], ['1+ Assist', 'nhl', 'a'],
    ['Over 11.5 AST+REB', 'nba', 'sum:ast+reb'], ['20+ P+R+A', 'nba', 'sum:pts+reb+ast'], ['3+ 3PM', 'nba', '3pt'], ['10+ Rebs', 'nba', 'reb']];
  for (const [d, sport, want] of cases) assert.equal(key(d, sport), want, d);
});

test('a stat nobody understands says so instead of showing 0', async () => {
  assert.equal(key('40+ zorp units'), null);
  const r = await get(leg({ prop_description: '40+ zorp units' }), { 'mike evans': { stats: { receiving_yds: '60' } } });
  assert.equal(r.note, 'NOT AUTO-TRACKED');
});

test('60 rushing yards counts toward "40+ Rush yds", live and when graded', async () => {
  const players = { 'zach charbonnet': { name: 'Zach Charbonnet', stats: { rushing_car: '15', rushing_yds: '60', yds: '7' } } };
  const r = await get(leg({ player_name: 'Zach Charbonnet', prop_description: '40+ Rush yds' }), players, 'post');
  assert.equal(r.current, 60);
  assert.equal(r.line, 39.5);
  const game = { state: 'post', home: { name: 'A', score: 1 }, away: { name: 'B', score: 2 } };
  assert.equal(espn.resolveResult({ wagerType: 'prop', pick: '40+ Rush yds', playerName: 'Zach Charbonnet', propDescription: '40+ Rush yds', sport: 'nfl', game, summary: { players } }), 'win');
});

test('a fumble recovery does not replace catches', async () => {
  const r = await get(leg({ prop_description: '3+ Receptions' }), { 'mike evans': { stats: { receiving_rec: '7', fumbles_rec: '0', rec: '0' } } });
  assert.equal(r.current, 7);
});

test('shortened first names find the one right player, and never a guess', () => {
  const tj = { name: 'T.J. Hockenson', stats: {} }, aj = { name: 'A.J. Brown', stats: {} }, al = { name: 'Al Brown', stats: {} }, luka = { name: 'Luka Dončić', stats: {} };
  const players = { 1: tj, 'tj hockenson': tj, 2: aj, 'aj brown': aj, 3: al, 'al brown': al, 4: luka, 'luka doni': luka };
  assert.equal(espn.findPlayer(players, 'T. Hockenson'), tj);
  assert.equal(espn.findPlayer(players, 'A. Brown'), null);
  assert.equal(espn.findPlayer(players, 'J. Brown'), null);
  assert.equal(espn.findPlayer(players, 'AJ Brown'), aj);
  assert.equal(espn.findPlayer(players, 'Luka Doncic'), luka);
});

test('props on part of a game are never read off full-game numbers', () => {
  for (const d of ['2nd AB- Over 3.5 Pitch Count', '1st Half Over 10.5 Points', '5+ points 1st quarter', 'Over 4.5 1Q Points']) assert.equal(key(d, 'nba'), null, d);
});

test('football combos are understood however they are written, even without "yards"', () => {
  const both = 'sum:rushing_yds+receiving_yds';
  for (const d of ['110+ rushing + receiving', '110+ Rush + Rec', '110+ rush/rec', '110+ rushing and receiving', 'Over 109.5 Rushing + Receiving', '110+ rushing yards + receiving',
    '110+ rushing + receiving yards', '110+ combined rushing + receiving yards', '110+ Rushing & Receiving combined yards', '110+ rushing plus receiving yards', 'Rush + Rec Yds 110+', 'Rushing + Receiving 110+',
    '110+ scrimmage yards', '110+ yards from scrimmage', '110+ total scrimmage yds', '110 or more rushing + receiving']) assert.equal(key(d), both, d);
  assert.equal(key('110+ receiving + rushing'), 'sum:receiving_yds+rushing_yds');
  assert.equal(key('300+ passing + rushing', 'ncaa_football'), 'sum:passing_yds+rushing_yds');
  assert.equal(key('300+ pass + rush + rec yards'), 'sum:passing_yds+rushing_yds+receiving_yds');
  assert.equal(key('1+ rushing + receiving TDs'), 'sum:rushing_td+receiving_td');
  assert.equal(key('5+ rushing + receiving'), both); // house rule: always yards
});

test('house rules: rec alone is receptions; pass, rush and receiving alone are yards', () => {
  const rules = {
    receiving_rec: ['6+ rec', '6+ Rec', '6+ recs', '6+ receptions', 'Over 5.5 Rec', 'Rec 6+', 'ALT Rec 6+', '6+ catches'],
    receiving_yds: ['60+ rec yds', '60+ rec yd', '60+ rec yards', '60+ receiving yards', '60+ receiving', '5+ receiving'],
    passing_yds: ['250+ pass yds', '250+ pass yd', '250+ passing yards', '250+ passing', '250+ pass', '250+ passes', '30+ passing', 'Passing 250+', 'Over 249.5 Pass'],
    rushing_yds: ['60+ rush yds', '60+ rushing yards', '60+ rushing', '60+ rush', '5+ rushing', 'Over 59.5 Rush'],
    pass_attempts: ['30+ pass attempts', '30+ passing att'], completions: ['20+ completions', '20+ pass completions', '20+ passes completed', '20+ completed passes'],
    rushing_car: ['15+ rush attempts', '15+ carries'], passing_td: ['2+ pass TDs', '2+ passing touchdowns'], receiving_td: ['1+ rec TD'],
  };
  for (const [want, list] of Object.entries(rules)) for (const d of list) assert.equal(key(d), want, d);
  assert.equal(key('60+ rush + receptions'), null); // yards plus catches isn't a real bet: never guess
  assert.equal(key('40+ pass + rush attempts'), null);
  assert.equal(key('60+ rushing'), 'rushing_yds');
  assert.equal(key('60+ receiving'), 'receiving_yds');
  assert.equal(key('250+ passing'), 'passing_yds');
});

test('110+ rushing + receiving adds both, live and when graded', async () => {
  const players = { 'chuba hubbard': { name: 'Chuba Hubbard', stats: { rushing_yds: '80', receiving_yds: '35', rushing_car: '18' } } };
  const item = leg({ player_name: 'Chuba Hubbard', prop_description: '110+ rushing + receiving' });
  assert.equal((await get(item, players)).current, 115);
  const game = { state: 'post', home: { name: 'A', score: 1 }, away: { name: 'B', score: 2 } };
  assert.equal(espn.resolveResult({ wagerType: 'prop', pick: 'x', playerName: 'Chuba Hubbard', propDescription: item.prop_description, sport: 'nfl', game, summary: { players } }), 'win');
});

test('wordings with only one possible meaning', () => {
  const cases = [['25+ longest rec', 'nfl', 'receiving_long'], ['25+ longest reception', 'nfl', 'receiving_long'], ['6+ recs', 'nfl', 'receiving_rec'],
    ['5+ tackles + assists', 'nfl', 'defensive_tot'], ['2+ stocks', 'nba', 'sum:stl+blk'], ['5+ free throws', 'nba', 'ft'], ['5+ FGs', 'nba', 'fg'], ['5+ offensive rebounds', 'nba', 'oreb'],
    ['2+ HRR', 'mlb', 'sum:batting_h+batting_r+batting_rbi'], ['1+ stolen base', 'mlb', 'stolenBases'], ['Over 1.5 walks allowed', 'mlb', 'pitching_bb'], ['2+ field goals', 'nfl', 'fg_made']];
  for (const [d, sport, want] of cases) { assert.equal(key(d, sport), want, d); assert.equal(espn.needsManualGrade(sport, 'player_prop', d), false, d); }
});
