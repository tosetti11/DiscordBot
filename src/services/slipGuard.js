// The open-slips channels hold open slips and nothing else: no comments, replies, threads or commands, from anyone.
// Discord lets admins and the server owner past any channel setting, so the bot removes anything in these channels
// that it didn't post itself, the moment it arrives. Reactions are fine: they don't hide who has what.
const slips = require('../config/slipChannels');

const NO_COMMANDS = 'The slips channels only hold open slips. Run this in another channel.';

/** True for a slips channel, or a thread inside one. */
function inSlips(channel) {
  if (!channel) return false;
  const ids = slips.allSlipChannels();
  return ids.includes(channel.id) || (!!channel.parentId && channel.isThread?.() === true && ids.includes(channel.parentId));
}

/** A message the bot must remove: in a slips channel, and not the bot's own. */
const mustRemove = (message, botId) => inSlips(message.channel) && message.author?.id !== botId;

const gone = (e) => e?.code === 10008 || e?.code === 10003; // already deleted

function start(client) {
  client.on('messageCreate', async (m) => {
    if (!mustRemove(m, client.user.id)) return;
    try { await m.delete(); } catch (e) { if (!gone(e)) console.error('[SlipGuard] Could not remove a message:', e.message); }
  });
  client.on('threadCreate', async (t) => {
    if (!slips.allSlipChannels().includes(t.parentId) || t.ownerId === client.user.id) return;
    try { await t.delete(); } catch (e) { if (!gone(e)) console.error('[SlipGuard] Could not remove a thread:', e.message); }
  });
  console.log('   🔒 Slip guard on: only the bot posts in the slips channels');
}

module.exports = { start, inSlips, mustRemove, NO_COMMANDS };
