/**
 * Scoreboard cards: one game (with optional player props) or a list of today's games.
 */
const { SPORT_NAMES } = require('../config/constants');
const { COLORS, DARK, d, col, t, img, meter, card, header, footer, dateLabel, timeET, clip, remoteImage, render } = require('./cardKit');

// ── Sport-specific period labels ──
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4', 'OT'];
const PERIODS = {
  nba: QUARTERS, nfl: QUARTERS, wnba: QUARTERS, cfb: QUARTERS, ncaa_football: QUARTERS, ncaa_wbb: QUARTERS,
  nhl: ['P1', 'P2', 'P3', 'OT', 'SO'],
  cbb: ['1H', '2H', 'OT'], ncaa_mbb: ['1H', '2H', 'OT'],
  mma: ['R1', 'R2', 'R3', 'R4', 'R5'],
};

function statusText(game) {
  if (game.state === 'post') return 'FINAL';
  if (game.state === 'pre') return timeET(game.startTime) || 'SCHEDULED';
  const labels = PERIODS[game.sport];
  if (!labels) return game.detail || 'LIVE';
  const period = labels[(game.period || 1) - 1] || `P${game.period}`;
  return [period, game.clock].filter(Boolean).join('  ·  ');
}

const sportName = (sport) => String(SPORT_NAMES[sport] || sport || '').toUpperCase();
const teamName = (team) => team?.abbreviation || team?.shortName || '';
const updated = () => `UPDATED ${timeET(new Date())}`;
const stateColor = (game) => (game.state === 'in' ? COLORS.live : game.state === 'post' ? DARK.muted : COLORS.orange);

const isAhead = (game, side) => {
  const other = side === 'home' ? 'away' : 'home';
  return game.state === 'pre' || Number(game[side]?.score) >= Number(game[other]?.score);
};

const PROP_COLOR = { hit: COLORS.good, close: COLORS.amber, missed: COLORS.bad };

function propRow(prop) {
  const color = PROP_COLOR[prop.status] || DARK.soft;
  const current = Number(prop.currentStat);
  const line = Number(prop.line);
  const direction = (prop.direction || 'over').toUpperCase().startsWith('U') ? 'UNDER' : 'OVER';
  return col({ padding: '6px 20px' },
    d({ justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 4 },
      t(`${clip(prop.playerName, 22).toUpperCase()}  ·  ${direction} ${prop.line} ${String(prop.stat || '').toUpperCase().slice(0, 5)}`, { fontSize: 18, fontWeight: 700, color: '#fff' }),
      t(`${prop.currentStat ?? '—'} / ${prop.line}`, { fontSize: 18, fontWeight: 800, color })),
    meter(line > 0 && Number.isFinite(current) ? (current / line) * 100 : 0, PROP_COLOR[prop.status] || COLORS.orange, DARK.line));
}

async function generateScoreboardImage(game, props = []) {
  const sides = ['away', 'home'];
  const logos = await Promise.all(sides.map(side => remoteImage(game[side]?.logo, 96)));

  const teamRow = (side, i) => {
    const team = game[side] || {};
    const ahead = isAhead(game, side);
    return d({ alignItems: 'center', height: 74, background: i ? DARK.a : DARK.b, marginTop: i ? 2 : 0 },
      d({ width: 10, height: 74, background: team.color || '#555' }),
      logos[i] && img(logos[i], 48, 48, { marginLeft: 14 }),
      col({ flex: 1, paddingLeft: 14 },
        t(teamName(team), { fontStyle: 'italic', fontSize: 40, fontWeight: 800, color: '#fff', lineHeight: 1 }),
        team.record && t(team.record, { fontSize: 15, color: DARK.muted, letterSpacing: 1 })),
      game.state !== 'pre' && t(team.score ?? '—', { fontSize: 58, fontWeight: 800, color: ahead ? '#fff' : DARK.muted, paddingRight: 20 }));
  };

  const title = game.state === 'in' ? 'LIVE' : game.state === 'post' ? 'FINAL' : 'UPCOMING';
  return render(card(DARK, [
    header({
      title,
      sub: [sportName(game.sport), game.broadcast].filter(Boolean).join('  ·  '),
      right: game.state === 'post' ? dateLabel(game.startTime ? new Date(game.startTime) : new Date()) : statusText(game),
      bg: game.state === 'in' ? COLORS.live : game.state === 'post' ? COLORS.push : COLORS.orange,
      fg: game.state === 'in' ? '#fff' : '#0B0D12',
    }),
    sides.map(teamRow),
    props.length > 0 && [
      t('PLAYER PROPS', { padding: '10px 20px 0', fontSize: 14, fontWeight: 700, letterSpacing: 3, color: DARK.muted }),
      props.map(propRow),
    ],
    footer(DARK, 'THE GAMBLING KING', updated()),
  ]));
}

/** Today's games on one card (up to 8) */
async function generateMultiScoreboardImage(games, sport) {
  if (!games?.length) return null;
  const shown = games.slice(0, 8);

  const row = (game) => d({ alignItems: 'center', padding: '8px 20px', borderBottom: `1px solid ${DARK.line}` },
    col({ flex: 1 }, ['away', 'home'].map(side => d({ justifyContent: 'space-between', alignItems: 'center' },
      t(teamName(game[side]), { fontSize: 26, fontWeight: 800, color: '#fff', lineHeight: 1.15 }),
      game.state !== 'pre' && t(game[side]?.score ?? '—', { fontSize: 28, fontWeight: 800, color: isAhead(game, side) ? '#fff' : DARK.muted, lineHeight: 1.1 })))),
    t(statusText(game), { width: 140, justifyContent: 'flex-end', fontSize: 16, fontWeight: 700, letterSpacing: 1, color: stateColor(game) }));

  return render(card(DARK, [
    header({ title: `${sportName(sport)} SCOREBOARD`, sub: `${games.length} GAME${games.length === 1 ? '' : 'S'}`, right: dateLabel(), bg: COLORS.orange, fg: '#1A0D00' }),
    shown.map(row),
    footer(DARK, 'THE GAMBLING KING', updated()),
  ]));
}

module.exports = {
  generateScoreboardImage,
  generateMultiScoreboardImage,
};
