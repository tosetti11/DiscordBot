// Who may post bets in which channel. Channels not listed here are open to everyone.
// Admins may post anywhere. Checked by the app and by the Discord bet commands.
const KING = '1246525685749649441';
const TBIGGUMS = '1464701160882442271';
const SGT_MUSH = '165675781715001344';

const LOCKED = {
  '1465192261628330283': { name: 'money-printer', people: [KING] },
  '1469162172461613237': { name: 'the-crackhouse', people: [KING, TBIGGUMS] },
  '1586057660334346382': { name: 'sgt-mush', people: [KING, SGT_MUSH] },
};

const ADMIN_ROLES = ['admin', 'the king'];

/** True if a Discord member counts as an admin: the Administrator permission or an admin role. */
function isAdminMember(member) {
  if (!member) return false;
  if (member.permissions?.has?.('Administrator')) return true;
  const names = member.roles?.cache?.map(r => r.name.toLowerCase()) || [];
  return ADMIN_ROLES.some(r => names.includes(r));
}

/** May this person post a bet in this channel? */
function canPostBet(channelId, discordId, isAdmin) {
  const rule = LOCKED[channelId];
  return !rule || !!isAdmin || rule.people.includes(discordId);
}

/** The message shown to someone who isn't allowed. */
function lockedMessage(channelId) {
  const rule = LOCKED[channelId];
  const who = rule?.people.includes(TBIGGUMS) ? 'the King, Tbiggums and admins'
    : rule?.people.includes(SGT_MUSH) ? 'the King, SGT. MUSH and admins' : 'the King and admins';
  return `Only ${who} can post bets in #${rule?.name || 'that channel'}. Pick another channel.`;
}

module.exports = { LOCKED, isAdminMember, canPostBet, lockedMessage };
