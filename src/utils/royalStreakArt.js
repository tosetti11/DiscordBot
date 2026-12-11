// Themed headers for Royal Robot streak cards.
const { WIDTH, d, col, t } = require('./cardKit');
const { AI, mono, orb } = require('./aiTheme');
const { MILESTONES, COLD_AT } = require('./royalStreak');

const HEIGHT = 196;
const HERO = 300;
const INNER = WIDTH - 12; // inside the 6px frame
const uri = (body) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${INNER}" height="${HEIGHT}">${body}</svg>`).toString('base64')}`;
const grad = (id, stops, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
const glow = (id, color, alpha = 0.9) => `<radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="${alpha}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
// Scattered dots from a fixed sequence, so every render matches
const dots = (n, color, rMax = 1.8) => Array.from({ length: n }, (_, i) =>
  `<circle cx="${(i * 137.5) % WIDTH}" cy="${(i * 61.3) % HEIGHT}" r="${0.5 + ((i * 7) % 10) / 10 * rMax}" fill="${color}" opacity="${0.25 + ((i * 3) % 7) / 10}"/>`).join('');

// Robot head on a 96x96 grid
function head({ x, y, scale, metal, line, eye, eyes = 'visor', crown }) {
  const face = eyes === 'dead'
    ? `<path d="M29 39 L41 49 M41 39 L29 49 M55 39 L67 49 M67 39 L55 49" stroke="${eye}" stroke-width="3.5" stroke-linecap="round"/>
       <path d="M32 70 L38 66 L44 73 L50 65 L56 73 L64 68" fill="none" stroke="${eye}" stroke-width="2"/>`
    : `<path d="M22 36 H74 L70 52 H56 L52 47 H44 L40 52 H26 Z" fill="#02040A" stroke="${line}" stroke-width="1"/>
       <ellipse cx="35" cy="44" rx="14" ry="9" fill="url(#eyeglow)"/><ellipse cx="61" cy="44" rx="14" ry="9" fill="url(#eyeglow)"/>
       <path d="M28 41 H42 L39 47 H30 Z" fill="${eye}"/><path d="M68 41 H54 L57 47 H66 Z" fill="${eye}"/>
       <path d="M34 66 H62 M38 71 H58 M42 76 H54" stroke="${line}" stroke-width="2.2"/>`;
  const top = crown
    ? `<path d="M26 19 L21 -4 L36 7 L48 -9 L60 7 L75 -4 L70 19 Z" fill="${crown}" stroke="#3A2600" stroke-width="1"/>
       <circle cx="21" cy="-4" r="3.5" fill="${crown}"/><circle cx="48" cy="-9" r="4" fill="${crown}"/><circle cx="75" cy="-4" r="3.5" fill="${crown}"/>`
    : `<path d="M48 4 V18" stroke="${line}" stroke-width="2.5"/><circle cx="48" cy="4" r="4.5" fill="${eye}"/>`;
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <path d="M26 18 H70 L82 32 V60 L66 82 H30 L14 60 V32 Z" fill="${metal}" stroke="${line}" stroke-width="2"/>
    <path d="M7 38 H14 V58 H7 Z M82 38 H89 V58 H82 Z" fill="${metal}" stroke="${line}" stroke-width="1.4"/>
    ${face}${top}</g>`;
}

const flame = (x, w, h, fill, lean = 0) =>
  `<path d="M${x - w} ${HEIGHT} C${x - w} ${HEIGHT - h * 0.45} ${x + lean - w * 0.2} ${HEIGHT - h * 0.6} ${x + lean} ${HEIGHT - h} C${x + lean + w * 0.1} ${HEIGHT - h * 0.65} ${x + w} ${HEIGHT - h * 0.4} ${x + w} ${HEIGHT} Z" fill="${fill}"/>`;
const bolt = (x, y, s, fill) => `<path transform="translate(${x} ${y}) scale(${s})" d="M10 0 L0 18 H8 L4 34 L18 12 H10 L16 0 Z" fill="${fill}"/>`;

