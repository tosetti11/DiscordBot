/**
 * Royal Robot: two solid favorites parlayed to about even money.
 * Code chooses the legs from DraftKings moneylines (via ESPN); AI only writes the blurb.
 */
const { toDecimal, toAmerican } = require('../utils/parlayMath');

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const UFC_ODDS = 'https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc';

// leader: the team stat leader whose absence disqualifies a favorite
// query: without it ESPN only lists a few featured college games
// soccer: a draw loses the leg. fights: one event holds many bouts, with no scores.
const SPORTS = {
  nba: { path: 'basketball/nba', leader: 'pointsPerGame', checkB2B: true },
  wnba: { path: 'basketball/wnba', leader: 'pointsPerGame', checkB2B: true },
  nhl: { path: 'hockey/nhl', leader: 'points', checkB2B: true },
  nfl: { path: 'football/nfl', leader: 'passingYards' },
  mlb: { path: 'baseball/mlb' },
  ncaa_mbb: { path: 'basketball/mens-college-basketball', query: 'groups=50&limit=400', leader: 'pointsPerGame', checkB2B: true },
  ncaa_football: { path: 'football/college-football', query: 'groups=80&limit=300', leader: 'passingYards' },
  soccer_epl: { path: 'soccer/eng.1', soccer: true },
  soccer_laliga: { path: 'soccer/esp.1', soccer: true },
  soccer_ucl: { path: 'soccer/uefa.champions', soccer: true },
  soccer_mls: { path: 'soccer/usa.1', soccer: true },
  ufc: { path: 'mma/ufc', fights: true },
};

const RULES = {
  legMin: -300,        // heaviest favorite allowed
  legMax: -200,        // lightest favorite allowed
  parlayMin: -115,
  parlayMax: 110,
  minutesBeforeStart: 15,
};

const OUT_STATUS = /^(out|doubtful|injured reserve|suspension|.*-day il)$/i;
const VOID_STATUS = ['STATUS_POSTPONED', 'STATUS_CANCELED', 'STATUS_FORFEIT', 'STATUS_ABANDONED'];
const EXTRA_TIME = ['STATUS_FINAL_AET', 'STATUS_FINAL_PEN'];

const dayKey = (date) => date.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`ESPN ${res.status}`);
  return res.json();
}

// One UFC bout, shaped like a team game so the rest of the code can read it
function fightEvent(card, fight) {
  return {
    id: fight.id,
    cardId: card.id,
    date: fight.date || card.date,
    day: dayKey(new Date(card.date)), // late bouts run past midnight but stay on the card's day
    competitions: [{
      status: fight.status,
      competitors: fight.competitors.map((c, i) => ({
        homeAway: i ? 'away' : 'home',
        winner: c.winner,
        team: { id: c.id, displayName: c.athlete?.displayName, shortDisplayName: c.athlete?.shortName, abbreviation: c.athlete?.shortName },
      })),
    }],
  };
}

async function getScoreboard(sport, day) {
  const { path, query, fights } = SPORTS[sport];
  const events = (await getJson(`${ESPN}/${path}/scoreboard?dates=${day}${query ? `&${query}` : ''}`)).events || [];
  return fights ? events.flatMap(card => card.competitions.map(fight => fightEvent(card, fight))) : events;
}

// UFC prices are not on the scoreboard, so fetch them bout by bout
async function addFightOdds(event) {
  const comp = event.competitions[0];
  if (comp.status?.type?.state !== 'pre') return;
  try {
    const item = (await getJson(`${UFC_ODDS}/events/${event.cardId}/competitions/${event.id}/odds`)).items?.[0];
    const priceFor = (athlete) => [item?.homeAthleteOdds, item?.awayAthleteOdds]
      .find(o => o?.athlete?.$ref?.match(/athletes\/(\d+)/)?.[1] === String(athlete.team.id))?.moneyLine;
    const [home, away] = comp.competitors;
    comp.odds = [{ moneyline: { home: { close: { odds: priceFor(home) } }, away: { close: { odds: priceFor(away) } } } }];
  } catch { /* no price means the bout is not considered */ }
}

function parsePrice(value) {
  if (String(value).toUpperCase() === 'EVEN') return 100;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) >= 100 ? n : null;
}

