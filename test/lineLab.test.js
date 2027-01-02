// Run: node --test test/
// The Lines Lab grades ideas against final scores; a wrong grade would invent or hide an edge.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/services/lineLabMath');
const { findEspn, flippedFor, recordInjuries, addLeaders } = require('../src/services/lineLab');

// [home spread, home price, away price, total, over, under, home ML, away ML]
const line = (o = {}) => [o.s ?? null, o.sh ?? -110, o.sa ?? -110, o.t ?? null, o.o ?? -110, o.u ?? -110, o.mh ?? null, o.ma ?? null];
const rec = (league, snaps, names = ['Away Team', 'Home Team']) => ({
  id: `${league}_a_b_2026-12-31_b1`, league, away: names[0], home: names[1], start: '2026-12-31T23:00Z',
  snaps: snaps.map((s, i) => ({ t: 1000 + i, dk: s.dk, fd: s.fd ?? null })),
});
const pick = (idea, r) => L.ideaPicks(L.IDEAS.find(i => i.id === idea), r, r.snaps.length - 1);
const final = (away, as, home, hs, extra = {}) => ({ status: 'final', away: { name: away, location: away.split(' ')[0], score: as }, home: { name: home, location: home.split(' ')[0], score: hs }, ...extra });

test('hockey: the team whose win chance rose 3+ points, at the better closing price of the two books', () => {
  const r = rec('nhl', [{ dk: line({ mh: -120, ma: 100 }) }, { dk: line({ mh: -102, ma: -118 }), fd: line({ mh: -104, ma: -115 }) }]);
  const [p] = pick('nhl-ml-follow', r);
  assert.equal(p.key, 'away');
  assert.equal(p.price, -115); // FanDuel's -115 beats DraftKings' -118
  assert.equal(p.book, 'FanDuel');
  assert.equal(pick('nhl-ml-dog', r).length, 0); // not +150 or longer
});

test('hockey: a small wobble is not a pick, and a big underdog move is', () => {
  assert.equal(pick('nhl-ml-follow', rec('nhl', [{ dk: line({ mh: -120, ma: 100 }) }, { dk: line({ mh: -118, ma: 100 }) }])).length, 0);
  const dog = rec('nhl', [{ dk: line({ mh: -260, ma: 210 }) }, { dk: line({ mh: -200, ma: 165 }) }]);
  assert.equal(pick('nhl-ml-dog', dog)[0].price, 165);
});

test('hockey: a line that swung to one team and then the other picks the late side', () => {
  const r = rec('nhl', [{ dk: line({ mh: -120, ma: 100 }) }, { dk: line({ mh: -145, ma: 120 }) }, { dk: line({ mh: -102, ma: -118 }) }]);
  const [p] = pick('nhl-ml-flip', r);
  assert.equal(p.key, 'away');
  assert.equal(pick('nhl-ml-flip', rec('nhl', [{ dk: line({ mh: -120, ma: 100 }) }, { dk: line({ mh: -145, ma: 120 }) }])).length, 0);
});

test('fade and follow take opposite sides of the same move', () => {
  // Home spread -3 to -4.5: money on the home team. Total 220 to 222.5: money on the over.
  const r = rec('nba', [{ dk: line({ s: -3, t: 220 }) }, { dk: line({ s: -4.5, t: 222.5 }) }]);
  const fade = pick('fade-moves', r), follow = pick('follow-moves', r);
  assert.deepEqual(fade.map(p => p.key).sort(), ['away', 'under']);
  assert.deepEqual(follow.map(p => p.key).sort(), ['home', 'over']);
  assert.equal(fade.find(p => p.key === 'away').line, 4.5);
  assert.equal(pick('fade-moves', rec('nhl', [{ dk: line({ t: 6 }) }, { dk: line({ t: 6.5 }) }])).length, 0); // hockey isn't in it
});

test('both books has to mean both books', () => {
  const one = rec('nba', [{ dk: line({ s: -3 }), fd: line({ s: -3 }) }, { dk: line({ s: -4.5 }), fd: line({ s: -3 }) }]);
  assert.equal(pick('both-books', one).length, 0);
  const both = rec('nba', [{ dk: line({ s: -3 }), fd: line({ s: -3 }) }, { dk: line({ s: -4.5 }), fd: line({ s: -4 }) }]);
  assert.equal(pick('both-books', both)[0].key, 'home');
});

