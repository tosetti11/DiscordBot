const {
  SlashCommandBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const db = require('../../database/queries');
const { PermissionFlagsBits } = require('discord.js');
const { buildBetEmbed } = require('../../utils/embeds');
const { generateBetCardImage } = require('../../utils/betCardImage');
const { SPORT_NAMES, STATUS_EMOJI } = require('../../config/constants');
const { formatOdds } = require('../../utils/odds');
const { checkAndNotifyStreak } = require('../../services/streakService');

// In-memory sessions for parlay leg closing
const closeSessions = new Map();

const command = new SlashCommandBuilder()
  .setName('closebet')
  .setDescription('Close an open bet as win, loss, or push')
  .addUserOption(option =>
    option.setName('user')
      .setDescription('(Admin) Select a user to close their bets')
      .setRequired(false)
  );

async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });

  // Admins can select a user to close their bets
  const targetUser = interaction.options.getUser('user');
  let userId = interaction.user.id;
  let isAdmin = false;
  if (targetUser) {
    if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.editReply({ content: '❌ Only admins can close bets for other users.' });
    }
    userId = targetUser.id;
    isAdmin = true;
  }

  const openBets = await db.getOpenBets(userId, interaction.guildId);

  if (openBets.length === 0) {
    return interaction.editReply({ content: `📭 ${targetUser ? 'This user has' : 'You have'} no open bets to close.` });
  }

  const options = openBets.slice(0, 25).map(bet => {
    const sport = SPORT_NAMES[bet.sport] || bet.sport || 'Parlay';
    let label;
    if (bet.bet_type === 'parlay') {
      label = `Parlay (${bet.parlay_legs?.length || '?'} legs)`;
    } else if (bet.bet_category === 'team_game') {
      label = `${bet.team_a} vs ${bet.team_b}`;
    } else if (bet.bet_category === 'futures') {
      const parts = bet.pick ? bet.pick.split(': ') : [bet.pick];
      label = parts.length > 1 ? `🏆 ${parts[0]} — ${parts.slice(1).join(': ')}` : `🏆 ${bet.pick}`;
    } else {
      label = `${bet.player_name} - ${bet.pick}`;
    }

    if (label.length > 95) label = label.substring(0, 95) + '...';

    const desc = `${sport} | ${bet.units}u at ${formatOdds(bet.odds_american)} | ${new Date(bet.created_at).toLocaleDateString()}`;

    return {
      label,
      value: bet.id,
      description: desc.substring(0, 100),
    };
  });

  // Store admin session for target user
  if (isAdmin) {
    closeSessions.set(interaction.user.id, { adminFor: userId });
  }

  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('closebet_select')
      .setPlaceholder('Select a bet to close')
      .addOptions(options)
  );

  await interaction.editReply({
    content: `📋 **Open Bets (${openBets.length})** — Select one to close:`,
    components: [row],
  });
}

// ─── Handle bet selection ───
async function handleBetSelect(interaction) {
  const betId = interaction.values[0];
  const bet = await db.getBet(betId);

  // Check if this is an admin session
  const adminSession = closeSessions.get(interaction.user.id);
  let sessionUserId = interaction.user.id;
  if (adminSession && adminSession.adminFor) {
    sessionUserId = adminSession.adminFor;
  }

  if (bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0) {
    const session = {
      betId,
      legs: bet.parlay_legs.sort((a, b) => a.leg_number - b.leg_number),
    };
    closeSessions.set(sessionUserId, session);
    return showParlayDashboard(interaction, session, 'update');
  }

  // Single bet — show result buttons directly
  showOverallResult(interaction, betId, 'update');
}

// ─── Parlay Dashboard ───
function buildDashboardContent(session) {
  let content = '🎰 **Parlay — Manage Legs**\n\n';

  session.legs.forEach((leg, i) => {
    const emoji = leg.status === 'open' ? '🟡' : (STATUS_EMOJI[leg.status] || '❓');
    const sport = SPORT_NAMES[leg.sport] || leg.sport;
    const statusLabel = leg.status === 'open' ? 'OPEN' : leg.status.toUpperCase();

    content += `${emoji} **Leg ${i + 1}** — ${statusLabel}\n`;
    if (leg.bet_category === 'team_game') {
      content += `   ${sport}: ${leg.team_a} vs ${leg.team_b}\n`;
      content += `   Pick: **${leg.pick}**\n`;
    } else if (leg.bet_category === 'futures') {
      const parts = leg.pick ? leg.pick.split(': ') : [leg.pick];
      const market = parts.length > 1 ? parts[0] : 'Futures';
      const selection = parts.length > 1 ? parts.slice(1).join(': ') : leg.pick;
      content += `   ${sport}: 🏆 ${market}\n`;
      content += `   Pick: **${selection}**\n`;
    } else {
      content += `   ${sport}: ${leg.player_name}\n`;
      content += `   Pick: **${leg.pick}**\n`;
    }
    content += '\n';
  });

  return content;
}

