/**
 * Streak & Daily Record Service
 * 
 * - Detects win/loss streaks after bet closings
 * - Posts streak notifications to a designated channel
 * - Posts daily "Kings Weekly Record" at 8 AM ET
 */
const { supabase } = require('../config/supabase');
const { generateStreakCardImage, generateWeeklyRecordImage } = require('../utils/streakCardImage');

// ── Config ──
const STREAK_CHANNEL_ID = '1494664726532325507';
const KINGS_USER_ID = '1246525685749649441';
const KINGS_RECORD_CHANNEL_ID = '1465192261628330283';

/**
 * Calculate current win streak for a user.
 * Looks at their most recent closed bets (excluding void/push) and counts
 * consecutive wins from the most recent backward.
 */
async function getWinStreak(discordId, guildId) {
  const { data: bets, error } = await supabase
    .from('bets')
    .select('id, status, slip_number, pick, sport, odds_american, units, bet_type, closed_at, parlay_legs(pick)')
    .eq('discord_id', discordId)
    .eq('guild_id', guildId)
    .in('status', ['win', 'loss'])
    .order('closed_at', { ascending: false })
    .limit(50);

  if (error || !bets?.length) return { streak: 0, bets: [] };

  let streak = 0;
  const streakBets = [];
  for (const bet of bets) {
    if (bet.status === 'win') {
      streak++;
      streakBets.push(bet);
    } else {
      break;
    }
  }

  return { streak, bets: streakBets };
}

/**
 * Check for streak and send notification after a bet is closed as a win.
 * Called from closebet.handleResultButton and the auto-close timer.
 */
async function checkAndNotifyStreak(client, bet, guildId) {
  if (bet.status !== 'win') return;

  try {
    const { streak, bets: streakBets } = await getWinStreak(bet.discord_id, guildId);

    if (streak < 3) return;

    const isHeater = streak >= 5;
    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    let displayName = bet.discord_id;
    if (guild) {
      const member = await guild.members.fetch(bet.discord_id).catch(() => null);
      displayName = member?.displayName || bet.discord_id;
    }

    // Build streak image
    const imgBuffer = await generateStreakCardImage(displayName, streak, streakBets, isHeater, bet.discord_id);
    const { AttachmentBuilder } = require('discord.js');
    const attachment = new AttachmentBuilder(imgBuffer, { name: 'streak-card.png' });

    // Post to streak channel
    const streakChannel = await client.channels.fetch(STREAK_CHANNEL_ID).catch(() => null);
    if (streakChannel) {
      const emoji = isHeater ? '🔥🔥🔥' : '🔥';
      const heaterTag = isHeater ? ' **HEATER ALERT!**' : '';
      await streakChannel.send({
        content: `${emoji} **${displayName}** is on a **${streak}-WIN STREAK**!${heaterTag}`,
        files: [attachment],
      });
    }

    // Notify all users in the guild (via announcement to the streak channel)
    // For heaters (5+), also DM followers
    if (isHeater && guild) {
      try {
        const members = await guild.members.fetch();
        const dmPromises = members
          .filter(m => !m.user.bot && m.id !== bet.discord_id)
          .map(async (m) => {
            try {
              await m.user.send(
                `🔥🔥🔥 **HEATER ALERT** — **${displayName}** is on a **${streak}-WIN STREAK** in **${guild.name}**! They can't be stopped!`
              );
            } catch (e) { /* DMs disabled */ }
          });
        await Promise.allSettled(dmPromises);
      } catch (e) {
        console.warn('[Streak] Could not send heater DMs:', e.message);
      }
    }

    console.log(`[Streak] ${displayName} is on a ${streak}-win streak${isHeater ? ' (HEATER)' : ''}`);
  } catch (err) {
    console.error('[Streak] Error checking streak:', err.message);
  }
}

// ─────────────────────────────────────────────────────────────
// Daily Kings Weekly Record
// ─────────────────────────────────────────────────────────────

/**
 * Get the weekly record for a user (Sunday–Saturday or current rolling 7 days).
 */
