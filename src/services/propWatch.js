/**
 * Tells the site owner, and only the owner, when a bet isn't going to track right.
 * Every 5 minutes it looks at every open bet and parlay leg, however it was placed or edited:
 *  - before the game: is it linked to a game, can the grader read it, is the player on either team?
 *  - during and after: is the stat coming through, and does it agree with the player's own stat line?
 * Each problem is sent once. A bettor never sees any of this.
 */
const fs = require('fs');
const path = require('path');
const espn = require('./espn');
const { getLivePropStat, isPlayerProp, checkPlayerName } = require('./propStat');
const { trackingStatus } = require('../utils/trackingStatus');

const OWNER_ID = '1338301556973633577';
const EVERY_MS = 5 * 60_000;
const STATE_FILE = path.join(__dirname, '..', '..', 'data', 'prop-watch.json');
const LIVE_NOTES = {
  'PLAYER NAME NOT FOUND': 'the player\'s name isn\'t on either team',
  'STAT NOT IN THE BOX SCORE': 'ESPN\'s box score doesn\'t have this stat',
  'COULD NOT READ THE STAT': 'I couldn\'t work out the number, so close this one by hand',
  'STATS UNAVAILABLE': 'ESPN\'s stats for this game aren\'t loading',
};

const num = (stats, key) => parseFloat(stats[key]) || 0;

/**
 * A second, separate reading of the number: plain keyword matching on the bet's words, not the grader's parser.
 * Returns null when the words are too unusual to be sure.
 */
function secondOpinion(item, stats) {
  const kind = String(espn.ESPN_PATHS[item.sport] || '').split('/')[0];
  const name = new Set(String(item.player_name || '').toLowerCase().split(/\s+/));
  const text = String(item.prop_description || '').toLowerCase().split(/\s+/).filter(w => !name.has(w)).join(' ');
  if (!text || /half|quarter|period|inning|1st|2nd|3rd|first|last|longest|double|triple|combined/.test(text)) return null;
  const sum = (pairs) => { const on = pairs.filter(([re]) => re.test(text)); return on.length ? on.reduce((t, [, key]) => t + num(stats, key), 0) : null; };

  if (kind === 'football') {
    const bareCombo = [/rush/, /\brec/, /pass/].filter(re => re.test(text)).length > 1 && !/\btds?\b|touchdown|att|carr|receptions?/.test(text);
    if (/\by(ar)?ds?\b/.test(text) || bareCombo) return sum([[/rush/, 'rushing_yds'], [/\brec/, 'receiving_yds'], [/pass/, 'passing_yds']]);
    if (/\btds?\b|touchdown/.test(text)) {
      return sum([[/rush/, 'rushing_td'], [/\brec/, 'receiving_td'], [/pass/, 'passing_td']])
        ?? Object.keys(stats).filter(k => k.endsWith('_td') && k !== 'passing_td').reduce((t, k) => t + num(stats, k), 0);
    }
    if (/\brec(eption)?s?\b|catch/.test(text) && !/rush|pass/.test(text)) return num(stats, 'receiving_rec');
    if (/\b(rush(es|ing)?|receiving|pass(es|ing)?)$/.test(text)) return sum([[/rush/, 'rushing_yds'], [/receiving/, 'receiving_yds'], [/pass/, 'passing_yds']]);
    return null;
  }
  if (kind === 'basketball') {
    if (/three|3-?\s?p|\b3s\b/.test(text)) return /\+\s*(reb|ast|pts)|reb|assist/.test(text) ? null : num(stats, '3pt');
    if (/\bpra\b|p\+r\+a/.test(text)) return num(stats, 'pts') + num(stats, 'reb') + num(stats, 'ast');
    return sum([[/\bpts?\b|point/, 'pts'], [/\breb|\brbs?\b/, 'reb'], [/\bas(s|t)/, 'ast'], [/steal|\bstl/, 'stl'], [/block|\bblk/, 'blk']]);
  }
  if (kind === 'hockey') {
    if (/shot|\bsog\b/.test(text)) return num(stats, 's');
    if (/save/.test(text)) return num(stats, 'sv');
    if (/point|\bpts\b/.test(text)) return num(stats, 'g') + num(stats, 'a');
    return sum([[/goal/, 'g'], [/assist/, 'a']]);
  }
  if (kind === 'baseball') {
    if (/allowed|earned|walk|base|\btb\b/.test(text)) return null;
    if (/strikeout|\bks?\b/.test(text)) return num(stats, 'pitching_ip') || stats.pitching_k !== undefined ? num(stats, 'pitching_k') : num(stats, 'batting_k');
    return sum([[/\bhits?\b/, 'batting_h'], [/home run|\bhrs?\b|homer/, 'batting_hr'], [/\brbis?\b/, 'batting_rbi'], [/(?<!home )\bruns?\b/, 'batting_r']]);
  }
  return null;
}

