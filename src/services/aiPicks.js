/**
 * AI Picks Service
 * Posts the daily Royal Robot two-leg parlay (see roboRoyal.js).
 * Handles: pick generation, Discord posting, auto-closing, monthly recaps.
 */
const { getTodaysGames } = require('./espn');
const aiPicksDb = require('../database/aiPicks');
const { generateAiPickCardImage, generateAiRecordImage, generateMonthlyRecapImage } = require('../utils/aiPickCardImage');
const { findGolfer, finishedRoundScore } = require('../utils/golfScores');
const roboRoyal = require('./roboRoyal');
const { MILESTONES, winningRun, announcement } = require('../utils/royalStreak');
const { parseLegs, settleParlay } = require('../utils/parlayMath');

const AI_CHANNEL_ID = '1483720217044713674';
const AI_OPEN_SLIPS_CHANNEL_ID = '1485903920906895370';
const ROYAL_HEADER = '**ROYAL ROBOT** | The King\'s AI Parlay';

/**
 * Build and post today's Royal Robot. Posts nothing if no pair qualifies.
 */
// One scan at a time, so a restart on the hour can't post the pick twice
let scanning = null;
function generateDailyPick(client, guildId) {
  scanning ||= findAndPostPick(client, guildId).finally(() => { scanning = null; });
  return scanning;
}

async function findAndPostPick(client, guildId) {
  const existing = await aiPicksDb.getTodaysAiPick(guildId);
  if (existing) {
    if (!existing.message_id) {
      console.log('[Royal Robot] Found unposted pick for today, posting now...');
      await postPickToDiscord(client, existing, guildId);
    }
    return existing;
  }

  const { parlay, considered, skipped } = await roboRoyal.findParlay();
  for (const reason of skipped) console.log(`[Royal Robot] Skipped ${reason}`);
  if (!parlay) {
    console.log(`[Royal Robot] No qualifying parlay today (${considered.length} eligible favorites).`);
    return null;
  }

  const record = await aiPicksDb.getAiPickRecord(guildId);
  const streak = await aiPicksDb.getAiPickStreak(guildId);
  const legs = parlay.legs;

  const aiPick = await aiPicksDb.createAiPick({
    guild_id: guildId,
    channel_id: AI_CHANNEL_ID,
    pick_type: 'robo_royal',
    sport: legs[0].sport === legs[1].sport ? legs[0].sport : 'mixed',
    bet_category: 'parlay',
    wager_type: 'parlay',
    pick: legs.map(l => `${l.team} ML`).join(' + '),
    prop_description: JSON.stringify({ legs }),
    odds_american: parlay.odds,
    reasoning: await roboRoyal.writeReasoning(parlay),
    confidence: Math.round(parlay.chance * 100),
    market_implied_probability: Math.round(parlay.chance * 1000) / 10,
    analytics_source: 'DraftKings via ESPN',
    event_start_time: legs.map(l => l.start).sort()[0],
    pick_date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }),
    record_wins: record.wins,
    record_losses: record.losses,
    record_pushes: record.pushes,
    streak,
  });

  await postPickToDiscord(client, aiPick, guildId);
  return aiPick;
}

async function calculateTotalUnits(guildId) {
  const closedPicks = await aiPicksDb.getAiPickFullRecord(guildId);
  let units = 0;
  for (const p of closedPicks) {
    if (p.status === 'win') {
      units += p.odds_american > 0 ? p.odds_american / 100 : 100 / Math.abs(p.odds_american);
    } else if (p.status === 'loss') {
      units -= 1;
    }
  }
  return parseFloat(units.toFixed(2));
}

/**
 * Post the AI pick to Discord with Tail/Fade buttons
 */
