// Royal Court announcements: rank-ups and the month-end crowning.
const { AttachmentBuilder } = require('discord.js');
const { RANKS, TITLES, seasonOf } = require('../utils/courtRanks');
const { generateRankUpCard, generateCrowningCard, seasonInfo } = require('../utils/courtCards');
const { getStandings } = require('./courtData');

const COURT_CHANNEL_ID = '1494664726532325507'; // #gambling-talk

// The channel history is the record of what has been announced
async function alreadySaid(channel, marker) {
  const recent = await channel.messages.fetch({ limit: 100 });
  return recent.some(m => m.author.id === channel.client.user.id && m.content.includes(marker));
}

async function announceRankUp(guild, member, { from, to, points, season }) {
  const channel = await guild.channels.fetch(COURT_CHANNEL_ID);
  const info = seasonInfo(season);
  const line = `<@${member.id}> is ${to === 'hand' ? 'now **Hand of the King**' : `now a **${RANKS[to].name}**`} (${info.name} ${info.year} court)`;
  if (await alreadySaid(channel, line)) return;
  const image = await generateRankUpCard({ name: member.displayName, from, to, points });
  await channel.send({
    content: `${RANKS[to].emoji} ${line}`,
    files: [new AttachmentBuilder(image, { name: 'rank-up.png' })],
    allowedMentions: { users: [] },
  });
}

/** On the 1st (after 9 AM ET), post last month's final standings once. */
async function postCrowningIfDue(guild, now = new Date()) {
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  if (et.getDate() !== 1 || et.getHours() < 9) return;
  const season = seasonOf(new Date(now.getTime() - 2 * 24 * 60 * 60_000));
  const channel = await guild.channels.fetch(COURT_CHANNEL_ID);
  const info = seasonInfo(season);
  const marker = `Royal Court: ${info.name} ${info.year} is closed`;
  if (await alreadySaid(channel, marker)) return;

  const { ladder } = await getStandings(guild.id, season);
  const top = ladder.filter(p => p.points > 0).slice(0, 4);
  if (!top.length) return;
  const nameOf = async (id) => (await guild.members.fetch(id).catch(() => null))?.displayName || 'Former member';
  const rows = await Promise.all(top.map(async p => ({ name: await nameOf(p.id), rank: p.rank, points: p.points })));
  const jester = ladder.find(p => p.titles.includes('jester'));
  const image = await generateCrowningCard({ season, rows, jester: jester ? await nameOf(jester.id) : null });
  await channel.send({
    content: `👑 **${marker}**\nCongratulations <@${top[0].id}>${jester ? `\n${TITLES.jester.emoji} Court Jester: <@${jester.id}>` : ''}`,
    files: [new AttachmentBuilder(image, { name: 'royal-court.png' })],
    allowedMentions: { users: [top[0].id] },
  });
  console.log(`[Court] Posted crowning for ${season}`);
}

module.exports = { announceRankUp, postCrowningIfDue };
