// Artwork for the "Rock Solid" bet slips: a pile of rocks over a smoky, dusty backdrop.
const svg = (w, h, body) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString('base64')}`;

const rock = (x, y, scale) => `<g transform="translate(${x} ${y}) scale(${scale})">
<polygon points="2,28 8,10 24,2 42,8 50,24 40,38 16,40" fill="#E9E6DA"/>
<polygon points="8,10 24,2 28,18 14,22" fill="#FFFFFF"/>
<polygon points="28,18 42,8 50,24 36,28" fill="#CFCBBB"/>
<polygon points="14,22 28,18 36,28 40,38 16,40 2,28" fill="#DBD7C8"/></g>`;

// Seeded scatter, so every card draws the same dust
function dust(width, height, count) {
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () =>
    `<circle cx="${(next() * width).toFixed(1)}" cy="${(next() * height).toFixed(1)}" r="${(next() * 1.6 + 0.3).toFixed(1)}" fill="#FFFFFF" opacity="${(next() * 0.6 + 0.15).toFixed(2)}"/>`).join('');
}

const ROCK_PILE = svg(130, 90, rock(6, 40, 1.15) + rock(66, 46, 1.0) + rock(36, 8, 1.25));

const SMOKE_BACKDROP = svg(500, 130, '<rect width="500" height="130" fill="#0B0D12"/>'
  + '<path d="M370 130 C 330 90 420 80 380 40 C 360 18 400 6 392 0" stroke="#C9D3E3" stroke-width="22" fill="none" opacity="0.09"/>'
  + '<path d="M440 130 C 480 92 400 70 450 36 C 470 20 440 8 452 0" stroke="#C9D3E3" stroke-width="30" fill="none" opacity="0.08"/>'
  + dust(500, 130, 120));

module.exports = { ROCK_PILE, SMOKE_BACKDROP };
