/**
 * Winning or losing streak a bettor was on when a slip was placed.
 *
 * Counting only results that were in before the slip was created means a slip
 * keeps the same look every time it is redrawn, with nothing extra stored.
 */
const { supabase } = require('../config/supabase');

const LOOKBACK = 50;
const CLOWN_LOOKUP = 3; // only a clown-length losing streak needs the month's net checked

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
  const monthNet = losses >= CLOWN_LOOKUP ? await getMonthNet(bet).catch(() => 0) : 0;
  // The result that started the streak, so each new streak shuffles the designs afresh
  return { wins, losses, monthNet, seed: results[(wins || losses) - 1]?.id || null };
}

// Units won or lost on the calendar month (Eastern) the slip was placed in, counting only results already in
async function getMonthNet(bet) {
  const placed = new Date(bet.created_at);
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' })
    .format(placed).split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, 5)).toISOString();

  const { data, error } = await supabase
    .from('bets')
    .select('status, units, odds_american, cash_out_amount')
    .eq('discord_id', bet.discord_id)
    .eq('guild_id', bet.guild_id)
    .in('status', ['win', 'loss', 'cashout'])
    .gte('closed_at', start)
    .lte('closed_at', bet.created_at);
  if (error) throw error;

  let net = 0;
  for (const b of data || []) {
    const units = parseFloat(b.units) || 0;
    if (b.status === 'loss') net -= units;
    else if (b.status === 'cashout') net += (parseFloat(b.cash_out_amount) || 0) - units;
    else net += b.odds_american >= 0 ? units * (b.odds_american / 100) : units * (100 / Math.abs(b.odds_american));
  }
  return Math.round(net * 100) / 100;
}

module.exports = { getStreakAtPlacement, getMonthNet, countStreak };