async function showParlayDashboard(interaction, session, method) {
  const content = buildDashboardContent(session);
  const components = [];

  // Select menu with ALL legs — open legs to close, closed legs to edit
  const allLegs = session.legs.map((leg, i) => ({ leg, index: i }));
  const openLegs = allLegs.filter(({ leg }) => leg.status === 'open');

  if (allLegs.length > 0) {
    const legOptions = allLegs.map(({ leg, index }) => {
      const sport = SPORT_NAMES[leg.sport] || leg.sport;
      const isOpen = leg.status === 'open';
      const statusTag = isOpen ? '' : ` [${leg.status.toUpperCase()}]`;
      let label = `Leg ${index + 1}: ${leg.pick}${statusTag}`;
      if (label.length > 95) label = label.substring(0, 95) + '...';
      return {
        label,
        value: leg.id,
        description: isOpen ? `${sport} — Close this leg`.substring(0, 100) : `${sport} — Edit result`.substring(0, 100),
      };
    });

    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('closebet_leg_select')
          .setPlaceholder('Select leg(s) to close or edit')
          .setMinValues(1)
          .setMaxValues(allLegs.length)
          .addOptions(legOptions)
      )
    );
  }

  // Action buttons
  const allClosed = openLegs.length === 0;
  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('closebet_close_whole')
      .setLabel(allClosed ? '📋 Close Entire Bet' : '📋 Close Entire Bet Now')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('closebet_done')
      .setLabel('✅ Done for Now')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(allClosed),
  );
  components.push(buttonRow);

  const msgContent = allClosed
    ? content + '**All legs are closed!** Close the entire bet to finalize, or select a leg to edit its result.'
    : content + 'Select one or more legs to close (or edit a closed leg).';

  if (method === 'update') {
    await interaction.update({ content: msgContent, components });
  } else {
    await interaction.editReply({ content: msgContent, components });
  }
}

// ─── Build a description string for a leg ───
function buildLegDescription(leg, index) {
  const sport = SPORT_NAMES[leg.sport] || leg.sport;
  let desc = `**Leg ${index + 1}**\n`;
  if (leg.bet_category === 'team_game') {
    desc += `${sport}: ${leg.team_a} vs ${leg.team_b}\n`;
    desc += `Pick: **${leg.pick}**`;
  } else if (leg.bet_category === 'futures') {
    const parts = leg.pick ? leg.pick.split(': ') : [leg.pick];
    const market = parts.length > 1 ? parts[0] : 'Futures';
    const selection = parts.length > 1 ? parts.slice(1).join(': ') : leg.pick;
    desc += `${sport}: 🏆 ${market}\n`;
    desc += `Pick: **${selection}**`;
  } else {
    desc += `${sport}: ${leg.player_name}\n`;
    desc += `Pick: **${leg.pick}**`;
  }
  return desc;
}

// ─── Handle leg selection from dashboard (supports multi-select) ───
async function handleLegSelect(interaction) {
  const selectedIds = interaction.values;
  const userId = interaction.user.id;
  const session = closeSessions.get(userId);
  if (!session) {
    return interaction.update({ content: 'Session expired. Use `/closebet` again.', components: [] });
  }

  // Store selected leg IDs for bulk operations
  session.pendingLegIds = selectedIds;
  closeSessions.set(userId, session);

  // Build description for all selected legs
  let desc = '';
  for (const legId of selectedIds) {
    const legIndex = session.legs.findIndex(l => l.id === legId);
    const leg = session.legs[legIndex];
    if (!leg) continue;
    const currentStatus = leg.status !== 'open' ? ` *(currently ${leg.status.toUpperCase()})*` : '';
    desc += buildLegDescription(leg, legIndex) + currentStatus + '\n\n';
  }

  const headerLabel = selectedIds.length === 1 ? 'this leg' : `these ${selectedIds.length} legs`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`closebet_legs_win`)
      .setLabel('✅ Win')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`closebet_legs_loss`)
      .setLabel('❌ Loss')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`closebet_legs_push`)
      .setLabel('🔄 Push')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`closebet_legs_void`)
      .setLabel('⛔ Void')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`closebet_legs_back`)
      .setLabel('↩️ Back')
      .setStyle(ButtonStyle.Secondary),
  );

  await interaction.update({
    content: `🎰 **What was the result of ${headerLabel}?**\n\n${desc}`,
    components: [row],
  });
}

