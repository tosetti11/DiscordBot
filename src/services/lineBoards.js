// Keeps the lines boards fresh: every 15 minutes, pulls DraftKings lines, works out movement, redraws each board.
const { AttachmentBuilder } = require('discord.js');
const boards = require('../config/lineBoards');
const { fetchGames } = require('./sharpApi');
const { track } = require('./lineMovement');
const { topMoves, record } = require('./lineSignals');
const { render } = require('../utils/lineBoardImage');
const { rankedOnly } = require('./collegeRanks');
const lab = require('./lineLab');

const EVERY_MS = 15 * 60_000;
let running = false;
let timer = null;

/** Edits the board's message in place; posts a fresh one if it was deleted or never existed. */
async function publish(client, board, png) {
  const channelId = boards.channelId(board.key);
  if (!channelId) return false; // not set up yet
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel) return false;

  const payload = { content: boards.CREDIT_LINE, files: [new AttachmentBuilder(png, { name: `${board.key}-lines.png` })] };
  const existing = boards.messageId(board.key);
  if (existing) {
    const message = await channel.messages.fetch(existing).catch(() => null);
    if (message) { await message.edit({ ...payload, attachments: [] }); return true; }
  }
  const sent = await channel.send(payload);
  boards.save({ messages: { [board.key]: sent.id } });
  return true;
}

// Last good pull per board, served to the app so page views never spend the data provider's request limit
const latest = new Map();
const getLatest = () => boards.BOARDS.map(b => ({ key: b.key, title: b.title, moneylineOnly: !!b.moneylineOnly, ...(latest.get(b.key) || { games: [], watch: [], updatedAt: null }) }));

async function refreshBoard(client, board) {
  let games = await fetchGames(board.league, { moneylineOnly: !!board.moneylineOnly });
  lab.archive(board.league, games); // private copy for the owner's Lines Lab (every game, before the board trims the list)
  if (board.rankedOnly) games = await rankedOnly(games); // college: only games with an AP Top 25 team
  track(games);
  const watch = topMoves(games, board.league);
  record(board.key, watch); // remembered quietly so a record can be graded later
  latest.set(board.key, { games: games.slice(0, 40), watch, updatedAt: new Date().toISOString() });
  const png = render({ title: board.title, games, watch, moneylineOnly: !!board.moneylineOnly, limit: board.limit });
  return publish(client, board, png);
}

async function refreshAll(client) {
  if (running) return; // a slow cycle must not overlap the next
  running = true;
  try {
    for (const board of boards.BOARDS) {
      if (!boards.channelId(board.key)) continue;
      try {
        await refreshBoard(client, board);
      } catch (e) {
        // Keep the last good image up rather than blanking the board
        console.error(`[Lines] ${board.key} refresh failed:`, e.message);
      }
    }
  } finally {
    running = false;
  }
}

function start(client) {
  if (timer) return;
  setTimeout(() => refreshAll(client), 60_000);
  timer = setInterval(() => refreshAll(client), EVERY_MS);
  console.log('   📈 Lines boards started (every 15 min)');
}

module.exports = { start, refreshAll, refreshBoard, getLatest };
