// Lines board renderer (black + gold King look). render({ title, games, moneylineOnly, updatedAt, limit }) -> PNG buffer.
// Each game: { away, home, start, spread, total, ml (DraftKings), fd:{spread,total,ml} (FanDuel), move:{spread,total,mlHome,mlAway} (DraftKings movement) }
const path = require('path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { prob } = require('../services/lineMovement');

const FD = path.join(__dirname, '..', 'fonts', 'cards');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-800-italic.woff'), 'BarlowI');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-800-normal.woff'), 'BarlowB');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-600-normal.woff'), 'BarlowM');
GlobalFonts.registerFromPath(path.join(FD, 'barlow-condensed-latin-500-normal.woff'), 'BarlowR');

const W = 1450;
const G = ['#fbeaa0', '#e6b93c', '#a97a14'];
const GOLD = '#e6b93c', CREAM = '#f2e6c4', DIM = '#a38a52', HOT = '#ff8a3d', BEST = '#ffd25a', SOFT = '#cdbf98';
const HEAD = 176, COLHEAD = 70, DATEROW = 46, ROW = 96, FOOT = 112;

// Movement worth highlighting
const BIG = { spread: 1.5, total: 2, ml: 4 };

// Each market has a DraftKings cell (with room for the move arrow) and a FanDuel cell
const COLUMNS = {
  spread: { label: 'SPREAD', dk: { x: 470, w: 195 }, fd: { x: 668, w: 125 } },
  total: { label: 'TOTAL', dk: { x: 808, w: 205 }, fd: { x: 1015, w: 150 } },
  ml: { label: 'MONEYLINE', dk: { x: 1185, w: 150 }, fd: { x: 1340, w: 90 } },
};
// Fights have a moneyline only, so it gets the room
const ML_ONLY = { ml: { label: 'MONEYLINE', dk: { x: 640, w: 200 }, fd: { x: 860, w: 130 } } };

