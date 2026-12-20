/**
 * Safety net for auto-grading: every 30 minutes, look for open bets / parlay legs whose ESPN game is final but
 * which are still open. If one stays open more than 2 hours after we first saw the game final, DM the site owner
 * once so nothing sits unnoticed (usually a prop the grader can't read).
 */
const fs = require('fs');
const path = require('path');
const { supabase } = require('../config/supabase');
const espn = require('./espn');

const OWNER_ID = '1338301556973633577';
const GRACE_MS = 2 * 60 * 60 * 1000;
const EVERY_MS = 30 * 60 * 1000;
const STATE_FILE = path.join(__dirname, '..', '..', 'data', 'stuck-slips.json');

function loadState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } }
function saveState(state) {
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(state)); } catch (e) { console.error('[StuckWatch] save failed:', e.message); }
}

/** Open items that have a tracked game: [{ key, label, sport, gameId }] */
async function openTrackedItems() {
  const items = [];
  const { data: singles } = await supabase.from('bets')
    .select('id, slip_number, sport, espn_game_id, pick, prop_description, player_name')
    .eq('status', 'open').neq('bet_type', 'parlay').not('espn_game_id', 'is', null);
  for (const b of singles || []) {
    items.push({ key: `b:${b.id}`, sport: b.sport, gameId: b.espn_game_id, label: `${b.slip_number}: ${b.player_name ? b.player_name + ' ' : ''}${b.prop_description || b.pick || ''}`.trim() });
  }
  const { data: legs } = await supabase.from('parlay_legs')
    .select('id, leg_number, sport, espn_game_id, pick, prop_description, player_name, bets!inner(slip_number, status)')
    .eq('status', 'open').eq('bets.status', 'open').not('espn_game_id', 'is', null);
  for (const l of legs || []) {
    items.push({ key: `l:${l.id}`, sport: l.sport, gameId: l.espn_game_id, label: `${l.bets.slip_number} leg ${l.leg_number}: ${l.player_name ? l.player_name + ' ' : ''}${l.prop_description || l.pick || ''}`.trim() });
  }
  return items;
}

async function check(client) {
  const state = loadState();
  const now = Date.now();
  const items = await openTrackedItems();
  const live = new Set(items.map(i => i.key));
  const games = new Map();
  const stuck = [];

  for (const it of items) {
    const gk = `${it.sport}:${it.gameId}`;
    if (!games.has(gk)) games.set(gk, await espn.getGameSummary(it.sport, it.gameId).catch(() => null)
      || (it.sport.startsWith('golf') ? null : await espn.findGameById(it.sport, it.gameId).catch(() => null))); // fights and tennis have no summary
    const g = games.get(gk);
    if (!g || g.state !== 'post') { delete state[it.key]; continue; }
    const rec = state[it.key] || (state[it.key] = { seen: now });
    if (!rec.alerted && now - rec.seen > GRACE_MS) stuck.push({ it, rec });
  }
  for (const k of Object.keys(state)) if (!live.has(k)) delete state[k]; // graded or closed since

  if (stuck.length) {
    const lines = stuck.slice(0, 25).map(s => `• ${s.it.label}`);
    const more = stuck.length > 25 ? `\n…and ${stuck.length - 25} more` : '';
    try {
      const owner = await client.users.fetch(OWNER_ID);
      await owner.send(`⚠️ **[STUCK SLIPS]** ${stuck.length} open bet${stuck.length === 1 ? '' : 's'}/leg${stuck.length === 1 ? '' : 's'} whose game has been final for over 2 hours and didn't auto-grade. They probably need to be closed by hand:\n${lines.join('\n')}${more}`);
      for (const s of stuck) s.rec.alerted = now;
    } catch (e) { console.error('[StuckWatch] DM failed:', e.message); }
  }
  saveState(state);
  return stuck.length;
}

function start(client) {
  const run = () => check(client).then(n => n && console.log(`[StuckWatch] ${n} stuck item(s) reported`)).catch(e => console.error('[StuckWatch] check failed:', e.message));
  setTimeout(run, 10 * 60 * 1000);
  setInterval(run, EVERY_MS);
  console.log('   🕵️ Stuck-slip watch started (every 30 min)');
}

module.exports = { start, check };
