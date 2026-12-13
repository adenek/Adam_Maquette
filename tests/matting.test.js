import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateBackground, removeBackdrop } from '../src/lib/matting.js';

const BACKING = [216, 252, 254];
function image(width, height, paint = () => [...BACKING, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { data, width, height };
}
function setPixel(input, x, y, color) { input.data.set(color, (y * input.width + x) * 4); }
function pixel(input, x, y) { return [...input.data.slice((y * input.width + x) * 4, (y * input.width + x) * 4 + 4)]; }
function mix(ink, alpha) { return [...ink.map((channel, index) => Math.round(channel * alpha + BACKING[index] * (1 - alpha))), 255]; }
function closeColor(actual, expected, tolerance = 3) { expected.forEach((value, index) => assert.ok(Math.abs(actual[index] - value) <= tolerance, `${actual} does not match ${expected}`)); }

test('background estimation ignores a printed corner and prefers a consistent perimeter around dense artwork', () => {
  const corner = image(40, 30, (x, y) => x < 8 && y < 8 ? [0, 0, 0, 255] : [...BACKING, 255]);
  closeColor(estimateBackground(corner), BACKING, 0);
  const filled = image(30, 30, (x, y) => x && y && x < 29 && y < 29 ? [0, 0, 0, 255] : [...BACKING, 255]);
  closeColor(estimateBackground(filled), BACKING, 0);
});

test('black, white, red and yellow antialias edges recover untinted ink and soft alpha', () => {
  const inks = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [255, 220, 0]];
  const source = image(100, 25);
  inks.forEach((ink, index) => {
    const left = index * 24 + 6;
    for (let y = 8; y <= 16; y++) for (let x = left; x <= left + 6; x++) setPixel(source, x, y, [...ink, 255]);
    setPixel(source, left - 1, 12, mix(ink, 0.35));
    setPixel(source, left + 7, 12, mix(ink, 0.72));
  });
  const original = new Uint8ClampedArray(source.data);
  const result = removeBackdrop(source, { background: BACKING });
  inks.forEach((ink, index) => {
    const left = index * 24 + 6;
    closeColor(pixel(result, left + 2, 12), ink, 2);
    for (const [x, alpha] of [[left - 1, 0.35], [left + 7, 0.72]]) {
      const actual = pixel(result, x, 12);
      closeColor(actual, ink, 2);
      assert.ok(Math.abs(actual[3] / 255 - alpha) < 0.06, `edge coverage drifted: ${actual}`);
    }
  });
  assert.deepEqual(source.data, original, 'the source image stays unchanged');
  assert.equal(result.width, source.width); assert.equal(result.height, source.height);
});

test('JPEG-like backing variation disappears completely without eroding real grey and blue cores', () => {
  const source = image(64, 32, (x, y) => {
    const variation = (x * 7 + y * 3) % 7 - 3;
    return [BACKING[0] + variation, BACKING[1] + variation, Math.min(255, BACKING[2] + variation), 255];
  });
  for (let y = 9; y <= 20; y++) for (let x = 8; x <= 20; x++) setPixel(source, x, y, [145, 145, 145, 255]);
  for (let y = 9; y <= 20; y++) for (let x = 40; x <= 52; x++) setPixel(source, x, y, [20, 80, 220, 255]);
  for (let x = 7; x <= 55; x += 8) for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) setPixel(source, x + dx, 26 + dy, [145, 145, 145, 255]);
  setPixel(source, 32, 12, [0, 0, 0, 255]);
  const result = removeBackdrop(source, { background: BACKING });
  closeColor(pixel(result, 14, 14), [145, 145, 145], 0);
  closeColor(pixel(result, 46, 14), [20, 80, 220], 0);
  assert.deepEqual(pixel(result, 15, 26), [145, 145, 145, 255], 'thin repeated grey markings remain opaque grey rather than translucent black');
  for (let x = 0; x < source.width; x++) assert.deepEqual(pixel(result, x, 1), [0, 0, 0, 0]);
});

