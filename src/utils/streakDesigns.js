/**
 * Streak bet slip designs and the rule for which one a slip gets.
 *
 * Each pool is shuffled per bettor and per streak, then walked one step for every
 * extra win or loss. A slip therefore keeps its design for life, and the next
 * result always brings up a different one.
 */
const { BACKDROPS: BG, ART, STRIPES, SCALLOP } = require('./streakArt');

const CLOWN_AT = 3;
const HEATER_AT = 3;
const NUCLEAR_AT = 5;

// One title line in the header
const line = (text, size, color, extra = {}) => ({ text, size, color, ...extra });
const spaced = (text, size, color, spacing) => ({ text, size, color, spacing, upright: true, shadow: null });

// colors: [card, odds box, wager box, muted text, accent]
function design(id, spec) {
  const [bg, statA, statB, muted, accent] = spec.colors;
  return { id, ...spec, bg, statA, statB, muted, accent };
}

const words = (open, live, win, loss) => ({ open, live, win, loss });
const ring = (a, b, c) => `linear-gradient(135deg, ${a} 0%, ${b} 35%, ${c} 50%, ${b} 65%, ${a} 100%)`;

const CLOWN = [
  design('big-top', {
    colors: ['#1A0B10', '#241017', '#2E141D', '#C79A9F', '#FFD97A'], frame: ring('#8E1219', '#E3202E', '#FFD97A'),
    pay: ['#F5E9CF', '#8E1219'], backdrop: BG.bigTop, art: ART.clownFace, artLeft: true, edge: SCALLOP,
    lines: [line('THE BIG TOP', 50, '#FFF4DC')], chip: ['#E3202E', '#FFFFFF'],
    words: words('NOW PERFORMING', 'SHOW IN PROGRESS', 'STANDING OVATION', 'ENCORE!'),
    tagline: (n) => `${n} STRAIGHT L’S. WHAT A SHOW.`,
  }),
  design('certified-clown', {
    colors: ['#150A29', '#1F103B', '#281549', '#B7A2E0', '#FFD400'],
    frame: 'linear-gradient(90deg, #E3202E 0%, #FF8C1A 20%, #FFD400 40%, #2BB24C 60%, #1E7FE0 80%, #7B3FC4 100%)',
    pay: ['#FFD400', '#1F103B'], backdrop: BG.dots, art: ART.clownFace,
    lines: [spaced('CERTIFIED', 22, '#FFD400', 10), line('CLOWN', 66, '#FFFFFF', { spacing: 4, shadow: '#E3202E' })], chip: ['#E3202E', '#FFFFFF'],
    words: words('HONK HONK', 'CIRCUS IS LIVE', 'NOT A CLOWN?', 'STILL A CLOWN'),
    tagline: (n) => `CLOWNIN’ SINCE ${n} BETS AGO`,
  }),
  design('fade-alert', {
    colors: ['#101010', '#181818', '#202020', '#9C9C9C', '#FFD400'], frame: ring('#B89900', '#FFD400', '#FFEE7A'),
    pay: ['#FFD400', '#111111'], backdrop: BG.hazardPanel, art: ART.clownFace, artLeft: true, stripes: STRIPES,
    lines: [line('FADE ALERT', 52, '#FFD400')], chip: ['#FFD400', '#111111'],
    words: words('TAIL AT YOUR OWN RISK', 'WATCH FROM A DISTANCE', 'EVEN A CLOWN HITS', 'YOU WERE WARNED'),
    tagline: (n) => `${n} LOSSES RUNNING. FADE ACCORDINGLY.`,
  }),
  design('birthday-clown', {
    colors: ['#0D1830', '#13223F', '#192C50', '#9DB4DA', '#FFD400'], frame: 'linear-gradient(135deg, #FF4FA3 0%, #FFD400 35%, #2BB24C 65%, #1E7FE0 100%)',
    pay: ['#E3202E', '#FFFFFF'], backdrop: BG.party, art: ART.balloons,
    lines: [line((name) => name, 36, '#FFFFFF'), line('THE CLOWN', 44, '#FFD400')], chip: ['#FFD400', '#241337'],
    words: words('WATCH THIS TRICK', 'MID-TRICK', 'TA-DAAA!', 'PIE IN THE FACE'),
    tagline: () => 'AVAILABLE FOR PARTIES. BROKE.',
  }),
];

