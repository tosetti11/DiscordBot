// Bet card design. Pure layout: takes a bet plus already-fetched live data.
const fs = require('fs');
const path = require('path');
const { SPORT_NAMES, WAGER_TYPES, PERIODS, FIGHT_METHODS } = require('../config/constants');
const { formatOdds, calculatePayout } = require('./odds');
const { renderPng, emojiDataUri } = require('./betCardRender');
const { trackingStatus } = require('./trackingStatus');
const { ROCK_PILE, SMOKE_BACKDROP } = require('./rockArt');
const { CLOWN_FACE, POLKA_BACKDROP } = require('./clownArt');
const { FIRE_BACKDROP, FLAMING_MIC } = require('./fireArt');

const CARD_WIDTH = 500;

// Discord ID whose slips get the gold treatment
const KING_DISCORD_ID = '1246525685749649441';
const KING_TITLE = 'GAMBLING KING';
const KING_TAGLINE = 'THE KING HAS SPOKEN';

// Discord ID whose slips get the "Rock Solid" treatment (tbiggums, the crackhouse)
const BIGGUMS_DISCORD_ID = '1464701160882442271';
const BIGGUMS_TAGLINE = 'HIGHLY ADDICTIVE ACTION';
const BIGGUMS_WORDS = { open: 'ON THE STOVE', live: 'COOKIN\u2019 NOW', win: 'PURE', loss: 'STEPPED ON' };

// A losing streak gets the "Certified Clown" slip. The King and tbiggums are never clowned.
const CLOWN_STREAK = 3;
const NEVER_CLOWN = [KING_DISCORD_ID, BIGGUMS_DISCORD_ID];
const CLOWN_WORDS = { open: 'HONK HONK', live: 'CIRCUS IS LIVE', win: 'NOT A CLOWN?', loss: 'STILL A CLOWN' };

// Same for a winning streak: the "I Spit Hot Fire" slip
const FIRE_STREAK = 5;
const FIRE_WORDS = { open: 'DYLAN DYLAN DYLAN', live: 'SPITTIN\u2019 LIVE', win: 'HOT FIRE!', loss: 'MIC CUT OFF' };

const WHALE_STRIP = '🚨🐋🍆🐋🍆🐋🍆🐋🍆🐋🚨';

