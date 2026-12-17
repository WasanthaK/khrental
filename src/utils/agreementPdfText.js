import { PDFHexString, PDFName, PDFOperator } from 'pdf-lib';

const scripts = [
  { letters: /[\u0D80-\u0DFF]/u, family: 'QuixoSinhala', sample: 'ක' },
  { letters: /[\u0B80-\u0BFF]/u, family: 'QuixoTamil', sample: 'த' }
];
export const needsShaping = value => scripts.some(script => script.letters.test(value));

// The built-in WinAnsi fonts cannot shape Sinhala or Tamil consonant clusters.
// Use the browser shaper only for these runs. Keep the signature markers and
// ordinary Latin text as native PDF text for the provider's exact text search.
export async function agreementPdfText(doc, content) {
  const active = scripts.filter(script => script.letters.test(content));
  const scale = 4;
  const canvas = active.length ? document.createElement('canvas') : null;
  const ctx = canvas?.getContext('2d');
  for (const {family, sample} of active) {
    for (const weight of [400, 700]) {
      const loaded = await document.fonts.load(weight + ' 16px ' + family, sample);
      if (!ctx || !loaded.length) {throw new Error('Agreement font unavailable. Reload and try again.');}
    }
  }

  function style(font, size) {
    const bold = font.name.includes('Bold') ? '700 ' : '400 ';
    const italic = font.name.includes('Oblique') ? 'italic ' : '';
    ctx.font = italic + bold + (size * scale) + 'px QuixoSinhala, QuixoTamil, Arial, sans-serif';
  }
  function measure(font, text, size) {
    if (!needsShaping(text)) {return font.widthOfTextAtSize(text, size);}
    style(font, size);
    return ctx.measureText(text).width / scale;
  }

  // Queue just the coordinates and strings while laying out the document.
  // Reuse a single bounded canvas, embedding each rendered run in order.
  const pending = [];
  function draw(page, text, options) {
    if (!needsShaping(text)) {page.drawText(text, options); return;}
    pending.push({page, text, ...options});
  }
  async function finish() {
    for (const {page, text, font, size, x, y} of pending) {
      style(font, size);
      const metrics = ctx.measureText(text);
      const left = Math.ceil(Math.max(0, metrics.actualBoundingBoxLeft)) + 2;
      const top = Math.ceil(metrics.actualBoundingBoxAscent) + 2;
      const w = left + Math.ceil(Math.max(metrics.width, metrics.actualBoundingBoxRight)) + 2;
      const h = top + Math.ceil(Math.max(0, metrics.actualBoundingBoxDescent)) + 2;
      if (w > 4096 || h > 512 || x + metrics.width / scale > page.getWidth() - 30) {
        throw new Error('A line is too wide for the agreement. Shorten the reference or add spaces.');
      }
      canvas.width = w;
      canvas.height = h;
      style(font, size);
      ctx.fillText(text, left, top);
      const image = await doc.embedPng(canvas.toDataURL('image/png'));
      const properties = doc.context.obj({ ActualText: PDFHexString.fromText(text) });
      page.pushOperators(PDFOperator.of('BDC', [PDFName.of('Span'), properties]));
      page.drawImage(image, { x: x - left / scale, y: y - (h - top) / scale, width: w / scale, height: h / scale });
      page.pushOperators(PDFOperator.of('EMC'));
    }
  }
  return { draw, measure, finish, shaped: active.length > 0 };
}
