/**
 * Render every bet card state to PNG files. Local only: nothing is posted to
 * Discord and no database or ESPN calls are made.
 *
 *   node scripts/preview-bet-cards.js [outputDir]
 */
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { renderBetCard, KING_DISCORD_ID, BIGGUMS_DISCORD_ID } = require('../src/utils/betCardLayout');
const { POOLS, CLOWN_AT, HEATER_AT, NUCLEAR_AT } = require('../src/utils/streakDesigns');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'previews'));
GlobalFonts.registerFromPath(path.join(__dirname, '..', 'src', 'fonts', 'Inter-Variable.ttf'), 'Inter');

const base = { discord_id: '1', created_at: '2026-12-09T23:10:00Z', odds_american: -110, units: 2, status: 'open' };
const single = (extra) => ({ ...base, bet_type: 'single', sport: 'nba', wager_type: 'spread', pick: 'Lakers -4.5', team_a: 'Lakers', team_b: 'Celtics', event_start_time: 'Wed Dec 9 7:30 PM ET', slip_number: 'SAM-042', spread_value: -4.5, espn_game_id: 'sample', ...extra });
const parlay = (extra) => ({
  ...base, bet_type: 'parlay', odds_american: 562, units: 1, slip_number: 'SAM-043',
  parlay_legs: [
    { sport: 'nfl', pick: 'Chiefs ML', team_a: 'Chiefs', team_b: 'Bills', status: 'win', odds_american: -130 },
    { sport: 'nba', wager_type: 'prop', prop_description: 'Over 24.5 Points', espn_game_id: 'sample', pick: 'LeBron James o24.5 Points', player_name: 'LeBron James', status: 'open', odds_american: -115 },
    { sport: 'nhl', wager_type: 'total', spread_value: 5.5, espn_game_id: 'sample', pick: 'Rangers u5.5', team_a: 'Rangers', team_b: 'Bruins', status: 'open', odds_american: 100, event_start_time: '10:00 PM ET' },
  ],
  ...extra,
});
const parlayLive = { legs: [{}, { score: { state: 'in', awayAbbr: 'LAL', awayScore: 71, homeAbbr: 'BOS', homeScore: 68, detail: 'Q3 4:12' }, prop: { label: 'PTS', current: 18, line: 24.5, direction: 'over' } }, {}] };
const king = (bet) => ({ ...bet, discord_id: KING_DISCORD_ID, slip_number: bet.slip_number.replace('SAM', 'KIN') });
const whale = (bet) => ({ ...bet, is_whale: true, units: 10 });

const card = (bet, live, name = 'SampleUser') => ({ bet, live, name });
const KING = 'GamblingKing';

