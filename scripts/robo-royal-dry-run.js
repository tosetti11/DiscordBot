/**
 * Show what Robo Royal would pick right now from live ESPN odds. Nothing is
 * posted to Discord, saved to the database, or sent to OpenAI.
 *
 *   node scripts/robo-royal-dry-run.js [cardOutput.png]
 */
const fs = require('fs');
const { findParlay, writeReasoning, RULES } = require('../src/services/roboRoyal');
const { generateAiPickCardImage } = require('../src/utils/aiPickCardImage');

(async () => {
  const { parlay, considered, skipped } = await findParlay();

  console.log(`Eligible favorites (${RULES.legMin} to ${RULES.legMax}): ${considered.length}`);
  for (const l of considered) console.log(`  ${l.sport.padEnd(14)} ${l.teamFull} ${l.odds} vs ${l.opponent}`);
  console.log(`Skipped: ${skipped.length}`);
  for (const reason of skipped) console.log(`  ${reason}`);

  if (!parlay) {
    console.log('\nNo qualifying parlay right now, so nothing would be posted.');
    return;
  }
  const reasoning = await writeReasoning(parlay, null);
  console.log(`\nPick: ${parlay.legs.map(l => `${l.teamFull} ML (${l.odds})`).join(' + ')}`);
  console.log(`Parlay odds ${parlay.odds > 0 ? '+' : ''}${parlay.odds}, both hit about ${Math.round(parlay.chance * 100)}%`);

  if (process.argv[2]) {
    const pick = {
      pick_type: 'robo_royal', sport: parlay.legs[0].sport === parlay.legs[1].sport ? parlay.legs[0].sport : 'mixed',
      odds_american: parlay.odds, confidence: Math.round(parlay.chance * 100), market_implied_probability: parlay.chance * 100,
      prop_description: JSON.stringify({ legs: parlay.legs }), reasoning,
    };
    fs.writeFileSync(process.argv[2], await generateAiPickCardImage(pick, { wins: 0, losses: 0, pushes: 0 }, 0, 0));
    console.log(`Card written to ${process.argv[2]}`);
  }
})();