const HEATER = [
  design('hot-fire', {
    colors: ['#140703', '#1F0C05', '#2A1107', '#D69C7E', '#FFC400'], frame: ring('#B3140A', '#FF5A00', '#FFD400'),
    pay: ['#FF7A00', '#1A0600'], backdrop: BG.hotFire, art: ART.mic,
    lines: [line('I SPIT', 32, '#FFFFFF'), line('HOT FIRE', 58, '#FFD400')], chip: ['#000000', '#FFFFFF'],
    words: words('DYLAN DYLAN DYLAN', 'SPITTIN’ LIVE', 'HOT FIRE!', 'MIC CUT OFF'),
    tagline: (n) => `${n} STRAIGHT. MAKING THE BANDS.`,
  }),
  design('certified-heater', {
    colors: ['#17060A', '#220A10', '#2D0E16', '#D79AA6', '#FF8A3D'], frame: 'linear-gradient(180deg, #FFD400 0%, #FF7A00 45%, #E3202E 100%)',
    pay: ['#E3202E', '#FFFFFF'], backdrop: BG.heater, art: ART.thermometer,
    lines: [spaced('CERTIFIED', 22, '#FFD400', 10), line('HEATER', 66, '#FFFFFF', { shadow: '#5A040B' })], chip: ['#FFD400', '#3A0508'],
    words: words('TOO HOT TO FADE', 'COOKING LIVE', 'STILL COOKING', 'COOLED OFF'),
    tagline: (n) => `${n} WINS IN A ROW. TAIL NOW.`,
  }),
  design('on-fire', {
    colors: ['#0A0620', '#140D33', '#1B1243', '#A79BE0', '#4DE8FF'], frame: 'linear-gradient(135deg, #4DE8FF 0%, #7B3FF2 35%, #FF3EA5 65%, #FFC400 100%)',
    pay: ['#4DE8FF', '#0A0620'], backdrop: BG.pixels, centered: true,
    lines: [line((name) => `${name} IS`, 28, '#4DE8FF'), line('ON FIRE', 66, '#FFFFFF', { shadow: '#C4121A' })], chip: ['#000000', '#FFC400'],
    words: words('HEATING UP', 'CAN’T BE STOPPED', 'BOOMSHAKALAKA', 'GAME OVER'),
    tagline: (n) => `COMBO x${n}`,
  }),
  design('money-printer', {
    colors: ['#06140B', '#0A1F12', '#0E2A18', '#8FC3A0', '#5CFF9A'], frame: ring('#0B5E2A', '#2BE07A', '#D8FFE6'),
    pay: ['#2BE07A', '#04200E'], backdrop: BG.cash, centered: true,
    lines: [line('MONEY', 38, '#FFFFFF'), line('PRINTER', 62, '#2BE07A')], chip: ['#FFFFFF', '#04200E'],
    words: words('PRINTER IS ON', 'PRINTING NOW', 'CHA-CHING', 'OUT OF INK'),
    tagline: (n) => `${n} STRAIGHT. THE BOOK IS SWEATING.`,
  }),
];

