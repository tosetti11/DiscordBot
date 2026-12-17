const { getGameSummary, getGolfPlayerRound, getGolf2BallLive, parsePropDescription, findPlayer, MLB_API_STATS, findMlbGamePk, getMlbPlayerStats, COMPUTED_STATS } = require('../services/espn');
const { renderBetCard } = require('./betCardLayout');
const { getStreakAtPlacement } = require('../services/placementStreak');

// Short display labels for espnKeys that have verbose parsed stat names
const STAT_SHORT_LABELS = {
  '3pt': '3P FG',
  'pts': 'PTS',
  'reb': 'REB',
  'ast': 'AST',
  'stl': 'STL',
  'blk': 'BLK',
  'to': 'TO',
  'g': 'Goals',
  'sv': 'Saves',
  's': 'Shots',
  'k': 'K',
  'h': 'Hits',
  'hr': 'HR',
  'rbi': 'RBI',
};

// ── Parse event start time to YYYY-MM-DD date string ────────
const MONTH_MAP = { jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12' };
function parseEventDate(eventStartTime) {
  const fallback = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  if (!eventStartTime) return fallback;
  // Try ISO parse
  const iso = new Date(eventStartTime);
  if (!isNaN(iso.getTime())) return iso.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  // Parse "Sat Apr 11 9:40 PM ET" format
  const m = String(eventStartTime).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\b/i);
  if (m) {
    const month = MONTH_MAP[m[1].toLowerCase()];
    if (month) return `${new Date().getFullYear()}-${month}-${m[2].padStart(2, '0')}`;
  }
  return fallback;
}

// ── Live score helper ──────────────────────────────────────
async function fetchLiveScore(sport, espnGameId, wagerType) {
  if (!espnGameId || !sport) return null;
  try {
    const summary = await getGameSummary(sport, espnGameId);
    if (!summary || !summary.home) return null;

    const isNrfi = wagerType === 'nrfi' || wagerType === 'yrfi';

    if (isNrfi) {
      // NRFI/YRFI: show only 1st inning runs
      const homeInning1 = summary.linescores?.home?.[0];
      const awayInning1 = summary.linescores?.away?.[0];
      if (!homeInning1 && !awayInning1) {
        // No 1st inning data yet — game hasn't started or no linescore
        return {
          homeAbbr: summary.home.abbreviation || summary.home.name || '',
          awayAbbr: summary.away.abbreviation || summary.away.name || '',
          homeScore: '-',
          awayScore: '-',
          state: summary.state || 'pre',
          detail: summary.detail || '',
          isNrfi: true,
        };
      }
      const homeR1 = parseFloat(homeInning1?.displayValue || homeInning1?.value || '0');
      const awayR1 = parseFloat(awayInning1?.displayValue || awayInning1?.value || '0');
      // Determine if 1st inning is complete (game past inning 1)
      const inning = summary.period || 0;
      const firstInningDone = inning > 1 || summary.state === 'post';
      return {
        homeAbbr: summary.home.abbreviation || summary.home.name || '',
        awayAbbr: summary.away.abbreviation || summary.away.name || '',
        homeScore: homeR1,
        awayScore: awayR1,
        state: summary.state || 'pre',
        detail: firstInningDone ? '1st Inn Complete' : summary.detail || '',
        isNrfi: true,
      };
    }

    return {
      homeAbbr: summary.home.abbreviation || summary.home.name || '',
      awayAbbr: summary.away.abbreviation || summary.away.name || '',
      homeScore: summary.home.score ?? 0,
      awayScore: summary.away.score ?? 0,
      state: summary.state || 'pre',
      detail: summary.detail || '',
    };
  } catch { return null; }
}

// ── Batting line helper (MLB only) ─────────────────────────
async function fetchBattingLine(sport, espnGameId, playerName, teamA, teamB, eventStartTime) {
  if (!espnGameId || !playerName || !['mlb', 'kbo', 'npb'].includes(sport)) return null;
  try {
    // Check game is live/post first
    const summary = await getGameSummary(sport, espnGameId);
    if (!summary || summary.state === 'pre') return null;

    const dateStr = parseEventDate(eventStartTime);
    // Use team names from summary if not provided
    const tA = teamA || summary.home?.name || '';
    const tB = teamB || summary.away?.name || '';
    const gamePk = await findMlbGamePk(espnGameId, dateStr, tA, tB);
    if (!gamePk) return null;

    const stats = await getMlbPlayerStats(gamePk, playerName);
    if (!stats || stats.atBats === undefined) return null;

    // Use the MLB API summary field directly if available (e.g. "0-3 | BB, 2 K")
    if (stats.summary) {
      // Clean up: replace " | " with "  " for cleaner display
      return stats.summary.replace(/\s*\|\s*/g, '  ');
    }

    // Fallback: build manually
    const h = stats.hits || 0;
    const ab = stats.atBats || 0;
    let line = `${h}-${ab}`;
    const parts = [];
    if (stats.homeRuns > 0) parts.push(`${stats.homeRuns} HR`);
    if (stats.doubles > 0) parts.push(`${stats.doubles} 2B`);
    if (stats.triples > 0) parts.push(`${stats.triples} 3B`);
    if (stats.baseOnBalls > 0) parts.push(`${stats.baseOnBalls > 1 ? stats.baseOnBalls + ' ' : ''}BB`);
    if (stats.strikeOuts > 0) parts.push(`${stats.strikeOuts > 1 ? stats.strikeOuts + ' ' : ''}K`);
    if (stats.rbi > 0) parts.push(`${stats.rbi} RBI`);
    if (stats.runs > 0) parts.push(`${stats.runs} R`);
    if (stats.stolenBases > 0) parts.push(`${stats.stolenBases} SB`);
    if (parts.length) line += '  ' + parts.join(', ');
    return line;
  } catch { return null; }
}

