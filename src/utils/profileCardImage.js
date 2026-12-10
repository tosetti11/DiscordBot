/**
 * Member profile card: record, ROI, streaks, badges, best/worst sport and top teams.
 */
const { GOLD, COLORS, DARK, KING, d, col, t, img, crown, card, stats, footer, clip, signed, remoteImage, render } = require('./cardKit');
const { KING_DISCORD_ID } = require('./betCardLayout');

/**
 * @param {object} opts { displayName, avatarUrl, stats, badges, memberSince, discordId }
 * @returns {Promise<Buffer>} PNG
 */
async function generateProfileCardImage({ displayName, avatarUrl, stats: s, badges = [], memberSince, discordId }) {
  const isKing = discordId === KING_DISCORD_ID;
  const theme = isKing ? KING : DARK;
  const avatar = await remoteImage(avatarUrl);
  const name = clip(displayName, 22).toUpperCase();

  const line = (label, value, color) => d({ justifyContent: 'space-between', alignItems: 'center', padding: '6px 20px', borderBottom: `1px solid ${theme.line}` },
    t(label, { fontSize: 18, fontWeight: 600, letterSpacing: 1, color: theme.muted }),
    t(value, { fontSize: 19, fontWeight: 800, color: color || '#fff', marginLeft: 12 }));
  const section = (title) => t(title, { padding: '10px 20px 2px', fontSize: 14, fontWeight: 800, letterSpacing: 3, color: isKing ? KING.accent : COLORS.orange });

  const tone = (n) => ({ color: n > 0 ? COLORS.good : n < 0 ? COLORS.bad : '#fff' });
  const sportLine = (sport) => (sport ? `${sport.name}  ${sport.record || ''}  (${sport.winPct}%)` : '—');
  const streak = s.streak || { count: 0, type: '' };
  const avgOdds = s.avgOdds ? (s.avgOdds > 0 ? `+${s.avgOdds}` : `${s.avgOdds}`) : '—';
  const biggest = s.biggestWin;

  return render(card(theme, [
    d({ ...(isKing ? { backgroundImage: GOLD } : { background: COLORS.orange }), color: COLORS.goldInk, alignItems: 'center', padding: '16px 20px' },
      d({ width: 80, height: 80, borderRadius: 40, background: '#08090C', alignItems: 'center', justifyContent: 'center', marginRight: 16, flexShrink: 0 },
        avatar ? img(avatar, 74, 74, { borderRadius: 37 }) : t(name.charAt(0), { fontSize: 44, fontWeight: 800, color: '#fff' })),
      col({ flex: 1 },
        d({ alignItems: 'center' },
          isKing && d({ marginRight: 8 }, crown(30, COLORS.goldInk)),
          t(name, { fontStyle: 'italic', fontWeight: 800, fontSize: name.length > 14 ? 28 : 36, lineHeight: 1.05 })),
        t([isKing && 'THE KING', memberSince && `MEMBER SINCE ${String(memberSince).toUpperCase()}`].filter(Boolean).join('  ·  '), { fontSize: 15, fontWeight: 700, letterSpacing: 1.5 }),
        badges.length > 0 && d({ flexWrap: 'wrap', marginTop: 4 }, badges.slice(0, 6).map(b =>
          t(`${b.emoji} ${String(b.name).replace(/^[^\w\s]+\s*/, '').toUpperCase()}`, { fontSize: 15, fontWeight: 700, marginRight: 10 }))))),
    stats(theme, [
      ['RECORD', `${s.wins || 0}-${s.losses || 0}`],
      ['WIN %', `${s.winPct ?? 0}%`, { color: s.winPct >= 55 ? COLORS.good : s.winPct < 45 ? COLORS.bad : '#fff' }],
      ['ROI', `${s.roi > 0 ? '+' : ''}${s.roi ?? 0}%`, tone(s.roi)],
      ['UNITS', `${signed(s.netUnits || 0)}u`, tone(s.netUnits)],
    ]),
    d({ height: 1, background: theme.line }),
    stats(theme, [
      ['TOTAL BETS', s.total || 0],
      ['AVG ODDS', avgOdds],
      ['PUSHES', s.pushes || 0],
      ['OPEN', s.open || 0, { color: isKing ? KING.accent : COLORS.orange }],
    ]),
    section('PERFORMANCE'),
    line('BEST SPORT', sportLine(s.bestSport), COLORS.good),
    line('WORST SPORT', sportLine(s.worstSport), COLORS.bad),
    line('FAVORITE BET', s.favBetType ? `${s.favBetType.name}  (${s.favBetType.count} bets)` : '—'),
    s.topTeams?.length > 0 && [
      section('TOP TEAMS'),
      s.topTeams.map((team, i) => line(`${i + 1}.  ${clip(team.team, 22)}`, `${team.record}  ·  ${signed(team.netUnits)}u`, team.netUnits >= 0 ? COLORS.good : COLORS.bad)),
    ],
    section('HIGHLIGHTS'),
    line('CURRENT STREAK', streak.count > 0 ? `${streak.count} ${streak.type === 'win' ? 'WINS' : 'LOSSES'}` : '—', streak.type === 'win' ? COLORS.good : streak.type === 'loss' ? COLORS.bad : undefined),
    line('BEST WIN STREAK', s.bestStreak?.count > 0 ? `${s.bestStreak.count}W` : '—', COLORS.good),
    line('WORST LOSS STREAK', s.worstStreak?.count > 0 ? `${s.worstStreak.count}L` : '—', COLORS.bad),
    line('BIGGEST WIN', biggest ? `${signed(biggest.payout)}u  (${clip(biggest.pick || 'Bet', 22)})` : '—', '#F6D46B'),
    footer(theme, 'THEGAMBLINGKINGAPP.COM', '', isKing),
  ], isKing ? GOLD : null));
}

module.exports = { generateProfileCardImage };
