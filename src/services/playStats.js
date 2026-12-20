/**
 * Numbers ESPN's box score doesn't carry, worked out from the play-by-play in a game summary:
 * basketball stats by half or quarter, team defense (D/ST) touchdowns, and a passer's longest completion.
 * Everything here returns null when the plays aren't clear, so nothing is graded on a guess.
 */

/** { playerId: { periodNumber: { pts, '3pt', reb, ast, stl, blk } } } */
function basketballByPeriod(json) {
  if (!json.plays?.length) return null;
  const out = {};
  const add = (person, period, key, n = 1) => {
    const id = person?.athlete?.id;
    if (!id || !period) return;
    const p = ((out[id] ||= {})[period] ||= {});
    p[key] = (p[key] || 0) + n;
  };
  for (const p of json.plays) {
    const q = p.period?.number, [a, b] = p.participants || [], text = p.text || '', type = p.type?.text || '';
    if (p.scoringPlay) {
      add(a, q, 'pts', p.scoreValue || 0);
      if (p.scoreValue === 3) add(a, q, '3pt');
      if (/\bassists?\)/i.test(text)) add(b, q, 'ast');
    } else if (/rebound/i.test(type) && !/team/i.test(type)) {
      add(a, q, 'reb');
    }
  }
  return out;
}

const PERIODS = { '1st_quarter': [1], '2nd_quarter': [2], '3rd_quarter': [3], '4th_quarter': [4] };
/** Which period numbers a part of the game covers; men's college has two halves, everyone else four quarters */
function periodNumbers(part, halvesOnly) {
  if (part === '1st_half') return halvesOnly ? [1] : [1, 2];
  if (part === '2nd_half') return halvesOnly ? [2, 3, 4, 5, 6] : [3, 4, 5, 6, 7, 8];
  return halvesOnly ? null : PERIODS[part] || null;
}

const PART_STATS = new Set(['pts', '3pt', 'reb', 'ast']);
/** A player's number for part of a basketball game, or null when it can't be worked out */
function partStat(summary, player, espnKey, part, halvesOnly) {
  const nums = periodNumbers(part, halvesOnly);
  const keys = espnKey.startsWith('sum:') ? espnKey.slice(4).split('+') : [espnKey];
  if (!summary?.byPeriod || !nums || !player?.id || !keys.every(k => PART_STATS.has(k))) return null;
  // The plays must add up to the box score, or the log is missing something
  const mine = summary.byPeriod[player.id] || {};
  const sum = (key, list) => list.reduce((t, n) => t + (mine[n]?.[key] || 0), 0);
  for (const k of keys) if (sum(k, Object.keys(mine)) !== (parseFloat(player.stats?.[k]) || 0)) return null;
  return keys.reduce((t, k) => t + sum(k, nums), 0);
}

/** Has this part of the game finished? */
function partIsOver(summary, part, halvesOnly) {
  if (summary.state === 'post') return true;
  const nums = periodNumbers(part, halvesOnly);
  if (!nums || part === '2nd_half') return false;
  return summary.period > nums[nums.length - 1];
}

/**
 * Touchdowns by each team's defense and special teams: { teamId: { td, unclear } }.
 * Counts interception, fumble, kickoff, punt and blocked-kick returns.
 */
function dstTouchdowns(json, players = {}) {
  if (!json.boxscore?.teams?.length) return null;
  const out = {};
  const defender = (name) => Object.values(players).some(p => p.name === name && p.stats?.defensive_tot !== undefined);
  for (const p of json.scoringPlays || []) {
    const id = String(p.team?.id || ''), text = String(p.text || ''), type = p.type?.text || '';
    if (!id || /safety|two-point conversion$|defensive pat/i.test(text) || /field goal good/i.test(type)) continue;
    const t = (out[id] ||= { td: 0, unclear: 0 });
    if (/\b(?:interception|kickoff|punt|fumble|field goal|fg) return\b|return of (?:a )?(?:blocked|missed)|blocked (?:punt|kick|field goal)/i.test(text)) t.td++;
    else if (/\d+ yds? (?:pass|run|rush)\b/i.test(text)) continue;
    else if (/fumble recovery/i.test(text)) {
      // Either side can fall on a loose ball in the end zone
      const who = text.match(/^(.+?)\s+(?:\d+ Yd )?Fumble Recovery/i)?.[1];
      if (/\(opponent\)|opp fumble/i.test(type) || defender(who)) t.td++;
      else if (!/\(own\)/i.test(type)) t.unclear++;
    } else if (!/field goal/i.test(text)) t.unclear++;
  }
  return out;
}

const lastName = (n) => String(n || '').replace(/\s+(jr|sr|ii|iii|iv|v)\.?$/i, '').split(/\s+/).slice(1).join(' ').toLowerCase();
/**
 * Puts each passer's longest completion in his stats as passing_long.
 * One passer on the team: it is the team's longest catch. Two or more: read it from the plays, and only
 * trust that when the plays' longest agrees with the box score's.
 */
function addLongestCompletion(json, players) {
  for (const team of json.boxscore?.players || []) {
    const group = (n) => team.statistics?.find(s => s.name === n);
    const pass = group('passing'), rec = group('receiving');
    const at = rec?.keys?.indexOf('longReception') ?? -1;
    if (!pass?.athletes?.length || at < 0) continue;
    const longest = Math.max(0, ...rec.athletes.map(a => parseFloat(a.stats[at]) || 0));
    const passers = pass.athletes.filter(a => parseInt(a.stats?.[0]) > 0);
    for (const a of pass.athletes) if (!passers.includes(a) && players[a.athlete.id]) players[a.athlete.id].stats.passing_long = 0;
    if (passers.length === 1) { if (players[passers[0].athlete.id]) players[passers[0].athlete.id].stats.passing_long = longest; continue; }
    const plays = (json.drives?.previous || []).concat(json.drives?.current || []).flatMap(d => d?.plays || []);
    const best = new Map(passers.map(a => [a, 0]));
    for (const p of plays) {
      if (!/pass reception|passing touchdown/i.test(p.type?.text || '')) continue;
      const text = String(p.text || '').toLowerCase();
      const who = passers.filter(a => text.includes(`${a.athlete.displayName[0].toLowerCase()}.${lastName(a.athlete.displayName)} pass`)
        || text.includes(`${a.athlete.displayName.toLowerCase()} pass`));
      if (who.length === 1) best.set(who[0], Math.max(best.get(who[0]), p.statYardage || 0));
    }
    if (Math.max(...best.values()) !== longest || [...best.values()].includes(0)) continue;
    for (const [a, yards] of best) if (players[a.athlete.id]) players[a.athlete.id].stats.passing_long = yards;
  }
}

module.exports = { PART_STATS, basketballByPeriod, partStat, partIsOver, periodNumbers, dstTouchdowns, addLongestCompletion };
