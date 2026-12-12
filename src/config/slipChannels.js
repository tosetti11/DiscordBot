// The "open slips" channels: look-only boards that hold OPEN bets and nothing else.
// Futures get their own boards so a months-long bet doesn't sit in the daily list.
const fs = require('fs');
const path = require('path');

const KING_DISCORD_ID = '1246525685749649441';

const KING_SLIPS = '1477318450618695692';
const COMMUNITY_SLIPS = '1477318238273802480';
const ROBOT_SLIPS = '1485903920906895370';

// The two futures channels are created by scripts/setup-futures-channels.js, which saves their IDs here
const FILE = path.join(__dirname, '..', '..', 'data', 'slip-channels.json');
function saved() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; }
}

const kingFutures = () => process.env.KING_FUTURES_CHANNEL_ID || saved().kingFutures || null;
const communityFutures = () => process.env.COMMUNITY_FUTURES_CHANNEL_ID || saved().communityFutures || null;

/** Every channel that must only hold open slips. */
const allSlipChannels = () => [KING_SLIPS, COMMUNITY_SLIPS, ROBOT_SLIPS, kingFutures(), communityFutures()].filter(Boolean);

/** Where a bet's open-slip card belongs. Falls back to the regular board until the futures channels exist. */
function boardFor(discordId, isFutures) {
  const isKing = discordId === KING_DISCORD_ID;
  if (isFutures) return (isKing ? kingFutures() : communityFutures()) || (isKing ? KING_SLIPS : COMMUNITY_SLIPS);
  return isKing ? KING_SLIPS : COMMUNITY_SLIPS;
}

function saveFuturesChannels({ kingFutures: k, communityFutures: c }) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ ...saved(), ...(k ? { kingFutures: k } : {}), ...(c ? { communityFutures: c } : {}) }, null, 2));
}

module.exports = { KING_DISCORD_ID, KING_SLIPS, COMMUNITY_SLIPS, ROBOT_SLIPS, kingFutures, communityFutures, allSlipChannels, boardFor, saveFuturesChannels };
