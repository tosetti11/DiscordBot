// Run: node --test test/
// The slips channels hold open slips only: anything the bot didn't post there is removed, admins and the King included.
const test = require('node:test');
const assert = require('node:assert');
const slips = require('../src/config/slipChannels');
const { inSlips, mustRemove } = require('../src/services/slipGuard');

const BOT = 'bot';
const channel = (id, parentId = null) => ({ id, parentId, isThread: () => !!parentId });
const msg = (ch, author) => ({ channel: ch, author: { id: author } });

test('every slips channel, and threads inside them, count', () => {
  for (const id of [slips.KING_SLIPS, slips.COMMUNITY_SLIPS, slips.ROBOT_SLIPS]) assert.equal(inSlips(channel(id)), true);
  assert.equal(inSlips(channel('thread1', slips.KING_SLIPS)), true);
  assert.equal(inSlips(channel('1465192261628330283')), false); // money printer stays open
  assert.equal(inSlips(null), false);
});

test('anyone\'s message in a slips channel is removed; the bot\'s own slips stay', () => {
  assert.equal(mustRemove(msg(channel(slips.KING_SLIPS), slips.KING_DISCORD_ID), BOT), true); // the King too
  assert.equal(mustRemove(msg(channel(slips.COMMUNITY_SLIPS), '1338301556973633577'), BOT), true); // and the owner
  assert.equal(mustRemove(msg(channel('t', slips.ROBOT_SLIPS), 'someone'), BOT), true); // replies in a thread
  assert.equal(mustRemove(msg(channel(slips.COMMUNITY_SLIPS), BOT), BOT), false);
  assert.equal(mustRemove(msg(channel('1465192261628330283'), 'someone'), BOT), false); // other channels untouched
});