const gold = (ctx, y0, y1) => { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, G[0]); g.addColorStop(0.5, G[1]); g.addColorStop(1, G[2]); return g; };
function txt(ctx, s, x, y, size, color, align = 'left', font = 'BarlowM', ls = 1) {
  ctx.font = `${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.letterSpacing = `${ls}px`;
  ctx.fillText(s, x, y); ctx.letterSpacing = '0px';
}
function fit(ctx, s, maxW, size, font) {
  let px = size;
  ctx.font = `${px}px ${font}`;
  while (ctx.measureText(s).width > maxW && px > 18) { px -= 1; ctx.font = `${px}px ${font}`; }
  return px;
}
function crown(ctx, cx, cy, w) {
  const h = w * 0.72, x = cx - w / 2, y = cy - h / 2;
  ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x - w * 0.04, y + h * 0.18); ctx.lineTo(x + w * 0.26, y + h * 0.55); ctx.lineTo(x + w * 0.5, y);
  ctx.lineTo(x + w * 0.74, y + h * 0.55); ctx.lineTo(x + w * 1.04, y + h * 0.18); ctx.lineTo(x + w, y + h); ctx.closePath();
  ctx.fillStyle = gold(ctx, y, y + h); ctx.fill();
  for (const dx of [-0.04, 0.5, 1.04]) { ctx.beginPath(); ctx.arc(x + w * dx, dx === 0.5 ? y - h * 0.06 : y + h * 0.14, w * 0.045, 0, 7); ctx.fill(); }
}
function triangle(ctx, cx, cy, size, up, color) {
  ctx.fillStyle = color; ctx.beginPath();
  if (up) { ctx.moveTo(cx, cy - size); ctx.lineTo(cx + size, cy + size * 0.8); ctx.lineTo(cx - size, cy + size * 0.8); }
  else { ctx.moveTo(cx, cy + size); ctx.lineTo(cx + size, cy - size * 0.8); ctx.lineTo(cx - size, cy - size * 0.8); }
  ctx.closePath(); ctx.fill();
}

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const lineText = (n) => (n == null ? '-' : n === 0 ? 'PK' : signed(n));
const odds = (n) => (n == null ? '' : signed(n));
const num = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/** Arrow (up = number went up) and amount, right-aligned to x. */
function marker(ctx, x, y, delta, text, hot) {
  if (!delta) return;
  const color = hot ? HOT : GOLD;
  txt(ctx, text, x, y + 8, 21, color, 'right', 'BarlowB', 0.5);
  const w = ctx.measureText(text).width;
  triangle(ctx, x - w - 11, y, 6.5, delta > 0, color);
}

// Which book has the better number for the bettor: 'dk', 'fd', or null when level / unknown.
// A higher line is better when `higherLine` (spread, under); otherwise a lower one is (over). Ties go to the better price.
function better(a, b, higherLine) {
  const [al, ap] = a, [bl, bp] = b;
  if (al == null || bl == null) return null;
  if (al !== bl) return (al > bl) === higherLine ? 'dk' : 'fd';
  if (ap == null || bp == null || ap === bp) return null;
  return prob(ap) < prob(bp) ? 'dk' : 'fd';
}
const bestMl = (a, b) => (a == null || b == null || a === b ? null : prob(a) < prob(b) ? 'dk' : 'fd');

function drawGame(ctx, g, y, cols) {
  const top = y + 30, bot = y + 74;
  const fd = g.fd || { spread: {}, total: {}, ml: {} };
  const m = g.move || {};

  // time + teams
  txt(ctx, g.timeLabel, 40, y + 56, 32, GOLD, 'left', 'BarlowB', 1);
  const teamX = 176, firstCol = cols.spread ? cols.spread.dk.x : cols.ml.dk.x;
  for (const [name, rank, yy] of [[g.away, g.awayRank, top], [g.home, g.homeRank, bot]]) {
    const label = (rank ? `#${rank} ` : '') + name.toUpperCase(); // ranked college teams show their AP number
    const px = fit(ctx, label, firstCol - teamX - 26, 34, 'BarlowB');
    txt(ctx, label, teamX, yy + 10, px, CREAM, 'left', 'BarlowB', 1);
  }

  const shade = (c, hot) => { if (hot) { ctx.fillStyle = 'rgba(255,138,61,0.10)'; ctx.fillRect(c.dk.x - 6, y + 6, c.fd.x + c.fd.w - c.dk.x - 2, ROW - 12); } };
  // A line cell: big number, small price; the better book's number is brighter
  const cell = (x, yy, line, price, isBest) => {
    txt(ctx, line, x, yy + 10, 33, isBest ? BEST : CREAM, 'left', 'BarlowB', 0.5);
    ctx.font = '33px BarlowB';
    const w = ctx.measureText(line).width + 0.5 * line.length;
    if (price) txt(ctx, price, x + w + 10, yy + 8, 23, isBest ? BEST : DIM, 'left', 'BarlowM', 0.5);
  };

  if (cols.spread) {
    const c = cols.spread;
    const homeLine = g.spread.homeLine, awayLine = g.spread.awayLine ?? (homeLine == null ? null : -homeLine);
    const fHome = fd.spread.homeLine, fAway = fd.spread.awayLine ?? (fHome == null ? null : -fHome);
    const hot = Math.abs(m.spread || 0) >= BIG.spread;
    shade(c, hot);
    const bAway = better([awayLine, g.spread.awayOdds], [fAway, fd.spread.awayOdds], true);
    const bHome = better([homeLine, g.spread.homeOdds], [fHome, fd.spread.homeOdds], true);
    cell(c.dk.x + 6, top, lineText(awayLine), odds(g.spread.awayOdds), bAway === 'dk');
    cell(c.dk.x + 6, bot, lineText(homeLine), odds(g.spread.homeOdds), bHome === 'dk');
    cell(c.fd.x, top, lineText(fAway), odds(fd.spread.awayOdds), bAway === 'fd');
    cell(c.fd.x, bot, lineText(fHome), odds(fd.spread.homeOdds), bHome === 'fd');
    if (m.spread && homeLine != null) { // each team's own line moved by the opposite amount
      marker(ctx, c.dk.x + c.dk.w - 8, top, -m.spread, num(Math.abs(m.spread)), hot);
      marker(ctx, c.dk.x + c.dk.w - 8, bot, m.spread, num(Math.abs(m.spread)), hot);
    }
  }

  if (cols.total) {
    const c = cols.total;
    const t = g.total, f = fd.total;
    const hot = Math.abs(m.total || 0) >= BIG.total;
    shade(c, hot);
    const bOver = better([t.line, t.overOdds], [f.line, f.overOdds], false);
    const bUnder = better([t.line, t.underOdds], [f.line, f.underOdds], true);
    cell(c.dk.x + 6, top, t.line == null ? '-' : `O ${t.line}`, odds(t.overOdds), bOver === 'dk');
    cell(c.dk.x + 6, bot, t.line == null ? '-' : `U ${t.line}`, odds(t.underOdds), bUnder === 'dk');
    cell(c.fd.x, top, f.line == null ? '-' : `O ${f.line}`, odds(f.overOdds), bOver === 'fd');
    cell(c.fd.x, bot, f.line == null ? '-' : `U ${f.line}`, odds(f.underOdds), bUnder === 'fd');
    if (m.total && t.line != null) marker(ctx, c.dk.x + c.dk.w - 8, y + ROW / 2, m.total, num(Math.abs(m.total)), hot);
  }

  {
    const c = cols.ml;
    const awayHot = Math.abs(m.mlAway || 0) >= BIG.ml, homeHot = Math.abs(m.mlHome || 0) >= BIG.ml;
    shade(c, awayHot || homeHot);
    const bAway = bestMl(g.ml.away, fd.ml.away), bHome = bestMl(g.ml.home, fd.ml.home);
    cell(c.dk.x + 6, top, odds(g.ml.away) || '-', '', bAway === 'dk');
    cell(c.dk.x + 6, bot, odds(g.ml.home) || '-', '', bHome === 'dk');
    cell(c.fd.x, top, odds(fd.ml.away) || '-', '', bAway === 'fd');
    cell(c.fd.x, bot, odds(fd.ml.home) || '-', '', bHome === 'fd');
    if (g.ml.away != null && m.mlAway && Math.abs(m.mlAway) >= 1) marker(ctx, c.dk.x + c.dk.w - 8, top, m.mlAway, `${Math.abs(m.mlAway)}%`, awayHot);
    if (g.ml.home != null && m.mlHome && Math.abs(m.mlHome) >= 1) marker(ctx, c.dk.x + c.dk.w - 8, bot, m.mlHome, `${Math.abs(m.mlHome)}%`, homeHot);
  }

  ctx.fillStyle = 'rgba(230,185,60,0.14)'; ctx.fillRect(40, y + ROW - 1, W - 80, 1);
}

