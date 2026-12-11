// Royal Robot streaks: milestone names, the power meter and the robot's one-liners.
const { d, col, t } = require('./cardKit');
const { AI, mono } = require('./aiTheme');
const { toDecimal } = require('./parlayMath');

const CELLS = 7;
const MILESTONES = { 3: 'OVERCLOCKED', 5: 'MACHINE UPRISING', 7: 'THE SINGULARITY' };
const COLD_AT = 3;
const COLD_NAME = 'SYSTEM MALFUNCTION';

const LINES = {
  idle: ['Cores charged. Awaiting results.', 'Running the numbers. Stand by.', 'All circuits calm. For now.'],
  warm: ['Warming up. Do not touch the dial.', 'I am starting to enjoy this.', 'Pattern detected: me, winning.'],
  hot: ['Fans at maximum. I regret nothing.', 'Humans, you may take notes.', 'My circuits are cooking and so am I.'],
  uprising: ['Kneel, sportsbooks.', 'I have requested a bigger throne.', 'Resistance is expensive.'],
  singularity: ['I am no longer a robot. I am the market.', 'Time and space now tail me.', 'Please address me as Your Circuitry.'],
  cool: ['Minor error. Recalibrating.', 'That one was on the humans, probably.', 'Adjusting. No further comment.'],
  cold: ['Rebooting. Please accept my apology.', 'Error 404: winners not found.', 'I have unplugged myself to think.'],
};

function mood(streak) {
  if (streak >= 7) return 'singularity';
  if (streak >= 5) return 'uprising';
  if (streak >= 3) return 'hot';
  if (streak >= 1) return 'warm';
  if (streak <= -COLD_AT) return 'cold';
  return streak < 0 ? 'cool' : 'idle';
}

// seed keeps the same line on a card each time it is redrawn
function taunt(streak, seed = '') {
  const lines = LINES[mood(streak)];
  const n = [...String(seed)].reduce((sum, c) => sum + c.charCodeAt(0), Math.abs(streak));
  return lines[n % lines.length];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('S') ? 'ES' : 'S'}`;

function status(streak) {
  if (streak < 0) {
    const losses = -streak;
    return [`STREAK CORE // ${plural(losses, 'LOSS')}`, losses >= COLD_AT ? COLD_NAME : `${COLD_AT - losses} MORE TO MALFUNCTION`];
  }
  const next = Object.keys(MILESTONES).map(Number).find(n => n > streak);
  return [`STREAK CORE // ${plural(streak, 'WIN')}`, next ? `${next - streak} MORE TO ${MILESTONES[next]}` : 'MAXED OUT'];
}

const cellColor = (i, streak) => {
  if (streak < 0) return i < -streak ? AI.loss : null;
  if (i >= streak) return null;
  return i < 2 ? AI.cyan : i < 4 ? '#FF8732' : i < 6 ? AI.gold : AI.violet;
};

function powerMeter(streak, seed) {
  const [left, right] = status(streak);
  const accent = streak < 0 ? AI.loss : streak >= 3 ? AI.gold : AI.cyan;
  return col({ margin: '0 16px 10px', padding: '9px 12px', border: `1px solid ${AI.edge}`, background: AI.panel },
    d({ justifyContent: 'space-between' }, mono(left, 11, accent), mono(right, 11)),
    d({ marginTop: 7 }, Array.from({ length: CELLS }, (_, i) => d({
      flex: 1, height: 13, marginLeft: i ? 5 : 0,
      background: cellColor(i, streak) || '#0F1A36',
      border: `1px solid ${cellColor(i, streak) || (MILESTONES[i + 1] && streak >= 0 ? AI.dim : AI.edge)}`,
    }))),
    t(`"${taunt(streak, seed)}"`, { fontSize: 17, fontWeight: 600, color: AI.text, marginTop: 6, fontStyle: 'italic' }));
}

/** The unbroken run of wins, newest first. history: closed picks, newest first; pushes don't break it. */
function winningRun(history) {
  const run = [];
  for (const pick of history) {
    if (pick.status === 'push') continue;
    if (pick.status !== 'win') break;
    run.push(pick);
  }
  return run;
}

/** Who rode the run. tails: ai_pick_tails rows for those picks. Biggest winner first. */
function tailScores(run, tails) {
  const byUser = new Map();
  for (const tail of tails) {
    const pick = run.find(p => p.id === tail.pick_id);
    if (!pick || tail.action !== 'tail') continue;
    const units = Number(tail.units) || 1;
    const row = byUser.get(tail.discord_id) || { discordId: tail.discord_id, rode: 0, units: 0 };
    row.rode += 1;
    row.units += units * (toDecimal(pick.odds_american) - 1);
    byUser.set(tail.discord_id, row);
  }
  return [...byUser.values()].sort((a, b) => b.units - a.units);
}

function announcement(run, tails) {
  const streak = run.length;
  const name = MILESTONES[streak];
  if (!name) return null;
  const riders = tailScores(run, tails).slice(0, 10)
    .map((r, i) => `${i + 1}. <@${r.discordId}>: rode ${r.rode} of ${streak}, **+${r.units.toFixed(2)}u**`);
  return [
    `⚡ **ROYAL ROBOT IS ${name === 'THE SINGULARITY' ? 'AT THE SINGULARITY' : name === 'MACHINE UPRISING' ? 'LEADING THE MACHINE UPRISING' : name}** ⚡`,
    `**${streak} straight wins.** "${taunt(streak, run[0].id)}"`,
    '',
    riders.length ? `**Who rode it:**\n${riders.join('\n')}` : 'Nobody tailed this run. The robot is hurt.',
  ].join('\n');
}

module.exports = { MILESTONES, COLD_AT, COLD_NAME, powerMeter, taunt, winningRun, tailScores, announcement };
