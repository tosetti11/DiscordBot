// AP Top 25 (men's college basketball) from ESPN's public rankings feed, used to keep the college board to ranked teams.
// Cached for an hour; if ESPN is down the last good list is used.
const URL = 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/rankings';
const TTL_MS = 60 * 60_000;

let cache = { at: 0, teams: [] };

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
// Spellings that differ between the feeds
const ALIAS = { connecticut: 'uconn', saintjohns: 'stjohns', mississippi: 'oleMiss'.toLowerCase(), olemiss: 'olemiss', miamifl: 'miami', miamiflorida: 'miami', utahst: 'utahstate', michiganst: 'michiganstate' };
const canon = (s) => { const n = norm(s).replace(/university$/, ''); return ALIAS[n] || n; };

async function load() {
  if (Date.now() - cache.at < TTL_MS && cache.teams.length) return cache.teams;
  try {
    const res = await fetch(URL, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`ESPN ${res.status}`);
    const j = await res.json();
    const poll = (j.rankings || []).find(r => /^AP/i.test(r.name)) || (j.rankings || [])[0];
    const teams = (poll?.ranks || []).map(r => ({ rank: r.current, key: canon(r.team.location) }));
    if (teams.length) cache = { at: Date.now(), teams };
  } catch (e) {
    console.error('[Ranks] fetch failed:', e.message);
  }
  return cache.teams;
}

/** Keeps only games with an AP Top 25 team and tags g.awayRank / g.homeRank. */
async function rankedOnly(games) {
  const teams = await load();
  const rankOf = (name) => teams.find(t => t.key === canon(name))?.rank || null;
  return games
    .map(g => ({ ...g, awayRank: rankOf(g.away), homeRank: rankOf(g.home) }))
    .filter(g => g.awayRank || g.homeRank);
}

module.exports = { rankedOnly, canon };
