// "Notify me" button: lets members turn the AI Picks ping on and off.
const { MessageFlags } = require('discord.js');

const BUTTON_ID = 'royal_notify';
const ROLE_NAME = 'AI Picks';

async function handleNotifyButton(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const role = interaction.guild.roles.cache.find(r => r.name === ROLE_NAME);
    if (!role) throw new Error(`No "${ROLE_NAME}" role`);
    const member = await interaction.guild.members.fetch(interaction.user.id);
    const on = !member.roles.cache.has(role.id);
    await member.roles[on ? 'add' : 'remove'](role.id, 'Notify me button');
    await interaction.editReply(on
      ? "🔔 You're in. You'll get a ping when Royal Robot posts. Tap again to turn it off."
      : '🔕 Pings are off. Tap again to turn them back on.');
  } catch (err) {
    console.error('[Notify] Button error:', err.message);
    await interaction.editReply('Something went wrong. Please try again, or tell an admin.');
  }
}

module.exports = { BUTTON_ID, handleNotifyButton };
