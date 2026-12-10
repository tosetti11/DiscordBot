/**
 * AI pick cards: the Robo Royal parlay, results and the monthly recap.
 */
const { SPORT_NAMES, WAGER_TYPES } = require('../config/constants');
const { formatOdds } = require('./odds');
const { d, col, t, dateLabel, timeET, signed, render } = require('./cardKit');
const { AI, mono, orb, gap, aiHeader, panel, cells, note, aiFooter, aiCard } = require('./aiTheme');
const { parseLegs, toDecimal } = require('./parlayMath');

const RESULT = { win: [AI.win, 'WIN'], loss: [AI.loss, 'LOSS'], push: [AI.push, 'PUSH'] };
const LEG_RESULT = { win: [AI.win, 'WIN'], loss: [AI.loss, 'LOSS'], push: [AI.push, 'PUSH'], void: [AI.push, 'VOID'] };
const sportLabel = (key) => String(SPORT_NAMES[key] || key || '').toUpperCase();

function recordCells(record, streak, totalUnits) {
  const decided = record.wins + record.losses;
  return cells([
    ['RECORD', `${record.wins}-${record.losses}-${record.pushes}`],
    ['UNITS', `${signed(totalUnits, 1)}u`, totalUnits >= 0 ? AI.win : AI.loss],
    ['STREAK', streak > 0 ? `${streak}W` : streak < 0 ? `${-streak}L` : '—', streak > 0 ? AI.win : streak < 0 ? AI.loss : AI.dim],
    ['ROI', decided ? `${((totalUnits / decided) * 100).toFixed(1)}%` : '—', AI.cyan],
  ]);
}