const WATCH_TOP = 70, WATCH_ROW = 92, WATCH_GAP = 18;

// The Move Watch spot: the bets the market is moving toward, best price across both books
function drawWatch(ctx, watch, y0) {
  const h = WATCH_TOP + Math.max(watch.length, 1) * WATCH_ROW;
  ctx.fillStyle = 'rgba(255,138,61,0.07)'; ctx.fillRect(40, y0 + 6, W - 80, h);
  ctx.strokeStyle = 'rgba(255,138,61,0.45)'; ctx.lineWidth = 2; ctx.strokeRect(40, y0 + 6, W - 80, h);
  triangle(ctx, 66, y0 + 40, 11, true, HOT);
  txt(ctx, 'MOVE WATCH', 90, y0 + 50, 34, HOT, 'left', 'BarlowB', 6);
  txt(ctx, 'WHERE THE MARKET IS MOVING  ·  A LEAN FROM LINE MOVEMENT, NOT ADVICE OR A GUARANTEE', 360, y0 + 48, 19, SOFT, 'left', 'BarlowM', 2);

  if (!watch.length) {
    txt(ctx, 'NO BIG MOVES YET  ·  WATCHING EVERY 15 MINUTES', 66, y0 + WATCH_TOP + 52, 28, DIM, 'left', 'BarlowB', 4);
    return;
  }
  watch.forEach((w, i) => {
    const y = y0 + WATCH_TOP + i * WATCH_ROW;
    ctx.fillStyle = 'rgba(255,138,61,0.30)'; ctx.fillRect(60, y + 8, W - 120, 1);
    txt(ctx, String(i + 1), 66, y + 62, 44, HOT, 'left', 'BarlowI', 0);
    const pick = w.pick.toUpperCase();
    const px = fit(ctx, pick, 760, 42, 'BarlowB');
    txt(ctx, pick, 112, y + 50, px, BEST, 'left', 'BarlowB', 1);
    txt(ctx, w.why.toUpperCase(), 112, y + 78, 20, CREAM, 'left', 'BarlowM', 2);
    txt(ctx, w.book.toUpperCase(), W - 70, y + 44, 26, GOLD, 'right', 'BarlowB', 3);
    txt(ctx, `${w.matchup}  ·  ${w.when}`.toUpperCase(), W - 70, y + 76, 19, DIM, 'right', 'BarlowM', 2);
  });
}

