// Reads the slips and tails the Royal Court scores.
const { supabase } = require('../config/supabase');
const { computeStandings, seasonOf } = require('../utils/courtRanks');

async function readAll(query) {
  let rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999);
    if (error) throw error;
    rows = rows.concat(data);
    if (data.length < 1000) return rows;
  }
}

async function getStandings(guildId, season = seasonOf(new Date())) {
  const bets = await readAll(() => supabase.from('bets')
    .select('id, discord_id, status, odds_american, created_at, closed_at, is_retro')
    .eq('guild_id', guildId).order('id'));
  const tails = await readAll(() => supabase.from('tailed_bets')
    .select('bet_id, tailer_discord_id, tailed, bets!inner(guild_id)')
    .eq('bets.guild_id', guildId).order('id'));
  return computeStandings({ bets, tails, season });
}

module.exports = { getStandings };