const NUCLEAR = [
  design('meltdown', {
    colors: ['#0C1002', '#151B04', '#1D2606', '#A9BD6B', '#E8FF00'], frame: ring('#5A6B00', '#E8FF00', '#FFFFC0'),
    pay: ['#E8FF00', '#111500'], backdrop: BG.meltdown, art: ART.radioactive,
    lines: [line('NUCLEAR', 56, '#E8FF00'), line('MELTDOWN', 42, '#FFFFFF')], chip: ['#E8FF00', '#111500'],
    words: words('CORE MELTDOWN', 'REACTOR CRITICAL', 'TOTAL FALLOUT', 'REACTOR OFFLINE'),
    tagline: (n) => `${n} STRAIGHT. EVACUATE THE SPORTSBOOK.`,
  }),
  design('nuclear-fire', {
    colors: ['#180600', '#260B02', '#341003', '#E0A080', '#FFD400'], frame: 'linear-gradient(135deg, #FFFFFF 0%, #FFD400 30%, #FF3A00 60%, #7A0000 100%)',
    pay: ['#FFD400', '#1A0600'], backdrop: BG.blast, art: ART.mushroom,
    lines: [line('I SPIT', 32, '#FFFFFF'), line('NUCLEAR FIRE', 48, '#FFD400')], chip: ['#000000', '#FFFFFF'],
    words: words('DYLAN DYLAN DYLAN', 'SPITTIN’ PLUTONIUM', 'HOTTEST FIRE ALIVE', 'MIC MELTED'),
    tagline: (n) => `${n} STRAIGHT. HOTTEST FIRE ALIVE.`,
  }),
  design('defcon', {
    colors: ['#0E0203', '#180406', '#220609', '#C98A90', '#FF4652'], frame: ring('#5A0006', '#FF2B36', '#FF8A90'),
    pay: ['#FF2B36', '#FFFFFF'], backdrop: BG.scanlines, art: ART.radar,
    lines: [line('DEFCON 1', 64, '#FF4652'), spaced('WARHEAD INBOUND', 18, '#FFFFFF', 6)], chip: ['#FF2B36', '#FFFFFF'],
    words: words('LAUNCH AUTHORIZED', 'MISSILE IN FLIGHT', 'DIRECT HIT', 'MISSION ABORTED'),
    tagline: (n) => `${n} STRAIGHT. THIS IS NOT A DRILL.`,
  }),
  design('god-mode', {
    colors: ['#0B0A1E', '#14123A', '#1B184A', '#B4B0E8', '#FFF3A0'],
    frame: 'linear-gradient(135deg, #FFFFFF 0%, #FFE98A 25%, #B9A8FF 55%, #8FF0FF 80%, #FFFFFF 100%)',
    pay: ['#FFF3A0', '#14123A'], backdrop: BG.heaven, art: ART.bolt,
    lines: [line('GOD MODE', 62, '#FFFFFF', { shadow: '#6A55E0' }), spaced('UNLOCKED', 24, '#FFF3A0', 9)], chip: ['#FFFFFF', '#241E63'],
    words: words('CANNOT LOSE', 'ASCENDING', 'DIVINE', 'MORTAL AGAIN'),
    tagline: (n) => `${n} STRAIGHT. TOUCHED BY SOMETHING.`,
  }),
];

const goldPay = ['linear-gradient(135deg, #D9A92E 0%, #FFF0B0 50%, #E5B83B 100%)', '#1B1200'];

const KING_HEATER = [
  design('throne-on-fire', {
    colors: ['#100702', '#1C0D03', '#281305', '#C99A58', '#FFD75A'], frame: ring('#8A6514', '#FFD75A', '#FF5A00'),
    pay: goldPay, backdrop: BG.throne, art: ART.fireCrown,
    lines: [line('THE KING', 36, '#FFFFFF'), line('ON FIRE', 60, '#FFD75A')], chip: ['#000000', '#FFD75A'],
    words: words('THE KING IS COOKING', 'THRONE ABLAZE', 'LONG LIVE THE KING', 'THE FIRE DIED'),
    tagline: () => 'LONG LIVE THE HEATER',
  }),
  design('royal-blaze', {
    colors: ['#030819', '#071030', '#0B1843', '#8FA8E0', '#FFD75A'], frame: ring('#8A6514', '#D9A92E', '#FFF0B0'),
    pay: goldPay, backdrop: BG.blueFire, art: ART.blueCrown,
    lines: [line('ROYAL', 36, '#FFFFFF'), line('BLAZE', 64, '#FFD75A')], chip: ['#000000', '#FFD75A'],
    words: words('BOW DOWN', 'BURNING BLUE', 'KNEEL', 'FLAME OUT'),
    tagline: () => 'ONLY ROYALTY BURNS BLUE',
  }),
  design('midas-touch', {
    colors: ['#161003', '#221904', '#2E2206', '#C4A75C', '#FFE98A'], frame: 'linear-gradient(135deg, #FFF8D0 0%, #E5B83B 30%, #FFF0B0 55%, #A87A18 100%)',
    pay: ['#FFF8D0', '#4A3300'], backdrop: BG.gold, art: ART.midasCrown,
    lines: [line('MIDAS', 60, '#FFFFFF', { shadow: '#6B4A00' }), line('TOUCH', 42, '#2A1C00', { shadow: '#FFF0B0' })], chip: ['#2A1C00', '#FFE98A'],
    words: words('SOLID GOLD', 'TURNING TO GOLD', 'ALL GOLD', 'FOOL’S GOLD'),
    tagline: () => 'EVERYTHING HE TOUCHES CASHES',
  }),
];

