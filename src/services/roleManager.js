// Keeps Discord roles in step with the Royal Court standings.
const fs = require('fs');
const path = require('path');
const { RANKS, RANK_ORDER, LADDER, TITLES, KING_ID, ROCK_ID } = require('../utils/courtRanks');
const { getStandings } = require('./courtData');
const { announceRankUp } = require('./courtPosts');

const ICON_DIR = path.join(__dirname, '..', 'assets', 'role-icons', 'court');
// Badges from the old system: taken off members, the roles themselves are left alone
const RETIRED = ['🐐 GOAT', '🦈 Shark', '🎲 Regular', '👶 Rookie', '🎯 Sharp', '🤡 Clown', '🔥 Hot Streak',
  '❄️ Cold Streak', '🐑 Loyal Tailer', '🗿 Contrarian', '👻 Ghost', '🐋 Whale'];
const RENAMED = { king: '👑 TheKing' }; // existing role taken over under its new name

const roleCache = new Map(); // rank or title key → Discord role id
const hex = (color) => parseInt(color.slice(1), 16);

async function setupRoles(guild) {
  const roles = await guild.roles.fetch();
  const canIcon = guild.features.includes('ROLE_ICONS'); // needs Boost Level 2
  const defs = [
    ...RANK_ORDER.map(key => ({ key, ...RANKS[key], hoist: true })),
    ...Object.entries(TITLES).map(([key, def]) => ({ key, ...def, hoist: false })),
  ];
  for (const def of defs) {
    try {
      let role = roles.find(r => r.name === def.role) || roles.find(r => r.name === RENAMED[def.key]);
      const wanted = { name: def.role, colors: { primaryColor: hex(def.color) }, hoist: def.hoist };
      if (!role) role = await guild.roles.create({ ...wanted, mentionable: false, reason: 'Royal Court setup' });
      else if (role.name !== def.role || role.color !== hex(def.color) || role.hoist !== def.hoist) role = await role.edit(wanted);
      const icon = path.join(ICON_DIR, `${def.key}.png`);
      if (canIcon && !role.icon && fs.existsSync(icon)) await role.setIcon(fs.readFileSync(icon));
      roleCache.set(def.key, role.id);
    } catch (err) {
      console.error(`[Court] Could not set up role ${def.role}:`, err.message);
    }
  }
  await orderRanks(guild);
  console.log(`[Court] ${roleCache.size} roles ready`);
}

// Discord lists a member under their highest role, so the ranks must sit in order
async function orderRanks(guild) {
  await guild.roles.fetch();
  const roles = RANK_ORDER.map(key => guild.roles.cache.get(roleCache.get(key))).filter(Boolean);
  // rawPosition is Discord's own number; role.position drifts from it when roles tie
  const top = roles[0]?.rawPosition;
  if (!top) return;
  // They must also outrank the coloured ping roles, or those would take over the name colour
  const pings = [...guild.roles.cache.filter(r => r.name === 'AI Picks' || r.name.endsWith(' Alerts')).values()];
  const inOrder = roles.every((role, i) => i === 0 || roles[i - 1].comparePositionTo(role) > 0);
  if (inOrder && pings.every(ping => roles[roles.length - 1].comparePositionTo(ping) > 0)) return;
  try {
    await guild.roles.setPositions(roles.map((role, i) => ({ role: role.id, position: Math.max(1, top - i) })));
  } catch (err) {
    console.error('[Court] Could not order the rank roles:', err.message);
  }
}

async function syncRoles(guild) {
  if (roleCache.size === 0) await setupRoles(guild);
  const { season, people } = await getStandings(guild.id);
  const retired = new Set(guild.roles.cache.filter(r => RETIRED.includes(r.name)).map(r => r.id));
  const ours = new Set(roleCache.values());
  let changed = 0;

  for (const p of people.values()) {
    try {
      const member = await guild.members.fetch(p.id).catch(() => null);
      if (!member) continue;
      const wanted = new Set([p.rank, ...p.titles].map(key => roleCache.get(key)).filter(Boolean));
      const held = member.roles.cache;
      const before = RANK_ORDER.find(key => held.has(roleCache.get(key)));

      const add = [...wanted].filter(id => !held.has(id));
      const remove = [...held.keys()].filter(id => retired.has(id) || (ours.has(id) && !wanted.has(id)));
      if (remove.length) await member.roles.remove(remove, 'Royal Court');
      if (add.length) await member.roles.add(add, 'Royal Court');
      changed += add.length + remove.length;

      // Post a climb, but not the first placement or the permanent seats
      const climbed = before && p.id !== KING_ID && p.id !== ROCK_ID && RANK_ORDER.indexOf(p.rank) < RANK_ORDER.indexOf(before);
      if (climbed) {
        const from = LADDER.includes(before) ? before : 'duke';
        await announceRankUp(guild, member, { from, to: p.rank, points: p.points, season })
          .catch(e => console.error('[Court] Rank-up post failed:', e.message));
      }
    } catch (err) {
      if (err.code !== 10007) console.error(`[Court] Role update failed for ${p.id}:`, err.message);
    }
  }
  console.log(`[Court] Roles synced (${changed} changes)`);
}

// One sync at a time, so two closing bets can't announce the same climb twice
let queue = Promise.resolve();
function recalculateRoles(guild) {
  queue = queue.then(() => syncRoles(guild)).catch(err => console.error('[Court] Sync error:', err.message));
  return queue;
}

function getUserRoleBadges(member) {
  if (!member) return [];
  return Object.entries({ ...RANKS, ...TITLES })
    .filter(([key]) => member.roles.cache.has(roleCache.get(key)))
    .map(([key, def]) => ({ key, name: def.role, emoji: def.emoji, color: hex(def.color) }));
}

module.exports = { setupRoles, recalculateRoles, updateUserRoles: recalculateRoles, getUserRoleBadges };
