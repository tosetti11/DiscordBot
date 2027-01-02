const test = require('node:test');
const assert = require('node:assert');
const { refreshBetCard } = require('../src/services/betCardRefresh');

// A fake Discord client that records which messages were edited
function fakeClient() {
  const edited = [];
  const client = {
    guilds: { cache: { get: () => null } },
    users: { fetch: async () => null },
    channels: {
      fetch: async (channelId) => ({
        messages: { fetch: async (messageId) => ({ edit: async () => { edited.push(`${channelId}/${messageId}`); } }) },
      }),
    },
  };
  return { client, edited };
}

const bet = (status) => ({
  id: 'b1', slip_number: 'SGT-048', status, guild_id: 'g', discord_id: 'u',
  channel_id: 'main', message_id: 'm1', mirror_channel_id: 'slips', mirror_message_id: 'm2',
});
const render = async () => Buffer.from('png');

test('an open bet redraws its card and its open-slips copy', async () => {
  const { client, edited } = fakeClient();
  const n = await refreshBetCard({ client, db: { getBet: async () => bet('open') }, render }, 'b1');
  assert.strictEqual(n, 2);
  assert.deepStrictEqual(edited, ['main/m1', 'slips/m2']);
});

test('a lost parlay redraws only its own card: its open-slips copy was deleted when it closed', async () => {
  const { client, edited } = fakeClient();
  const n = await refreshBetCard({ client, db: { getBet: async () => bet('loss') }, render }, 'b1', { closedToo: true });
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(edited, ['main/m1']);
});

test('a closed bet is left alone unless asked', async () => {
  const { client, edited } = fakeClient();
  const n = await refreshBetCard({ client, db: { getBet: async () => bet('loss') }, render }, 'b1');
  assert.strictEqual(n, 0);
  assert.deepStrictEqual(edited, []);
});