// The favorite in an upcoming game, if its price is in range
function legFromEvent(sport, event, now = new Date()) {
  const comp = event.competitions?.[0];
  if (comp?.status?.type?.state !== 'pre') return null;
  if (new Date(event.date) - now < RULES.minutesBeforeStart * 60_000) return null;

  const moneyline = comp.odds?.[0]?.moneyline;
  const prices = { home: parsePrice(moneyline?.home?.close?.odds), away: parsePrice(moneyline?.away?.close?.odds) };
  if (prices.home === null || prices.away === null) return null;

  const side = toDecimal(prices.home) < toDecimal(prices.away) ? 'home' : 'away';
  const odds = prices[side];
  if (odds < RULES.legMin || odds > RULES.legMax) return null;

  const team = comp.competitors.find(c => c.homeAway === side)?.team;
  const opponent = comp.competitors.find(c => c.homeAway !== side)?.team;
  if (!team || !opponent) return null;

  // Remove the sportsbook's cut to estimate the real chance (soccer also prices the draw)
  const implied = (price) => 1 / toDecimal(price);
  const draw = parsePrice(moneyline.draw?.close?.odds);
  const fair = implied(odds) / (implied(prices.home) + implied(prices.away) + (draw === null ? 0 : implied(draw)));

  return {
    sport,
    gameId: event.id,
    date: event.day || dayKey(new Date(event.date)),
    start: event.date,
    teamId: team.id,
    team: team.shortDisplayName || team.displayName,
    teamFull: team.displayName,
    opponent: opponent.displayName,
    side,
    odds,
    fair,
  };
}

// The pair with the best expected return among those paying close to even money
function choosePair(legs) {
  const low = toDecimal(RULES.parlayMin);
  const high = toDecimal(RULES.parlayMax);
  let best = null;
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      if (legs[i].gameId === legs[j].gameId) continue;
      const decimal = toDecimal(legs[i].odds) * toDecimal(legs[j].odds);
      if (decimal < low - 1e-9 || decimal > high + 1e-9) continue;
      const chance = legs[i].fair * legs[j].fair;
      if (!best || chance * decimal > best.chance * best.decimal) {
        best = { legs: [legs[i], legs[j]], decimal, chance, odds: toAmerican(decimal) };
      }
    }
  }
  return best;
}

// Why a favorite should be skipped, or null if nothing stands out
function injuryWarning(leg, summary) {
  const wanted = SPORTS[leg.sport].leader;
  if (!wanted) return null;
  const sameTeam = t => String(t.team?.id) === String(leg.teamId);
  const leader = summary.leaders?.find(sameTeam)?.leaders?.find(c => c.name === wanted)?.leaders?.[0]?.athlete;
  if (!leader) return null;
  const injury = summary.injuries?.find(sameTeam)?.injuries?.find(i => String(i.athlete?.id) === String(leader.id));
  return injury && OUT_STATUS.test(injury.status || '') ? `${leader.displayName || 'team leader'} is ${injury.status}` : null;
}

async function playedYesterday(sport, now) {
  const events = await getScoreboard(sport, dayKey(new Date(now.getTime() - 24 * 60 * 60_000)));
  return new Set(events
    .filter(e => e.competitions?.[0]?.status?.type?.completed)
    .flatMap(e => e.competitions[0].competitors.map(c => String(c.team?.id))));
}

/** Scan today's board. Returns { parlay, considered, skipped } where parlay may be null. */
async function findParlay(now = new Date()) {
  const candidates = [];
  const skipped = [];

  for (const sport of Object.keys(SPORTS)) {
    try {
      const events = await getScoreboard(sport, dayKey(now));
      if (SPORTS[sport].fights) await Promise.all(events.map(addFightOdds));
      const legs = events.map(e => legFromEvent(sport, e, now)).filter(Boolean);
      if (!legs.length) continue;
      const tired = SPORTS[sport].checkB2B ? await playedYesterday(sport, now) : new Set();

      for (const leg of legs) {
        let warning = tired.has(String(leg.teamId)) ? 'played yesterday' : null;
        if (!warning && SPORTS[sport].leader) {
          try {
            const summary = await getJson(`${ESPN}/${SPORTS[sport].path}/summary?event=${leg.gameId}`);
            warning = injuryWarning(leg, summary);
          } catch {
            warning = 'could not check injuries';
          }
        }
        if (warning) skipped.push(`${leg.teamFull} (${leg.odds}): ${warning}`);
        else candidates.push(leg);
      }
    } catch (err) {
      console.warn(`[Royal Robot] ${sport} scan failed: ${err.message}`);
    }
  }

  return { parlay: choosePair(candidates), considered: candidates, skipped };
}

function plainWriteup({ legs, odds, chance }) {
  const parts = legs.map(l => `${l.teamFull} (${l.odds}, about ${Math.round(l.fair * 100)}% to win)`);
  return `${parts.join(' and ')} combine for ${odds > 0 ? '+' : ''}${odds}. The market puts both hitting at about ${Math.round(chance * 100)}%.`;
}

