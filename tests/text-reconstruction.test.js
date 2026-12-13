import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { listFonts, rebuildText } from '../server/text-reconstruction.js';
import { validateSvg, makePdf } from '../server/processing.js';
import { sheetSvg } from '../src/lib/export.js';

const catalog = listFonts();
const firstFont = catalog.defaultFontId;
const defaults = { width: 120, height: 40, text: 'HI', fontId: firstFont };

function inkBounds(svg) {
  const points = [];
  for (const [, attributes] of svg.matchAll(/<path\b([^>]*)\/>/g)) {
    const [, x, y, sx, sy] = /transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+) ([-\d.]+)\)"/.exec(attributes);
    const path = /\bd="([^"]*)"/.exec(attributes)[1];
    for (const [, px, py] of path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) points.push([Number(x) + Number(px) * Number(sx), Number(y) + Number(py) * Number(sy)]);
  }
  assert.ok(points.length, 'the test lettering contains real outline vertices');
  return { left: Math.min(...points.map(point => point[0])), right: Math.max(...points.map(point => point[0])), top: Math.min(...points.map(point => point[1])), bottom: Math.max(...points.map(point => point[1])) };
}
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.002, `${actual} should equal ${expected}`);

function pdfInkBounds(pdf) {
  const points = [];
  for (const stream of pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let text;
    try { text = inflateSync(Buffer.from(stream[1], 'latin1')).toString(); } catch { continue; }
    let matrix = [1, 0, 0, 1, 0, 0]; const stack = []; let path = [];
    for (const line of text.split('\n')) {
      const tokens = line.trim().split(/\s+/); const operation = tokens.pop(); const n = tokens.map(Number);
      if (operation === 'q') stack.push([...matrix]);
      else if (operation === 'Q') matrix = stack.pop();
      else if (operation === 'cm') {
        const [a, b, c, d, e, f] = matrix;
        matrix = [a * n[0] + c * n[1], b * n[0] + d * n[1], a * n[2] + c * n[3], b * n[2] + d * n[3], a * n[4] + c * n[5] + e, b * n[4] + d * n[5] + f];
      } else if (operation === 'm' || operation === 'l') path.push([matrix[0] * n[0] + matrix[2] * n[1] + matrix[4], matrix[1] * n[0] + matrix[3] * n[1] + matrix[5]]);
      else if (operation === 'f' || operation === 'f*') { points.push(...path); path = []; }
      else if (operation === 'n') path = [];
    }
  }
  assert.ok(points.length, 'the PDF has vector ink vertices');
  return { left: Math.min(...points.map(point => point[0])), right: Math.max(...points.map(point => point[0])), bottom: Math.min(...points.map(point => point[1])), top: Math.max(...points.map(point => point[1])) };
}

test('font inventory returns useful installed font faces without exposing filesystem paths', () => {
  assert.ok(catalog.fonts.length >= 4, 'Windows desktop fonts are available');
  assert.ok(catalog.fonts.some(font => font.family === 'Arial' && font.style === 'Regular'));
  assert.ok(catalog.fonts.some(font => /Times|Georgia/.test(font.family)));
  assert.ok(catalog.fonts.some(font => /Bold|Italic/.test(font.style)));
  assert.ok(catalog.fonts.every(font => /^font-[a-f\d]{12}$/.test(font.id) && !JSON.stringify(font).includes('C:')));
  assert.equal(new Set(catalog.fonts.map(font => font.id)).size, catalog.fonts.length);
  catalog.fonts[0].family = 'changed';
  assert.equal(listFonts().fonts[0].family, 'Arial', 'catalog callers cannot mutate the internal font list');
});

