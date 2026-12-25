// SGT. MUSH (BNäum$ Bēt$): his own slips. A regular card, a 3-win and a 5-win streak card,
// and four long-shot cards for parlays over +400. He never gets the clown card.
const { HEAD_HEIGHT } = require('./streakArt');

const H = HEAD_HEIGHT;
const svg = (w, h, b) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${b}</svg>`).toString('base64')}`;
const art = (w, h, b) => ({ src: svg(w, h, b), w, h });
const bd = (b) => `url(${svg(500, H, b)})`;
let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
const blobs = (n, c, size) => Array.from({ length: n }, () => { const x = r()*520-10, y = r()*H, a = size*(0.6+r()), b = size*(0.4+r()*0.6), k = (r()*180).toFixed(0);
  return `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${a.toFixed(0)}" ry="${b.toFixed(0)}" transform="rotate(${k} ${x.toFixed(0)} ${y.toFixed(0)})" fill="${c}"/>`; }).join('');
const camo = (base, cs) => `<rect width="500" height="${H}" fill="${base}"/>` + cs.map((c, i) => blobs(26 - i*4, c, 34 - i*6)).join('');
const rays = (bg, ray, cx, cy, n = 28) => { let b = `<rect width="500" height="${H}" fill="${bg}"/>`; for (let i = 0; i < n; i += 2) { const a = i/n*Math.PI*2, c = (i+1)/n*Math.PI*2;
  b += `<polygon points="${cx},${cy} ${cx+Math.cos(a)*600},${cy+Math.sin(a)*600} ${cx+Math.cos(c)*600},${cy+Math.sin(c)*600}" fill="${ray}"/>`; } return b; };
const star = (cx, cy, R, fill, stroke) => { const p = []; for (let i = 0; i < 10; i++) { const a = -Math.PI/2 + i*Math.PI/5, q = i % 2 ? R*0.42 : R; p.push(`${(cx+Math.cos(a)*q).toFixed(1)},${(cy+Math.sin(a)*q).toFixed(1)}`); }
  return `<polygon points="${p.join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>`; };