async function getWeeklyRecord(discordId, guildId) {
  const now = new Date();
  // Start of this week (Sunday)
  const weekStart = new Date(now);
  const day = weekStart.getDay();
  weekStart.setDate(weekStart.getDate() - day);
  weekStart.setHours(0, 0, 0, 0);

  const { data: bets, error } = await supabase
    .from('bets')
    .select('id, status, pick, sport, odds_american, units, bet_type, closed_at, slip_number, parlay_legs(pick)')
    .eq('discord_id', discordId)
    .eq('guild_id', guildId)
    .in('status', ['win', 'loss', 'push'])
    .gte('closed_at', weekStart.toISOString())
    .order('closed_at', { ascending: true });

  if (error) { console.error('[DailyRecord] Query error:', error.message); return null; }
  if (!bets?.length) return null;

  const wins = bets.filter(b => b.status === 'win').length;
  const losses = bets.filter(b => b.status === 'loss').length;
  const pushes = bets.filter(b => b.status === 'push').length;

  let netUnits = 0;
  for (const b of bets) {
    if (b.status === 'win') {
      netUnits += b.odds_american >= 0
        ? b.units * (b.odds_american / 100)
        : b.units * (100 / Math.abs(b.odds_american));
    } else if (b.status === 'loss') {
      netUnits -= b.units;
    }
  }

  const winPct = (wins + losses) > 0 ? Math.round((wins / (wins + losses)) * 1000) / 10 : 0;

  return { wins, losses, pushes, netUnits: parseFloat(netUnits.toFixed(2)), winPct, bets, weekStart };
}

/**
 * Post the Kings daily record to the designated channel.
 */
async function postDailyKingsRecord(client) {
  try {
    const guild = client.guilds.cache.first(); // Primary guild
    if (!guild) return;

    const record = await getWeeklyRecord(KINGS_USER_ID, guild.id);
    if (!record) {
      console.log('[DailyRecord] No bets this week for the King');
      return;
    }

    let displayName = 'The Gambling King';
    try {
      const member = await guild.members.fetch(KINGS_USER_ID);
      displayName = member.displayName;
    } catch (e) {}

    const imgBuffer = await generateWeeklyRecordImage(displayName, record);
    const { AttachmentBuilder } = require('discord.js');
    const attachment = new AttachmentBuilder(imgBuffer, { name: 'weekly-record.png' });

    const channel = await client.channels.fetch(KINGS_RECORD_CHANNEL_ID).catch(() => null);
    if (!channel) {
      console.warn('[DailyRecord] Channel not found:', KINGS_RECORD_CHANNEL_ID);
      return;
    }

    const netSign = record.netUnits >= 0 ? '+' : '';
    await channel.send({
      content: `👑 **Daily Update — ${displayName}'s Weekly Record**\n📊 **${record.wins}-${record.losses}** | ${record.winPct}% | ${netSign}${record.netUnits}u`,
      files: [attachment],
    });

    console.log(`[DailyRecord] Posted Kings weekly record: ${record.wins}-${record.losses}`);
  } catch (err) {
    console.error('[DailyRecord] Error posting record:', err.message);
  }
}

// ─────────────────────────────────────────────────────────────
// Daily 8 AM ET Scheduler
// ─────────────────────────────────────────────────────────────

let lastDailyPostDate = null;

/**
 * Get current hour/minute in America/New_York using reliable Intl API.
 * Works correctly on UTC servers.
 */
function getETComponents() {
  const now = new Date();
  // Use Intl.DateTimeFormat to get reliable ET components (handles DST)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric', minute: 'numeric', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);

  const get = type => parts.find(p => p.type === type)?.value;
  return {
    hour: parseInt(get('hour'), 10),
    minute: parseInt(get('minute'), 10),
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

/**
 * Start the daily record scheduler. Checks every 60s if it's 8 AM ET.
 */
function startDailyRecordScheduler(client) {
  setInterval(() => {
    const { hour, minute, dateKey } = getETComponents();

    // Fire at 8:00 AM ET, once per day
    if (hour === 8 && minute === 0 && lastDailyPostDate !== dateKey) {
      lastDailyPostDate = dateKey;
      postDailyKingsRecord(client).catch(err =>
        console.error('[DailyRecord] Scheduler error:', err.message)
      );
    }
  }, 60_000);

  console.log('   👑 Daily Kings record scheduler started (8 AM ET)');
}

module.exports = {
  getWinStreak,
  checkAndNotifyStreak,
  generateStreakCardImage,
  getWeeklyRecord,
  generateWeeklyRecordImage,
  postDailyKingsRecord,
  startDailyRecordScheduler,
  STREAK_CHANNEL_ID,
  KINGS_USER_ID,
  KINGS_RECORD_CHANNEL_ID,
};