const KING_NUCLEAR = [
  design('royal-warhead', {
    colors: ['#140D00', '#221700', '#2E2000', '#C9A855', '#FFD75A'], frame: 'linear-gradient(135deg, #FFFFFF 0%, #FFD75A 30%, #A87A18 60%, #FFF0B0 100%)',
    pay: goldPay, backdrop: BG.goldBlast, art: ART.goldMushroom,
    lines: [line('ROYAL', 36, '#FFFFFF'), line('WARHEAD', 58, '#FFD75A')], chip: ['#FFD75A', '#1B1200'],
    words: words('BY ROYAL DECREE', 'INCOMING, PEASANTS', 'KINGDOM CONQUERED', 'DUD'),
    tagline: (n) => `${n} STRAIGHT. THE CROWN GOES NUCLEAR.`,
  }),
  design('kings-wrath', {
    colors: ['#0E0724', '#180D3A', '#21124C', '#AE9BE0', '#FFD75A'], frame: ring('#4A22A8', '#FFD75A', '#FFF8D0'),
    pay: goldPay, backdrop: BG.storm, art: ART.stormCrown,
    lines: [line('THE KING’S', 36, '#FFFFFF'), line('WRATH', 64, '#FFD75A', { shadow: '#4A22A8' })], chip: ['#FFFFFF', '#21124C'],
    words: words('NO MERCY', 'THE SKY IS ANGRY', 'ALL WILL KNEEL', 'MERCY GRANTED'),
    tagline: (n) => `${n} STRAIGHT. FEAR THE CROWN.`,
  }),
  design('emperor-of-the-universe', {
    colors: ['#07040F', '#120B22', '#1A1030', '#B8A6C9', '#FFD75A'],
    frame: 'linear-gradient(135deg, #FFD75A 0%, #FF3EA5 30%, #4DE8FF 65%, #FFD75A 100%)',
    pay: goldPay, backdrop: BG.cosmos, art: ART.fireCrown,
    lines: [line('EMPEROR', 52, '#FFD75A', { shadow: '#7B3FF2' }), spaced('OF THE UNIVERSE', 18, '#FFFFFF', 4)], chip: ['#FFD75A', '#120B22'],
    words: words('BEYOND ROYALTY', 'CONQUERING GALAXIES', 'UNIVERSE OWNED', 'BACK TO EARTH'),
    tagline: (n) => `${n} STRAIGHT. ONE PLANET WASN’T ENOUGH.`,
  }),
];

const rockPay = ['linear-gradient(135deg, #CFCBBB 0%, #FFFFFF 50%, #DBD7C8 100%)', '#15171C'];

