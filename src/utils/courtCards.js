// Royal Court cards: a member's rank, rank-ups and the month-end crowning.
const { WIDTH, LOGO, d, col, t, img, meter, clip, render } = require('./cardKit');
const { RANKS, LADDER, TITLES } = require('./courtRanks');
const { iconUri } = require('./courtIcons');

const GOLD = 'linear-gradient(135deg, #8A6514 0%, #D9A92E 25%, #FFF0B0 48%, #E5B83B 66%, #A87A18 100%)';
const PERMANENT = {
  king: { line: 'Long may he reign.', bg: '#120C02', frame: GOLD },
  rock: { line: 'Solid. Unbreakable. Undisputed.', bg: '#03120F', frame: 'linear-gradient(135deg, #06483F, #46E0C8 35%, #E6FFFA 50%, #46E0C8 65%, #06483F)' },
};

const badge = (key, size, style = {}) => img(iconUri(key, size * 2), size, size, style);
const shell = (frame, bg, kids) => d({ width: WIDTH, fontFamily: 'Barlow' },
  d({ width: WIDTH, flexShrink: 0, padding: 5, borderRadius: 10, backgroundImage: frame },
    col({ width: WIDTH - 10, flexShrink: 0, background: bg, borderRadius: 6, overflow: 'hidden', color: '#fff' }, kids)));
const kicker = (text, color, size = 14) => t(text, { fontSize: size, fontWeight: 700, letterSpacing: 3, color });
const cells = (items, bg) => d({}, items.map(([label, value, color], i) => col({ flex: 1, alignItems: 'center', padding: '9px 0', background: bg[i % 2] },
  kicker(label, '#FFFFFF90', 12), t(value, { fontSize: 30, fontWeight: 800, color: color || '#fff' }))));
const footer = (left, right) => d({ alignItems: 'center', padding: '10px 18px' },
  img(LOGO, 26, 26, { borderRadius: 13 }),
  t(left, { flex: 1, marginLeft: 10, fontSize: 16, fontWeight: 700, letterSpacing: 2 }),
  t(right, { fontSize: 14, fontWeight: 600, color: '#FFFFFF80', letterSpacing: 1 }));

