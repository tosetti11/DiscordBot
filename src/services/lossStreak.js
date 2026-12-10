/**
 * Losing streak a bettor was on when a slip was placed.
 *
 * Counting only results that were in before the slip was created means a slip
 * keeps the same look every time it is redrawn, with nothing extra stored.
 */
const { supabase } = require('../config/supabase');

const LOOKBACK = 50;

// Consecutive losses from the most recent result backward
function countLosses(results) {
  const firstWin = results.findIndex((r) => r.status !== 'loss');
  return firstWin === -1 ? results.length : firstWin;
}

async function getLossStreakAtPlacement(bet) {
  // Retro slips are logged after the fact, so there was no streak to be on
  if (!bet.discord_id || !bet.guild_id || !bet.created_at || bet.is_retro) return 0;

  const { data, error } = await supabase
    .from('bets')
    .select('status')
    .eq('discord_id', bet.discord_id)
    .eq('guild_id', bet.guild_id)
    // Push, void and cash out neither extend nor break a streak
    .in('status', ['win', 'loss'])
    .lte('closed_at', bet.created_at)
    .order('closed_at', { ascending: false })
    .limit(LOOKBACK);

  if (error) throw error;
  return countLosses(data || []);
}

module.exports = { getLossStreakAtPlacement, countLosses };
