/**
 * Render every non-bet-slip card (AI, golf, MLB, profile, scoreboard, streak,
 * Content Studio) to PNG files with sample data. Local only: nothing is posted
 * to Discord and the database is not touched. Bet slips: preview-bet-cards.js.
 *
 *   node scripts/preview-cards.js [outputDir]
 */
const fs = require('fs');
const path = require('path');
const ai = require('../src/utils/aiPickCardImage');
const golf = require('../src/utils/golfPickCardImage');
const mlb = require('../src/utils/mlbAnalysisCardImage');
const { generateProfileCardImage } = require('../src/utils/profileCardImage');
const scoreboard = require('../src/utils/scoreboardImage');
const { generateContentImage } = require('../src/utils/contentImage');
const streaks = require('../src/utils/streakCardImage');
const { KING_DISCORD_ID } = require('../src/utils/betCardLayout');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'previews'));

const record = { wins: 12, losses: 7, pushes: 1 };
const legs = [
  { sport: 'nba', team: 'Raptors', teamFull: 'Toronto Raptors', opponent: 'Washington Wizards', side: 'home', odds: -260, fair: 0.70, start: '2026-12-11T00:00:00Z' },
  { sport: 'nhl', team: 'Avalanche', teamFull: 'Colorado Avalanche', opponent: 'San Jose Sharks', side: 'away', odds: -250, fair: 0.69, start: '2026-12-11T02:30:00Z' },
];
const robo = {
  pick_type: 'robo_royal', sport: 'mixed', odds_american: -106, confidence: 48, market_implied_probability: 48.3,
  pick: 'Raptors ML + Avalanche ML', prop_description: JSON.stringify({ legs }),
  reasoning: 'Toronto and Colorado are both market favorites at better than two in three. Together they pay close to even money.',
};
const closedRobo = {
  ...robo, status: 'win', pick_date: '2026-12-10',
  prop_description: JSON.stringify({ legs: legs.map(l => ({ ...l, result: 'win', score: '114-98' })) }),
};
const recap = {
  record: { ...record, units: 3.4 }, maxStreak: 5, wins: 12, losses: 7,
  sportBreakdown: { nba: { wins: 7, losses: 3, pushes: 0 }, mixed: { wins: 5, losses: 4, pushes: 1 } },
  picks: [closedRobo],
};

const h2h = { team_a: 'Scottie Scheffler', team_b: 'Nicolai Højgaard', player_name: 'Scottie Scheffler', prop_description: 'Tournament Matchup • DraftKings', tournament_name: 'Hero World Challenge', odds_american: -145, confidence: 82, reasoning: 'Sample reasoning about recent form and course fit.' };
const roundPick = { player_name: 'Ludvig Åberg', line: 69.5, pick_side: 'Under', odds_american: -115, confidence: 78, tournament_name: 'Hero World Challenge', round_label: 'Round 2', reasoning: 'Sample reasoning about recent scoring.' };
const golfResults = [
  { status: 'win', pick: 'Scottie Scheffler over Nicolai Højgaard', final_score: '-14 vs -9' },
  { status: 'loss', pick: 'Rory McIlroy over Collin Morikawa', final_score: '-8 vs -11' },
];

const game = (id, extra) => ({ status: 'pending', away_abbr: 'NYY', home_abbr: 'BOS', away_pitcher: 'Gerrit Cole', home_pitcher: 'Garrett Crochet', event_start_time: '2026-07-10T23:10:00Z', suggestion: 'NRFI', confidence: 68, odds: '-120', espn_game_id: `${id}_home`, ...extra });
const mlbRecord = { hits: 41, misses: 29, pushes: 2 };
const slate = (suggestions) => suggestions.map((suggestion, i) => game(i, {
  suggestion,
  status: ['hit', 'miss', 'pending'][i % 3],
  actual_result: ['0 runs in the 1st', '2 runs in the 1st', null][i % 3],
  game_number: i === 2 ? 2 : 1,
}));

const stats = {
  wins: 64, losses: 41, pushes: 3, total: 112, open: 4, winPct: 61, roi: 8.4, netUnits: 17.35, avgOdds: -108,
  bestSport: { name: 'NBA', record: '30-14', winPct: 68 }, worstSport: { name: 'NFL', record: '8-11', winPct: 42 },
  favBetType: { name: 'Spread', count: 51 }, streak: { count: 4, type: 'win' }, bestStreak: { count: 9 }, worstStreak: { count: 5 },
  biggestWin: { payout: 12.5, pick: '5-Leg Parlay' },
  topTeams: [{ team: 'Lakers', record: '9-3', netUnits: 6.2 }, { team: 'Chiefs', record: '5-2', netUnits: 3.1 }],
};
const profile = { displayName: 'SampleUser', stats, badges: [{ emoji: '🔥', name: '🔥 Hot Hand' }, { emoji: '🐳', name: 'Whale' }], memberSince: 'Mar 2025' };