const chev = (y, c, e) => `<path d="M8 ${y+30} L60 ${y} L112 ${y+30} L112 ${y+46} L60 ${y+16} L8 ${y+46} Z" fill="${c}" stroke="${e}" stroke-width="3" stroke-linejoin="round"/>`;
// Sergeant stripes on an olive patch
const stripesArt = art(120, 130, `<rect x="2" y="2" width="116" height="126" rx="14" fill="#2E3A1F" stroke="#C9A646" stroke-width="3"/>${chev(14,'#F2C94C','#6B5212')}${chev(46,'#F2C94C','#6B5212')}${chev(78,'#F2C94C','#6B5212')}`);
// Dog tags on a chain, under fire
const tagsArt = art(120, 140, `
<path d="M60 4 C 82 26 104 40 96 70 C 112 62 108 48 108 48 C 124 84 100 104 60 104 C 20 104 -4 84 12 50 C 14 62 24 66 24 66 C 16 36 46 34 60 4 Z" fill="#FF5A00"/>
<path d="M60 34 C 72 50 90 58 82 84 L 38 84 C 30 64 52 58 60 34 Z" fill="#FFC400"/>
<path d="M38 20 Q60 60 82 20" stroke="#C9CED6" stroke-width="3" fill="none" stroke-dasharray="3 3"/>
<rect x="22" y="52" width="50" height="78" rx="18" fill="#B9C0CA" stroke="#5A6270" stroke-width="3" transform="rotate(-10 47 91)"/>
<rect x="48" y="48" width="50" height="78" rx="18" fill="#DDE2E8" stroke="#5A6270" stroke-width="3" transform="rotate(8 73 87)"/>
<g transform="rotate(8 73 87)" fill="#6A7280"><circle cx="73" cy="58" r="4" fill="#5A6270"/><rect x="57" y="72" width="32" height="5" rx="2"/><rect x="57" y="84" width="26" height="5" rx="2"/><rect x="57" y="96" width="30" height="5" rx="2"/><rect x="57" y="108" width="20" height="5" rx="2"/></g>`);
// Five gold stars, general's rank
const starsArt = art(150, 130, `${star(75,30,26,'#FFD75A','#7A5200')}${star(30,62,22,'#FFD75A','#7A5200')}${star(120,62,22,'#FFD75A','#7A5200')}${star(46,104,22,'#FFD75A','#7A5200')}${star(104,104,22,'#FFD75A','#7A5200')}`);
const line = (text, size, color, extra = {}) => ({ text, size, color, ...extra });
const spaced = (text, size, color, sp) => ({ text, size, color, spacing: sp, upright: true, shadow: null });
const words = (open, live, win, loss) => ({ open, live, win, loss });
const ring = (a, b, c) => `linear-gradient(135deg, ${a} 0%, ${b} 35%, ${c} 50%, ${b} 65%, ${a} 100%)`;
const design = (id, sp) => { const [bg, statA, statB, muted, accent] = sp.colors; return { id, ...sp, bg, statA, statB, muted, accent }; };
const scan = (bg, c) => `<rect width="500" height="${H}" fill="${bg}"/>` + Array.from({ length: 30 }, (_, i) => `<rect y="${i*6}" width="500" height="2" fill="${c}" opacity="0.18"/>`).join('');
const jet = (x, y, k, c) => `<g transform="translate(${x} ${y}) scale(${k}) rotate(-18)"><path d="M0 0 L46 -4 L58 0 L46 4 Z M18 -2 L30 -22 L36 -22 L30 -2 Z M18 2 L30 22 L36 22 L30 2 Z M4 -1 L10 -10 L14 -10 L12 -1 Z M4 1 L10 10 L14 10 L12 1 Z" fill="${c}"/></g>`;
const reticle = (c, bg) => art(120, 120, `<circle cx="60" cy="60" r="56" fill="${bg}" stroke="${c}" stroke-width="4"/><circle cx="60" cy="60" r="34" fill="none" stroke="${c}" stroke-width="3"/><circle cx="60" cy="60" r="6" fill="${c}"/>
<path d="M60 0 V34 M60 86 V120 M0 60 H34 M86 60 H120" stroke="${c}" stroke-width="4"/><path d="M60 30 V44 M60 76 V90 M30 60 H44 M76 60 H90" stroke="${c}" stroke-width="2" opacity="0.6"/>`);
const goggles = art(140, 100, `<rect x="30" y="4" width="80" height="22" rx="6" fill="#2A2F26"/><rect x="62" y="0" width="16" height="30" rx="4" fill="#3A4034"/>
<rect x="8" y="26" width="56" height="56" rx="16" fill="#2A2F26" stroke="#101410" stroke-width="3"/><rect x="76" y="26" width="56" height="56" rx="16" fill="#2A2F26" stroke="#101410" stroke-width="3"/>
<circle cx="36" cy="54" r="20" fill="#39FF6A"/><circle cx="104" cy="54" r="20" fill="#39FF6A"/><circle cx="30" cy="48" r="6" fill="#D8FFE2" opacity="0.8"/><circle cx="98" cy="48" r="6" fill="#D8FFE2" opacity="0.8"/>`);
const folder = art(130, 120, `<path d="M6 20 H50 L60 32 H124 V112 H6 Z" fill="#B8955A" stroke="#5A4320" stroke-width="3"/><rect x="6" y="36" width="118" height="76" fill="#D4B274" stroke="#5A4320" stroke-width="3"/>
<g transform="rotate(-14 65 74)"><rect x="18" y="58" width="94" height="32" rx="4" fill="none" stroke="#C8202C" stroke-width="5"/><rect x="28" y="68" width="74" height="5" fill="#C8202C"/><rect x="28" y="78" width="52" height="5" fill="#C8202C"/></g>`);
const helmet = art(130, 110, `<path d="M10 74 C 10 26 40 6 65 6 C 90 6 120 26 120 74 Z" fill="#4B5A2E" stroke="#1A2110" stroke-width="3"/>
<path d="M2 74 H128 L120 86 H10 Z" fill="#3B4A26" stroke="#1A2110" stroke-width="3"/><path d="M28 40 L102 40 M22 56 L108 56 M40 24 L90 24" stroke="#2A3519" stroke-width="5" opacity="0.7"/><path d="M14 86 Q20 104 34 104" stroke="#8B6B3A" stroke-width="5" fill="none"/><path d="M116 86 Q110 104 96 104" stroke="#8B6B3A" stroke-width="5" fill="none"/>`);