test('reconstructed text uses filled glyph paths with preserved source dimensions and exact ink bounds', () => {
  const result = rebuildText(defaults);
  assert.equal(result.width, 120); assert.equal(result.height, 40);
  assert.match(result.svg, /viewBox="0 0 120 40"/);
  assert.match(result.svg, /<path /);
  assert.doesNotMatch(result.svg, /<text|font-family|href=|NaN|Infinity/);
  assert.equal(validateSvg(result.svg), result.svg);
  const bounds = inkBounds(result.svg);
  close(bounds.left, 0); close(bounds.right, 120); close(bounds.top, 0); close(bounds.bottom, 40);
});

test('text reconstruction honors original ink bounds and inset instead of enlarging crop margins', () => {
  const result = rebuildText({ ...defaults, bounds: { x: 10, y: 7, width: 90, height: 28 }, padding: 2, color: '#ff0011', tracking: 3 });
  const bounds = inkBounds(result.svg);
  close(bounds.left, 12); close(bounds.right, 98); close(bounds.top, 9); close(bounds.bottom, 33);
  assert.match(result.svg, /fill="#ff0011"/);
});

test('multiline alignment, spacing, fitting and font faces change clean outlines', async () => {
  const left = rebuildText({ ...defaults, text: 'HI\nI', lineHeight: 1.4 });
  const right = rebuildText({ ...defaults, text: 'HI\nI', lineHeight: 1.4, align: 'right' });
  assert.notEqual(left.svg, right.svg);
  assert.equal((left.svg.match(/<path /g) || []).length, 3);
  const spaced = rebuildText({ ...defaults, tracking: -2 });
  assert.notEqual(spaced.svg, rebuildText(defaults).svg);
  const bold = catalog.fonts.find(font => font.family === 'Arial' && font.style === 'Bold');
  assert.notEqual(rebuildText({ ...defaults, fontId: bold.id }).svg, rebuildText(defaults).svg);
  const contained = inkBounds(rebuildText({ ...defaults, fit: 'contain' }).svg);
  assert.ok(contained.right - contained.left < 120, 'contain keeps the original font aspect ratio');
  const pdf = await makePdf({ page: { width: 210, height: 297 }, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><g transform="translate(10 10)">${left.svg}</g></svg>` });
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
});

test('literal user text is safe and accents remain reconstructable', () => {
  const svg = rebuildText({ ...defaults, text: '<A & B> Achtung! öl' }).svg;
  assert.match(svg, /&lt;A &amp; B&gt;/);
  assert.doesNotMatch(svg, /<A|<script|<text/);
  assert.doesNotThrow(() => validateSvg(svg));
});

test('glyph outlines keep their calibrated physical size and position through sheet SVG and print PDF', async () => {
  const rebuilt = rebuildText(defaults);
  const svg = sheetSvg({ width: 210, height: 297 }, [{ id: 'text', x: 15, y: 25, width: 30, height: 10, rotation: 0 }], [{ id: 'text', name: 'Clean lettering', box: { width: 120, height: 40 }, svg: rebuilt.svg }]);
  assert.doesNotMatch(svg, /<text|font-family|<image/);
  const bounds = pdfInkBounds(await makePdf({ page: { width: 210, height: 297 }, svg }));
  const mm = 72 / 25.4;
  close(bounds.left, 15 * mm); close(bounds.right - bounds.left, 30 * mm);
  close(297 * mm - bounds.top, 25 * mm); close(bounds.top - bounds.bottom, 10 * mm);
});

test('invalid text, fonts, dimensions and settings fail before rendering', () => {
  for (const settings of [
    { text: '' }, { text: ' ' }, { text: 'x'.repeat(2001) }, { text: 'a\n'.repeat(31) }, { text: '\0' },
    { fontId: '../../Windows/Fonts/arial.ttf' }, { fontId: 'arial.ttf' }, { width: 0 }, { height: Infinity },
    { tracking: NaN }, { lineHeight: 0 }, { padding: 20 }, { color: 'red' }, { color: '#fff" onclick="' },
    { align: 'start' }, { fit: 'unknown' }, { bounds: { x: 110, y: 0, width: 20, height: 10 } },
  ]) assert.throws(() => rebuildText({ ...defaults, ...settings }));
});