// ── Live prop stat helper ──────────────────────────────────
async function fetchLivePropStat(sport, espnGameId, playerName, propDescription, eventStartTime) {
  if (!espnGameId || !sport || !playerName || !propDescription) return null;
  try {
    const parsed = parsePropDescription(propDescription, sport, playerName);
    if (!parsed) return null;

    const summary = await getGameSummary(sport, espnGameId);
    if (!summary || !summary.state || summary.state === 'pre') return null;

    let statVal = null;
    let rawDisplay = null; // preserves "3-7" made-attempted format for display

    // Try ESPN box score first
    const playerData = findPlayer(summary.players, playerName);
    if (playerData) {
      const rawStat = playerData.stats?.[parsed.espnKey];
      if (typeof rawStat === 'string' && rawStat.includes('-') && /^\d+-\d+$/.test(rawStat)) {
        statVal = parseFloat(rawStat.split('-')[0]) || 0;
        rawDisplay = rawStat; // keep "1-8" for display
      } else if (rawStat !== undefined) {
        statVal = parseFloat(rawStat) || 0;
      }
      // Try computed stats (e.g. hockey points = G+A, anytime TD)
      if ((statVal === null || statVal === 0) && COMPUTED_STATS[parsed.espnKey] && playerData.stats) {
        const computed = COMPUTED_STATS[parsed.espnKey](playerData.stats);
        if (computed !== null) statVal = computed;
      }
    }

    // For MLB API stats (totalBases, stolenBases, etc.), use MLB Stats API
    if ((statVal === null || statVal === 0) && MLB_API_STATS.has(parsed.espnKey) && ['mlb', 'kbo', 'npb'].includes(sport)) {
      try {
        const dateStr = parseEventDate(eventStartTime);
        const gamePk = await findMlbGamePk(espnGameId, dateStr, summary.home?.name, summary.away?.name);
        if (gamePk) {
          const mlbStats = await getMlbPlayerStats(gamePk, playerName);
          if (mlbStats) {
            statVal = parseFloat(mlbStats[parsed.espnKey]) || 0;
          }
        }
      } catch { /* MLB API unavailable, keep ESPN value */ }
    }

    // Listed in the box score with an empty stat line: hasn't played. Say so instead of showing only the score.
    if (playerData && !Object.keys(playerData.stats || {}).length) {
      statVal = 0;
      rawDisplay = summary.state === 'post' ? '— DID NOT PLAY' : '0 (NOT IN YET)';
    }

    if (statVal === null) return null;

    const label = STAT_SHORT_LABELS[parsed.espnKey] || parsed.stat.replace(/\b\w/g, c => c.toUpperCase());

    return {
      label,
      current: statVal,
      rawDisplay,      // e.g. "1-8" for 3PT FG; null for simple counts
      line: parsed.line,
      direction: parsed.direction,
    };
  } catch { return null; }
}

// ── Main generator ──

/**
 * Generate a bet card image buffer (PNG)
 * @param {Object} bet - Bet data object
 * @param {string} username - Display name
 * @param {string} [avatarUrl] - Avatar URL (unused currently, using brand logo)
 * @returns {Promise<Buffer>} PNG image buffer
 */
