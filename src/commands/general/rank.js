const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { getStandings } = require('../../services/courtData');
const { generateRankCard } = require('../../utils/courtCards');

const command = new SlashCommandBuilder()
  .setName('rank')
  .setDescription('👑 Your place in the Royal Court')
  .addUserOption(o => o.setName('member').setDescription('Look up someone else'));

async function execute(interaction) {
  await interaction.deferReply();
  try {
    const user = interaction.options.getUser('member') || interaction.user;
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    const { season, people } = await getStandings(interaction.guildId);
    const standing = people.get(user.id)
      || { id: user.id, rank: 'peasant', points: 0, wins: 0, losses: 0, tails: 0, titles: [] };
    const image = await generateRankCard(standing, member?.displayName || user.username, season);
    await interaction.editReply({ files: [new AttachmentBuilder(image, { name: 'rank.png' })] });
  } catch (err) {
    console.error('[Court] /rank error:', err.message);
    await interaction.editReply('Could not load that rank. Please try again.');
  }
}

module.exports = { command, execute };
