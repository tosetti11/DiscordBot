/**
 * Streak & Daily Record Service
 * 
 * - Detects win/loss streaks after bet closings
 * - Posts streak notifications to a designated channel
 * - Posts the King's daily record at 8 AM ET
 * - Posts "if you tailed every bet this month" at noon ET while he's having a great month
 */
const { supabase } = require('../config/supabase');
const { generateStreakCardImage, generateKingRecordImage } = require('../utils/streakCardImage');
const { generateTailKingImage } = require('../utils/tailKingImage');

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
// Daily King's record: his last 10 when it's strong, otherwise the month without the game list
// ─────────────────────────────────────────────────────────────

const COLD_STREAK = 3;   // this many losses in a row and the game list stays off the card
const STRONG_WINS = 7;   // wins in the last 10 that beat showing the month
const MIN_MONTH_BETS = 5; // fewer graded bets than this doesn't say much about a month

const monthOf = (date) => new Date(date).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7);

/** Record and units for graded bets, newest first */
function summarize(bets) {
  const wins = bets.filter(b => b.status === 'win').length;
  const losses = bets.length - wins;
  const net = bets.reduce((sum, b) => sum + (b.status === 'loss' ? -b.units
    : b.units * (b.odds_american >= 0 ? b.odds_american / 100 : 100 / Math.abs(b.odds_american))), 0);
  let run = 0, bestRun = 0;
  for (const b of bets) { run = b.status === 'win' ? run + 1 : 0; bestRun = Math.max(bestRun, run); }
  return { wins, losses, netUnits: parseFloat(net.toFixed(2)), winPct: bets.length ? Math.round((wins / bets.length) * 1000) / 10 : 0, bestRun, bets };
}

/** Lost his latest COLD_STREAK bets (bets newest first) */
function isCold(bets) {
  const firstWin = bets.findIndex(b => b.status === 'win');
  return (firstWin < 0 ? bets.length : firstWin) >= COLD_STREAK;
}

// What counts as a great month for the noon "tail the King" poster
const STUD = { bets: 10, units: 10, winPct: 60 };

/** This month's record if it's worth showing off, or null */
function studMonth(bets, now = new Date()) {
  const record = summarize(bets.filter(b => monthOf(b.closed_at) === monthOf(now)));
  return !isCold(bets) && record.bets.length >= STUD.bets && record.netUnits >= STUD.units && record.winPct >= STUD.winPct ? record : null;
}

/**
 * Choose the morning card from graded bets (wins and losses only, newest first).
 * Every number shown is real: this only picks which stretch to show.
 * @returns {Object|null} { mode: 'last10' | 'month', month?, ...record }, or null to post nothing today
 */
function chooseKingCard(bets, now = new Date()) {
  const last10 = summarize(bets.slice(0, 10));
  const showable = !isCold(bets) && last10.netUnits > 0;
  if (showable && last10.wins >= STRONG_WINS) return { mode: 'last10', ...last10 };

  // This month, or last month while this one is just getting started
  const thisMonth = monthOf(now);
  const [y, m] = thisMonth.split('-').map(Number);
  const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const current = summarize(bets.filter(b => monthOf(b.closed_at) === thisMonth));
  const [month, record] = current.bets.length >= MIN_MONTH_BETS ? [thisMonth, current]
    : [lastMonth, summarize(bets.filter(b => monthOf(b.closed_at) === lastMonth))];
  return record.bets.length >= MIN_MONTH_BETS && record.netUnits > 0 ? { mode: 'month', month, ...record }
    : showable ? { mode: 'last10', ...last10 } : null; // a decent last 10 still beats a losing month
}

