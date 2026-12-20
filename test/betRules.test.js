// Run: node --test test/
// The rules agreed in docs/Gambling King - Bet Rules.docx. Change a rule here only when the doc changes.
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
process.env.SLIP_NOTES_FILE = path.join(os.tmpdir(), `slip-notes-${process.pid}.json`);
const espn = require('../src/services/espn');
const playStats = require('../src/services/playStats');
const settle = require('../src/services/settle');
const notes = require('../src/services/slipNotes');
test.after(() => fs.rmSync(process.env.SLIP_NOTES_FILE, { force: true }));

const eq = assert.deepEqual;
const ls = (h, a) => ({ home: h.map(v => ({ displayValue: String(v) })), away: a.map(v => ({ displayValue: String(v) })) });
const match = (h, a, more = {}) => ({ state: 'post', status: 'STATUS_FINAL', home: { id: '1', name: 'New York Giants', abbreviation: 'NYG', score: h }, away: { id: '2', name: 'Dallas Cowboys', abbreviation: 'DAL', score: a }, ...more });
const grade = (bet, game, summary) => espn.resolveResult({ sport: 'nfl', teamA: 'New York Giants', teamB: 'Dallas Cowboys', pick: 'New York Giants', ...bet, game, summary });
const person = (id, name, stats) => { const p = { id, name, stats }; return { [id]: p, [name.toLowerCase()]: p }; };
const prop = (playerName, propDescription, players, more = {}, sport = 'nfl') => {
  const g = match(20, 10, more.game);
  return grade({ wagerType: 'prop', playerName, propDescription, pick: 'x', sport, period: more.period }, g, { ...g, players, ...more.summary });
};

test('a game that was called off is void; a suspended one waits for a person', () => {
  for (const status of ['STATUS_POSTPONED', 'STATUS_CANCELED', 'STATUS_WALKOVER']) assert.equal(grade({ wagerType: 'moneyline' }, match(0, 0, { status })), 'void');
  assert.equal(grade({ wagerType: 'moneyline' }, match(3, 1, { status: 'STATUS_SUSPENDED' })), null);
});

test('soccer moneyline: a draw loses, and the Draw pick wins', () => {
  const g = match(1, 1);
  assert.equal(grade({ wagerType: 'moneyline', sport: 'epl' }, g), 'loss');
  assert.equal(grade({ wagerType: 'moneyline', sport: 'epl', pick: 'Draw ML' }, g), 'win');
  assert.equal(grade({ wagerType: 'moneyline' }, g), 'push'); // NFL tie
});

test('halves: men\'s college has two, and an unplayed part is not graded', () => {
  const bet = (sport, period, line) => ({ wagerType: 'total', sport, period, pick: 'Over', spreadValue: line });
  assert.equal(grade(bet('ncaa_mbb', '1st_half', 70), match(80, 70, { linescores: ls([40, 40], [35, 35]) })), 'win');
  assert.equal(grade(bet('nba', '1st_half', 100), match(100, 90, { linescores: ls([25, 25, 25, 25], [20, 20, 25, 25]) })), 'loss');
  assert.equal(grade(bet('nba', '1st_half', 1), match(0, 0, { state: 'in', linescores: ls([], []) })), null);
});

test('UFC rounds: Over 2.5 needs 2:30 of round 3', () => {
  const fight = (fightRound, fightClock) => ({ ...match(1, 0), fightRound, fightClock });
  const over = (g) => grade({ wagerType: 'total', sport: 'ufc', pick: 'Over 2.5', spreadValue: 2.5 }, g);
  eq([over(fight(3, '2:31')), over(fight(3, '2:29')), over(fight(3, '5:00')), over(fight(1, '4:00'))], ['win', 'loss', 'win', 'loss']);
});

test('tennis: sets and games', () => {
  const g = match(2, 1, { linescores: { home: [6, 3, 6].map(value => ({ value })), away: [4, 6, 2].map(value => ({ value })) } });
  const t = (more) => grade({ sport: 'tennis_atp', ...more }, g);
  assert.equal(t({ wagerType: 'total', pick: 'Over 2.5', spreadValue: 2.5 }), 'win');
  assert.equal(t({ wagerType: 'total', pick: 'Over 27.5', spreadValue: 27.5 }), 'loss'); // 27 games
  assert.equal(t({ wagerType: 'spread', spreadValue: -3.5 }), 'loss'); // 15 to 12
  assert.equal(t({ wagerType: 'spread', spreadValue: -1.5 }), null); // sets or games? a person decides
  assert.equal(t({ wagerType: 'moneyline', period: '1st_set' }), 'win');
});