const LOGO = (() => {
  try {
    const file = path.join(__dirname, '..', 'web', 'public', 'TheGamblingKing.jpg');
    return `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return null; }
})();

const STATUS = {
  open: { bg: '#FF8732', fg: '#1A0D00', label: 'PENDING' },
  live: { bg: '#FF3B47', fg: '#FFFFFF', label: 'LIVE' },
  win: { bg: '#2BE07A', fg: '#00210E', label: 'WINNER' },
  loss: { bg: '#B3141F', fg: '#FFFFFF', label: 'LOST' },
  push: { bg: '#8B93A1', fg: '#0B0E13', label: 'PUSH' },
  void: { bg: '#4B5261', fg: '#FFFFFF', label: 'VOID' },
  cashout: { bg: '#5865F2', fg: '#FFFFFF', label: 'CASHED OUT' },
};

const GOOD = '#2BE07A';
const BAD = '#FF5A64';

// Dark status colours work as header fills but not as text on the card body
const readable = (color) => ({ '#B3141F': BAD, '#4B5261': '#8B93A1' }[color] || color);

const GOLD = 'linear-gradient(135deg, #8A6514 0%, #D9A92E 22%, #FFF0B0 45%, #E5B83B 62%, #A87A18 100%)';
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

const CLOWN_YELLOW = '#FFD400';
const CLOWN_THEME = {
  ...BASE_THEME,
  bg: '#150A29', statA: '#1F103B', statB: '#281549', line: '#3B2366',
  muted: '#B7A2E0', odds: CLOWN_YELLOW, note: '#E7DCFF',
  idle: '#4A2F7C', slip: '#9C86C9',
  frame: 'linear-gradient(90deg, #E3202E 0%, #FF8C1A 20%, #FFD400 40%, #2BB24C 60%, #1E7FE0 80%, #7B3FC4 100%)',
};

const FIRE_YELLOW = '#FFC400';
const FIRE_THEME = {
  ...BASE_THEME,
  bg: '#140703', statA: '#1F0C05', statB: '#2A1107', line: '#43200E',
  muted: '#D69C7E', odds: FIRE_YELLOW, note: '#FFE3D2',
  idle: '#5A2A12', slip: '#B07A5E',
  frame: 'linear-gradient(135deg, #B3140A 0%, #FF5A00 35%, #FFD400 50%, #FF5A00 65%, #B3140A 100%)',
};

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

  if (prop) {
    const over = prop.direction === 'over';
    const hitting = over ? prop.current > prop.line : prop.current < prop.line;
    // An "under" that has passed its line is dead, so show it red
    const fill = hitting && over ? GOOD : (!over && !hitting ? BAD : accent);
    out.push(barRow(prop.line ? prop.current / prop.line : 0, fill,
      up(`${prop.label} ${prop.rawDisplay || prop.current} · ${over ? 'Over' : 'Under'} ${prop.line}`)));
  }

  if (batting) out.push(t(up(batting), { fontSize: 16, fontWeight: 600, color: '#8BA3C7', marginTop: 6 }));

  return out;
}

// ── Sections ──
function statusChip(status, border) {
  return t(status.label, {
    background: status.bg, color: status.fg, fontStyle: 'italic', fontWeight: 800, fontSize: 22,
    letterSpacing: 2, padding: '3px 14px', borderRadius: 4, border: `2px solid ${border}`, flexShrink: 0,
  });
}

const emojiStrip = (background) => d({ justifyContent: 'center', padding: '6px 0', background },
  t(WHALE_STRIP, { fontSize: 22 }));

function header({ king, whale, biggums, clown, fire, status, state, kind }) {
  const ink = '#1B1200';

  if (fire) {
    const outline = (size) => `${size}px ${size}px 0 #000000`;
    return col({},
      whale && emojiStrip('#1F0C05'),
      d({ backgroundImage: `url(${FIRE_BACKDROP})`, backgroundSize: '500px 150px', height: 150, alignItems: 'center', padding: '0 16px' },
        col({ flex: 1 },
          t(whale ? 'WHALE DICK' : 'I SPIT', { fontStyle: 'italic', fontWeight: 800, fontSize: 32, color: '#FFFFFF', lineHeight: 1, textShadow: outline(3) }),
          t('HOT FIRE', { fontStyle: 'italic', fontWeight: 800, fontSize: 58, color: '#FFD400', lineHeight: 1, textShadow: outline(4) }),
          t(kind, { alignSelf: 'flex-start', marginTop: 2, borderRadius: 3, padding: '0 6px', background: 'rgba(0,0,0,0.75)', fontWeight: 700, fontSize: 15, letterSpacing: 2, color: '#FFFFFF' }),
          t(FIRE_WORDS[state] || status.label, {
            alignSelf: 'flex-start', marginTop: 5, borderRadius: 4, padding: '0 12px', fontWeight: 800, fontSize: 20, letterSpacing: 2,
            background: '#000000', color: '#FFFFFF',
          })),
        { type: 'img', props: { src: FLAMING_MIC, width: 96, height: 134 } }));
  }

  if (clown) {
    return col({},
      whale && emojiStrip('#1F103B'),
      d({ backgroundImage: `url(${POLKA_BACKDROP})`, backgroundSize: '500px 150px', height: 150, alignItems: 'center', padding: '0 16px' },
        col({ flex: 1 },
          t(whale ? 'WHALE DICK' : 'CERTIFIED', { fontWeight: 800, fontSize: 22, color: CLOWN_YELLOW, letterSpacing: whale ? 5 : 10, lineHeight: 1 }),
          t('CLOWN', { fontStyle: 'italic', fontWeight: 800, fontSize: 66, color: '#FFFFFF', letterSpacing: 4, lineHeight: 1, textShadow: '4px 4px 0 #E3202E' }),
          t(kind, { fontWeight: 700, fontSize: 15, letterSpacing: 2, color: '#E7DCFF' }),
          t(CLOWN_WORDS[state] || status.label, {
            alignSelf: 'flex-start', marginTop: 6, borderRadius: 20, padding: '0 14px', fontWeight: 800, fontSize: 21, letterSpacing: 3,
            background: '#E3202E', color: '#FFFFFF',
          })),
        { type: 'img', props: { src: CLOWN_FACE, width: 132, height: 122 } }));
  }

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

  return d({ background: status.bg, justifyContent: 'space-between', alignItems: 'center', padding: '6px 20px' },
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
  const size = pick.length <= 15 ? 66 : pick.length <= 24 ? 52 : pick.length <= 40 ? 42 : 34;
  const matchup = matchupOf(bet);
  const tags = tagsOf(bet);
  if (bet.is_retro) tags.push('RETRO');
  const line = (text, style) => t(up(text), { fontWeight: 600, letterSpacing: 1, ...style });

  return col({ padding: '16px 20px', position: 'relative' },
    king && !whale && d({ position: 'absolute', right: 18, top: 26, opacity: 0.13 }, crown(150, '#FFD75A')),
    whale && d({ position: 'absolute', right: 14, top: 8, opacity: 0.16 }, img(emojiDataUri('🐋'), 150)),
    tagRow(tags, theme),
    t(pick, { fontStyle: 'italic', fontWeight: 800, fontSize: size, color: theme.title, lineHeight: 1.05 }),
    market && line(market, { fontSize: 20, color: theme.muted, marginTop: 6 }),
    matchup && line(matchup, { fontSize: 22, color: theme.frame ? '#FFFFFF' : readable(accent), marginTop: 8 }),
    bet.player_name && line(bet.player_name, { fontSize: 19, color: theme.odds }),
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
      const sub = [SPORT_NAMES[leg.sport] || leg.sport, ...tagsOf(leg), matchup, leg.player_name].filter(Boolean).join(' · ');

      return d({ padding: '9px 20px', borderBottom: `1px solid ${theme.line}` },
        d({ width: 6, borderRadius: 2, marginRight: 14, background: color }),
        col({ flex: 1 },
          d({ justifyContent: 'space-between', alignItems: 'flex-start' },
            col({ flex: 1 },
              t(up(spellOverUnder(leg.pick || '—')), { fontSize: 25, fontWeight: 800, color: '#FFFFFF', lineHeight: 1.1 }),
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

function statsRow(bet, status, theme, { king, whale, biggums, clown, fire }) {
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
  let payout = { fill: { background: status.bg }, color: status.fg };
  if (king || whale || biggums || clown || fire) {
    payout = clown ? { fill: { background: CLOWN_YELLOW }, color: '#1F103B' }
      : fire ? { fill: { background: '#FF7A00' }, color: '#1A0600' }
      : king ? { fill: { backgroundImage: GOLD }, color: '#1B1200' }
      : biggums ? { fill: { backgroundImage: ROCK }, color: '#15171C' }
        : { fill: { backgroundImage: OCEAN }, color: '#FFFFFF' };
    if (bet.status === 'loss') payout = { fill: { background: '#3A0D10' }, color: '#FF8A90' };
  }

  return d(theme.frame ? { borderTop: `2px solid ${fire ? FIRE_YELLOW : clown ? CLOWN_YELLOW : king ? '#D9A92E' : biggums ? '#CFCBBB' : '#35D0E8'}` } : {},
    stat('ODDS', odds, { background: theme.statA }, '#FFFFFF'),
    stat('WAGER', `${units}u`, { background: theme.statB }, '#FFFFFF'),
    stat(label, value, payout.fill, payout.color));
}

function footer(bet, name, theme, { king, biggums, clown, fire }) {
  const tagline = clown ? `CLOWNIN\u2019 SINCE ${bet.loss_streak} BETS AGO`
    : fire ? `${bet.win_streak} STRAIGHT. MAKING THE BANDS.`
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
        { fontSize: 19, fontWeight: 700, letterSpacing: king ? 2 : 1, color: king ? theme.title : (biggums || clown || fire) ? theme.odds : '#FFFFFF' }),
      placed && t(up(biggums || clown || fire ? `${name} · ${placed}` : placed), { fontSize: 13, fontWeight: 500, letterSpacing: 1, color: theme.slip })),
    king && d({ marginRight: 12 }, crown(22, '#D9A92E'), d({ margin: '0 5px' }, crown(22, '#D9A92E')), crown(22, '#D9A92E')),
    t(slip, { fontSize: 17, fontWeight: 600, color: theme.slip, flexShrink: 0 }));
}

// ── Card ──
function buildBetCard(bet, name, { single = {}, legs = [] } = {}) {
  const isParlay = bet.bet_type === 'parlay' && bet.parlay_legs?.length > 0;
  const clown = (bet.loss_streak || 0) >= CLOWN_STREAK && !NEVER_CLOWN.includes(bet.discord_id);
  const fire = (bet.win_streak || 0) >= FIRE_STREAK;
  const onStreak = clown || fire;
  const king = !onStreak && bet.discord_id === KING_DISCORD_ID;
  const whale = !!bet.is_whale;
  const biggums = !onStreak && bet.discord_id === BIGGUMS_DISCORD_ID;
  const flags = { king, whale, biggums, clown, fire };

  const betStatus = bet.status || 'open';
  const liveNow = betStatus === 'open' && (isParlay
    ? legs.some((live, i) => (bet.parlay_legs[i]?.status || 'open') === 'open' && isInProgress(live))
    : isInProgress(single));
  const state = liveNow ? 'live' : betStatus;
  const status = STATUS[state] || STATUS.open;

  const theme = fire ? FIRE_THEME : clown ? CLOWN_THEME : king ? KING_THEME : biggums ? ROCK_THEME : whale ? WHALE_THEME : BASE_THEME;
  const accent = fire ? FIRE_YELLOW : clown ? CLOWN_YELLOW : king ? '#E5B83B' : biggums ? '#E9E6DA' : whale ? '#35D0E8' : status.bg;

  const sport = up(SPORT_NAMES[bet.sport] || bet.sport);
  const kind = isParlay
    ? `${bet.parlay_legs.length} LEGS / PARLAY`
    : [sport, up(WAGER_TYPES[bet.wager_type] || { '2ball': '2-Ball', '3ball': '3-Ball' }[bet.wager_type])].filter(Boolean).join(' / ');

  const inner = col({ width: theme.frame ? CARD_WIDTH - 10 : CARD_WIDTH, flexShrink: 0, background: theme.bg, overflow: 'hidden', borderRadius: theme.frame ? 5 : 6 },
    header({ ...flags, status, state, kind }),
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
