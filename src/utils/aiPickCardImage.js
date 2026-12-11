/**
 * AI pick cards: the Royal Robot parlay, results and the monthly recap.
 */
const { SPORT_NAMES, WAGER_TYPES } = require('../config/constants');
const { formatOdds } = require('./odds');
const { d, col, t, dateLabel, timeET, signed, render } = require('./cardKit');
const { AI, mono, orb, gap, aiHeader, panel, cells, note, aiFooter, aiCard } = require('./aiTheme');
const { parseLegs, toDecimal } = require('./parlayMath');
const { powerMeter } = require('./royalStreak');
const { themeFor, streakHeader, framed } = require('./royalStreakArt');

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

function legPanels(legs, openAccent = AI.cyan) {
  return legs.map((leg, i) => {
    const result = LEG_RESULT[leg.result];
    const accent = result ? result[0] : openAccent;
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
  const theme = themeFor(pick.streak || 0);
  const tag = `${dateLabel(pick.event_start_time ? new Date(pick.event_start_time) : new Date())} // 1U FLAT`;
  const kids = [
    theme ? streakHeader(theme, pick.streak, tag) : royalHeader('ROYAL ROBOT', tag),
    gap(),
    legPanels(parseLegs(pick), theme?.accent),
    gap(),
    cells([
      ['PARLAY ODDS', formatOdds(pick.odds_american), AI.gold],
      ['BOTH HIT', pick.market_implied_probability != null ? `${Math.round(pick.market_implied_probability)}%` : '—'],
      ['TO WIN', `+${toWin.toFixed(2)}u`, AI.win],
    ]),
    pick.reasoning && note(pick.reasoning),
    gap(10),
    powerMeter(streak, pick.id),
    recordCells(record, streak, totalUnits),
    aiFooter('ODDS: DRAFTKINGS VIA ESPN'),
  ];
  return theme ? framed(theme, kids) : aiCard(kids);
}

const LIVE_STATUS = {
  ahead: [AI.win, 'AHEAD'], behind: [AI.loss, 'BEHIND'], tied: [AI.gold, 'TIED'], live: [AI.gold, 'LIVE'], pre: [AI.cyan, 'UP NEXT'],
  win: [AI.win, 'WIN'], loss: [AI.loss, 'LOSS'], push: [AI.push, 'PUSH'], void: [AI.push, 'VOID'],
};

const scoreRow = (abbr, score, picked, color) => d({ alignItems: 'center', justifyContent: 'space-between', padding: '3px 10px', background: picked ? '#111C3A' : 'transparent', borderLeft: `3px solid ${picked ? color : 'transparent'}` },
  orb(abbr, 17, picked ? '#fff' : AI.dim, 800),
  orb(String(score ?? '—'), 24, picked ? color : AI.dim, 900));

function livePanels(legs) {
  return legs.map((leg, i) => {
    const [color, word] = LIVE_STATUS[leg.status];
    const done = Boolean(LEG_RESULT[leg.status]);
    const pre = leg.status === 'pre';
    const playing = !done && !pre;
    const name = `${leg.team} ML`;
    const margin = playing ? leg.score - leg.oppScore : 0;
    const clock = done ? (leg.status === 'void' ? 'OFF' : 'FINAL') : pre ? timeET(leg.start) : `LIVE  ${leg.clock.toUpperCase()}`;
    return col({},
      i > 0 && d({ justifyContent: 'center', alignItems: 'center', height: 24 },
        d({ width: 2, height: 24, background: AI.violet }), mono('LINKED', 11, AI.violet, { marginLeft: 8 })),
      panel(color, { flexDirection: 'column', padding: '10px 16px 12px' },
        d({ justifyContent: 'space-between' },
          mono(`> CORE 0${i + 1} // ${sportLabel(leg.sport)}`, 12, color),
          d({ alignItems: 'center' },
            playing && d({ width: 8, height: 8, borderRadius: 4, background: AI.loss, marginRight: 6 }),
            mono(clock, 12, playing ? '#fff' : AI.dim))),
        d({ justifyContent: 'space-between', alignItems: 'center', margin: '4px 0 8px' },
          orb(name, name.length > 18 ? 18 : 22),
          orb(formatOdds(leg.odds), 20, AI.cyan)),
        leg.score === null
          // Fights have no score, so a finished one gets its stamp beside the opponent
          ? d({ justifyContent: 'space-between', alignItems: 'center' },
            t(`vs ${leg.opponent}`, { fontSize: 18, fontWeight: 600, color: AI.text }),
            done && d({ padding: '6px 22px', background: color }, orb(word, 20, AI.bg, 900)))
          : d({ alignItems: 'stretch' },
            col({ flex: 1 }, scoreRow(leg.abbr, leg.score, true, color), scoreRow(leg.oppAbbr, leg.oppScore, false, color)),
            col({ width: 128, marginLeft: 10, alignItems: 'center', justifyContent: 'center', border: `${done ? 2 : 1}px solid ${color}`, background: done ? color : 'transparent' },
              orb(word, done ? 24 : 17, done ? AI.bg : color, 900),
              margin !== 0 && mono(`${margin > 0 ? 'BY' : 'DOWN'} ${Math.abs(margin)}`, 12, color, { marginTop: 3 })))));
  });
}

// Where the whole parlay stands
function liveBanner(legs) {
  if (legs.some(l => l.status === 'loss')) return ['ROYAL LOSS', AI.loss];
  const waiting = legs.filter(l => !LEG_RESULT[l.status]);
  const won = legs.filter(l => l.status === 'win').length;
  if (!waiting.length) return won ? ['ROYAL WIN', AI.win] : ['ROYAL PUSH', AI.push];
  if (waiting.length === legs.length) return ['GAME ON', AI.cyan];
  // "The" only suits pro team nicknames, not colleges, clubs or fighters
  const article = ['nba', 'wnba', 'nhl', 'nfl', 'mlb'].includes(waiting[0].sport) ? 'THE ' : '';
  const need = `NEED ${article}${waiting[0].team.toUpperCase()}`;
  return [won ? `${won} OF ${legs.length} IN  //  ${need}` : need, AI.gold];
}

function royalLiveCard(pick, record, streak, totalUnits, legs) {
  const [banner, color] = liveBanner(legs);
  const toWin = pick.odds_american ? toDecimal(pick.odds_american) - 1 : 0;
  const theme = themeFor(pick.streak || 0);
  const tag = `${dateLabel(new Date(pick.event_start_time))} // 1U FLAT`;
  const kids = [
    theme ? streakHeader(theme, pick.streak, tag) : royalHeader('ROYAL ROBOT', tag),
    d({ margin: '10px 16px 0', padding: '8px 0', justifyContent: 'center', border: `1px solid ${color}`, background: AI.panel },
      orb(banner, banner.length > 32 ? 13 : 15, color, 800, { letterSpacing: 1 })),
    gap(),
    livePanels(legs),
    gap(),
    powerMeter(streak, pick.id),
    cells([
      ['PARLAY ODDS', formatOdds(pick.odds_american), AI.gold],
      ['TO WIN', `+${toWin.toFixed(2)}u`, AI.win],
      ['RECORD', `${record.wins}-${record.losses}-${record.pushes}`],
      ['UNITS', `${signed(totalUnits, 1)}u`, totalUnits >= 0 ? AI.win : AI.loss],
    ]),
    aiFooter(legs.every(l => l.over) ? 'FINAL // 1U FLAT' : 'LIVE // UPDATES EVERY 30S'),
  ];
  return theme ? framed(theme, kids) : aiCard(kids);
}

// Single-game picks made before Royal Robot
function singlePickCard(pick, record, streak, totalUnits) {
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
    pick.reasoning && note(pick.reasoning),
    gap(10),
    recordCells(record, streak, totalUnits),
    aiFooter('1U FLAT'),
  ]);
}

// live: legs from roboRoyal.liveLegs. Until a game starts, the original pick card stays.
async function generateAiPickCardImage(pick, record, streak, totalUnits, live) {
  if (pick.pick_type !== 'robo_royal') return render(singlePickCard(pick, record, streak, totalUnits));
  return render(live?.some(l => l.status !== 'pre')
    ? royalLiveCard(pick, record, streak, totalUnits, live)
    : royalPickCard(pick, record, streak, totalUnits));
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
    isRoyal && powerMeter(streak, closedPick.id),
    recordCells(record, streak, totalUnits),
    aiFooter('1U FLAT'),
  ]));
}

async function generateMonthlyRecapImage(recap, year, month) {
  const r = recap.record;
  const decided = r.wins + r.losses;
  const monthName = new Date(year, month - 1).toLocaleString('en-US', { month: 'long' }).toUpperCase();
  return render(aiCard([
    royalHeader(`${monthName} ${year}`, 'ROYAL ROBOT // MONTHLY REPORT'),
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