async function postPickToDiscord(client, aiPick, guildId) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');

  try {
    const channel = await client.channels.fetch(AI_CHANNEL_ID);
    if (!channel) {
      console.error('[AI Pick] Channel not found:', AI_CHANNEL_ID);
      return null;
    }

    // Get record for card
    const record = await aiPicksDb.getAiPickRecord(guildId);
    const streak = await aiPicksDb.getAiPickStreak(guildId);
    const totalUnits = await calculateTotalUnits(guildId);

    // Generate pick card image
    const imgBuffer = await generateAiPickCardImage(aiPick, record, streak, totalUnits);
    const attachment = new AttachmentBuilder(imgBuffer, { name: 'ai-pick.png' });

    // Tail/Fade buttons
    const buttonRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`aipick_tail_${aiPick.id}`)
        .setLabel('Tail (0)')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`aipick_fade_${aiPick.id}`)
        .setLabel('Fade (0)')
        .setStyle(ButtonStyle.Danger),
    );

    // Role ping — auto-create "AI Picks" role if missing
    const guild = client.guilds.cache.get(guildId);
    let rolePing = '';
    if (guild) {
      let role = guild.roles.cache.find(r => r.name === 'AI Picks');
      if (!role) {
        try {
          role = await guild.roles.create({
            name: 'AI Picks',
            color: 0xFFD700,
            mentionable: true,
            reason: 'Auto-created for AI Pick of the Day notifications',
          });
          console.log('[AI Pick] Created "AI Picks" role:', role.id);
        } catch (e) {
          console.error('[AI Pick] Could not create AI Picks role:', e.message);
        }
      }
      if (role) rolePing = `${role} `;
    }

    // Post to primary AI Picks channel (with role ping)
    const message = await channel.send({
      content: `${rolePing}${ROYAL_HEADER}`,
      files: [attachment],
      components: [buttonRow],
    });

    await aiPicksDb.updateAiPickMessage(aiPick.id, message.id);
    console.log(`[AI Pick] Posted pick ${aiPick.id} to channel ${AI_CHANNEL_ID}`);

    // Cross-post to AI Open Slips channel (no role ping to avoid double notification)
    try {
      const slipsChannel = await client.channels.fetch(AI_OPEN_SLIPS_CHANNEL_ID);
      if (slipsChannel) {
        const mirrorImg = new AttachmentBuilder(imgBuffer, { name: 'ai-pick.png' });
        const mirrorRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`aipick_tail_${aiPick.id}`)
            .setLabel('Tail (0)')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`aipick_fade_${aiPick.id}`)
            .setLabel('Fade (0)')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setLabel('Comment')
            .setStyle(ButtonStyle.Link)
            .setURL(`https://discord.com/channels/${guildId}/${AI_CHANNEL_ID}/${message.id}`),
        );
        const mirrorMsg = await slipsChannel.send({
          content: ROYAL_HEADER,
          files: [mirrorImg],
          components: [mirrorRow],
        });
        await aiPicksDb.updateAiPickMirrorMessage(aiPick.id, mirrorMsg.id, AI_OPEN_SLIPS_CHANNEL_ID);
        console.log(`[AI Pick] Cross-posted pick ${aiPick.id} to AI Open Slips`);
      }
    } catch (e) {
      console.error('[AI Pick] Cross-post to AI Open Slips error:', e.message);
    }

    return message;
  } catch (err) {
    console.error('[AI Pick] Discord post error:', err);
    return null;
  }
}

/**
 * Build the Tail/Fade button row with current counts
 */
function buildTailFadeRow(pickId, counts, isGolf = false) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const emoji = isGolf ? '⛳ ' : '';
  const tailLabel = counts.totalUnits > 0
    ? `${emoji}Tail (${counts.tails}) ${counts.totalUnits}u`
    : `${emoji}Tail (${counts.tails})`;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`aipick_tail_${pickId}`)
      .setLabel(tailLabel)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`aipick_fade_${pickId}`)
      .setLabel(`Fade (${counts.fades})`)
      .setStyle(ButtonStyle.Danger),
  );
}

/**
 * Build message content showing who is tailing/fading
 */
function buildTailFadeContent(counts, header = ROYAL_HEADER) {
  let content = `${header}\n\n`;
  const tailMentions = (counts.tailUsers || []).map(u => `<@${u.discordId}> (${u.units}u)`);
  const fadeMentions = (counts.fadeUsers || []).map(u => `<@${u.discordId}>`);
  content += `👍 **Tailing (${counts.tails}):** ${tailMentions.length ? tailMentions.join(', ') : 'None'}\n`;
  content += `👎 **Fading (${counts.fades}):** ${fadeMentions.length ? fadeMentions.join(', ') : 'None'}`;
  return content;
}

/**
 * Update the mirror copy of a message in the other channel (best-effort)
 * If updating the mirror (Open Slips), append a Comment link button back to original.
 */