function seasonInfo(season, now = new Date()) {
  const [year, month] = season.split('-').map(Number);
  const name = new Date(Date.UTC(year, month - 1, 15)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const today = Number(now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(8));
  const left = new Date(Date.UTC(year, month, 0)).getUTCDate() - today + 1;
  return { name, year, month: name.toUpperCase(), left: `${left} DAY${left === 1 ? '' : 'S'} LEFT` };
}

const titleIcons = (p) => p.titles.map(k => TITLES[k].emoji).join(' ') || '—';

function permanentCard(p, name) {
  const r = RANKS[p.rank];
  const look = PERMANENT[p.rank];
  return shell(look.frame, look.bg, [
    col({ alignItems: 'center', padding: '22px 18px 14px', backgroundImage: `linear-gradient(180deg, ${r.dark}, ${look.bg})` },
      badge(p.rank, 190),
      kicker(clip(name, 24).toUpperCase(), '#FFFFFFB0', 15),
      t(r.name.toUpperCase(), { fontSize: 52, fontWeight: 800, fontStyle: 'italic', color: r.color, lineHeight: 1.15 }),
      t(look.line, { fontSize: 19, fontWeight: 600, color: '#FFFFFFD0', letterSpacing: 1 })),
    cells([['CROWN POINTS', String(p.points), r.color], ['RECORD', `${p.wins}-${p.losses}`], ['TITLE', titleIcons(p)]], ['#00000070', '#00000040']),
    footer('THE ROYAL COURT', 'PERMANENT SEAT'),
  ]);
}

function memberCard(p, name, season) {
  const r = RANKS[p.rank];
  const info = seasonInfo(season);
  // The Hand sits above the ladder; show where their points put them on it
  const step = p.rank === 'hand' ? [...LADDER].reverse().find(k => p.points >= RANKS[k].points) : p.rank;
  const next = LADDER[LADDER.indexOf(step) + 1];
  const from = RANKS[step].points;
  const progress = next ? ((p.points - from) / (RANKS[next].points - from)) * 100 : 100;
  return shell(`linear-gradient(135deg, ${r.color}, ${r.dark} 55%, ${r.color})`, '#0B0D12', [
    d({ alignItems: 'center', padding: '16px 18px', backgroundImage: `linear-gradient(135deg, ${r.dark}, #10131B)` },
      badge(p.rank, 104),
      col({ marginLeft: 16 },
        kicker(clip(name, 22).toUpperCase(), '#FFFFFFC0'),
        t(r.name.toUpperCase(), { fontSize: r.name.length > 12 ? 32 : 44, fontWeight: 800, fontStyle: 'italic', lineHeight: 1.1 }),
        kicker(`THE ROYAL COURT  ·  ${info.month}`, r.color, 13))),
    col({ padding: '12px 18px 6px' },
      d({ justifyContent: 'space-between', alignItems: 'flex-end' },
        d({ alignItems: 'flex-end' }, t(String(p.points), { fontSize: 66, fontWeight: 800, lineHeight: 1, marginRight: 8 }), kicker('CROWN POINTS', '#FFFFFF90', 13)),
        next ? kicker(`${RANKS[next].points - p.points} TO ${RANKS[next].name.toUpperCase()}`, RANKS[next].color, 15) : kicker('TOP TIER', r.color, 15)),
      d({ marginTop: 10 }, meter(progress, r.color, '#222836', 14))),
    d({ justifyContent: 'space-between', padding: '8px 18px 14px' }, LADDER.map(key => col({ alignItems: 'center', width: 76, opacity: key === step ? 1 : 0.4 },
      badge(key, key === step ? 52 : 40, { marginTop: key === step ? 0 : 6 }),
      t(String(RANKS[key].points), { fontSize: 14, fontWeight: 700, marginTop: 4 })))),
    cells([['POSITION', p.position ? `#${p.position}` : '—'], ['RECORD', `${p.wins}-${p.losses}`], ['TAILS', String(p.tails)], ['TITLE', titleIcons(p)]], ['#141822', '#1A1F2B']),
    footer('CLIMB THE COURT', info.left),
  ]);
}

const generateRankCard = (p, name, season) => render(PERMANENT[p.rank] ? permanentCard(p, name) : memberCard(p, name, season));

function generateRankUpCard({ name, from, to, points }) {
  const r = RANKS[to];
  return render(shell(`linear-gradient(135deg, ${r.color}, #FFF 30%, ${r.color} 60%, ${r.dark})`, '#0E0A16', [
    col({ alignItems: 'center', padding: '18px 18px 22px', backgroundImage: `linear-gradient(180deg, ${r.dark}, #0E0A16)` },
      kicker('RANK UP', '#FFF', 20),
      d({ alignItems: 'center', marginTop: 14 },
        badge(from, 96, { opacity: 0.45 }),
        t('»', { fontSize: 60, fontWeight: 800, margin: '0 22px', color: r.color }),
        badge(to, 168)),
      t(clip(name, 22).toUpperCase(), { fontSize: 24, fontWeight: 700, letterSpacing: 2, marginTop: 14 }),
      t(to === 'hand' ? 'IS HAND OF THE KING' : `IS NOW A ${r.name.toUpperCase()}`, { fontSize: to === 'hand' ? 38 : 44, fontWeight: 800, fontStyle: 'italic', color: r.color })),
    footer('ALL HAIL', `${points} CROWN POINTS`),
  ]));
}

// rows: [{ name, rank, points }] best first. jester: name or null
function generateCrowningCard({ season, rows, jester }) {
  const info = seasonInfo(season);
  const [champion, ...rest] = rows;
  const crowned = champion.rank === 'hand';
  return render(shell(GOLD, '#0C0903', [
    col({ alignItems: 'center', padding: '16px 18px 18px', backgroundImage: 'linear-gradient(180deg, #6A0A18, #1C0508)' },
      kicker(`${info.month} COURT IS CLOSED`, '#FFE9A8', 16),
      badge(champion.rank, 180, { marginTop: 10 }),
      t(clip(champion.name, 22).toUpperCase(), { fontSize: 32, fontWeight: 800, letterSpacing: 2 }),
      t(crowned ? 'HAND OF THE KING' : 'TOPPED THE COURT', { fontSize: 44, fontWeight: 800, fontStyle: 'italic', color: '#FF7B88' }),
      kicker(`${champion.points} CROWN POINTS`, '#FFFFFFB0')),
    rest.map((row, i) => d({ alignItems: 'center', padding: '8px 18px', background: i % 2 ? '#140F05' : '#1A1407' },
      t(String(i + 2), { width: 30, fontSize: 24, fontWeight: 800, color: '#D9A92E' }),
      badge(row.rank, 38),
      t(clip(row.name, 22), { flex: 1, marginLeft: 12, fontSize: 22, fontWeight: 700 }),
      t(`${row.points} PTS`, { fontSize: 20, fontWeight: 800, color: RANKS[row.rank].color }))),
    jester && d({ alignItems: 'center', justifyContent: 'center', padding: '9px 0', background: '#2A0F2E' },
      t(`🤡 COURT JESTER: ${clip(jester, 20).toUpperCase()}`, { fontSize: 18, fontWeight: 700, letterSpacing: 2 })),
    footer('A NEW SEASON BEGINS', 'ALL RANKS RESET'),
  ]));
}

module.exports = { generateRankCard, generateRankUpCard, generateCrowningCard, seasonInfo };