function overclocked() {
  const flames = Array.from({ length: 14 }, (_, i) => flame(i * 39, 30, 52 + (i * 29) % 58, 'url(#fire)', (i % 2 ? 12 : -10))).join('')
    + Array.from({ length: 12 }, (_, i) => flame(18 + i * 44, 17, 28 + (i * 17) % 34, '#FFD84A', (i % 2 ? -7 : 9))).join('');
  return uri(`<defs>${grad('bg', [[0, '#1B0300'], [1, '#6B1200']])}${grad('fire', [[0, '#FF3B00', 0.1], [0.5, '#FF5A00', 0.9], [1, '#FFB020']])}
    ${grad('m', [[0, '#8A2B14'], [0.5, '#2B0A06'], [1, '#B8461C']], 1, 1)}${glow('eyeglow', '#FF2A00')}${glow('heat', '#FF8A00', 0.75)}</defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/><circle cx="82" cy="98" r="112" fill="url(#heat)"/>
    ${flames}${dots(46, '#FFD27A')}
    ${bolt(6, 24, 1.5, '#FFE45C')}${bolt(146, 40, 1.2, '#FFE45C')}${bolt(452, 18, 1.4, '#FFE45C')}
    ${head({ x: 22, y: 38, scale: 1.32, metal: 'url(#m)', line: '#FFB020', eye: '#FFF1A8' })}`);
}

function uprising() {
  const army = Array.from({ length: 13 }, (_, i) => {
    const x = i * 40 - 6 + (i % 2) * 5;
    const y = 160 + (i % 3) * 7;
    return `<g transform="translate(${x} ${y})"><path d="M8 0 H30 L38 10 V40 H0 V10 Z" fill="#0B0306" stroke="#7A1420" stroke-width="1"/>
      <rect x="9" y="11" width="7" height="3.5" fill="#FF2B3D"/><rect x="22" y="11" width="7" height="3.5" fill="#FF2B3D"/></g>`;
  }).join('');
  const rays = Array.from({ length: 15 }, (_, i) => `<path d="M82 96 L${82 + Math.cos(i * 0.419) * 600} ${96 + Math.sin(i * 0.419) * 600} L${82 + Math.cos(i * 0.419 + 0.13) * 600} ${96 + Math.sin(i * 0.419 + 0.13) * 600} Z" fill="#FFC83D" opacity="0.09"/>`).join('');
  return uri(`<defs>${grad('bg', [[0, '#2A0208'], [1, '#5C0714']], 1, 1)}${grad('m', [[0, '#8A6514'], [0.3, '#FFF0B0'], [0.55, '#D9A92E'], [1, '#6E4E0C']], 1, 1)}
    ${glow('eyeglow', '#FF1E30')}${glow('halo', '#FFD24A', 0.6)}</defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>${rays}<circle cx="82" cy="90" r="100" fill="url(#halo)"/>
    <path d="M30 188 V44 L42 56 L52 26 L66 46 L82 8 L98 46 L112 26 L122 56 L134 44 V188 Z" fill="#3A0A12" stroke="url(#m)" stroke-width="4"/>
    <path d="M18 120 H40 V188 H18 Z M124 120 H146 V188 H124 Z" fill="url(#m)"/>
    ${head({ x: 25, y: 50, scale: 1.2, metal: 'url(#m)', line: '#FFF0B0', eye: '#FF2B3D', crown: 'url(#m)' })}${army}`);
}

