const test = require('node:test');
const assert = require('node:assert');
const { pickStreakDesign } = require('../src/utils/streakDesigns');
const { MUSH_LONGSHOTS } = require('../src/utils/mushDesigns');

const MUSH = '165675781715001344';
const legs = [{ pick: 'A' }, { pick: 'B' }];

test('SGT. MUSH gets his regular card on singles and parlays up to +400', () => {
  assert.equal(pickStreakDesign({ discord_id: MUSH, bet_type: 'single' }).design.id, 'sgt-mush');
  assert.equal(pickStreakDesign({ discord_id: MUSH, bet_type: 'parlay', parlay_legs: legs, odds_american: 400 }).design.id, 'sgt-mush');
});

test('SGT. MUSH streak cards at 3 and 5 wins', () => {
  assert.equal(pickStreakDesign({ discord_id: MUSH, bet_type: 'single', win_streak: 3 }).design.id, 'fire-for-effect');
  assert.equal(pickStreakDesign({ discord_id: MUSH, bet_type: 'single', win_streak: 6 }).design.id, 'five-star-general');
});

test('SGT. MUSH is never clowned', () => {
  assert.equal(pickStreakDesign({ discord_id: MUSH, bet_type: 'single', loss_streak: 7, month_net: -20 }).design.id, 'sgt-mush');
});

test('SGT. MUSH parlays over +400 get a long-shot card, fixed per slip', () => {
  const bet = { discord_id: MUSH, bet_type: 'parlay', parlay_legs: legs, odds_american: 1250, slip_number: 'BNU-100', win_streak: 5 };
  const a = pickStreakDesign(bet).design.id;
  assert.ok(MUSH_LONGSHOTS.some(d => d.id === a));
  assert.equal(pickStreakDesign(bet).design.id, a);
});
