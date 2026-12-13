import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { sheetSvg } from '../src/lib/export.js';
import sharp from 'sharp';
import { makePdf, makePrintPng } from '../server/processing.js';

const MM_TO_PT = 72 / 25.4;

function product(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function pdfPolygons(pdf) {
  const found = [];
  for (const stream of pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let text;
    try { text = inflateSync(Buffer.from(stream[1], 'latin1')).toString(); } catch { continue; }
    let matrix = [1, 0, 0, 1, 0, 0];
    const stack = [];
    let path = [];
    const point = (x, y) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
    for (const line of text.split('\n')) {
      const tokens = line.trim().split(/\s+/);
      const operation = tokens.pop();
      const n = tokens.map(Number);
      if (operation === 'q') stack.push([...matrix]);
      else if (operation === 'Q') matrix = stack.pop();
      else if (operation === 'cm') matrix = product(matrix, n);
      else if (operation === 'm') path = [point(n[0], n[1])];
      else if (operation === 'l') path.push(point(n[0], n[1]));
      else if (operation === 're') path = [point(n[0], n[1]), point(n[0] + n[2], n[1]), point(n[0] + n[2], n[1] + n[3]), point(n[0], n[1] + n[3])];
      else if (['f', 'f*', 'S', 's'].includes(operation)) {
        if (path.length) found.push({
          operation, x: Math.min(...path.map(p => p[0])), right: Math.max(...path.map(p => p[0])),
          bottom: Math.min(...path.map(p => p[1])), top: Math.max(...path.map(p => p[1])),
        });
        path = [];
      } else if (operation === 'n') path = [];
    }
  }
  return found;
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.00015, `${actual} should equal ${expected} points.`);
}

const page = { width: 100, height: 100 };
const items = [
  { id: 'plain', name: 'Plain marking', box: { width: 200, height: 100 }, svg: '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="red"/></svg>' },
  { id: 'rotated', name: 'Rotated marking', box: { width: 120, height: 40 }, svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect width="120" height="40" fill="blue"/></svg>' },
];
const placements = [
  { id: 'plain', x: 5, y: 7, width: 20, height: 10, rotation: 0 },
  { id: 'rotated', x: 40, y: 20, width: 4, height: 12, rotation: 90 },
];

test('print PNG embeds 600 dpi, transparent background and the rotated artwork at its actual size', async () => {
  const png = await makePrintPng({ page, svg: sheetSvg(page, placements, items) });
  const metadata = await sharp(png).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 2362);
  assert.equal(metadata.height, 2362);
  assert.equal(metadata.density, 600);
  const data = await sharp(png).raw().toBuffer();
  function pixel(x, y) {
    const offset = (Math.round(y * 600 / 25.4) * metadata.width + Math.round(x * 600 / 25.4)) * 4;
    return [...data.subarray(offset, offset + 4)];
  }
  assert.deepEqual(pixel(0, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixel(6, 8), [255, 0, 0, 255]);
  assert.deepEqual(pixel(43.9, 31.9), [0, 0, 255, 255]);
  assert.equal(pixel(44.1, 31.9)[3], 0);
  assert.equal(pixel(43.9, 32.1)[3], 0);
  await assert.rejects(makePrintPng({ page, svg: '<svg><script/></svg>' }), /active content/);
  await assert.rejects(makePrintPng({ page: { width: 2000, height: 2000 }, svg: '<svg/>' }), /megapixels/);
});

test('frontend sheet composition preserves both normal and rotated nested-vector physical dimensions', async () => {
  const svg = sheetSvg(page, placements, items);
  const pdf = await makePdf({ page, svg });
  const polygons = pdfPolygons(pdf).filter(polygon => polygon.operation.startsWith('f'));
  assert.equal(polygons.length, 2, 'Both markings survive nested SVG composition as vector shapes.');
  for (let index = 0; index < polygons.length; index += 1) {
    const ink = polygons[index];
    const expected = placements[index];
    close(ink.x, expected.x * MM_TO_PT);
    close(page.height * MM_TO_PT - ink.top, expected.y * MM_TO_PT);
    close(ink.right - ink.x, expected.width * MM_TO_PT);
    close(ink.top - ink.bottom, expected.height * MM_TO_PT);
  }
});

test('print exports omit preview guides and checkerboard unless guides are explicitly requested', () => {
  const svg = sheetSvg(page, placements, items);
  assert.match(svg, /width="100mm" height="100mm" viewBox="0 0 100 100"/);
  assert.doesNotMatch(svg, /stroke-dasharray|checker|10 × 10|print at 100%/);
  assert.doesNotMatch(svg, /fill="white"/);
  assert.match(sheetSvg(page, placements, items, { guides: true }), /stroke-dasharray/);
  assert.equal(sheetSvg(page, placements, items, { paper: 'white' }), svg, 'film choice is preview-only');
});

test('excluded decals stay out of SVG and PDF even with stale placements, while legacy decals remain printable', async () => {
  const decalItems = items.map(item => ({ ...item }));
  decalItems[0].included = false;
  // The second decal represents an older project without an inclusion field.
  const svg = sheetSvg(page, placements, decalItems, { guides: true });
  assert.doesNotMatch(svg, /Plain marking|fill="red"/);
  assert.match(svg, /Rotated marking/);
  assert.equal((svg.match(/stroke-dasharray/g) || []).length, 1, 'Excluded decals also omit their optional guides.');
  const printed = pdfPolygons(await makePdf({ page, svg })).filter(polygon => polygon.operation.startsWith('f'));
  assert.equal(printed.length, 1, 'Only the included legacy marking reaches the actual PDF.');
  close(printed[0].x, placements[1].x * MM_TO_PT);
  close(printed[0].right - printed[0].x, placements[1].width * MM_TO_PT);

  decalItems[0].included = true;
  const restored = pdfPolygons(await makePdf({ page, svg: sheetSvg(page, placements, decalItems) }))
    .filter(polygon => polygon.operation.startsWith('f'));
  assert.equal(restored.length, 2, 'Adding the decal back restores its vector artwork.');
});

test('raster references and decal names cannot break out of their XML attributes or titles', () => {
  const svg = sheetSvg(page, [{ id: 'raster', x: 1, y: 1, width: 10, height: 5, rotation: 0 }], [{
    id: 'raster', name: '</title><script>alert("name")</script>&',
    image: 'data:image/png;base64,abc" onload="alert(1)&<',
  }]);
  assert.doesNotMatch(svg, /<script|<\/title><script|" onload="/);
  assert.match(svg, /&lt;\/title&gt;&lt;script&gt;alert\(&quot;name&quot;\)&lt;\/script&gt;&amp;/);
  assert.match(svg, /href="data:image\/png;base64,abc&quot; onload=&quot;alert\(1\)&amp;&lt;"/);
});

test('the optional print square is actually 10 mm on each side at the chosen print margin', async () => {
  const margin = 5;
  const svg = sheetSvg(page, placements, items, { testSquare: true, margin });
  const pdf = await makePdf({ page, svg });
  const square = pdfPolygons(pdf).find(polygon => polygon.operation === 'S');
  assert.ok(square, 'A stroked calibration square exists in the actual PDF.');
  close(square.x, margin * MM_TO_PT);
  close(square.right - square.x, 10 * MM_TO_PT);
  close(square.top - square.bottom, 10 * MM_TO_PT);
  close(square.bottom, margin * MM_TO_PT);
});
