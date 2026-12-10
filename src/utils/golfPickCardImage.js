/**
 * Golf cards: head-to-head picks, round over/under picks, results and the tournament recap.
 */
const { formatOdds } = require('./odds');
const { COLORS, DARK, d, col, t, meter, card, header, stats, footer, dateLabel, render } = require('./cardKit');

const RESULT = {
  win: { bg: COLORS.good, fg: COLORS.ink, word: 'WINNER' },
  loss: { bg: COLORS.live, fg: '#fff', word: 'LOST' },
  push: { bg: COLORS.push, fg: '#0B0D12', word: 'PUSH' },
};

const golfRecord = (record) => stats(DARK, [
  ['GOLF RECORD', `${record.wins}-${record.losses}-${record.pushes}`],
  ['WINS', record.wins, { color: COLORS.good }],
  ['LOSSES', record.losses, { color: COLORS.bad }],
]);

const confidence = (value) => {
  const pct = value || 80;
  return col({ padding: '0 20px 12px' },
    d({ justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 5 },
      t('CONFIDENCE', { fontSize: 14, fontWeight: 600, letterSpacing: 2, color: DARK.muted }),
      t(`${pct}%`, { fontSize: 18, fontWeight: 800, color: '#fff' })),
    meter(pct, COLORS.golf, DARK.b, 10));
};

const why = (text) => d({ margin: '0 20px 14px', padding: '8px 12px', borderLeft: `4px solid ${COLORS.golf}`, background: DARK.a },
  t(text, { fontSize: 18, fontWeight: 500, color: DARK.soft, lineHeight: 1.3 }));

async function generateGolfPickCardImage(pick, record, pickNum, totalPicks) {
  const book = (pick.prop_description || '').match(/•\s*(.+)/)?.[1];
  const players = [pick.team_a || pick.player_name || '—', pick.team_b || '—'];
  const picked = pick.player_name || players[0];
  const side = (name) => {
    const mine = name === picked;
    return col({ flex: 1, alignItems: 'center', padding: '12px 8px', background: mine ? COLORS.golf : DARK.a, color: mine ? COLORS.ink : '#fff' },
      t(mine ? 'OUR PICK' : 'OPPONENT', { fontSize: 13, fontWeight: 700, letterSpacing: 3, opacity: 0.7 }),
      t(name.toUpperCase(), { fontStyle: 'italic', fontWeight: 800, fontSize: name.length > 16 ? 22 : 28, textAlign: 'center', justifyContent: 'center', lineHeight: 1.15 }));
  };

  return render(card(DARK, [
    header({ title: 'GOLF HEAD TO HEAD', sub: (pick.tournament_name || 'PGA Tournament').toUpperCase(), right: `PICK ${pickNum}/${totalPicks}`, bg: COLORS.golf, fg: COLORS.ink }),
    d({ padding: '14px 20px' }, side(players[0]), d({ width: 8 }), side(players[1])),
    d({ justifyContent: 'space-between', alignItems: 'center', padding: '0 20px 10px' },
      t(`MONEYLINE${book ? `  ·  ${book.toUpperCase()}` : ''}`, { fontSize: 18, fontWeight: 600, letterSpacing: 2, color: DARK.muted }),
      t(pick.odds_american ? formatOdds(pick.odds_american) : '—', { fontSize: 32, fontWeight: 800, color: '#fff' })),
    confidence(pick.confidence),
    pick.reasoning && why(pick.reasoning),
    golfRecord(record),
    footer(DARK, 'GOLF PICKS', `${dateLabel()}  ·  1U FLAT`),
  ]));
}

async function generateGolfRecapImage(closedPick, record) {
  const res = RESULT[closedPick.status] || RESULT.push;
  const name = (closedPick.pick || '—').toUpperCase();
  return render(card(DARK, [
    header({ title: res.word, sub: 'GOLF HEAD TO HEAD', bg: res.bg, fg: res.fg }),
    col({ padding: '14px 20px' },
      t(name, { fontStyle: 'italic', fontWeight: 800, fontSize: name.length > 22 ? 32 : 44, color: '#fff', lineHeight: 1.1 }),
      closedPick.result_note && t(closedPick.result_note, { fontSize: 22, fontWeight: 600, color: res.bg, marginTop: 6 }),
      closedPick.final_score && t(closedPick.final_score, { fontSize: 17, fontWeight: 500, color: DARK.muted })),
    golfRecord(record),
    footer(DARK, 'GOLF PICKS', dateLabel()),
  ]));
}