const CRACK_HEATER = [
  design('stove-on-high', {
    colors: ['#040A14', '#08121F', '#0C1B2E', '#8BA3C7', '#8FF0FF'], frame: ring('#0A3A8C', '#1E7FE0', '#8FF0FF'),
    pay: ['#8FF0FF', '#04101F'], backdrop: BG.stove, art: ART.burner,
    lines: [line('STOVE', 40, '#FFFFFF'), line('ON HIGH', 60, '#8FF0FF')], chip: ['#E9E6DA', '#15171C'],
    words: words('COOKIN’ WITH GAS', 'BOILING OVER', 'WELL DONE', 'PILOT LIGHT OUT'),
    tagline: () => 'DO NOT LEAVE UNATTENDED',
  }),
  design('hot-rocks', {
    colors: ['#140603', '#200A04', '#2C0F06', '#D69C7E', '#FFB347'], frame: 'linear-gradient(135deg, #8E8A7C 0%, #FFFFFF 25%, #FF7A00 55%, #B3140A 100%)',
    pay: rockPay, backdrop: BG.throne, art: ART.rocks, artLeft: true,
    lines: [line('HOT ROCKS', 56, '#FFFFFF')], chip: ['#000000', '#FFFFFF'],
    words: words('FRESH OUT THE POT', 'STILL SIZZLING', 'CERTIFIED PURE', 'WENT COLD'),
    tagline: () => 'CAUTION: PRODUCT IS HOT',
  }),
  design('super-batch', {
    colors: ['#10061C', '#190A2C', '#220E3C', '#B99AD8', '#E9E6DA'], frame: ring('#7B3FF2', '#FF3EA5', '#FFFFFF'),
    pay: ['#E9E6DA', '#190A2C'], backdrop: BG.superBatch, art: ART.rocks, artLeft: true,
    lines: [line('SUPER', 36, '#E9E6DA'), line('BATCH', 64, '#FFFFFF', { shadow: '#FF3EA5' })], chip: ['#E9E6DA', '#190A2C'],
    words: words('100% UNCUT', 'FLYING OFF THE SHELF', 'SOLD OUT', 'BAD BATCH'),
    tagline: () => 'Y’ALL GOT ANY MORE OF THEM WINS?',
  }),
];

const CRACK_NUCLEAR = [
  design('atomic-rock', {
    colors: ['#04150F', '#082118', '#0C2D21', '#8CC9B5', '#5EEAD4'], frame: ring('#0F766E', '#5EEAD4', '#FFFFFF'),
    pay: rockPay, backdrop: BG.atomic, art: ART.atomMushroom, artLeft: true,
    lines: [line('ATOMIC', 54, '#FFFFFF'), line('ROCK', 58, '#5EEAD4')], chip: ['#5EEAD4', '#04150F'],
    words: words('SPLITTING THE ROCK', 'CHAIN REACTION', 'MUSHROOM CLOUD', 'FIZZLED'),
    tagline: (n) => `${n} STRAIGHT. WEAPONS GRADE.`,
  }),
  design('kitchen-explosion', {
    colors: ['#170803', '#251005', '#331607', '#E0AB85', '#FFD400'], frame: 'linear-gradient(135deg, #FFD400 0%, #FF5A00 40%, #FFFFFF 55%, #FF5A00 70%, #FFD400 100%)',
    pay: ['#FFD400', '#1A0600'], backdrop: BG.explosion, art: ART.rocks, artLeft: true,
    lines: [line('KITCHEN', 46, '#FFFFFF'), line('EXPLODED', 50, '#FFD400')], chip: ['#000000', '#FFD400'],
    words: words('EVERYBODY OUT', 'STILL BLOWING UP', 'WHOLE BLOCK HEARD IT', 'SMOKE CLEARED'),
    tagline: (n) => `${n} STRAIGHT. THE POT COULDN’T TAKE IT.`,
  }),
  design('moon-rocks', {
    colors: ['#070B1C', '#0D1430', '#131C42', '#9AA8D8', '#E9E6DA'], frame: ring('#3A4A8C', '#E9E6DA', '#FFFFFF'),
    pay: rockPay, backdrop: BG.moon, art: ART.rocks, artLeft: true,
    lines: [line('MOON', 56, '#FFFFFF', { shadow: '#3A4A8C' }), line('ROCKS', 56, '#E9E6DA', { shadow: '#3A4A8C' })], chip: ['#E9E6DA', '#0D1430'],
    words: words('LIFTOFF', 'IN ORBIT', 'ONE GIANT LEAP', 'CRASH LANDING'),
    tagline: (n) => `${n} STRAIGHT. OUT OF THIS WORLD.`,
  }),
];

// Members holding the Parlay Hunter role post big long-odds parlays. Every parlay of theirs gets this slip;
// their single bets use the normal card, and they never get a streak slip.
const { isHunter } = require('../services/parlayHunters');
const { HUNTER_DESIGNS } = require('./hunterDesigns');
const MUSH = require('./mushDesigns');

