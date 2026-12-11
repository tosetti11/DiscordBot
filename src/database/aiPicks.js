/**
 * AI Picks Database Module
 * Manages the ai_picks and ai_pick_tails tables.
 */
const { supabase } = require('../config/supabase');

async function createAiPick(pickData) {
  const { data, error } = await supabase
    .from('ai_picks')
    .insert(pickData)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function getAiPick(pickId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('id', pickId)
    .single();
  if (error) throw error;
  return data;
}

async function getPendingAiPicks() {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function closeAiPick(pickId, status, resultNote, finalScore) {
  const { data, error } = await supabase
    .from('ai_picks')
    .update({
      status,
      result_note: resultNote || null,
      final_score: finalScore || null,
      closed_at: new Date().toISOString(),
    })
    .eq('id', pickId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateAiPickMessage(pickId, messageId) {
  const { error } = await supabase
    .from('ai_picks')
    .update({ message_id: messageId })
    .eq('id', pickId);
  if (error) throw error;
}

async function updateAiPickMirrorMessage(pickId, mirrorMessageId, mirrorChannelId) {
  const { error } = await supabase
    .from('ai_picks')
    .update({ mirror_message_id: mirrorMessageId, mirror_channel_id: mirrorChannelId })
    .eq('id', pickId);
  if (error) throw error;
}

async function updateAiPickTailCount(pickId, tailCount, fadeCount) {
  const { error } = await supabase
    .from('ai_picks')
    .update({ tail_count: tailCount, fade_count: fadeCount })
    .eq('id', pickId);
  if (error) throw error;
}

async function updateAiPickEspnId(pickId, espnGameId) {
  const { error } = await supabase
    .from('ai_picks')
    .update({ espn_game_id: espnGameId })
    .eq('id', pickId);
  if (error) throw error;
}

// Parlay leg results live in prop_description; odds change only if a leg is voided
async function updateAiPickLegs(pickId, legsJson, newOdds) {
  const { error } = await supabase
    .from('ai_picks')
    .update({ prop_description: legsJson, ...(newOdds ? { odds_american: newOdds } : {}) })
    .eq('id', pickId);
  if (error) throw error;
}

async function getAiPickRecord(guildId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('status')
    .eq('guild_id', guildId)
    .in('status', ['win', 'loss', 'push'])
    .eq('pick_type', 'robo_royal');
  if (error) throw error;
  const record = { wins: 0, losses: 0, pushes: 0 };
  for (const p of (data || [])) {
    if (p.status === 'win') record.wins++;
    else if (p.status === 'loss') record.losses++;
    else if (p.status === 'push') record.pushes++;
  }
  return record;
}

async function getAiPickFullRecord(guildId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .in('status', ['win', 'loss', 'push'])
    .eq('pick_type', 'robo_royal')
    .order('pick_date', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getAiPickStreak(guildId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('status')
    .eq('guild_id', guildId)
    .in('status', ['win', 'loss'])
    .eq('pick_type', 'robo_royal')
    .order('pick_date', { ascending: false })
    .limit(50);
  if (error) throw error;
  if (!data || data.length === 0) return 0;
  const first = data[0].status;
  let streak = 0;
  for (const p of data) {
    if (p.status === first) streak++;
    else break;
  }
  return first === 'win' ? streak : -streak;
}

async function getAiPicksByMonth(guildId, year, month) {
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const endMonth = month === 12 ? 1 : month + 1;
  const endYear = month === 12 ? year + 1 : year;
  const end = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;
  
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .gte('pick_date', start)
    .lt('pick_date', end)
    .order('pick_date', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getAllAiPicks(guildId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .order('pick_date', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getTodaysAiPick(guildId) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .eq('pick_date', today)
    .eq('pick_type', 'robo_royal')
    .limit(1)
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  return data || null;
}

// Tail/Fade per-user tracking
async function getUserTailFade(pickId, discordId) {
  const { data, error } = await supabase
    .from('ai_pick_tails')
    .select('*')
    .eq('pick_id', pickId)
    .eq('discord_id', discordId)
    .limit(1)
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  return data || null;
}

async function recordTailFade(pickId, discordId, action, units = 1) {
  const { data, error } = await supabase
    .from('ai_pick_tails')
    .upsert({ pick_id: pickId, discord_id: discordId, action, units }, { onConflict: 'pick_id,discord_id' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function removeTailFade(pickId, discordId) {
  const { error } = await supabase
    .from('ai_pick_tails')
    .delete()
    .eq('pick_id', pickId)
    .eq('discord_id', discordId);
  if (error) throw error;
}

async function getTailFadeCounts(pickId) {
  const { data, error } = await supabase
    .from('ai_pick_tails')
    .select('discord_id, action, units')
    .eq('pick_id', pickId);
  if (error) throw error;
  let tails = 0, fades = 0, totalUnits = 0;
  const tailUsers = [];
  const fadeUsers = [];
  for (const r of (data || [])) {
    if (r.action === 'tail') {
      tails++;
      totalUnits += Number(r.units) || 0;
      tailUsers.push({ discordId: r.discord_id, units: Number(r.units) || 1 });
    } else {
      fades++;
      fadeUsers.push({ discordId: r.discord_id });
    }
  }
  return { tails, fades, totalUnits, tailUsers, fadeUsers };
}

async function getTailsForPicks(pickIds) {
  const { data, error } = await supabase
    .from('ai_pick_tails')
    .select('discord_id, pick_id, action, units')
    .in('pick_id', pickIds);
  if (error) throw error;
  return data || [];
}

async function getTailLeaderboard(guildId) {
  // Get all picks for this guild that are closed
  const { data: picks, error: pickErr } = await supabase
    .from('ai_picks')
    .select('id, status')
    .eq('guild_id', guildId)
    .eq('pick_type', 'robo_royal')
    .in('status', ['win', 'loss', 'push']);
  if (pickErr) throw pickErr;
  if (!picks || picks.length === 0) return [];

  const pickMap = {};
  for (const p of picks) pickMap[p.id] = p.status;
  const pickIds = picks.map(p => p.id);

  // Get all tail/fade actions for these picks
  const { data: actions, error: actErr } = await supabase
    .from('ai_pick_tails')
    .select('discord_id, pick_id, action')
    .in('pick_id', pickIds);
  if (actErr) throw actErr;

  // Calculate per-user stats
  const userStats = {};
  for (const a of (actions || [])) {
    if (!userStats[a.discord_id]) {
      userStats[a.discord_id] = { discordId: a.discord_id, correct: 0, wrong: 0, total: 0 };
    }
    const result = pickMap[a.pick_id];
    if (result === 'push') continue;
    userStats[a.discord_id].total++;
    const userPickedRight = (a.action === 'tail' && result === 'win') || (a.action === 'fade' && result === 'loss');
    if (userPickedRight) userStats[a.discord_id].correct++;
    else userStats[a.discord_id].wrong++;
  }

  return Object.values(userStats)
    .filter(u => u.total >= 3)
    .sort((a, b) => (b.correct / b.total) - (a.correct / a.total) || b.total - a.total);
}

async function getMonthlyRecap(guildId, year, month) {
  const picks = (await getAiPicksByMonth(guildId, year, month)).filter(p => p.pick_type === 'robo_royal');
  const record = { wins: 0, losses: 0, pushes: 0, units: 0 };
  let bestPick = null, worstPick = null;
  const sportBreakdown = {};
  let streak = 0, maxStreak = 0, currentStreakType = null;

  for (const p of picks.slice().reverse()) {
    if (p.status === 'win') {
      record.wins++;
      const payout = p.odds_american > 0 ? p.odds_american / 100 : 100 / Math.abs(p.odds_american);
      record.units += payout;
      if (!bestPick || payout > (bestPick._payout || 0)) { bestPick = p; bestPick._payout = payout; }
    } else if (p.status === 'loss') {
      record.losses++;
      record.units -= 1;
      if (!worstPick) worstPick = p;
    } else if (p.status === 'push') {
      record.pushes++;
    }

    // Sport breakdown
    sportBreakdown[p.sport] = sportBreakdown[p.sport] || { wins: 0, losses: 0 };
    if (p.status === 'win') sportBreakdown[p.sport].wins++;
    if (p.status === 'loss') sportBreakdown[p.sport].losses++;

    // Streak tracking
    if (p.status === 'win' || p.status === 'loss') {
      if (p.status === currentStreakType) streak++;
      else { streak = 1; currentStreakType = p.status; }
      if (currentStreakType === 'win' && streak > maxStreak) maxStreak = streak;
    }
  }

  return { record, bestPick, worstPick, sportBreakdown, maxStreak, picks };
}

// ── Golf-specific queries ──

async function getTodaysGolfPicks(guildId) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .eq('pick_type', 'golf_matchup')
    .eq('pick_date', today)
    .order('confidence', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getPendingGolfPicks() {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('pick_type', 'golf_matchup')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getGolfRecord(guildId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('status')
    .eq('guild_id', guildId)
    .eq('pick_type', 'golf_matchup')
    .in('status', ['win', 'loss', 'push']);
  if (error) throw error;
  const record = { wins: 0, losses: 0, pushes: 0 };
  for (const p of (data || [])) {
    if (p.status === 'win') record.wins++;
    else if (p.status === 'loss') record.losses++;
    else if (p.status === 'push') record.pushes++;
  }
  return record;
}

async function getGolfRoundRecord(guildId) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('status')
    .eq('guild_id', guildId)
    .eq('pick_type', 'golf_round')
    .in('status', ['win', 'loss', 'push']);
  if (error) throw error;
  const record = { wins: 0, losses: 0, pushes: 0 };
  for (const p of (data || [])) {
    if (p.status === 'win') record.wins++;
    else if (p.status === 'loss') record.losses++;
    else if (p.status === 'push') record.pushes++;
  }
  return record;
}

async function getGolfRoundHistory() {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('id, pick, status, tournament_name, round_number, pick_date, confidence, odds_american, player_name')
    .eq('pick_type', 'golf_round')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getGolfPicksByDate(guildId, dateStr) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .eq('pick_type', 'golf_matchup')
    .eq('pick_date', dateStr)
    .order('confidence', { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getGolfPicksSince(guildId, dateStr) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('guild_id', guildId)
    .eq('pick_type', 'golf_matchup')
    .gte('pick_date', dateStr)
    .order('pick_date', { ascending: true });
  if (error) throw error;
  return data || [];
}

// Posted Royal Robots new enough that their games may still be playing (open or closed)
async function getRecentRoyalPicks(hours = 36) {
  const { data, error } = await supabase
    .from('ai_picks')
    .select('*')
    .eq('pick_type', 'robo_royal')
    .not('message_id', 'is', null)
    .gte('created_at', new Date(Date.now() - hours * 60 * 60_000).toISOString());
  if (error) throw error;
  return data || [];
}

module.exports = {
  getTailsForPicks,
  getRecentRoyalPicks,
  createAiPick,
  getAiPick,
  getPendingAiPicks,
  closeAiPick,
  updateAiPickMessage,
  updateAiPickMirrorMessage,
  updateAiPickTailCount,
  updateAiPickEspnId,
  updateAiPickLegs,
  getAiPickRecord,
  getAiPickFullRecord,
  getAiPickStreak,
  getAiPicksByMonth,
  getAllAiPicks,
  getTodaysAiPick,
  getUserTailFade,
  recordTailFade,
  removeTailFade,
  getTailFadeCounts,
  getTailLeaderboard,
  getMonthlyRecap,
  // Golf-specific
  getTodaysGolfPicks,
  getPendingGolfPicks,
  getGolfRecord,
  getGolfRoundRecord,
  getGolfRoundHistory,
  getGolfPicksByDate,
  getGolfPicksSince,
};