test('game home runs count each one once', () => {
  const players = { ...person('9', 'Aaron Judge', { batting_hr: '1' }), ...person('8', 'Sad Pitcher', { pitching_hr: '1' }) };
  const g = match(1, 0);
  assert.equal(grade({ wagerType: 'homerun', sport: 'mlb', pick: 'Over 1.5 HR', spreadValue: 1.5 }, g, { ...g, players }), 'loss');
});

test('inning hits and home runs', () => {
  const ev = (inning, eventType) => ({ about: { inning }, result: { eventType } });
  const summary = { _mlbPlayByPlay: { allPlays: [ev(3, 'single'), ev(3, 'double'), ev(3, 'walk'), ev(4, 'home_run')] } };
  const live = { ...match(1, 0), state: 'in' };
  const g = (pick) => grade({ wagerType: 'mlb_live', sport: 'mlb', pick }, live, summary);
  eq([g('Inning 3 Hits Over 1.5'), g('Inning 3 Hits Over 2.5'), g('Inning 3 HR: Yes'), g('Inning 4 HR: Yes'), g('Inning 4 HR: No'), g('Inning 4 Hits Over 1.5'), g('Inning 5 HR: No')],
    ['win', 'loss', 'loss', 'win', 'loss', null, null]);
});

test('football: plain yards are rushing + receiving, longest completion, fumbles', () => {
  const qb = person('4', 'Dak Prescott', { passing_yds: '250', completions: '20', rushing_yds: '41', passing_long: 33 });
  const back = person('5', 'Tony Pollard', { rushing_yds: '40', receiving_yds: '25', fumbles_fum: '1' });
  assert.equal(prop('Dak Prescott', '60+ Yards', { ...qb, ...back }), 'loss');
  assert.equal(prop('Dak Prescott', '60+ Passing Yards', qb), 'win');
  assert.equal(prop('Tony Pollard', '60+ Yards', back), 'win');
  assert.equal(prop('Dak Prescott', 'Over 32.5 Longest Completion', qb), 'win');
  assert.equal(prop('Tony Pollard', '1+ Fumbles', back), 'win');
  const { passing_long, ...unknown } = qb['4'].stats;
  assert.equal(prop('Dak Prescott', 'Over 32.5 Longest Completion', person('4', 'Dak Prescott', unknown)), null);
});

test('team defense: return touchdowns count, other team\'s do not', () => {
  const dst = { 1: { td: 1, unclear: 0 } };
  assert.equal(prop('NYG D/ST', '1+ Touchdowns', {}, { summary: { dst } }), 'win');
  assert.equal(prop('Cowboys D/ST', 'Anytime TD', {}, { summary: { dst } }), 'loss');
  assert.equal(prop('Cowboys D/ST', 'Anytime TD', {}, { summary: { dst: { 2: { td: 0, unclear: 1 } } } }), null);
  const play = (text, type = '') => ({ team: { id: '1' }, text, type: { text: type } });
  const json = { boxscore: { teams: [{}] }, scoringPlays: [play('KaVontae Turpin 85 Yd Punt Return (Kick)'), play('X 99 Yd Kickoff Return'), play('Y 30 Yd Interception Return'), play('CeeDee Lamb 20 Yd pass from Dak Prescott')] };
  eq(playStats.dstTouchdowns(json), { 1: { td: 3, unclear: 0 } });
});

test('two players are added together, and void if one did not play', () => {
  const a = person('1', 'Derrick Henry', { rushing_yds: '80' }), b = person('2', 'Saquon Barkley', { rushing_yds: '75' });
  const teamNames = ['Derrick Henry', 'Saquon Barkley'];
  const bet = (players) => prop('Derrick Henry / Saquon Barkley', '150+ Rushing Yards', players, { summary: { teamNames } });
  assert.equal(bet({ ...a, ...b }), 'win');
  assert.equal(bet(a), 'void');
  assert.equal(prop('Derrick Henry / Saquon Barkley', '150+ Rushing Yards', a), null); // rosters not loaded: no guess
});

test('football first-half prop is graded at halftime', () => {
  const p = person('5', 'Tony Pollard', { rushing_yds: '40' });
  const at = (summary, line = '30+') => prop('Tony Pollard', `${line} Rushing Yards`, p, { period: '1st_half', game: { state: 'in' }, summary: { period: 2, ...summary } });
  assert.equal(at({ halftimeMs: null }, '50+'), null);
  assert.equal(at({ status: 'STATUS_HALFTIME', halftimeMs: 200000 }, '50+'), 'loss');
  assert.equal(at({ halftimeMs: null }), 'win'); // already there
  assert.equal(at({ period: 3 }), null); // too late: the box score has moved on
});

