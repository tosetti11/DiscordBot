// Will the bot update and grade this bet on its own?
// Mirrors the pollers in src/index.js and resolveResult() in services/espn.js,
// so update this if those rules change.
const { ESPN_SUPPORTED, parsePropDescription, readSpecialProp } = require('../services/espn');

const SCORE_ONLY_TYPES = ['moneyline', 'nrfi', 'yrfi', 'double_chance', 'draw_no_bet', 'mlb_live'];
const LINE_TYPES = ['spread', 'total', 'team_total'];

/**
 * @param {Object} item - A single bet or a parlay leg
 * @returns {'auto'|'searching'|'manual'}
 */
function trackingStatus(item) {
  if (item.bet_category === 'futures') return 'manual';

  // 2-ball / 3-ball are graded from player names (no game ID), and need a hole or a round
  if (['2ball', '3ball'].includes(item.wager_type)) {
    return item.match_player_a && (item.golf_hole || item.golf_round) ? 'auto' : 'manual';
  }

  const type = item.wager_type;
  // A team defense, two players together, or part of a game has its own rules
  const special = type === 'prop' && readSpecialProp({ playerName: item.player_name, propDescription: item.prop_description, sport: item.sport, period: item.period });
  const isProp = type === 'prop' && !!item.player_name && (special ? !!special.parsed : !!parsePropDescription(item.prop_description, item.sport, item.player_name));

  let gradable = SCORE_ONLY_TYPES.includes(type) || isProp;
  if (LINE_TYPES.includes(type)) gradable = item.spread_value != null;
  if (type === 'homerun') gradable = item.spread_value != null || /^(yes|no)\b/i.test(item.pick || '');
  // Golf has no teams, so only round-score props can be graded
  if (item.sport === 'golf_pga') gradable = isProp;
  // ESPN doesn't report how a fight ended
  if (item.fight_method && ['ufc', 'mma', 'boxing'].includes(item.sport)) gradable = false;

  if (!gradable) return 'manual';
  if (item.espn_game_id) return 'auto';
  // The retry poller keeps looking for a game in supported sports
  return ESPN_SUPPORTED.has(item.sport) ? 'searching' : 'manual';
}

module.exports = { trackingStatus };
