// Content Studio table image.
const { COLORS, DARK, d, col, t, card, header, footer, dateLabel, render } = require('./cardKit');

/**
 * @param {Object} data - { title, subtitle, columns: [{header, align}], rows: [[cell, ...]], footer }
 * @returns {Promise<Buffer>} PNG image buffer
 */
async function generateContentImage(data) {
  const { title, subtitle, columns, rows, footer: note } = data;

  // Share the width according to the longest text in each column
  const weights = columns.map((c, i) => Math.max(4, String(c.header || '').length, ...rows.map(r => String(r[i] ?? '').length)));
  const total = weights.reduce((a, b) => a + b, 0);
  const justify = { right: 'flex-end', center: 'center' };

  const row = (cells, style, cellStyle) => d({ padding: '8px 14px', ...style }, columns.map((column, i) =>
    t(cells[i] ?? '', {
      width: `${(weights[i] / total) * 100}%`,
      padding: '0 6px',
      justifyContent: justify[column.align] || 'flex-start',
      ...cellStyle(String(cells[i] ?? ''), i),
    })));

  const cellColor = (text, i) => {
    if (text.startsWith('+')) return COLORS.good;
    if (text.startsWith('-') && !Number.isNaN(parseFloat(text))) return COLORS.bad;
    return i === 0 ? '#fff' : DARK.soft;
  };
  const size = columns.length > 4 ? 18 : 22;

  return render(card(DARK, [
    header({ title: String(title || 'THE GAMBLING KING').toUpperCase(), sub: subtitle && String(subtitle).toUpperCase(), bg: COLORS.orange, fg: '#1A0D00' }),
    row(columns.map(c => String(c.header || '').toUpperCase()), { background: DARK.b }, () => ({ fontSize: 15, fontWeight: 700, letterSpacing: 2, color: COLORS.orange })),
    col({}, rows.map((r, n) => row(r, { background: n % 2 ? DARK.a : DARK.bg }, (text, i) => ({ fontSize: size, fontWeight: i === 0 ? 800 : 600, color: cellColor(text, i) })))),
    note && t(note, { padding: '8px 20px 0', fontSize: 15, color: DARK.muted }),
    footer(DARK, 'THE GAMBLING KING', dateLabel()),
  ]));
}

module.exports = { generateContentImage };
