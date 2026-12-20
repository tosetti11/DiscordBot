// Win streak and weekly record cards. The King's versions are gold.
const { GOLD, FIRE, COLORS, DARK, KING, d, col, t, crown, card, header, stats, footer, dateLabel, clip, signed, render } = require('./cardKit');
const { KING_DISCORD_ID } = require('./betCardLayout');
const { formatOdds } = require('./odds');

const RESULT_COLOR = { win: COLORS.good, loss: COLORS.lost, push: COLORS.push };

function betList(theme, bets, max) {
  const hidden = bets.length - max;
  return col({},
    bets.slice(0, max).map(bet => d({ alignItems: 'center', padding: '7px 20px', borderBottom: `1px solid ${theme.line}` },
      d({ width: 5, height: 32, borderRadius: 2, marginRight: 12, background: RESULT_COLOR[bet.status] || COLORS.good }),
      col({ flex: 1 },
        t(clip(bet.bet_type === 'parlay' ? `${bet.parlay_legs?.length || '?'}-Leg Parlay` : bet.pick || 'Unknown', 34).toUpperCase(), { fontSize: 21, fontWeight: 800, color: '#fff', lineHeight: 1.1 }),
        t(bet.slip_number || '', { fontSize: 13, color: theme.muted, letterSpacing: 1 })),
      t(formatOdds(bet.odds_american), { fontSize: 20, fontWeight: 700, color: theme.soft, width: 70, justifyContent: 'flex-end' }),
      t(`${bet.units}u`, { fontSize: 17, fontWeight: 600, color: theme.muted, width: 44, justifyContent: 'flex-end' }))),
    hidden > 0 && t(`+${hidden} MORE`, { padding: '6px 20px', justifyContent: 'center', fontSize: 15, fontWeight: 700, letterSpacing: 2, color: theme.muted }));
}

async function generateStreakCardImage(displayName, streak, streakBets, isHeater, discordId) {
  const isKing = discordId === KING_DISCORD_ID;
  const theme = isKing ? KING : DARK;
  const name = clip(displayName, 28).toUpperCase();

  if (!isHeater) {
    return render(card(theme, [
      header({ title: isKing ? 'ROYAL STREAK' : 'WIN STREAK', sub: name, right: `${streak} IN A ROW`, ...(isKing ? { fill: GOLD, fg: COLORS.goldInk, icon: crown(40, COLORS.goldInk) } : { bg: COLORS.good, fg: COLORS.ink }) }),
      betList(theme, streakBets, 10),
      footer(theme, name, dateLabel(), isKing),
    ], isKing ? GOLD : null));
  }

  return render(card(theme, [
    header({ title: isKing ? 'ROYAL HEATER' : 'HEATER ALERT 🔥🔥🔥', sub: name, fill: isKing ? GOLD : FIRE, fg: isKing ? COLORS.goldInk : '#fff', icon: isKing && crown(44, COLORS.goldInk) }),
    d({ alignItems: 'center', justifyContent: 'center', padding: '8px 0' },
      t(streak, { fontStyle: 'italic', fontWeight: 800, fontSize: 110, color: isKing ? KING.accent : COLORS.amber, lineHeight: 1 }),
      t('WINS IN A ROW', { fontSize: 30, fontWeight: 800, color: '#fff', letterSpacing: 2, marginLeft: 18 })),
    betList(theme, streakBets, 10),
    footer(theme, isKing ? 'THE KING IS ON FIRE' : 'TAIL OR FADE?', dateLabel(), isKing),
  ], isKing ? GOLD : FIRE));
}

// Posted daily for the King: his last 10 with the games, or a whole month without them
async function generateKingRecordImage(displayName, record) {
  const games = record.mode === 'last10';
  const month = !games && new Date(`${record.month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }).toUpperCase();
  const span = games ? `LAST ${record.bets.length}` : month;

  return render(card(KING, [
    header({ title: 'THE ROYAL RECORD', sub: games ? `LAST ${record.bets.length} BETS` : `${month} ${record.month.slice(0, 4)}`, fill: GOLD, fg: COLORS.goldInk, icon: crown(44, COLORS.goldInk) }),
    col({ alignItems: 'center', padding: games ? '10px 0 6px' : '34px 0 28px' },
      t(`${record.wins}-${record.losses}`, { fontStyle: 'italic', fontWeight: 800, fontSize: games ? 100 : 150, color: KING.accent, lineHeight: 1 }),
      t(span, { fontSize: games ? 16 : 20, fontWeight: 600, letterSpacing: 4, color: KING.muted })),
    stats(KING, [
      ['WIN %', `${record.winPct}%`],
      ['NET UNITS', `${signed(record.netUnits)}u`, { fill: GOLD, color: COLORS.goldInk }],
      ['BEST RUN', `${record.bestRun} STRAIGHT`],
    ]),
    games && betList(KING, record.bets, 10),
    footer(KING, clip(displayName, 28).toUpperCase(), '', true),
  ], GOLD));
}

module.exports = { generateStreakCardImage, generateKingRecordImage };
