// Puts one look-only channel per board in the BET DESK category (moves existing ones, creates missing ones).
// Run on the server:  node scripts/setup-lines-channels.js
// Safe to re-run: it reuses the category and channels it already saved.
require('dotenv').config();
const { REST, Routes, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const boards = require('../src/config/lineBoards');

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
const GUILD = process.env.DISCORD_GUILD_ID;

const lockedForMembers = [{
  id: GUILD, type: 0,
  allow: String(P.ViewChannel | P.ReadMessageHistory | P.AddReactions | P.UseExternalEmojis),
  deny: String(P.SendMessages | P.SendMessagesInThreads | P.CreatePublicThreads | P.CreatePrivateThreads),
}];

(async () => {
  const existing = await rest.get(Routes.guildChannels(GUILD));
  const byId = new Map(existing.map(c => [c.id, c]));

  const category = byId.get(boards.CATEGORY_ID);
  if (!category) throw new Error('BET DESK category not found');

  const found = {};
  for (const b of boards.BOARDS) {
    const saved = boards.channelId(b.key);
    if (saved && byId.has(saved)) {
      found[b.key] = saved;
      if (byId.get(saved).parent_id !== category.id) { await rest.patch(Routes.channel(saved), { body: { parent_id: category.id, lock_permissions: false } }); console.log(`${b.key}: moved into BET DESK`); }
      else console.log(`${b.key}: exists (${saved})`);
      continue;
    }
    const made = await rest.post(Routes.guildChannels(GUILD), { body: {
      name: b.channel, type: ChannelType.GuildText, parent_id: category.id, topic: boards.TOPIC(b.title), permission_overwrites: lockedForMembers,
    } });
    found[b.key] = made.id;
    console.log(`${b.key}: created ${made.name} (${made.id})`);
  }
  boards.save({ channels: found });
  console.log('saved. The bot posts the first boards about a minute after it next starts.');
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
