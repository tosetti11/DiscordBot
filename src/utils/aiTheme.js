// Robot / circuit-board building blocks for the AI cards.
const { WIDTH, LOGO, d, col, t, img } = require('./cardKit');

const AI = {
  cyan: '#22E4FF', violet: '#8A5CFF', gold: '#FFC83D', win: '#2BFFB0', loss: '#FF3D81', push: '#9AA8C7',
  bg: '#04060F', panel: '#0A1022', edge: '#17294A', dim: '#6F86B5', text: '#D7E6FF',
};

const svgUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

function robot(eye, crowned) {
  const top = crowned
    ? `<path d="M30 18 L27 3 L39 10 L48 1 L57 10 L69 3 L66 18 Z" fill="${eye}"/>
       <circle cx="27" cy="3" r="2.5" fill="${eye}"/><circle cx="48" cy="2" r="2.5" fill="${eye}"/><circle cx="69" cy="3" r="2.5" fill="${eye}"/>`
    : `<path d="M48 6 V18" stroke="${eye}" stroke-width="2"/><circle cx="48" cy="6" r="3.5" fill="${eye}"/>`;
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
  <defs>
    <linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A4A72"/><stop offset="0.5" stop-color="#141D38"/><stop offset="1" stop-color="#2A3457"/></linearGradient>
    <radialGradient id="g"><stop offset="0" stop-color="${eye}" stop-opacity="0.55"/><stop offset="1" stop-color="${eye}" stop-opacity="0"/></radialGradient>
  </defs>
  <circle cx="48" cy="50" r="46" fill="url(#g)" opacity="0.5"/>
  <path d="M26 18 H70 L82 32 V60 L66 82 H30 L14 60 V32 Z" fill="url(#m)" stroke="${eye}" stroke-width="1.6"/>
  <path d="M8 38 H14 V58 H8 Z M82 38 H88 V58 H82 Z" fill="#141D38" stroke="${eye}" stroke-width="1.2"/>
  <path d="M22 36 H74 L70 52 H56 L52 47 H44 L40 52 H26 Z" fill="#02040A" stroke="${eye}" stroke-width="1"/>
  <path d="M28 41 H42 L39 47 H30 Z" fill="${eye}"/><path d="M68 41 H54 L57 47 H66 Z" fill="${eye}"/>
  <path d="M34 66 H62 M38 71 H58 M42 76 H54" stroke="${eye}" stroke-width="1.8" opacity="0.8"/>
  <path d="M38 18 L42 28 H54 L58 18" fill="none" stroke="${eye}" stroke-width="1" opacity="0.6"/>
  ${top}
</svg>`);
}

function backdrop(accent, height) {
  let grid = '';
  for (let x = 0; x <= WIDTH; x += 25) grid += `M${x} 0V${height}`;
  for (let y = 0; y <= height; y += 25) grid += `M0 ${y}H${WIDTH}`;
  const traces = [['M500 22H430L410 42H352', 352, 42], ['M500 88H462L446 104H392', 392, 104], ['M500 56H478L470 64H430', 430, 64]]
    .map(([p, x, y]) => `<path d="${p}" fill="none" stroke="${accent}" stroke-width="1.2" opacity="0.55"/><circle cx="${x}" cy="${y}" r="3" fill="${accent}"/>`).join('');
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}">
  <defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${accent}" stop-opacity="0.28"/><stop offset="0.6" stop-color="${AI.violet}" stop-opacity="0.14"/><stop offset="1" stop-color="${AI.bg}" stop-opacity="0"/></linearGradient></defs>
  <rect width="${WIDTH}" height="${height}" fill="${AI.bg}"/><rect width="${WIDTH}" height="${height}" fill="url(#f)"/>
  <path d="${grid}" stroke="${accent}" stroke-width="0.5" opacity="0.14"/>${traces}</svg>`);
}

const mono = (text, size = 12, color = AI.dim, extra = {}) => t(text, { fontFamily: 'Mono', fontSize: size, letterSpacing: 1.5, color, ...extra });
const orb = (text, size, color = '#fff', weight = 800, extra = {}) => t(text, { fontFamily: 'Orbitron', fontSize: size, fontWeight: weight, color, ...extra });
const gap = (height = 12) => d({ height });

const aiHeader = ({ accent = AI.cyan, title, sub, tag, crowned }) => col({},
  d({ height: 120, width: WIDTH, alignItems: 'center', padding: '0 16px', backgroundImage: `url(${backdrop(accent, 120)})`, backgroundSize: `${WIDTH}px 120px` },
    img(robot(accent, crowned), 90, 90),
    col({ marginLeft: 12, flex: 1 },
      mono(sub, 13, accent),
      orb(title, title.length > 11 ? 24 : 32, '#fff', 900, { letterSpacing: 1, marginTop: 3, lineHeight: 1.15 }),
      tag && mono(tag, 12, AI.dim, { marginTop: 4 }))),
  d({ height: 2, width: '100%', backgroundImage: `linear-gradient(90deg, ${accent}, ${AI.violet} 55%, ${AI.bg})` }));

// Boxed section with HUD corner brackets
const panel = (accent, style, ...kids) => d({ position: 'relative', margin: '0 16px', background: AI.panel, border: `1px solid ${AI.edge}`, ...style },
  kids,
  [['top', 'left'], ['top', 'right'], ['bottom', 'left'], ['bottom', 'right']].map(([v, h]) => d({
    position: 'absolute', [v]: -1, [h]: -1, width: 12, height: 12,
    [v === 'top' ? 'borderTop' : 'borderBottom']: `2px solid ${accent}`,
    [h === 'left' ? 'borderLeft' : 'borderRight']: `2px solid ${accent}`,
  })));

// items: [label, value, color]
const cells = (items) => d({ margin: '0 16px', border: `1px solid ${AI.edge}` }, items.map(([label, value, color], i) =>
  col({ flex: 1, alignItems: 'center', padding: '8px 0', background: AI.panel, ...(i ? { borderLeft: `1px solid ${AI.edge}` } : {}) },
    mono(label, 11),
    orb(value, String(value).length > 7 ? 15 : 19, color || '#fff', 700, { marginTop: 4 }))));

const note = (text) => d({ margin: '10px 16px 0', padding: '8px 12px', borderLeft: `3px solid ${AI.violet}`, background: AI.panel },
  t(text, { fontSize: 17, fontWeight: 500, color: AI.text, lineHeight: 1.3 }));

const aiFooter = (right) => d({ alignItems: 'center', padding: '12px 16px' },
  img(LOGO, 24, 24, { borderRadius: 12 }),
  mono('THE GAMBLING KING', 12, AI.text, { marginLeft: 8, flex: 1 }),
  mono(right, 11));

const aiCard = (kids) => d({ width: WIDTH, fontFamily: 'Barlow' },
  col({ width: WIDTH, flexShrink: 0, background: AI.bg, border: `1px solid ${AI.edge}` }, kids));

module.exports = { AI, mono, orb, gap, aiHeader, panel, cells, note, aiFooter, aiCard };
