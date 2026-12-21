/**
 * Parlay Hunter slips: ten long-odds designs. Each hunter parlay gets one at random,
 * chosen from its slip number, so a ticket keeps its design for life.
 */
const { HEAD_HEIGHT: H } = require('./streakArt');
const svg = (w, h, body) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString('base64')}`;
const art = (w, h, body) => ({ src: svg(w, h, body), w, h });
const bd = (body) => `url(${svg(500, H, body)})`;
const fill = (c) => `<rect width="500" height="${H}" fill="${c}"/>`;
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const specks = (n, c, max) => Array.from({ length: n }, () => `<circle cx="${(rnd() * 500).toFixed(1)}" cy="${(rnd() * H).toFixed(1)}" r="${(rnd() * max + .4).toFixed(1)}" fill="${c}" opacity="${(rnd() * .7 + .2).toFixed(2)}"/>`).join('');
const rays = (bg, ray, cx, cy, n = 28) => { let b = fill(bg); for (let i = 0; i < n; i += 2) { const a = i / n * Math.PI * 2, e = (i + 1) / n * Math.PI * 2; b += `<polygon points="${cx},${cy} ${cx + Math.cos(a) * 600},${cy + Math.sin(a) * 600} ${cx + Math.cos(e) * 600},${cy + Math.sin(e) * 600}" fill="${ray}"/>`; } return b; };
const line = (text, size, color, extra = {}) => ({ text, size, color, ...extra });
const spaced = (text, size, color, spacing) => ({ text, size, color, spacing, upright: true, shadow: null });
const words = (open, live, win, loss) => ({ open, live, win, loss });
const ring = (a, b, c) => `linear-gradient(135deg, ${a} 0%, ${b} 35%, ${c} 50%, ${b} 65%, ${a} 100%)`;
const design = (id, s) => { const [bg, statA, statB, muted, accent] = s.colors; return { id, ...s, bg, statA, statB, muted, accent }; };

const star = (cx, cy, r, c) => { let p = ''; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r; p += `${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)} `; } return `<polygon points="${p}" fill="${c}"/>`; };
const clover = (cx, cy, r, c) => [0, 90, 180, 270].map(a => `<g transform="rotate(${a} ${cx} ${cy})"><path d="M${cx} ${cy} C ${cx - r} ${cy - r * .3} ${cx - r * .9} ${cy - r * 1.5} ${cx} ${cy - r * .9} C ${cx + r * .9} ${cy - r * 1.5} ${cx + r} ${cy - r * .3} ${cx} ${cy}Z" fill="${c}"/></g>`).join('');

const ART = {
  rocket: art(120, 140, `<path d="M60 4 C 88 30 92 70 84 102 H36 C 28 70 32 30 60 4Z" fill="#F2F4F8" stroke="#1B2140" stroke-width="4"/><circle cx="60" cy="50" r="13" fill="#5EC8FF" stroke="#1B2140" stroke-width="4"/><path d="M36 80 L14 110 L38 104Z M84 80 L106 110 L82 104Z" fill="#FF3B4E" stroke="#1B2140" stroke-width="4"/><path d="M44 104 Q60 150 76 104Z" fill="#FFB020"/><path d="M50 104 Q60 132 70 104Z" fill="#FFF07A"/>`),
  football: art(140, 120, `<ellipse cx="70" cy="60" rx="62" ry="36" transform="rotate(-28 70 60)" fill="#8B4513" stroke="#3B1A06" stroke-width="5"/><path d="M38 64 L102 30" stroke="#FFF" stroke-width="5"/>${[0, 1, 2, 3].map(i => `<path d="M${54 + i * 11} ${46 - i * 5} l8 14" stroke="#FFF" stroke-width="4"/>`).join('')}<path d="M22 86 Q40 70 30 50 M118 34 Q100 50 110 70" stroke="#FFF" stroke-width="4" fill="none"/>`),
  bolt: art(90, 130, '<polygon points="56,0 11,73 40,73 27,130 81,52 50,52 70,0" fill="#FFE234" stroke="#2A1666" stroke-width="5" stroke-linejoin="round"/>'),
  horseshoe: art(120, 130, `<path d="M22 20 C 2 80 22 122 60 122 C 98 122 118 80 98 20" fill="none" stroke="#2E1A06" stroke-width="30" stroke-linecap="round"/><path d="M22 20 C 2 80 22 122 60 122 C 98 122 118 80 98 20" fill="none" stroke="#E5B83B" stroke-width="22" stroke-linecap="round"/>${[[18, 40], [14, 70], [26, 98], [102, 40], [106, 70], [94, 98]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#2E1A06"/>`).join('')}`),
  shootingStar: art(150, 120, `<path d="M8 112 L96 40" stroke="#FFFFFF" stroke-width="10" stroke-linecap="round" opacity=".35"/><path d="M30 100 L100 44" stroke="#FFE9A8" stroke-width="6" stroke-linecap="round" opacity=".7"/>${star(108, 36, 32, '#FFE234')}${star(108, 36, 16, '#FFFFFF')}`),
  chest: art(140, 120, `<rect x="14" y="54" width="112" height="58" rx="6" fill="#7A3E12" stroke="#2E1406" stroke-width="5"/><path d="M14 58 Q14 18 70 18 Q126 18 126 58Z" fill="#9A5218" stroke="#2E1406" stroke-width="5"/><rect x="62" y="44" width="16" height="26" rx="3" fill="#E5B83B" stroke="#2E1406" stroke-width="4"/><path d="M14 58 H126" stroke="#E5B83B" stroke-width="8"/>${[30, 50, 90, 110].map(x => `<circle cx="${x}" cy="40" r="9" fill="#FFD75A" stroke="#8A6514" stroke-width="3"/>`).join('')}`),
  basketball: art(130, 130, `<circle cx="65" cy="65" r="58" fill="#E8741C" stroke="#2B1205" stroke-width="5"/><path d="M7 65 H123 M65 7 V123 M24 24 Q65 65 24 106 M106 24 Q65 65 106 106" stroke="#2B1205" stroke-width="5" fill="none"/>`),
  potOfGold: art(140, 130, `${[30, 50, 70, 90, 110].map((x, i) => `<ellipse cx="${x}" cy="${46 - (i % 2) * 8}" rx="14" ry="8" fill="#FFD75A" stroke="#8A6514" stroke-width="3"/>`).join('')}<path d="M16 52 H124 Q132 118 70 122 Q8 118 16 52Z" fill="#1A1A1A" stroke="#000" stroke-width="4"/><rect x="10" y="48" width="120" height="14" rx="7" fill="#2A2A2A"/>${clover(70, 92, 16, '#2BB24C')}`),
  unicorn: art(130, 140, `<path d="M70 4 L58 52 L80 52Z" fill="#FFE9A8" stroke="#8A6514" stroke-width="3"/><path d="M62 30 L76 26 M60 40 L78 36" stroke="#C9981F" stroke-width="3"/><path d="M40 60 Q60 40 92 54 Q118 70 112 96 Q100 104 88 92 Q76 98 74 132 H28 Q22 90 40 60Z" fill="#FFFFFF" stroke="#4B2E83" stroke-width="5"/><circle cx="82" cy="70" r="5" fill="#4B2E83"/><path d="M40 60 Q20 70 22 100 Q12 80 18 62 Q28 50 40 56Z" fill="#FF4FA3"/><path d="M44 66 Q28 84 32 112" stroke="#5EC8FF" stroke-width="7" fill="none"/>`),
  scratch: art(150, 120, `<rect x="6" y="10" width="138" height="100" rx="10" fill="#C9CED8" stroke="#5A6070" stroke-width="4"/>${[0, 1, 2].map(i => `<rect x="${16 + i * 44}" y="22" width="36" height="36" rx="6" fill="#9AA1B0"/>`).join('')}<rect x="16" y="66" width="80" height="34" rx="6" fill="#9AA1B0"/><text x="34" y="48" font-family="Arial Black,Arial" font-weight="900" font-size="22" fill="#E1132B">$</text><circle cx="118" cy="86" r="18" fill="#E5B83B" stroke="#8A6514" stroke-width="4"/><path d="M60 64 l48 -30" stroke="#E9ECF2" stroke-width="10" stroke-linecap="round"/>`),
};

const BG = {
  moonshot: bd(fill('#060A24') + specks(200, '#FFFFFF', 1.4) + `<circle cx="300" cy="30" r="44" fill="#E9E6DA" opacity=".9"/><circle cx="286" cy="20" r="8" fill="#C9C5B6"/><circle cx="316" cy="44" r="11" fill="#C9C5B6"/>`),
  hailMary: bd(rays('#0B3B1A', '#0F4D22', 250, 260, 40) + Array.from({ length: 11 }, (_, i) => `<rect x="${i * 50}" y="0" width="3" height="${H}" fill="#FFFFFF" opacity=".25"/>`).join('') + `<rect y="${H - 30}" width="500" height="30" fill="#0A3316"/>`),
  lightning: bd(rays('#150A33', '#24124F', 420, 10) + specks(50, '#C9B8FF', 1.5) + `<path d="M120 0 L90 60 L110 60 L70 ${H}" stroke="#FFE234" stroke-width="3" fill="none" opacity=".5"/>`),
  derby: bd(fill('#0C3B1E') + Array.from({ length: 6 }, (_, i) => `<rect y="${i * 30}" width="500" height="15" fill="#0F4A26"/>`).join('') + `<rect y="${H - 22}" width="500" height="6" fill="#FFFFFF" opacity=".8"/>`),
  wish: bd(fill('#0B0630') + specks(260, '#FFFFFF', 1.5) + specks(30, '#FFD75A', 2)),
  map: bd(fill('#E9D3A4') + `<path d="M0 120 Q120 70 220 110 T500 80" stroke="#8B5A2B" stroke-width="3" stroke-dasharray="10 8" fill="none"/><path d="M300 30 l20 20 M320 30 l-20 20" stroke="#B3141A" stroke-width="6"/>` + specks(80, '#B89458', 2.5) + `<rect width="500" height="${H}" fill="#3B220A" opacity=".45"/>`),
  buzzer: bd(fill('#1A0B04') + `<rect x="0" y="0" width="500" height="${H}" fill="#3A1A08"/>` + Array.from({ length: 30 }, (_, i) => `<rect x="${i * 17}" y="0" width="16" height="${H}" fill="${i % 2 ? '#4A230C' : '#3E1D09'}"/>`).join('') + `<circle cx="250" cy="${H}" r="80" stroke="#FFFFFF" stroke-width="4" fill="none" opacity=".5"/><path d="M0 ${H - 10} H500" stroke="#FFFFFF" stroke-width="4" opacity=".5"/>`),
  irish: bd(rays('#0A3D1A', '#12572A', 250, 200, 36) + Array.from({ length: 14 }, () => clover(rnd() * 500, rnd() * H, 9 + rnd() * 8, '#2BB24C')).join('').replace(/fill="#2BB24C"/g, 'fill="#2BB24C" opacity=".35"') + `<path d="M-40 ${H} A 290 200 0 0 1 540 ${H}" stroke="#E3202E" stroke-width="8" fill="none" opacity=".6"/><path d="M-30 ${H} A 280 190 0 0 1 530 ${H}" stroke="#FFD400" stroke-width="8" fill="none" opacity=".6"/><path d="M-20 ${H} A 270 180 0 0 1 520 ${H}" stroke="#2BB24C" stroke-width="8" fill="none" opacity=".6"/><path d="M-10 ${H} A 260 170 0 0 1 510 ${H}" stroke="#1E7FE0" stroke-width="8" fill="none" opacity=".6"/>`),
  rainbow: bd(fill('#1B0B3A') + specks(120, '#FFFFFF', 1.6) + ['#FF4FA3', '#FFB020', '#FFE234', '#2BD47D', '#5EC8FF', '#9B6CFF'].map((c, i) => `<path d="M-60 ${H + 20} A 320 230 0 0 1 560 ${H + 20}" stroke="${c}" stroke-width="12" fill="none" opacity=".45" transform="translate(0 ${i * 12})"/>`).join('')),
  scratch: bd(fill('#0E5C6B') + Array.from({ length: 24 }, (_, i) => `<circle cx="${(i % 8) * 70 + 20}" cy="${Math.floor(i / 8) * 64 + 24}" r="22" fill="#FF4FA3" opacity=".18"/>`).join('') + specks(60, '#FFFFFF', 2)),
};

const DESIGNS = [
  design('moonshot', { colors: ['#070B22', '#0D1438', '#131C4A', '#9AA8D8', '#5EC8FF'], frame: ring('#2B3A8C', '#5EC8FF', '#FFFFFF'),
    pay: ['linear-gradient(135deg, #5EC8FF 0%, #FFFFFF 50%, #5EC8FF 100%)', '#070B22'], backdrop: BG.moonshot, art: ART.rocket,
    lines: [line('MOONSHOT', 60, '#FFFFFF', { shadow: '#2B3A8C' })], chip: ['#5EC8FF', '#070B22'],
    words: words('FUELED UP', 'IN ORBIT', 'TOUCHDOWN ON THE MOON', 'BURNED UP ON RE-ENTRY'), tagline: () => 'SHOOT FOR THE MOON. LAND IN THE BANK.' }),
  design('hail-mary', { colors: ['#06200E', '#0A2E15', '#0F3B1C', '#9CCFA8', '#FFFFFF'], frame: ring('#0F4D22', '#FFFFFF', '#E5B83B'),
    pay: ['#FFFFFF', '#06200E'], backdrop: BG.hailMary, art: ART.football,
    lines: [spaced('0:02 LEFT', 22, '#E5B83B', 8), line('HAIL MARY', 56, '#FFFFFF', { shadow: '#06200E' })], chip: ['#E5B83B', '#06200E'],
    words: words('BALL IS SNAPPED', 'BALL IN THE AIR', 'CAUGHT IN THE END ZONE', 'KNOCKED DOWN'), tagline: () => 'THROW IT UP AND PRAY.' }),
  design('lightning', { colors: ['#120830', '#1B0D45', '#241258', '#B7A2E0', '#FFE234'], frame: ring('#4B2E83', '#FFE234', '#FFFFFF'),
    pay: ['#FFE234', '#120830'], backdrop: BG.lightning, art: ART.bolt,
    lines: [spaced('STRUCK BY', 24, '#FFE234', 10), line('LIGHTNING', 58, '#FFFFFF', { shadow: '#4B2E83' })], chip: ['#FFE234', '#120830'],
    words: words('STORM ROLLING IN', 'SKY IS CRACKLING', 'IT STRUCK TWICE', 'JUST THUNDER'), tagline: () => 'BETTER ODDS THAN GETTING HIT. BARELY.' }),
  design('longshot', { colors: ['#06200F', '#0A2E16', '#0F3B1D', '#A8D1B0', '#E5B83B'], frame: ring('#8A6514', '#E5B83B', '#FFF1B0'),
    pay: ['linear-gradient(135deg, #8A6514 0%, #E5B83B 50%, #8A6514 100%)', '#FFFFFF'], backdrop: BG.derby, art: ART.horseshoe, artLeft: true,
    lines: [spaced('THE', 22, '#E5B83B', 10), line('LONGSHOT', 58, '#FFFFFF', { shadow: '#06200F' })], chip: ['#E5B83B', '#06200F'],
    words: words('IN THE GATE', 'DOWN THE STRETCH', 'WON BY A NOSE', 'BACK IN THE BARN'), tagline: () => 'NOBODY BET THE HORSE. HE DID.' }),
  design('wish', { colors: ['#0B0630', '#130A47', '#1B0F5A', '#B3A8E8', '#FFE234'], frame: ring('#3B2A9C', '#FFE234', '#FFFFFF'),
    pay: ['#FFE234', '#0B0630'], backdrop: BG.wish, art: ART.shootingStar,
    lines: [spaced('MAKE A', 24, '#FFE234', 10), line('WISH', 72, '#FFFFFF', { shadow: '#3B2A9C' })], chip: ['#FFE234', '#0B0630'],
    words: words('WISH MADE', 'STAR STILL FALLING', 'WISH GRANTED', 'JUST A SATELLITE'), tagline: () => 'WHEN YOU WISH UPON A PARLAY.' }),
  design('treasure', { colors: ['#1E1206', '#2B1A09', '#38220C', '#D9BE8A', '#FFD75A'], frame: ring('#7A3E12', '#FFD75A', '#FFF1B0'),
    pay: ['#FFD75A', '#1E1206'], backdrop: BG.map, art: ART.chest,
    lines: [spaced('X MARKS', 24, '#FFD75A', 10), line('THE SPOT', 56, '#FFFFFF', { shadow: '#2E1406' })], chip: ['#B3141A', '#FFFFFF'],
    words: words('MAP IN HAND', 'STILL DIGGING', 'TREASURE FOUND', 'FOOL’S GOLD'), tagline: () => 'BURIED DEEP. WORTH THE DIG.' }),
  design('buzzer-beater', { colors: ['#170A04', '#241006', '#311608', '#E0B08A', '#E1132B'], frame: ring('#7A0A14', '#E1132B', '#FFFFFF'),
    pay: ['#E1132B', '#FFFFFF'], backdrop: BG.buzzer, art: ART.basketball,
    lines: [spaced('HALF COURT', 22, '#E1132B', 8), line('HEAVE', 64, '#FFFFFF', { shadow: '#3B1405' })], chip: ['#E1132B', '#FFFFFF'],
    words: words('INBOUNDING', 'BALL IN THE AIR', 'NOTHING BUT NET', 'OFF THE BACK IRON'), tagline: () => 'FROM THE LOGO AT THE BUZZER.' }),
  design('luck-of-the-irish', { colors: ['#05200D', '#082E13', '#0B3B19', '#9CD4A8', '#FFD75A'], frame: ring('#1E7A3A', '#FFD75A', '#FFFFFF'),
    pay: ['linear-gradient(135deg, #2BB24C 0%, #7BE08F 50%, #2BB24C 100%)', '#05200D'], backdrop: BG.irish, art: ART.potOfGold,
    lines: [spaced('LUCK OF THE', 22, '#FFD75A', 8), line('IRISH', 66, '#FFFFFF', { shadow: '#05200D' })], chip: ['#2BB24C', '#FFFFFF'],
    words: words('CHASING THE RAINBOW', 'FOLLOWING THE RAINBOW', 'POT OF GOLD', 'LEPRECHAUN GOT IT'), tagline: () => 'FOUR LEAVES. TWELVE LEGS.' }),
  design('unicorn', { colors: ['#160A30', '#211045', '#2B1558', '#C9B3F0', '#FF4FA3'], frame: 'linear-gradient(90deg, #FF4FA3 0%, #FFB020 20%, #FFE234 40%, #2BD47D 60%, #5EC8FF 80%, #9B6CFF 100%)',
    pay: ['linear-gradient(90deg, #FF4FA3 0%, #9B6CFF 50%, #5EC8FF 100%)', '#FFFFFF'], backdrop: BG.rainbow, art: ART.unicorn,
    lines: [spaced('UNICORN', 26, '#FF4FA3', 10), line('HUNTER', 60, '#FFFFFF', { shadow: '#4B2E83' })], chip: ['#FF4FA3', '#FFFFFF'],
    words: words('ON THE HUNT', 'UNICORN SPOTTED', 'CAUGHT ONE', 'IT WAS A HORSE'), tagline: () => 'THEY SAY IT DOESN’T EXIST.' }),
  design('scratch-off', { colors: ['#06262D', '#0A343D', '#0E424D', '#9CCFD6', '#FFD75A'], frame: ring('#8A929F', '#E9ECF2', '#FFFFFF'),
    pay: ['linear-gradient(135deg, #8A929F 0%, #E9ECF2 50%, #8A929F 100%)', '#06262D'], backdrop: BG.scratch, art: ART.scratch,
    lines: [spaced('SCRATCH', 26, '#FFD75A', 10), line('& WIN', 64, '#FFFFFF', { shadow: '#E1132B' })], chip: ['#FFD75A', '#06262D'],
    words: words('COIN OUT', 'STILL SCRATCHING', 'MATCH 3. WINNER', 'NOT A WINNER'), tagline: () => 'EVERY TICKET COULD BE THE ONE.' }),
];


module.exports = { HUNTER_DESIGNS: DESIGNS };
