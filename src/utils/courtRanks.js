// The Royal Court: ranks, titles and Crown Points. Pure logic, no database or Discord.
const { toDecimal } = require('./parlayMath');

const KING_ID = '1246525685749649441';
const ROCK_ID = '1464701160882442271';

const POINTS = { lossCost: 3, winCap: 40, perSlip: 1, slipsPerDay: 3, tailShare: 0.5 };
const HAND_MINIMUM = 30;   // no Hand of the King until someone earns it
const JESTER_SLIPS = 3;    // too few slips is not enough to be the worst
const LOYAL_TAILS = 3;
const HOT_HAND_WINS = 3;

// color/dark: crest and card colours. role: Discord role name
const RANKS = {
  king: { name: 'The King', role: '👑 The King', emoji: '👑', color: '#F2BE2E', dark: '#6B4A00' },
  rock: { name: 'The Rock Lord', role: '🪨 The Rock Lord', emoji: '🪨', color: '#46E0C8', dark: '#06483F' },
  hand: { name: 'Hand of the King', role: '⚜️ Hand of the King', emoji: '⚜️', color: '#FF5C6C', dark: '#6A0A18' },
  duke: { name: 'Duke', role: '💎 Duke', emoji: '💎', color: '#6FA8FF', dark: '#0E2F6B', points: 120 },
  lord: { name: 'Lord', role: '🏰 Lord', emoji: '🏰', color: '#B987FF', dark: '#33136B', points: 70 },
  knight: { name: 'Knight', role: '⚔️ Knight', emoji: '⚔️', color: '#C9D3E3', dark: '#2E3A52', points: 30 },
  squire: { name: 'Squire', role: '🛡️ Squire', emoji: '🛡️', color: '#58D17A', dark: '#0E4420', points: 10 },
  peasant: { name: 'Peasant', role: '🪙 Peasant', emoji: '🪙', color: '#C99560', dark: '#4A2C12', points: 0 },
};
const RANK_ORDER = Object.keys(RANKS); // highest first
const LADDER = ['peasant', 'squire', 'knight', 'lord', 'duke'];

const TITLES = {
  hothand: { name: 'Hot Hand', role: '🔥 Hot Hand', emoji: '🔥', color: '#FF7A1A' },
  jester: { name: 'Court Jester', role: '🤡 Court Jester', emoji: '🤡', color: '#9B59B6' },
  loyal: { name: 'Loyal Subject', role: '🐑 Loyal Subject', emoji: '🐑', color: '#E67E22' },
};

const etDay = (value) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const seasonOf = (value) => etDay(value).slice(0, 7);
const SETTLED = ['win', 'loss', 'push'];

function slipValue(bet) {
  if (bet.status === 'win') return Math.min(POINTS.winCap, Math.round(10 * (toDecimal(bet.odds_american || -110) - 1)));
  return bet.status === 'loss' ? -POINTS.lossCost : 0;
}

const rankForPoints = (points) => [...LADDER].reverse().find(key => points >= RANKS[key].points);

/**
 * Everyone who has ever posted or tailed a slip, with their standing for one season (YYYY-MM).
 * bets: {id, discord_id, status, odds_american, created_at, closed_at, is_retro}
 * tails: {bet_id, tailer_discord_id, tailed}
 */
function computeStandings({ bets, tails, season }) {
  const people = new Map();
  const person = (id) => {
    if (!people.has(id)) people.set(id, { id, raw: 0, wins: 0, losses: 0, slips: 0, tails: 0, results: [], titles: [] });
    return people.get(id);
  };
  person(KING_ID);
  person(ROCK_ID);

  const inSeason = (bet) => SETTLED.includes(bet.status) && !bet.is_retro && seasonOf(bet.closed_at || bet.created_at) === season;
  const dayCount = new Map();
  for (const bet of [...bets].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))) {
    const p = person(bet.discord_id);
    if ((bet.status === 'win' || bet.status === 'loss') && !bet.is_retro) p.results.push(bet);
    if (!inSeason(bet)) continue;
    const key = `${bet.discord_id}:${etDay(bet.created_at)}`;
    dayCount.set(key, (dayCount.get(key) || 0) + 1);
    p.raw += slipValue(bet) + (dayCount.get(key) <= POINTS.slipsPerDay ? POINTS.perSlip : 0);
    p.slips += 1;
    if (bet.status === 'win') p.wins += 1;
    if (bet.status === 'loss') p.losses += 1;
  }

  const byId = new Map(bets.map(b => [b.id, b]));
  for (const tail of tails) {
    const p = person(tail.tailer_discord_id);
    const bet = byId.get(tail.bet_id);
    if (!tail.tailed || !bet || bet.discord_id === tail.tailer_discord_id || !inSeason(bet)) continue;
    p.raw += slipValue(bet) * POINTS.tailShare;
    p.tails += 1;
  }

  for (const p of people.values()) {
    p.points = Math.max(0, Math.round(p.raw));
    p.rank = p.id === KING_ID ? 'king' : p.id === ROCK_ID ? 'rock' : rankForPoints(p.points);

    // Current win streak, counted only while its latest win is from this season
    p.results.sort((a, b) => new Date(b.closed_at || b.created_at) - new Date(a.closed_at || a.created_at));
    const firstLoss = p.results.findIndex(b => b.status !== 'win');
    const latest = p.results[0];
    p.streak = latest && seasonOf(latest.closed_at || latest.created_at) === season
      ? (firstLoss === -1 ? p.results.length : firstLoss) : 0;
    delete p.results;
    if (p.streak >= HOT_HAND_WINS) p.titles.push('hothand');
  }

  const ladder = [...people.values()]
    .filter(p => p.id !== KING_ID && p.id !== ROCK_ID)
    .sort((a, b) => b.raw - a.raw || b.wins - a.wins || b.slips - a.slips || a.id.localeCompare(b.id));
  ladder.forEach((p, i) => { p.position = i + 1; });

  if (ladder[0]?.points >= HAND_MINIMUM) ladder[0].rank = 'hand';

  // One Jester: the lowest score among those who played enough. Never the King or the Rock Lord.
  const played = ladder.filter(p => p.slips >= JESTER_SLIPS);
  if (played.length > 1) played[played.length - 1].titles.push('jester');

  const loyal = ladder.filter(p => p.tails >= LOYAL_TAILS).sort((a, b) => b.tails - a.tails || b.raw - a.raw)[0];
  if (loyal) loyal.titles.push('loyal');

  return { season, people, ladder };
}

module.exports = {
  KING_ID, ROCK_ID, RANKS, RANK_ORDER, LADDER, TITLES, POINTS,
  computeStandings, rankForPoints, slipValue, seasonOf,
};
