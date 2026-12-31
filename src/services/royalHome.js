// The Royal Robot on the app's Home page: its daily parlay (ai_picks, pick_type robo_royal) shaped like a
// member's ticket, so Home draws it with the same scoreboards, plus its record at 1 unit a pick.

// Royal Robot's sport names → the ESPN service's
const ESPN_SPORT = { soccer_epl: 'epl', soccer_laliga: 'la_liga', soccer_ucl: 'ucl', soccer_mls: 'mls' };
const espnSport = (sport) => ESPN_SPORT[sport] || sport;

function legsOf(pick) {
  try { return JSON.parse(pick.prop_description).legs || []; } catch { return []; }
}

const payout = (odds) => (odds > 0 ? odds / 100 : 100 / Math.abs(odds || 100));
const signed = (n) => `${n > 0 ? '+' : ''}${n}`;
// pick_date is the Eastern day the pick was made
const dayLabel = (ymd) => new Date(`${ymd}T17:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One pick as a Home ticket. mine = the viewer's own tail or fade row, if any. */
function ticket(p, mine = null) {
  const legs = legsOf(p);
  const crowd = [p.tail_count && `${p.tail_count} tailing`, p.fade_count && `${p.fade_count} fading`].filter(Boolean).join(', ');
  const you = mine && `You ${mine.action === 'fade' ? 'faded' : 'tailed'}${mine.units ? ` ${mine.units}u` : ''}`;
  return {
    id: p.id, robot: true, betType: 'parlay',
    title: `${dayLabel(p.pick_date)} · ${legs.map(l => l.team).join(' + ')}`,
    pick: p.pick, oddsAmerican: p.odds_american, units: 1,
    status: p.status === 'pending' ? 'open' : p.status,
    createdAt: p.created_at, displayName: 'Royal Robot',
    foot: ['Royal Robot', crowd, you].filter(Boolean).join(' · '),
    legs: legs.map((l, i) => ({
      id: `${p.id}:${i}`, pick: `${l.team} ML ${signed(l.odds)}`, wagerType: 'moneyline',
      sport: espnSport(l.sport), espnGameId: l.gameId ? String(l.gameId) : null, eventStartTime: l.start,
      // Home reads teamA as the home team and teamB as the away team
      teamA: l.side === 'home' ? l.team : l.opponent,
      teamB: l.side === 'home' ? l.opponent : l.team,
      status: l.result || 'open',
    })),
  };
}

/** Wins, losses, pushes and units at 1 unit a pick, the same count the Discord card uses */
function tally(picks) {
  const r = { wins: 0, losses: 0, pushes: 0, units: 0 };
  for (const p of picks) {
    if (p.status === 'win') { r.wins++; r.units += payout(p.odds_american); }
    else if (p.status === 'loss') { r.losses++; r.units -= 1; }
    else if (p.status === 'push') r.pushes++;
  }
  r.units = Math.round(r.units * 100) / 100;
  return r;
}

/**
 * Everything the Home tab needs. picks: posted Royal Robot rows, newest first. tails: the viewer's rows.
 * Shows the open picks and the last `recent` results.
 */
function summary(picks, tails = [], { recent = 8, now = new Date() } = {}) {
  const open = picks.filter(p => p.status === 'pending');
  const closed = picks.filter(p => p.status !== 'pending');
  const graded = closed.filter(p => ['win', 'loss', 'push'].includes(p.status));
  const decided = graded.filter(p => p.status !== 'push');
  let streak = 0;
  for (const p of decided) { if (p.status !== decided[0].status) break; streak++; }
  const month = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7);
  return {
    picks: [...open, ...closed.slice(0, recent)].map(p => ticket(p, tails.find(t => t.pick_id === p.id))),
    record: { ...tally(graded), streak: decided.length && decided[0].status === 'loss' ? -streak : streak, since: picks.length ? picks[picks.length - 1].pick_date : null },
    month: tally(graded.filter(p => String(p.pick_date).startsWith(month))),
  };
}

module.exports = { ticket, summary, tally, legsOf, espnSport };
