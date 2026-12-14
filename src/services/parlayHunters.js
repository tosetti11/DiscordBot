// Who gets the Power Parlay slip: members holding the "🎰 Parlay Hunter" role.
// Cards are drawn in several places, so the holders are kept in memory and refreshed from Discord.
const ROLE_NAME = '🎰 Parlay Hunter';
// Used until the role has been read once (and by local scripts that have no Discord client)
const FALLBACK = ['165675781715001344', '92710111822225408'];

let holders = new Set(FALLBACK);

const isHunter = (discordId) => holders.has(String(discordId));

async function refresh(client) {
  const guild = client.guilds.cache.get(process.env.DISCORD_GUILD_ID) || client.guilds.cache.first();
  if (!guild) return;
  const roles = await guild.roles.fetch();
  const role = roles.find(r => r.name === ROLE_NAME);
  if (!role) return; // keep what we have if the role is gone
  const members = await guild.members.fetch();
  holders = new Set(members.filter(m => m.roles.cache.has(role.id)).map(m => m.id));
  console.log(`[Hunters] ${holders.size} Parlay Hunter(s)`);
}

function start(client) {
  const run = () => refresh(client).catch(e => console.error('[Hunters] Refresh failed:', e.message));
  run();
  setInterval(run, 10 * 60_000);
  // Pick up a role being given or taken straight away
  client.on('guildMemberUpdate', (before, after) => {
    const role = after.guild.roles.cache.find(r => r.name === ROLE_NAME);
    if (!role) return;
    if (after.roles.cache.has(role.id)) holders.add(after.id); else holders.delete(after.id);
  });
}

module.exports = { ROLE_NAME, isHunter, start, refresh };
