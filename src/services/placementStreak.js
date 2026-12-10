/**
 * Winning or losing streak a bettor was on when a slip was placed.
 *
 * Counting only results that were in before the slip was created means a slip
 * keeps the same look every time it is redrawn, with nothing extra stored.
 */
const { supabase } = require('../config/supabase');

const LOOKBACK = 50;

// results are newest first; only one of wins/losses can be above zero
function countStreak(results) {
  const side = results[0]?.status;
  const end = results.findIndex((r) => r.status !== side);
  const length = end === -1 ? results.length : end;
  return { wins: side === 'win' ? length : 0, losses: side === 'loss' ? length : 0 };
}

async function getStreakAtPlacement(bet) {
  // Retro slips are logged after the fact, so there was no streak to be on
  if (!bet.discord_id || !bet.guild_id || !bet.created_at || bet.is_retro) return countStreak([]);

  const { data, error } = await supabase
    .from('bets')
    .select('id, status')
    .eq('discord_id', bet.discord_id)
    .eq('guild_id', bet.guild_id)
    // Push, void and cash out neither extend nor break a streak
    .in('status', ['win', 'loss'])
    .lte('closed_at', bet.created_at)
    .order('closed_at', { ascending: false })
    .limit(LOOKBACK);

  if (error) throw error;
  const results = data || [];
  const { wins, losses } = countStreak(results);
  // The result that started the streak, so each new streak shuffles the designs afresh
  return { wins, losses, seed: results[(wins || losses) - 1]?.id || null };
}

module.exports = { getStreakAtPlacement, countStreak };