async function updateMirrorMessage(client, pick, clickedMessageId, content, components) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  try {
    let targetMsgId, targetChannelId, isUpdatingMirror;
    if (clickedMessageId === pick.message_id && pick.mirror_message_id) {
      targetMsgId = pick.mirror_message_id;
      targetChannelId = pick.mirror_channel_id;
      isUpdatingMirror = true;
    } else if (clickedMessageId === pick.mirror_message_id && pick.message_id) {
      targetMsgId = pick.message_id;
      targetChannelId = pick.channel_id;
      isUpdatingMirror = false;
    } else {
      return;
    }

    // Add Comment link button to mirror copy pointing back to original message
    if (isUpdatingMirror && pick.message_id && pick.channel_id) {
      const guildId = pick.guild_id || process.env.DISCORD_GUILD_ID;
      const commentBtn = new ButtonBuilder()
        .setLabel('Comment')
        .setStyle(ButtonStyle.Link)
        .setURL(`https://discord.com/channels/${guildId}/${pick.channel_id}/${pick.message_id}`);
      if (components.length > 0 && components[0] instanceof ActionRowBuilder) {
        components[0].addComponents(commentBtn);
      }
    }

    const ch = await client.channels.fetch(targetChannelId);
    if (!ch) return;
    const msg = await ch.messages.fetch(targetMsgId);
    await msg.edit({ content, components });
  } catch (e) {
    // Mirror update is best-effort — don't crash if the message is gone
  }
}

/**
 * Handle Tail/Fade button interaction (toggle + unit modal for tails)
 */
async function handleTailFade(interaction) {
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
  const customId = interaction.customId;
  const parts = customId.split('_');
  const action = parts[1]; // 'tail' or 'fade'
  const pickId = parts.slice(2).join('_');

  try {
    // Fetch pick to determine type (daily vs golf) and mirror info
    const pick = await aiPicksDb.getAiPick(pickId);
    const isGolf = pick?.pick_type === 'golf_round';
    const header = isGolf ? '⛳ **GOLF ROUND TOTAL** ⛳' : ROYAL_HEADER;

    // Check if user already has an action on this pick
    const existing = await aiPicksDb.getUserTailFade(pickId, interaction.user.id);

    // TAIL button clicked
    if (action === 'tail') {
      if (existing && existing.action === 'tail') {
        // Already tailing → toggle OFF (remove)
        await interaction.deferUpdate();
        await aiPicksDb.removeTailFade(pickId, interaction.user.id);
        const counts = await aiPicksDb.getTailFadeCounts(pickId);
        await aiPicksDb.updateAiPickTailCount(pickId, counts.tails, counts.fades);
        const content = buildTailFadeContent(counts, header);
        const components = [buildTailFadeRow(pickId, counts, isGolf)];
        await interaction.message.edit({ content, components });
        await updateMirrorMessage(interaction.client, pick, interaction.message.id, content, components);
        await interaction.followUp({ content: '🔓 Tail removed.', ephemeral: true });
        return;
      }
      // Not tailing → show modal to pick units
      const modal = new ModalBuilder()
        .setCustomId(`aipick_tail_units_${pickId}`)
        .setTitle('Tail — How many units?');
      const unitsInput = new TextInputBuilder()
        .setCustomId('units')
        .setLabel('Units (1-5)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('1')
        .setMinLength(1)
        .setMaxLength(1)
        .setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(unitsInput));
      await interaction.showModal(modal);
      return;
    }

    // FADE button clicked
    await interaction.deferUpdate();
    if (existing && existing.action === 'fade') {
      // Already fading → toggle OFF (remove)
      await aiPicksDb.removeTailFade(pickId, interaction.user.id);
      const counts = await aiPicksDb.getTailFadeCounts(pickId);
      await aiPicksDb.updateAiPickTailCount(pickId, counts.tails, counts.fades);
      const content = buildTailFadeContent(counts, header);
      const components = [buildTailFadeRow(pickId, counts, isGolf)];
      await interaction.message.edit({ content, components });
      await updateMirrorMessage(interaction.client, pick, interaction.message.id, content, components);
      await interaction.followUp({ content: '↩️ Fade removed.', ephemeral: true });
    } else {
      // Not fading (or was tailing) → switch to fade
      await aiPicksDb.recordTailFade(pickId, interaction.user.id, 'fade', 0);
      const counts = await aiPicksDb.getTailFadeCounts(pickId);
      await aiPicksDb.updateAiPickTailCount(pickId, counts.tails, counts.fades);
      const content = buildTailFadeContent(counts, header);
      const components = [buildTailFadeRow(pickId, counts, isGolf)];
      await interaction.message.edit({ content, components });
      await updateMirrorMessage(interaction.client, pick, interaction.message.id, content, components);
      await interaction.followUp({ content: '🚫 Fade locked in.', ephemeral: true });
    }
  } catch (err) {
    console.error('[AI Pick] Tail/Fade error:', err);
  }
}

