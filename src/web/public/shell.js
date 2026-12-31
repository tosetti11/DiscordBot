// App shell: bottom bar, Home, The Court, Lines and More, on top of the existing pages.
// Loaded after app.js, so it reuses its globals (currentUser, switchPage, esc, SPORT_NAMES).
(function () {
  const NEW = ['home', 'lines', 'more'];
  const CROWN = '<svg class="gk-crown" width="34" height="27" viewBox="0 0 64 50" fill="currentColor" aria-hidden="true"><path d="M4 12l15 13L32 4l13 21 15-13-6 30H10z"/><rect x="10" y="44" width="44" height="6" rx="2"/></svg>';
  const icon = (d) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    bets: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    slip: '<path d="M12 5v14M5 12h14"/>',
    court: '<path d="M7 4h10v5a5 5 0 01-10 0zM7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4M12 14v4M8 20h8"/>',
    more: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  };
  const TABS = [['home', 'Home'], ['bets', 'My Bets'], ['slip', 'Place Bet'], ['leaderboard', 'The Court'], ['more', 'More']];
  const SECTION = { closebets: 'bets', stats: 'leaderboard' };
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); };
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const guild = () => currentUser.guilds[0];
  const num = (n) => (n == null ? '–' : n > 0 ? `+${n}` : `${n}`);

  document.body.classList.add('next');
  const original = window.switchPage;

  function page(id) {
    let main = document.getElementById(`${id}-page`);
    if (!main) {
      main = document.createElement('main');
      main.id = `${id}-page`; main.className = 'main-content hidden';
      main.innerHTML = '<div class="gk-page"></div>';
      document.getElementById('app-screen').appendChild(main);
    }
    return main;
  }

  // Segmented control shared by pairs of pages
  function segment(pageId, items, active) {
    const host = document.getElementById(`${pageId}-page`);
    host.querySelector(':scope > .gk-seg')?.remove();
    const bar = document.createElement('div');
    bar.className = 'gk-seg';
    for (const [target, label] of items) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.className = target === active ? 'on' : '';
      b.onclick = () => window.switchPage(target);
      bar.appendChild(b);
    }
    host.prepend(bar);
    host.style.flexDirection = 'column';
  }

  window.switchPage = function (name) {
    if (['ai-picks', 'props', 'game-picks', 'golf-admin'].includes(name)) name = 'home';
    if (name === 'install') name = 'more';
    NEW.forEach(id => page(id).classList.add('hidden'));
    if (NEW.includes(name)) {
      document.querySelectorAll('main.main-content').forEach(m => m.classList.add('hidden'));
      history.replaceState(null, '', `#${name}`);
      page(name).classList.remove('hidden');
      ({ home: drawHome, lines: drawLines, more: drawMore })[name]();
    } else {
      original(name);
      if (name === 'bets' || name === 'closebets') segment(name, [['bets', 'My Bets'], ['closebets', 'Close a Bet']], name);
      if (name === 'leaderboard' || name === 'stats') segment(name, [['leaderboard', 'Rankings'], ['stats', 'My Stats']], name);
    }
    const section = SECTION[name] || (name === 'lines' ? 'home' : name);
    const known = TABS.some(t => t[0] === section) ? section : 'more';
    document.querySelectorAll('.gk-nav button').forEach(b => b.classList.toggle('on', b.dataset.page === known));
    window.scrollTo(0, 0);
  };

  // ── Home ──
  async function drawHome() {
    const root = page('home').firstElementChild;
    const g = guild();
    root.innerHTML = `
      ${standalone() ? '' : '<button class="gk-get" data-go="more"><b>Get the app</b><span>Add it to your home screen in two taps</span></button>'}
      <div class="gk-box"><div class="gk-h">This month</div><div class="gk-stats" id="gk-month"><span class="gk-sub">Loading…</span></div></div>
      <button class="gk-line-btn" data-go="lines">See today's lines</button>
      <div class="gk-row"><div class="gk-h">Open slips</div><button class="gk-line-btn" data-go="bets">See all</button></div>
      <div id="gk-open" style="display:flex;flex-direction:column;gap:12px"><span class="gk-sub">Loading…</span></div>`;
    wire(root);
    if (!g) return;
    get(`/api/guilds/${g.id}/stats?period=month`).then(s => {
      const o = s.overview || {};
      const units = Number(o.netUnits || 0);
      root.querySelector('#gk-month').innerHTML = [
        ['UNITS', `${units > 0 ? '+' : ''}${units.toFixed(1)}u`, units >= 0 ? 'gk-up' : 'gk-down'],
        ['RECORD', `${o.wins || 0}-${o.losses || 0}`, ''],
        ['WIN %', `${Math.round(o.winPct || 0)}%`, ''],
      ].map(([a, b, c]) => `<div class="gk-stat"><small>${a}</small><b class="${c}">${e(b)}</b></div>`).join('');
    }).catch(() => { root.querySelector('#gk-month').innerHTML = '<span class="gk-sub">Stats unavailable right now.</span>'; });
    get(`/api/guilds/${g.id}/bets?status=open&limit=5`).then(bets => {
      root.querySelector('#gk-open').innerHTML = bets.length ? bets.slice(0, 5).map(b => {
        const parlay = b.betType === 'parlay';
        const pick = parlay ? `${b.legs?.length || 0}-leg parlay` : b.pick || b.propDescription || 'Bet';
        const sub = parlay ? (b.legs || []).map(l => l.pick).filter(Boolean).join(' · ') : [b.sportName, b.playerName, b.teamA && b.teamB ? `${b.teamA} vs ${b.teamB}` : ''].filter(Boolean).join(' · ');
        return `<div class="gk-ticket"><div><div class="gk-pick">${e(pick)}</div><div class="gk-sub">${e(sub)}</div>
          <div class="gk-stats">${[['ODDS', num(b.oddsAmerican)], ['WAGER', `${b.units}u`], ['SLIP', b.slipNumber || '']].map(([a, v]) => `<div class="gk-stat"><small>${a}</small><b>${e(v)}</b></div>`).join('')}</div></div></div>`;
      }).join('') : '<div class="gk-box gk-sub">No open slips. Tap Place Bet to add one.</div>';
    }).catch(() => { root.querySelector('#gk-open').innerHTML = '<span class="gk-sub">Could not load your slips.</span>'; });
  }

  // ── Lines ──
  let lineBoard = 0;
  async function drawLines() {
    const root = page('lines').firstElementChild;
    if (!root.innerHTML) root.innerHTML = '<span class="gk-sub">Loading lines…</span>';
    let boards;
    try { boards = await get('/api/lines'); } catch { root.innerHTML = '<div class="gk-box gk-sub">Lines are unavailable right now.</div>'; return; }
    const board = boards[lineBoard] || boards[0];
    const names = { nfl: 'NFL', nba: 'NBA', nhl: 'NHL', fights: 'UFC', ncaab: 'College' };
    const moved = (v) => (v ? `<small class="${v > 0 ? 'gk-up' : 'gk-down'}">${v > 0 ? '▲' : '▼'} ${Math.abs(v)}</small>` : '');
    const cell = (main, sub) => `<span>${e(main ?? '–')}${sub || ''}</span>`;
    const price = (p) => (p == null ? '' : `<small>${num(p)}</small>`);
    const games = (board?.games || []).map(g => {
      const fd = g.fd || { ml: {}, spread: {}, total: {} }, m = g.move || {};
      const when = new Date(g.start).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
      // DraftKings on top of each box, FanDuel underneath
      const fdLine = (line, p) => (line == null && p == null ? '' : `<small class="fd">FD ${e(line ?? '')} ${p == null ? '' : num(p)}</small>`);
      const side = (key) => {
        const over = key === 'away';
        const name = `<span>${e(g[key])}</span>`;
        if (board.moneylineOnly) return `${name}${cell(num(g.ml?.[key]), '<small>DraftKings</small>')}${cell(num(fd.ml?.[key]), '<small>FanDuel</small>')}`;
        const spread = (b) => { const s = b.spread || {}; return { line: key === 'home' ? s.homeLine : s.awayLine, price: key === 'home' ? s.homeOdds : s.awayOdds }; };
        const total = (b) => { const t = b.total || {}; return { line: t.line == null ? null : `${over ? 'O' : 'U'} ${t.line}`, price: over ? t.overOdds : t.underOdds }; };
        const s = spread(g), sf = spread(fd), t = total(g), tf = total(fd);
        return name
          + cell(s.line == null ? '–' : num(s.line), price(s.price) + fdLine(sf.line == null ? null : num(sf.line), sf.price))
          + cell(t.line ?? '–', price(t.price) + fdLine(tf.line, tf.price))
          + cell(num(g.ml?.[key]), moved(key === 'home' ? m.mlHome : m.mlAway) + fdLine(null, fd.ml?.[key]));
      };
      return `<div class="gk-box"><div class="gk-row"><span class="gk-sub">${e(when)} ET</span>${m.spread || m.total ? `<span class="gk-sub">Spread ${moved(m.spread) || '–'} · Total ${moved(m.total) || '–'}</span>` : ''}</div>
        ${board.moneylineOnly ? '' : '<div class="gk-odds head"><span></span><span>SPREAD</span><span>TOTAL</span><span>MONEY</span></div>'}
        <div class="gk-odds ${board.moneylineOnly ? 'ml' : ''}">${side('away')}${side('home')}</div></div>`;
    }).join('');
    const watch = (board?.watch || []).map(w => `<div><div class="gk-pick" style="font-size:22px">${e(w.pick)}</div><div class="gk-sub">${e(w.why)} · ${e(w.book)} · ${e(w.matchup)}</div></div>`).join('');
    root.innerHTML = `<div class="gk-h">Lines</div>
      <div class="gk-seg">${boards.map((b, i) => `<button type="button" data-board="${i}" class="${b === board ? 'on' : ''}">${names[b.key] || e(b.title)}</button>`).join('')}</div>
      <div class="gk-sub">${board?.moneylineOnly ? '' : 'DraftKings on top, FanDuel (FD) underneath. Arrows show how DraftKings has moved. '}Odds are delayed and refresh every 15 minutes${board?.updatedAt ? ` (updated ${e(new Date(board.updatedAt).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }))} ET)` : ''}.</div>
      <div class="gk-box"><div class="gk-h" style="font-size:18px">Move Watch</div>${watch || '<span class="gk-sub">No big moves yet.</span>'}<span class="gk-sub">A lean from line movement, not advice or a guarantee.</span></div>
      ${games || '<div class="gk-box gk-sub">No games posted yet.</div>'}
      <div class="gk-sub">Data provided by <a href="https://sharpapi.io" target="_blank" rel="noopener">SharpAPI</a>. Odds are delayed. Informational only, 21+.</div>`;
    root.querySelectorAll('[data-board]').forEach(b => { b.onclick = () => { lineBoard = Number(b.dataset.board); drawLines(); }; });
  }

  // ── More ──
  function drawMore() {
    const root = page('more').firstElementChild;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const phone = ios || /android/i.test(navigator.userAgent);
    const steps = ios
      ? ['Open this site in Safari', 'Tap the Share button', 'Tap "Add to Home Screen", then "Add"']
      : phone ? ['Open this site in Chrome', 'Tap the ⋮ menu, top right', 'Tap "Add to Home screen" or "Install app"']
        : ['On your phone, open thegamblingkingapp.com', 'Follow the steps shown there', 'On this computer, use the install icon in the address bar'];
    const access = window.gkAccess || {};
    const admin = [['reminders', 'Reminders', access.admin], ['announce', 'Announce', access.admin], ['analytics', 'Analytics', access.owner], ['content-studio', 'Content Studio', access.owner]];
    const tiles = [['profile', 'Profile', 'Your slips and streaks'], ['following', 'Following', 'Who you tail'], ['lines', 'Lines', 'DraftKings + FanDuel'], ['tools', 'Tools', 'Odds converter'],
      ...admin.filter(([, , ok]) => ok).map(([id, l]) => [id, l, 'Admin'])];
    root.innerHTML = `
      ${standalone() ? '' : `<div class="gk-box"><div class="gk-h">Get the app</div><button class="gk-gold-btn hidden" id="gk-install">Install now</button><ol class="gk-steps">${steps.map(s => `<li>${s}</li>`).join('')}</ol></div>`}
      <div class="gk-tiles">${tiles.map(([id, l, s]) => `<button type="button" class="gk-tile" data-go="${id}">${l}<small>${s}</small></button>`).join('')}</div>
      <button class="gk-line-btn" id="gk-logout">Log out</button>`;
    wire(root);
    const install = root.querySelector('#gk-install');
    if (install && typeof deferredPrompt !== 'undefined' && deferredPrompt) { install.classList.remove('hidden'); install.onclick = () => triggerInstall(); }
    root.querySelector('#gk-logout').onclick = () => { location.href = '/auth/logout'; };
  }

  function wire(root) { root.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => window.switchPage(b.dataset.go); }); }

  function build() {
    const header = document.querySelector('.app-header');
    header.querySelector('.header-left').insertAdjacentHTML('afterbegin', CROWN);
    header.querySelector('.header-title').textContent = 'The Gambling King';
    const nav = document.createElement('nav');
    nav.className = 'gk-nav';
    nav.innerHTML = TABS.map(([id, label]) => `<button type="button" data-page="${id}" class="${id === 'slip' ? 'gk-fab' : ''}">${id === 'slip' ? `<span>${icon(ICONS.slip)}</span>` : icon(ICONS[id === 'leaderboard' ? 'court' : id])}${label}</button>`).join('');
    nav.querySelectorAll('button').forEach(b => { b.onclick = () => window.switchPage(b.dataset.page); });
    header.after(nav);
    NEW.forEach(page);
    const hash = location.hash.replace('#', '');
    window.switchPage(hash && hash !== 'slip' ? hash : 'home');
  }

  // Wait for sign-in to finish (app.js reveals the app screen once it has the user)
  const ready = () => !document.getElementById('app-screen').classList.contains('hidden') && typeof currentUser !== 'undefined' && currentUser;
  const timer = setInterval(() => { if (ready()) { clearInterval(timer); build(); } }, 100);
})();
