/**
 * Prediction-market tickets (Kalshi, Robinhood event contracts).
 * These show a Yes/No contract with a cost and payout instead of odds,
 * and often no opponent, sport or game time.
 */
const espn = require('./espn');

// Added to the slip scanner prompt
const PREDICTION_PROMPT = `- PREDICTION MARKET TICKETS (Kalshi, Robinhood): These show "Yes" or "No" contracts bought at a price in cents, e.g. "KENTST -2.5", "Yes 1,120 @$0.61", "Total cost $699.73", "Payout if correct $1,120.00". For these, ALSO add this field to the JSON: "marketTicket": { "side": "<Yes or No>", "contracts": <number>, "price": <price per contract in dollars>, "totalCost": <number or null>, "payout": <number or null> }. Fill the other fields from the contract TITLE exactly as written, as if the side were Yes (the server handles No): "TEAM -2.5" is wagerType "spread" with spreadValue "-2.5"; a title that is only a team (or "Will TEAM win") is "moneyline"; "Over 145.5 points" is "total". Expand team codes to the school or team name (e.g. "KENTST" is "Kent State"). Return betType "single" for one contract. THIS OVERRIDES the rules about requiring both teams: if the opponent is not visible on the ticket, set teamB to null. Never guess an opponent or a game time. Leave oddsAmerican null.
- PREDICTION MARKET COMBOS (e.g. Kalshi "3 pick combo"): Return betType "parlay" with one leg per pick, and a top-level "marketTicket": { "totalCost": <the "Cost" amount>, "payout": <the "Max payout" amount, NEVER "Current value"> }. "TEAM wins by over 1.5 goals/points/runs" is wagerType "spread" with spreadValue "-1.5" and teamA the team named in the pick; teamB is the other team in that leg's matchup line. Build each leg's eventStartTime from its own game time and the date printed on the ticket. If a leg is a "No" pick, set "side": "No" on that leg and fill it as if it were Yes. Ignore the per-leg multipliers (like "2.24x"). Leave oddsAmerican null.`;

const COLLEGE = ['ncaa_football', 'ncaa_mbb', 'ncaa_wbb'];
const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[$,]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\bst$/, 'state').trim();

// Odds and stake come from the money on the ticket, so fees are included
function priceTicket(ticket) {
  const contracts = num(ticket.contracts);
  const price = num(ticket.price);
  const cost = num(ticket.totalCost) ?? (contracts && price ? contracts * price : null);
  const payout = num(ticket.payout) ?? contracts; // each contract pays $1
  let ratio = null; // profit per $1 staked
  if (cost && payout && payout > cost) ratio = (payout - cost) / cost;
  else if (price > 0 && price < 1) ratio = (1 - price) / price;
  const odds = ratio === null ? null
    : ratio > 1 ? `+${Math.round(ratio * 100)}` : `-${Math.round(100 / ratio)}`;
  return { odds, wager: cost ? Math.round(cost * 100) / 100 : null };
}

// Exact name matches only, so "Michigan" never matches "Michigan State"
function sideOf(team, game) {
  const needle = norm(team);
  return ['home', 'away'].find((side) => {
    const t = game[side];
    const nickname = norm(t.name).replace(norm(t.shortName), '').trim();
    return [t.name, t.shortName, t.abbreviation].some((n) => norm(n) === needle)
      || (nickname && norm(t.name) === `${needle} ${nickname}`);
  }) || null;
}

function formatStart(iso) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.weekday} ${parts.month} ${parts.day} ${parts.hour}:${parts.minute} ${parts.dayPeriod} ET`;
}

// "No" on a pick backs the other side. Returns false if it can't be flipped.
function flipPick(item) {
  if (item.wagerType === 'total') {
    item.overUnder = item.overUnder === 'Over' ? 'Under' : 'Over';
    return true;
  }
  if (!item.teamB || !['spread', 'moneyline'].includes(item.wagerType)) return false;
  [item.teamA, item.teamB] = [item.teamB, item.teamA];
  const line = num(item.spreadValue);
  if (item.wagerType === 'spread' && line !== null) item.spreadValue = line > 0 ? `-${line}` : `+${-line}`;
  return true;
}
const isNoSide = (side) => String(side).toLowerCase() === 'no';

// The team's next unfinished game within a week, in each possible sport
async function findGames(team, sport, now = new Date()) {
  const sports = !sport || sport === 'other' || COLLEGE.includes(sport) ? [...new Set([...COLLEGE, sport])] : [sport];
  const dates = Array.from({ length: 8 }, (_, i) => new Date(now.getTime() + i * 86400000)
    .toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, ''));
  const found = await Promise.all(sports.filter(Boolean).map(async (s) => {
    for (const date of dates) {
      for (const game of await espn.getTodaysGames(s, date)) {
        const side = !game.completed && sideOf(team, game);
        if (side) return { sport: s, game, side };
      }
    }
    return null;
  }));
  return found.filter(Boolean).sort((a, b) => new Date(a.game.startTime) - new Date(b.game.startTime));
}

/** Fill in odds, stake and matchup on a scanned prediction-market ticket (mutates item). */
async function applyPredictionTicket(item) {
  const ticket = item?.marketTicket;
  if (!ticket) return item;

  const warnings = [];
  const { odds, wager } = priceTicket(ticket);
  if (odds) item.oddsAmerican = odds;
  if (wager) item.wagerAmount = wager;

  const isNo = isNoSide(ticket.side);

  if (item.legs) {
    // Combos list both teams on each leg, so only odds and "No" legs need work
    item.legs.forEach((leg, i) => {
      if (isNoSide(leg.side) && !flipPick(leg)) warnings.push(`Leg ${i + 1} is a NO pick, so check it`);
    });
    if (!odds) warnings.push('No payout on the ticket, so enter the odds');
  } else if (item.betCategory === 'team_game' && item.teamA) {
    item.eventStartTime = null; // only trust a time from the schedule
    const matches = item.wagerType === 'total' && item.teamB ? [] : await findGames(item.teamA, item.sport);
    if (matches.length) {
      const { sport, game, side } = matches[0];
      item.sport = sport;
      item.teamA = game[side].shortName;
      item.teamB = game[side === 'home' ? 'away' : 'home'].shortName;
      item.eventStartTime = formatStart(game.startTime);
      warnings.push(`Check the game: ${game.name}, ${item.eventStartTime}`);
      if (matches.length > 1) warnings.push('This team has games in more than one sport, so check the sport');
    } else {
      warnings.push('No upcoming game found, so check the opponent and time');
    }
    if (isNo && !flipPick(item)) warnings.push('This is a NO contract, so flip the pick to the other side');
  } else if (isNo && !flipPick(item)) {
    warnings.push('This is a NO contract, so check the pick');
  }

  item.warnings = warnings;
  return item;
}

module.exports = { PREDICTION_PROMPT, applyPredictionTicket, priceTicket, sideOf };
