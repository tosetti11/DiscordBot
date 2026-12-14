// Artwork for the streak bet slips, as SVG data URIs. Backdrops are 500 x HEAD_HEIGHT.
const { ROCK_PILE } = require('./rockArt');

const HEAD_HEIGHT = 174;

const svg = (w, h, body) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString('base64')}`;
const art = (w, h, body) => ({ src: svg(w, h, body), w, h });
const backdrop = (body) => `url(${svg(500, HEAD_HEIGHT, body)})`;
const fill = (color) => `<rect width="500" height="${HEAD_HEIGHT}" fill="${color}"/>`;

// Seeded so the artwork is identical on every restart
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const specks = (n, color, max) => Array.from({ length: n }, () =>
  `<circle cx="${(rnd() * 500).toFixed(1)}" cy="${(rnd() * HEAD_HEIGHT).toFixed(1)}" r="${(rnd() * max + 0.4).toFixed(1)}" fill="${color}" opacity="${(rnd() * 0.7 + 0.2).toFixed(2)}"/>`).join('');

const rays = (bg, ray, cx, cy, count = 28) => {
  let body = fill(bg);
  for (let i = 0; i < count; i += 2) {
    const a = (i / count) * Math.PI * 2;
    const b = ((i + 1) / count) * Math.PI * 2;
    body += `<polygon points="${cx},${cy} ${cx + Math.cos(a) * 600},${cy + Math.sin(a) * 600} ${cx + Math.cos(b) * 600},${cy + Math.sin(b) * 600}" fill="${ray}"/>`;
  }
  return body;
};

// Three layers of flame tongues rising from the bottom edge
const flames = (bg, colors) => {
  let body = fill(bg);
  colors.forEach((color, layer) => {
    const scale = [1, 0.72, 0.42][layer];
    const shift = [0, 17, 6][layer];
    const h = HEAD_HEIGHT;
    for (let i = -1, x = shift - 34; x < 534; x += 34, i++) {
      const tall = h * scale * [0.95, 0.6, 0.8, 0.5, 0.7][(i + 5) % 5];
      body += `<path d="M${x - 8} ${h} C ${x - 4} ${h - tall * 0.5} ${x + 26} ${h - tall * 0.55} ${x + 18} ${h - tall} C ${x + 44} ${h - tall * 0.6} ${x + 46} ${h - tall * 0.3} ${x + 42} ${h} Z" fill="${color}"/>`;
    }
  });
  return body;
};

const dots = (bg) => {
  const colors = ['#E3202E', '#FFD400', '#1E7FE0', '#2BB24C', '#FF4FA3'];
  let body = fill(bg);
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 11; i++) body += `<circle cx="${i * 50 + (row % 2) * 25}" cy="${row * 40 + 10}" r="9" fill="${colors[(i + row * 2) % 5]}" opacity="0.4"/>`;
  }
  return body;
};

const pixels = (() => {
  let body = fill('#0A0620');
  for (let i = 0; i < 25; i++) {
    const tall = [3, 5, 2, 6, 4, 2, 5][i % 7];
    for (let row = 0; row < tall; row++) {
      body += `<rect x="${i * 20}" y="${HEAD_HEIGHT - (row + 1) * 12}" width="19" height="11" fill="${['#C4121A', '#E63B12', '#FF6A00', '#FF9500', '#FFC400', '#FFF07A'][row]}"/>`;
    }
  }
  return body;
})();

const bigTop = (() => {
  let body = fill('#F5E9CF');
  for (let i = -6; i < 6; i += 2) body += `<polygon points="250,-60 ${250 + i * 62},${HEAD_HEIGHT} ${250 + (i + 1) * 62},${HEAD_HEIGHT}" fill="#C8202C"/>`;
  return `${body}<rect width="500" height="${HEAD_HEIGHT}" fill="#000" opacity="0.3"/>`;
})();

const scanlines = fill('#12000A') + Array.from({ length: 21 }, (_, i) => `<rect y="${i * 8}" width="500" height="2" fill="#FF2B36" opacity="0.14"/>`).join('');

const BACKDROPS = {
  bigTop: backdrop(bigTop),
  dots: backdrop(dots('#2A1050')),
  hazardPanel: backdrop(fill('#101010')),
  party: backdrop(fill('#1C6FC0') + specks(60, '#FFD400', 3) + specks(40, '#FF4FA3', 3)),
  hotFire: backdrop(flames('#140503', ['#B3140A', '#FF5A00', '#FFC400'])),
  heater: 'linear-gradient(135deg, #7A0710 0%, #E3202E 55%, #FF7A00 100%)',
  pixels: backdrop(pixels),
  cash: backdrop(rays('#06210F', '#0F4A24', 250, 82)),
  meltdown: backdrop(rays('#101600', '#233000', 420, 82)),
  blast: backdrop(rays('#7A1400', '#B32A00', 420, 140)),
  scanlines: backdrop(scanlines),
  heaven: backdrop(rays('#241E63', '#3B3392', 420, 82) + specks(70, '#FFFFFF', 1.6)),
  throne: backdrop(flames('#140503', ['#8E0F08', '#E04A00', '#F2A900'])),
  blueFire: backdrop(flames('#040A22', ['#102A8C', '#1E6FE0', '#6FD8FF'])),
  gold: backdrop(rays('#B98A1C', '#D9A92E', 420, 82) + specks(60, '#FFFFFF', 2)),
  goldBlast: backdrop(rays('#2A1A00', '#5C3E00', 420, 130) + specks(50, '#FFD75A', 2)),
  storm: backdrop(rays('#150A33', '#2B1766', 420, 20) + specks(60, '#C9B8FF', 1.5)),
  cosmos: backdrop(fill('#05030F') + specks(220, '#FFFFFF', 1.5) + specks(40, '#FFD75A', 2.2)),
  stove: backdrop(fill('#060D18') + specks(90, '#8FF0FF', 1.4)),
  superBatch: backdrop(rays('#3A1470', '#521C9C', 75, 82) + specks(80, '#FFFFFF', 2)),
  atomic: backdrop(rays('#0B3A2E', '#12594A', 80, 140) + specks(60, '#C8FFE9', 2)),
  explosion: backdrop(rays('#C2410C', '#F59E0B', 80, 82, 36) + specks(70, '#FFFFFF', 2.5)),
  powerball: backdrop(rays('#08164A', '#0E2270', 420, 90, 32) + `<path d="M0 ${HEAD_HEIGHT} Q250 ${HEAD_HEIGHT - 60} 500 ${HEAD_HEIGHT}" fill="#E1132B" opacity="0.9"/><path d="M0 ${HEAD_HEIGHT} Q250 ${HEAD_HEIGHT - 46} 500 ${HEAD_HEIGHT}" fill="#FFFFFF" opacity="0.95"/><path d="M0 ${HEAD_HEIGHT} Q250 ${HEAD_HEIGHT - 34} 500 ${HEAD_HEIGHT}" fill="#08164A"/>` + specks(60, '#FFFFFF', 1.7)),
  moon: backdrop(`${fill('#070B1C')}${specks(200, '#FFFFFF', 1.3)}<circle cx="450" cy="30" r="52" fill="#D8D5C8" opacity="0.9"/><circle cx="432" cy="22" r="10" fill="#B9B5A6"/><circle cx="468" cy="46" r="7" fill="#B9B5A6"/>`),
};

const WIG = [[28, 62, '#E3202E'], [30, 36, '#FF8C1A'], [50, 20, '#FFD400'], [74, 16, '#2BB24C'], [96, 24, '#1E7FE0'], [112, 44, '#7B3FC4'], [114, 70, '#E3202E']];

const stripes = (() => {
  let body = '<rect width="500" height="22" fill="#FFD400"/>';
  for (let x = -30; x < 530; x += 36) body += `<polygon points="${x},22 ${x + 18},22 ${x + 33},0 ${x + 15},0" fill="#111"/>`;
  return art(500, 22, body);
})();

const scallop = (() => {
  let body = '';
  for (let x = 0; x < 500; x += 40) body += `<path d="M${x} 0 H${x + 40} Q${x + 20} 34 ${x} 0 Z" fill="${(x / 40) % 2 ? '#F5E9CF' : '#C8202C'}"/>`;
  return art(500, 18, body);
})();

const balloon = (x, y, c) => `<path d="M${x} ${y + 30} C ${x - 12} ${y + 55} ${x + 14} ${y + 68} ${x} ${y + 96}" stroke="#FFFFFF" stroke-width="1.5" fill="none" opacity="0.7"/><ellipse cx="${x}" cy="${y}" rx="22" ry="28" fill="${c}"/><ellipse cx="${x - 8}" cy="${y - 11}" rx="5" ry="9" fill="#FFF" opacity="0.45"/>`;

const crown = (fillColor, edge, flame) => art(120, 130, `
<path d="M60 0 C 82 22 104 36 96 66 C 112 58 108 44 108 44 C 124 80 100 100 60 100 C 20 100 -4 80 12 46 C 14 58 24 62 24 62 C 16 32 46 30 60 0 Z" fill="${flame[0]}"/>
<path d="M60 30 C 72 46 90 54 82 80 L 38 80 C 30 60 52 54 60 30 Z" fill="${flame[1]}"/>
<path d="M16 112 L10 66 L40 86 L60 52 L80 86 L110 66 L104 112 Z" fill="${fillColor}" stroke="${edge}" stroke-width="3"/>
<rect x="15" y="115" width="90" height="12" rx="3" fill="${fillColor}" stroke="${edge}" stroke-width="3"/>
<circle cx="10" cy="64" r="7" fill="${fillColor}"/><circle cx="60" cy="50" r="7" fill="${fillColor}"/><circle cx="110" cy="64" r="7" fill="${fillColor}"/>
<circle cx="60" cy="96" r="7" fill="#E3202E"/><circle cx="35" cy="100" r="4.5" fill="#1E7FE0"/><circle cx="85" cy="100" r="4.5" fill="#1E7FE0"/>`);

const cloud = (colors) => `<ellipse cx="65" cy="134" rx="62" ry="6" fill="${colors[3]}" opacity="0.8"/>
<path d="M50 132 C 58 105 56 90 52 74 L 78 74 C 74 90 72 105 80 132 Z" fill="${colors[1]}"/>
<ellipse cx="65" cy="96" rx="30" ry="7" fill="${colors[3]}"/>
${[[32, 55, 24, colors[0]], [98, 55, 24, colors[0]], [48, 36, 28, colors[1]], [84, 36, 28, colors[1]], [65, 28, 28, colors[2]], [65, 58, 30, colors[2]]]
    .map(([x, y, r, c]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join('')}
<circle cx="58" cy="36" r="17" fill="${colors[3]}"/><circle cx="76" cy="48" r="14" fill="${colors[4]}"/>`;

const trefoil = [-90, 30, 150].map((deg) => {
  const p = (r, offset) => {
    const a = ((deg + offset) * Math.PI) / 180;
    return `${(55 + Math.cos(a) * r).toFixed(1)} ${(55 + Math.sin(a) * r).toFixed(1)}`;
  };
  return `<path d="M${p(15, -30)} L${p(46, -30)} A46 46 0 0 1 ${p(46, 30)} L${p(15, 30)} A15 15 0 0 0 ${p(15, -30)} Z" fill="#0A0A0A"/>`;
}).join('');

// A lottery ball: outer color, inner disc, and the dash mark on the disc
const lotteryBall = (x, y, r, outer, inner, mark) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${outer}" stroke="#0A1A4F" stroke-width="2.5"/><circle cx="${x}" cy="${y}" r="${r * 0.55}" fill="${inner}"/><rect x="${x - r * 0.28}" y="${y - r * 0.08}" width="${r * 0.56}" height="${r * 0.16}" rx="1" fill="${mark}" opacity="0.7"/><ellipse cx="${x - r * 0.38}" cy="${y - r * 0.5}" rx="${r * 0.26}" ry="${r * 0.15}" fill="#fff" opacity="0.85"/>`;

const ART = {
  rocks: { src: ROCK_PILE, w: 124, h: 86 },
  clownFace: art(140, 130, `
${WIG.map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="20" fill="${c}"/>`).join('')}
<ellipse cx="71" cy="76" rx="42" ry="47" fill="#FFF6EE"/>
<path d="M50 54 L56 66 L62 54 L56 44 Z" fill="#1E7FE0"/><path d="M80 54 L86 66 L92 54 L86 44 Z" fill="#1E7FE0"/>
<circle cx="56" cy="62" r="5" fill="#111"/><circle cx="86" cy="62" r="5" fill="#111"/>
<circle cx="71" cy="80" r="13" fill="#E3202E"/><circle cx="66" cy="75" r="4" fill="#FFF" opacity="0.6"/>
<path d="M44 94 Q71 126 98 94 Q71 108 44 94 Z" fill="#E3202E"/>`),
  balloons: art(120, 130, balloon(30, 50, '#E3202E') + balloon(88, 42, '#7B3FC4') + balloon(60, 30, '#FFD400')),
  mic: art(100, 140, `
<path d="M50 4 C 70 24 88 34 80 60 C 94 54 92 40 92 40 C 106 72 82 96 50 96 C 18 96 -4 72 10 42 C 12 54 22 58 22 58 C 14 30 40 30 50 4 Z" fill="#FF7A00"/>
<path d="M52 30 C 62 46 76 52 68 74 L 32 74 C 26 56 44 52 52 30 Z" fill="#FFD400"/>
<rect x="30" y="44" width="40" height="48" rx="20" fill="#D9DEE6"/>
<path d="M34 56 H66 M32 66 H68 M34 76 H66 M44 47 V89 M56 47 V89" stroke="#7C8594" stroke-width="2"/>
<rect x="34" y="88" width="32" height="9" rx="3" fill="#FFC400"/>
<path d="M40 97 L60 97 L55 138 L45 138 Z" fill="#2B2F38"/>`),
  thermometer: art(70, 140, `
<rect x="22" y="4" width="26" height="100" rx="13" fill="#FFFFFF"/><circle cx="35" cy="108" r="28" fill="#FFFFFF"/>
<rect x="29" y="10" width="12" height="100" rx="6" fill="#E3202E"/><circle cx="35" cy="108" r="20" fill="#E3202E"/>
<path d="M48 22 H60 M48 40 H56 M48 58 H60 M48 76 H56" stroke="#FFFFFF" stroke-width="4"/>`),
  mushroom: art(130, 140, cloud(['#E3401A', '#FF7A00', '#FFA000', '#FFD400', '#FFF3A0'])),
  goldMushroom: art(130, 140, cloud(['#8A6514', '#D9A92E', '#E5B83B', '#FFE98A', '#FFF8D0'])),
  atomMushroom: art(130, 140, cloud(['#0F766E', '#14B8A6', '#5EEAD4', '#CCFBF1', '#FFFFFF'])),
  radioactive: art(110, 110, `<circle cx="55" cy="55" r="54" fill="#E8FF00"/>${trefoil}<circle cx="55" cy="55" r="9" fill="#0A0A0A"/>`),
  radar: art(120, 120, `<circle cx="60" cy="60" r="58" fill="#1A0204" stroke="#FF2B36" stroke-width="3"/>
<circle cx="60" cy="60" r="38" fill="none" stroke="#FF2B36" stroke-width="1.5" opacity="0.6"/><circle cx="60" cy="60" r="19" fill="none" stroke="#FF2B36" stroke-width="1.5" opacity="0.6"/>
<path d="M60 2 V118 M2 60 H118" stroke="#FF2B36" stroke-width="1" opacity="0.5"/><path d="M60 60 L101 19 A58 58 0 0 1 118 60 Z" fill="#FF2B36" opacity="0.4"/>
<circle cx="86" cy="42" r="5" fill="#FFFFFF"/><circle cx="38" cy="78" r="3.5" fill="#FF9AA0"/>`),
  bolt: art(90, 130, '<polygon points="56,0 11,73 40,73 27,130 81,52 50,52 74,0" fill="#FFE14A" stroke="#7A5A00" stroke-width="3"/>'),
  fireCrown: crown('#FFD75A', '#7A5200', ['#FF5A00', '#FFC400']),
  blueCrown: crown('#FFD75A', '#7A5200', ['#1E6FE0', '#8FF0FF']),
  midasCrown: crown('#FFF0B0', '#6B4A00', ['#FFF8D0', '#FFFFFF']),
  stormCrown: crown('#FFD75A', '#7A5200', ['#7B3FF2', '#E7DCFF']),
  powerBalls: art(176, 120, `
  ${lotteryBall(24, 24, 20, '#F4F6FF', '#D6DCF5', '#0A1A4F')}${lotteryBall(68, 24, 20, '#F4F6FF', '#D6DCF5', '#0A1A4F')}${lotteryBall(112, 24, 20, '#F4F6FF', '#D6DCF5', '#0A1A4F')}${lotteryBall(46, 66, 20, '#F4F6FF', '#D6DCF5', '#0A1A4F')}${lotteryBall(90, 66, 20, '#F4F6FF', '#D6DCF5', '#0A1A4F')}
  ${lotteryBall(138, 82, 28, '#E1132B', '#FF5566', '#FFFFFF')}`),
  burner: art(130, 140, `<ellipse cx="65" cy="124" rx="60" ry="11" fill="#2B2F38"/><ellipse cx="65" cy="120" rx="42" ry="7" fill="#5A6275"/>
${[12, 33, 54, 75, 96].map((x, i) => `<path d="M${x} 120 C ${x - 6} ${96 - (i % 2) * 14} ${x + 12} ${92 - (i % 2) * 18} ${x + 11} ${70 - (i % 2) * 22} C ${x + 28} ${90 - (i % 2) * 14} ${x + 28} 106 ${x + 22} 120 Z" fill="#1E7FE0"/><path d="M${x + 5} 120 C ${x + 3} 106 ${x + 12} 102 ${x + 12} 90 C ${x + 20} 102 ${x + 20} 112 ${x + 18} 120 Z" fill="#8FF0FF"/>`).join('')}`),
};

module.exports = { HEAD_HEIGHT, BACKDROPS, ART, STRIPES: stripes, SCALLOP: scallop };
