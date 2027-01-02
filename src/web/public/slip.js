// Quick slip: photo, single or parlay, then sport, game, pick, and the channel last.
// Sits in front of the full form, which still handles edits, scanned slips and unusual bets.
// Loaded after shell.js.
(function () {
  const SPORTS = [['nfl', 'NFL'], ['nba', 'NBA'], ['nhl', 'NHL'], ['ufc', 'UFC']];
  const MORE = [['mlb', 'MLB'], ['ncaa_football', 'College FB'], ['ncaa_mbb', 'College BB'], ['ncaa_wbb', 'College WBB'], ['wnba', 'WNBA'], ['mls', 'MLS'], ['epl', 'Premier League'], ['la_liga', 'La Liga'], ['ucl', 'Champions Lg']];
  const BOARD = { nfl: 'nfl', nba: 'nba', nhl: 'nhl', ufc: 'fights', ncaa_mbb: 'ncaab' };
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); };
  const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
  const decimal = (o) => (o > 0 ? o / 100 + 1 : 100 / Math.abs(o) + 1);
  const american = (d) => (d >= 2 ? `+${Math.round((d - 1) * 100)}` : String(Math.round(-100 / (d - 1))));
  const validOdds = (o) => /^[+-]?\d{3,}$/.test(String(o).trim()) && Math.abs(Number(o)) >= 100;
  const remember = (sport) => localStorage.getItem(`gk_ch_${sport}`) || localStorage.getItem('gk_ch_last') || '';

  const fresh = (keep = {}) => ({
    type: 'single', sport: 'nfl', more: false, allGames: false, game: null, market: 'spread', side: null,
    line: '', odds: '', units: '1', player: '', prop: '', legs: [], parlayOdds: '', channel: '',
    note: '', link: '', whale: false, behalf: '', done: null, busy: false, ...keep,
  });
  let s = fresh();
  let games = {}, lines = [], channels = [], members = [], perms = {};
  let root, classic, full = false;

  const guildId = () => currentUser.guilds[0]?.id;
  const nameOf = (side) => (s.sport === 'ufc' ? side.name : side.short);
  const editing = () => !!document.getElementById('submit-btn').dataset.editMode;

  function show() {
    const useClassic = full || editing();
    root.classList.toggle('hidden', useClassic);
    classic.classList.toggle('hidden', !useClassic);
    document.getElementById('qs-back').classList.toggle('hidden', !useClassic || editing());
  }

  async function loadGames(sport) {
    if (games[sport]) return;
    games[sport] = { loading: true, list: [] };
    try {
      const data = await get(`/api/suggest/games?sport=${sport}`);
      games[sport] = { list: data.games || [] };
    } catch {
      games[sport] = { list: [], failed: true };
    }
    if (s.sport === sport) render();
  }

  // DraftKings numbers for this game, if the Lines boards have it
  function lineFor(game) {
    const board = lines.find(b => b.key === BOARD[s.sport]);
    const has = (full, side) => String(full || '').toLowerCase().includes(String(side.name || side.short).toLowerCase());
    return board?.games.find(g => has(g.away, game.away) && has(g.home, game.home));
  }

  function choose(side) {
    s.side = side;
    const g = s.game, l = lineFor(g);
    let line = '', odds = '';
    if (s.market === 'spread') {
      line = l?.spread?.[`${side}Line`];
      if (line == null && g.spread) {
        const mine = [g[side].abbr, g[side].short, g[side].name].includes(g.spread.team);
        line = mine ? g.spread.line : -g.spread.line;
      }
      line = line == null ? '' : signed(line);
      odds = l?.spread?.[`${side}Odds`];
    } else if (s.market === 'total') {
      line = l?.total?.line ?? g.total ?? '';
      odds = l?.total?.[side === 'away' ? 'overOdds' : 'underOdds'];
    } else {
      odds = l?.ml?.[side];
    }
    s.line = String(line);
    s.odds = odds == null ? '' : signed(odds);
  }

  // The bet (or parlay leg) described by the current choices, or null while something is missing
  function pick() {
    const g = s.game;
    if (!g) return null;
    const base = { sport: s.sport, eventStartTime: startText(g.start), espnGameId: g.manual ? undefined : g.id };
    const teams = { teamA: nameOf(g.away), teamB: nameOf(g.home) };
    if (s.market === 'prop') {
      if (!s.player.trim() || !s.prop.trim()) return null;
      return { ...base, ...teams, betCategory: 'player_prop', wagerType: 'prop', playerName: s.player.trim(), propDescription: s.prop.trim(), label: `${s.player.trim()} ${s.prop.trim()}` };
    }
    if (!s.side || (s.market !== 'moneyline' && s.line === '')) return null;
    const other = s.side === 'away' ? 'home' : 'away';
    const bet = { ...base, betCategory: 'team_game', wagerType: s.market, period: 'full_game' };
    if (s.market === 'total') {
      const ou = s.side === 'away' ? 'Over' : 'Under';
      return { ...bet, ...teams, spreadValue: s.line, overUnder: ou, label: `${ou} ${s.line} (${teams.teamA} / ${teams.teamB})` };
    }
    const mine = nameOf(g[s.side]);
    return { ...bet, teamA: mine, teamB: nameOf(g[other]), ...(s.market === 'spread' ? { spreadValue: s.line } : {}), label: `${mine} ${s.market === 'spread' ? s.line : 'ML'}` };
  }

  function startText(iso) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
    return `${p.weekday} ${p.month} ${p.day} ${p.hour}:${p.minute} ${p.dayPeriod} ET`;
  }

  function parlayOdds() {
    if (s.parlayOdds) return s.parlayOdds;
    if (s.legs.length < 2 || !s.legs.every(l => validOdds(l.odds))) return '';
    return american(s.legs.reduce((a, l) => a * decimal(Number(l.odds)), 1));
  }

  // What is still needed before the slip can be posted ('' when ready)
  function missing() {
    if (s.type === 'parlay') {
      if (s.legs.length < 2) return 'Add at least 2 legs';
      if (!validOdds(parlayOdds())) return 'Enter the parlay odds';
    } else {
      if (!s.game) return 'Choose a game';
      if (!pick()) return s.market === 'prop' ? 'Enter player and prop' : s.side ? 'Enter the line' : 'Choose your pick';
      if (!validOdds(s.odds)) return 'Enter the odds';
    }
    if (!(Number(s.units) > 0)) return 'Enter units';
    if (!s.channel) return 'Choose a channel';
    return '';
  }

  function buttonText() {
    const need = missing();
    if (s.busy) return 'Posting…';
    if (need) return need;
    const odds = Number(s.type === 'parlay' ? parlayOdds() : s.odds);
    return `Place bet · to win ${+(Number(s.units) * (decimal(odds) - 1)).toFixed(2)}u`;
  }

  const seg = (items, on, key) => items.map(([v, l]) => `<button type="button" data-${key}="${v}" class="${v === on ? 'on' : ''}">${l}</button>`).join('');
  const input = (field, label, value, attrs = '') => `<label class="qs-field">${label}<input data-field="${field}" value="${e(value)}" ${attrs}></label>`;

  function gameStep() {
    const state = games[s.sport];
    if (!state || state.loading) return '<div class="qs-sub">Loading games…</div>';
    if (!state.list.length) return `<div class="qs-sub">${state.failed ? 'Could not load games.' : 'No upcoming games found.'} Use the full form below.</div>`;
    const list = s.game ? [s.game] : s.allGames ? state.list : state.list.slice(0, 3);
    return `<div>${list.map(g => `<button type="button" class="qs-game${s.game?.id === g.id ? ' on' : ''}" data-game="${e(g.id)}">
        <b>${e(nameOf(g.away))} ${s.sport === 'ufc' ? 'vs' : '@'} ${e(nameOf(g.home))}</b><small>${e(startText(g.start).replace(/ ET$/, ''))}</small></button>`).join('')}</div>`
      + (s.game ? '<button type="button" class="qs-link" data-act="change">Change game</button>'
        : state.list.length > 3 && !s.allGames ? `<button type="button" class="qs-link" data-act="all">All ${state.list.length} games</button>` : '');
  }

  // "Odds -110": a plain line of text that can be typed over
  const value = (field, label, v, hint, mode = 'text') => `<label class="qs-value">${label}<input data-field="${field}" value="${e(v)}" placeholder="${hint}" inputmode="${mode}" size="${Math.max(String(v || hint).length, 2)}" autocomplete="off"></label>`;

  function pickStep() {
    const g = s.game, l = g && lineFor(g);
    const markets = s.sport === 'ufc' ? [['moneyline', 'Moneyline'], ['prop', 'Prop']] : [['spread', 'Spread'], ['moneyline', 'Moneyline'], ['total', 'Total'], ['prop', 'Prop']];
    let body = '';
    if (s.market === 'prop') {
      body = input('player', 'Player', s.player, 'placeholder="Patrick Mahomes"') + input('prop', 'Prop', s.prop, 'placeholder="Over 1.5 passing TDs"');
    } else if (g) {
      const label = (side) => (s.market === 'total' ? (side === 'away' ? 'Over' : 'Under') : nameOf(g[side]));
      const number = (side) => {
        if (s.market === 'moneyline') return l?.ml?.[side] != null ? signed(l.ml[side]) : '';
        if (s.market === 'total') return l?.total?.line ?? g.total ?? '';
        return l?.spread?.[`${side}Line`] != null ? signed(l.spread[`${side}Line`]) : '';
      };
      body = `<div class="qs-sides">${['away', 'home'].map(side => `<button type="button" data-side="${side}" class="${s.side === side ? 'on' : ''}">${e(label(side))} <small>${e(number(side))}</small></button>`).join('')}</div>`;
    }
    const hasLine = s.side && (s.market === 'spread' || s.market === 'total');
    const parlay = s.type === 'parlay';
    return `<div class="qs-seg">${seg(markets, s.market, 'market')}</div>${body}
      <div class="qs-values">${value('odds', parlay ? 'Leg odds' : 'Odds', s.odds, '-110')}${hasLine ? value('line', 'Line', s.line, '-3.5') : ''}${parlay ? '' : value('units', 'Units', s.units, '1', 'decimal')}</div>
      ${l && s.side ? '<div class="qs-sub">DraftKings numbers, delayed: check your book before you bet. Data provided by <a href="https://sharpapi.io" target="_blank" rel="noopener">SharpAPI</a>.</div>' : ''}`;
  }

  function channelOptions() {
    const groups = {};
    channels.forEach(c => (groups[c.category || 'General'] ||= []).push(c));
    return '<option value="">Choose channel</option>' + Object.entries(groups).map(([cat, list]) => `<optgroup label="${e(cat)}">${list.map(c => `<option value="${c.id}" ${c.id === s.channel ? 'selected' : ''}>#${e(c.name)}</option>`).join('')}</optgroup>`).join('');
  }

  function render() {
    if (!s.channel && channels.some(c => c.id === remember(s.sport))) s.channel = remember(s.sport);
    if (s.done) {
      root.innerHTML = `<div class="qs-box qs-done"><div class="qs-h">Posted</div><div>Slip ${e(s.done.slip)} is in Discord${e(s.done.who)}.</div>
        <button type="button" class="qs-go" data-act="again">Place another</button><button type="button" class="qs-link" data-act="bets">See my bets</button></div>`;
      return;
    }
    const parlay = s.type === 'parlay';
    const moreOn = MORE.find(m => m[0] === s.sport);
    const ready = pick();
    root.innerHTML = `
      <label class="qs-unit" for="qs-unit">Your unit<span>1u = $</span><input id="qs-unit" value="${e(localStorage.getItem('gk_unit_size') || '')}" placeholder="25" inputmode="decimal" size="4" autocomplete="off"><small>Turns the dollars on a scanned slip into units</small></label>
      <button type="button" class="qs-scan" data-act="scan"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#E9C35A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/></svg>Snap or upload your slip</button>
      <div class="qs-seg">${seg([['single', 'Single'], ['parlay', 'Parlay']], s.type, 'type')}</div>
      ${parlay && s.legs.length ? `<div class="qs-box"><div class="qs-h">${s.legs.length} leg${s.legs.length > 1 ? 's' : ''}</div>${s.legs.map((l, i) => `<div class="qs-leg"><span>${e(l.label)}</span><button type="button" data-drop="${i}" aria-label="Remove leg">✕</button></div>`).join('')}
        <div class="qs-values">${value('parlayOdds', 'Odds', parlayOdds(), '+450')}${value('units', 'Units', s.units, '1', 'decimal')}</div></div>` : ''}
      <div class="qs-box"><div class="qs-h">1 · Sport</div><div class="qs-sports">${seg(SPORTS, s.sport, 'sport')}<button type="button" data-act="more" class="${moreOn ? 'on' : ''}">${moreOn ? moreOn[1] : 'More'}</button></div>
        ${s.more ? `<div class="qs-sports qs-wrap">${seg(MORE, s.sport, 'sport')}<button type="button" data-act="full">Other</button></div>` : ''}</div>
      <div class="qs-box"><div class="qs-h">2 · Game</div>${gameStep()}</div>
      <div class="qs-box"><div class="qs-h">3 · Your pick</div>${pickStep()}
        ${parlay ? `<button type="button" class="qs-add" data-act="add" ${ready ? '' : 'disabled'}>Add this leg</button>` : ''}</div>
      <label class="qs-post">Post to<select data-field="channel">${channelOptions()}</select></label>
      <button type="button" class="qs-go" data-act="place" ${missing() || s.busy ? 'disabled' : ''}>${e(buttonText())}</button>
      <details><summary>Note, link and more</summary>
        ${input('note', 'Note', s.note)}${input('link', 'Share link', s.link)}
        ${perms.isAdmin ? `<label class="qs-field">Place bet for<select data-field="behalf"><option value="">Myself</option>${members.map(m => `<option value="${m.id}" ${m.id === s.behalf ? 'selected' : ''}>${e(m.displayName)}</option>`).join('')}</select></label>` : ''}
        ${perms.canWhale ? `<label class="qs-check"><input type="checkbox" data-field="whale" ${s.whale ? 'checked' : ''}> Whale bet</label>` : ''}
      </details>
      <button type="button" class="qs-link" data-act="full">Golf, futures, live or anything else: full form</button>`;
  }

  // Typing must not redraw the box being typed in, so only the buttons that depend on it are updated
  function refreshButtons() {
    const go = root.querySelector('[data-act="place"]');
    if (go) { go.textContent = buttonText(); go.disabled = !!missing() || s.busy; }
    const add = root.querySelector('[data-act="add"]');
    if (add) add.disabled = !pick();
  }

  async function place() {
    if (missing() || s.busy) return;
    const extras = { guildId: guildId(), channelId: s.channel, units: s.units, betNote: s.note || null, shareLink: s.link || null, isWhale: s.whale, ...(s.behalf ? { onBehalfOf: s.behalf } : {}) };
    const strip = ({ label, odds, ...leg }) => leg;
    const body = s.type === 'parlay'
      ? { ...extras, betType: 'parlay', sport: s.legs[0].sport, oddsAmerican: parlayOdds(), legs: s.legs.map(strip) }
      : { ...extras, betType: 'single', oddsAmerican: s.odds, ...strip(pick()) };
    s.busy = true; refreshButtons();
    try {
      const res = await fetch('/api/bets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to place bet');
      localStorage.setItem(`gk_ch_${body.sport}`, s.channel);
      localStorage.setItem('gk_ch_last', s.channel);
      trackActivity('bet_placed');
      if (data.warnings?.length) showToast('Heads up: ' + data.warnings.join(' '), 9000);
      s.done = { slip: data.slipNumber, who: s.behalf ? ` for ${members.find(m => m.id === s.behalf)?.displayName || 'them'}` : '' };
      render();
    } catch (err) {
      s.busy = false; refreshButtons();
      showToast(err.message);
    }
  }

  function clearPick() { Object.assign(s, { side: null, line: '', odds: '', player: '', prop: '' }); }

  function onClick(ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.act === 'place') return place();
    if (d.act === 'scan') return triggerSlipScan();
    if (d.act === 'full') { full = true; show(); return; }
    if (d.act === 'bets') { s = fresh(); render(); return switchPage('bets'); }
    if (d.act === 'again') s = fresh({ sport: s.sport });
    else if (d.act === 'more') s.more = !s.more;
    else if (d.act === 'all') s.allGames = true;
    else if (d.act === 'change') { s.game = null; clearPick(); }
    else if (d.act === 'add') {
      const leg = pick();
      if (!leg) return;
      s.legs.push({ ...leg, odds: s.odds });
      s.parlayOdds = ''; s.game = null; clearPick();
    } else if (d.type) s.type = d.type;
    else if (d.sport) { Object.assign(s, { sport: d.sport, more: false, allGames: false, game: null, channel: '', market: d.sport === 'ufc' ? 'moneyline' : 'spread' }); clearPick(); loadGames(d.sport); }
    else if (d.game) { s.game = games[s.sport].list.find(g => String(g.id) === d.game); clearPick(); }
    else if (d.market) { s.market = d.market; clearPick(); }
    else if (d.side) choose(d.side);
    else if (d.drop) { s.legs.splice(Number(d.drop), 1); s.parlayOdds = ''; }
    else return;
    render();
  }

  function onInput(ev) {
    if (ev.target.id === 'qs-unit') return setUnitSize(ev.target.value);
    const field = ev.target.dataset.field;
    if (!field) return;
    s[field] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
    refreshButtons();
  }

  async function build() {
    const page = document.getElementById('slip-page');
    classic = page.querySelector('.slip-container');
    root = document.createElement('div');
    root.className = 'qs';
    root.onclick = onClick;
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    const back = document.createElement('button');
    back.type = 'button'; back.id = 'qs-back'; back.className = 'qs-link'; back.textContent = '‹ Back to quick slip';
    back.onclick = () => { full = false; resetForm(); show(); };
    page.prepend(back, root);

    // In the full form too, the channel belongs at the end
    const channelRow = document.getElementById('server-channel-row');
    document.getElementById('submit-btn').before(channelRow);

    // A scanned slip is filled into the full form for checking
    const apply = window.applyOcrData;
    window.applyOcrData = (data) => { full = true; show(); return apply(data); };
    new MutationObserver(show).observe(document.getElementById('submit-btn'), { attributes: true, attributeFilter: ['data-edit-mode'] });

    show(); render(); loadGames(s.sport);
    const g = guildId();
    if (!g) return;
    const [chans, roles, boards] = await Promise.all([
      get(`/api/guilds/${g}/channels?sendable=1&forBets=1`).catch(() => []),
      get(`/api/guilds/${g}/roles`).catch(() => ({})),
      get('/api/lines').catch(() => []),
    ]);
    channels = chans; perms = roles; lines = boards;
    if (perms.isAdmin) members = await get(`/api/guilds/${g}/members`).catch(() => []);
    render();
  }

  const ready = () => !document.getElementById('app-screen').classList.contains('hidden') && typeof currentUser !== 'undefined' && currentUser;
  const timer = setInterval(() => { if (ready()) { clearInterval(timer); build(); } }, 100);
})();
