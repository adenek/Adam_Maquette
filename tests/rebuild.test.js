import test from 'node:test';
import assert from 'node:assert/strict';
import Jimp from 'jimp';
import { fileURLToPath } from 'node:url';
import { defaultDashSettings, validateDashSettings, buildDashSvg, estimateDashes } from '../src/lib/rebuild.js';
import { estimateBackground, removeBackdrop } from '../src/lib/matting.js';

function rectangles(svg) {
  return [...svg.matchAll(/<rect\b([^>]*)\/>/g)].map(([, attributes]) => Object.fromEntries([...attributes.matchAll(/([a-z]+)="([^"]*)"/g)].map(([, key, value]) => [key, Number(value)])));
}
function image(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
function paint(input, x, y, width, height, rgb = [0, 0, 0]) {
  for (let py = y; py < y + height; py++) for (let px = x; px < x + width; px++) input.data.set([...rgb, 255], (py * input.width + px) * 4);
}
function drawPattern(input, { start = 6, end = input.width - 6, y = 4, length = 6, gap = 6, thickness = 2, color = [0, 0, 0] } = {}) {
  for (let x = start; x + length <= end; x += length + gap) paint(input, x, y, length, thickness, color);
}

test('horizontal and vertical dashed SVGs keep their exact source viewport and filled geometry', () => {
  const horizontal = buildDashSvg({ width: 100, height: 20 }, { dashLength: 10, gap: 10, thickness: 4, rows: 2, rowSpacing: 8, inset: 0 });
  assert.match(horizontal, /viewBox="0 0 100 20"/);
  assert.equal(rectangles(horizontal).length, 10);
  assert.deepEqual(rectangles(horizontal)[0], { x: 0, y: 4, width: 10, height: 4 });
  assert.deepEqual(rectangles(horizontal)[5], { x: 0, y: 12, width: 10, height: 4 });
  assert.doesNotMatch(horizontal, /stroke|stroke-dasharray|<image|<text/);
  const vertical = buildDashSvg({ width: 20, height: 100 }, { orientation: 'vertical', dashLength: 10, gap: 10, thickness: 4, inset: 0, color: '#ffffff' });
  assert.match(vertical, /viewBox="0 0 20 100"/);
  assert.match(vertical, /fill="#ffffff"/);
  assert.deepEqual(rectangles(vertical)[0], { x: 8, y: 0, width: 4, height: 10 });
});

test('signed phase, end inset and off-centre rows clip safely without distorting other dash lengths', () => {
  const svg = buildDashSvg({ width: 100, height: 20 }, { dashLength: 10, gap: 10, thickness: 6, rows: 2, rowSpacing: 20, offset: -5, inset: 3, crossOffset: 1 });
  const shapes = rectangles(svg);
  assert.ok(shapes.length);
  assert.ok(shapes.some(rect => rect.width < 10), 'the clipped end is a partial dash');
  assert.ok(shapes.some(rect => rect.width === 10), 'interior dashes retain their length');
  for (const rect of shapes) {
    assert.ok(rect.x >= 3 && rect.y >= 0);
    assert.ok(rect.x + rect.width <= 97 && rect.y + rect.height <= 20);
  }
  const positive = rectangles(buildDashSvg({ width: 100, height: 20 }, { dashLength: 10, gap: 10, thickness: 4, inset: 0, offset: 5 }));
  assert.equal(positive[0].x, 5);
  const wrapped = rectangles(buildDashSvg({ width: 100, height: 20 }, { dashLength: 10, gap: 10, thickness: 4, inset: 0, offset: 25 }));
  assert.deepEqual(wrapped, positive, 'phase wraps over one pattern period');
});

test('round ends, zero gaps and coincident rows remain valid geometric output', () => {
  const svg = buildDashSvg({ width: 40, height: 8 }, { dashLength: 10, gap: 0, thickness: 4, rows: 4, rowSpacing: 0, inset: 0, cap: 'round' });
  const shapes = rectangles(svg);
  assert.equal(shapes.length, 4, 'coincident rows do not duplicate identical artwork');
  assert.ok(shapes.every(rect => rect.rx === 2));
  assert.equal(shapes.at(-1).x + shapes.at(-1).width, 40);
});

test('dash settings reject active colour strings, invalid dimensions, impossible insets and excessive geometry', () => {
  const size = { width: 100, height: 20 };
  assert.equal(defaultDashSettings(20, 100).orientation, 'vertical');
  assert.equal(validateDashSettings(size, {}).rows, 1);
  for (const options of [{ dashLength: 0 }, { gap: -1 }, { thickness: NaN }, { rows: 1.5 }, { rows: 101 }, { rowSpacing: -1 }, { orientation: 'diagonal' }, { color: 'url(https://example.test/x)' }, { cap: 'butt' }, { inset: 50 }]) {
    assert.throws(() => buildDashSvg(size, options), RangeError);
  }
  assert.throws(() => buildDashSvg({ width: Infinity, height: 20 }), /width/);
  assert.throws(() => buildDashSvg(size, { dashLength: 0.01, gap: 0, rows: 100, rowSpacing: 0.01, inset: 0 }), /too many/);
  assert.throws(() => buildDashSvg(size, { crossOffset: 1000 }), /outside/);
});

test('automatic fit recognizes single and multiple horizontal rows with exact ink and spacing', () => {
  const single = image(102, 12);
  drawPattern(single);
  const fitted = estimateDashes(single);
  assert.ok(fitted.confidence >= 0.65);
  assert.equal(fitted.settings.orientation, 'horizontal');
  assert.equal(fitted.settings.dashLength, 6);
  assert.equal(fitted.settings.gap, 6);
  assert.equal(fitted.settings.thickness, 2);
  assert.equal(fitted.settings.rows, 1);
  assert.equal(fitted.settings.inset, 6);
  assert.equal(fitted.settings.crossOffset, -1);
  assert.equal(fitted.settings.color, '#000000');

  for (const color of [[255, 255, 255], [145, 145, 145], [255, 0, 0]]) {
    const multi = image(140, 34);
    for (const y of [5, 20]) drawPattern(multi, { start: 8, end: 134, y, length: 8, gap: 5, color });
    const result = estimateDashes(multi);
    assert.ok(result.confidence >= 0.65, result.message);
    assert.equal(result.settings.rows, 2);
    assert.equal(result.settings.rowSpacing, 15);
    assert.equal(result.settings.dashLength, 8);
    assert.equal(result.settings.gap, 5);
    assert.equal(result.settings.color, `#${color.map(value => value.toString(16).padStart(2, '0')).join('')}`);
  }
});

test('automatic fit recognizes vertical dashes and retains crop padding offsets', () => {
  const vertical = image(37, 120);
  for (const x of [7, 25]) for (let y = 6; y + 8 <= 114; y += 14) paint(vertical, x, y, 2, 8);
  const result = estimateDashes(vertical);
  assert.ok(result.confidence >= 0.65);
  assert.equal(result.settings.orientation, 'vertical');
  assert.equal(result.settings.rows, 2);
  assert.equal(result.settings.rowSpacing, 18);
  assert.equal(result.settings.dashLength, 8);
  assert.equal(result.settings.gap, 6);
  assert.equal(result.settings.crossOffset, -1.5);
});

test('automatic fit rejects empty artwork, plain solid rectangles and non-repeated lettering', () => {
  const empty = image(50, 20);
  assert.equal(estimateDashes(empty).confidence, 0);
  paint(empty, 5, 6, 40, 4);
  assert.equal(estimateDashes(empty).confidence, 0);
  const letters = image(60, 20);
  for (const x of [5, 20, 35]) { paint(letters, x, 3, 2, 14); paint(letters, x, 15, 8, 2); }
  const guessed = estimateDashes(letters);
  assert.ok(guessed.confidence < 0.35);
  assert.match(guessed.message, /manually/);
  assert.throws(() => estimateDashes({ width: 4, height: 4, data: [] }), /RGBA/);
});

test('the actual model-sheet walkway yields repeated grey lines instead of pixel contours', async () => {
  const source = await Jimp.read(fileURLToPath(new URL('../public/demo-sheet.jpg', import.meta.url)));
  const background = estimateBackground(source.bitmap);
  const crop = source.clone().crop(90, 35, 210, 40);
  const cleaned = removeBackdrop(crop.bitmap, { background });
  const result = estimateDashes(cleaned);
  assert.ok(result.confidence >= 0.65, `${result.confidence}: ${result.message}`);
  assert.equal(result.settings.orientation, 'horizontal');
  assert.equal(result.settings.rows, 2);
  assert.ok(result.settings.dashLength >= 3 && result.settings.dashLength <= 7);
  assert.ok(result.settings.gap > result.settings.dashLength);
  const rgb = result.settings.color.slice(1).match(/../g).map(value => parseInt(value, 16));
  assert.ok(Math.max(...rgb) - Math.min(...rgb) <= 8, `grey lines must remain neutral: ${rgb}`);
  assert.ok(rectangles(buildDashSvg(crop.bitmap, result.settings)).length > 20);
});
