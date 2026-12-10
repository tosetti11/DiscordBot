// Artwork for the losing-streak "Certified Clown" bet slips, as SVG data URIs.
const svg = (w, h, body) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString('base64')}`;

const WIG = [[28, 62, '#E3202E'], [30, 36, '#FF8C1A'], [50, 20, '#FFD400'], [74, 16, '#2BB24C'], [96, 24, '#1E7FE0'], [112, 44, '#7B3FC4'], [114, 70, '#E3202E']];

const CLOWN_FACE = svg(140, 130, `
${WIG.map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="20" fill="${c}"/>`).join('')}
<ellipse cx="71" cy="76" rx="42" ry="47" fill="#FFF6EE"/>
<path d="M50 54 L56 66 L62 54 L56 44 Z" fill="#1E7FE0"/><path d="M80 54 L86 66 L92 54 L86 44 Z" fill="#1E7FE0"/>
<circle cx="56" cy="62" r="5" fill="#111"/><circle cx="86" cy="62" r="5" fill="#111"/>
<circle cx="71" cy="80" r="13" fill="#E3202E"/><circle cx="66" cy="75" r="4" fill="#FFF" opacity="0.6"/>
<path d="M44 94 Q71 126 98 94 Q71 108 44 94 Z" fill="#E3202E"/>`);

const POLKA_BACKDROP = (() => {
  const colors = ['#E3202E', '#FFD400', '#1E7FE0', '#2BB24C', '#FF4FA3'];
  let body = '<rect width="500" height="150" fill="#2A1050"/>';
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 11; i++) body += `<circle cx="${i * 50 + (row % 2) * 25}" cy="${row * 42 + 10}" r="9" fill="${colors[(i + row * 2) % 5]}" opacity="0.4"/>`;
  }
  return svg(500, 150, body);
})();

module.exports = { CLOWN_FACE, POLKA_BACKDROP };