// A burst of white light with the crowned robot centred above the title
function whiteHole() {
  const cx = INNER / 2;
  const rays = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    const point = (angle) => `${cx + Math.cos(angle) * 700} ${108 + Math.sin(angle) * 700}`;
    return `<path d="M${cx} 108 L${point(a)} L${point(a + 0.09)} Z" fill="${['#FF8AD8', '#8A5CFF', '#35CFFF', '#FFC83D'][i % 4]}" opacity="0.34"/>`;
  }).join('');
  return `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${INNER}" height="${HERO}">
    <defs>${glow('burst', '#FFFFFF', 1)}${glow('eyeglow', '#35E4FF', 0.7)}${grad('bg', [[0, '#D9C8FF'], [0.5, '#FFE3F4'], [1, '#FBF9FF']])}
    ${grad('m', [[0, '#FFFFFF'], [0.4, '#C9C2E8'], [0.6, '#8F86B8'], [1, '#E9E4FF']], 1, 1)}${grad('gold', [[0, '#FFE58A'], [1, '#D99A12']])}</defs>
    <rect width="${INNER}" height="${HERO}" fill="url(#bg)"/>${rays}
    <circle cx="${cx}" cy="108" r="190" fill="url(#burst)"/><circle cx="${cx}" cy="108" r="100" fill="url(#burst)"/>
    <circle cx="${cx}" cy="108" r="92" fill="none" stroke="#8A5CFF" stroke-width="2" opacity="0.5"/><circle cx="${cx}" cy="108" r="116" fill="none" stroke="#FF5CC8" opacity="0.4"/>
    ${head({ x: cx - 72, y: 44, scale: 1.5, metal: 'url(#m)', line: '#3B2A78', eye: '#35E4FF', crown: 'url(#gold)' })}</svg>`).toString('base64')}`;
}

function malfunction() {
  const bars = Array.from({ length: 24 }, (_, i) =>
    `<rect x="${(i * 173) % WIDTH}" y="${(i * 47) % HEIGHT}" width="${20 + (i * 31) % 90}" height="${2 + (i % 4) * 2}" fill="${['#FF3D81', '#22E4FF', '#9AA8C7'][i % 3]}" opacity="0.35"/>`).join('');
  const lines = Array.from({ length: 33 }, (_, i) => `<rect y="${i * 6}" width="${WIDTH}" height="2" fill="#000" opacity="0.35"/>`).join('');
  const smoke = [[56, 40, 17], [42, 22, 13], [58, 6, 10], [118, 44, 14], [136, 24, 11]]
    .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#8B93A1" opacity="0.4"/>`).join('');
  const ghost = (dx, c) => head({ x: 22 + dx, y: 52, scale: 1.3, metal: 'none', line: c, eye: c, eyes: 'dead' });
  return uri(`<defs>${grad('bg', [[0, '#0B0F16'], [1, '#1B2230']])}${grad('m', [[0, '#5A6272'], [0.5, '#232936'], [1, '#434B5C']], 1, 1)}</defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>${bars}${ghost(-7, '#FF3D81')}${ghost(7, '#22E4FF')}
    ${head({ x: 22, y: 52, scale: 1.3, metal: 'url(#m)', line: '#C9D0E0', eye: '#FF3D81', eyes: 'dead' })}
    ${smoke}${bolt(134, 96, 1.1, '#FFE45C')}${bolt(10, 118, 0.9, '#FFE45C')}${lines}
    <rect y="132" width="${WIDTH}" height="7" fill="#22E4FF" opacity="0.28"/><rect x="40" y="82" width="${WIDTH}" height="4" fill="#FF3D81" opacity="0.4"/>`);
}

