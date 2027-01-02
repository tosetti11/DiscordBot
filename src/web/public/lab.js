// Lines Lab page: draws the owner's private report from /api/lab.
(() => {
  const app = document.getElementById('app');
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const u = (n) => `${n > 0 ? '+' : ''}${Number(n).toFixed(2)}u`;
  const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
  const rec = (s) => `${s.w}-${s.l}${s.p ? `-${s.p}` : ''}`;
  const day = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
  const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const ICON = { edge: '▲', watch: '●', losing: '▼', none: '–', early: '…' };
  const badge = (v) => `<span class="badge ${e(v.tag)}"><span aria-hidden="true">${ICON[v.tag] || ''}</span>${e(v.text)}</span>`;

  // Running units: one gold line, a zero line, and a hover that reads out the day and the total
  let chartId = 0;
  function chart(points) {
    if (!points || points.length < 2) return '<div class="empty">The chart starts after two graded picks.</div>';
    const W = 600, H = 150, P = { l: 6, r: 50, t: 12, b: 18 };
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys);
    const X = (x) => P.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r);
    const Y = (y) => P.t + (1 - (y - lo) / Math.max(0.01, hi - lo)) * (H - P.t - P.b);
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
    const last = points[points.length - 1];
    const id = `c${++chartId}`;
    setTimeout(() => hover(id, points, X, Y, W), 0);
    return `<div class="chart" id="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Running units, ${e(u(last[1]))} after ${points.length} picks">
      <line x1="${P.l}" x2="${W - P.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="#3A2E10" stroke-width="1"/>
      <text x="${W - P.r + 6}" y="${Y(0) + 4}" fill="#9C9275" font-size="11" font-family="Barlow">0</text>
      <path d="${path}" fill="none" stroke="#E9C35A" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(last[0])}" cy="${Y(last[1])}" r="4" fill="#E9C35A" stroke="#171207" stroke-width="2"/>
      <text x="${W - P.r + 6}" y="${Y(last[1]) + 4}" fill="#F7F0DC" font-size="12" font-weight="700" font-family="Barlow">${e(u(last[1]))}</text>
      <text x="${P.l}" y="${H - 3}" fill="#9C9275" font-size="11" font-family="Barlow">${e(day(x0))}</text>
      <text x="${W - P.r}" y="${H - 3}" fill="#9C9275" font-size="11" font-family="Barlow" text-anchor="end">${e(day(x1))}</text>
      <line class="x" y1="${P.t}" y2="${H - P.b}" stroke="#C9BD98" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>
      <circle class="dot" r="5" fill="#E9C35A" stroke="#171207" stroke-width="2" visibility="hidden"/>
      <rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>
    </svg><div class="tip"></div></div>`;
  }
  function hover(id, points, X, Y, W) {
    const box = document.getElementById(id);
    if (!box) return;
    const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), xl = svg.querySelector('.x'), dot = svg.querySelector('.dot');
    const show = (clientX) => {
      const r = svg.getBoundingClientRect();
      const vx = ((clientX - r.left) / r.width) * W;
      let i = 0;
      for (let k = 1; k < points.length; k++) if (Math.abs(X(points[k][0]) - vx) < Math.abs(X(points[i][0]) - vx)) i = k;
      const [t, v] = points[i], px = X(t), py = Y(v);
      xl.setAttribute('x1', px); xl.setAttribute('x2', px); xl.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', px); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
      tip.style.display = 'block';
      tip.style.left = `${(px / W) * r.width}px`;
      tip.style.top = `${(py / 150) * r.height}px`;
      tip.textContent = `${day(t)} · pick ${i + 1} · ${u(v)}`;
    };
    const hide = () => { tip.style.display = 'none'; xl.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
    svg.addEventListener('mousemove', ev => show(ev.clientX));
    svg.addEventListener('mouseleave', hide);
    svg.addEventListener('touchstart', ev => show(ev.touches[0].clientX), { passive: true });
    svg.addEventListener('touchmove', ev => show(ev.touches[0].clientX), { passive: true });
    svg.addEventListener('touchend', hide);
  }

  const statBlock = (s, label) => `<div class="rec">
    <div><b>${rec(s)}</b><span>${e(label)}</span></div>
    <div><b class="${cls(s.units)}">${u(s.units)}</b><span>Units, 1 each</span></div>
    <div><b class="${cls(s.roi)}">${s.roi > 0 ? '+' : ''}${s.roi}%</b><span>Return</span></div>
    <div><b>${s.n}</b><span>Graded</span></div></div>`;
  const table = (rows, first) => (rows.length ? `<table><thead><tr><th>${e(first)}</th><th>Record</th><th class="n">Units</th><th class="n">Return</th></tr></thead><tbody>${rows.map(r => `<tr><td>${e(r.label.replace(/^[a-e]\. /, ''))}</td><td>${rec(r)}</td><td class="n ${cls(r.units)}">${u(r.units)}</td><td class="n ${cls(r.roi)}">${r.roi}%</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing graded yet.</div>');
  const results = (rows) => (rows.length ? `<table><thead><tr><th>Day</th><th>Pick</th><th>Final</th><th class="n">Result</th></tr></thead><tbody>${rows.map(r => `<tr><td>${e(day(r.start))}</td><td>${e(r.pick)}<div class="muted small">${e(r.matchup || '')}</div></td><td>${e(r.final || '')}</td><td class="n"><span class="res ${e(r.res)}">${e(r.res)}</span> <span class="${cls(r.units)}">${u(r.units)}</span></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No graded picks yet.</div>');
  const clvLine = (c, unit) => (c.n ? `<b>${c.avg > 0 ? '+' : ''}${c.avg}</b> ${unit} on average, better than the close ${c.beat}% of the time (${c.n} picks)` : 'Measured from today on: needs a pick and its closing line.');

  function draw(d) {
    const mw = d.moveWatch, c = d.coverage;
    const ideas = d.ideas.map(i => `<div class="card ${i.control ? 'control' : ''}">
      <div class="row"><h3>${e(i.name)}</h3>${i.control ? '<span class="badge none">Comparison</span>' : badge(i.verdict)}</div>
      <div class="sub small" style="margin-top:6px">${e(i.about)}</div>
      ${statBlock(i.tracked, 'Since tracking began')}
      ${i.early ? `<div class="small" style="margin-top:4px">Price vs the closing line: ${clvLine(i.clv, 'points')}</div>` : ''}
      ${chart(i.curve)}
      ${i.before.n ? `<div class="muted small" style="margin-top:6px">Before tracking: ${rec(i.before)}, ${u(i.before.units)}${i.found ? '. This idea came from that data, so it proves nothing.' : ''}</div>` : ''}
      ${i.waiting ? `<div class="muted small">${i.waiting} waiting on a final score.</div>` : ''}
      <details><summary>Latest graded picks</summary>${results(i.recent)}</details>
    </div>`).join('');

    const pickRow = (t) => `<div class="pick"><div><b>${e(t.pick)}</b><div class="sub small">${e(t.matchup)} &middot; ${e(when(t.start))} ET</div></div><div class="small" style="text-align:right"><div>${e(t.idea)}</div><div class="muted">${e(t.why)} &middot; ${e(t.book)}</div></div></div>`;
    const SHOW = 12;
    const more = d.today.slice(SHOW);
    const today = d.today.length ? d.today.slice(0, SHOW).map(pickRow).join('') + (more.length ? `<details><summary>${more.length} more, later games</summary><div class="today" style="margin-top:8px">${more.map(pickRow).join('')}</div></details>` : '') : '<div class="empty">Nothing fits an idea right now. Lines are checked every 15 minutes.</div>';

    app.innerHTML = `
      <div class="sub" style="margin-top:6px">Every line the boards pull is saved here and graded against final scores. Updated ${e(when(d.updatedAt))} ET.</div>
      <div class="tiles">
        <div class="tile"><b>${c.games}</b><span>Games saved</span></div>
        <div class="tile"><b>${c.graded}</b><span>Final scores in</span></div>
        <div class="tile"><b>${c.leans}</b><span>Move Watch picks</span></div>
        <div class="tile"><b>${e(day(d.since))}</b><span>Tracking since</span></div>
      </div>
      <div class="note"><b>How to read this.</b> Each idea gets graded at the closing line, 1 unit a pick, except the two early NBA ideas: they lock in the price the moment they fire, and show how that price did against the close. Only results <b>since tracking began</b> count, because ideas found by digging through old data always look good. An edge is called only when a record that good would come from luck about 1 time in 40, and not before 40 picks. A pick that beats the closing line is the earliest sign of a real edge, long before the wins show it.</div>

      <h2>Edge ideas</h2>
      <div class="ideas">${ideas}</div>

      <h2>What the lab likes next</h2>
      <div class="sub small" style="margin-bottom:8px">Games still to start that fit an idea at the latest line, soonest first. Lines can still move: most ideas are graded at the closing line, and the early NBA ideas at the price shown when they fired.</div>
      <div class="today">${today}</div>

      <h2>Move Watch: the boards' picks</h2>
      <div class="card">
        <div class="row"><h3>Every pick shown on the boards</h3>${badge(mw.verdict)}</div>
        <div class="sub small" style="margin-top:6px">Graded at the price each pick showed. Since Dec 14${d.nhlRealMlFrom ? `; hockey moneylines since ${e(day(d.nhlRealMlFrom))}, because until then the feed gave regulation-time prices` : ''}.</div>
        ${statBlock(mw.all, 'All picks')}
        ${chart(mw.curve)}
        <div class="small" style="margin-top:8px"><div>Moneylines vs the close: ${clvLine(mw.clv.ml, 'win-chance points')}</div><div>Spreads and totals vs the close: ${clvLine(mw.clv.lines, 'points')}</div></div>
        ${mw.waiting ? `<div class="muted small">${mw.waiting} waiting on a final score.</div>` : ''}
      </div>
      <div class="grid2" style="margin-top:12px">
        <div class="card"><h3>By league and bet</h3>${table(mw.byLeague, 'Bet')}</div>
        <div class="card"><h3>Hockey moneyline by price</h3>${table(mw.nhlPrice, 'Price')}
          <h3 style="margin-top:16px">When a line flipped back</h3>${table(mw.flip, 'Pick')}</div>
      </div>
      <div class="card" style="margin-top:12px"><h3>Latest Move Watch results</h3>${results(d.recentMoveWatch)}</div>`;
  }

  fetch('/api/lab', { credentials: 'same-origin' }).then(async (r) => {
    if (r.status === 401) { app.innerHTML = '<p class="sub">Sign in with Discord to open the lab.</p><a class="btn" href="/auth/login?redirect=/lab">Sign in with Discord</a>'; return; }
    if (r.status === 403) { app.innerHTML = '<p class="sub">This page is only for the owner.</p>'; return; }
    if (!r.ok) throw new Error('bad response');
    draw(await r.json());
  }).catch(() => { app.innerHTML = '<p class="sub">The lab is unavailable right now. Try again in a minute.</p>'; });
})();