/**
 * Handle the Tail units modal submission
 */
async function handleTailUnitsModal(interaction) {
  try {
    const pickId = interaction.customId.replace('aipick_tail_units_', '');
    const raw = interaction.fields.getTextInputValue('units');
    const units = parseInt(raw, 10);
    if (isNaN(units) || units < 1 || units > 5) {
      return interaction.reply({ content: '❌ Enter a number between 1 and 5.', ephemeral: true });
    }

    const pick = await aiPicksDb.getAiPick(pickId);
    const isGolf = pick?.pick_type === 'golf_round';
    const header = isGolf ? '⛳ **GOLF ROUND TOTAL** ⛳' : ROYAL_HEADER;

    await interaction.deferUpdate();
    await aiPicksDb.recordTailFade(pickId, interaction.user.id, 'tail', units);
    const counts = await aiPicksDb.getTailFadeCounts(pickId);
    await aiPicksDb.updateAiPickTailCount(pickId, counts.tails, counts.fades);
    const content = buildTailFadeContent(counts, header);
    const components = [buildTailFadeRow(pickId, counts, isGolf)];
    await interaction.message.edit({ content, components });
    await updateMirrorMessage(interaction.client, pick, interaction.message.id, content, components);
    await interaction.followUp({ content: `🔒 Tailing **${units}u** — locked in!`, ephemeral: true });
  } catch (err) {
    console.error('[AI Pick] Tail units modal error:', err);
  }
}

/**
 * Hype post when a win brings the streak to a milestone, with who rode it.
 */
async function announceStreak(client, guildId) {
  try {
    const run = winningRun(await aiPicksDb.getAiPickFullRecord(guildId));
    if (!MILESTONES[run.length]) return;
    const text = announcement(run, await aiPicksDb.getTailsForPicks(run.map(p => p.id)));
    const channel = await client.channels.fetch(AI_CHANNEL_ID);
    const role = channel.guild.roles.cache.find(r => r.name === 'AI Picks');
    await channel.send({
      content: role ? `${role}\n${text}` : text,
      // Ping the role only; riders are named without a ping
      allowedMentions: { roles: role ? [role.id] : [], users: [] },
    });
    console.log(`[Royal Robot] Announced ${run.length}-win streak`);
  } catch (err) {
    console.error('[Royal Robot] Streak announcement error:', err.message);
  }
}

/**
 * Grade a Royal Robot: it loses as soon as one leg does, and wins once all have finished.
 */
async function closeRoboRoyal(client, pick) {
  try {
    const before = parseLegs(pick);
    const legs = await roboRoyal.gradeLegs(before);
    const outcome = settleParlay(legs);
    const changed = legs.some((l, i) => l.result !== before[i].result);
    if (changed) {
      // Save leg results now; a reduced parlay (void leg) also pays at new odds
      await aiPicksDb.updateAiPickLegs(pick.id, JSON.stringify({ legs }), outcome?.odds);
    }
    if (!outcome) return;

    const note = legs.map(l => `${l.team}: ${l.result ? l.result.toUpperCase() : 'PENDING'}${l.score ? ` ${l.score}` : ''}`).join(' | ');
    const closed = await aiPicksDb.closeAiPick(pick.id, outcome.status, note, null);
    await postResultToDiscord(client, closed, pick.guild_id);
    if (outcome.status === 'win') await announceStreak(client, pick.guild_id);
    console.log(`[Royal Robot] Closed ${pick.id}: ${outcome.status} (${note})`);
  } catch (err) {
    console.error(`[Royal Robot] Grading error for ${pick.id}:`, err.message);
  }
}

/**
 * Auto-close pending picks by checking ESPN scores
 */
