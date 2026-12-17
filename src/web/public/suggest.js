/**
 * Bet slip autofill: a game picker plus typing suggestions for teams, players and fighters.
 * Self-contained. It hooks the slip's existing inputs by selector and writes plain values into
 * them, so the slip's own submit code needs no changes. Works for single bets and every parlay leg.
 */
(() => {
  'use strict';

  const ET = 'America/New_York';
  const A_TEAM = '#team-a, #prop-team-a, .leg-team-a, .leg-prop-team-a';
  const B_TEAM = '#team-b, #prop-team-b, .leg-team-b, .leg-prop-team-b';
  const TEAM = `${A_TEAM}, ${B_TEAM}, #mlb-live-team-a, #mlb-live-team-b, .leg-mlb-team-a, .leg-mlb-team-b`;
  const PLAYER = '#player-name, .leg-player-name, #match-player-a, #match-player-a2, #match-player-b, #match-player-b2, #match-player-c, .leg-match-player-a, .leg-match-player-a2, .leg-match-player-b, .leg-match-player-b2, .leg-match-player-c';
  const SPORT_SELECTS = '#sport-select, .leg-sport';

  // ── small helpers ──
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const legCard = (el) => el.closest('.parlay-leg-card');
  const sportOf = (el) => (legCard(el) ? legCard(el).querySelector('.leg-sport') : document.getElementById('sport-select'))?.value || '';
  const guildId = () => document.getElementById('guild-select')?.value || '';
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const safeLogo = (url) => (typeof url === 'string' && /^https:\/\/a\.espncdn\.com\//.test(url) ? url : null);
  const sameName = (a, b) => !!a && !!b && norm(a) === norm(b);

  const etParts = (iso) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: ET, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
    }).formatToParts(new Date(iso)).map(p => [p.type, p.value]));
    return parts;
  };
  const etDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ET });
  const clock = (iso) => { const p = etParts(iso); return `${p.hour}:${p.minute} ${p.dayPeriod}`; };
  // Same style the slip's own date picker writes, so the server reads it the same way
  const slipTime = (iso) => { const p = etParts(iso); return `${p.weekday} ${p.month} ${p.day} ${p.hour}:${p.minute} ${p.dayPeriod} ET`; };
  const dayLabel = (iso) => {
    const day = etDay(iso);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: ET });
    const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: ET });
    if (day === today) return 'Today';
    if (day === tomorrow) return 'Tomorrow';
    const p = etParts(iso);
    return `${p.weekday} ${p.month} ${p.day}`;
  };

  // Set a value the way the user would, so the slip's own listeners see it. Our own handler ignores
  // these events because untrusted events have isTrusted === false.
  function setValue(input, value, auto) {
    if (!input) return;
    input.value = value;
    if (auto) input.dataset.ssAuto = '1'; else delete input.dataset.ssAuto;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function getJson(url, signal) {
    const res = await fetch(url, { signal, credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function sendJson(method, url, body) {
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, { method, headers, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  // ── partner / context lookups ──
  const isA = (input) => input.matches(A_TEAM);
  function partnerOf(input) {
    const row = input.closest('.form-row');
    if (!row) return null;
    return [...row.querySelectorAll('input[type="text"]')].find(i => i !== input && i.matches(isA(input) ? B_TEAM : A_TEAM)) || null;
  }
  function timeInputFor(input) {
    const c = legCard(input);
    return c ? c.querySelector('.leg-event-time') : document.getElementById('event-time');
  }

  // ── typing suggestions ──
  const menu = make('div', 'ss-menu');
  menu.hidden = true;
  menu.setAttribute('role', 'listbox');
  document.body.appendChild(menu);

  let current = null;       // input the menu belongs to
  let items = [];
  let active = -1;
  let seq = 0;
  let controller = null;
  let timer = null;

  function place() {
    if (!current || menu.hidden) return;
    const r = current.getBoundingClientRect();
    menu.style.left = `${Math.max(8, r.left)}px`;
    menu.style.top = `${r.bottom + 4}px`;
    menu.style.width = `${Math.max(r.width, 260)}px`;
  }
  function closeMenu() { menu.hidden = true; items = []; active = -1; }

  function highlight(index) {
    active = index;
    [...menu.children].forEach((node, i) => node.classList.toggle('active', i === index));
    menu.children[index]?.scrollIntoView({ block: 'nearest' });
  }

  function render(list) {
    items = list;
    active = list.length ? 0 : -1;
    menu.replaceChildren();
    list.forEach((item, i) => {
      const row = make('div', 'ss-item');
      row.setAttribute('role', 'option');
      const logo = safeLogo(item.logo);
      if (logo) { const img = make('img', 'ss-logo'); img.src = logo; img.alt = ''; img.loading = 'lazy'; row.appendChild(img); }
      else row.appendChild(make('span', 'ss-logo ss-logo-empty'));
      const text = make('div', 'ss-text');
      text.appendChild(make('div', 'ss-label', item.label));
      if (item.detail) text.appendChild(make('div', 'ss-detail', item.detail));
      row.appendChild(text);
      if (item.tag) row.appendChild(make('span', `ss-tag ss-tag-${item.tag.toLowerCase()}`, item.tag));
      row.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
      row.addEventListener('mouseenter', () => highlight(i));
      menu.appendChild(row);
    });
    menu.hidden = !list.length;
    if (list.length) { place(); highlight(0); }
  }

  function pick(index) {
    const item = items[index];
    const input = current;
    if (!item || !input) return;
    setValue(input, item.value, false);
    // A team with a game coming up fills in its opponent and the start time
    if (item.next && input.matches(TEAM)) {
      const other = partnerOf(input);
      if (other && (!other.value || other.dataset.ssAuto === '1')) setValue(other, item.next.opponent, true);
      const timeInput = timeInputFor(input);
      if (timeInput && (!timeInput.value || timeInput.dataset.ssAuto === '1')) setValue(timeInput, slipTime(item.next.start), true);
    }
    closeMenu();
  }

  async function lookup(input) {
    const sport = sportOf(input);
    const q = input.value.trim();
    if (!sport || q.length < 2) { closeMenu(); return; }
    const mine = ++seq;
    controller?.abort();
    controller = new AbortController();
    try {
      const role = input.matches(PLAYER) ? 'player' : 'team';
      const params = new URLSearchParams({ sport, q, role, guildId: guildId() });
      const data = await getJson(`/api/suggest?${params}`, controller.signal);
      if (mine !== seq || current !== input) return;
      render(data.items || []);
    } catch (err) {
      if (err.name !== 'AbortError') closeMenu();
    }
  }

  document.addEventListener('input', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.matches(`${TEAM}, ${PLAYER}`)) return;
    strips.forEach(s => s.syncSwap());
    if (e.isTrusted) {
      delete input.dataset.ssAuto;               // the user took over this box
      strips.forEach(s => s.onUserEdit(input));
    } else return;
    current = input;
    clearTimeout(timer);
    timer = setTimeout(() => lookup(input), 160);
  });

  document.addEventListener('focusin', (e) => {
    const input = e.target;
    if (input instanceof HTMLInputElement && input.matches(`${TEAM}, ${PLAYER}`)) {
      current = input;
      if (input.value.trim().length >= 2 && !input.dataset.ssAuto) lookup(input);
    }
  });

  document.addEventListener('focusout', (e) => {
    if (e.target === current) setTimeout(() => { if (document.activeElement !== current) closeMenu(); }, 120);
  });

  document.addEventListener('keydown', (e) => {
    if (menu.hidden || e.target !== current) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); highlight((active + 1) % items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlight((active - 1 + items.length) % items.length); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu();
  });

  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);

  // ── game picker ──
  const gamesCache = new Map(); // sport -> { at, games, kind }
  async function loadGames(sport) {
    const hit = gamesCache.get(sport);
    if (hit && Date.now() - hit.at < 60000) return hit;
    const data = await getJson(`/api/suggest/games?sport=${encodeURIComponent(sport)}`);
    const entry = { at: Date.now(), games: data.games || [], kind: data.kind };
    gamesCache.set(sport, entry);
    return entry;
  }

  const strips = [];

  function buildStrip(row, aInput, bInput) {
    const root = make('div', 'ss-strip');
    root.hidden = true;
    const openBtn = make('button', 'ss-open', '📅 Pick from upcoming games');
    openBtn.type = 'button';
    const panel = make('div', 'ss-panel');
    panel.hidden = true;
    const filter = make('input', 'ss-filter');
    filter.type = 'text';
    filter.placeholder = 'Filter games…';
    filter.autocomplete = 'off';
    const list = make('div', 'ss-list');
    const addToggle = make('button', 'ss-link ss-addtoggle', "＋ Game not listed? Add it");
    addToggle.type = 'button';
    const addForm = make('div', 'ss-addform');
    addForm.hidden = true;
    const addA = make('input', 'ss-filter'); addA.placeholder = 'Side 1 (e.g. Tyson Fury)'; addA.maxLength = 40;
    const addB = make('input', 'ss-filter'); addB.placeholder = 'Side 2 (e.g. Oleksandr Usyk)'; addB.maxLength = 40;
    const addWhen = make('input', 'ss-filter'); addWhen.type = 'datetime-local';
    const addGo = make('button', 'ss-open ss-addgo', 'Add to the list');
    addGo.type = 'button';
    const addMsg = make('div', 'ss-addmsg');
    for (const el of [addA, addB, addWhen]) el.autocomplete = 'off';
    addForm.append(make('div', 'ss-ask', 'Shared with everyone placing bets on this sport. Time is your local time.'), addA, addB, addWhen, addGo, addMsg);
    panel.append(filter, list, addToggle, addForm);
    const chosen = make('div', 'ss-chosen');
    chosen.hidden = true;
    root.append(openBtn, panel, chosen);
    row.parentNode.insertBefore(root, row);

    // Swap button under the two team boxes, however they were filled (picker, suggestions or typing)
    const swapBar = make('div', 'ss-swapbar');
    const swapBtn = make('button', 'ss-swapbtn', '⇄ Swap teams');
    swapBtn.type = 'button';
    swapBar.appendChild(swapBtn);
    swapBar.hidden = true;
    row.parentNode.insertBefore(swapBar, row.nextSibling);

    const state = { sport: '', games: [], game: null, side: null, spreadAuto: false };
    const isFighter = () => state.game && state.game.sport && ['ufc', 'mma'].includes(state.game.sport);
    const nameOf = (side) => (isFighter() ? side.name : side.short);

    function matchesTeam(teamText, side) {
      return [side.abbr, side.short, side.name].some(v => sameName(v, teamText));
    }

    function writeSpread() {
      const context = legCard(aInput) || document;
      const wager = context.querySelector(legCard(aInput) ? '.leg-wager-type' : '#wager-type');
      const spreadInput = context.querySelector(legCard(aInput) ? '.leg-spread-value' : '#spread-value');
      if (!wager || !spreadInput || wager.value !== 'spread') return;
      if (!state.game?.spread || !state.side) return;
      if (spreadInput.value && !state.spreadAuto) return;   // never overwrite a line the user typed
      const picked = state.game[state.side];
      const line = matchesTeam(state.game.spread.team, picked) ? state.game.spread.line : -state.game.spread.line;
      setValue(spreadInput, line > 0 ? `+${line}` : String(line), false);
      state.spreadAuto = true;
    }

    function writeSides() {
      if (!state.game || !state.side) return;
      const mine = state.game[state.side];
      const theirs = state.game[state.side === 'away' ? 'home' : 'away'];
      setValue(aInput, nameOf(mine), false);
      setValue(bInput, nameOf(theirs), false);
      const timeInput = timeInputFor(aInput);
      if (timeInput && (!timeInput.value || timeInput.dataset.ssAuto === '1')) setValue(timeInput, slipTime(state.game.start), true);
      writeSpread();
    }

    function drawChosen() {
      chosen.replaceChildren();
      if (!state.game) { chosen.hidden = true; return; }
      const g = state.game;
      const head = make('div', 'ss-chosen-head');
      head.appendChild(make('div', 'ss-chosen-title', `${g.away.short} ${isFighter() || g.manual ? 'vs' : '@'} ${g.home.short}`));
      head.appendChild(make('div', 'ss-chosen-when', `${dayLabel(g.start)} · ${clock(g.start)} ET`));
      const change = make('button', 'ss-link', 'Change');
      change.type = 'button';
      change.addEventListener('click', () => { panel.hidden = false; filter.focus(); drawList(); });
      head.appendChild(change);
      chosen.appendChild(head);
      chosen.appendChild(make('div', 'ss-ask', 'Who are you backing? (skip for totals)'));
      const sides = make('div', 'ss-sides');
      for (const key of ['away', 'home']) {
        const s = g[key];
        const btn = make('button', `ss-side${state.side === key ? ' on' : ''}`);
        btn.type = 'button';
        const logo = safeLogo(s.logo);
        if (logo) { const img = make('img', 'ss-side-logo'); img.src = logo; img.alt = ''; btn.appendChild(img); }
        btn.appendChild(make('span', 'ss-side-name', nameOf(s)));
        btn.appendChild(make('span', 'ss-side-sub', g.manual ? '' : isFighter() ? (s.record || '') : (key === 'away' ? 'Visitor' : 'Home')));
        btn.addEventListener('click', () => { state.side = key; writeSides(); drawChosen(); });
        sides.appendChild(btn);
      }
      const swap = make('button', 'ss-swap', '⇄');
      swap.type = 'button';
      swap.title = 'Swap Team A and Team B';
      swap.disabled = !state.side;
      swap.addEventListener('click', () => { state.side = state.side === 'away' ? 'home' : 'away'; state.spreadAuto = state.spreadAuto || false; writeSides(); drawChosen(); });
      sides.insertBefore(swap, sides.children[1]);
      chosen.appendChild(sides);
      if (g.spread || g.total != null) {
        const bits = [];
        if (g.spread) bits.push(`Spread ${g.spread.team} ${g.spread.line > 0 ? '+' : ''}${g.spread.line}`);
        if (g.total != null) bits.push(`Total ${g.total}`);
        chosen.appendChild(make('div', 'ss-odds', bits.join(' · ')));
      }
      chosen.hidden = false;
    }

    function drawList() {
      const q = norm(filter.value);
      const shown = state.games.filter(g => !q || [g.away.name, g.away.short, g.away.abbr, g.home.name, g.home.short, g.home.abbr].some(n => norm(n).includes(q)));
      list.replaceChildren();
      if (!shown.length) { list.appendChild(make('div', 'ss-empty', 'No games found. Add it below, or type the teams yourself.')); return; }
      let lastDay = '';
      for (const g of shown.slice(0, 80)) {
        const label = dayLabel(g.start);
        if (label !== lastDay) { list.appendChild(make('div', 'ss-day', label)); lastDay = label; }
        const item = make('button', `ss-game${state.game?.id === g.id ? ' on' : ''}`);
        item.type = 'button';
        const logos = make('span', 'ss-game-logos');
        for (const s of [g.away, g.home]) {
          const logo = safeLogo(s.logo);
          if (logo) { const img = make('img', 'ss-logo'); img.src = logo; img.alt = ''; img.loading = 'lazy'; logos.appendChild(img); }
        }
        const text = make('span', 'ss-text');
        text.appendChild(make('span', 'ss-label', `${g.away.short} ${['ufc', 'mma'].includes(g.sport) || g.manual ? 'vs' : '@'} ${g.home.short}`));
        if (g.manual) text.appendChild(make('span', 'ss-detail', 'Added by hand · you grade this bet'));
        const meta = [];
        if (g.spread) meta.push(`${g.spread.team} ${g.spread.line > 0 ? '+' : ''}${g.spread.line}`);
        if (g.total != null) meta.push(`O/U ${g.total}`);
        if (meta.length) text.appendChild(make('span', 'ss-detail', meta.join(' · ')));
        item.append(logos, text, make('span', 'ss-time', g.state === 'in' ? 'Live' : clock(g.start)));
        if (g.mine) {
          const del = make('span', 'ss-del', '✕');
          del.title = 'Remove this game';
          del.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            try { await sendJson('DELETE', `/api/events/${encodeURIComponent(g.id)}`); } catch { return; }
            state.games = state.games.filter(x => x.id !== g.id);
            const cached = gamesCache.get(state.sport); if (cached) cached.games = state.games;
            if (state.game?.id === g.id) { state.game = null; state.side = null; drawChosen(); }
            drawList();
          });
          item.appendChild(del);
        }
        item.addEventListener('click', () => {
          state.game = g; state.side = null; state.spreadAuto = false;
          panel.hidden = true; filter.value = '';
          drawChosen();
        });
        list.appendChild(item);
      }
    }

    async function refresh() {
      const sport = sportOf(aInput);
      if (sport !== state.sport) { state.sport = sport; state.game = null; state.side = null; panel.hidden = true; drawChosen(); }
      if (!sport) { root.hidden = true; return; }
      try {
        const { games, kind } = await loadGames(sport);
        state.games = games;
        root.hidden = false; // always there: games not on the list can be added by hand
        if (!panel.hidden) drawList();
      } catch { root.hidden = true; }
    }

    // A box was cleared or replaced after a bet was posted: forget the old pick
    function stale() {
      if (!state.game || !state.side) return false;
      const mine = state.game[state.side];
      return !sameName(aInput.value, nameOf(mine));
    }

    openBtn.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) { drawList(); filter.focus(); }
    });
    filter.addEventListener('input', drawList);
    addToggle.addEventListener('click', () => { addForm.hidden = !addForm.hidden; if (!addForm.hidden) addA.focus(); });
    addGo.addEventListener('click', async () => {
      addMsg.textContent = '';
      if (!addWhen.value) { addMsg.textContent = 'Pick the date and time.'; return; }
      addGo.disabled = true;
      try {
        const { game } = await sendJson('POST', '/api/events', { sport: state.sport, a: addA.value, b: addB.value, start: new Date(addWhen.value).toISOString() });
        if (!state.games.some(g => g.id === game.id)) state.games = [...state.games, game].sort((x, y) => new Date(x.start) - new Date(y.start));
        const cached = gamesCache.get(state.sport); if (cached) cached.games = state.games;
        addA.value = addB.value = addWhen.value = '';
        addForm.hidden = true;
        state.game = game; state.side = null; state.spreadAuto = false;
        panel.hidden = true;
        drawChosen();
      } catch (err) { addMsg.textContent = err.message; }
      addGo.disabled = false;
    });
    // The slip's wager box switched to "spread": fill the line for the side already chosen
    const wagerSel = (legCard(aInput) || document).querySelector(legCard(aInput) ? '.leg-wager-type' : '#wager-type');
    wagerSel?.addEventListener('change', writeSpread);

    function swapValues() {
      if (state.game && state.side && !stale()) {   // picked from the list: flips the side and the spread line too
        state.side = state.side === 'away' ? 'home' : 'away';
        writeSides();
        drawChosen();
        return;
      }
      const a = aInput.value;
      const b = bInput.value;
      setValue(aInput, b, false);
      setValue(bInput, a, false);
    }
    const syncSwap = () => { swapBar.hidden = !(aInput.value.trim() && bInput.value.trim()); };
    swapBtn.addEventListener('click', () => { swapValues(); syncSwap(); });

    const api = {
      root, aInput, bInput, refresh, syncSwap, state,
      onUserEdit(input) {
        if ((input === aInput || input === bInput) && state.side) { state.side = null; state.spreadAuto = false; drawChosen(); }
      },
      checkStale() { if (stale()) { state.game = null; state.side = null; drawChosen(); } syncSwap(); },
    };
    strips.push(api);
    refresh();
    return api;
  }

  // ESPN id of the picked game whose two teams are the ones on the slip (nothing for hand-added games)
  window.pickedGameId = (sport, teamA, teamB) => {
    const typed = [teamA, teamB].filter(Boolean);
    if (!typed.length) return null;
    const hit = strips.find(({ state }) => state.game && !state.game.manual && state.sport === sport
      && typed.every(t => ['away', 'home'].some(k => [state.game[k].short, state.game[k].name, state.game[k].abbr].some(n => n && sameName(n, t)))));
    return hit ? hit.state.game.id : null;
  };

  // The slip builds and rebuilds its boxes (parlay legs especially), so look for new ones regularly
  function scan() {
    for (let i = strips.length - 1; i >= 0; i--) if (!strips[i].root.isConnected) strips.splice(i, 1);
    document.querySelectorAll(A_TEAM).forEach(aInput => {
      if (aInput.dataset.ssStrip) return;
      const bInput = partnerOf(aInput);
      const row = aInput.closest('.form-row');
      if (!bInput || !row) return;
      aInput.dataset.ssStrip = '1';
      buildStrip(row, aInput, bInput);
    });
    strips.forEach(s => s.checkStale());
  }

  document.addEventListener('change', (e) => {
    if (e.target instanceof Element && e.target.matches(SPORT_SELECTS)) {
      closeMenu();
      scan();
      strips.forEach(s => s.refresh());
    }
  });

  setInterval(scan, 1200);
  scan();
})();
