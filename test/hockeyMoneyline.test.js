// Run: node --test test/
// Hockey's moneyline request also returns the 3-way regulation-time line. Until 2027-01-02 that price was saved,
// shown and graded as the moneyline; only the real moneyline (overtime counts) may get through now.
const test = require('node:test');
const assert = require('node:assert');
const { buildGames } = require('../src/services/sharpApi');
const { track } = require('../src/services/lineMovement');
const { dropRegulationMl, oldHockeyMl } = require('../src/services/lineLab');

const START = new Date(Date.now() + 6 * 3600e3).toISOString();
const row = (sportsbook, market_type, team_side, odds_american) => ({ event_id: 'e1', sportsbook, market_type, team_side, selection_type: team_side, odds_american, away_team: 'Buffalo Sabres', home_team: 'Tampa Bay Lightning', event_start_time: START, is_live: false });

test('the feed: the real moneyline is kept, the 3-way regulation line and its draw are not', () => {
  const rows = [
    row('draftkings', 'moneyline', 'home', -120), row('draftkings', 'moneyline', 'away', 100),
    row('draftkings', 'moneyline_3-way', 'home', 150), row('draftkings', 'moneyline_3-way', 'away', 145), row('draftkings', 'moneyline_3-way', 'draw', 270),
    row('fanduel', 'moneyline_3-way', 'away', 155), row('fanduel', 'moneyline', 'away', -102), row('fanduel', 'moneyline', 'home', -118),
  ];
  const [g] = buildGames('nhl', rows, [], []);
  assert.deepEqual(g.ml, { home: -120, away: 100 });
  assert.deepEqual(g.fd.ml, { home: -118, away: -102 });
});

test('the boards: a hockey opener saved before the fix is dropped, so real prices don\'t look like a big move', () => {
  const store = { e1: { open: { spread: -1.5, total: 6, mlHome: 150, mlAway: 145, fd: { spread: -1.5, total: 6, mlHome: 130, mlAway: 155 } }, firstSeen: 1, start: START, trail: [] } };
  const g = { id: 'e1', league: 'nhl', start: START, spread: { homeLine: -1.5 }, total: { line: 6 }, ml: { home: -120, away: 100 }, fd: { spread: { homeLine: -1.5 }, total: { line: 6 }, ml: { home: -118, away: -102 } } };
  track([g], { persist: false, store });
  assert.deepEqual([g.move.mlHome, g.move.mlAway, g.moveFd.mlAway], [0, 0, 0]); // the real price is the new opener
  assert.equal(store.e1.open.mlHome, -120);
  assert.equal(store.e1.open.spread, -1.5); // the puck line history stays
  const later = { ...g, ml: { home: -150, away: 125 } };
  track([later], { persist: false, store });
  assert.ok(later.move.mlHome > 0); // real moves after that count
});

test('the boards: other leagues keep their openers', () => {
  const store = { n1: { open: { spread: -3, total: 220, mlHome: -150, mlAway: 130, fd: { mlHome: -150, mlAway: 130 } }, firstSeen: 1, start: START, trail: [] } };
  const g = { id: 'n1', league: 'nba', start: START, spread: { homeLine: -3 }, total: { line: 220 }, ml: { home: -200, away: 170 }, fd: { spread: {}, total: {}, ml: {} } };
  track([g], { persist: false, store });
  assert.ok(g.move.mlHome > 0);
});

test('the lab: old hockey moneylines are dropped and old hockey Move Watch picks left out', () => {
  const rec = { league: 'nhl', snaps: [{ t: 1, dk: [-1.5, 180, -220, 6, -110, -110, 150, 145], fd: null }] };
  dropRegulationMl(rec);
  assert.deepEqual(rec.snaps[0].dk, [-1.5, 180, -220, 6, -110, -110, null, null]);
  const nba = { league: 'nba', snaps: [{ t: 1, dk: [-3, -110, -110, 220, -110, -110, -150, 130] }] };
  assert.equal(dropRegulationMl(nba).snaps[0].dk[6], -150);
  assert.equal(oldHockeyMl({ league: 'nhl', market: 'ml', t: 5 }, 10), true);
  assert.equal(oldHockeyMl({ league: 'nhl', market: 'ml', t: 15 }, 10), false);
  assert.equal(oldHockeyMl({ league: 'nhl', market: 'total', t: 5 }, 10), false);
});
