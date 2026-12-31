// Run: node --test test/
// The Royal Robot tab on Home: a wrong side or record here would show members the wrong sweat or the wrong units.
const test = require('node:test');
const assert = require('node:assert');
const { ticket, summary, tally } = require('../src/services/royalHome');

const leg = (o) => ({ sport: 'nba', gameId: '401910224', date: '20261230', start: '2026-12-31T02:00Z', teamId: '18', odds: -203, ...o });
const pick = (o = {}) => ({
  id: o.id || '64a21fad-c443-4fcb-8764-58206f34f8b3', status: 'pending', pick: 'Knicks ML + Saint Joseph\'s ML', odds_american: 102,
  pick_date: '2026-12-30', created_at: '2026-12-30T15:00:05Z', tail_count: 3, fade_count: 0,
  prop_description: JSON.stringify({ legs: o.legs || [
    leg({ team: 'Knicks', teamFull: 'New York Knicks', opponent: 'Utah Jazz', side: 'away' }),
    leg({ sport: 'ncaa_mbb', gameId: '401927337', team: 'Saint Joseph\'s', opponent: 'Rhode Island Rams', side: 'home', odds: -284 }),
  ] }),
  ...o,
});

test('a pick becomes a two-leg ticket with home and away the right way round', () => {
  const t = ticket(pick());
  assert.equal(t.betType, 'parlay');
  assert.equal(t.status, 'open');
  assert.equal(t.title, 'Dec 30 · Knicks + Saint Joseph\'s');
  assert.equal(t.units, 1);
  const [knicks, hawks] = t.legs;
  assert.equal(knicks.pick, 'Knicks ML -203');
  assert.equal(knicks.teamA, 'Utah Jazz'); // home
  assert.equal(knicks.teamB, 'Knicks'); // away
  assert.equal(hawks.teamA, 'Saint Joseph\'s');
  assert.equal(knicks.espnGameId, '401910224');
  assert.equal(knicks.status, 'open');
  assert.equal(t.foot, 'Royal Robot · 3 tailing');
});

test('graded legs keep their result, and the viewer sees their own tail', () => {
  const legs = [leg({ team: 'Knicks', opponent: 'Utah Jazz', side: 'away', result: 'win' }), leg({ team: 'Hawks', opponent: 'Bulls', side: 'home', result: 'loss' })];
  const t = ticket(pick({ status: 'loss', legs }), { action: 'tail', units: 2 });
  assert.equal(t.status, 'loss');
  assert.deepEqual(t.legs.map(l => l.status), ['win', 'loss']);
  assert.equal(t.foot, 'Royal Robot · 3 tailing · You tailed 2u');
});

test('soccer legs use the ESPN service\'s league names', () => {
  const t = ticket(pick({ legs: [leg({ sport: 'soccer_epl', team: 'Arsenal', opponent: 'Fulham', side: 'home' })] }));
  assert.equal(t.legs[0].sport, 'epl');
});

test('record: 1 unit a pick, streak from the newest decided pick, pushes left out of the streak', () => {
  const picks = [
    pick({ id: 'a', status: 'pending', pick_date: '2026-12-31' }),
    pick({ id: 'b', status: 'win', odds_american: 102, pick_date: '2026-12-30' }),
    pick({ id: 'c', status: 'push', pick_date: '2026-12-29' }),
    pick({ id: 'd', status: 'win', odds_american: -101, pick_date: '2026-12-28' }),
    pick({ id: 'e', status: 'loss', pick_date: '2026-11-30' }),
  ];
  const s = summary(picks, [{ pick_id: 'b', action: 'fade', units: 1 }], { now: new Date('2026-12-31T15:00:00Z') });
  assert.deepEqual(s.picks.map(p => p.id), ['a', 'b', 'c', 'd', 'e']); // open first, then newest results
  assert.equal(s.picks[1].foot, 'Royal Robot · 3 tailing · You faded 1u');
  assert.equal(s.record.wins, 2);
  assert.equal(s.record.losses, 1);
  assert.equal(s.record.pushes, 1);
  assert.equal(s.record.units, 1.01); // +1.02, +0.99, -1
  assert.equal(s.record.streak, 2);
  assert.equal(s.record.since, '2026-11-30');
  assert.equal(s.month.wins, 2); // November's loss is not this month
  assert.equal(s.month.losses, 0);
  assert.equal(summary([picks[4]]).record.streak, -1);
});

test('tally ignores open and void picks', () => {
  assert.deepEqual(tally([{ status: 'void' }, { status: 'pending' }]), { wins: 0, losses: 0, pushes: 0, units: 0 });
});
