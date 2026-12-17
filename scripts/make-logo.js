// Draws the crown logo used by the app, the bet cards and the Discord embeds.
const fs = require('fs');
const path = require('path');
const { createCanvas } = require('@napi-rs/canvas');

const S = 512;
const canvas = createCanvas(S, S);
const ctx = canvas.getContext('2d');

ctx.fillStyle = '#0C0903';
ctx.fillRect(0, 0, S, S);

// Gradient points are in whatever units are current when it is used
const goldAlong = (x0, y0, x1, y1) => {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  [[0, '#8A6514'], [0.22, '#D9A92E'], [0.45, '#FFF0B0'], [0.62, '#E5B83B'], [1, '#A87A18']].forEach(([at, c]) => g.addColorStop(at, c));
  return g;
};

ctx.strokeStyle = goldAlong(96, 120, 416, 400);
ctx.lineWidth = 12;
ctx.beginPath();
ctx.arc(S / 2, S / 2, 230, 0, Math.PI * 2);
ctx.stroke();

// Same crown as the app header, on a 64x50 grid
ctx.translate(S / 2 - 32 * 5, S / 2 - 27 * 5);
ctx.scale(5, 5);
ctx.fillStyle = goldAlong(4, 4, 60, 50);
ctx.beginPath();
[[4, 12], [19, 25], [32, 4], [45, 25], [60, 12], [54, 42], [10, 42]].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
ctx.closePath();
ctx.fill();
ctx.fillRect(10, 44, 44, 6);

const out = path.join(__dirname, '..', 'src', 'web', 'public', 'TheGamblingKing.jpg');
fs.writeFileSync(out, canvas.toBuffer('image/jpeg', 92));
console.log('wrote', out);