const say = (item) => `${item.player_name ? `${item.player_name} ` : ''}${item.prop_description || item.pick || ''}`.trim();

/**
 * What is wrong with one open bet or leg right now.
 * @returns {Promise<Array<{code, text, live}>>} live problems must be seen twice in a row, since ESPN can lag
 */
async function findProblems(item, deps = {}) {
  if (item.bet_category === 'futures' || item.wager_type === 'futures') return [];
  const now = deps.now || Date.now();
  const status = trackingStatus(item);
  if (status === 'manual' || espn.needsManualGrade(item.sport, item.bet_category, item.prop_description, item.player_name, item.period)) {
    return [{ code: 'manual', text: 'the bot can\'t grade this kind of bet, so you\'ll need to close it by hand' }];
  }
  if (!item.espn_game_id) {
    if (!espn.ESPN_SUPPORTED.has(item.sport)) return []; // graded from names (golf 2-ball)
    if (status === 'auto') return [];
    const start = espn.parseStart(item.event_start_time || item.parent_start);
    const teams = [item.team_a, item.team_b].filter(Boolean).join(' vs ') || 'no teams given';
    if (start && /\d:\d\d|T\d\d/.test(item.event_start_time || item.parent_start) && now > start.getTime()) {
      return [{ code: 'started', text: `the game should have started but it still isn't linked to one (${teams})` }];
    }
    return [{ code: 'nogame', text: `not linked to a game yet (${teams}). I keep looking every 15 minutes` }];
  }
  if (!isPlayerProp(item)) return [];

  const summary = await (deps.getSummary || espn.getGameSummary)(item.sport, item.espn_game_id);
  if (!summary) return [{ code: 'nostats', text: LIVE_NOTES['STATS UNAVAILABLE'], live: true }];
  if (summary.state === 'pre') {
    if (espn.isTeamDefense(item.player_name)) return [];
    const each = espn.combinedPlayers(item.player_name) || [item.player_name];
    const checks = await Promise.all(each.map(name => (each.length > 1 && !/\s/.test(name) ? 'ok' : checkPlayerName({ ...item, player_name: name }, summary, deps.getRoster))));
    const found = checks.find(c => c !== 'ok') || 'ok';
    if (found === 'missing') return [{ code: 'name', text: 'that name isn\'t on either team. Check the spelling and the game' }];
    if (found === 'two') return [{ code: 'name', text: 'that short name fits more than one player. Put in the full name' }];
    return [];
  }

  const prop = await getLivePropStat(item, { summary, eventStartTime: item.parent_start }, deps);
  if (!prop) return [{ code: 'noanswer', text: 'the game is on but the player\'s stat isn\'t showing', live: true }];
  if (prop.note) return LIVE_NOTES[prop.note] ? [{ code: `note:${prop.note}`, text: LIVE_NOTES[prop.note], live: true }] : [];
  const player = espn.findPlayer(summary.players, item.player_name);
  const special = espn.readSpecialProp({ playerName: item.player_name, propDescription: item.prop_description, sport: item.sport, period: item.period });
  const check = !special && player && Object.keys(player.stats || {}).length ? secondOpinion(item, player.stats) : null;
  if (check !== null && check !== prop.current) {
    return [{ code: 'mismatch', text: `the bot shows ${prop.current}, but the stat line looks like ${check} (${prop.statLine || 'no line'})`, live: true }];
  }
  return [];
}

