// Redraw a bet's card in place: the original post and its mirror, if any.
const { AttachmentBuilder } = require('discord.js');

/**
 * @param {Object} deps - { client, db, render } (render = generateBetCardImage)
 * @param {string} betId
 * @param {Object} [opts] - { closedToo: also redraw a closed ticket, e.g. a lost parlay whose other legs are still being graded }
 * @returns {Promise<number>} How many messages were updated
 */
async function refreshBetCard({ client, db, render }, betId, { closedToo = false } = {}) {
  const bet = await db.getBet(betId);
  if (!bet || (bet.status !== 'open' && !closedToo)) return 0;

  const guild = client.guilds.cache.get(bet.guild_id);
  const member = guild ? await guild.members.fetch(bet.discord_id).catch(() => null) : null;
  const user = await client.users.fetch(bet.discord_id).catch(() => null);
  const displayName = member?.displayName || user?.displayName || bet.discord_id;

  const image = await render(bet, displayName, user?.displayAvatarURL() || '');

  // The open-slips copy only lives while the bet is open: once it closes, the close flow or the slip sweeper deletes it
  const targets = [[bet.channel_id, bet.message_id]];
  if (bet.status === 'open') targets.push([bet.mirror_channel_id, bet.mirror_message_id]);
  let updated = 0;
  for (const [channelId, messageId] of targets) {
    if (!channelId || !messageId) continue;
    try {
      const channel = await client.channels.fetch(channelId);
      const message = await channel.messages.fetch(messageId);
      await message.edit({ files: [new AttachmentBuilder(image, { name: 'bet-card.png' })] });
      updated++;
    } catch (e) {
      console.error(`[CardRefresh] ${bet.slip_number} edit failed:`, e.message);
    }
  }
  return updated;
}

module.exports = { refreshBetCard };