async function generateBetCardImage(bet, username, avatarUrl) {
  const displayName = username || bet.display_name || 'Unknown';
  const isParlay = bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0;

  // ── Fetch live score data ──
  let singleLiveScore = null;
  let legLiveScores = [];
  let golfData = null;
  let legGolfData = [];
  let matchPlayData = null;
  let legMatchPlayData = [];

  const isGolf = bet.sport?.startsWith('golf');
  const is2Ball = isGolf && (bet.wager_type === '2ball' || bet.wager_type === '3ball') && bet.match_player_a && bet.match_player_b;

  if (!isParlay && bet.espn_game_id) {
    if (is2Ball) {
      matchPlayData = await getGolf2BallLive({
        playerA: bet.match_player_a, playerA2: bet.match_player_a2,
        playerB: bet.match_player_b, playerB2: bet.match_player_b2,
        playerC: bet.match_player_c, roundNum: bet.golf_round || null
      });
    } else if (isGolf && bet.player_name) {
      golfData = bet._golfData || await getGolfPlayerRound(bet.player_name, bet.golf_round || null);
    } else {
      singleLiveScore = bet._liveScore || await fetchLiveScore(bet.sport, bet.espn_game_id, bet.wager_type);
    }
  } else if (!isParlay && is2Ball) {
    // No espn_game_id yet for 2ball — still try to fetch live data
    matchPlayData = await getGolf2BallLive({
      playerA: bet.match_player_a, playerA2: bet.match_player_a2,
      playerB: bet.match_player_b, playerB2: bet.match_player_b2,
      playerC: bet.match_player_c, roundNum: bet.golf_round || null
    }).catch(() => null);
  }
  if (isParlay && bet.parlay_legs?.length) {
    legLiveScores = await Promise.all(
      bet.parlay_legs.map(leg => {
        if (!leg.espn_game_id) return null;
        if (leg.sport?.startsWith('golf') && leg.player_name) return null; // handled by legGolfData
        if (leg.sport?.startsWith('golf') && ['2ball','3ball'].includes(leg.wager_type)) return null; // handled by legMatchPlayData
        return fetchLiveScore(leg.sport, leg.espn_game_id, leg.wager_type);
      })
    );
    legGolfData = await Promise.all(
      bet.parlay_legs.map(leg => {
        if (!leg.espn_game_id || !leg.sport?.startsWith('golf') || !leg.player_name) return null;
        return getGolfPlayerRound(leg.player_name, leg.golf_round || null);
      })
    );
    legMatchPlayData = await Promise.all(
      bet.parlay_legs.map(leg => {
        const isLeg2Ball = leg.sport?.startsWith('golf') &&
          ['2ball', '3ball'].includes(leg.wager_type) &&
          leg.match_player_a && leg.match_player_b;
        if (!isLeg2Ball) return null;
        return getGolf2BallLive({
          playerA: leg.match_player_a, playerA2: leg.match_player_a2 || null,
          playerB: leg.match_player_b, playerB2: leg.match_player_b2 || null,
          playerC: leg.match_player_c || null, roundNum: leg.golf_round || null
        }).catch(() => null);
      })
    );
  }

  // ── Fetch live prop stat data ──
  let singlePropStat = null;
  let legPropStats = [];

  if (!isParlay && bet.wager_type === 'prop' && bet.espn_game_id && bet.player_name && bet.prop_description) {
    singlePropStat = bet._propStat || await fetchLivePropStat(bet.sport, bet.espn_game_id, bet.player_name, bet.prop_description, bet.event_start_time);
  }
  if (isParlay && bet.parlay_legs?.length) {
    legPropStats = await Promise.all(
      bet.parlay_legs.map(leg => {
        if (leg.wager_type !== 'prop' || !leg.espn_game_id || !leg.player_name || !leg.prop_description) return null;
        return fetchLivePropStat(leg.sport, leg.espn_game_id, leg.player_name, leg.prop_description, leg.event_start_time || bet.event_start_time);
      })
    );
  }

  // ── Fetch batting line data (MLB only) ──
  let singleBattingLine = null;
  let legBattingLines = [];

  if (!isParlay && bet.espn_game_id && bet.player_name && ['mlb', 'kbo', 'npb'].includes(bet.sport)) {
    singleBattingLine = await fetchBattingLine(bet.sport, bet.espn_game_id, bet.player_name, null, null, bet.event_start_time);
  }
  if (isParlay && bet.parlay_legs?.length) {
    legBattingLines = await Promise.all(
      bet.parlay_legs.map(leg => {
        if (!leg.espn_game_id || !leg.player_name || !['mlb', 'kbo', 'npb'].includes(leg.sport)) return null;
        return fetchBattingLine(leg.sport, leg.espn_game_id, leg.player_name, null, null, leg.event_start_time || bet.event_start_time);
      })
    );
  }

  // A streak lookup failure should never stop the slip from posting
  const streak = await getStreakAtPlacement(bet).catch((err) => {
    console.warn('[BetCard] Streak lookup failed:', err.message);
    return { wins: 0, losses: 0 };
  });

  return renderBetCard({ ...bet, win_streak: streak.wins, loss_streak: streak.losses, month_net: streak.monthNet, streak_seed: streak.seed }, displayName, {
    single: {
      score: singleLiveScore,
      golf: golfData,
      match: matchPlayData,
      prop: singlePropStat,
      batting: singleBattingLine,
    },
    legs: isParlay ? bet.parlay_legs.map((_, i) => ({
      score: legLiveScores[i],
      golf: legGolfData[i],
      match: legMatchPlayData[i],
      prop: legPropStats[i],
      batting: legBattingLines[i],
    })) : [],
  });
}

module.exports = { generateBetCardImage };