function legPanels(legs) {
  return legs.map((leg, i) => {
    const result = LEG_RESULT[leg.result];
    const accent = result ? result[0] : AI.cyan;
    const name = `${leg.team} ML`;
    return col({},
      i > 0 && d({ justifyContent: 'center', alignItems: 'center', height: 24 },
        d({ width: 2, height: 24, background: AI.violet }), mono('LINKED', 11, AI.violet, { marginLeft: 8 })),
      panel(accent, { flexDirection: 'column', padding: '10px 16px' },
        d({ justifyContent: 'space-between' },
          mono(`> CORE 0${i + 1} // ${sportLabel(leg.sport)}`, 12, accent),
          mono(result ? result[1] : timeET(leg.start), 12, result ? accent : AI.dim)),
        d({ justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
          orb(name, name.length > 18 ? 18 : 24),
          orb(formatOdds(leg.odds), 22, AI.cyan)),
        t(`vs ${leg.opponent}${leg.score ? `  ·  ${leg.score}` : ''}`, { fontSize: 18, fontWeight: 600, color: AI.text })));
  });
}

const royalHeader = (title, tag, accent = AI.gold) => aiHeader({ accent, title, sub: "THE KING'S AI PARLAY", tag, crowned: true });

function royalPickCard(pick, record, streak, totalUnits) {
  const toWin = pick.odds_american ? toDecimal(pick.odds_american) - 1 : 0;
  return aiCard([
    royalHeader('ROBO ROYAL', `${dateLabel(pick.event_start_time ? new Date(pick.event_start_time) : new Date())} // 1U FLAT`),
    gap(),
    legPanels(parseLegs(pick)),
    gap(),
    cells([
      ['PARLAY ODDS', formatOdds(pick.odds_american), AI.gold],
      ['BOTH HIT', pick.market_implied_probability != null ? `${Math.round(pick.market_implied_probability)}%` : '—'],
      ['TO WIN', `+${toWin.toFixed(2)}u`, AI.win],
    ]),
    pick.reasoning && note(pick.reasoning),
    gap(10),
    recordCells(record, streak, totalUnits),
    aiFooter('ODDS: DRAFTKINGS VIA ESPN'),
  ]);
}

// Single-game picks made before Robo Royal
function singlePickCard(pick, record, streak, totalUnits, live) {
  const showLive = live && live.state && live.state !== 'pre';
  const text = pick.pick || '—';
  return aiCard([
    aiHeader({ title: 'AI PICK', sub: 'NEURAL PICK ENGINE', tag: [sportLabel(pick.sport), (WAGER_TYPES[pick.wager_type] || '').toUpperCase()].filter(Boolean).join(' // ') }),
    gap(),
    panel(AI.cyan, { flexDirection: 'column', padding: '12px 16px' },
      mono('> SELECTION', 12, AI.cyan),
      orb(text, text.length > 22 ? 23 : 34, '#fff', 800, { marginTop: 4, lineHeight: 1.2 }),
      t([pick.team_a && pick.team_b && `${pick.team_a} vs ${pick.team_b}`, pick.player_name].filter(Boolean).join('  ·  '), { fontSize: 18, fontWeight: 600, color: AI.text, marginTop: 4 }),
      d({ justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 8 },
        col({}, mono('ODDS', 11), orb(pick.odds_american ? formatOdds(pick.odds_american) : '—', 28, AI.cyan)),
        mono(timeET(pick.event_start_time), 13, AI.text))),
    showLive && d({ margin: '8px 16px 0', padding: '6px 12px', border: `1px solid ${AI.win}`, background: '#06251C', justifyContent: 'space-between', alignItems: 'center' },
      orb(`${live.awayAbbr} ${live.awayScore}  /  ${live.homeAbbr} ${live.homeScore}`, 14, AI.win, 700), mono(live.detail || '', 12, AI.win)),
    pick.reasoning && note(pick.reasoning),
    gap(10),
    recordCells(record, streak, totalUnits),
    aiFooter('1U FLAT'),
  ]);
}

async function generateAiPickCardImage(pick, record, streak, totalUnits, liveScore) {
  return render(pick.pick_type === 'robo_royal'
    ? royalPickCard(pick, record, streak, totalUnits)
    : singlePickCard(pick, record, streak, totalUnits, liveScore));
}

async function generateAiRecordImage(closedPick, record, streak, totalUnits) {
  const [accent, word] = RESULT[closedPick.status] || RESULT.push;
  const isRoyal = closedPick.pick_type === 'robo_royal';
  const text = closedPick.pick || '—';
  return render(aiCard([
    isRoyal
      ? royalHeader(`ROYAL ${word}`, `${dateLabel()} // ${formatOdds(closedPick.odds_american)}`, accent)
      : aiHeader({ accent, title: word, sub: 'AI PICK RESULT', tag: dateLabel() }),
    gap(),
    isRoyal
      ? legPanels(parseLegs(closedPick))
      : panel(accent, { flexDirection: 'column', padding: '12px 16px' },
        mono('> SELECTION', 12, accent),
        orb(text, text.length > 22 ? 22 : 30, '#fff', 800, { marginTop: 4, lineHeight: 1.2 }),
        closedPick.final_score && orb(`FINAL: ${closedPick.final_score}`, 14, accent, 700, { marginTop: 8 }),
        closedPick.result_note && t(closedPick.result_note, { fontSize: 17, color: AI.dim, marginTop: 4 })),
    gap(),
    recordCells(record, streak, totalUnits),
    aiFooter('1U FLAT'),
  ]));
}

async function generateMonthlyRecapImage(recap, year, month) {
  const r = recap.record;
  const decided = r.wins + r.losses;
  const monthName = new Date(year, month - 1).toLocaleString('en-US', { month: 'long' }).toUpperCase();
  return render(aiCard([
    royalHeader(`${monthName} ${year}`, 'ROBO ROYAL // MONTHLY REPORT'),
    col({ alignItems: 'center', padding: '12px 0' }, orb(`${r.wins}-${r.losses}-${r.pushes}`, 52, '#fff', 900), mono('MONTH RECORD', 12)),
    cells([
      ['UNITS', `${signed(r.units)}u`, r.units >= 0 ? AI.win : AI.loss],
      ['ROI', decided ? `${((r.units / decided) * 100).toFixed(1)}%` : '0.0%', AI.cyan],
      ['BEST STREAK', `${recap.maxStreak}W`, AI.win],
    ]),
    col({ padding: '12px 16px 4px' }, [['BEST PICK', recap.bestPick, AI.win], ['WORST PICK', recap.worstPick, AI.loss]]
      .filter(([, p]) => p)
      .map(([label, p, color]) => d({ alignItems: 'flex-start' },
        mono(label, 12, color, { width: 110, marginTop: 3 }),
        t(`${p.pick} (${formatOdds(p.odds_american)})`, { flex: 1, fontSize: 18, fontWeight: 600, color: AI.text })))),
    col({ padding: '4px 16px' }, Object.entries(recap.sportBreakdown || {}).map(([sport, s]) => {
      const total = s.wins + s.losses;
      const pct = total ? Math.round((s.wins / total) * 100) : 0;
      return d({ alignItems: 'center', padding: '4px 0' },
        mono(sportLabel(sport), 13, AI.text, { width: 90 }), mono(`${s.wins}-${s.losses}`, 13, AI.dim, { width: 60 }),
        d({ flex: 1, height: 8, background: AI.edge }, d({ width: `${pct}%`, height: 8, backgroundImage: `linear-gradient(90deg, ${AI.cyan}, ${AI.violet})` })),
        mono(`${pct}%`, 13, AI.text, { width: 46, justifyContent: 'flex-end' }));
    })),
    aiFooter('1U FLAT'),
  ]));
}

module.exports = {
  generateAiPickCardImage,
  generateAiRecordImage,
  generateMonthlyRecapImage,
};