async function autoClosePendingPicks(client) {
  const pending = await aiPicksDb.getPendingAiPicks();
  if (pending.length === 0) return;

  // ── Regular team-sport picks ──────────────────────────────────────────────
  for (const pick of pending) {
    if (pick.pick_type === 'golf_round') continue; // handled separately below
    if (pick.pick_type === 'daily') continue; // retired picker: never post late results
    if (pick.pick_type === 'robo_royal') {
      await closeRoboRoyal(client, pick);
      continue;
    }
    if (!pick.espn_game_id || !pick.espn_sport) continue;

    try {
      const games = await getTodaysGames(pick.espn_sport, getDateStr(pick.pick_date));
      const game = games.find(g => g.id === pick.espn_game_id);
      if (!game || !game.completed) continue;

      // Determine win/loss/push
      const result = resolvePickResult(pick, game);
      if (!result) continue;

      const finalScore = `${game.away.name} ${game.away.score} - ${game.home.name} ${game.home.score}`;
      const closedPick = await aiPicksDb.closeAiPick(pick.id, result.status, result.note, finalScore);

      // Post result to Discord
      await postResultToDiscord(client, closedPick, pick.guild_id);
      console.log(`[AI Pick] Auto-closed pick ${pick.id}: ${result.status} (${finalScore})`);
    } catch (err) {
      console.error(`[AI Pick] Auto-close error for ${pick.id}:`, err.message);
    }
  }

  // ── Golf round picks ──────────────────────────────────────────────────────
  // Include golf picks even without espn_game_id — we'll try to match by tournament name
  const golfPending = pending.filter(p => p.pick_type === 'golf_round');
  if (golfPending.length === 0) return;

  // Group by (espn_game_id or tournament_name) + round number so we only fetch each scoreboard once
  const golfGroups = new Map();
  for (const pick of golfPending) {
    const key = `${pick.espn_game_id || pick.tournament_name || 'unknown'}:${pick.round_number}`;
    if (!golfGroups.has(key)) {
      golfGroups.set(key, {
        eventId: pick.espn_game_id || null,
        tournamentName: pick.tournament_name || null,
        roundNum: pick.round_number,
        pickDate: pick.pick_date,
        picks: [],
      });
    }
    golfGroups.get(key).picks.push(pick);
  }

  for (const [, group] of golfGroups) {
    const { eventId, tournamentName, roundNum, pickDate, picks: groupPicks } = group;
    try {
      // Build a prioritised list of URLs to try:
      // 1. pick_date specific (most precise)
      // 2. no-date = ESPN returns current/most-recent tournament (handles null pick_date)
      const dateStr = getDateStr(pickDate);
      const urls = [];
      if (dateStr) urls.push(`https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=${dateStr}`);
      urls.push(`https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard`);

      let event = null;
      let resolvedEventId = eventId;

      for (const url of urls) {
        const res = await fetch(url);
        if (!res.ok) continue;
        const events = (await res.json()).events || [];
        if (eventId) {
          event = events.find(e => e.id === eventId) || null;
        }
        // Fallback: match by tournament name (covers picks without espn_game_id)
        if (!event && tournamentName) {
          const tNorm = tournamentName.toLowerCase().replace(/[^a-z ]/g, '').trim();
          event = events.find(e => {
            const eName = (e.name || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
            return eName.includes(tNorm) || tNorm.includes(eName);
          }) || null;
          if (event) resolvedEventId = event.id;
        }
        if (event) break;
      }
      if (!event) continue;

      // Back-fill espn_game_id on any picks in this group that were missing it
      if (resolvedEventId && resolvedEventId !== eventId) {
        for (const pick of groupPicks) {
          if (!pick.espn_game_id) {
            await aiPicksDb.updateAiPickEspnId(pick.id, resolvedEventId);
          }
        }
      }

      const competitors = event.competitions?.[0]?.competitors || [];
      const eventStatus = event.competitions?.[0]?.status;

      for (const pick of groupPicks) {
        try {
          // prop_description format: "Round N Score Over/Under X.X"
          const desc = (pick.prop_description || '').toLowerCase();
          const m = desc.match(/(?:round\s*\d+\s+)?score\s+(over|under)\s+([\d.]+)/i);
          if (!m) continue;
          const side = m[1].toLowerCase(); // 'over' or 'under'
          const line = parseFloat(m[2]);

          // Grade each golfer only once their own round is finished
          const golfer = findGolfer(competitors, pick.player_name);
          const playerScore = finishedRoundScore(golfer, roundNum, eventStatus);
          if (playerScore == null) continue; // not found or still playing

          let status, note;
          if (side === 'over') {
            if (playerScore > line) { status = 'win'; note = `Auto-resolved: ${pick.player_name} R${roundNum} shot ${playerScore} (OVER ${line}) ✅`; }
            else if (playerScore < line) { status = 'loss'; note = `Auto-resolved: ${pick.player_name} R${roundNum} shot ${playerScore} (OVER ${line} failed) ❌`; }
            else { status = 'push'; note = `Auto-resolved: ${pick.player_name} R${roundNum} shot ${playerScore} exactly ${line} 🔄`; }
          } else {
            if (playerScore < line) { status = 'win'; note = `Auto-resolved: ${pick.player_name} R${roundNum} shot ${playerScore} (UNDER ${line}) ✅`; }
            else if (playerScore > line) { status = 'loss'; note = `Auto-resolved: ${pick.player_name} R${roundNum} shot ${playerScore} (UNDER ${line} failed) ❌`; }
            else { status = 'push'; note = `Auto-resolved: ${pick.player_name} R${roundNum} shot ${playerScore} exactly ${line} 🔄`; }
          }

          const closedPick = await aiPicksDb.closeAiPick(pick.id, status, note, `R${roundNum}: ${playerScore}`);
          await postResultToDiscord(client, closedPick, pick.guild_id);
          console.log(`[AI Pick] Auto-closed golf pick ${pick.id}: ${status} (${note})`);
        } catch (err) {
          console.error(`[AI Pick] Golf auto-close error for pick ${pick.id}:`, err.message);
        }
      }
    } catch (err) {
      console.error(`[AI Pick] Golf group auto-close error (event ${eventId} R${roundNum}):`, err.message);
    }
  }
}

function getDateStr(dateVal) {
  if (!dateVal) return undefined;
  // If dateVal is a plain YYYY-MM-DD string, use it directly to avoid
  // UTC-vs-ET timezone shift (new Date('2026-03-18') = midnight UTC = Mar 17 ET)
  if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
    return dateVal.replace(/-/g, '');
  }
  const d = new Date(dateVal);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
}