const SHEETS = {
  '1-whale': ['WHALE DICK', [
    card(whale(single({ bet_note: 'Hammering this one' }))),
    card(whale(parlay()), parlayLive),
    card(whale(single({ status: 'win' }))),
    card(whale(single({ status: 'loss' }))),
  ]],
  '2-king-whale': ['KING + WHALE DICK', [
    card(king(whale(single({ bet_note: 'Hammering this one' }))), undefined, KING),
    card(king(whale(parlay())), parlayLive, KING),
    card(king(whale(single({ status: 'win' }))), undefined, KING),
    card(king(whale(single({ status: 'loss' }))), undefined, KING),
  ]],
  '3-king': ['GAMBLINGKING', [
    card(king(single({ bet_note: 'Celtics on a back to back' })), undefined, KING),
    card(king(parlay()), parlayLive, KING),
    card(king(single({ status: 'win' })), undefined, KING),
    card(king(single({ status: 'loss' })), undefined, KING),
  ]],
  '4-members': ['EVERYONE', [
    card(single({ bet_note: 'Celtics on a back to back' })),
    card(parlay(), parlayLive),
    card(single({ status: 'win' })),
    card(single({ status: 'loss' })),
  ]],
  '5-other-results': ['PUSH · VOID · CASHED OUT · RETRO', [
    card(single({ status: 'push' })),
    card(single({ status: 'void' })),
    card(single({ status: 'cashout', cash_out_amount: 3.1 })),
    card(single({ status: 'win', is_retro: true, bet_category: 'futures', wager_type: 'futures', pick: 'NBA Championship Winner: Oklahoma City Thunder', team_a: null, team_b: null, odds_american: 12500, units: 25 })),
  ]],
  '6-live-trackers': ['LIVE TRACKERS', [
    card(single({ sport: 'mlb', wager_type: 'prop', pick: 'Shohei Ohtani o1.5 Total Bases', player_name: 'Shohei Ohtani', team_a: 'Dodgers', team_b: 'Padres' }),
      { single: { score: { state: 'in', awayAbbr: 'LAD', awayScore: 3, homeAbbr: 'SD', homeScore: 2, detail: 'Top 6th' }, prop: { label: 'Total Bases', current: 2, line: 1.5, direction: 'over' }, batting: '1-3  2B, K' } }),
    card(single({ sport: 'golf_pga', wager_type: 'prop', pick: 'Scottie Scheffler u68.5 Strokes', player_name: 'Scottie Scheffler', team_a: null, team_b: null, golf_round: 3 }),
      { single: { golf: { roundStatus: 'in', roundNum: 3, holesCompleted: 14, totalHoles: 18, roundScore: 51, roundDisplay: '-4', position: 2, overallScore: '-11' } } }),
    card(single({ sport: 'golf_pga', wager_type: '2ball', pick: 'Rory McIlroy', team_a: 'Rory McIlroy', team_b: 'Xander Schauffele', match_player_a: 'Rory McIlroy', match_player_b: 'Xander Schauffele', golf_round: 2 }),
      { single: { match: { overallStatus: 'in', roundNum: 2, tournamentName: 'The Players Championship', groupA: { displayName: 'McIlroy', roundScore: -3, strokeCount: 41, holesCompleted: 11 }, groupB: { displayName: 'Schauffele', roundScore: -1, strokeCount: 43 }, matchStatus: { label: '2 UP', ahead: true } } } }),
    card(parlay({ parlay_legs: [
      { sport: 'nba', pick: 'Lakers -4.5', team_a: 'Lakers', team_b: 'Celtics', status: 'open', odds_american: -110 },
      { sport: 'nba', pick: 'Over 221.5', team_a: 'Lakers', team_b: 'Celtics', status: 'open', odds_american: -108, period: '1st_half' },
      { sport: 'nba', pick: 'Jayson Tatum o27.5 Points', player_name: 'Jayson Tatum', team_a: 'Lakers', team_b: 'Celtics', status: 'push', odds_american: -120 },
      { sport: 'nba', pick: 'Austin Reaves u4.5 Assists', player_name: 'Austin Reaves', team_a: 'Lakers', team_b: 'Celtics', status: 'loss', odds_american: 105 },
    ], status: 'loss' })),
  ]],
};

SHEETS['7-tracking'] = ['TRACKING BADGES', [
  card(single()),
  card(single({ espn_game_id: null })),
  card(single({ sport: 'ufc', wager_type: 'moneyline', pick: 'Jon Jones by KO/TKO', fight_method: 'ko_tko', team_a: 'Jon Jones', team_b: 'Tom Aspinall' })),
  card(parlay({ parlay_legs: [
    { sport: 'nba', wager_type: 'moneyline', espn_game_id: 'sample', pick: 'Lakers ML', team_a: 'Lakers', team_b: 'Celtics', status: 'open', odds_american: -130 },
    { sport: 'nfl', wager_type: 'moneyline', pick: 'Chiefs ML', team_a: 'Chiefs', team_b: 'Bills', status: 'open', odds_american: -115 },
    { sport: 'tennis_atp', wager_type: 'futures', bet_category: 'futures', pick: 'Australian Open Winner: Sinner', status: 'open', odds_american: 120 },
  ] })),
]];

