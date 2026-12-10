// Shared building blocks for the "Broadcast" style cards.
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { renderPng } = require('./betCardRender');

const WIDTH = 500;
const GOLD = 'linear-gradient(135deg, #8A6514 0%, #D9A92E 22%, #FFF0B0 45%, #E5B83B 62%, #A87A18 100%)';
const FIRE = 'linear-gradient(135deg, #7A1500 0%, #E0440E 40%, #FFB020 75%, #C2410C 100%)';
const COLORS = {
  good: '#2BE07A', bad: '#FF5A64', lost: '#B3141F', live: '#FF3B47', push: '#8B93A1', open: '#3A3F4B',
  orange: '#FF8732', golf: '#34C77B', blue: '#3D9BFF', amber: '#FFB020', ink: '#00210E', goldInk: '#1B1200',
};
const DARK = { bg: '#08090C', a: '#12141B', b: '#181B24', line: '#1C1F27', muted: '#8089A0', soft: '#C9D0E0', accent: '#FFFFFF' };
const KING = { bg: '#0C0903', a: '#171207', b: '#1F1809', line: '#3A2E10', muted: '#B49B57', soft: '#E9DCB4', accent: '#F6D46B' };

const LOGO = `data:image/jpeg;base64,${fs.readFileSync(path.join(__dirname, '..', 'web', 'public', 'TheGamblingKing.jpg')).toString('base64')}`;

// ── Elements ──
const d = (style, ...kids) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: kids.flat(Infinity).filter(Boolean) } });
const col = (style, ...kids) => d({ flexDirection: 'column', ...style }, ...kids);
const t = (text, style) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: String(text) } });
const img = (src, width, height, style) => ({ type: 'img', props: { src, width, height, style } });
const svgEl = (type, props) => ({ type, props });

const crown = (width, fill) => svgEl('svg', {
  width, height: Math.round(width * 0.75), viewBox: '0 0 32 24', children: [
    svgEl('path', { d: 'M3 18 L2 6 L10 11 L16 2 L22 11 L30 6 L29 18 Z', fill }),
    svgEl('rect', { x: 3, y: 20, width: 26, height: 3.5, rx: 1, fill }),
    svgEl('circle', { cx: 2, cy: 5, r: 2, fill }),
    svgEl('circle', { cx: 16, cy: 2.2, r: 2.2, fill }),
    svgEl('circle', { cx: 30, cy: 5, r: 2, fill }),
  ],
});

const meter = (pct, fill, track, height = 8) => d({ width: '100%', height, borderRadius: height / 2, background: track },
  d({ width: `${Math.max(0, Math.min(100, pct))}%`, height, borderRadius: height / 2, background: fill }));

// ── Card sections ──

// `frame` draws a gradient border. The frame can't be the root element or Satori leaves corners square.
function card(theme, kids, frame) {
  const inner = col({ width: frame ? WIDTH - 10 : WIDTH, flexShrink: 0, background: theme.bg, borderRadius: frame ? 5 : 6, overflow: 'hidden' }, kids);
  return d({ width: WIDTH, fontFamily: 'Barlow' }, d({ width: WIDTH, ...(frame ? { padding: 5, borderRadius: 10, backgroundImage: frame } : {}) }, inner));
}

const header = ({ title, sub, right, bg, fill, fg = '#fff', icon }) => d(
  { ...(fill ? { backgroundImage: fill } : { background: bg }), color: fg, alignItems: 'center', padding: '10px 20px' },
  icon && d({ marginRight: 12 }, icon),
  col({ flex: 1 },
    t(title, { fontStyle: 'italic', fontWeight: 800, fontSize: title.length > 22 ? 26 : 32, letterSpacing: 1, lineHeight: 1.05 }),
    sub && t(sub, { fontWeight: 700, fontSize: 15, letterSpacing: 1.5, opacity: 0.85, lineHeight: 1.2 })),
  right && t(right, { fontWeight: 700, fontSize: 17, letterSpacing: 2, marginLeft: 10, flexShrink: 0 }));

// items: [label, value, { color, fill }]
const stats = (theme, items) => d({}, items.map(([label, value, opts = {}], i) => col(
  { flex: 1, alignItems: 'center', padding: '9px 0', color: opts.color || '#fff', ...(opts.fill ? { backgroundImage: opts.fill } : { background: i % 2 ? theme.b : theme.a }) },
  t(label, { fontSize: 13, fontWeight: 600, letterSpacing: 2, opacity: 0.75 }),
  t(value, { fontSize: String(value).length > 7 ? 28 : 34, fontWeight: 800 }))));

const crowns = () => d({ marginRight: 10 }, crown(20, '#D9A92E'), d({ margin: '0 4px' }, crown(20, '#D9A92E')), crown(20, '#D9A92E'));

const footer = (theme, left, right, isKing) => d({ alignItems: 'center', padding: '9px 20px' },
  img(LOGO, 28, 28, { borderRadius: 14 }),
  t(left, { flex: 1, marginLeft: 10, fontSize: 17, fontWeight: 700, letterSpacing: 2, color: isKing ? theme.accent : '#fff' }),
  isKing && crowns(),
  right && t(right, { fontSize: 15, fontWeight: 600, color: theme.muted, letterSpacing: 1 }));

// ── Helpers ──

const dateLabel = (date = new Date()) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }).toUpperCase();

function timeET(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  return `${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET`;
}

const clip = (text, max) => {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

const signed = (n, digits = 2) => `${n >= 0 ? '+' : ''}${parseFloat(Number(n).toFixed(digits))}`;

// Remote avatars and logos, re-encoded as PNG so every source format works.
const imageCache = new Map();
async function remoteImage(url, size = 128) {
  if (!url) return null;
  const key = `${url}:${size}`;
  if (imageCache.has(key)) return imageCache.get(key);
  let uri = null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const image = await loadImage(Buffer.from(await response.arrayBuffer()));
      const canvas = createCanvas(size, size);
      canvas.getContext('2d').drawImage(image, 0, 0, size, size);
      uri = `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`;
    }
  } catch { /* the card falls back to text */ }
  if (imageCache.size > 200) imageCache.clear();
  if (uri) imageCache.set(key, uri);
  return uri;
}

const render = (tree) => renderPng(tree, WIDTH);

module.exports = {
  WIDTH, GOLD, FIRE, COLORS, DARK, KING, LOGO,
  d, col, t, img, svgEl, crown, meter,
  card, header, stats, footer,
  dateLabel, timeET, clip, signed, remoteImage, render,
};