// ─── Handle leg result button → update all selected legs and return to dashboard ───
async function handleLegResultButton(interaction) {
  const parts = interaction.customId.split('_');
  // New format: closebet_legs_win / closebet_legs_loss / etc.
  // Old format: closebet_leg_win_<legId> (kept for backward compat)
  const result = parts[2]; // win, loss, push, void, back

  const userId = interaction.user.id;
  const session = closeSessions.get(userId);
  if (!session) {
    return interaction.update({ content: 'Session expired. Use `/closebet` again.', components: [] });
  }

  // "Back" button — return to dashboard without changes
  if (result === 'back') {
    return showParlayDashboard(interaction, session, 'update');
  }

  try {
    // Determine which legs to update
    let legIds;
    if (parts[1] === 'legs' && session.pendingLegIds?.length) {
      // Multi-select: use stored IDs from session
      legIds = session.pendingLegIds;
    } else {
      // Old single-leg format: closebet_leg_win_<legId>
      legIds = [parts[3]];
    }

    // Update all selected legs in DB
    for (const legId of legIds) {
      await db.updateParlayLegStatus(legId, result);
      const legIndex = session.legs.findIndex(l => l.id === legId);
      if (legIndex !== -1) session.legs[legIndex].status = result;
    }

    // Clear pending selection
    delete session.pendingLegIds;
    closeSessions.set(userId, session);

    // Update the channel embed to reflect leg status changes
    await updateParlayEmbed(interaction, session);

    // Return to dashboard
    return showParlayDashboard(interaction, session, 'update');
  } catch (err) {
    console.error('Error updating leg status:', err);
    await interaction.update({ content: '❌ Error updating leg. Please try again.', components: [] });
  }
}

// Update the parlay embed in the channel + mirror in open slips
async function updateParlayEmbed(interaction, session) {
  try {
    const fullBet = await db.getBet(session.betId);
    const displayName = interaction.member?.displayName || interaction.user.displayName;
    const { AttachmentBuilder } = require('discord.js');
    const imgBuffer = await generateBetCardImage(fullBet, displayName, interaction.user.displayAvatarURL());

    // Update primary message
    if (fullBet.message_id && fullBet.channel_id) {
      try {
        const channel = await interaction.client.channels.fetch(fullBet.channel_id);
        const message = await channel.messages.fetch(fullBet.message_id);
        const attachment = new AttachmentBuilder(imgBuffer, { name: 'bet-card.png' });
        const editPayload = { files: [attachment], embeds: [], attachments: [] };
        if (fullBet.share_link) editPayload.content = `🔗 **Copy this bet:** <${fullBet.share_link}>`;
        await message.edit(editPayload);
      } catch (e) {
        console.warn('Could not update parlay embed:', e.message);
      }
    }

    // Update mirror message in open slips channel
    if (fullBet.mirror_message_id && fullBet.mirror_channel_id) {
      try {
        const mirrorChannel = await interaction.client.channels.fetch(fullBet.mirror_channel_id);
        const mirrorMsg = await mirrorChannel.messages.fetch(fullBet.mirror_message_id);
        const mirrorAttachment = new AttachmentBuilder(imgBuffer, { name: 'bet-card.png' });
        const mirrorPayload = { files: [mirrorAttachment], embeds: [], attachments: [] };
        if (mirrorMsg.components?.length) mirrorPayload.components = mirrorMsg.components;
        if (fullBet.share_link) mirrorPayload.content = `🔗 **Copy this bet:** <${fullBet.share_link}>`;
        await mirrorMsg.edit(mirrorPayload);
      } catch (e) {
        console.warn('Could not update mirror parlay embed:', e.message);
      }
    }
  } catch (e) {
    console.warn('Could not update parlay embed:', e.message);
  }
}