/**
 * Determine if a pick won, lost, or pushed based on final score
 */
function resolvePickResult(pick, game) {
  const homeScore = game.home.score;
  const awayScore = game.away.score;
  const wt = pick.wager_type;

  // Determine which team is "our" team
  const isHomePick = fuzzyMatch(pick.team_a, game.home.name) || fuzzyMatch(pick.team_a, game.home.abbreviation);
  const pickScore = isHomePick ? homeScore : awayScore;
  const oppScore = isHomePick ? awayScore : homeScore;

  if (wt === 'moneyline') {
    if (pickScore > oppScore) return { status: 'win', note: `${pick.team_a} won ${pickScore}-${oppScore}` };
    if (pickScore < oppScore) return { status: 'loss', note: `${pick.team_a} lost ${oppScore}-${pickScore}` };
    return { status: 'push', note: 'Game ended in a tie' };
  }

  if (wt === 'spread') {
    const spread = parseFloat(pick.spread_value);
    const adjustedScore = pickScore + spread;
    if (adjustedScore > oppScore) return { status: 'win', note: `${pick.team_a} ${spread > 0 ? '+' : ''}${spread} covered (${pickScore}-${oppScore})` };
    if (adjustedScore < oppScore) return { status: 'loss', note: `${pick.team_a} ${spread > 0 ? '+' : ''}${spread} failed to cover (${pickScore}-${oppScore})` };
    return { status: 'push', note: `Push on ${spread}` };
  }

  if (wt === 'total') {
    const totalLine = parseFloat(pick.spread_value);
    const actualTotal = homeScore + awayScore;
    const isOver = (pick.over_under || '').toLowerCase() === 'over';
    if (isOver) {
      if (actualTotal > totalLine) return { status: 'win', note: `Total: ${actualTotal} (Over ${totalLine}) ✅` };
      if (actualTotal < totalLine) return { status: 'loss', note: `Total: ${actualTotal} (Over ${totalLine}) ❌` };
      return { status: 'push', note: `Total: ${actualTotal} = ${totalLine}` };
    } else {
      if (actualTotal < totalLine) return { status: 'win', note: `Total: ${actualTotal} (Under ${totalLine}) ✅` };
      if (actualTotal > totalLine) return { status: 'loss', note: `Total: ${actualTotal} (Under ${totalLine}) ❌` };
      return { status: 'push', note: `Total: ${actualTotal} = ${totalLine}` };
    }
  }

  if (wt === 'team_total') {
    const totalLine = parseFloat(pick.spread_value);
    const isOver = (pick.over_under || '').toLowerCase() === 'over';
    if (isOver) {
      if (pickScore > totalLine) return { status: 'win', note: `${pick.team_a}: ${pickScore} pts (Over ${totalLine}) ✅` };
      if (pickScore < totalLine) return { status: 'loss', note: `${pick.team_a}: ${pickScore} pts (Over ${totalLine}) ❌` };
      return { status: 'push', note: `${pick.team_a}: ${pickScore} = ${totalLine}` };
    } else {
      if (pickScore < totalLine) return { status: 'win', note: `${pick.team_a}: ${pickScore} pts (Under ${totalLine}) ✅` };
      if (pickScore > totalLine) return { status: 'loss', note: `${pick.team_a}: ${pickScore} pts (Under ${totalLine}) ❌` };
      return { status: 'push', note: `${pick.team_a}: ${pickScore} = ${totalLine}` };
    }
  }

  return null;
}

