// Keeps the open-slips channels honest: only OPEN bets live there.
//  - closed / settled cards are deleted
//  - stray messages are deleted
//  - futures bets are moved to the futures board
//  - the channels are locked so nobody can type, start threads, or comment
const { ActionRowBuilder, PermissionFlagsBits: P } = require('discord.js');
const { supabase } = require('../config/supabase');
const slips = require('../config/slipChannels');

const GRACE_MS = 3 * 60_000;      // a card posted seconds ago may not be saved to the database yet
const MAX_DELETES_PER_RUN = 60;
const PAGES = 3;

/** View, read history, react and press buttons only. No messages, threads, replies or commands. Admins get past these (slipGuard.js handles them). */
async function lockChannels(client) {
  const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
  for (const id of slips.allSlipChannels()) {
    try {
      const ch = await client.channels.fetch(id);
      if (!ch) continue;
      await ch.permissionOverwrites.edit(guild.roles.everyone, {
        ViewChannel: true,
        ReadMessageHistory: true,
        AddReactions: true,
        UseExternalEmojis: true,
        SendMessages: false,
        SendMessagesInThreads: false,
        CreatePublicThreads: false,
        CreatePrivateThreads: false,
        UseApplicationCommands: false,
        SendVoiceMessages: false,
        SendPolls: false,
      });
    } catch (e) {
      console.error(`[Slips] Could not lock ${id}:`, e.message);
    }
  }
}

async function fetchRecent(ch) {
  const out = [];
  let before;
  for (let i = 0; i < PAGES; i++) {
    const page = await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    out.push(...page.values());
    if (page.size < 100) break;
    before = page.last().id;
  }
  return out;
}

async function lookup(ids) {
  const bets = new Map(); // message id -> { bet, role }
  const picks = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const cols = 'id,discord_id,status,bet_type,wager_type,message_id,channel_id,mirror_message_id,mirror_channel_id,mirror_scoreboard_msg_id';
    const [a, b, c] = await Promise.all([
      supabase.from('bets').select(cols).in('mirror_message_id', chunk),
      supabase.from('bets').select(cols).in('message_id', chunk),
      supabase.from('ai_picks').select('id,status,mirror_message_id').in('mirror_message_id', chunk),
    ]);
    for (const r of [a, b, c]) if (r.error) throw new Error(r.error.message);
    // A parlay made only of futures legs belongs on the futures board too
    const parlayIds = a.data.filter(x => x.bet_type === 'parlay' && x.status === 'open').map(x => x.id);
    if (parlayIds.length) {
      const { data: legs, error: legErr } = await supabase.from('parlay_legs').select('bet_id,bet_category').in('bet_id', parlayIds);
      if (legErr) throw new Error(legErr.message);
      for (const bet of a.data) {
        if (bet.bet_type !== 'parlay') continue;
        const mine = legs.filter(l => l.bet_id === bet.id);
        if (mine.length && mine.every(l => l.bet_category === 'futures')) bet.wager_type = 'futures';
      }
    }
    for (const bet of a.data) bets.set(bet.mirror_message_id, { bet, role: 'mirror' });
    for (const bet of b.data) if (!bets.has(bet.message_id)) bets.set(bet.message_id, { bet, role: 'main' });
    for (const p of c.data) picks.set(p.mirror_message_id, p);
  }
  return { bets, picks };
}

/** Moves an open card to another board, keeping its image and buttons. */
async function relocate(client, bet, msg, toId) {
  const to = await client.channels.fetch(toId);
  const sent = await to.send({
    content: msg.content || undefined,
    files: [...msg.attachments.values()].map(a => a.url),
    components: msg.components.map(row => ActionRowBuilder.from(row)),
  });
  const { error } = await supabase.from('bets').update({ mirror_message_id: sent.id, mirror_channel_id: toId }).eq('id', bet.id);
  if (error) { await sent.delete().catch(() => {}); throw new Error(error.message); }
  await msg.delete().catch(() => {});
}

async function sweepChannel(client, id, budget, dry = false) {
  const ch = await client.channels.fetch(id).catch(() => null);
  if (!ch?.messages) return { deleted: 0, moved: 0 };
  const messages = await fetchRecent(ch);
  if (!messages.length) return { deleted: 0, moved: 0 };
  const { bets, picks } = await lookup(messages.map(m => m.id));

  let deleted = 0, moved = 0;
  const now = Date.now();
  const scoreboardIds = new Set([...bets.values()].filter(x => x.bet.status === 'open').map(x => x.bet.mirror_scoreboard_msg_id).filter(Boolean));

  for (const m of messages) {
    if (m.pinned || scoreboardIds.has(m.id)) continue;
    const b = bets.get(m.id);
    const p = picks.get(m.id);
    let drop = false;

    if (b) {
      if (b.bet.status !== 'open') drop = true;
      else if (b.role === 'mirror' && b.bet.wager_type === 'futures') {
        const want = slips.boardFor(b.bet.discord_id, true);
        if (want !== id) {
          try { if (dry) console.log(`[Slips][dry] would move ${m.id} to ${want}`); else await relocate(client, b.bet, m, want); moved++; } catch (e) { console.error('[Slips] Move to futures failed:', e.message); }
          continue;
        }
      }
    } else if (p) {
      if (p.status !== 'pending') drop = true;
    } else if (now - m.createdTimestamp > GRACE_MS) {
      drop = true; // not an open slip: nothing belongs here except open slips
    }

    if (drop && deleted < budget) {
      try { if (dry) console.log(`[Slips][dry] would delete ${m.id} in ${id}: ${String(m.content || '').slice(0, 40)}`); else await m.delete(); deleted++; } catch (e) { if (e.code !== 10008) console.error('[Slips] Delete failed:', e.message); }
    }
  }
  return { deleted, moved };
}

async function sweep(client, { dry = false } = {}) {
  let deleted = 0, moved = 0;
  for (const id of slips.allSlipChannels()) {
    try {
      const r = await sweepChannel(client, id, MAX_DELETES_PER_RUN - deleted, dry);
      deleted += r.deleted; moved += r.moved;
    } catch (e) {
      console.error(`[Slips] Sweep of ${id} skipped:`, e.message);
    }
  }
  if (deleted || moved) console.log(`[Slips] Sweep: removed ${deleted} closed/stray card(s), moved ${moved} to futures`);
  return { deleted, moved };
}

let timer = null;
function start(client) {
  if (timer) return;
  const run = () => sweep(client).catch(e => console.error('[Slips] Sweep error:', e.message));
  setTimeout(async () => { await lockChannels(client).catch(e => console.error('[Slips] Lock error:', e.message)); run(); }, 20_000);
  timer = setInterval(run, 10 * 60_000);
}

module.exports = { start, sweep, lockChannels };
