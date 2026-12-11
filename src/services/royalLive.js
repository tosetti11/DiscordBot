// Keeps the posted Royal Robot card showing live scores.
const { AttachmentBuilder } = require('discord.js');
const aiPicksDb = require('../database/aiPicks');
const { calculateTotalUnits } = require('./aiPicks');
const { liveLegs } = require('./roboRoyal');
const { parseLegs } = require('../utils/parlayMath');
const { generateAiPickCardImage } = require('../utils/aiPickCardImage');

const drawn = new Map();    // pickId → what the card currently shows
const finished = new Set(); // pickIds with nothing left to update
let busy = false;

async function editCard(client, channelId, messageId, image) {
  if (!channelId || !messageId) return false;
  try {
    const channel = await client.channels.fetch(channelId);
    const message = await channel.messages.fetch(messageId);
    await message.edit({ files: [new AttachmentBuilder(image, { name: 'ai-pick.png' })] });
    return true;
  } catch (err) {
    // The open-slips copy is deleted once the pick closes
    if (err.code !== 10008) console.error(`[Royal Robot] Card edit failed in ${channelId}:`, err.message);
    return false;
  }
}

async function updatePick(client, pick) {
  const legs = await liveLegs(parseLegs(pick));
  if (!legs.length || legs.every(l => l.status === 'pre')) return;

  const closed = pick.status !== 'pending';
  const shows = JSON.stringify([pick.status, pick.odds_american, legs.map(l => [l.status, l.score, l.oppScore, l.clock])]);
  if (drawn.get(pick.id) !== shows) {
    const record = await aiPicksDb.getAiPickRecord(pick.guild_id);
    const streak = await aiPicksDb.getAiPickStreak(pick.guild_id);
    const units = await calculateTotalUnits(pick.guild_id);
    const image = await generateAiPickCardImage(pick, record, streak, units, legs);

    const updated = await editCard(client, pick.channel_id, pick.message_id, image);
    await editCard(client, pick.mirror_channel_id, pick.mirror_message_id, image);
    if (!updated) return; // try again next time
    drawn.set(pick.id, shows);
    console.log(`[Royal Robot] Live card updated (${legs.map(l => `${l.abbr} ${l.status}`).join(', ')})`);
  }
  if (closed && legs.every(l => l.over)) finished.add(pick.id);
}

async function updateRoyalCards(client) {
  if (busy) return;
  busy = true;
  try {
    for (const pick of await aiPicksDb.getRecentRoyalPicks()) {
      if (finished.has(pick.id)) continue;
      await updatePick(client, pick).catch(e => console.error(`[Royal Robot] Live card error for ${pick.id}:`, e.message));
    }
  } finally {
    busy = false;
  }
}

module.exports = { updateRoyalCards };
