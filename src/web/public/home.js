// Home: live scores across the top, one ticket in the big spot, the rest as short rows.
// look.js calls window.gkHome.draw(root, guildId, banner) whenever Home opens.
(function () {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); };
  const num = (n) => (n == null ? '–' : n > 0 ? `+${n}` : `${n}`);
  const CROWN = '<svg width="20" height="16" viewBox="0 0 64 50" fill="currentColor" aria-hidden="true"><path d="M4 12l15 13L32 4l13 21 15-13-6 30H10z"/><rect x="10" y="44" width="44" height="6" rx="2"/></svg>';
  const PERIODS = [['today', 'Today'], ['last24h', '24 hours'], ['week', 'Week'], ['month', 'Month']];
  const LIVE_MS = 30000, IDLE_MS = 300000, MAX_TRACKED = 40, RECENT_DAYS = 7, RECENT_MAX = 8, BOX_MAX = 4;

  let root, guildId, bets = [], kings = [], tails = [], full = {}, recent = [], live = {}, checked = {}, scope = null, picked = null, period = 'month', run = 0, timer = null, loaded = false;
  // The Royal Robot tab: the daily AI parlay, drawn like a ticket
  let robot = { picks: [], record: null, month: null, loaded: false };

  // ── What a bet is ──
  const isParlay = (b) => b.betType === 'parlay';
  const items = (b) => (isParlay(b) ? b.legs || [] : [b]);
  const isGolfMatch = (i) => ['2ball', '3ball'].includes(i.wagerType);
  const trackable = (b) => items(b).some(i => i.espnGameId || isGolfMatch(i));
  const payout = (b) => Number(b.units) * (b.oddsAmerican > 0 ? b.oddsAmerican / 100 : 100 / Math.abs(b.oddsAmerican || 100));
  const settled = (b) => b.status !== 'open';
  /** How a finished ticket ended: [kind, word, units won or lost] */
  function result(b) {
    if (b.status === 'win') return ['won', 'Won', `+${units(payout(b))}`];
    if (b.status === 'loss') return ['lost', 'Lost', `-${units(Number(b.units))}`];
    return ['wait', b.status === 'cashout' ? 'Cashed out' : 'Push', b.status === 'cashout' ? '' : '0u'];
  }
  const units = (n) => `${+n.toFixed(2)}u`;
  const dataFor = (b, i) => {
    const l = live[b.id];
    if (isParlay(b)) return l?.legs?.[i.id];
    return l?.matchPlay ? { matchPlay: l.matchPlay } : l?.bet;
  };
  const title = (b) => {
    if (b.robot) return b.title;
    if (isParlay(b)) return `${items(b).length}-leg parlay`;
    return b.playerName ? `${b.playerName} ${b.propDescription || ''}`.trim() : b.pick || b.propDescription || 'Bet';
  };

  // ── Scores ──
  const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9&]+/).filter(Boolean);
  function alike(name, team) {
    const full = words(`${team.name} ${team.shortName || ''} ${team.abbreviation}`);
    return words(name).filter(w => full.includes(w)).length;
  }
  /** 'home' or 'away' for the team this bet is on, or null when it can't be told for sure */
  function sideOf(i, g) {
    const pick = String(i.pick || '').toLowerCase();
    const team = [i.teamA, i.teamB].filter(Boolean).sort((a, b) => b.length - a.length).find(t => pick.startsWith(t.toLowerCase()));
    if (!team) return null;
    const other = team === i.teamA ? i.teamB : i.teamA;
    const asHome = alike(team, g.home) + alike(other, g.away), asAway = alike(team, g.away) + alike(other, g.home);
    return asHome === asAway ? null : asHome > asAway ? 'home' : 'away';
  }

  // What the player has to reach: 50 for "over 49.5"
  const target = (p) => (p.line == null ? null : p.direction === 'under' ? p.line : Math.floor(p.line) + 1);
  const fix = (n) => +Number(n).toFixed(1);

  function propStanding(p, over) {
    if (p.note || p.line == null) return ['wait', over ? 'Final' : 'Live'];
    const past = p.current > p.line;
    if (p.direction === 'under') {
      if (past) return ['bad', 'Over the line'];
      return over ? ['won', 'Won'] : ['good', `${fix(Math.floor(p.line) - p.current)} to spare`];
    }
    if (past) return ['won', 'Hit'];
    if (over) return ['lost', 'Missed'];
    return ['wait', /touchdown/i.test(p.stat) && target(p) === 1 ? 'Needs a TD' : `${fix(target(p) - p.current)} to go`];
  }

  /** Where one bet or leg stands: [kind, words]. Kinds: won, lost, good, bad, wait */
  function standing(i, d) {
    if (i.status === 'win') return ['won', 'Won'];
    if (i.status === 'loss') return ['lost', 'Lost'];
    if (i.status === 'push' || i.status === 'void') return ['wait', 'Push'];
    if (d?.matchPlay) {
      const m = d.matchPlay.matchStatus;
      if (!m) return ['wait', 'Later'];
      return m.label === 'AS' ? ['wait', 'All square'] : [m.ahead ? 'good' : 'bad', m.label];
    }
    if (!d || d.state === 'pre') return ['wait', 'Later'];
    const over = d.state === 'post';
    if (d.propTracker) return propStanding(d.propTracker, over);
    const unknown = ['wait', over ? 'Final' : 'Live'];
    if (i.playerName || (i.period && i.period !== 'full_game')) return unknown;
    if (i.wagerType !== 'moneyline' && /^(ufc|mma|tennis)/.test(i.sport || '')) return unknown; // the score isn't rounds or games

    const h = Number(d.home.score), a = Number(d.away.score);
    let margin, say;
    if (i.wagerType === 'moneyline' || i.wagerType === 'spread') {
      const side = sideOf(i, d), spread = i.wagerType === 'spread';
      const line = spread ? parseFloat(i.spreadValue ?? String(i.pick).match(/[+-]\d+(\.\d+)?$/)?.[0]) : 0;
      if (!side) return unknown;
      margin = (side === 'home' ? h - a : a - h) + line;
      say = ['Ahead', 'Behind', spread ? 'Even' : 'Tied'];
    } else if (i.wagerType === 'total' && i.overUnder) {
      const line = parseFloat(String(i.pick).match(/(\d+(\.\d+)?)\D*$/)?.[1]);
      if (i.overUnder === 'Over' && !over) {
        if (Number.isNaN(line)) return unknown;
        return h + a > line ? ['won', 'Hit'] : ['wait', `${Math.floor(line) + 1 - h - a} to go`];
      }
      margin = i.overUnder === 'Over' ? h + a - line : line - h - a;
      say = [`${Math.floor(margin)} to spare`, 'Over the line', 'On the line'];
    } else return unknown;
    if (Number.isNaN(margin)) return unknown;
    if (over) return margin > 0 ? ['won', 'Won'] : margin < 0 ? ['lost', 'Lost'] : ['wait', 'Push'];
    return margin > 0 ? ['good', say[0]] : margin < 0 ? ['bad', say[1]] : ['wait', say[2]];
  }
  function standOf(b, i) {
    const now = standing(i, dataFor(b, i));
    // Legs that never got graded because the ticket was already decided
    return settled(b) && now[1] === 'Later' ? ['wait', '–'] : now;
  }

  function when(g) {
    const d = new Date(g.startTime || '');
    if (Number.isNaN(d.getTime())) return g.detail || 'Later';
    const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${t}`;
  }
  function clock(g) {
    if (g.state === 'in') return `<span class="hm-live"><i></i>${e(g.detail || 'Live')}</span>`;
    if (g.state === 'post') return '<span class="hm-final">Final</span>';
    return `<span class="hm-when">${e(when(g))}</span>`;
  }
  function logo(team, size) {
    const safe = /^https:\/\/a\.espncdn\.com\//.test(team.logo || '');
    return `<span class="hm-logo" style="width:${size}px;height:${size}px">${safe ? `<img src="${e(team.logo)}" alt="">` : e(String(team.abbreviation || '?').slice(0, 4))}</span>`;
  }

  /** Games on a ticket, each with the bets riding on it. Bets with no game come back in `loose`. */
  function games(b) {
    const map = new Map(), loose = [], golf = [];
    for (const i of items(b)) {
      const d = dataFor(b, i);
      if (d?.matchPlay) { golf.push([i, d.matchPlay]); continue; }
      if (!i.espnGameId) { loose.push(i); continue; }
      if (!map.has(i.espnGameId)) {
        const blank = { state: settled(b) ? 'post' : 'pre', detail: i.eventStartTime || 'Later', away: { abbreviation: i.teamB || '', name: i.teamB }, home: { abbreviation: i.teamA || '', name: i.teamA } };
        map.set(i.espnGameId, { g: d || blank, on: [] });
      }
      map.get(i.espnGameId).on.push(i);
    }
    return { list: [...map.values()], loose, golf };
  }

  // ── Drawing ──
  function bigBoard(g, sport) {
    const ls = g.linescores || {}, count = Math.max(ls.home?.length || 0, ls.away?.length || 0);
    const started = g.state !== 'pre';
    // Baseball's nine innings don't fit beside the score on a phone
    const usual = /^(nfl|nba|wnba|ncaa_football)$/.test(sport) ? 4 : sport === 'nhl' ? 3 : 2;
    const cols = started && count && count <= 6 ? Math.max(count, usual) : 0;
    const range = Array.from({ length: cols }, (_, k) => k);
    const side = (t, row, lead) => `<div class="hm-team">${logo(t, 44)}<b class="hm-abbr">${e(t.abbreviation)}</b>${range.map(k => `<span class="hm-q">${row?.[k] ? e(row[k].displayValue ?? row[k].value ?? 0) : '-'}</span>`).join('')}<b class="hm-score ${lead ? 'on' : ''}">${started ? e(t.score) : ''}</b></div>`;
    return `<div class="hm-board"><div class="hm-top">${clock(g)}<span class="hm-gap"></span>${range.map(k => `<span class="hm-q">${k + 1}</span>`).join('')}<span class="hm-t">${started ? 'T' : ''}</span></div>
      ${side(g.away, ls.away, started && +g.away.score > +g.home.score)}${side(g.home, ls.home, started && +g.home.score > +g.away.score)}
      ${g.note && g.state === 'in' ? `<span class="hm-note">${e(g.note)}</span>` : ''}</div>`;
  }

  const teamLegs = (b, on) => on.filter(i => !i.playerName).map(i => {
    const [k, t] = standOf(b, i);
    return `<div class="hm-leg"><span>${e(i.pick || i.propDescription || 'Bet')}</span><b class="hm-${k}">${e(t)}</b></div>`;
  }).join('');
  const edge = (k) => (k === 'lost' || k === 'bad' ? 'is-lost' : k === 'won' ? 'is-won' : '');

  function smallBoard(b, { g, on }) {
    const started = g.state !== 'pre', legs = on.filter(i => !i.playerName);
    const kinds = legs.map(i => standOf(b, i)[0]);
    const sides = legs.map(i => (i.wagerType === 'total' ? null : sideOf(i, g)));
    const row = (t, s) => `<div class="hm-team">${logo(t, 28)}<b class="hm-abbr ${sides.includes(s) ? 'on' : ''}">${e(t.abbreviation)}</b><b class="hm-score ${sides.includes(s) ? 'on' : ''}">${started ? e(t.score) : ''}</b></div>`;
    return `<div class="hm-mini ${edge(kinds.includes('lost') ? 'lost' : kinds.includes('won') ? 'won' : '')}"><div class="hm-top">${clock(g)}</div>${row(g.away, 'away')}${row(g.home, 'home')}${teamLegs(b, on)}</div>`;
  }

  function prop(b, i, alone, g) {
    const p = dataFor(b, i)?.propTracker, [k, t] = standOf(b, i);
    // The game clock goes with the stats, since a game with only props on it gets no scoreboard in the ticket
    const time = g ? clock(g) : '';
    const counted = p && !p.note, goal = counted ? target(p) : null, now = counted ? fix(p.current) : '–';
    const part = goal ? Math.min(1, Math.max(0, p.current / goal)) : k === 'won' ? 1 : 0;
    const raw = p?.note ? p.note.charAt(0) + p.note.slice(1).toLowerCase() : p?.statLine ? p.statLine.replace(/\s*\|\s*/g, ' · ') : /\(/.test(p?.rawDisplay || '') ? 'No stats yet' : '';
    // Keep "33 YDS" together when the line wraps
    const stats = raw.split(' · ').map(x => e(x).replace(/ /g, p?.note ? ' ' : '&nbsp;')).join(' · ');
    const desc = e(i.propDescription || i.pick || ''), state = `<b class="hm-${k}">${e(t)}</b>`;
    if (alone) {
      return `<div class="hm-prop"><div class="hm-prop-top"><span><b class="hm-name">${e(i.playerName)}</b><small>${desc}</small></span><span class="hm-count"><b>${now}</b>${goal ? ` / ${goal}` : ''}</span></div>
        <div class="hm-bar"><i class="${edge(k)}" style="width:${Math.round(part * 100)}%"></i></div><div class="hm-prop-top"><small class="hm-prop-time">${time}${time && stats ? ' · ' : ''}${stats}</small>${state}</div></div>`;
    }
    const C = 2 * Math.PI * 34;
    return `<div class="hm-ring ${edge(k)}"><span class="hm-dial"><svg width="80" height="80" viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34"/>${part ? `<circle class="fill" cx="40" cy="40" r="34" stroke-dasharray="${(C * part).toFixed(1)} 300" transform="rotate(-90 40 40)"/>` : ''}</svg><span><b>${now}</b>${goal ? `<small>of ${goal}</small>` : ''}</span></span>
      <b class="hm-name">${e(i.playerName)}</b><small>${desc}</small>${time ? `<small class="hm-prop-time">${time}</small>` : ''}${stats ? `<small class="hm-stats">${stats}</small>` : ''}${state}</div>`;
  }

  function golfRow([i, m]) {
    const [k, t] = standing(i, { matchPlay: m });
    const score = (g) => (g.roundScore == null ? '' : ` ${Number(g.roundScore) === 0 ? 'E' : num(Number(g.roundScore))}`);
    return `<div class="hm-board"><div class="hm-leg"><span>${e([m.groupA, m.groupB, m.groupC].filter(Boolean).map(g => g.displayName + score(g)).join(' vs '))}</span><b class="hm-${k}">${e(t)}</b></div></div>`;
  }

  function pips(b) {
    if (isParlay(b)) return `<span class="hm-pips">${items(b).map(i => `<i class="${standOf(b, i)[0]}"></i>`).join('')}</span>`;
    const p = dataFor(b, b)?.propTracker, goal = p && !p.note ? target(p) : null, [k] = standOf(b, b);
    return goal ? `<span class="hm-bar thin"><i class="${edge(k)}" style="width:${Math.round(Math.min(1, p.current / goal) * 100)}%"></i></span>` : `<span class="hm-pips"><i class="${k}"></i></span>`;
  }

  function summary(b) {
    if (settled(b)) return result(b)[1];
    if (!isParlay(b)) return standOf(b, b)[1];
    const kinds = items(b).map(i => standOf(b, i)[0]);
    return `${kinds.filter(k => k === 'won').length} of ${kinds.length} hit`;
  }

  function mainTicket(b) {
    const { list, loose, golf } = games(b);
    // A prop the bot couldn't link to a game still shows, just without live stats
    const props = items(b).filter(i => i.playerName);
    // Scoreboards in the ticket are only for games with a team bet on them. Games with only player props stay in the score strip up top.
    const boards = list.filter(x => x.on.some(i => !i.playerName));
    const gameOf = (i) => list.find(x => x.on.includes(i))?.g;
    const one = boards.length === 1;
    return `<article class="hm-card"><div><div class="lk-band"><span>${CROWN}${e(title(b))}</span><small>${e(summary(b))}</small></div><div class="hm-body">
      ${isParlay(b) ? pips(b) : ''}
      ${one ? bigBoard(boards[0].g, boards[0].on[0].sport) : boards.length ? `<div class="hm-grid">${boards.map(x => smallBoard(b, x)).join('')}</div>` : ''}
      ${golf.map(golfRow).join('')}${teamLegs(b, one ? [...boards[0].on, ...loose] : loose)}
      ${props.length === 1 ? prop(b, props[0], true, gameOf(props[0])) : props.length ? `<div class="hm-rings" style="--n:${Math.min(3, props.length)}">${props.map(i => prop(b, i, false, gameOf(i))).join('')}</div>` : ''}
      <div class="hm-money">${[['Odds', num(b.oddsAmerican)], ['Wager', `${b.units}u`], settled(b) ? [result(b)[1], result(b)[2]] : ['To win', units(payout(b))]].map(([a, v]) => `<span>${a} <b class="${settled(b) && b.status === 'loss' && a === 'Lost' ? 'hm-lost' : ''}">${e(v)}</b></span>`).join('')}</div>
      <div class="hm-foot">${e(b.robot ? b.foot : [b.slipNumber && `Ticket ${b.slipNumber}`, b.tailing ? `Tailing ${b.displayName}` : b.displayName].filter(Boolean).join(' · '))}</div></div></div></article>`;
  }

  const firstStart = (b) => games(b).list.map(x => x.g.startTime).filter(Boolean).sort()[0];
  function rowLine(b) {
    const { list } = games(b);
    if (!isParlay(b)) {
      const g = list[0]?.g, p = g?.propTracker;
      if (!g) return b.eventStartTime || '';
      if (g.state === 'pre') return `${g.away.abbreviation} at ${g.home.abbreviation}, ${when(g)}`;
      const at = g.state === 'post' ? 'Final' : g.detail;
      if (p && !p.note) return `${fix(p.current)}${target(p) ? ` of ${target(p)}` : ''}, ${at}`;
      return `${standOf(b, b)[1]}, ${g.away.abbreviation} ${g.away.score}, ${g.home.abbreviation} ${g.home.score}, ${at}`;
    }
    const kinds = items(b).map(i => standOf(b, i)[0]), n = (k) => kinds.filter(x => x === k).length;
    const parts = [['won', 'hit'], ['lost', 'lost'], ['good', 'ahead'], ['bad', 'behind']].filter(([k]) => n(k)).map(([k, w]) => `${n(k)} ${w}`);
    if (parts.length) return parts.join(', ');
    if (list.some(x => x.g.state === 'in')) return 'Live now';
    return firstStart(b) ? `Starts ${when({ startTime: firstStart(b) })}` : '';
  }

  function ticketRow(b, named = scope === 'all') {
    const teams = games(b).list.flatMap(({ g, on }) => {
      const s = on.map(i => sideOf(i, g)).find(Boolean);
      return s ? [g[s]] : [g.away, g.home];
    }).slice(0, 3);
    const [k, , net] = settled(b) ? result(b) : ['', '', units(payout(b))];
    const who = named ? `${b.displayName} · ` : '';
    return `<button type="button" class="hm-row" data-pick="${e(b.id)}"><span class="hm-row-top"><span class="hm-logos">${teams.map(t => logo(t, 34)).join('')}</span><span class="hm-row-text"><b>${e(title(b))}</b><small>${e(who + rowLine(b))}</small></span><b class="hm-win ${k ? `hm-${k}` : ''}">${e(net)}</b></span>${pips(b)}</button>`;
  }

  // ── Which tickets, in what order: still alive first, then live, then soonest, then biggest payout ──
  // The King's tickets have their own section on Whole server, so they aren't repeated below it.
  // Members without that tab get the section on their own page. On the King's own page they are just his.
  const serverTab = () => bets.some(b => b.discordId !== currentUser.discordId);
  const kingShown = () => (scope === 'robot' || (scope === 'mine' && (serverTab() || kings[0]?.discordId === currentUser.discordId)) ? [] : kings);
  const tailShown = () => (scope === 'mine' ? tails : []);
  /** A gold box of tickets, the first few until it is opened up */
  const box = (name, title, list, count, named) => (list.length ? `<div class="hm-card"><div><div class="lk-band"><span>${CROWN}${title}</span><small>${count} open</small></div><div class="hm-body hm-box">${(full[name] ? list : list.slice(0, BOX_MAX)).map(b => ticketRow(b, named)).join('')}${list.length > BOX_MAX ? `<button type="button" class="lk-link" data-full="${name}">${full[name] ? 'Show fewer' : 'Show all'}</button>` : ''}</div></div></div>` : '');
  const shown = () => (scope === 'robot' ? robot.picks.filter(b => !settled(b)) : bets.filter(b => (scope === 'all' || b.discordId === currentUser.discordId) && !kingShown().some(k => k.id === b.id)));
  const pastShown = () => (scope === 'mine' ? recent : scope === 'robot' ? robot.picks.filter(settled) : []);
  function rank(b) {
    const { list, golf } = games(b);
    const dead = items(b).some(i => standOf(b, i)[0] === 'lost');
    const on = golf.length || list.some(x => x.g.state === 'in');
    return (dead ? 0 : 4) + (on ? 2 : list.some(x => x.g.state === 'pre') ? 1 : 0);
  }
  const order = (a, b) => rank(b) - rank(a) || (rank(a) % 4 === 1 ? (firstStart(a) || '9').localeCompare(firstStart(b) || '9') : 0) || payout(b) - payout(a);

  // Only touch what changed, so the moving borders and scroll position stay put
  function put(name, html) {
    const el = root.querySelector(`[data-hm="${name}"]`);
    if (el && el.hmWas !== html) { el.innerHTML = html; el.hmWas = html; }
  }

  function render() {
    const mine = shown(), tracked = mine.filter(trackable).sort(order), untracked = mine.length - tracked.length;
    const past = pastShown(), royal = [...kingShown()].sort(order), tailing = [...tailShown()].sort(order);
    const first = tracked[0] || (scope === 'all' ? royal : tailing).find(trackable);
    const main = [...tracked, ...tailing, ...royal, ...past].find(b => String(b.id) === picked) || first || past.find(trackable) || past[0];
    const tabs = [['mine', 'My tickets'], serverTab() && ['all', 'Whole server'], ['robot', 'Royal Robot']].filter(Boolean);
    put('scope', `<div class="gk-seg">${tabs.map(([v, l]) => `<button type="button" data-scope="${v}" aria-pressed="${scope === v}" class="${scope === v ? 'on' : ''}">${l}</button>`).join('')}</div>`);

    put('king', box('king', `The King's bets`, royal, royal.length, false));

    const all = new Map(), followed = [...(scope === 'all' ? royal : tailing).filter(trackable), ...tracked].sort(order);
    for (const b of followed.length ? followed : past) for (const x of games(b).list) { const id = x.on[0].espnGameId; if (!all.has(id)) all.set(id, { g: x.g, b }); }
    const pos = { in: 0, pre: 1, post: 2 };
    const board = [...all.values()].sort((a, b) => pos[a.g.state] - pos[b.g.state] || String(a.g.startTime).localeCompare(String(b.g.startTime)) * (a.g.state === 'post' ? -1 : 1))
      .slice(0, followed.length ? undefined : 10);
    const line = (g, t, o) => `<span class="hm-tick-team ${g.state !== 'pre' && +t.score > +o.score ? 'on' : ''}"><span>${e(t.abbreviation)}</span><span>${g.state === 'pre' ? '' : e(t.score)}</span></span>`;
    put('strip', board.map(({ g, b }) => `<button type="button" class="hm-tick" data-pick="${e(b.id)}"><span>${line(g, g.away, g.home)}${line(g, g.home, g.away)}${clock(g)}</span></button>`).join(''));
    root.querySelector('[data-hm="strip"]').hidden = !board.length;

    const featured = !!main && !settled(main) && rank(main) % 4 === 2;
    const heading = !main ? '' : scope === 'robot' ? (settled(main) ? (picked ? 'Past pick' : 'Latest result') : main === first ? "Today's pick" : 'Open pick') : settled(main) ? (picked ? 'Past ticket' : 'Latest result') : main.tailing && main === first ? 'Top tail' : main !== first ? 'Watching' : featured ? 'Biggest sweat' : rank(main) % 4 === 1 ? 'Next ticket' : 'Just finished';
    if (main) put('main', `<div class="gk-row"><h2 class="hm-h">${heading}</h2><span class="lk-sub">${settled(main) ? (tracked.length ? '' : scope === 'robot' ? 'No pick open right now' : 'Nothing open right now') : `Pays ${units(payout(main))}`}</span></div>${mainTicket(main)}`);
    else if (scope === 'robot') put('main', robot.loaded ? '<div class="gk-box"><span class="gk-sub">No Royal Robot picks yet.</span></div>' : '<span class="gk-sub">Loading…</span>');
    else put('main', loaded ? `<div class="gk-box"><span class="gk-sub">${untracked ? 'No games to watch right now.' : 'No open tickets. Tap Place Bet to add one.'}</span></div>` : '<span class="gk-sub">Loading…</span>');
    const rest = tracked.filter(b => b !== main);
    put('rest', rest.length || untracked ? `<div class="gk-row"><h2 class="hm-h">${scope === 'mine' ? 'My other tickets' : scope === 'robot' ? 'Other open picks' : 'Other tickets'}</h2>${rest.length ? '<span class="lk-sub">To win</span>' : ''}</div>${rest.map(b => ticketRow(b)).join('')}
      ${untracked ? `<div class="hm-row is-flat"><span class="hm-row-text"><b>${untracked} without a game to follow</b><small>Futures and bets with no game attached</small></span></div>` : ''}` : '');
    put('tails', box('tails', `Tickets I'm tailing`, tailing.filter(b => b !== main), tailing.length, true));
    const older = past.filter(b => b !== main);
    put('past', older.length ? `<div class="gk-row"><h2 class="hm-h">${scope === 'robot' ? 'Recent results' : 'My recent results'}</h2>${scope === 'robot' ? '' : '<button type="button" class="lk-link" data-go="bets">See all</button>'}</div>${older.map(b => ticketRow(b)).join('')}` : '');
    put('recordHead', scope === 'robot' ? '<h2 class="hm-h">Royal Robot record</h2>' : `<h2 class="hm-h">My record</h2><div class="gk-seg">${PERIODS.map(([v, l]) => `<button type="button" data-period="${v}" aria-pressed="${period === v}" class="${period === v ? 'on' : ''}">${l}</button>`).join('')}</div>`);
    if (scope === 'robot') put('record', robotRecord());
    const next = board.find(x => x.g.state === 'pre' && x.g.startTime);
    put('next', next && featured ? `<div class="hm-next"><span class="hm-logos">${logo(next.g.away, 34)}${logo(next.g.home, 34)}</span><span class="hm-row-text"><b>Next up: ${e(next.g.away.shortName || next.g.away.abbreviation)} at ${e(next.g.home.shortName || next.g.home.abbreviation)}</b><small>${e(when(next.g))}, ${e(title(next.b))}</small></span></div>` : '');
  }

  // ── Loading ──
  const parts = (id) => { const l = live[id]; return l ? [l.matchPlay && { matchPlay: l.matchPlay }, l.bet, ...Object.values(l.legs || {})].filter(Boolean) : []; };
  const stateOf = (g) => (g.matchPlay ? g.matchPlay.overallStatus : g.state);
  const done = (id) => parts(id).length > 0 && parts(id).every(g => stateOf(g) === 'post');
  const busy = (id) => parts(id).some(g => stateOf(g) === 'in' || (g.state === 'pre' && new Date(g.startTime) - Date.now() < 60000));

  // A ticket gets one more look after it is graded, so its final numbers are right
  const keyOf = (b) => `${b.id}:${settled(b)}`;

  async function refresh(mine) {
    const due = [...shown(), ...tailShown(), ...kingShown(), ...pastShown()].filter(trackable).slice(0, MAX_TRACKED).filter(b => !checked[keyOf(b)] || (!settled(b) && !done(b.id) && Date.now() - checked[keyOf(b)] >= (busy(b.id) ? LIVE_MS : IDLE_MS) - 1000));
    const work = async () => {
      for (let b = due.shift(); b && mine === run; b = due.shift()) {
        try { live[b.id] = await get(b.robot ? `/api/guilds/${guildId}/royal-robot/${encodeURIComponent(b.id)}/live` : `/api/live-tracker/${b.id}`); } catch { /* keep the last score we had */ }
        checked[keyOf(b)] = Date.now();
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    if (mine === run) render();
  }

  async function loadBets(mine) {
    const [list, own, king, tailed] = await Promise.all([
      get(`/api/guilds/${guildId}/bets?status=open&limit=200&viewAll=true`),
      get(`/api/guilds/${guildId}/bets?status=all&limit=30`).catch(() => null),
      get(`/api/guilds/${guildId}/bets?status=open&limit=50&king=true`).catch(() => null),
      get(`/api/guilds/${guildId}/tailed-bets?status=open`).catch(() => null),
    ]);
    if (mine !== run) return;
    bets = list; loaded = true;
    if (king) kings = king;
    // Show what you have on it, not what the bettor has
    if (tailed) tails = tailed.filter(b => b.discordId !== currentUser.discordId).map(b => ({ ...b, units: b.tailed_units ?? b.units, tailing: true }));
    const since = Date.now() - RECENT_DAYS * 86400000;
    if (own) recent = own.filter(b => settled(b) && b.status !== 'void' && new Date(b.createdAt) > since).slice(0, RECENT_MAX);
    // Nothing of your own, open or recent: show the server's tickets instead of an empty page
    if (!scope) scope = !recent.length && !tails.length && bets.some(trackable) && !bets.some(b => b.discordId === currentUser.discordId && trackable(b)) ? 'all' : 'mine';
  }

  async function loadRobot(mine) {
    const r = await get(`/api/guilds/${guildId}/royal-robot`);
    if (mine === run) robot = { ...r, loaded: true };
  }

  /** The Royal Robot's record: 1 unit a pick */
  function robotRecord() {
    const r = robot.record, m = robot.month;
    if (!r) return robot.loaded ? '<span class="gk-sub">No record yet.</span>' : '<span class="gk-sub">Loading…</span>';
    const signed = (n) => `${n > 0 ? '+' : ''}${Number(n).toFixed(1)}u`;
    const wl = (x) => `${x.wins}-${x.losses}${x.pushes ? `-${x.pushes}` : ''}`;
    const since = r.since ? new Date(`${r.since}T17:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
    return [
      ['UNITS', signed(r.units), r.units >= 0 ? 'gk-up' : 'gk-down'],
      ['RECORD', wl(r), ''],
      ['STREAK', r.streak ? `${r.streak > 0 ? 'W' : 'L'}${Math.abs(r.streak)}` : '–', r.streak < 0 ? 'gk-down' : 'gk-up'],
    ].map(([a, b, c]) => `<div class="gk-stat"><small>${a}</small><b class="${c}">${e(b)}</b></div>`).join('')
      + `<span class="gk-sub" style="grid-column:1/-1">${e([since && `Since ${since}`, m && `This month ${wl(m)}, ${signed(m.units)}`, '1 unit a pick'].filter(Boolean).join(' · '))}</span>`;
  }

  async function loadRecord() {
    if (scope === 'robot') return put('record', robotRecord());
    const want = period;
    root.querySelectorAll('[data-period]').forEach(b => { const on = b.dataset.period === want; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    let html;
    try {
      const s = await get(`/api/guilds/${guildId}/stats?period=${want}`);
      const o = s.overview || {}, net = Number(o.netUnits || 0), streak = s.streak || {};
      html = [
        ['UNITS', `${net > 0 ? '+' : ''}${net.toFixed(1)}u`, net >= 0 ? 'gk-up' : 'gk-down'],
        ['RECORD', `${o.wins || 0}-${o.losses || 0}${o.pushes ? `-${o.pushes}` : ''}`, ''],
        ['STREAK', streak.count ? `${streak.type === 'win' ? 'W' : 'L'}${streak.count}` : '–', streak.type === 'loss' ? 'gk-down' : 'gk-up'],
      ].map(([a, b, c]) => `<div class="gk-stat"><small>${a}</small><b class="${c}">${e(b)}</b></div>`).join('');
    } catch { html = '<span class="gk-sub">Stats unavailable right now.</span>'; }
    if (want === period) put('record', html);
  }

  const visible = () => document.visibilityState === 'visible' && root.isConnected && !root.closest('main')?.classList.contains('hidden');
  async function tick() {
    if (!visible()) return;
    const mine = run;
    // Every half minute, and as soon as the app is reopened: new and closed bets, then scores
    await Promise.all([loadBets(mine).catch(() => {}), scope === 'robot' ? loadRobot(mine).catch(() => {}) : null]);
    await refresh(mine);
  }

  function watch(id) {
    picked = id;
    render();
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.querySelector('[data-hm="main"]').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
  }

  function draw(el, id, banner) {
    const mine = ++run;
    root = el; guildId = id;
    root.classList.add('hm');
    root.innerHTML = `<div data-hm="scope"></div><div data-hm="strip" class="hm-strip" role="group" aria-label="Scores" hidden></div>
      <div data-hm="king"></div>
      <div class="hm-cols"><section data-hm="main"></section><div class="hm-side"><section data-hm="rest"></section><section data-hm="tails"></section><section data-hm="past"></section><div data-hm="next"></div>${banner || ''}</div>
      <section class="hm-record"><div data-hm="recordHead"></div><div class="gk-stats" data-hm="record"><span class="gk-sub">Loading…</span></div></section></div>`;
    root.onclick = (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.go) window.switchPage(b.dataset.go);
      if (b.dataset.period) { period = b.dataset.period; loadRecord(); }
      if (b.dataset.scope) {
        const was = scope, mine = run;
        scope = b.dataset.scope; picked = null; render();
        if (was === 'robot' && scope !== 'robot') loadRecord();
        if (scope === 'robot') loadRobot(mine).catch(() => { robot.loaded = true; }).then(() => { if (mine === run) { render(); refresh(mine); } });
        else refresh(run);
      }
      if (b.dataset.full) { full[b.dataset.full] = !full[b.dataset.full]; render(); }
      if (b.dataset.pick) watch(b.dataset.pick);
    };
    render();
    loadRecord();
    loadBets(mine).then(() => { if (mine === run) { render(); return refresh(mine); } })
      .catch(() => { if (mine === run && !bets.length) put('main', '<span class="gk-sub">Could not load your tickets.</span>'); });
    clearInterval(timer);
    timer = setInterval(tick, LIVE_MS);
  }
  document.addEventListener('visibilitychange', () => { if (root && visible()) tick(); });

  window.gkHome = { draw, standing, sideOf };
})();