const team = (abbreviation, color, score, rec) => ({ abbreviation, color, score, record: rec });
const live = { sport: 'nba', state: 'in', period: 3, clock: '4:12', broadcast: 'ESPN', away: team('LAL', '#552583', 78, '14-8'), home: team('BOS', '#007A33', 74, '17-5') };
const board = [live, { ...live, state: 'post', away: team('NYK', '#006BB6', 99), home: team('MIA', '#98002E', 104) }, { ...live, state: 'pre', startTime: '2026-12-11T01:00:00Z' }];
const props = [
  { playerName: 'LeBron James', direction: 'over', line: 24.5, currentStat: 27, stat: 'pts', status: 'hit' },
  { playerName: 'Jayson Tatum', direction: 'over', line: 8.5, currentStat: 6, stat: 'reb', status: 'close' },
];

const table = {
  title: 'Weekly Leaderboard', subtitle: 'Sample data',
  columns: [{ header: 'Member' }, { header: 'Record', align: 'center' }, { header: 'Units', align: 'right' }],
  rows: [['SampleUser', '12-4', '+8.2'], ['AnotherUser', '7-9', '-2.4'], ['ThirdUser', '0-0', 0]],
  footer: 'Units are net for the week',
};

const bets = [
  { slip_number: 'SAM-050', pick: 'Lakers -4.5', bet_type: 'single', odds_american: -110, units: 2, status: 'win' },
  { slip_number: 'SAM-049', bet_type: 'parlay', parlay_legs: [{}, {}, {}], odds_american: 562, units: 1, status: 'win' },
  { slip_number: 'SAM-048', pick: 'Chiefs ML', bet_type: 'single', odds_american: -130, units: 3, status: 'loss' },
];
const week = { wins: 18, losses: 9, pushes: 1, winPct: 67, netUnits: 14.2, bets, weekStart: '2026-12-07T12:00:00Z' };

const CARDS = {
  'robo-royal-pick': () => ai.generateAiPickCardImage(robo, record, 3, 3.4),
  'robo-royal-result': () => ai.generateAiRecordImage(closedRobo, record, 4, 4.34),
  'robo-royal-monthly': () => ai.generateMonthlyRecapImage(recap, 2026, 12),
  'golf-h2h': () => golf.generateGolfPickCardImage(h2h, record, 1, 3),
  'golf-h2h-result': () => golf.generateGolfRecapImage({ status: 'win', pick: golfResults[0].pick, result_note: 'Won by 5 strokes', final_score: '-14 vs -9' }, record),
  'golf-tournament-recap': () => golf.generateGolfTournamentRecapImage(golfResults, 'Hero World Challenge', record),
  'golf-round': () => golf.generateGolfRoundOUCardImage(roundPick, record, 3, 10),
  'golf-round-result': () => golf.generateGolfRoundOUCardImage(roundPick, record, 3, 10, { status: 'win', playerScore: 67 }),
  'mlb-nrfi': () => mlb.generateNrfiCardImage(slate(['NRFI', 'YRFI', 'NRFI']), mlbRecord, 3),
  'mlb-f5': () => mlb.generateF5CardImage(slate(['NYY F5 ML', 'BOS F5 -0.5', 'Under 4.5']), mlbRecord, -2),
  'mlb-team-totals': () => mlb.generateTeamTotalCardImage(slate(['Over 4.5', 'Under 3.5', 'Over 5.5']), mlbRecord, 0),
  'profile': () => generateProfileCardImage({ ...profile, discordId: '1' }),
  'profile-king': () => generateProfileCardImage({ ...profile, displayName: 'GamblingKing', discordId: KING_DISCORD_ID }),
  'scoreboard': () => scoreboard.generateScoreboardImage(live, props),
  'scoreboard-multi': () => scoreboard.generateMultiScoreboardImage(board, 'nba'),
  'content-studio': () => generateContentImage(table),
  'streak': () => streaks.generateStreakCardImage('SampleUser', 3, bets.slice(0, 3), false, '1'),
  'streak-heater': () => streaks.generateStreakCardImage('SampleUser', 6, bets, true, '1'),
  'streak-heater-king': () => streaks.generateStreakCardImage('GamblingKing', 6, bets, true, KING_DISCORD_ID),
  'weekly-record': () => streaks.generateWeeklyRecordImage('GamblingKing', week),
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let failed = 0;
  for (const [name, draw] of Object.entries(CARDS)) {
    try {
      fs.writeFileSync(path.join(OUT, `${name}.png`), await draw());
      console.log('ok  ', name);
    } catch (err) {
      failed++;
      console.error('FAIL', name, err.message);
    }
  }
  console.log(`\n${Object.keys(CARDS).length - failed} cards written to ${OUT}`);
  process.exitCode = failed ? 1 : 0;
})();
