// King-themed (black + gold) invite background: node scripts/make-invite-king.js <outDir>
// Writes invite-king.png (clean, for upload) and invite-king-sim.png (with a stand-in invite card).
const fs = require('fs');
const path = require('path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const FD = path.join(__dirname, '..', 'src', 'fonts', 'cards');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-800-italic.woff'), 'BarlowI');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-800-normal.woff'), 'BarlowB');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-600-normal.woff'), 'BarlowM');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-500-normal.woff'), 'BarlowR');
const out = process.argv[2] || 'previews';
fs.mkdirSync(out, { recursive: true });
const W = 1920, H = 1080;
const G = ['#fbeaa0', '#e6b93c', '#a97a14'], GOLD = '#e6b93c', CREAM = '#f2e6c4', DIM = '#a38a52', GREEN = '#5fe0a0';
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const gg = (ctx, y0, y1) => { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, G[0]); g.addColorStop(0.5, G[1]); g.addColorStop(1, G[2]); return g; };
function txt(ctx, s, x, y, size, color, align = 'left', font = 'BarlowM', ls = 3) { ctx.font = `${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.letterSpacing = `${ls}px`; ctx.fillText(s, x, y); ctx.letterSpacing = '0px'; }
function crown(ctx, cx, cy, w) {
  const h = w * 0.72, x = cx - w / 2, y = cy - h / 2;
  ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x - w * 0.04, y + h * 0.18); ctx.lineTo(x + w * 0.26, y + h * 0.55); ctx.lineTo(x + w * 0.5, y);
  ctx.lineTo(x + w * 0.74, y + h * 0.55); ctx.lineTo(x + w * 1.04, y + h * 0.18); ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fillStyle = gg(ctx, y, y + h); ctx.fill();
  for (const dx of [-0.04, 0.5, 1.04]) { ctx.beginPath(); ctx.arc(x + w * dx, dx === 0.5 ? y - h * 0.06 : y + h * 0.14, w * 0.045, 0, 7); ctx.fill(); }
}
function brackets(ctx, x, y, w, h, L = 24) {
  ctx.strokeStyle = gg(ctx, y, y + h); ctx.lineWidth = 3;
  for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) { ctx.beginPath(); ctx.moveTo(px + dx * L, py); ctx.lineTo(px, py); ctx.lineTo(px, py + dy * L); ctx.stroke(); }
}
function panel(ctx, x, y, w, h, title) {
  ctx.fillStyle = 'rgba(14,11,5,0.86)'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(230,185,60,0.28)'; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, w, h); brackets(ctx, x, y, w, h);
  txt(ctx, title, x + 28, y + 44, 26, GOLD, 'left', 'BarlowB', 6);
  ctx.fillStyle = 'rgba(230,185,60,0.25)'; ctx.fillRect(x + 28, y + 58, w - 56, 1.5);
}
function trace(ctx, pts) {
  ctx.strokeStyle = 'rgba(230,185,60,0.5)'; ctx.lineWidth = 2; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
  ctx.fillStyle = GOLD; for (const [x, y] of [pts[0], pts[pts.length - 1]]) { ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill(); ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
}
function check(ctx, x, y) { ctx.strokeStyle = GOLD; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 8, y); ctx.lineTo(x + 22, y - 18); ctx.stroke(); ctx.lineCap = 'butt'; }

function build(sim) {
  const cv = createCanvas(W, H), ctx = cv.getContext('2d');
  ctx.fillStyle = '#070503'; ctx.fillRect(0, 0, W, H);
  for (const [gx, gy, c, r] of [[W / 2, H / 2, 'rgba(230,185,60,0.22)', 800], [200, 150, 'rgba(230,185,60,0.10)', 500], [1720, 930, 'rgba(230,185,60,0.12)', 560]]) { const g = ctx.createRadialGradient(gx, gy, 10, gx, gy, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  // fine gold grid + sunburst rays from centre
  ctx.save(); ctx.translate(W / 2, H / 2); ctx.globalAlpha = 0.05; ctx.fillStyle = GOLD;
  for (let i = 0; i < 48; i++) { ctx.rotate(Math.PI / 24); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(1500, -26); ctx.lineTo(1500, 26); ctx.closePath(); ctx.fill(); } ctx.restore();
  ctx.strokeStyle = 'rgba(230,185,60,0.06)'; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 25) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 25) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  trace(ctx, [[530, 350], [650, 350], [700, 400], [700, 470], [740, 510]]);
  trace(ctx, [[530, 740], [650, 740], [700, 690], [700, 620], [740, 580]]);
  trace(ctx, [[1390, 350], [1270, 350], [1220, 400], [1220, 470], [1180, 510]]);
  trace(ctx, [[1390, 740], [1270, 740], [1220, 690], [1220, 620], [1180, 580]]);

  // header
  crown(ctx, W / 2, 92, 80);
  ctx.textAlign = 'center'; ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
  ctx.font = 'italic 800 140px BarlowI'; ctx.fillStyle = gg(ctx, 120, 230); ctx.fillText('JUST MAKE MONEY', W / 2, 230); ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  txt(ctx, 'THE GAMBLING KING  ·  EVERY BET TRACKED  ·  EVERY SLIP GRADED', W / 2 + 4, 281, 26, CREAM, 'center', 'BarlowM', 10);

  // left: what it does
  panel(ctx, 70, 305, 460, 300, 'WHAT WE DO');
  ['Live bet slips, posted instantly', 'Auto-graded wins and losses', 'Parlays up to 20 legs', 'Props, futures, first scorers'].forEach((s, i) => { check(ctx, 104, 392 + i * 56); txt(ctx, s, 146, 394 + i * 56, 29, CREAM, 'left', 'BarlowM', 1.5); });
  panel(ctx, 70, 640, 460, 190, 'EVERY LEAGUE');
  [['NFL', 'NBA', 'NHL', 'MLB'], ['UFC', 'EPL', 'NCAA', '+ MORE']].forEach((row, r) => row.forEach((s, i) => {
    const x = 98 + i * 106, y = 700 + r * 56; ctx.strokeStyle = 'rgba(230,185,60,0.45)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(x, y, 94, 40, 6); ctx.stroke(); txt(ctx, s, x + 47, y + 29, 22, GOLD, 'center', 'BarlowB', 2);
  }));

  // right: ledger
  panel(ctx, 1390, 305, 460, 300, 'THE LEDGER');
  txt(ctx, 'NET PROFIT', 1418, 408, 17, DIM, 'left', 'BarlowM', 5);
  ctx.font = 'italic 800 74px BarlowI'; ctx.fillStyle = gg(ctx, 420, 490); ctx.textAlign = 'left'; ctx.fillText('+$48,260', 1418, 485);
  const x0 = 1418, y0 = 505, w0 = 404, h0 = 78, pts = []; let v = 0.15;
  for (let i = 0; i < 28; i++) { v += 0.03 + (rnd() - 0.38) * 0.1; v = Math.max(0.05, Math.min(0.98, v)); pts.push([x0 + i / 27 * w0, y0 + h0 - v * h0]); }
  const fg = ctx.createLinearGradient(0, y0, 0, y0 + h0); fg.addColorStop(0, 'rgba(230,185,60,0.35)'); fg.addColorStop(1, 'rgba(230,185,60,0)');
  ctx.beginPath(); ctx.moveTo(x0, y0 + h0); pts.forEach(p => ctx.lineTo(...p)); ctx.lineTo(x0 + w0, y0 + h0); ctx.fillStyle = fg; ctx.fill();
  ctx.strokeStyle = GOLD; ctx.lineWidth = 3.5; ctx.shadowColor = GOLD; ctx.shadowBlur = 14; ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke(); ctx.shadowBlur = 0;
  panel(ctx, 1390, 640, 460, 190, 'THE RECORD');
  [['WIN RATE', '63.4%', 1418], ['ROI', '+21.8%', 1550], ['STREAK', 'W7', 1700]].forEach(([l, val, x]) => { txt(ctx, l, x, 722, 17, DIM, 'left', 'BarlowM', 4); ctx.font = 'italic 800 52px BarlowI'; ctx.fillStyle = gg(ctx, 735, 790); ctx.textAlign = 'left'; ctx.fillText(val, x, 782); });

  // ticker
  ctx.fillStyle = 'rgba(14,11,5,0.92)'; ctx.fillRect(0, 930, W, 78); ctx.fillStyle = 'rgba(230,185,60,0.45)'; ctx.fillRect(0, 930, W, 2); ctx.fillRect(0, 1008, W, 2);
  const items = ['NBA +4.5  WIN', 'NHL O6.5  WIN', 'MLB ML  WIN', 'NFL -3  WIN', 'UFC ITD  WIN', 'EPL BTTS  WIN', 'NCAAF +7  WIN', 'PARLAY x6  WIN']; let tx = 40;
  for (let k = 0; k < 2; k++) for (const it of items) { ctx.font = '600 30px BarlowM'; ctx.letterSpacing = '4px'; const w = ctx.measureText(it).width; txt(ctx, it, tx, 980, 30, GOLD, 'left', 'BarlowM', 4); ctx.fillStyle = DIM; ctx.beginPath(); ctx.moveTo(tx + w + 44, 962); ctx.lineTo(tx + w + 52, 971); ctx.lineTo(tx + w + 44, 980); ctx.lineTo(tx + w + 36, 971); ctx.fill(); tx += w + 90; }
  const fade = ctx.createLinearGradient(0, 0, W, 0); fade.addColorStop(0, 'rgba(7,5,3,1)'); fade.addColorStop(0.08, 'rgba(7,5,3,0)'); fade.addColorStop(0.92, 'rgba(7,5,3,0)'); fade.addColorStop(1, 'rgba(7,5,3,1)'); ctx.fillStyle = fade; ctx.fillRect(0, 931, W, 77);

  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.66); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.6)'); ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  const f = ctx.createLinearGradient(0, 0, W, H); f.addColorStop(0, G[0]); f.addColorStop(0.5, G[2]); f.addColorStop(1, G[0]);
  ctx.strokeStyle = f; ctx.lineWidth = 6; ctx.strokeRect(30, 30, W - 60, H - 60); ctx.strokeStyle = 'rgba(251,234,160,0.3)'; ctx.lineWidth = 2; ctx.strokeRect(46, 46, W - 92, H - 92);

  if (sim) {
    const cw = 520, ch = 330, cx = (W - cw) / 2, cy = (H - ch) / 2 - 30;
    ctx.fillStyle = '#313338'; ctx.beginPath(); ctx.roundRect(cx, cy, cw, ch, 14); ctx.fill();
    ctx.fillStyle = '#1e1f22'; ctx.beginPath(); ctx.arc(W / 2, cy + 80, 46, 0, 7); ctx.fill(); crown(ctx, W / 2, cy + 80, 56);
    txt(ctx, "You've been invited to join", W / 2, cy + 170, 24, '#b5bac1', 'center', 'BarlowM', 0); txt(ctx, 'The Gambling King', W / 2, cy + 215, 40, '#fff', 'center', 'BarlowB', 0);
    ctx.fillStyle = '#5865f2'; ctx.beginPath(); ctx.roundRect(cx + 40, cy + 250, cw - 80, 50, 8); ctx.fill(); txt(ctx, 'Accept Invite', W / 2, cy + 284, 26, '#fff', 'center', 'BarlowM', 0);
  }
  return cv.toBuffer('image/png');
}
fs.writeFileSync(path.join(out, 'invite-king.png'), build(false));
fs.writeFileSync(path.join(out, 'invite-king-sim.png'), build(true));
console.log('wrote', out);