test('grading: spreads, totals and moneylines, with the books\' short team names', () => {
  const f = final('Grambling Tigers', 64, 'Duke Blue Devils', 99);
  assert.equal(L.grade({ market: 'spread', side: 'Duke', line: -34.5 }, f), 'win'); // won by 35
  assert.equal(L.grade({ market: 'spread', side: 'Grambling', line: 34.5 }, f), 'loss');
  assert.equal(L.grade({ market: 'spread', side: 'Duke', line: -35 }, f), 'push');
  assert.equal(L.grade({ market: 'total', side: 'Over', line: 160.5 }, f), 'win');
  assert.equal(L.grade({ market: 'total', side: 'Under', line: 163 }, f), 'push');
  assert.equal(L.grade({ market: 'ml', side: 'SJ Sharks' }, final('Vancouver Canucks', 2, 'San Jose Sharks', 5)), 'win');
  assert.equal(L.grade({ market: 'ml', side: 'LA Kings' }, final('Los Angeles Kings', 0, 'Detroit Red Wings', 3)), 'loss');
  assert.equal(L.grade({ market: 'ml', side: 'Duke' }, { ...f, status: 'pending' }), null); // not over yet
});

test('grading: a lab pick follows the book\'s home team even when ESPN lists the game the other way round', () => {
  const f = final('Boston Celtics', 110, 'Miami Heat', 100, { flipped: true }); // the book had Boston at home
  assert.equal(L.grade({ market: 'ml', key: 'home', side: 'Boston Celtics' }, f), 'win');
  assert.equal(L.grade({ market: 'spread', key: 'away', side: 'Miami Heat', line: 9.5 }, f), 'loss');
});

test('units: a win pays the price, a loss costs 1, a push is 0', () => {
  assert.equal(L.units('win', 150), 1.5);
  assert.equal(Math.round(L.units('win', -110) * 100) / 100, 0.91);
  assert.equal(L.units('loss', 300), -1);
  assert.equal(L.units('push', -110), 0);
});

test('closing line value: positive when the pick beat the close', () => {
  const r = rec('nba', [{ dk: line({ s: -3, mh: -150, ma: 130 }) }, { dk: line({ s: -5, mh: -200, ma: 170 }) }], ['Away Team', 'Home Team']);
  assert.equal(L.clv({ market: 'spread', side: 'Home Team', line: -3, t: 1000 }, r), 2); // got -3, closed -5
  assert.equal(L.clv({ market: 'spread', side: 'Away Team', line: 3, t: 1000 }, r), -2);
  assert.ok(L.clv({ market: 'ml', side: 'Home Team', price: -150, t: 1000 }, r) > 0);
  assert.equal(L.clv({ market: 'ml', side: 'Home Team', price: -150, t: 5000 }, r), null); // nothing after the pick
});

test('verdicts need enough picks, and call an edge only when luck is unlikely', () => {
  assert.equal(L.verdict({ n: 20, z: 3 }).tag, 'early');
  assert.equal(L.verdict({ n: 80, z: 2.1 }).tag, 'edge');
  assert.equal(L.verdict({ n: 80, z: 1.2 }).tag, 'watch');
  assert.equal(L.verdict({ n: 80, z: 0.3 }).tag, 'none');
  assert.equal(L.verdict({ n: 80, z: -2 }).tag, 'losing');
  const s = L.stats([{ res: 'win', units: 1 }, { res: 'loss', units: -1 }, { res: 'push', units: 0 }, { res: null, units: 0 }]);
  assert.deepEqual([s.n, s.w, s.l, s.p, s.units], [3, 1, 1, 1, 0]);
});

test('orientation: the book\'s names decide it, and an old game whose names were read from its id follows ESPN', () => {
  // Real case: the id lists Raptors then Wizards (ABC order), but Washington played at Toronto
  const f = final('Washington Wizards', 100, 'Toronto Raptors', 113);
  const found = { away: { name: 'Washington Wizards', location: 'Washington', abbreviation: 'WSH', shortName: '' } };
  const id = 'nba_raptors_wizards_2026-12-30_b3';
  assert.equal(flippedFor({ id, away: 'Washington Wizards', home: 'Toronto Raptors' }, f, found), false);
  assert.equal(flippedFor({ id, away: 'Toronto Raptors', home: 'Washington Wizards' }, f, found), true); // the book had it the other way
  assert.equal(flippedFor({ id, away: 'Raptors', home: 'Wizards', guessed: true }, f, found), false); // old prices are the real home team's
});

