// Every game the app's picker can offer must be matched back to that same game from the names it fills in.
// Run: node scripts/check-picker-tracking.js   (read-only; exits 1 if any game would go untracked)
const espn = require('../src/services/espn');

const SPORTS = ['nfl', 'ncaa_football', 'nba', 'wnba', 'ncaa_mbb', 'ncaa_wbb', 'mlb', 'ncaa_baseball', 'nhl', 'epl', 'mls', 'la_liga', 'champions_league', 'ufc'];
const DAYS = 4;
const etDate = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, ''); };
const slipTime = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/,/g, '') + ' ET';

(async () => {
  let total = 0, bad = 0;
  for (const sport of SPORTS.filter(s => espn.ESPN_PATHS[s])) {
    const games = [];
    for (let i = 0; i < DAYS; i++) games.push(...(sport === 'ufc' ? await espn.getUFCFights(etDate(i)) : await espn.getTodaysGames(sport, etDate(i))));
    // the team-suggestion boxes use ESPN's team list, which spells some schools differently from the schedule
    const list = new Map();
    if (sport !== 'ufc') {
      const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${espn.ESPN_PATHS[sport]}/teams?limit=500`);
      const j = res.ok ? await res.json() : {};
      for (const { team } of j.sports?.[0]?.leagues?.[0]?.teams || []) list.set(team.id, team.shortDisplayName || team.displayName);
    }
    const location = (g, s) => g._raw?.competitions?.[0]?.competitors?.find(c => c.team?.id === s.id)?.team?.location;
    const spellings = (g, s) => (sport === 'ufc' ? [s.name] : [...new Set([s.shortName, s.name, list.get(s.id), location(g, s)].filter(Boolean))]);
    const failed = [];
    for (const g of games.filter(g => g.state === 'pre' && g.home.name !== 'TBD' && g.away.name !== 'TBD')) {
      const pairs = spellings(g, g.away).flatMap(a => spellings(g, g.home).map(b => [a, b]));
      for (const [a, b] of pairs.flatMap(([a, b]) => [[a, b], [b, a]])) {
        total++;
        const r = await espn.resolveGameId(sport, a, b, slipTime(g.startTime));
        if (r?.gameId !== g.id) { failed.push(`${a} / ${b} -> ${r ? r.gameId : 'nothing'} (want ${g.id})`); bad++; }
      }
    }
    console.log(sport, games.length, 'games,', failed.length, 'failed');
    failed.slice(0, 8).forEach(f => console.log('   ', f));
  }
  console.log(`\n${total - bad}/${total} matched`);
  process.exit(bad ? 1 : 0);
})();
