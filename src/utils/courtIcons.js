// Rank emblems: shield crests for cards, minted coins for Discord role icons.
const { RANKS } = require('./courtRanks');

// Drawn on a 64x64 grid. f = main fill, s = shade/outline
const GLYPH = {
  king: (f, s) => `<path d="M12 44 L9 18 L22 29 L32 11 L42 29 L55 18 L52 44 Z" fill="${f}" stroke="${s}" stroke-width="2.5" stroke-linejoin="round"/><rect x="12" y="47" width="40" height="8" rx="2" fill="${f}" stroke="${s}" stroke-width="2.5"/><circle cx="9" cy="17" r="4" fill="${f}" stroke="${s}" stroke-width="2"/><circle cx="32" cy="10" r="4.5" fill="${f}" stroke="${s}" stroke-width="2"/><circle cx="55" cy="17" r="4" fill="${f}" stroke="${s}" stroke-width="2"/><circle cx="32" cy="36" r="4" fill="${s}"/>`,
  rock: (f, s) => `<path d="M14 34 L24 24 L40 22 L52 33 L48 52 L30 57 L15 49 Z" fill="${f}" stroke="${s}" stroke-width="2.5" stroke-linejoin="round"/><path d="M24 24 L30 37 L15 49 M30 37 L52 33 M30 37 L30 57" fill="none" stroke="${s}" stroke-width="2"/><path d="M21 19 L19 6 L26 12 L32 3 L38 12 L45 6 L43 19 Z" fill="${f}" stroke="${s}" stroke-width="2.2" stroke-linejoin="round"/>`,
  hand: (f, s) => `<path d="M32 5 C38 14 41 20 37 28 C46 17 58 21 56 32 C54 40 45 38 44 33 C43 38 38 40 36 40 L28 40 C26 40 21 38 20 33 C19 38 10 40 8 32 C6 21 18 17 27 28 C23 20 26 14 32 5 Z" fill="${f}" stroke="${s}" stroke-width="2.4" stroke-linejoin="round"/><rect x="19" y="39" width="26" height="7" rx="2" fill="${f}" stroke="${s}" stroke-width="2.4"/><path d="M27 46 L24 58 L32 52 L40 58 L37 46 Z" fill="${f}" stroke="${s}" stroke-width="2.4" stroke-linejoin="round"/>`,
  duke: (f, s) => `<path d="M17 11 H47 L58 26 L32 57 L6 26 Z" fill="${f}" stroke="${s}" stroke-width="2.5" stroke-linejoin="round"/><path d="M6 26 H58 M17 11 L23 26 L32 57 L41 26 L47 11 M23 26 L32 11 L41 26" fill="none" stroke="${s}" stroke-width="2" stroke-linejoin="round"/>`,
  lord: (f, s) => `<path d="M9 56 V14 H16 V20 H21 V14 H27 V26 H37 V14 H43 V20 H48 V14 H55 V56 Z" fill="${f}" stroke="${s}" stroke-width="2.5" stroke-linejoin="round"/><path d="M26 56 V44 C26 36 38 36 38 44 V56 Z" fill="${s}"/><rect x="15" y="30" width="6" height="8" fill="${s}"/><rect x="43" y="30" width="6" height="8" fill="${s}"/>`,
  knight: (f, s) => `<path d="M14 54 V30 C14 15 22 8 32 8 C42 8 50 15 50 30 V54 L32 59 Z" fill="${f}" stroke="${s}" stroke-width="2.5" stroke-linejoin="round"/><path d="M18 29 H46 M32 29 V50" stroke="${s}" stroke-width="5" stroke-linecap="round"/><path d="M32 8 C34 2 44 2 50 8 C44 7 39 9 36 12" fill="${f}" stroke="${s}" stroke-width="2"/>`,
  squire: (f, s) => `<path d="M32 6 L54 13 V31 C54 45 44 54 32 59 C20 54 10 45 10 31 V13 Z" fill="${f}" stroke="${s}" stroke-width="2.5" stroke-linejoin="round"/><path d="M32 13 V51 M16 27 H48" stroke="${s}" stroke-width="5"/>`,
  peasant: (f, s) => `<path d="M32 60 V28" stroke="${s}" stroke-width="9" stroke-linecap="round"/><path d="M32 58 V28" stroke="${f}" stroke-width="4.5" stroke-linecap="round"/><path d="M15 8 V23 C15 34 49 34 49 23 V8 M32 6 V30" fill="none" stroke="${s}" stroke-width="9" stroke-linecap="round"/><path d="M15 8 V23 C15 34 49 34 49 23 V8 M32 6 V30" fill="none" stroke="${f}" stroke-width="4.5" stroke-linecap="round"/>`,
};

const STYLES = {
  crest: (r, key) => `<path d="M32 1 L61 8 V33 C61 49 47 59 32 63 C17 59 3 49 3 33 V8 Z" fill="${r.dark}" stroke="#F2BE2E" stroke-width="3" stroke-linejoin="round"/><g transform="translate(9.6 9.5) scale(0.7)">${GLYPH[key](r.color, '#120A00')}</g>`,
  coin: (r, key) => `<circle cx="32" cy="32" r="31" fill="${r.dark}"/><circle cx="32" cy="32" r="28.5" fill="${r.color}"/><circle cx="32" cy="32" r="23.5" fill="none" stroke="${r.dark}" stroke-width="1.5" stroke-dasharray="2 3"/><g transform="translate(13 13) scale(0.59)">${GLYPH[key]('#FFFFFF', r.dark)}</g>`,
};

const iconSvg = (key, style = 'crest', size = 64) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">${STYLES[style](RANKS[key], key)}</svg>`;
const iconUri = (key, size) => `data:image/svg+xml;base64,${Buffer.from(iconSvg(key, 'crest', size)).toString('base64')}`;

module.exports = { iconSvg, iconUri };