const MUSH_REGULAR = design('sgt-mush', {
    colors: ['#141A0E', '#1C2414', '#242E19', '#A9B38A', '#F2C94C'], frame: ring('#3E4A26', '#C9A646', '#F2E2A0'),
    pay: ['#F2C94C', '#1C2414'], backdrop: bd(camo('#3B4A26', ['#2A3519', '#56633A', '#1A2110', '#6E6A45'])), art: stripesArt,
    lines: [spaced('REPORTING FOR DUTY', 16, '#F2E2A0', 4), line('SGT. MUSH', 58, '#FFFFFF', { shadow: '#1A2110' })], chip: ['#F2C94C', '#1A2110'],
    words: words('ORDERS RECEIVED', 'BOOTS ON THE GROUND', 'MISSION ACCOMPLISHED', 'MAN DOWN'),
    tagline: () => 'SIR, YES SIR.',
  });

const MUSH_HEATER = design('fire-for-effect', {
    colors: ['#150B04', '#20120A', '#2B180C', '#C9A27A', '#FFC400'], frame: ring('#5A3A0A', '#FF7A00', '#FFE08A'),
    pay: ['#FFC400', '#20120A'], backdrop: bd(camo('#4A2E12', ['#2E1C0A', '#7A3A10', '#1A0F05']) + `<rect width="500" height="${H}" fill="url(#g)"/><defs><linearGradient id="g" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#FF5A00" stop-opacity="0.85"/><stop offset="0.6" stop-color="#FF5A00" stop-opacity="0"/></linearGradient></defs>`), art: tagsArt,
    lines: [spaced('SGT. MUSH', 20, '#FFE08A', 6), line('FIRE FOR', 40, '#FFFFFF', { shadow: '#7A2A00' }), line('EFFECT', 56, '#FFC400', { shadow: '#2E1C0A' })], chip: ['#FFC400', '#20120A'],
    words: words('TARGET LOCKED', 'INCOMING', 'DIRECT HIT', 'MISFIRE'),
    tagline: (n) => `${n} STRAIGHT. THE SARGE IS HOT.`,
  });

const MUSH_NUCLEAR = design('five-star-general', {
    colors: ['#0A0F08', '#121A0E', '#182214', '#B8B08A', '#FFD75A'], frame: 'linear-gradient(135deg, #FFF8D0 0%, #FFD75A 30%, #6B7A3A 60%, #FFF0B0 100%)',
    pay: ['linear-gradient(135deg, #FFF0B0 0%, #FFD75A 50%, #C9A646 100%)', '#1A1400'], backdrop: bd(rays('#1E2A12', '#2E3E1C', 420, 82) + blobs(60, '#FFD75A22', 2)), art: starsArt,
    lines: [spaced('FIELD PROMOTION', 18, '#FFE98A', 5), line('FIVE-STAR', 44, '#FFFFFF', { shadow: '#3E4A26' }), line('GENERAL', 56, '#FFD75A', { shadow: '#1A2110' })], chip: ['#FFD75A', '#121A0E'],
    words: words('BY ORDER OF THE GENERAL', 'AIRSTRIKE INBOUND', 'TOTAL VICTORY', 'RETREAT'),
    tagline: (n) => `${n} STRAIGHT. SALUTE THE GENERAL.`,
  });