/** Wins and losses, newest first */
async function getGradedBets(discordId, guildId) {
  const { data: bets, error } = await supabase
    .from('bets')
    .select('id, status, pick, sport, odds_american, units, bet_type, closed_at, slip_number, parlay_legs(pick)')
    .eq('discord_id', discordId)
    .eq('guild_id', guildId)
    .in('status', ['win', 'loss'])
    .not('closed_at', 'is', null)
    .order('closed_at', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return bets || [];
}

/** Post the "if you tailed every bet this month" poster, only while the month is great. */
async function postTailTheKing(client) {
  try {
    const guild = client.guilds.cache.first(); // Primary guild
    if (!guild) return false;
    const record = studMonth(await getGradedBets(KINGS_USER_ID, guild.id));
    if (!record) {
      console.log('[TailKing] Not a big enough month to show off today, so no post');
      return false;
    }
    const channel = await client.channels.fetch(KINGS_RECORD_CHANNEL_ID);
    const { AttachmentBuilder } = require('discord.js');
    await channel.send({
      content: '@everyone',
      allowedMentions: { parse: ['everyone'] },
      files: [new AttachmentBuilder(await generateTailKingImage(record.netUnits), { name: 'tail-the-king.png' })],
    });
    console.log(`[TailKing] Posted: ${record.wins}-${record.losses}, +${record.netUnits}u this month`);
    return true;
  } catch (err) {
    console.error('[TailKing] Error posting:', err.message);
    return false;
  }
}

/**
 * Post the King's daily record to the designated channel.
 */
async function postDailyKingsRecord(client) {
  try {
    const guild = client.guilds.cache.first(); // Primary guild
    if (!guild) return;

    const record = chooseKingCard(await getGradedBets(KINGS_USER_ID, guild.id));
    if (!record) {
      console.log('[DailyRecord] Nothing good to show for the King today, so no post');
      return;
    }

    let displayName = 'The Gambling King';
    try {
      const member = await guild.members.fetch(KINGS_USER_ID);
      displayName = member.displayName;
    } catch (e) {}

    const imgBuffer = await generateKingRecordImage(displayName, record);
    const { AttachmentBuilder } = require('discord.js');
    const attachment = new AttachmentBuilder(imgBuffer, { name: 'king-record.png' });

    const channel = await client.channels.fetch(KINGS_RECORD_CHANNEL_ID).catch(() => null);
    if (!channel) {
      console.warn('[DailyRecord] Channel not found:', KINGS_RECORD_CHANNEL_ID);
      return;
    }

    const title = record.mode === 'last10' ? `Last ${record.bets.length}` : 'Month';
    await channel.send({
      content: `👑 **Daily Update — ${displayName}'s ${title}**\n📊 **${record.wins}-${record.losses}** | ${record.winPct}% | +${record.netUnits}u`,
      files: [attachment],
    });

    console.log(`[DailyRecord] Posted the King's ${record.mode} record: ${record.wins}-${record.losses}`);
  } catch (err) {
    console.error('[DailyRecord] Error posting record:', err.message);
  }
}

// ─────────────────────────────────────────────────────────────
// Daily 8 AM and noon ET Scheduler
// ─────────────────────────────────────────────────────────────

let lastDailyPostDate = null;
let lastTailPostDate = null;
// ET dates (YYYY-MM-DD) when the noon "Tail the King" poster stays off, because a hand-made post replaces it
const SKIP_TAIL_POST_DATES = ['2026-12-24', '2026-12-31', '2027-01-02'];
// ET dates when the 8 AM record card stays off, because a hand-made post goes up in its place
const SKIP_DAILY_POST_DATES = ['2026-12-31', '2027-01-02'];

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
 * Start the daily record scheduler. Checks every 60s if it's 8 AM or noon ET.
 */
function startDailyRecordScheduler(client) {
  setInterval(() => {
    const { hour, minute, dateKey } = getETComponents();

    // Fire at 8:00 AM ET, once per day
    if (hour === 8 && minute === 0 && lastDailyPostDate !== dateKey) {
      lastDailyPostDate = dateKey;
      if (SKIP_DAILY_POST_DATES.includes(dateKey)) {
        console.log(`[DailyRecord] Skipped on ${dateKey}: a hand-made 8 AM post goes up instead`);
        return;
      }
      postDailyKingsRecord(client).catch(err =>
        console.error('[DailyRecord] Scheduler error:', err.message)
      );
    }
    if (hour === 12 && minute === 0 && lastTailPostDate !== dateKey) {
      lastTailPostDate = dateKey;
      if (SKIP_TAIL_POST_DATES.includes(dateKey)) {
        console.log(`[TailKing] Skipped on ${dateKey}: a hand-made noon post goes up instead`);
        return;
      }
      postTailTheKing(client);
    }
  }, 60_000);

  console.log('   👑 Daily Kings record scheduler started (8 AM ET, plus noon in a great month)');
}

module.exports = {
  getWinStreak,
  checkAndNotifyStreak,
  generateStreakCardImage,
  chooseKingCard,
  studMonth,
  postTailTheKing,
  postDailyKingsRecord,
  startDailyRecordScheduler,
  STREAK_CHANNEL_ID,
  KINGS_USER_ID,
  KINGS_RECORD_CHANNEL_ID,
};
