// Artwork for the win-streak "Hot Fire" bet slips, as SVG data URIs.
const svg = (w, h, body) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString('base64')}`;

// Flame tongues rising from the bottom edge
const flames = (w, h, base) => {
  let body = base;
  [['#B3140A', 1, 0], ['#FF5A00', 0.72, 17], ['#FFC400', 0.42, 6]].forEach(([color, scale, shift]) => {
    for (let i = -1, x = shift - 34; x < w + 34; x += 34, i++) {
      const tall = h * scale * [0.95, 0.6, 0.8, 0.5, 0.7][(i + 5) % 5];
      body += `<path d="M${x - 8} ${h} C ${x - 4} ${h - tall * 0.5} ${x + 26} ${h - tall * 0.55} ${x + 18} ${h - tall} C ${x + 44} ${h - tall * 0.6} ${x + 46} ${h - tall * 0.3} ${x + 42} ${h} Z" fill="${color}"/>`;
    }
  });
  return svg(w, h, body);
};
const FIRE_BACKDROP = flames(500, 150, '<rect width="500" height="150" fill="#140503"/>');

const FLAMING_MIC = svg(100, 140, `
<path d="M50 4 C 70 24 88 34 80 60 C 94 54 92 40 92 40 C 106 72 82 96 50 96 C 18 96 -4 72 10 42 C 12 54 22 58 22 58 C 14 30 40 30 50 4 Z" fill="#FF7A00"/>
<path d="M52 30 C 62 46 76 52 68 74 L 32 74 C 26 56 44 52 52 30 Z" fill="#FFD400"/>
<rect x="30" y="44" width="40" height="48" rx="20" fill="#D9DEE6"/>
<path d="M34 56 H66 M32 66 H68 M34 76 H66 M44 47 V89 M56 47 V89" stroke="#7C8594" stroke-width="2"/>
<rect x="34" y="88" width="32" height="9" rx="3" fill="#FFC400"/>
<path d="M40 97 L60 97 L55 138 L45 138 Z" fill="#2B2F38"/>`);

module.exports = { FIRE_BACKDROP, FLAMING_MIC };