const ET = 'America/New_York';
const dateLabel = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
const timeLabel = (iso) => new Date(iso).toLocaleTimeString('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });

function render({ title, games = [], watch, moneylineOnly = false, updatedAt = new Date(), limit = 14, subtitle = 'DRAFTKINGS + FANDUEL' }) {
  const cols = moneylineOnly ? ML_ONLY : COLUMNS;
  const shown = games.slice(0, limit).map(g => ({ ...g, timeLabel: timeLabel(g.start), day: dateLabel(g.start) }));

  const days = [...new Set(shown.map(g => g.day))];
  const body = shown.length ? days.length * DATEROW + shown.length * ROW : 130;
  const watchH = watch ? WATCH_TOP + Math.max(watch.length, 1) * WATCH_ROW + WATCH_GAP : 0;
  const H = HEAD + watchH + COLHEAD + body + FOOT;
  const cv = createCanvas(W, H), ctx = cv.getContext('2d');

  // background: near black, gold glow, fine grid
  ctx.fillStyle = '#070503'; ctx.fillRect(0, 0, W, H);
  for (const [gx, gy, c, r] of [[W / 2, 40, 'rgba(230,185,60,0.20)', 800], [120, H - 80, 'rgba(230,185,60,0.07)', 420]]) {
    const g = ctx.createRadialGradient(gx, gy, 10, gx, gy, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  ctx.strokeStyle = 'rgba(230,185,60,0.045)'; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 25) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 25) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // header
  crown(ctx, 78, 78, 64);
  ctx.font = 'italic 800 92px BarlowI'; ctx.textAlign = 'left'; ctx.fillStyle = gold(ctx, 40, 125);
  ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
  ctx.fillText(title.toUpperCase(), 130, 112); ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  const stamp = updatedAt.toLocaleTimeString('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
  txt(ctx, `${subtitle}  ·  DELAYED ODDS, UPDATED ${stamp} ET  ·  AWAY ON TOP, HOME BELOW`, 132, 152, 22, CREAM, 'left', 'BarlowM', 4);
  ctx.fillStyle = 'rgba(230,185,60,0.35)'; ctx.fillRect(40, HEAD - 6, W - 80, 2);

  let y = HEAD;
  if (watch) { drawWatch(ctx, watch, y); y += watchH; }

  // column headings, with the two books labelled under each market
  txt(ctx, 'TIME ET', 40, y + 30, 20, DIM, 'left', 'BarlowB', 3);
  txt(ctx, 'MATCHUP', 176, y + 30, 20, DIM, 'left', 'BarlowB', 3);
  for (const c of Object.values(cols)) {
    txt(ctx, c.label, c.dk.x + 6, y + 30, 20, DIM, 'left', 'BarlowB', 3);
    txt(ctx, 'DRAFTKINGS', c.dk.x + 6, y + 56, 17, GOLD, 'left', 'BarlowB', 2);
    txt(ctx, 'FANDUEL', c.fd.x, y + 56, 17, SOFT, 'left', 'BarlowB', 2);
  }
  y += COLHEAD;

  if (!shown.length) {
    txt(ctx, 'NO GAMES POSTED YET', W / 2, y + 70, 40, DIM, 'center', 'BarlowB', 6);
    y += 130;
  }
  let day = null;
  for (const g of shown) {
    if (g.day !== day) {
      day = g.day;
      ctx.fillStyle = 'rgba(230,185,60,0.10)'; ctx.fillRect(40, y + 8, W - 80, DATEROW - 14);
      txt(ctx, day, 54, y + 33, 24, GOLD, 'left', 'BarlowB', 5);
      y += DATEROW;
    }
    drawGame(ctx, g, y, cols);
    y += ROW;
  }

  // footer: the credit SharpAPI's terms require (the free plan also needs members to see the odds are delayed), plus the plain-language note
  ctx.fillStyle = 'rgba(230,185,60,0.35)'; ctx.fillRect(40, y + 14, W - 80, 2);
  txt(ctx, 'DATA PROVIDED BY SHARPAPI  ·  SHARPAPI.IO  ·  ODDS ARE DELAYED', 40, y + 52, 24, CREAM, 'left', 'BarlowB', 3);
  txt(ctx, 'ARROWS = DRAFTKINGS MOVE SINCE FIRST TRACKED  ·  BRIGHT GOLD = BETTER PRICE  ·  ORANGE = BIG MOVE  ·  INFORMATIONAL ONLY  ·  21+  ·  BET RESPONSIBLY', 40, y + 86, 17, DIM, 'left', 'BarlowM', 1);

  // gold frame
  ctx.strokeStyle = gold(ctx, 0, H); ctx.lineWidth = 4; ctx.strokeRect(2, 2, W - 4, H - 4);
  return cv.toBuffer('image/png');
}

module.exports = { render };
