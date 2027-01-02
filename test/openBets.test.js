// Run: node --test test/
// Every member sees the server's open tickets on Home, but never one posted where they can't read it in Discord.
const test = require('node:test');
const assert = require('node:assert');
const { visibleOpenBets } = require('../src/web/openBets');

const bet = (id, who, channel, mirror = null, status = 'open') => ({ id, discord_id: who, channel_id: channel, mirror_channel_id: mirror, mirror_message_id: mirror ? `m${id}` : null, status });
const canSee = (id) => ['public', 'slips'].includes(id);

test('open tickets: other members\' bets in channels the viewer can read, plus all of their own', () => {
  const bets = [
    bet(1, 'other', 'public'),
    bet(2, 'other', 'private', 'slips'), // posted privately, but its Community Slips copy is readable
    bet(3, 'other', 'private'), // nowhere the viewer can read
    bet(4, 'me', 'private'), // their own always shows
    bet(5, 'other', 'public', null, 'won'), // closed bets never come through this way
  ];
  assert.deepEqual(visibleOpenBets(bets, 'me', canSee).map(b => b.id), [1, 2, 4]);
});

test('open tickets: a copy that was never posted does not count', () => {
  const b = { ...bet(6, 'other', 'private'), mirror_channel_id: 'slips', mirror_message_id: null };
  assert.equal(visibleOpenBets([b], 'me', canSee).length, 0);
});