function fuzzyMatch(a, b) {
  if (!a || !b) return false;
  return a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
}

/**
 * Post the result card after a pick closes
 */
async function postResultToDiscord(client, closedPick, guildId) {
  const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

  try {
    // Use the pick's own channel so golf picks post to the golf channel
    const targetChannelId = closedPick.channel_id || AI_CHANNEL_ID;
    const channel = await client.channels.fetch(targetChannelId);
    if (!channel) return;

    // Build disabled button row (used for both paths)
    const disabledRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`aipick_tail_${closedPick.id}`)
        .setLabel(`Tail (${closedPick.tail_count || 0})`)
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`aipick_fade_${closedPick.id}`)
        .setLabel(`Fade (${closedPick.fade_count || 0})`)
        .setStyle(ButtonStyle.Danger)
        .setDisabled(true),
    );

    // ── Golf picks: edit the original card image to show WIN/LOSS stamp ──
    if (closedPick.pick_type === 'golf_round') {
      if (closedPick.message_id) {
        try {
          const { generateGolfRoundOUCardImage } = require('../utils/golfPickCardImage');
          const origMsg = await channel.messages.fetch(closedPick.message_id);

          // Extract the pick number/total from original message content (e.g. "Pick 3/10")
          const numMatch = (origMsg.content || '').match(/Pick (\d+)\/(\d+)/i);
          const pickNum = numMatch ? parseInt(numMatch[1]) : 1;
          const totalPicks = numMatch ? parseInt(numMatch[2]) : 1;

          // Parse playerScore from final_score ("R4: 67" → 67)
          const scoreMatch = (closedPick.final_score || '').match(/:\s*(\d+)/);
          const playerScore = scoreMatch ? parseInt(scoreMatch[1]) : null;

          // Rebuild a pick object from the closed pick record
          const pickForCard = {
            player_name: closedPick.player_name || closedPick.pick,
            line: (() => {
              const lm = (closedPick.prop_description || '').match(/([\d.]+)\s*$/);
              return lm ? parseFloat(lm[1]) : null;
            })(),
            pick_side: (() => {
              const pm = (closedPick.prop_description || '').match(/\b(over|under)\b/i);
              return pm ? pm[1] : closedPick.pick?.split(' ')[1] || 'Over';
            })(),
            odds_american: closedPick.odds_american,
            confidence: closedPick.confidence,
            reasoning: closedPick.reasoning,
            tournament_name: closedPick.tournament_name,
            round_label: closedPick.round_number ? `Round ${closedPick.round_number}` : 'Round',
          };

          // Fetch golf record for footer
          const golfRecord = await aiPicksDb.getGolfRoundRecord(guildId);

          const result = { status: closedPick.status, playerScore, note: closedPick.result_note };
          const imgBuffer = await generateGolfRoundOUCardImage(pickForCard, golfRecord, pickNum, totalPicks, result);
          const attachment = new AttachmentBuilder(imgBuffer, { name: 'golf-pick-result.png' });

          await origMsg.edit({ files: [attachment], components: [disabledRow] });
          console.log(`[AI Pick] Edited golf pick image for ${closedPick.id}: ${closedPick.status}`);
        } catch (e) {
          console.error('[AI Pick] Failed to edit golf pick message:', e.message);
        }
      }
      return; // Golf picks: no separate result post needed
    }

    // ── Regular daily picks: post a new result card + disable original buttons ──
    const record = await aiPicksDb.getAiPickRecord(guildId);
    const streak = await aiPicksDb.getAiPickStreak(guildId);
    const totalUnits = await calculateTotalUnits(guildId);

    const imgBuffer = await generateAiRecordImage(closedPick, record, streak, totalUnits);
    const attachment = new AttachmentBuilder(imgBuffer, { name: 'ai-result.png' });

    const statusText = closedPick.status === 'win' ? 'WIN' : closedPick.status === 'loss' ? 'LOSS' : 'PUSH';
    const title = closedPick.pick_type === 'robo_royal' ? 'ROYAL ROBOT' : 'AI PICK';
    const resultContent = `**${title}: ${statusText}**\n${closedPick.result_note || ''}\nRecord: **${record.wins}-${record.losses}-${record.pushes}** | Units: **${totalUnits >= 0 ? '+' : ''}${totalUnits}u**`;

    await channel.send({
      content: resultContent,
      files: [attachment],
    });

    // Disable buttons on original message
    if (closedPick.message_id) {
      try {
        const origMsg = await channel.messages.fetch(closedPick.message_id);
        await origMsg.edit({ components: [disabledRow] });
      } catch (e) {
        console.error('[AI Pick] Failed to update original message:', e.message);
      }
    }

    // Delete mirror message from AI Open Slips (open slips only — no results there)
    if (closedPick.mirror_message_id) {
      try {
        const slipsChannel = await client.channels.fetch(AI_OPEN_SLIPS_CHANNEL_ID);
        if (slipsChannel) {
          const mirrorMsg = await slipsChannel.messages.fetch(closedPick.mirror_message_id);
          await mirrorMsg.delete();
          console.log(`[AI Pick] Deleted mirror message ${closedPick.mirror_message_id} from AI Open Slips`);
        }
      } catch (e) {
        console.error('[AI Pick] Failed to delete mirror message:', e.message);
      }
    }
  } catch (err) {
    console.error('[AI Pick] Result post error:', err);
  }
}

