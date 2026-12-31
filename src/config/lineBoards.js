// The lines boards: one look-only channel per board, each holding one message the bot edits in place.
// Channel and message ids are saved in data/line-boards.json (written by scripts/setup-lines-channels.js and the refresher).
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'line-boards.json');

// To add a board, add a line here and re-run scripts/setup-lines-channels.js
const BOARDS = [
  { key: 'nfl', league: 'nfl', title: 'NFL Lines', channel: '🏈┃nfl-lines', limit: 16 },
  { key: 'nba', league: 'nba', title: 'NBA Lines', channel: '🏀┃nba-lines', limit: 14 },
  { key: 'nhl', league: 'nhl', title: 'NHL Lines', channel: '🏒┃nhl-lines', limit: 14 },
  { key: 'fights', league: 'ufc', title: 'Fight Lines', channel: '🥊┃fight-lines', limit: 12, moneylineOnly: true },
  { key: 'ncaab', league: 'ncaab', title: 'Ranked College Hoops', channel: '🎓┃ranked-hoops-lines', limit: 14, rankedOnly: true },
];

// The boards live in the existing LINES category, just below BET DESK
const CATEGORY_ID = '1581977900620583083';
// The credit SharpAPI's terms require wherever their data is shown. The free plan also needs members to see the odds are delayed.
const CREDIT_LINE = 'Data provided by [SharpAPI](https://sharpapi.io). Odds are delayed and refresh every 15 minutes.';
const TOPIC = (title) => `${title} from DraftKings and FanDuel. Odds are delayed and refresh every 15 minutes. Data provided by SharpAPI (sharpapi.io). Informational only, 21+.`;

function read() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { channels: {}, messages: {} }; }
}
function write(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
}

const channelId = (key) => read().channels?.[key] || null;
const messageId = (key) => read().messages?.[key] || null;
function save(patch) {
  const s = read();
  write({ channels: { ...s.channels, ...(patch.channels || {}) }, messages: { ...s.messages, ...(patch.messages || {}) } });
}

module.exports = { BOARDS, CATEGORY_ID, CREDIT_LINE, TOPIC, channelId, messageId, save };
