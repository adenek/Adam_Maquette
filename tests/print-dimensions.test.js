import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { makePdf } from '../server/processing.js';

const MM_TO_PT = 72 / 25.4;

function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

// Inspect the exported PDF graphics rather than the input SVG. Following PDF's
// transformation matrices catches hidden 96-DPI/72-point conversion errors.
function filledPolygonBounds(pdf) {
  const content = pdf.toString('latin1');
  const polygons = [];
  for (const stream of content.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let decoded;
    try { decoded = inflateSync(Buffer.from(stream[1], 'latin1')).toString(); }
    catch { continue; }
    let matrix = [1, 0, 0, 1, 0, 0];
    const stack = [];
    let points = [];
    const point = (x, y) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
    for (const line of decoded.split('\n')) {
      const tokens = line.trim().split(/\s+/);
      const operation = tokens.pop();
      const numbers = tokens.map(Number);
      if (operation === 'q') stack.push([...matrix]);
      else if (operation === 'Q') matrix = stack.pop();
      else if (operation === 'cm') matrix = multiply(matrix, numbers);
      else if (operation === 'm') points = [point(numbers[0], numbers[1])];
      else if (operation === 'l') points.push(point(numbers[0], numbers[1]));
      else if (operation === 're') {
        const [x, y, width, height] = numbers;
        points = [point(x, y), point(x + width, y), point(x + width, y + height), point(x, y + height)];
      } else if (operation === 'f' || operation === 'f*') {
        if (points.length) polygons.push({
          left: Math.min(...points.map(p => p[0])), right: Math.max(...points.map(p => p[0])),
          bottom: Math.min(...points.map(p => p[1])), top: Math.max(...points.map(p => p[1])),
        });
        points = [];
      } else if (operation === 'n') points = [];
    }
  }
  return polygons;
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.0001, `${actual} should equal ${expected} points.`);
}

test('full-sheet SVG export preserves the actual decal width, height, and position in millimetres', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><rect x="10" y="5" width="20" height="10" fill="black"/></svg>';
  const pdf = await makePdf({ page: { width: 100, height: 50 }, svg });
  const [ink] = filledPolygonBounds(pdf);
  assert.ok(ink, 'PDF contains a filled vector marking.');
  close(ink.left, 10 * MM_TO_PT);
  close(ink.right - ink.left, 20 * MM_TO_PT);
  close(ink.top - ink.bottom, 10 * MM_TO_PT);
  close(50 * MM_TO_PT - ink.top, 5 * MM_TO_PT);
});

test('rotated vector item export keeps a 12 by 4 mm marking at a 4 by 12 mm footprint', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 4"><rect width="12" height="4" fill="black"/></svg>';
  const pdf = await makePdf({ page: { width: 100, height: 100 }, items: [
    { svg, x: 10, y: 20, width: 12, height: 4, rotation: 90 },
  ] });
  const [ink] = filledPolygonBounds(pdf);
  assert.ok(ink, 'PDF contains the rotated vector marking.');
  close(ink.left, 10 * MM_TO_PT);
  close(100 * MM_TO_PT - ink.top, 20 * MM_TO_PT);
  close(ink.right - ink.left, 4 * MM_TO_PT);
  close(ink.top - ink.bottom, 12 * MM_TO_PT);
});