test('finding the ESPN game: both teams, within 4 hours, either way round', () => {
  const g = { id: 'nhl_hurricanes_redwings_2026-12-31_b2', start: '2026-12-31T19:00Z' };
  const espnGame = (h, a, iso) => ({ id: '1', startTime: iso, home: { name: h, location: h.split(' ')[0], abbreviation: '', shortName: '' }, away: { name: a, location: a.split(' ')[0], abbreviation: '', shortName: '' } });
  assert.equal(findEspn(g, [espnGame('Detroit Red Wings', 'Carolina Hurricanes', '2026-12-31T19:00Z')])?.id, '1');
  assert.equal(findEspn(g, [espnGame('Detroit Red Wings', 'Carolina Hurricanes', '2027-01-02T19:00Z')]), undefined);
  assert.equal(findEspn(g, [espnGame('Detroit Red Wings', 'Boston Bruins', '2026-12-31T19:00Z')]), undefined);
});

// ── Early NBA ideas: they bet at a snapshot of their own, so times matter ──
const H = 3600_000;
const START = Date.UTC(2027, 0, 3, 0, 0);
const timed = (snaps, extra = {}) => ({ id: 'nba_a_b_2027-01-02_b1', league: 'nba', away: 'Away Team', home: 'Home Team', start: new Date(START).toISOString(), snaps, ...extra });

test('early movers: both books 1+ point, 3+ hours out, bet at that moment\'s price, not the close', () => {
  const r = timed([
    { t: START - 20 * H, dk: line({ s: -3 }), fd: line({ s: -3 }) },
    { t: START - 9 * H, dk: line({ s: -4, sh: -112 }), fd: line({ s: -4, sh: -108 }) },
    { t: START - 1 * H, dk: line({ s: -6 }), fd: line({ s: -6 }) },
  ]);
  const [p] = pick('nba-early-move', r);
  assert.deepEqual([p.key, p.line, p.price, p.book, p.t], ['home', -4, -108, 'FanDuel', START - 9 * H]);
  assert.equal(L.clv(p, r), 2); // got -4, closed -6
});

test('early movers: one book alone, or a move inside 3 hours, is not a pick', () => {
  const open = { t: START - 20 * H, dk: line({ s: -3 }), fd: line({ s: -3 }) };
  assert.equal(pick('nba-early-move', timed([open, { t: START - 9 * H, dk: line({ s: -4 }), fd: line({ s: -3 }) }])).length, 0);
  assert.equal(pick('nba-early-move', timed([open, { t: START - 2 * H, dk: line({ s: -4 }), fd: line({ s: -4 }) }])).length, 0);
  assert.equal(pick('nba-early-move', { ...timed([open, { t: START - 9 * H, dk: line({ s: -4 }), fd: line({ s: -4 }) }]), league: 'ncaab' }).length, 0);
});

test('injury news: a key player newly out counts; one already out when we started watching does not', () => {
  const g = {
    home: { abbreviation: 'DAL' }, away: { abbreviation: 'ATL' }, since: { home: 100, away: 100 },
    key: { cooperflagg: 'top scorer', kyrieirving: 'top passer', jalenjohnson: 'top rebounder' },
    players: {
      cooperflagg: { name: 'Cooper Flagg', side: 'home', hist: [[100, 'Day-To-Day'], [200, 'Out']] },
      kyrieirving: { name: 'Kyrie Irving', side: 'home', hist: [[100, 'Out']] }, // out before we looked: in the opening line
      jalenjohnson: { name: 'Jalen Johnson', side: 'away', hist: [[300, 'Out']] }, // came onto the list after we started
      benchguy: { name: 'Bench Guy', side: 'away', hist: [[100, 'Day-To-Day'], [150, 'Out']] }, // not a key player
    },
  };
  const news = L.injuryNews(g);
  assert.deepEqual(news.map(n => [n.player, n.t, n.side]), [['Cooper Flagg', 200, 'home'], ['Jalen Johnson', 300, 'away']]);
  assert.equal(news[0].role, "DAL's top scorer");
});

