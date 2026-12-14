/**
 * Local-only preview of the lines boards. Pulls real DraftKings lines from SharpAPI (cached to a file so
 * repeat runs don't spend requests), adds SAMPLE movement so the arrows show, and writes PNGs. Posts nothing.
 *
 *   node scripts/preview-lines-boards.js <outputDir> [--refresh]
 */
const fs = require('fs');
const path = require('path');
const { fetchGames } = require('../src/services/sharpApi');
const { track } = require('../src/services/lineMovement');
const { render } = require('../src/utils/lineBoardImage');
const { topMoves } = require('../src/services/lineSignals');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'previews'));
const CACHE = path.join(OUT, 'lines-cache.json');
const BOARDS = [
  { file: 'lines-nfl', league: 'nfl', title: 'NFL Lines' },
  { file: 'lines-nba', league: 'nba', title: 'NBA Lines', limit: 12 },
  { file: 'lines-nhl', league: 'nhl', title: 'NHL Lines' },
  { file: 'lines-ufc', league: 'ufc', title: 'Fight Lines', moneylineOnly: true, limit: 10 },
];

// Sample moves so every arrow style is visible in the mockup
const SAMPLE = [
  { spread: -1.5, total: 1, mlHome: 3.4, mlAway: -3.4 },
  { spread: 0.5, total: -2.5, mlHome: -1.8, mlAway: 1.8 },
  { spread: 1, total: 0.5, mlHome: -2.6, mlAway: 2.6 },
  { spread: -2, total: 0, mlHome: 5.2, mlAway: -5.2 },
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let cache = {};
  if (!process.argv.includes('--refresh') && fs.existsSync(CACHE)) cache = JSON.parse(fs.readFileSync(CACHE, 'utf8'));

  for (const b of BOARDS) {
    if (!cache[b.league]) {
      console.log('fetching', b.league);
      cache[b.league] = await fetchGames(b.league, { moneylineOnly: !!b.moneylineOnly });
      fs.writeFileSync(CACHE, JSON.stringify(cache));
    }
    const games = track(JSON.parse(JSON.stringify(cache[b.league])), { persist: false });
    games.forEach((g, i) => {
      const s = SAMPLE[i % SAMPLE.length];
      g.move = b.moneylineOnly ? { mlHome: s.mlHome, mlAway: s.mlAway } : { ...s };
      // FanDuel agrees on every other game, so both "one book" and "both books" leans show up
      g.moveFd = i % 2 ? { ...g.move } : {};
    });
    const watch = topMoves(games, b.league);
    const png = render({ title: b.title, games, watch, moneylineOnly: !!b.moneylineOnly, limit: b.limit });
    fs.writeFileSync(path.join(OUT, `${b.file}.png`), png);
    console.log(b.file, games.length, 'games');
  }
})().catch(e => { console.error(e.message); process.exit(1); });