const rock = (bet) => ({ ...bet, discord_id: BIGGUMS_DISCORD_ID, slip_number: bet.slip_number.replace('SAM', 'TBI') });
SHEETS['8-tbiggums'] = ['TBIGGUMS · ROCK SOLID', [
  card(rock(single({ bet_note: 'Trust me on this one' })), undefined, 'Tbiggums'),
  card(rock(parlay()), parlayLive, 'Tbiggums'),
  card(rock(single({ status: 'win' })), undefined, 'Tbiggums'),
  card(rock(single({ status: 'loss' })), undefined, 'Tbiggums'),
  card(rock(single({ status: 'push' })), undefined, 'Tbiggums'),
  card(rock(whale(single())), undefined, 'Tbiggums'),
]];

// Two cards per row on a Discord-grey background
async function sheet(title, images) {
  const gap = 24;
  const width = images[0].width * 2 + gap * 6;
  const rows = [];
  for (let i = 0; i < images.length; i += 2) rows.push(images.slice(i, i + 2));
  const rowHeights = rows.map(r => Math.max(...r.map(img => img.height)));
  const height = 100 + rowHeights.reduce((sum, h) => sum + h + gap * 2, 0);

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#313338';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 48px Inter';
  ctx.fillText(title, gap * 2, 70);

  let y = 100;
  rows.forEach((row, r) => {
    row.forEach((img, c) => ctx.drawImage(img, gap * 2 + c * (img.width + gap * 2), y));
    y += rowHeights[r] + gap * 2;
  });
  return canvas.toBuffer('image/png');
}
// One sheet per streak pool, walking the streak up so every design shows once
const streakSheet = (file, title, base, field, from, size, name) => {
  SHEETS[file] = [title, Array.from({ length: size }, (_, i) => card(base({ [field]: from + i }), undefined, name))];
};
const plain = (extra) => single({ streak_seed: 'preview', ...extra });
const kingly = (extra) => king(plain(extra));
const rocky = (extra) => rock(plain(extra));
streakSheet('9-clown', 'LOSING STREAK', plain, 'loss_streak', CLOWN_AT, POOLS.clown.length);
streakSheet('10-heater', 'HEATER', plain, 'win_streak', HEATER_AT, 2);
streakSheet('11-nuclear', 'NUCLEAR', plain, 'win_streak', NUCLEAR_AT, POOLS.nuclear.length);
streakSheet('12-king-nuclear', 'KING NUCLEAR', kingly, 'win_streak', NUCLEAR_AT, POOLS.kingNuclear.length, KING);
streakSheet('13-crack-nuclear', 'CRACKHOUSE NUCLEAR', rocky, 'win_streak', NUCLEAR_AT, POOLS.crackNuclear.length, 'Tbiggums');
streakSheet('15-king-heater', 'KING HEATER', kingly, 'win_streak', HEATER_AT, 2, KING);
streakSheet('16-crack-heater', 'CRACKHOUSE HEATER', rocky, 'win_streak', HEATER_AT, 2, 'Tbiggums');
// States and card types on top of a streak design
SHEETS['14-streak-states'] = ['STREAK SLIP STATES', [
  card(plain({ loss_streak: 3, status: 'win' })),
  card({ ...parlay(), win_streak: 5, streak_seed: 'preview' }, parlayLive),
  card(whale(plain({ win_streak: 3 }))),
  card(kingly({ loss_streak: 9 }), undefined, KING), // never clowned
]];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const times = [];
  for (const [file, [title, cards]] of Object.entries(SHEETS)) {
    const images = [];
    for (const { bet, live, name } of cards) {
      const start = Date.now();
      const png = await renderBetCard(bet, name, live);
      times.push(Date.now() - start);
      images.push(await loadImage(png));
    }
    fs.writeFileSync(path.join(OUT, `${file}.png`), await sheet(title, images));
    console.log(`${file}.png`);
  }
  console.log(`${times.length} cards, avg ${Math.round(times.reduce((a, b) => a + b, 0) / times.length)}ms, slowest ${Math.max(...times)}ms -> ${OUT}`);
})().catch((err) => { console.error(err); process.exit(1); });
