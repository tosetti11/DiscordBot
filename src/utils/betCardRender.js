// Turns a Satori element tree into a PNG buffer.
const fs = require('fs');
const path = require('path');
const satoriModule = require('satori');
const { renderAsync } = require('@resvg/resvg-js');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const satori = satoriModule.default || satoriModule;

// Satori can't use variable fonts, so these are static weights
const FONT_DIR = path.join(__dirname, '..', 'fonts', 'cards');
const load = (name, file, weight, style = 'normal') => ({
  name, weight, style, data: fs.readFileSync(path.join(FONT_DIR, `${file}-${weight}-${style}.woff`)),
});

const FONTS = [
  ...[500, 600, 700, 800].map(w => load('Barlow', 'barlow-condensed-latin', w)),
  load('Barlow', 'barlow-condensed-latin', 800, 'italic'),
  ...[500, 600, 700, 800].map(w => load('BarlowExt', 'barlow-condensed-latin-ext', w)),
  load('BarlowExt', 'barlow-condensed-latin-ext', 800, 'italic'),
  // AI cards
  ...[600, 700, 800, 900].map(w => load('Orbitron', 'orbitron-latin', w)),
  load('Mono', 'share-tech-mono-latin', 400),
  // Fallbacks for names and notes using other alphabets
  load('Inter', 'inter-latin', 600),
  load('InterExt', 'inter-latin-ext', 600),
  load('InterCyrillic', 'inter-cyrillic', 600),
  load('InterGreek', 'inter-greek', 600),
];

// Emoji are drawn locally with the bundled color font (no network calls)
GlobalFonts.registerFromPath(path.join(__dirname, '..', 'fonts', 'NotoColorEmoji.ttf'), 'NotoColorEmoji');
const emojiCache = new Map();

function emojiDataUri(emoji) {
  if (!emojiCache.has(emoji)) {
    const size = 128;
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.font = '104px NotoColorEmoji';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, size / 2, size / 2);
    emojiCache.set(emoji, `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`);
  }
  return emojiCache.get(emoji);
}

async function renderPng(tree, width) {
  const svg = await satori(tree, {
    width,
    fonts: FONTS,
    loadAdditionalAsset: async (code, segment) => (code === 'emoji' ? emojiDataUri(segment) : []),
  });
  // 2x so cards stay sharp on phones and high-DPI screens
  const image = await renderAsync(svg, { fitTo: { mode: 'zoom', value: 2 } });
  return image.asPng();
}

module.exports = { renderPng, emojiDataUri };
