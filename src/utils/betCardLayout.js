// Bet card design. Pure layout: takes a bet plus already-fetched live data.
const fs = require('fs');
const path = require('path');
const { SPORT_NAMES, WAGER_TYPES, PERIODS, FIGHT_METHODS } = require('../config/constants');
const { formatOdds, calculatePayout } = require('./odds');
const { renderPng, emojiDataUri } = require('./betCardRender');
const { trackingStatus } = require('./trackingStatus');
const { ROCK_PILE, SMOKE_BACKDROP } = require('./rockArt');
const { HEAD_HEIGHT } = require('./streakArt');
const { pickStreakDesign } = require('./streakDesigns');

const CARD_WIDTH = 500;

// Discord ID whose slips get the gold treatment
const KING_DISCORD_ID = '1246525685749649441';
const KING_TITLE = 'GAMBLING KING';
const KING_TAGLINE = 'THE KING HAS SPOKEN';

// Discord ID whose slips get the "Rock Solid" treatment (tbiggums, the crackhouse)
const BIGGUMS_DISCORD_ID = '1464701160882442271';
const BIGGUMS_TAGLINE = 'HIGHLY ADDICTIVE ACTION';
const BIGGUMS_WORDS = { open: 'ON THE STOVE', live: 'COOKIN\u2019 NOW', win: 'PURE', loss: 'STEPPED ON' };

const WHALE_STRIP = '🚨🐋🍆🐋🍆🐋🍆🐋🍆🐋🚨';