const THEMES = {
  overclocked: { art: overclocked, lines: ['OVER', 'CLOCKED'], accent: '#FF8A1E', ink: '#FFF1A8', frame: 'linear-gradient(180deg, #FFD84A, #FF5A00 40%, #7A1500)' },
  uprising: { art: uprising, lines: ['MACHINE', 'UPRISING'], accent: '#FFC83D', ink: '#FFF0B0', frame: 'linear-gradient(135deg, #8A6514, #FFF0B0 30%, #D9A92E 55%, #7A1420)' },
  // The only light card: every everyday colour is swapped for one that reads on white
  singularity: {
    hero: whiteHole, ink: '#1E0B52', kicker: '#6A2BE0', accent: '#8A5CFF',
    frame: 'linear-gradient(135deg, #FFFFFF, #C9B6FF 30%, #FFFFFF 50%, #FFB8E4 70%, #FFFFFF)',
    body: { backgroundImage: 'linear-gradient(180deg, #FBF9FF, #EFE8FF)' },
    map: {
      '#04060F': '#FFFFFF', // text on WIN/LOSS stamps
      '#0A1022': '#FFFFFF', '#17294A': '#D5C8F5', '#6F86B5': '#7466A6', '#D7E6FF': '#2C1D63', '#fff': '#1E0B52',
      '#22E4FF': '#6A2BE0', '#8A5CFF': '#C4379B', '#FFC83D': '#B07800', '#2BFFB0': '#00875A', '#FF3D81': '#D4145A',
      '#9AA8C7': '#6B6490', '#0F1A36': '#E9E2FA', '#111C3A': '#EFE8FF',
    },
  },
  malfunction: { art: malfunction, lines: ['SYSTEM', 'MALFUNCTION'], accent: '#FF3D81', ink: '#E9EEF8', frame: 'linear-gradient(135deg, #FF3D81, #3A4152 40%, #3A4152 60%, #22E4FF)' },
};

// streak: the run going into this pick, so a card keeps its look for its whole life
function themeFor(streak) {
  const hot = Object.keys(MILESTONES).map(Number).filter(n => streak >= n).pop();
  if (hot) return THEMES[{ 3: 'overclocked', 5: 'uprising', 7: 'singularity' }[hot]];
  return streak <= -COLD_AT ? THEMES.malfunction : null;
}

// Centred layout with the robot on top, used by themes that restyle the whole card
function heroHeader(theme, streak, tag) {
  return d({ height: HERO, width: INNER, backgroundImage: `url(${theme.hero()})`, backgroundSize: `${INNER}px ${HERO}px`, flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' },
    mono('ROYAL ROBOT', 14, theme.kicker, { letterSpacing: 5 }),
    orb('THE SINGULARITY', 34, theme.ink, 900, { lineHeight: 1.2 }),
    mono(`${streak} STRAIGHT WINS  //  ${tag}`, 12, theme.ink, { marginBottom: 14 }));
}

// Swap the everyday colours for a theme's own throughout a card section
function recolor(node, map) {
  if (Array.isArray(node)) return node.map(n => recolor(n, map));
  if (typeof node === 'string') return node.replace(/#[0-9A-Fa-f]{3,8}/g, c => map[c] ?? c);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === 'src' || (k === 'children' && typeof v === 'string') ? v : recolor(v, map)]));
}

function streakHeader(theme, streak, tag) {
  if (theme.hero) return heroHeader(theme, streak, tag);
  const run = streak > 0 ? `${streak} STRAIGHT WINS` : `${-streak} STRAIGHT LOSSES // REBOOTING`;
  const size = Math.max(...theme.lines.map(l => l.length)) > 9 ? 27 : 34;
  return col({},
    d({ height: HEIGHT, width: INNER, backgroundImage: `url(${theme.art()})`, backgroundSize: `${INNER}px ${HEIGHT}px`, alignItems: 'center', overflow: 'hidden' },
      col({ marginLeft: 178 },
        mono('ROYAL ROBOT', 14, theme.accent),
        theme.lines.map(line => orb(line, size, theme.ink, 900, { lineHeight: 1.12, textShadow: '0 2px 8px #000' })),
        d({ marginTop: 7, padding: '3px 8px', background: '#000000B0', border: `1px solid ${theme.accent}` }, mono(run, 11, '#fff')),
        d({ marginTop: 6, padding: '2px 8px', background: '#000000A0' }, mono(tag, 11, AI.text)))),
    d({ height: 3, width: '100%', background: theme.accent }));
}

const framed = (theme, kids) => d({ width: WIDTH, fontFamily: 'Barlow' },
  d({ width: WIDTH, flexShrink: 0, padding: 6, backgroundImage: theme.frame },
    col({ width: INNER, flexShrink: 0, ...(theme.body || { background: AI.bg }) },
      theme.map ? [kids[0], recolor(kids.slice(1), theme.map)] : kids)));

module.exports = { themeFor, streakHeader, framed };
