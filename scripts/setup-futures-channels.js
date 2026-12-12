// One-time: creates the King's and Community futures boards next to the other open-slips channels.
// Run on the server:  node scripts/setup-futures-channels.js
// Safe to re-run: it reuses channels it already saved.
require('dotenv').config();
const { REST, Routes, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const slips = require('../src/config/slipChannels');

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
const GUILD = process.env.DISCORD_GUILD_ID;

const BOARDS = [
  { key: 'kingFutures', name: '👑┃ᴋɪɴɢs-ꜰᴜᴛᴜʀᴇs', topic: "The King's open futures. Open bets only, closed cards are removed.", after: slips.KING_SLIPS },
  { key: 'communityFutures', name: '👥┃ᴄᴏᴍᴍᴜɴɪᴛʏ-ꜰᴜᴛᴜʀᴇs', topic: 'Community open futures. Open bets only, closed cards are removed.', after: slips.COMMUNITY_SLIPS },
];

(async () => {
  const channels = await rest.get(Routes.guildChannels(GUILD));
  const byId = new Map(channels.map(c => [c.id, c]));
  const parent = byId.get(slips.KING_SLIPS).parent_id;
  const found = {};

  for (const b of BOARDS) {
    const existing = slips[b.key]();
    if (existing && byId.has(existing)) { found[b.key] = existing; console.log(`${b.key}: already exists (${existing})`); continue; }
    const made = await rest.post(Routes.guildChannels(GUILD), { body: {
      name: b.name, type: ChannelType.GuildText, parent_id: parent, topic: b.topic,
      permission_overwrites: [{
        id: GUILD, type: 0,
        allow: String(P.ViewChannel | P.ReadMessageHistory | P.AddReactions | P.UseExternalEmojis),
        deny: String(P.SendMessages | P.SendMessagesInThreads | P.CreatePublicThreads | P.CreatePrivateThreads),
      }],
    } });
    found[b.key] = made.id;
    console.log(`${b.key}: created ${made.name} (${made.id})`);
  }
  slips.saveFuturesChannels(found);

  // Order inside the category: kings, kings-futures, community, community-futures, robot
  const order = [slips.KING_SLIPS, found.kingFutures, slips.COMMUNITY_SLIPS, found.communityFutures, slips.ROBOT_SLIPS];
  const base = Math.min(...[slips.KING_SLIPS, slips.COMMUNITY_SLIPS, slips.ROBOT_SLIPS].map(id => byId.get(id).position));
  await rest.patch(Routes.guildChannels(GUILD), { body: order.map((id, i) => ({ id, position: base + i })) });
  console.log('Ordered:', order.join(', '));
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