// ─── Handle "Close Entire Bet" button ───
async function handleCloseWhole(interaction) {
  const userId = interaction.user.id;
  const session = closeSessions.get(userId);
  if (!session) {
    return interaction.update({ content: 'Session expired. Use `/closebet` again.', components: [] });
  }

  const summary = buildDashboardContent(session);
  showOverallResult(interaction, session.betId, 'update', summary);
}

// ─── Handle "Done for Now" button ───
async function handleDone(interaction) {
  closeSessions.delete(interaction.user.id);
  await interaction.update({
    content: '✅ **Leg updates saved.** The bet remains open. Use `/closebet` again when more legs finish.',
    components: [],
  });
}

// ─── Show overall bet result buttons ───
async function showOverallResult(interaction, betId, method, prefix = '') {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`closebet_result_win_${betId}`)
      .setLabel('✅ Win')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`closebet_result_loss_${betId}`)
      .setLabel('❌ Loss')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`closebet_result_push_${betId}`)
      .setLabel('🔄 Push')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`closebet_result_void_${betId}`)
      .setLabel('⛔ Void')
      .setStyle(ButtonStyle.Secondary),
  );

  const content = `${prefix}**What is the overall bet result?**`;

  if (method === 'update') {
    await interaction.update({ content, components: [row] });
  } else {
    await interaction.editReply({ content, components: [row] });
  }
}

// ─── Handle overall result button ───
async function handleResultButton(interaction) {
  const [, , result, betId] = interaction.customId.split('_');

  try {
    await db.closeBet(betId, result);
    const fullBet = await db.getBet(betId);
    const emoji = STATUS_EMOJI[result];

    // Update the original channel message
    if (fullBet.message_id && fullBet.channel_id) {
      try {
        const channel = await interaction.client.channels.fetch(fullBet.channel_id);
        const message = await channel.messages.fetch(fullBet.message_id);
        const displayName = interaction.member?.displayName || interaction.user.displayName;
        const { AttachmentBuilder } = require('discord.js');
        const imgBuffer = await generateBetCardImage(fullBet, displayName, interaction.user.displayAvatarURL());
        const attachment = new AttachmentBuilder(imgBuffer, { name: 'bet-card.png' });
        await message.edit({ files: [attachment], embeds: [], attachments: [] });
      } catch (e) {
        console.warn('Could not update original bet message:', e.message);
      }
    }

    // Delete mirror message from open slips channel (bet is now closed)
    if (fullBet.mirror_message_id && fullBet.mirror_channel_id) {
      try {
        const mirrorChannel = await interaction.client.channels.fetch(fullBet.mirror_channel_id);
        const mirrorMsg = await mirrorChannel.messages.fetch(fullBet.mirror_message_id);
        await mirrorMsg.delete();
      } catch (e) {
        console.warn('Could not delete mirror message from open slips:', e.message);
      }
    }

    closeSessions.delete(interaction.user.id);

    await interaction.update({
      content: `${emoji} Bet closed as **${result.toUpperCase()}**!`,
      components: [],
    });

    // Trigger role update for the bettor
    try {
      const roleManager = require('../../services/roleManager');
      if (interaction.guild && fullBet.discord_id) {
        roleManager.updateUserRoles(interaction.guild, fullBet.discord_id).catch(() => {});
      }
    } catch (e) { /* role manager not critical */ }

    // Check for win streak and notify
    if (result === 'win') {
      checkAndNotifyStreak(interaction.client, fullBet, interaction.guildId).catch(e =>
        console.error('[Streak] Notification error:', e.message)
      );
    }
  } catch (err) {
    if (err.code === 'PAYOUT_NEEDED') {
      return interaction.update({ content: `💵 ${err.message} You can do that in the app.`, components: [] });
    }
    console.error('Error closing bet:', err);
    await interaction.update({ content: '❌ Error closing bet.', components: [] });
  }
}

module.exports = {
  command,
  execute,
  handleBetSelect,
  handleLegSelect,
  handleLegResultButton,
  handleCloseWhole,
  handleDone,
  handleResultButton,
};
