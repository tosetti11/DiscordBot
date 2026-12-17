// Home, My Bets, The Court, More and the header, as drawn in the approved design.
// Sits on top of shell.js; loaded only when switched on with ?newslip=1 (see index.html).
(function () {
  const svg = (d, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const CROWN = '<svg class="gk-crown" width="34" height="26" viewBox="0 0 64 50" fill="currentColor" aria-hidden="true"><path d="M4 12l15 13L32 4l13 21 15-13-6 30H10z"/><rect x="10" y="44" width="44" height="6" rx="2"/><circle cx="4" cy="11" r="4"/><circle cx="32" cy="4" r="4"/><circle cx="60" cy="11" r="4"/></svg>';
  const PERSON = '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 15-5 16 0"/>';
  const DOWNLOAD = '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>';
  const ICONS = {
    profile: PERSON,
    following: '<path d="M6 17V11a6 6 0 0112 0v6l2 2H4z"/><path d="M10 21h4"/>',
    lines: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    tools: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    admin: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>',
  };
  const TITLES = { home: 'The Gambling King', slip: 'Place Bet', bets: 'My Bets', closebets: 'Close a Bet', leaderboard: 'The Court', stats: 'The Court', more: 'More', lines: 'Lines', profile: 'Profile', following: 'Following', tools: 'Tools' };
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); };
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const num = (n) => (n == null ? '–' : n > 0 ? `+${n}` : `${n}`);
  const units = (n) => `${n > 0 ? '+' : ''}${Number(n).toFixed(1)}u`;
  const toWin = (b) => `+${+(Number(b.units) * (b.oddsAmerican > 0 ? b.oddsAmerican / 100 : 100 / Math.abs(b.oddsAmerican))).toFixed(2)}u`;

  // A page of our own, next to the one shell.js draws into (which CSS hides)
  function own(pageId) {
    const main = document.getElementById(`${pageId}-page`);
    let root = main.querySelector(':scope > .lk');
    if (!root) { root = document.createElement('div'); root.className = 'gk-page lk'; main.appendChild(root); }
    return root;
  }
  const wire = (root) => root.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => window.switchPage(b.dataset.go); });

  // ── Home ──
  function subLine(b) {
    const match = b.teamA && b.teamB ? `${b.teamA} vs ${b.teamB}` : '';
    return [b.sportName, b.playerName || match, b.eventStartTime].filter(Boolean).join(' · ');
  }

  function ticket(b) {
    return `<button type="button" class="lk-ticket" data-go="bets"><span class="lk-inner">
      <span class="lk-band">The Gambling King<em>Pending</em></span>
      <span class="lk-body"><b class="lk-pick">${e(b.pick || b.propDescription || 'Bet')}</b><span class="lk-sub">${e(subLine(b))}</span>
      <span class="gk-stats">${[['ODDS', num(b.oddsAmerican), ''], ['WAGER', `${b.units}u`, ''], ['TO WIN', toWin(b), 'gk-up']].map(([a, v, c]) => `<span class="gk-stat"><small>${a}</small><b class="${c}">${e(v)}</b></span>`).join('')}</span></span></span></button>`;
  }

  function parlayRow(b) {
    const legs = b.legs || [];
    const hit = legs.filter(l => l.status === 'win').length, open = legs.filter(l => l.status === 'open').length;
    const sports = [...new Set(legs.map(l => l.sportName).filter(Boolean))].join(', ');
    return `<button type="button" class="lk-row" data-go="bets"><b>${legs.length}-leg parlay${sports ? ` · ${e(sports)}` : ''}</b><span class="gk-up">${hit} hit · ${open} open</span></button>`;
  }

  function drawHome() {
    const root = own('home');
    const g = currentUser.guilds[0];
    const month = new Date().toLocaleString('en-US', { month: 'long' });
    root.innerHTML = `
      ${standalone() ? '' : `<button type="button" class="lk-get" data-go="more">${svg(DOWNLOAD, 28)}<span><b>Get the app</b><small>Add it to your home screen in two taps</small></span>${svg('<path d="M9 5l7 7-7 7"/>', 20)}</button>`}
      <div class="gk-box"><div class="gk-h">${month}</div><div class="gk-stats" data-month><span class="gk-sub">Loading…</span></div></div>
      <div class="gk-row"><div class="gk-h">Open slips</div><button type="button" class="lk-link" data-go="bets">See all</button></div>
      <div class="lk-list" data-open><span class="gk-sub">Loading…</span></div>`;
    wire(root);
    if (!g) return;
    get(`/api/guilds/${g.id}/stats?period=month`).then(s => {
      const o = s.overview || {}, net = Number(o.netUnits || 0), streak = s.streak || {};
      root.querySelector('[data-month]').innerHTML = [
        ['UNITS', units(net), net >= 0 ? 'gk-up' : 'gk-down'],
        ['RECORD', `${o.wins || 0}-${o.losses || 0}`, ''],
        ['STREAK', streak.count ? `${streak.type === 'win' ? 'W' : 'L'}${streak.count}` : '–', streak.type === 'loss' ? 'gk-down' : 'gk-up'],
      ].map(([a, b, c]) => `<div class="gk-stat"><small>${a}</small><b class="${c}">${e(b)}</b></div>`).join('');
    }).catch(() => { root.querySelector('[data-month]').innerHTML = '<span class="gk-sub">Stats unavailable right now.</span>'; });
    get(`/api/guilds/${g.id}/bets?status=open&limit=5`).then(bets => {
      const list = root.querySelector('[data-open]');
      list.innerHTML = bets.length ? bets.slice(0, 5).map(b => (b.betType === 'parlay' ? parlayRow(b) : ticket(b))).join('') : '<div class="gk-box gk-sub">No open slips. Tap Place Bet to add one.</div>';
      wire(list);
    }).catch(() => { root.querySelector('[data-open]').innerHTML = '<span class="gk-sub">Could not load your slips.</span>'; });
  }

  // ── More ──
  let android = null, adminOpen = false;
  function drawMore() {
    const root = own('more');
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const phone = ios || /android/i.test(navigator.userAgent);
    if (android === null) android = !ios && phone;
    const steps = !phone ? ['On your phone, open thegamblingkingapp.com', 'Follow the steps shown there']
      : android ? ['Tap the ⋮ menu in Chrome, top right', 'Choose "Add to Home screen" or "Install app"']
        : ['Tap the Share button in Safari', 'Choose "Add to Home Screen"'];
    const access = window.gkAccess || {};
    const admin = [['reminders', 'Reminders', access.admin], ['announce', 'Announce', access.admin], ['analytics', 'Analytics', access.owner], ['content-studio', 'Content Studio', access.owner]].filter(x => x[2]);
    const tile = (attr, icon, title, sub) => `<button type="button" class="gk-tile" ${attr}>${svg(ICONS[icon], 26)}<b>${title}</b><small>${sub}</small></button>`;
    root.innerHTML = `
      ${standalone() ? '' : `<div class="gk-box"><div class="gk-row"><div class="gk-h">Get the app</div><span class="gk-up">${svg(DOWNLOAD, 24)}</span></div>
        ${phone ? `<span class="lk-sub">Showing ${android ? 'Android' : 'iPhone'} steps</span>` : ''}
        ${steps.map((s, i) => `<div class="lk-step"><i>${i + 1}</i>${s}</div>`).join('')}
        <button type="button" class="gk-gold-btn hidden" data-install>Install now</button>
        ${phone ? `<button type="button" class="lk-link" data-swap>${android ? 'On iPhone?' : 'On Android?'} Show those steps</button>` : ''}</div>`}
      <div class="gk-tiles">
        ${tile('data-go="profile"', 'profile', 'Profile', 'Your slips and streaks')}
        ${tile('data-go="following"', 'following', 'Following', 'Who you tail')}
        ${tile('data-go="lines"', 'lines', 'Lines', 'DraftKings + FanDuel')}
        ${tile('data-go="tools"', 'tools', 'Tools', 'Odds converter')}
        ${tile('data-chat', 'chat', 'Chat', 'Talk to the Court')}
        ${admin.length ? tile('data-admin', 'admin', 'Admin', 'Admins only') : ''}
      </div>
      ${adminOpen ? `<div class="gk-tiles">${admin.map(([id, l]) => tile(`data-go="${id}"`, 'admin', l, 'Admin')).join('')}</div>` : ''}
      <button type="button" class="lk-link" data-logout>Log out</button>`;
    wire(root);
    const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.onclick = fn; };
    on('[data-swap]', () => { android = !android; drawMore(); });
    on('[data-admin]', () => { adminOpen = !adminOpen; drawMore(); });
    on('[data-chat]', () => toggleChatPanel());
    on('[data-logout]', () => { location.href = '/auth/logout'; });
    const install = root.querySelector('[data-install]');
    if (install && typeof deferredPrompt !== 'undefined' && deferredPrompt) { install.classList.remove('hidden'); install.onclick = () => triggerInstall(); }
  }

  // ── My Bets: Open / Settled / Tailed, and cards laid out like the design ──
  function setTab(tab) {
    document.querySelectorAll('#lk-bettabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    const who = document.getElementById('bets-user');
    if (tab === 'tailed') who.value = '__tailed';
    else if (who.value === '__tailed') who.value = '';
    betsStatus = tab === 'tailed' ? '' : tab;
    reloadBets();
  }

  function dressTicket(card) {
    if (card.dataset.lk) return;
    card.dataset.lk = '1';
    const user = card.querySelector('.ticket-brand-user');
    const mine = user && user.textContent.trim() === (currentUser.displayName || currentUser.username || '');
    if (user && mine) user.textContent = 'The Gambling King';
    const sport = card.querySelector('.ticket-sport-badge')?.textContent.trim();
    const match = card.querySelector('.ticket-matchup');
    const time = card.querySelector('.ticket-game-time');
    const parts = [sport, match?.textContent.trim(), time?.textContent.replace('⏰', '').trim()].filter(Boolean);
    const pick = card.querySelector('.ticket-pick');
    if (pick && parts.length) {
      pick.insertAdjacentHTML('afterend', `<div class="lk-sub">${e(parts.join(' · '))}</div>`);
      match?.remove(); time?.remove();
    }
    const close = card.querySelector('.ticket-actions .ticket-btn-win');
    if (close) close.textContent = 'Close Bet';
  }

  function setUpBets() {
    const container = document.querySelector('#bets-page .bets-container');
    const bar = document.createElement('div');
    bar.className = 'gk-seg'; bar.id = 'lk-bettabs';
    bar.innerHTML = [['open', 'Open'], ['settled', 'Settled'], ['tailed', 'Tailed']].map(([v, l]) => `<button type="button" data-tab="${v}" class="${v === 'open' ? 'on' : ''}">${l}</button>`).join('');
    bar.onclick = (ev) => { const b = ev.target.closest('button'); if (b) setTab(b.dataset.tab); };
    container.prepend(bar);
    const filters = container.querySelector('.gk-filters');
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'lk-link'; more.textContent = 'Search and filter';
    more.onclick = () => filters.classList.toggle('lk-open');
    filters.before(more);
    const list = document.getElementById('bets-list');
    new MutationObserver(() => list.querySelectorAll('.ticket').forEach(dressTicket)).observe(list, { childList: true });
    // Only admins have anyone else to show
    const who = document.getElementById('bets-user');
    const sync = () => who.closest('.gk-who').classList.toggle('hidden', who.options.length <= 2);
    new MutationObserver(sync).observe(who, { childList: true });
    sync();
  }

  // ── The Court: Month / Season / All time ──
  function setUpCourt() {
    const bar = document.createElement('div');
    bar.className = 'gk-seg'; bar.id = 'lk-period';
    bar.innerHTML = [['month', 'Month'], ['year', 'Season'], ['', 'All time']].map(([v, l]) => `<button type="button" data-period="${v}" class="${v === 'month' ? 'on' : ''}">${l}</button>`).join('');
    window.lbPeriod = 'month';
    bar.onclick = (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      window.lbPeriod = b.dataset.period;
      bar.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      loadFullLeaderboard();
    };
    document.getElementById('lb-metrics').before(bar);
    // the other rankings stay available, underneath
    document.getElementById('lb-boards').before(document.getElementById('lb-metrics'));
    const wrap = document.getElementById('lb-table-wrap');
    new MutationObserver(() => {
      const me = currentUser.displayName || currentUser.username;
      wrap.querySelectorAll('.lb-pod, .lb-entry').forEach(row => row.classList.toggle('lk-me', row.querySelector('.lb-entry-name')?.textContent === me));
      // "+31.6u this month" under the leader, when the board is by units
      const top = wrap.querySelector('.lb-pod-1 .lb-entry-primary');
      if (top && document.getElementById('lb-category').value === 'netUnits') top.dataset.after = { month: ' this month', year: ' this season', '': ' all time' }[window.lbPeriod];
    }).observe(wrap, { childList: true });
  }

  function build() {
    document.body.classList.add('lkon');
    const header = document.querySelector('.app-header');
    header.querySelector('.gk-crown').outerHTML = CROWN;
    const profile = document.createElement('button');
    profile.type = 'button'; profile.className = 'lk-profile'; profile.setAttribute('aria-label', 'Profile');
    profile.innerHTML = svg(PERSON);
    profile.onclick = () => window.switchPage('profile');
    header.appendChild(profile);
    setUpBets();
    setUpCourt();
    const shown = window.switchPage;
    window.switchPage = function (name) {
      shown(name);
      header.querySelector('.header-title').textContent = TITLES[name] || (name === 'install' ? 'More' : 'The Gambling King');
      if (name === 'home') drawHome();
      if (name === 'more' || name === 'install') drawMore();
    };
    window.switchPage(location.hash.replace('#', '') || 'home');
  }

  // shell.js builds first; wait for its bottom bar
  const timer = setInterval(() => { if (document.querySelector('.gk-nav')) { clearInterval(timer); build(); } }, 100);
})();
