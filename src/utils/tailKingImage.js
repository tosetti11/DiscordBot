// "If you tailed every bet this month" poster: ready-made artwork with the dollar amounts written in.
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const BACKGROUND = path.join(__dirname, '..', 'assets', 'tail-the-king.png');
GlobalFonts.registerFromPath(path.join(__dirname, '..', 'fonts', 'cards', 'barlow-condensed-latin-800-italic.woff'), 'TailKing');

// These match the labels drawn on the artwork: dollars per unit, middle of the box, text color
const BOXES = [[10, 230, '#FFFFFF'], [25, 542, '#FFFFFF'], [100, 854, '#1D1403']];
const MAX_WIDTH = 250;

const dollars = (n) => `+$${Math.round(n).toLocaleString('en-US')}`;

/** @param {number} netUnits - The month's profit in units (above zero) */
async function generateTailKingImage(netUnits) {
  const background = await loadImage(fs.readFileSync(BACKGROUND));
  const canvas = createCanvas(background.width, background.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(background, 0, 0);

  // One size for all three, so the longest amount fits its box
  const amounts = BOXES.map(([unit]) => dollars(netUnits * unit));
  let size = 122;
  const widest = () => { ctx.font = `${size}px TailKing`; return Math.max(...amounts.map(a => ctx.measureText(a).width)); };
  while (widest() > MAX_WIDTH && size > 40) size -= 2;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  BOXES.forEach(([, x, color], i) => { ctx.fillStyle = color; ctx.fillText(amounts[i], x - 4, 484); });
  return canvas.toBuffer('image/png');
}

module.exports = { generateTailKingImage };
