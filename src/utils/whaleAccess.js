// Who may post Whale Dick bets. By account, not by role, so role changes never open it up.
const WHALE_USER_IDS = new Set([
  '1246525685749649441', // Gambling king
  '1464701160882442271', // Tbiggums
  '1338301556973633577', // TheServerBookie
]);

const canWhale = (discordId) => WHALE_USER_IDS.has(discordId);
const WHALE_DENIED = 'Only Gambling king, Tbiggums and TheServerBookie can place Whale Dick bets.';

module.exports = { canWhale, WHALE_DENIED };