const MUSH_LONGSHOTS = [
  design('airstrike', {
    colors: ['#070B14', '#0C1322', '#111A2E', '#93A3C4', '#FF3B30'], frame: ring('#2A3550', '#FF3B30', '#FFD0C8'),
    pay: ['#FF3B30', '#FFFFFF'], backdrop: bd(rays('#0C1528', '#101C34', 250, 200) + jet(268, 150, 0.9, '#C9D2E3') + jet(290, 95, 0.7, '#C9D2E3') + jet(305, 48, 0.5, '#C9D2E3') + `<rect y="${H-10}" width="500" height="10" fill="#FF3B30" opacity="0.5"/>`), art: reticle('#FF3B30', '#140508'),
    lines: [spaced('SGT. MUSH CALLED IN AN', 15, '#FFD0C8', 3), line('AIRSTRIKE', 60, '#FFFFFF', { shadow: '#FF3B30' })], chip: ['#FF3B30', '#FFFFFF'],
    words: words('COORDINATES SENT', 'JETS IN THE AIR', 'TARGET DESTROYED', 'SHOT DOWN'),
    tagline: () => 'LONG RANGE. NO MERCY.',
  }),
  design('behind-enemy-lines', {
    colors: ['#020A04', '#051208', '#08190C', '#7FBF8E', '#39FF6A'], frame: ring('#0E3A18', '#39FF6A', '#D8FFE2'),
    pay: ['#39FF6A', '#03120A'], backdrop: bd(scan('#04170A', '#39FF6A') + blobs(40, '#0B2A13', 26)), art: goggles,
    lines: [spaced('BEHIND', 22, '#39FF6A', 10), line('ENEMY LINES', 50, '#D8FFE2', { shadow: '#0E3A18' })], chip: ['#39FF6A', '#03120A'],
    words: words('GOING DARK', 'DEEP IN ENEMY TERRITORY', 'EXTRACTED', 'CAPTURED'),
    tagline: () => 'THE BOOKS NEVER SAW HIM COMING.',
  }),
  design('operation-long-shot', {
    colors: ['#16110A', '#211A0F', '#2B2214', '#C9B48A', '#E8C27A'], frame: ring('#5A4320', '#C8202C', '#E8C27A'),
    pay: ['#C8202C', '#FFFFFF'], backdrop: bd(`<rect width="500" height="${H}" fill="#C9A86A"/>` + Array.from({ length: 14 }, (_, i) => `<polygon points="${i*44-60},${H} ${i*44-30},${H} ${i*44+60},0 ${i*44+30},0" fill="#B8955A" opacity="0.6"/>`).join('') + `<rect width="500" height="${H}" fill="#000" opacity="0.38"/>`), art: folder,
    lines: [spaced('TOP SECRET · OPERATION', 16, '#FFE7B0', 4), line('LONG SHOT', 58, '#FFFFFF', { shadow: '#C8202C' })], chip: ['#C8202C', '#FFFFFF'],
    words: words('MISSION BRIEFED', 'OPERATION UNDERWAY', 'MISSION COMPLETE', 'MISSION SCRUBBED'),
    tagline: () => 'CLASSIFIED ODDS. DECLASSIFIED PROFIT.',
  }),
  design('d-day', {
    colors: ['#08121A', '#0D1C28', '#122634', '#9DB4C4', '#F2C94C'], frame: ring('#3B4A26', '#C9A646', '#9DD4F0'),
    pay: ['#F2C94C', '#0D1C28'], backdrop: bd(`<rect width="500" height="${H}" fill="#3E6E8C"/><path d="M0 70 Q60 60 125 70 T250 70 T375 70 T500 70 V${H} H0 Z" fill="#2C5670"/><path d="M0 110 Q60 100 125 110 T250 110 T375 110 T500 110 V${H} H0 Z" fill="#1E4258"/><path d="M0 145 Q120 128 260 142 T500 136 V${H} H0 Z" fill="#C9A86A"/>` + `<g fill="#3A3A34">${[60,150,240,330].map(x=>`<path d="M${x} 150 l10 -14 l10 14 M${x+3} 142 h14" stroke="#3A3A34" stroke-width="4"/>`).join('')}</g>`), art: helmet,
    lines: [spaced('SGT. MUSH IS', 18, '#F2E2A0', 6), line('STORMING', 40, '#FFFFFF', { shadow: '#0D1C28' }), line('THE BEACH', 50, '#F2C94C', { shadow: '#0D1C28' })], chip: ['#F2C94C', '#0D1C28'],
    words: words('BOATS LOADED', 'HITTING THE SAND', 'BEACH TAKEN', 'PINNED DOWN'),
    tagline: () => 'ALL IN. NO RETREAT.',
  }),
];

const MUSH_DISCORD_ID = '165675781715001344';
// Parlays priced above this get a long-shot card
const LONGSHOT_ABOVE = 400;

module.exports = { MUSH_DISCORD_ID, LONGSHOT_ABOVE, MUSH_REGULAR, MUSH_HEATER, MUSH_NUCLEAR, MUSH_LONGSHOTS };