/**
 * Compare this sweep's problems with what was already sent.
 * @param {Object} state - kept between sweeps: key → { sig, sent: [code], seen: [code] }
 * @returns {{ lines: Array<{head, text}>, commit: Function }} commit marks them as sent, once the message went out
 */
async function sweep(items, state, deps = {}) {
  const lines = [], marks = [];
  const keys = new Set(items.map(i => i.key));
  for (const k of Object.keys(state)) if (!keys.has(k)) delete state[k];
  for (const item of items) {
    const sig = [item.sport, item.team_a, item.team_b, item.player_name, item.prop_description, item.pick, item.espn_game_id].join('|');
    let rec = state[item.key];
    if (!rec || rec.sig !== sig) rec = state[item.key] = { sig, sent: [], seen: [] }; // new or edited: check it fresh
    let found;
    try { found = await findProblems(item, deps); } catch (e) { console.error(`[PropWatch] ${item.slip}:`, e.message); continue; }
    for (const p of found) {
      if (rec.sent.includes(p.code) || (p.live && !rec.seen.includes(p.code))) continue;
      lines.push({ slip: item.slip, who: item.discord_id, what: `${item.leg ? `Leg ${item.leg}: ` : ''}**${say(item)}**`, text: p.text });
      marks.push([rec, p.code]);
    }
    rec.seen = found.map(p => p.code);
  }
  return { lines, commit: () => marks.forEach(([rec, code]) => rec.sent.push(code)) };
}

/** The message(s) to the owner, grouped by ticket and kept under Discord's limit */
function buildMessages(lines) {
  const tickets = new Map();
  for (const l of lines) tickets.set(l.slip, [...(tickets.get(l.slip) || []), l]);
  const blocks = [...tickets].map(([slip, ls]) => `\`${slip}\` from <@${ls[0].who}>\n${ls.map(l => `• ${l.what}: ${l.text}`).join('\n')}`);
  const out = [];
  let text = '⚠️ **Tracking check** (only you see this)';
  for (const b of blocks) {
    if (text.length + b.length > 1800) { out.push(text); text = ''; }
    text += `${text ? '\n\n' : ''}${b.slice(0, 1700)}`;
  }
  if (text) out.push(text);
  return out;
}

async function tellOwner(client, text) {
  const owner = await client.users.fetch(OWNER_ID);
  await owner.send({ content: text, allowedMentions: { parse: [] } });
}

async function openItems() {
  const { supabase } = require('../config/supabase');
  const { data, error } = await supabase.from('bets').select('*, parlay_legs(*)').eq('status', 'open');
  if (error) throw new Error(error.message);
  return (data || []).flatMap(b => (b.bet_type === 'parlay'
    ? (b.parlay_legs || []).filter(l => l.status === 'open').sort((x, y) => x.leg_number - y.leg_number)
      .map(l => ({ ...l, key: `l:${l.id}`, slip: b.slip_number, leg: l.leg_number, discord_id: b.discord_id, parent_start: b.event_start_time }))
    : [{ ...b, key: `b:${b.id}`, slip: b.slip_number }]));
}

function loadState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } }
function saveState(state) {
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(state)); } catch (e) { console.error('[PropWatch] save failed:', e.message); }
}

let running = false;
async function check(client) {
  if (running) return;
  running = true;
  try {
    const state = loadState();
    const { lines, commit } = await sweep(await openItems(), state);
    if (lines.length) {
      try {
        for (const text of buildMessages(lines)) await tellOwner(client, text);
        commit();
        console.log(`[PropWatch] ${lines.length} problem(s) sent to the owner`);
      } catch (e) { console.error('[PropWatch] DM failed:', e.message); }
    }
    saveState(state);
  } catch (e) {
    console.error('[PropWatch] check failed:', e.message);
  } finally { running = false; }
}

function start(client) {
  setTimeout(() => check(client), 60_000);
  setInterval(() => check(client), EVERY_MS);
  console.log('   🔎 Tracking check started (every 5 min, owner only)');
}

module.exports = { start, sweep, findProblems, buildMessages, secondOpinion, openItems, tellOwner };