test('faint white without an opaque core survives while dark-letter ringing is discarded', () => {
  const faint = image(30, 20);
  for (let x = 8; x <= 21; x++) setPixel(faint, x, 10, mix([255, 255, 255], 0.35));
  const result = removeBackdrop(faint, { background: BACKING });
  const actual = pixel(result, 12, 10);
  closeColor(actual, [255, 255, 255], 0);
  assert.ok(actual[3] >= 75 && actual[3] <= 105, `faint white coverage must survive: ${actual}`);

  const ringing = image(30, 20);
  for (let y = 7; y <= 13; y++) for (let x = 9; x <= 20; x++) setPixel(ringing, x, y, [0, 12, 17, 255]);
  for (let x = 9; x <= 20; x++) setPixel(ringing, x, 6, [240, 255, 255, 255]);
  const cleaned = removeBackdrop(ringing, { background: BACKING });
  closeColor(pixel(cleaned, 14, 10), [0, 0, 0], 0);
  assert.equal(pixel(cleaned, 14, 6)[3], 0, 'bright JPEG ringing is not new white ink');
});

test('holes, disconnected single-pixel marks and existing alpha are preserved', () => {
  const source = image(40, 30);
  for (let y = 5; y <= 20; y++) for (let x = 5; x <= 20; x++) {
    if (x < 8 || x > 17 || y < 8 || y > 17) setPixel(source, x, y, [0, 0, 0, 255]);
  }
  setPixel(source, 30, 10, [255, 0, 0, 255]);
  setPixel(source, 31, 10, [255, 0, 0, 90]);
  setPixel(source, 0, 0, [230, 120, 10, 0]);
  const result = removeBackdrop(source, { background: BACKING });
  assert.equal(pixel(result, 12, 12)[3], 0);
  assert.equal(pixel(result, 6, 12)[3], 255);
  assert.deepEqual(pixel(result, 30, 10), [255, 0, 0, 255]);
  assert.deepEqual(pixel(result, 31, 10), [255, 0, 0, 90]);
  assert.deepEqual(pixel(result, 0, 0), [0, 0, 0, 0]);
  const alreadyTransparent = image(5, 5, () => [0, 0, 0, 0]);
  setPixel(alreadyTransparent, 2, 2, [255, 255, 255, 90]);
  assert.deepEqual(pixel(removeBackdrop(alreadyTransparent, { background: BACKING }), 2, 2), [255, 255, 255, 90]);
});

test('light lettering inside a dark warning badge stays opaque artwork', () => {
  const source = image(40, 30);
  for (let y = 4; y <= 25; y++) for (let x = 4; x <= 35; x++) setPixel(source, x, y, [0, 0, 0, 255]);
  for (let x = 11; x <= 28; x++) setPixel(source, x, 12, [213, 213, 213, 255]);
  setPixel(source, 15, 17, [212, 215, 215, 255]);
  setPixel(source, 25, 17, mix([0, 0, 0], 0.5));
  const result = removeBackdrop(source, { background: BACKING });
  for (let x = 11; x <= 28; x++) assert.deepEqual(pixel(result, x, 12), [213, 213, 213, 255]);
  assert.deepEqual(pixel(result, 15, 17), [214, 214, 214, 255], 'neutral interior lettering has no backing tint');
  closeColor(pixel(result, 25, 17), [0, 0, 0], 0);
  assert.ok(Math.abs(pixel(result, 25, 17)[3] - 128) <= 2, 'a good ink-to-backing edge fit keeps soft coverage');
  assert.deepEqual(pixel(result, 0, 0), [0, 0, 0, 0]);
});

test('invalid images and background settings fail clearly', () => {
  assert.throws(() => estimateBackground({ width: 0, height: 1, data: [] }), /RGBA/);
  assert.throws(() => removeBackdrop(image(1, 1), { background: [0, 0, 256] }), /three RGB/);
  assert.throws(() => removeBackdrop(image(1, 1), { background: BACKING, tolerance: -1 }), /tolerance/);
});