test('basketball part-of-game props come from the plays, only when they add up', () => {
  const byPeriod = { 7: { 1: { pts: 10 }, 2: { pts: 8 }, 3: { pts: 4 } } };
  const bet = (pts) => prop('Jalen Brunson', '15+ Points', person('7', 'Jalen Brunson', { pts, min: '30' }), { period: '1st_half', summary: { byPeriod, period: 4 } }, 'nba');
  assert.equal(bet('22'), 'win');
  assert.equal(bet('25'), null);
});

const L = (status, odds_american = null, id = status) => ({ id, status, odds_american });
const ticket = (parlay_legs, odds_american = 600, units = 1) => ({ bet_type: 'parlay', units, odds_american, parlay_legs });
test('parlays: a pushed or voided leg drops out and the price changes', () => {
  eq(settle.settleTicket(ticket([L('win'), L('open')])), null);
  assert.equal(settle.settleTicket(ticket([L('win'), L('loss'), L('open')])).status, 'loss');
  eq(settle.settleTicket(ticket([L('win'), L('win')])), { status: 'win' });
  assert.equal(settle.settleTicket(ticket([L('void'), L('void')])).status, 'void');
  assert.equal(settle.settleTicket(ticket([L('void'), L('push')])).status, 'push');
  const s = settle.settleTicket(ticket([L('win', 100), L('win', 100), L('push', 100)], 700));
  eq([s.status, s.odds, settle.originalOdds(`Auto-resolved: win. ${s.note}`)], ['win', 300, 700]);
  assert.equal(settle.settleTicket(ticket([L('win'), L('push')])).needsPayout, true);
  assert.equal(settle.settleTicket(ticket([L('win', 100), L('win', 100), L('push', 100)], 450)).needsPayout, true); // same-game price
});

test('3-ball ties pay by the book\'s dead heat rule; 2-ball ties push', () => {
  const card = (a, b, c) => ({ overallStatus: 'post', is3Ball: c != null, groupA: { roundScore: a }, groupB: { roundScore: b }, groupC: { roundScore: c } });
  const g = (item, mp) => settle.gradeGolfMatch({ team_a: 'x', ...item }, mp);
  eq([g({}, card(68, 70, 71)), g({}, card(68, 68, 71)), g({}, card(68, 68, 68)), g({}, card(70, 68, 68)), g({}, card(70, 70))],
    [{ result: 'win' }, { tied: 2 }, { tied: 3 }, { result: 'loss' }, { result: 'push' }]);
  eq([g({ team_a: 'Tie' }, card(68, 68, 70)), g({}, { ...card(68, 70, 71), overallStatus: 'in' })], [{ result: 'win' }, null]);
  // DraftKings' own example: 2.5 odds, two tied, $50 returns $62.50
  assert.equal(settle.deadHeatReturn(50, 150, 2), 62.5);
  eq([settle.settleTicket(ticket([L('win', null, 'a'), L('win', null, 'b')], 500, 2), { a: 2 })].map(s => [s.status, s.returned]), [['cashout', 6]]);
});

test('the sportsbook is kept privately and only when it is known', () => {
  eq(['Draft Kings', 'FANDUEL Sportsbook', 'Fanatics', 'my bookie', null].map(notes.bookName), ['DraftKings', 'FanDuel', 'Fanatics', null, null]);
  notes.setBook('b1', 'fanduel'); notes.setBook('b2', 'unknown');
  eq([notes.getBook('b1'), notes.getBook('b2')], ['FanDuel', null]);
  eq([notes.firstTime('x'), notes.firstTime('x')], [true, false]);
});

test('the side you bet on: "St." is State, and South Dakota is not South Dakota State', () => {
  const sd = { id: '1', name: 'South Dakota Coyotes', abbreviation: 'SDAK', score: 10 };
  const sdst = { id: '2', name: 'South Dakota State Jackrabbits', abbreviation: 'SDST', score: 30 };
  const g = { state: 'post', home: sdst, away: sd };
  const ml = (teamA, teamB) => espn.resolveResult({ wagerType: 'moneyline', sport: 'ncaa_football', teamA, teamB, pick: `${teamA} ML`, game: g });
  eq([ml('South Dakota', 'South Dakota St.'), ml('South Dakota St.', 'South Dakota'), ml('South Dakota St.', null), ml('SDST Jackrabbits', 'SDAK')], ['loss', 'win', 'win', 'win']);
});