/**
 * Post monthly recap at end of month
 */
async function postMonthlyRecap(client, guildId, year, month) {
  const { AttachmentBuilder } = require('discord.js');

  try {
    const recap = await aiPicksDb.getMonthlyRecap(guildId, year, month);
    if (recap.record.wins + recap.record.losses + recap.record.pushes === 0) return;

    const channel = await client.channels.fetch(AI_CHANNEL_ID);
    if (!channel) return;

    const imgBuffer = await generateMonthlyRecapImage(recap, year, month);
    const attachment = new AttachmentBuilder(imgBuffer, { name: 'monthly-recap.png' });

    const monthName = new Date(year, month - 1).toLocaleString('en-US', { month: 'long' });
    const roi = recap.record.wins + recap.record.losses > 0
      ? ((recap.record.units / (recap.record.wins + recap.record.losses)) * 100).toFixed(1)
      : '0.0';

    await channel.send({
      content: `**ROYAL ROBOT: ${monthName.toUpperCase()} ${year} RECAP**\nRecord: **${recap.record.wins}-${recap.record.losses}-${recap.record.pushes}** | Units: **${recap.record.units >= 0 ? '+' : ''}${recap.record.units.toFixed(2)}u** (${roi}% ROI) | Best streak: **${recap.maxStreak}W**`,
      files: [attachment],
    });

    console.log(`[AI Pick] Posted monthly recap for ${monthName} ${year}`);
  } catch (err) {
    console.error('[AI Pick] Monthly recap error:', err);
  }
}

/**
 * Post teaser 30 min before the daily pick
 */
async function postTeaser(client) {
  try {
    const channel = await client.channels.fetch(AI_CHANNEL_ID);
    if (!channel) return;
    await channel.send("**ROYAL ROBOT** is scanning today's board. If a parlay qualifies, it drops at 10 AM ET, or later in the day once the odds line up.");
  } catch (err) {
    console.error('[AI Pick] Teaser error:', err);
  }
}

module.exports = {
  AI_CHANNEL_ID,
  AI_OPEN_SLIPS_CHANNEL_ID,
  generateDailyPick,
  postPickToDiscord,
  handleTailFade,
  handleTailUnitsModal,
  autoClosePendingPicks,
  postResultToDiscord,
  postMonthlyRecap,
  postTeaser,
  calculateTotalUnits,
};