const LOGO = (() => {
  try {
    const file = path.join(__dirname, '..', 'web', 'public', 'TheGamblingKing.jpg');
    return `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return null; }
})();

const STATUS = {
  open: { bg: '#E9C35A', fg: '#E9C35A', label: 'PENDING' },
  live: { bg: '#FF3B47', fg: '#FFFFFF', label: 'LIVE' },
  win: { bg: '#E9C35A', fg: '#1B1200', label: 'WINNER' },
  loss: { bg: '#B3141F', fg: '#FFFFFF', label: 'LOST' },
  push: { bg: '#8B93A1', fg: '#0B0E13', label: 'PUSH' },
  void: { bg: '#4B5261', fg: '#FFFFFF', label: 'VOID' },
  cashout: { bg: '#5865F2', fg: '#FFFFFF', label: 'CASHED OUT' },
};

const GOOD = '#E9C35A';
const BAD = '#FF5A64';

// Dark status colours work as header fills but not as text on the card body
const readable = (color) => ({ '#B3141F': BAD, '#4B5261': '#8B93A1' }[color] || color);

const GOLD = 'linear-gradient(135deg, #8A6514 0%, #D9A92E 22%, #FFF0B0 45%, #E5B83B 62%, #A87A18 100%)';
// Winners are solid gold; pending stays dark with gold lettering so the two can't be confused.
// `fill` is for blocks only: `bg` is also used as a text colour.
STATUS.open.fill = '#1F1809';
STATUS.win.fill = GOLD;
const OCEAN = 'linear-gradient(135deg, #03244A 0%, #0A66B5 45%, #35D0E8 75%, #0A5A9E 100%)';

const BASE_THEME = {
  bg: '#08090C', statA: '#12141B', statB: '#181B24', line: '#1C1F27',
  title: '#FFFFFF', muted: '#8089A0', odds: '#C9D0E0', note: '#C9D0E0',
  idle: '#3A3F4B', slip: '#5A6275',
};
const KING_THEME = {
  ...BASE_THEME,
  bg: '#0C0903', statA: '#171207', statB: '#1F1809', line: '#3A2E10',
  title: '#F6D46B', muted: '#B49B57', odds: '#F6D46B', note: '#E9DCB4',
  idle: '#5A4A1E', slip: '#8C7637', frame: GOLD,
};
const WHALE_THEME = {
  ...BASE_THEME,
  bg: '#04101F', statA: '#071A30', statB: '#0A2240', line: '#12355C',
  title: '#8FF0FF', muted: '#7FA6CC', odds: '#8FF0FF', note: '#D4ECFF',
  idle: '#1F4670', slip: '#5C85AD', frame: OCEAN,
};

const ROCK = 'linear-gradient(135deg, #8E8A7C 0%, #E9E6DA 30%, #FFFFFF 48%, #CFCBBB 65%, #8E8A7C 100%)';
const ROCK_THEME = {
  ...BASE_THEME,
  bg: '#0B0D12', statA: '#12161F', statB: '#171C27', line: '#232A38',
  muted: '#8B97AE', odds: '#E9E6DA', note: '#E9E6DA',
  idle: '#3A4356', slip: '#7C889F', frame: ROCK,
};

const streakTheme = (s) => ({
  ...BASE_THEME,
  bg: s.bg, statA: s.statA, statB: s.statB, line: s.statB, idle: s.statB,
  muted: s.muted, slip: s.muted, odds: s.accent, note: s.accent, frame: s.frame,
});

// ── Element helpers (Satori needs display:flex on every div) ──
const d = (style, ...kids) => ({
  type: 'div',
  props: { style: { display: 'flex', ...style }, children: kids.flat().filter(Boolean) },
});
const col = (style, ...kids) => d({ flexDirection: 'column', ...style }, ...kids);
const t = (text, style) => ({
  type: 'div',
  props: { style: { display: 'flex', wordBreak: 'break-word', ...style }, children: String(text) },
});
const img = (src, size, style = {}) => ({ type: 'img', props: { src, width: size, height: size, style } });
const shape = (type, props) => ({ type, props });

const crown = (width, fill) => shape('svg', {
  width,
  height: Math.round(width * 0.75),
  viewBox: '0 0 32 24',
  children: [
    shape('path', { d: 'M3 18 L2 6 L10 11 L16 2 L22 11 L30 6 L29 18 Z', fill }),
    shape('rect', { x: 3, y: 20, width: 26, height: 3.5, rx: 1, fill }),
    shape('circle', { cx: 2, cy: 5, r: 2, fill }),
    shape('circle', { cx: 16, cy: 2.2, r: 2.2, fill }),
    shape('circle', { cx: 30, cy: 5, r: 2, fill }),
  ],
});

const progressBar = (ratio, fill, track) => {
  const pct = Math.max(0, Math.min(1, Number(ratio) || 0)) * 100;
  return d({ width: '100%', height: 6, borderRadius: 3, background: track },
    pct > 0 && d({ width: `${pct}%`, height: 6, borderRadius: 3, background: fill }));
};

// ── Text helpers ──
const fmtU = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? parseFloat(n.toFixed(2)) : v;
};
const signedU = (n) => `${n > 0 ? '+' : ''}${fmtU(n)}u`;
// In all caps "o24.5" reads like "024.5", so spell it out
const spellOverUnder = (s) => String(s || '').replace(
  /\b([ou])\s?(\d+\.\d+)\b/gi,
  (_, side, line) => `${side.toLowerCase() === 'o' ? 'OVER' : 'UNDER'} ${line}`,
);
const up = (s) => String(s || '').toUpperCase();
const golfScore = (s) => {
  const n = parseInt(s, 10);
  if (s == null || Number.isNaN(n)) return '-';
  if (n === 0) return 'E';
  return n > 0 ? `+${n}` : `${n}`;
};

function matchupOf(item) {
  const isMatchPlay = (item.wager_type === '2ball' || item.wager_type === '3ball')
    && item.match_player_a && item.match_player_b;
  if (isMatchPlay) {
    const a = item.match_player_a2 ? `${item.match_player_a} / ${item.match_player_a2}` : item.match_player_a;
    const b = item.match_player_b2 ? `${item.match_player_b} / ${item.match_player_b2}` : item.match_player_b;
    return item.match_player_c ? `${a} / ${b} / ${item.match_player_c}` : `${a} vs ${b}`;
  }
  return item.team_a && item.team_b ? `${item.team_a} vs ${item.team_b}` : null;
}

const isInProgress = (live = {}) => live.score?.state === 'in'
  || live.golf?.roundStatus === 'in'
  || live.match?.overallStatus === 'in';

function tagsOf(item) {
  const tags = [];
  if (item.period && item.period !== 'full_game') tags.push(up(PERIODS[item.period] || item.period));
  if (['ufc', 'boxing'].includes(item.sport)) {
    if (item.fight_round) tags.push(`RD ${item.fight_round}`);
    if (item.fight_method) tags.push(up(FIGHT_METHODS[item.fight_method] || item.fight_method));
  }
  if (item.sport?.startsWith('golf')) {
    if (item.golf_round) tags.push(`ROUND ${item.golf_round}`);
    if (item.golf_hole) tags.push(`HOLE ${item.golf_hole}`);
  }
  return tags;
}

// ── Tracking badge ──
const TRACKING = {
  auto: { color: GOOD, label: 'AUTO-TRACKING' },
  searching: { color: '#FFB020', label: 'FINDING GAME' },
  manual: { color: '#AEB6C6', label: 'MANUAL CLOSE' },
};

function trackingBadge(state, text = TRACKING[state].label) {
  const { color } = TRACKING[state];
  return d({ alignItems: 'center', alignSelf: 'flex-start', marginTop: 8 },
    d({ width: 9, height: 9, borderRadius: 5, marginRight: 6, ...(state === 'manual' ? { border: `2px solid ${color}` } : { background: color }) }),
    t(text, { fontSize: 14, fontWeight: 700, letterSpacing: 1, color }));
}

// Whole-parlay summary: how many of the unsettled legs the bot will handle
function parlayTracking(legs) {
  const states = legs.filter(l => (l.status || 'open') === 'open').map(trackingStatus);
  if (!states.length) return null;
  const auto = states.filter(s => s === 'auto').length;
  const worst = states.includes('manual') ? 'manual' : states.includes('searching') ? 'searching' : 'auto';
  const text = worst === 'auto' ? 'AUTO-TRACKING ALL LEGS' : `AUTO-TRACKING ${auto} OF ${states.length} OPEN LEGS`;
  return d({ padding: '4px 20px 6px' }, trackingBadge(worst, text));
}

// ── Live trackers (shared by singles and parlay legs) ──
function trackers(live = {}, theme, accent) {
  const out = [];
  const row = (left, right, color = '#FFFFFF') => d({ justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
    t(up(left), { flex: 1, fontSize: 19, fontWeight: 700, color }),
    right && t(up(right), { fontSize: 15, fontWeight: 600, color: theme.muted, marginLeft: 10, flexShrink: 0 }));
  const barRow = (ratio, fill, label) => d({ alignItems: 'center', marginTop: 6 },
    d({ flex: 1 }, progressBar(ratio, fill, theme.line)),
    t(label, { fontSize: 16, fontWeight: 700, color: '#FFFFFF', marginLeft: 10 }));

  const { score, golf, match, prop, batting } = live;

  if (golf && golf.roundStatus !== 'pre') {
    const final = golf.roundStatus === 'post';
    const total = golf.totalHoles || 18;
    const round = `${golf.roundScore || '—'} (${golf.roundDisplay || 'E'})`;
    const overall = `${golf.position ? `T${golf.position} ` : ''}(${golf.overallScore ?? 'E'})`;
    out.push(row(final ? `R${golf.roundNum} Final: ${round}` : `Thru ${golf.holesCompleted} · Score ${round}`, overall));
    out.push(barRow(golf.holesCompleted / total, accent, final ? 'COMPLETE' : `${golf.holesCompleted} / ${total}`));
  } else if (match && match.overallStatus !== 'pre') {
    const side = (g) => `${g?.displayName || '—'}: ${golfScore(g?.roundScore)}${g?.strokeCount != null ? ` (${g.strokeCount})` : ''}`;
    const status = match.matchStatus;
    const statusColor = !status || status.label === 'AS' ? theme.muted : (status.ahead ? GOOD : BAD);
    const thru = match.overallStatus === 'post' ? 'Final'
      : (match.groupA?.holesCompleted ?? match.maxHoles) ? `Thru ${match.groupA?.holesCompleted ?? match.maxHoles}` : 'In progress';
    out.push(row(side(match.groupA), thru));
    out.push(d({ justifyContent: 'space-between', alignItems: 'center' },
      t(up(side(match.groupB)), { flex: 1, fontSize: 19, fontWeight: 700, color: theme.odds }),
      status && t(up(status.label), { fontSize: 22, fontWeight: 800, color: statusColor, marginLeft: 10 })));
    if (match.groupC) out.push(t(up(side(match.groupC)), { fontSize: 17, fontWeight: 600, color: theme.muted }));
    if (match.tournamentName) {
      out.push(t(up(`${match.tournamentName}${match.roundNum ? ` · R${match.roundNum}` : ''}`),
        { fontSize: 14, fontWeight: 600, color: theme.muted, marginTop: 2 }));
    }
  } else if (score && score.state !== 'pre') {
    const prefix = score.isNrfi ? '1st: ' : '';
    out.push(row(
      `${prefix}${score.awayAbbr} ${score.awayScore}  —  ${score.homeAbbr} ${score.homeScore}`,
      score.detail,
      score.state === 'in' ? GOOD : '#FFFFFF',
    ));
  }

  if (prop && prop.line == null) {
    out.push(row(`${prop.playerName} · ${prop.note || prop.label}`, null, theme.muted));
  } else if (prop) {
    const over = prop.direction === 'over';
    const hitting = over ? prop.current > prop.line : prop.current < prop.line;
    // An "under" that has passed its line is dead, so show it red
    const fill = hitting && over ? GOOD : (!over && !hitting ? BAD : accent);
    out.push(barRow(prop.line ? prop.current / prop.line : 0, fill,
      up(`${prop.label} ${prop.rawDisplay || prop.current} · ${over ? 'Over' : 'Under'} ${prop.line}`)));
  }

  const statLine = prop?.statLine || batting;
  if (statLine) out.push(t(up(statLine), { fontSize: 16, fontWeight: 600, color: '#8BA3C7', marginTop: 6 }));

  return out;
}

// ── Sections ──
function statusChip(status, border) {
  return t(status.label, {
    background: status.fill || status.bg, color: status.fg, fontStyle: 'italic', fontWeight: 800, fontSize: 22,
    letterSpacing: 2, padding: '3px 14px', borderRadius: 4, border: `2px solid ${border}`, flexShrink: 0,
  });
}

const emojiStrip = (background) => d({ justifyContent: 'center', padding: '6px 0', background },
  t(WHALE_STRIP, { fontSize: 22 }));

// Header shared by every streak design
function streakHeader({ design, whale, state, status, kind, name }) {
  const picture = design.art && { type: 'img', props: { src: design.art.src, width: design.art.w, height: design.art.h } };
  const align = design.centered ? 'center' : 'flex-start';
  const stripes = design.stripes && { type: 'img', props: { src: design.stripes.src, width: CARD_WIDTH - 10, height: design.stripes.h, style: { objectFit: 'cover' } } };
  const title = (row) => {
    const text = typeof row.text === 'function' ? row.text(up(name)) : row.text;
    // A line with a name in it shrinks to fit rather than cutting the name off (12 letters fit at full size)
    const extra = text.length - up(name).length;
    const size = typeof row.text === 'function' ? Math.round(row.size * Math.min(1, (12 + extra) / text.length)) : row.size;
    return t(text, {
      fontStyle: row.upright ? 'normal' : 'italic', fontWeight: 800, fontSize: size, color: row.color, lineHeight: 1,
      letterSpacing: row.spacing ?? 1,
      ...(row.shadow === null ? {} : { textShadow: `3px 3px 0 ${row.shadow || '#000000'}` }),
    });
  };

  return col({},
    whale && emojiStrip(design.statA),
    stripes,
    d({
      backgroundImage: design.backdrop, backgroundSize: `${CARD_WIDTH}px ${HEAD_HEIGHT}px`, height: HEAD_HEIGHT,
      alignItems: 'center', padding: '0 16px',
    },
      design.artLeft && picture && d({ marginRight: 12 }, picture),
      col({ flex: 1, alignItems: align },
        design.lines.map(title),
        t(whale ? `WHALE DICK \u00B7 ${kind}` : kind, {
          marginTop: 3, borderRadius: 3, padding: '0 6px', background: 'rgba(0,0,0,0.75)',
          fontWeight: 700, fontSize: 15, letterSpacing: 2, color: '#FFFFFF',
        }),
        t(design.words[state] || status.label, {
          marginTop: 5, borderRadius: 4, padding: '0 12px', fontWeight: 800, fontSize: 20, letterSpacing: 2,
          background: design.chip[0], color: design.chip[1],
        })),
      !design.artLeft && picture),
    stripes,
    design.edge && { type: 'img', props: { src: design.edge.src, width: CARD_WIDTH - 10, height: design.edge.h, style: { objectFit: 'cover' } } });
}

function header({ king, whale, biggums, streak, status, state, kind, name }) {
  const ink = '#1B1200';

  if (streak) return streakHeader({ design: streak.design, whale, state, status, kind, name });

  if (biggums) {
    return col({},
      whale && emojiStrip('#12161F'),
      d({ backgroundImage: `url(${SMOKE_BACKDROP})`, backgroundSize: '500px 130px', height: 130, alignItems: 'center', padding: '0 16px' },
        { type: 'img', props: { src: ROCK_PILE, width: 124, height: 86 } },
        col({ flex: 1, marginLeft: 14 },
          t(whale ? 'WHALE DICK ROCK' : 'ROCK SOLID', { fontStyle: 'italic', fontWeight: 800, fontSize: whale ? 36 : 52, color: '#FFFFFF', letterSpacing: whale ? 1 : 2, lineHeight: 1 }),
          t(kind, { fontWeight: 700, fontSize: 16, letterSpacing: 2, color: '#CFCBBB', marginTop: 3 }),
          t(BIGGUMS_WORDS[state] || status.label, {
            alignSelf: 'flex-start', marginTop: 8, borderRadius: 4, padding: '1px 12px', fontWeight: 800, fontSize: 21, letterSpacing: 2,
            background: state === 'live' ? STATUS.live.bg : '#E9E6DA', color: state === 'live' ? STATUS.live.fg : '#15171C',
          }))));
  }

  if (king) {
    return col({},
      whale && emojiStrip('#171207'),
      d({ backgroundImage: GOLD, justifyContent: 'space-between', alignItems: 'center', padding: '10px 18px' },
        d({ alignItems: 'center', flex: 1 },
          crown(44, ink),
          col({ marginLeft: 12, flex: 1 },
            t(whale ? 'ROYAL WHALE DICK' : KING_TITLE, { fontStyle: 'italic', fontWeight: 800, fontSize: whale ? 27 : 30, color: ink, letterSpacing: whale ? 1 : 2, lineHeight: 1 }),
            t(kind, { fontWeight: 700, fontSize: 15, color: ink, letterSpacing: 2, marginTop: 3 }))),
        statusChip(status, ink)));
  }

  if (whale) {
    return col({},
      emojiStrip('#071A30'),
      d({ backgroundImage: OCEAN, justifyContent: 'space-between', alignItems: 'center', padding: '10px 18px' },
        col({ flex: 1 },
          t('WHALE DICK', { fontStyle: 'italic', fontWeight: 800, fontSize: 40, color: '#FFFFFF', letterSpacing: 2, lineHeight: 1 }),
          t(kind, { fontWeight: 700, fontSize: 15, color: '#E4FBFF', letterSpacing: 2, marginTop: 3 })),
        statusChip(status, '#FFFFFF')));
  }

  return d({ background: status.fill || status.bg, justifyContent: 'space-between', alignItems: 'center', padding: '6px 20px' },
    t(status.label, { fontStyle: 'italic', fontWeight: 800, fontSize: 30, color: status.fg, letterSpacing: 2, flexShrink: 0 }),
    t(kind, { fontWeight: 700, fontSize: 18, color: status.fg, letterSpacing: 2, marginLeft: 12, textAlign: 'right' }));
}

function tagRow(tags, theme) {
  if (!tags.length) return null;
  return d({ flexWrap: 'wrap', marginBottom: 6 }, tags.map(tag => t(tag, {
    fontSize: 14, fontWeight: 700, letterSpacing: 1, color: theme.odds, border: `1px solid ${theme.idle}`,
    borderRadius: 3, padding: '1px 8px', marginRight: 6,
  })));
}

// A player prop shows the player's name on its own line above the prop, unless the pick already names him
function namedLines(pick, name) {
  if (!name || !pick) return null;
  const last = name.trim().split(/\s+/).pop().toLowerCase();
  return pick.toLowerCase().includes(last) ? null : [name.trim(), pick];
}

// Gold on the plain card, white on the King's gold card, the design's own accent on a themed slip. Never the loss red.
const propColor = (theme) => (theme.title !== '#FFFFFF' ? '#FFFFFF' : theme.frame ? theme.odds : '#F6D46B');

// One line on a parlay leg: the player's name in white, then the prop in the accent color
function legTitle(leg, theme, accent) {
  const style = { fontSize: 25, fontWeight: 800, lineHeight: 1.1 };
  const named = namedLines(leg.pick, leg.player_name);
  if (!named) return t(up(spellOverUnder(leg.pick || '—')), { ...style, color: '#FFFFFF' });
  return d({ flexWrap: 'wrap' },
    t(up(named[0]), { ...style, color: '#FFFFFF', marginRight: 8 }),
    t(up(spellOverUnder(named[1])), { ...style, color: propColor(theme, accent) }));
}

function singleBody(bet, live, theme, accent, { king, whale }) {
  let pick = bet.pick || '—';
  let market = null;
  if (bet.bet_category === 'futures') {
    const parts = pick.split(': ');
    if (parts.length > 1) {
      market = parts[0];
      pick = parts.slice(1).join(': ');
    }
  }
  pick = up(spellOverUnder(pick));
  const titles = namedLines(pick, bet.player_name && up(bet.player_name)) || [pick];
  const longest = Math.max(...titles.map(s => s.length));
  const size = longest <= 15 ? 66 : longest <= 24 ? 52 : longest <= 40 ? 42 : 34;
  const matchup = matchupOf(bet);
  const tags = tagsOf(bet);
  if (bet.is_retro) tags.push('RETRO');
  const line = (text, style) => t(up(text), { fontWeight: 600, letterSpacing: 1, ...style });

  return col({ padding: '16px 20px', position: 'relative' },
    king && !whale && d({ position: 'absolute', right: 18, top: 26, opacity: 0.13 }, crown(150, '#FFD75A')),
    whale && d({ position: 'absolute', right: 14, top: 8, opacity: 0.16 }, img(emojiDataUri('🐋'), 150)),
    tagRow(tags, theme),
    // On a player prop the name keeps the title color and the prop takes the accent, to split them up
    titles.map((text, i) => t(text, { fontStyle: 'italic', fontWeight: 800, fontSize: size, lineHeight: 1.05,
      color: titles.length > 1 && i === 1 ? propColor(theme, accent) : theme.title })),
    market && line(market, { fontSize: 20, color: theme.muted, marginTop: 6 }),
    matchup && line(matchup, { fontSize: 22, color: titles.length > 1 ? theme.odds : theme.frame ? '#FFFFFF' : readable(accent), marginTop: 8 }),
    bet.event_start_time && line(bet.event_start_time, { fontSize: 16, fontWeight: 500, color: theme.muted }),
    (bet.status || 'open') === 'open' && trackingBadge(trackingStatus(bet)),
    trackers(live, theme, accent));
}

function parlayBody(bet, legLive, theme, accent) {
  // Same-game parlays show the matchup once at the top instead of on every leg
  const matchups = new Set(bet.parlay_legs
    .filter(l => l.team_a && l.team_b)
    .map(l => [l.team_a, l.team_b].sort().join('|')));
  const sameGame = matchups.size === 1;
  const first = bet.parlay_legs.find(l => l.team_a && l.team_b);

  const legColor = { win: GOOD, loss: STATUS.loss.bg, push: STATUS.push.bg, void: STATUS.void.bg };
  const legWord = { win: 'HIT', loss: 'MISS', push: 'PUSH', void: 'VOID' };

  return col({ paddingBottom: 6 },
    bet.is_retro && col({ padding: '10px 20px 0' }, tagRow(['RETRO'], theme)),
    sameGame && t(up(`${first.team_a} vs ${first.team_b}`), {
      fontSize: 20, fontWeight: 700, letterSpacing: 1, color: theme.frame ? '#FFFFFF' : readable(accent), padding: '12px 20px 4px',
    }),
    bet.parlay_legs.map((leg, i) => {
      const live = legLive[i] || {};
      const liveNow = (leg.status || 'open') === 'open' && isInProgress(live);
      const color = liveNow ? STATUS.live.bg : legColor[leg.status] || theme.idle;
      const word = liveNow ? 'LIVE' : legWord[leg.status];
      const matchup = !sameGame || !leg.team_a ? matchupOf(leg) : null;
      const sub = [SPORT_NAMES[leg.sport] || leg.sport, ...tagsOf(leg), matchup].filter(Boolean).join(' · ');

      return d({ padding: '9px 20px', borderBottom: `1px solid ${theme.line}` },
        d({ width: 6, borderRadius: 2, marginRight: 14, background: color }),
        col({ flex: 1 },
          d({ justifyContent: 'space-between', alignItems: 'flex-start' },
            col({ flex: 1 },
              legTitle(leg, theme, accent),
              sub && t(up(sub), { fontSize: 14, fontWeight: 500, letterSpacing: 1, color: theme.muted }),
              leg.event_start_time && t(up(leg.event_start_time), { fontSize: 14, fontWeight: 500, letterSpacing: 1, color: theme.muted }),
              (bet.status || 'open') === 'open' && (leg.status || 'open') === 'open' && trackingBadge(trackingStatus(leg))),
            col({ alignItems: 'flex-end', marginLeft: 12, flexShrink: 0 },
              leg.odds_american && t(formatOdds(leg.odds_american), { fontSize: 24, fontWeight: 700, color: theme.odds }),
              word && t(word, { fontSize: 15, fontWeight: 800, letterSpacing: 1, color: leg.status === 'loss' ? BAD : color }))),
          trackers(live, theme, accent)));
    }),
    (bet.status || 'open') === 'open' && parlayTracking(bet.parlay_legs));
}

function statsRow(bet, status, theme, { king, whale, biggums, streak }) {
  const units = fmtU(bet.units);
  const odds = bet.odds_american ? formatOdds(bet.odds_american) : '—';

  let label = 'TO WIN';
  let value = bet.odds_american ? `+${calculatePayout(bet.odds_american, bet.units)}u` : '—';
  if (bet.status === 'win') label = 'PROFIT';
  if (bet.status === 'loss') { label = 'LOST'; value = `-${units}u`; }
  if (bet.status === 'push' || bet.status === 'void') { label = 'RETURNED'; value = `${units}u`; }
  if (bet.status === 'cashout' && bet.cash_out_amount != null) {
    label = 'CASHED OUT';
    value = signedU(parseFloat(bet.cash_out_amount) - parseFloat(bet.units));
  }

  const stat = (name, text, fill, color) => col({ flex: 1, alignItems: 'center', padding: '10px 0', ...fill },
    t(name, { fontSize: 14, fontWeight: 600, color, opacity: 0.75, letterSpacing: 2 }),
    t(text, { fontSize: String(text).length > 8 ? 30 : 38, fontWeight: 800, color }));

  // The payout box is the theme colour, except when the bet didn't pay
  let payout = { fill: { background: status.fill || status.bg }, color: status.fg };
  if (king || whale || biggums || streak) {
    if (streak) payout = { fill: { background: streak.design.pay[0] }, color: streak.design.pay[1] };
    else if (king) payout = { fill: { backgroundImage: GOLD }, color: '#1B1200' };
    else if (biggums) payout = { fill: { backgroundImage: ROCK }, color: '#15171C' };
    else payout = { fill: { backgroundImage: OCEAN }, color: '#FFFFFF' };
    if (bet.status === 'loss') payout = { fill: { background: '#3A0D10' }, color: '#FF8A90' };
  }

  return d(theme.frame ? { borderTop: `2px solid ${streak ? streak.design.accent : king ? '#D9A92E' : biggums ? '#CFCBBB' : '#35D0E8'}` } : {},
    stat('ODDS', odds, { background: theme.statA }, '#FFFFFF'),
    stat('WAGER', `${units}u`, { background: theme.statB }, '#FFFFFF'),
    stat(label, value, payout.fill, payout.color));
}

function footer(bet, name, theme, { king, biggums, streak }) {
  const tagline = streak ? streak.design.tagline(streak.count)
    : king ? KING_TAGLINE : biggums ? BIGGUMS_TAGLINE : null;
  const slip = bet.slip_number ? `#${bet.slip_number}` : (bet.id ? `#${String(bet.id).slice(0, 8)}` : '');
  let placed = '';
  if (bet.created_at) {
    const when = new Date(bet.created_at);
    const opts = { timeZone: 'America/New_York' };
    placed = `${when.toLocaleDateString('en-US', { ...opts, month: 'short', day: 'numeric', year: 'numeric' })} · ${when.toLocaleTimeString('en-US', { ...opts, hour: 'numeric', minute: '2-digit' })}`;
  }

  return d({ alignItems: 'center', padding: '10px 20px' },
    LOGO && img(LOGO, 30, { borderRadius: 15 }),
    col({ flex: 1, marginLeft: 10 },
      t(tagline || up(name),
        { fontSize: 19, fontWeight: 700, letterSpacing: king ? 2 : 1, color: king ? theme.title : (biggums || streak) ? theme.odds : '#FFFFFF' }),
      placed && t(up(biggums || streak ? `${name} · ${placed}` : placed), { fontSize: 13, fontWeight: 500, letterSpacing: 1, color: theme.slip })),
    king && d({ marginRight: 12 }, crown(22, '#D9A92E'), d({ margin: '0 5px' }, crown(22, '#D9A92E')), crown(22, '#D9A92E')),
    t(slip, { fontSize: 17, fontWeight: 600, color: theme.slip, flexShrink: 0 }));
}

// ── Card ──
function buildBetCard(bet, name, { single = {}, legs = [] } = {}) {
  const isParlay = bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0;
  const owner = bet.discord_id === KING_DISCORD_ID ? 'king' : bet.discord_id === BIGGUMS_DISCORD_ID ? 'crack' : null;
  const streak = pickStreakDesign(bet, owner);
  const king = !streak && owner === 'king';
  const whale = !!bet.is_whale;
  const biggums = !streak && owner === 'crack';
  const flags = { king, whale, biggums, streak };

  const betStatus = bet.status || 'open';
  const liveNow = betStatus === 'open' && (isParlay
    ? legs.some((live, i) => (bet.parlay_legs[i]?.status || 'open') === 'open' && isInProgress(live))
    : isInProgress(single));
  const state = liveNow ? 'live' : betStatus;
  const status = STATUS[state] || STATUS.open;

  const theme = streak ? streakTheme(streak.design) : king ? KING_THEME : biggums ? ROCK_THEME : whale ? WHALE_THEME : BASE_THEME;
  const accent = streak ? streak.design.accent : king ? '#E5B83B' : biggums ? '#E9E6DA' : whale ? '#35D0E8' : status.bg;

  const sport = up(SPORT_NAMES[bet.sport] || bet.sport);
  const kind = isParlay
    ? `${bet.parlay_legs.length} LEGS / PARLAY`
    : [sport, up(WAGER_TYPES[bet.wager_type] || { '2ball': '2-Ball', '3ball': '3-Ball' }[bet.wager_type])].filter(Boolean).join(' / ');

  const inner = col({ width: theme.frame ? CARD_WIDTH - 10 : CARD_WIDTH, flexShrink: 0, background: theme.bg, overflow: 'hidden', borderRadius: theme.frame ? 5 : 6 },
    header({ ...flags, status, state, kind, name }),
    isParlay ? parlayBody(bet, legs, theme, accent) : singleBody(bet, single, theme, accent, flags),
    statsRow(bet, status, theme, flags),
    bet.bet_note && t(up(bet.bet_note), { fontSize: 16, fontWeight: 600, letterSpacing: 1, color: theme.note, padding: '10px 20px 0' }),
    footer(bet, name, theme, flags),
    whale && emojiStrip(theme.statA));

  const frame = theme.frame ? { padding: 5, borderRadius: 10, backgroundImage: theme.frame } : {};

  // Satori only rounds all four frame corners when the frame isn't the root element
  return d({ width: CARD_WIDTH, fontFamily: 'Barlow' },
    d({ width: CARD_WIDTH, ...frame }, inner));
}

const renderBetCard = (bet, name, live) => renderPng(buildBetCard(bet, name, live), CARD_WIDTH);

module.exports = { renderBetCard, KING_DISCORD_ID, BIGGUMS_DISCORD_ID };