test('injury news pick: the other team 15 minutes after the news, unless the line already moved 1 for it', () => {
  const news = START - 5 * H;
  const snaps = [
    { t: START - 20 * H, dk: line({ s: -5 }), fd: line({ s: -5 }) },
    { t: news + 10 * 60_000, dk: line({ s: -4.5 }), fd: line({ s: -4.5 }) }, // half a point by the time we act
    { t: news + 60 * 60_000, dk: line({ s: -1 }), fd: line({ s: -1 }) }, // the close
  ];
  const r = timed(snaps, { news: [{ t: news, side: 'home', player: 'Cooper Flagg', role: "DAL's top scorer" }] });
  const [p] = pick('nba-injury-news', r);
  assert.deepEqual([p.key, p.line, p.t], ['away', 4.5, news + 15 * 60_000]);
  assert.equal(L.clv(p, r), 3.5); // got +4.5, closed +1
  const moved = { ...r, snaps: [snaps[0], { ...snaps[1], dk: line({ s: -3.5 }), fd: line({ s: -3.5 }) }, snaps[2]] };
  assert.equal(pick('nba-injury-news', moved).length, 0); // the books beat us to it
  assert.equal(pick('nba-injury-news', { ...r, news: [{ ...r.news[0], t: START - 21 * H }] }).length, 0); // news before the open
});

test('injury log: saves changes only, marks a player who comes off the list, and a back-to-back waits its turn', () => {
  const team = (id, name) => ({ id, name, location: name.split(' ')[0], abbreviation: name.slice(0, 3).toUpperCase(), shortName: name.split(' ')[1] });
  const dal = team('6', 'Dallas Mavericks'), atl = team('1', 'Atlanta Hawks'), bos = team('2', 'Boston Celtics');
  const tonight = { id: 'g1', startTime: '2027-01-03T00:30Z', home: atl, away: dal };
  const tomorrow = { id: 'g2', startTime: '2027-01-04T00:30Z', home: bos, away: dal };
  const lists = (dallas) => new Map([['6', dallas.map(([n, s]) => ({ status: s, athlete: { displayName: n } }))], ['1', []], ['2', []]]);
  const store = {};
  recordInjuries(store, [tomorrow, tonight], lists([['Cooper Flagg', 'Day-To-Day']]), 100);
  recordInjuries(store, [tomorrow, tonight], lists([['Cooper Flagg', 'Day-To-Day']]), 200);
  recordInjuries(store, [tomorrow, tonight], lists([['Cooper Flagg', 'Out']]), 300);
  recordInjuries(store, [tomorrow, tonight], lists([]), 350);
  assert.deepEqual(store.g1.players.cooperflagg.hist, [[100, 'Day-To-Day'], [300, 'Out'], [350, null]]);
  assert.equal(store.g2.since.away, undefined); // Dallas plays tonight first
  assert.equal(store.g2.since.home, 100);
  recordInjuries(store, [tomorrow], lists([['Cooper Flagg', 'Out']]), 400); // tonight's game has started
  assert.equal(store.g2.since.away, 400);
  assert.deepEqual(store.g2.players.cooperflagg.hist, [[400, 'Out']]); // already out when tomorrow's game took the list
  assert.equal(L.injuryNews({ ...store.g2, key: { cooperflagg: 'top scorer' } }).length, 0);
});

test('key players: each team\'s season leader in points, assists and rebounds, first role kept', () => {
  const g = { home: { id: '1' }, away: { id: '6' }, key: {} };
  const lead = (name, who) => ({ name, leaders: [{ athlete: { displayName: who } }] });
  addLeaders(g, { leaders: [
    { team: { id: '6' }, leaders: [lead('pointsPerGame', 'Cooper Flagg'), lead('assistsPerGame', 'Cooper Flagg'), lead('rating', 'Cooper Flagg')] },
    { team: { id: '1' }, leaders: [lead('pointsPerGame', 'Nickeil Alexander-Walker'), lead('reboundsPerGame', 'Jalen Johnson')] },
  ] });
  assert.deepEqual(g.key, { cooperflagg: 'top scorer', nickeilalexanderwalker: 'top scorer', jalenjohnson: 'top rebounder' });
});
