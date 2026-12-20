// Run: node --test test/
// The King's morning card: a strong last 10, else the month without games, nothing if both are down.
const test = require('node:test');
const assert = require('node:assert');
for (const k of 'SUPABASE_SERVICE_KEY SUPABASE_URL '.trim().split(' ')) process.env[k] ||= k.endsWith('URL') ? 'http://localhost' : 'x';
const { chooseKingCard, studMonth } = require('../src/services/streakService');

const now = new Date('2026-12-20T13:00:00Z');
const bets = (results, start = '2026-12-19T20:00:00Z') => [...results].map((r, i) => ({ status: r === 'W' ? 'win' : 'loss', units: 1, odds_american: -110, closed_at: new Date(Date.parse(start) - i * 3600_000).toISOString() }));

test('strong last 10: the 10 newest bets, newest first', () => {
  const all = bets('WLWWWLWLWWWWWW');
  const r = chooseKingCard(all, now);
  assert.deepEqual([r.mode, r.wins, r.losses, r.bets[0]], ['last10', 7, 3, all[0]]);
});
test('6 wins in the last 10: the month', () => assert.equal(chooseKingCard(bets('WLWWWLWLLWWWWW'), now).mode, 'month'));
test('6 wins in the last 10 but a losing month: the last 10', () => assert.equal(chooseKingCard(bets('WLWWWLWLLW' + 'LLLLLLLL'), now).mode, 'last10'));
test('two losses in a row is still the last 10', () => assert.equal(chooseKingCard(bets('LLWWWWWWWW'), now).mode, 'last10'));
test('three losses in a row: the month', () => {
  const r = chooseKingCard(bets('LLLWWWWWWW'), now);
  assert.deepEqual([r.mode, r.month, r.wins, r.losses, r.bestRun], ['month', '2026-12', 7, 3, 7]);
});
test('last 10 down in units but no streak: the month', () => assert.equal(chooseKingCard(bets('WLLWLLWLLWWWWWWWWWW'), now).mode, 'month'));
test('new month barely started: last month', () => {
  const jan = chooseKingCard([...bets('LLL', '2027-01-02T20:00:00Z'), ...bets('WWWWLWW', '2026-12-28T20:00:00Z')], new Date('2027-01-03T13:00:00Z'));
  assert.deepEqual([jan.mode, jan.month], ['month', '2026-12']);
});
test('everything is down, or no bets: no post', () => {
  assert.equal(chooseKingCard(bets('LLLLLLLWLL'), now), null);
  assert.equal(chooseKingCard([], now), null);
});

test('noon poster: only in a great month, and never on a cold streak', () => {
  const great = 'WWWLWWWLWWWWWWLWWWWW'; // 17-3
  assert.equal(studMonth(bets(great), now).wins, 17);
  assert.equal(studMonth(bets('LLL' + great), now), null);
  assert.equal(studMonth(bets('WLWLWLWLWLWLWL'), now), null);
  assert.equal(studMonth(bets('WWWWW'), now), null);
  assert.equal(studMonth(bets(great), new Date('2027-01-02T17:00:00Z')), null); // a new month starts over
});
