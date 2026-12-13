import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareOcrImage, otsuThreshold, thresholdOcrImage } from '../src/lib/enhance.js';

function image(width, height, paint = () => [0, 0, 0, 0]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { data, width, height };
}
function pixel(input, x, y) { return [...input.data.slice((y * input.width + x) * 4, (y * input.width + x) * 4 + 4)]; }
function setPixel(input, x, y, color) { input.data.set(color, (y * input.width + x) * 4); }

test('OCR preparation never mutates the RGBA source, its colours, alpha, or pixel dimensions', () => {
  const source = image(12, 8);
  for (const [x, color] of [[2, [0, 0, 0, 255]], [4, [145, 145, 145, 255]], [6, [255, 0, 0, 255]], [8, [255, 255, 255, 90]]]) setPixel(source, x, 3, color);
  const original = new Uint8ClampedArray(source.data);
  for (const enhance of [false, true]) {
    const result = prepareOcrImage(source, { enhance });
    assert.deepEqual(source.data, original);
    assert.equal(result.width, 12); assert.equal(result.height, 8);
    assert.notEqual(result.data, source.data);
    for (let offset = 0; offset < result.data.length; offset += 4) {
      assert.equal(result.data[offset], result.data[offset + 1]);
      assert.equal(result.data[offset], result.data[offset + 2]);
      assert.equal(result.data[offset + 3], 255, 'OCR receives an explicit white composite');
    }
  }
});

test('single-pixel dots and counters survive gentle preparation without median erosion', () => {
  const source = image(15, 15);
  for (let y = 3; y <= 9; y++) for (let x = 3; x <= 9; x++) if (x === 3 || x === 9 || y === 3 || y === 9) setPixel(source, x, y, [0, 0, 0, 255]);
  setPixel(source, 12, 10, [0, 0, 0, 255]);
  const result = prepareOcrImage(source);
  assert.deepEqual(pixel(result, 12, 10), [0, 0, 0, 255]);
  assert.deepEqual(pixel(result, 6, 6), [255, 255, 255, 255]);
  assert.deepEqual(pixel(result, 3, 5), [0, 0, 0, 255]);
  assert.deepEqual(pixel(result, 0, 0), [255, 255, 255, 255]);
});

test('white-only decals become dark OCR ink while faint edges and holes remain visible', () => {
  const source = image(12, 10);
  setPixel(source, 5, 5, [255, 255, 255, 255]);
  setPixel(source, 5, 4, [255, 255, 255, 90]);
  const result = prepareOcrImage(source);
  assert.equal(result.metadata.whiteOnly, true);
  assert.deepEqual(pixel(result, 5, 5), [0, 0, 0, 255]);
  assert.ok(pixel(result, 5, 4)[0] > 0 && pixel(result, 5, 4)[0] < 255, 'faint coverage survives rather than vanishing');
  assert.deepEqual(pixel(result, 4, 5), [255, 255, 255, 255]);
  assert.deepEqual(pixel(source, 5, 4), [255, 255, 255, 90]);
});

test('light lettering inside a dark badge keeps its contrast direction', () => {
  const source = image(12, 10);
  for (let y = 2; y <= 7; y++) for (let x = 2; x <= 9; x++) setPixel(source, x, y, [0, 0, 0, 255]);
  setPixel(source, 5, 4, [220, 220, 220, 255]);
  const result = prepareOcrImage(source);
  assert.equal(result.metadata.whiteOnly, false);
  assert.equal(pixel(result, 3, 4)[0], 0);
  assert.ok(pixel(result, 5, 4)[0] > 200);
  assert.equal(pixel(result, 0, 0)[0], 255);
});

test('optional enhancement expands useful grey-text contrast without amplifying near-uniform JPEG noise', () => {
  const source = image(30, 12, () => [255, 255, 255, 255]);
  for (let y = 3; y <= 8; y++) for (let x = 5; x <= 24; x++) setPixel(source, x, y, [210, 210, 210, 255]);
  const raw = prepareOcrImage(source, { enhance: false });
  const enhanced = prepareOcrImage(source);
  assert.equal(pixel(raw, 10, 5)[0], 210);
  assert.equal(pixel(enhanced, 10, 5)[0], 0);
  assert.equal(pixel(enhanced, 0, 0)[0], 255);
  const noise = image(30, 12, (x, y) => {
    const value = 246 + ((x * 3 + y * 7) % 10);
    return [value, value, value, 255];
  });
  const quiet = prepareOcrImage(noise);
  assert.equal(quiet.metadata.gain, 1);
  assert.ok(Math.min(...quiet.data) >= 246, 'flat near-white noise does not become dark artwork');
});

test('local flat-area smoothing leaves isolated extrema intact and can be disabled', () => {
  const source = image(7, 7, () => [211, 211, 211, 255]);
  setPixel(source, 3, 3, [205, 205, 205, 255]); setPixel(source, 2, 3, [201, 201, 201, 255]);
  setPixel(source, 1, 1, [0, 0, 0, 255]);
  const enhanced = prepareOcrImage(source);
  assert.ok(enhanced.metadata.denoisedPixels > 0);
  assert.equal(pixel(enhanced, 1, 1)[0], 0, 'a one-pixel black mark survives');
  const raw = prepareOcrImage(source, { enhance: false });
  assert.equal(raw.metadata.denoisedPixels, 0);
  assert.equal(pixel(raw, 3, 3)[0], 205);
});

test('threshold retry uses a valid two-class split and preserves geometric dimensions', () => {
  const source = image(12, 8, (x) => x < 6 ? [0, 0, 0, 255] : [255, 255, 255, 255]);
  const before = new Uint8ClampedArray(source.data);
  assert.equal(otsuThreshold(source), 127);
  const binary = thresholdOcrImage(source);
  assert.equal(binary.width, 12); assert.equal(binary.height, 8);
  assert.deepEqual(pixel(binary, 2, 3), [0, 0, 0, 255]);
  assert.deepEqual(pixel(binary, 10, 3), [255, 255, 255, 255]);
  assert.deepEqual(source.data, before);
  assert.throws(() => thresholdOcrImage(source, { threshold: Infinity }), /threshold/);
  assert.throws(() => prepareOcrImage(source, { enhance: 'true' }), /true or false/);
  assert.throws(() => prepareOcrImage({ width: 0, height: 1, data: [] }), /RGBA/);
});
