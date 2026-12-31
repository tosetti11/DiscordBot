// Run: node --test test/
// The Lines Lab grades ideas against final scores; a wrong grade would invent or hide an edge.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/services/lineLabMath');
const { findEspn, flippedFor } = require('../src/services/lineLab');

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
