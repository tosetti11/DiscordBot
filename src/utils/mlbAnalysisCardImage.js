/**
 * MLB daily slate cards: NRFI, first 5 innings and team totals.
 */
const { COLORS, DARK, d, col, t, card, header, stats, footer, dateLabel, timeET, clip, render } = require('./cardKit');

const STATUS = {
  hit: { color: COLORS.good, word: 'HIT' },
  miss: { color: COLORS.bad, word: 'MISS' },
  push: { color: COLORS.push, word: 'PUSH' },
  postponed: { color: COLORS.push, word: 'PPD' },
};

function slate({ title, color, fg, entries, record, streak, pitcherLine, summary }) {
  const decided = record.hits + record.misses;
  const row = (e) => {
    const status = STATUS[e.status];
    const time = timeET(e.event_start_time);
    return col({ padding: '9px 20px', borderBottom: `1px solid ${DARK.line}` },
      d({ alignItems: 'center' },
        d({ width: 5, height: 52, borderRadius: 2, marginRight: 12, background: status ? status.color : COLORS.open }),
        col({ flex: 1 },
          d({ alignItems: 'flex-end' },
            t(`${e.away_abbr} @ ${e.home_abbr}`, { fontSize: 25, fontWeight: 800, color: '#fff', lineHeight: 1.1 }),
            e.game_number > 1 && t(`GM ${e.game_number}`, { marginLeft: 8, fontSize: 15, fontWeight: 800, color: '#F6D46B' })),
          t(pitcherLine(e), { fontSize: 14, color: DARK.muted, letterSpacing: 1 }),
          t([time, e.odds].filter(Boolean).join('  ·  '), { fontSize: 13, color: DARK.muted, letterSpacing: 1 })),
        col({ alignItems: 'flex-end', marginLeft: 8 },
          t(e.suggestion || '—', { fontSize: 18, fontWeight: 800, color: fg, background: color, borderRadius: 3, padding: '1px 10px' }),
          t(`${e.confidence}%`, { fontSize: 24, fontWeight: 800, color: '#fff' }),
          status && t(status.word, { fontSize: 14, fontWeight: 800, color: status.color }))),
      status && e.actual_result && t(e.actual_result, { marginLeft: 17, fontSize: 14, fontWeight: 600, color: status.color }));
  };

  return card(DARK, [
    header({ title, sub: 'DAILY ANALYSIS', right: dateLabel(), bg: color, fg }),
    stats(DARK, [
      ['RECORD', `${record.hits}-${record.misses}${record.pushes ? `-${record.pushes}` : ''}`],
      ['HIT RATE', decided ? `${((record.hits / decided) * 100).toFixed(1)}%` : '—'],
      ['STREAK', streak > 0 ? `${streak}W` : streak < 0 ? `${-streak}L` : '—', { color: streak > 0 ? COLORS.good : streak < 0 ? COLORS.bad : '#fff' }],
    ]),
    entries.map(row),
    footer(DARK, summary, 'GPT-4o + ESPN'),
  ]);
}

const starters = (e) => `${clip(e.away_pitcher || 'TBD', 18)} vs ${clip(e.home_pitcher || 'TBD', 18)}`.toUpperCase();

async function generateNrfiCardImage(entries, record, streak) {
  const nrfi = entries.filter(e => e.suggestion === 'NRFI').length;
  return render(slate({
    title: 'NRFI', color: COLORS.golf, fg: COLORS.ink, entries, record, streak,
    pitcherLine: starters,
    summary: `${nrfi} NRFI · ${entries.length - nrfi} YRFI`,
  }));
}

async function generateF5CardImage(entries, record, streak) {
  return render(slate({
    title: 'FIRST 5 INNINGS', color: COLORS.blue, fg: '#fff', entries, record, streak,
    pitcherLine: (e) => `SP: ${starters(e)}`,
    summary: `${entries.length} PICK${entries.length === 1 ? '' : 'S'} TODAY`,
  }));
}

async function generateTeamTotalCardImage(entries, record, streak) {
  const over = entries.filter(e => (e.suggestion || '').toLowerCase().includes('over')).length;
  return render(slate({
    title: 'TEAM TOTALS', color: COLORS.amber, fg: '#1A0D00', entries, record, streak,
    // espn_game_id ends in _home or _away to show which team was picked
    pitcherLine: (e) => `VS SP: ${clip((e.espn_game_id?.endsWith('_home') ? e.away_pitcher : e.home_pitcher) || 'TBD', 24)}`.toUpperCase(),
    summary: `${over} OVER · ${entries.length - over} UNDER`,
  }));
}

module.exports = {
  generateNrfiCardImage,
  generateF5CardImage,
  generateTeamTotalCardImage,
};
