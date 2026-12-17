export const normalizeTextAlignment = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  return ['left', 'center', 'right'].includes(normalized) ? normalized : 'left';
};

export const readBlockTextAlignment = (element) => {
  if (!element) {return 'left';}

  const inline = element.style?.textAlign;
  if (inline) {return normalizeTextAlignment(inline);}

  const attr = typeof element.getAttribute === 'function' ? element.getAttribute('align') : null;
  return normalizeTextAlignment(attr);
};

export const alignedTextX = ({ alignment, margin, pageWidth, textWidth }) => {
  const usableWidth = pageWidth - (margin * 2);
  if (alignment === 'center') {
    return margin + Math.max(0, (usableWidth - textWidth) / 2);
  }
  if (alignment === 'right') {
    return margin + Math.max(0, usableWidth - textWidth);
  }
  return margin;
};

// Measure the embedded font. Long account references and URLs may have no
// word boundaries, and newlines may come from multiple paragraphs in a cell.
export function wrapCellText(text, maxWidth, measure) {
  const lines = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? line + ' ' + word : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {lines.push(line);}
      line = '';
      const parts = typeof Intl.Segmenter === 'function'
        ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word), item => item.segment)
        : Array.from(word);
      for (const char of parts) {
        if (line && measure(line + char) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function ordinalDay(value) {
  const day = Number(value);
  if (!Number.isInteger(day) || day < 1 || day > 31) {return null;}
  const suffix = day >= 11 && day <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[day % 10] || 'th';
  return day + suffix;
}