/** Two sentences about the picks, using only the facts passed in. */
async function writeReasoning(parlay, apiKey = process.env.OPENAI_API_KEY) {
  if (!apiKey) return plainWriteup(parlay);

  const matchup = (l) => (SPORTS[l.sport]?.fights ? `fight against ${l.opponent}` : `${l.side} game against ${l.opponent}`);
  const facts = parlay.legs.map((l, i) =>
    `Leg ${i + 1}: ${l.teamFull} moneyline ${l.odds}, ${matchup(l)}, market win chance ${Math.round(l.fair * 100)}%`).join('\n');
  const prompt = `Write exactly 2 short sentences presenting a two-leg parlay called Royal Robot.
Use ONLY these facts. Do not add stats, records, injuries, history or news. Do not call it a lock or guaranteed.

${facts}
Parlay odds: ${parlay.odds}. Chance both hit: ${Math.round(parlay.chance * 100)}%.`;

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.ROBO_ROYAL_MODEL || 'gpt-6.2-sol',
        messages: [{ role: 'user', content: prompt }],
        max_completion_tokens: 2000,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await res.json();
    if (data.error) console.warn(`[Royal Robot] Write-up model error: ${data.error.message}`);
    return data.choices?.[0]?.message?.content?.trim() || plainWriteup(parlay);
  } catch (err) {
    console.warn(`[Royal Robot] Write-up failed: ${err.message}`);
    return plainWriteup(parlay);
  }
}

// Result of one leg from its ESPN event, or null while it is still open
function legResult(leg, event) {
  const comp = event?.competitions?.[0];
  const status = comp?.status?.type;
  if (!status) return null;
  if (VOID_STATUS.includes(status.name)) return { result: 'void' };
  if (!status.completed) return null;

  const mine = comp.competitors.find(c => String(c.team?.id) === String(leg.teamId));
  const theirs = comp.competitors.find(c => c !== mine);
  if (!mine || !theirs) return null;
  const { soccer, fights } = SPORTS[leg.sport] || {};
  // A draw or no contest in a fight returns the stake
  if (fights) return { result: mine.winner ? 'win' : theirs.winner ? 'loss' : 'push' };

  // Soccer moneylines settle on 90 minutes, so ignore extra time and shootouts
  const goals = (side) => comp.details.filter(g => g.scoringPlay && !g.shootout
    && parseInt(g.clock?.displayValue, 10) <= 90 && String(g.team?.id) === String(side.team.id)).length;
  const regulation = soccer && EXTRA_TIME.includes(status.name);
  if (regulation && !comp.details) return null;
  const a = regulation ? goals(mine) : Number(mine.score);
  const b = regulation ? goals(theirs) : Number(theirs.score);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const level = soccer ? 'loss' : 'push';
  return { result: a > b ? 'win' : a < b ? 'loss' : level, score: `${a}-${b}` };
}

/** Fill in results for any finished legs. */
async function gradeLegs(legs) {
  return Promise.all(legs.map(async (leg) => {
    if (leg.result) return leg;
    const events = await getScoreboard(leg.sport, leg.date);
    const event = events.find(e => e.id === leg.gameId);
    // A scrapped bout vanishes from the card: void it once the rest of the card is over
    const scrapped = !event && SPORTS[leg.sport].fights && events.length > 0
      && events.every(e => e.competitions[0].status?.type?.completed);
    const outcome = scrapped ? { result: 'void' } : legResult(leg, event);
    return outcome ? { ...leg, ...outcome } : leg;
  }));
}

// Where a leg stands right now: pre, ahead, behind, tied, or its final result
function liveLeg(leg, event) {
  const comp = event?.competitions?.[0];
  const mine = comp?.competitors.find(c => String(c.team?.id) === String(leg.teamId));
  const theirs = comp?.competitors.find(c => c !== mine);
  const type = comp?.status?.type;
  const outcome = leg.result ? { result: leg.result } : legResult(leg, event);
  const started = Boolean(mine && theirs && type && type.state !== 'pre');
  const scored = started && !SPORTS[leg.sport]?.fights;
  const score = scored ? Number(mine.score) : null;
  const oppScore = scored ? Number(theirs.score) : null;

  let status = outcome?.result || 'pre';
  if (!outcome && started) status = !scored ? 'live' : score > oppScore ? 'ahead' : score < oppScore ? 'behind' : 'tied';

  return {
    ...leg,
    status,
    score,
    oppScore,
    abbr: mine?.team?.abbreviation || leg.team,
    oppAbbr: theirs?.team?.abbreviation || leg.opponent,
    clock: type?.shortDetail || '',
    // Nothing more will change for this game
    over: Boolean(type?.completed) || status === 'void',
  };
}

async function liveLegs(legs) {
  return Promise.all(legs.map(async (leg) => {
    const events = await getScoreboard(leg.sport, leg.date);
    return liveLeg(leg, events.find(e => e.id === leg.gameId));
  }));
}

module.exports = {
  RULES, findParlay, writeReasoning, gradeLegs, liveLegs,
  // exported for tests
  legFromEvent, choosePair, injuryWarning, legResult, liveLeg,
};
