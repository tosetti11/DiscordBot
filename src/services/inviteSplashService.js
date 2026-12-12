/**
 * Keeps the server's invite splash up to date with the King's real numbers.
 * Renders src/utils/inviteSplash.js from live data and PATCHes the guild once a day (8:05 AM ET).
 */
const { Routes } = require('discord.js');
const { supabase } = require('../config/supabase');
const { render } = require('../utils/inviteSplash');

const KINGS_USER_ID = '1246525685749649441';
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1465176016828895456';

const unitsOf = (b) => {
  const u = parseFloat(b.units) || 0;
  if (b.status === 'win') return b.odds_american >= 0 ? u * (b.odds_american / 100) : u * (100 / Math.abs(b.odds_american));
  if (b.status === 'loss') return -u;
  if (b.status === 'cashout' && b.cash_out_amount != null) return parseFloat(b.cash_out_amount) - u;
  return 0;
};

function short(b) {
  if (b.bet_type === 'parlay') return 'PARLAY';
  const t = (b.pick || b.prop_description || b.team_a || '').toString().replace(/\s+/g, ' ').toUpperCase().trim();
  return t.length > 22 ? `${t.slice(0, 21).trim()}…` : t;
}

async function gatherData() {
  const { data: bets, error } = await supabase
    .from('bets')
    .select('status, units, odds_american, cash_out_amount, bet_type, pick, prop_description, team_a, closed_at')
    .eq('discord_id', KINGS_USER_ID)
    .eq('guild_id', GUILD_ID)
    .in('status', ['win', 'loss', 'push', 'cashout'])
    .order('closed_at', { ascending: true })
    .limit(5000);
  if (error) throw error;
  if (!bets?.length) return {};

  const wins = bets.filter(b => b.status === 'win').length;
  const losses = bets.filter(b => b.status === 'loss').length;
  let total = 0;
  const cum = [0];
  for (const b of bets) { total += unitsOf(b); cum.push(total); }
  // Downsample the running total to ~28 points
  const N = 28, curve = [];
  for (let i = 0; i < N; i++) curve.push(cum[Math.round(i / (N - 1) * (cum.length - 1))]);

  // Current streak (pushes skipped)
  const decided = bets.filter(b => b.status === 'win' || b.status === 'loss');
  let streak = 0;
  const last = decided[decided.length - 1]?.status;
  for (let i = decided.length - 1; i >= 0 && decided[i].status === last; i--) streak++;

  const ticker = bets.slice(-8).reverse().filter(b => b.status === 'win' || b.status === 'loss')
    .map(b => `${short(b)}  ${b.status === 'win' ? 'WIN' : 'LOSS'}`);

  return {
    net: `${total >= 0 ? '+' : '-'}${Math.abs(total).toFixed(1)}u`,
    winPct: `${wins + losses ? ((wins / (wins + losses)) * 100).toFixed(1) : '0.0'}%`,
    record: `${wins}-${losses}`,
    streak: streak ? `${last === 'win' ? 'W' : 'L'}${streak}` : '-',
    curve,
    ticker,
  };
}

async function updateInviteSplash(rest) {
  const data = await gatherData();
  const png = render(data, false);
  await rest.patch(Routes.guild(GUILD_ID), { body: { splash: `data:image/png;base64,${png.toString('base64')}` } });
  console.log(`[InviteSplash] Updated (${data.net || 'no data'}, ${data.record || '-'})`);
  return data;
}

function etNow() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => parts.find(p => p.type === t)?.value;
  return { hour: parseInt(g('hour'), 10) % 24, minute: parseInt(g('minute'), 10), key: `${g('year')}-${g('month')}-${g('day')}` };
}

let lastKey = null;
function start(client) {
  setInterval(() => {
    const { hour, minute, key } = etNow();
    if (hour === 8 && minute === 5 && lastKey !== key) {
      lastKey = key;
      updateInviteSplash(client.rest).catch(e => console.error('[InviteSplash] Update failed:', e.message));
    }
  }, 60_000);
  console.log('   🖼️ Invite splash refresher started (8:05 AM ET)');
}

module.exports = { start, updateInviteSplash, gatherData };