async function generateGolfTournamentRecapImage(picks, tournamentName, record) {
  const count = (status) => picks.filter(p => p.status === status).length;
  return render(card(DARK, [
    header({ title: 'TOURNAMENT RECAP', sub: (tournamentName || 'PGA Tournament').toUpperCase(), bg: COLORS.golf, fg: COLORS.ink }),
    stats(DARK, [
      ['THIS WEEK', `${count('win')}-${count('loss')}-${count('push')}`],
      ['WINS', count('win'), { color: COLORS.good }],
      ['LOSSES', count('loss'), { color: COLORS.bad }],
    ]),
    picks.map(p => {
      const color = p.status === 'win' ? COLORS.good : p.status === 'loss' ? COLORS.bad : COLORS.push;
      return d({ alignItems: 'center', padding: '8px 20px', borderBottom: `1px solid ${DARK.line}` },
        d({ width: 5, height: 28, background: color, marginRight: 12 }),
        col({ flex: 1 },
          t((p.pick || '—').toUpperCase(), { fontSize: 21, fontWeight: 800, color: '#fff', lineHeight: 1.1 }),
          p.final_score && t(p.final_score, { fontSize: 14, color: DARK.muted })),
        t(p.status === 'win' ? 'HIT' : p.status === 'loss' ? 'MISS' : 'PUSH', { width: 54, justifyContent: 'flex-end', fontSize: 16, fontWeight: 800, color }));
    }),
    d({ justifyContent: 'space-between', alignItems: 'center', padding: '10px 20px' },
      t('OVERALL GOLF RECORD', { fontSize: 16, fontWeight: 600, letterSpacing: 2, color: DARK.muted }),
      t(`${record.wins}-${record.losses}-${record.pushes}`, { fontSize: 32, fontWeight: 800, color: '#fff' })),
    footer(DARK, 'GOLF PICKS', dateLabel()),
  ]));
}

/**
 * Round score over/under pick.
 * @param {object} pick   { player_name, line, pick_side, odds_american, confidence, reasoning, tournament_name, round_label }
 * @param {object} result Optional: { status: 'win'|'loss'|'push', playerScore }
 */
async function generateGolfRoundOUCardImage(pick, record, pickNum, totalPicks, result = null) {
  const res = result && (RESULT[result.status] || RESULT.push);
  const side = (pick.pick_side || 'Over').toUpperCase();
  const name = (pick.player_name || '—').toUpperCase();

  return render(card(DARK, [
    d({ background: res ? res.bg : COLORS.golf, color: res ? res.fg : COLORS.ink, alignItems: 'center', padding: '10px 20px' },
      col({ flex: 1, paddingRight: 12 },
        t(res ? res.word : 'ROUND TOTAL', { fontStyle: 'italic', fontWeight: 800, fontSize: 32, letterSpacing: 1, lineHeight: 1.05 }),
        t((pick.tournament_name || 'PGA Tournament').toUpperCase(), { fontWeight: 700, fontSize: 15, letterSpacing: 1.5, lineHeight: 1.2 })),
      col({ alignItems: 'flex-end', flexShrink: 0 },
        t((pick.round_label || 'Round').toUpperCase(), { fontWeight: 800, fontSize: 22, letterSpacing: 2 }),
        t(`PICK ${pickNum}/${totalPicks}`, { fontWeight: 700, fontSize: 15, letterSpacing: 2 }))),
    col({ padding: '12px 20px' },
      t(name, { fontStyle: 'italic', fontWeight: 800, fontSize: name.length > 22 ? 32 : 40, color: '#fff', lineHeight: 1.1 }),
      d({ justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 4 },
        t(`${side} ${pick.line ?? '—'}`, { fontWeight: 800, fontSize: 58, color: COLORS.golf, lineHeight: 1 }),
        col({ alignItems: 'flex-end' },
          t('ODDS', { fontSize: 13, fontWeight: 600, letterSpacing: 2, color: DARK.muted }),
          t(pick.odds_american ? formatOdds(pick.odds_american) : '—', { fontSize: 32, fontWeight: 800, color: '#fff', lineHeight: 1.05 })))),
    res
      ? d({ margin: '0 20px 12px', padding: '8px 0', justifyContent: 'center', border: `2px solid ${res.bg}`, borderRadius: 4 },
        t(result.playerScore != null ? `SHOT ${result.playerScore}  ·  LINE ${pick.line ?? '—'}` : res.word, { fontSize: 28, fontWeight: 800, letterSpacing: 2, color: res.bg }))
      : confidence(pick.confidence),
    pick.reasoning && why(pick.reasoning),
    golfRecord(record),
    footer(DARK, 'GOLF PICKS', '1U FLAT  ·  DRAFTKINGS LINES'),
  ]));
}

module.exports = {
  generateGolfPickCardImage,
  generateGolfRecapImage,
  generateGolfTournamentRecapImage,
  generateGolfRoundOUCardImage,
};