const POWER_PARLAY = design('power-parlay', {
  colors: ['#060F33', '#0A1A4F', '#0E2268', '#9FB2E8', '#FF3B4E'],
  frame: 'linear-gradient(135deg, #E1132B 0%, #FFFFFF 30%, #1D3FBF 55%, #FFFFFF 75%, #E1132B 100%)',
  pay: ['linear-gradient(135deg, #E1132B 0%, #FF5566 50%, #E1132B 100%)', '#FFFFFF'], backdrop: BG.powerball, art: ART.powerBalls,
  lines: [line('POWER', 52, '#FFFFFF', { shadow: '#E1132B' }), line('PARLAY', 56, '#FFFFFF', { shadow: '#E1132B' })], chip: ['#E1132B', '#FFFFFF'],
  words: words('NUMBERS PICKED', 'BALLS DRAWING', 'WINNER WINNER', 'NO MATCH'),
  tagline: () => 'LONG ODDS. BIGGER DREAMS.',
});

const POOLS = {
  clown: CLOWN, heater: HEATER, nuclear: NUCLEAR,
  kingHeater: KING_HEATER, kingNuclear: KING_NUCLEAR,
  crackHeater: CRACK_HEATER, crackNuclear: CRACK_NUCLEAR,
};

// Same text always gives the same order
function shuffled(items, text) {
  let state = 2166136261;
  for (const ch of text) state = Math.imul(state ^ ch.charCodeAt(0), 16777619) >>> 0;
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((state / 4294967296) * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * @param {Object} bet - needs discord_id, win_streak, loss_streak, streak_seed, month_net
 * @param {string} [owner] - 'king' or 'crack' for the members with their own designs
 * @returns {Object|null} { design, count } or null when the bettor isn't on a streak
 */
function pickStreakDesign(bet, owner) {
  // SGT. MUSH always gets his own slips: long shots over +400, else regular or streak. Never the clown.
  if (String(bet.discord_id) === MUSH.MUSH_DISCORD_ID) {
    const wins = bet.win_streak || 0;
    if (bet.bet_type === 'parlay' && bet.parlay_legs?.length && Number(bet.odds_american) > MUSH.LONGSHOT_ABOVE) {
      return { design: shuffled(MUSH.MUSH_LONGSHOTS, `${bet.slip_number || bet.id || ''}`)[0], count: 0 };
    }
    if (wins >= NUCLEAR_AT) return { design: MUSH.MUSH_NUCLEAR, count: wins };
    if (wins >= HEATER_AT) return { design: MUSH.MUSH_HEATER, count: wins };
    return { design: MUSH.MUSH_REGULAR, count: 0 };
  }

  if (isHunter(bet.discord_id)) {
    if (bet.bet_type !== 'parlay' || !bet.parlay_legs?.length) return null;
    // One of the ten long-odds designs at random, fixed by the slip so it never changes
    return { design: shuffled(HUNTER_DESIGNS, `${bet.slip_number || bet.id || ''}`)[0], count: 0 };
  }

  const wins = bet.win_streak || 0;
  const losses = bet.loss_streak || 0;

  let name;
  let threshold;
  if (wins >= NUCLEAR_AT) [name, threshold] = ['Nuclear', NUCLEAR_AT];
  else if (wins >= HEATER_AT) [name, threshold] = ['Heater', HEATER_AT];
  // The King and tbiggums are never clowned
  // Anyone in plus money on the month is spared too
  else if (losses >= CLOWN_AT && !owner && !(bet.month_net > 0)) [name, threshold] = ['clown', CLOWN_AT];
  else return null;

  const count = wins || losses;
  const key = name === 'clown' ? 'clown' : owner ? `${owner}${name}` : name.toLowerCase();
  const order = shuffled(POOLS[key], `${bet.discord_id}:${bet.streak_seed || ''}:${key}`);
  return { design: order[(count - threshold) % order.length], count };
}

module.exports = { pickStreakDesign, POWER_PARLAY, HUNTER_DESIGNS, POOLS, CLOWN_AT, HEATER_AT, NUCLEAR_AT };
