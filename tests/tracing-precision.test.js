import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { traceImage } from '../server/processing.js';

function specimen(width, height, paint) {
  const png = new PNG({ width, height });
  const expected = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgba = paint(x, y) || [0, 0, 0, 0];
      expected.push(rgba);
      for (let channel = 0; channel < 4; channel++) png.data[(y * width + x) * 4 + channel] = rgba[channel];
    }
  }
  return { url: `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`, expected, width, height };
}

function polygons(path) {
  const tokens = path.match(/[MHVZ]|-?\d+(?:\.\d+)?/g) || [];
  const result = [];
  let polygon = []; let x = 0; let y = 0;
  for (let index = 0; index < tokens.length;) {
    const command = tokens[index++];
    if (command === 'M') { x = Number(tokens[index++]); y = Number(tokens[index++]); polygon = [[x, y]]; }
    else if (command === 'H') { x = Number(tokens[index++]); polygon.push([x, y]); }
    else if (command === 'V') { y = Number(tokens[index++]); polygon.push([x, y]); }
    else if (command === 'Z') { result.push(polygon); polygon = []; }
    else assert.fail(`Unexpected precise SVG path token ${command}`);
  }
  return result;
}

function insidePolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]; const [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function renderedPixels(svg, width, height) {
  const paths = [...svg.matchAll(/<path\b([^>]*)\/>/g)].flatMap(([, attributes]) => {
    if (!/opacity="1"/.test(attributes)) return [];
    const color = /fill="rgb\((\d+),(\d+),(\d+)\)"/.exec(attributes);
    const data = /\bd="([^"]*)"/.exec(attributes);
    return [{ color: color.slice(1).map(Number), polygons: polygons(data[1]) }];
  });
  return Array.from({ length: width * height }, (_, pixel) => {
    const x = pixel % width + 0.5; const y = Math.floor(pixel / width) + 0.5;
    const hits = paths.filter(path => path.polygons.reduce((count, polygon) => count + Number(insidePolygon(x, y, polygon)), 0) % 2);
    assert.ok(hits.length <= 1, 'coloured paths must not overlap at pixel centres');
    return hits.length ? [...hits[0].color, 255] : [0, 0, 0, 0];
  });
}

async function assertExact(specimen, options = {}) {
  const traced = await traceImage(specimen.url, { mode: 'precise', colors: 16, ...options });
  assert.equal(traced.width, specimen.width);
  assert.equal(traced.height, specimen.height);
  assert.match(traced.svg, new RegExp(`viewBox="0 0 ${specimen.width} ${specimen.height}"`));
  assert.doesNotMatch(traced.svg, /<image\b/);
  assert.deepEqual(renderedPixels(traced.svg, specimen.width, specimen.height), specimen.expected);
  return traced;
}

test('precise tracing retains every step, one-pixel stroke, gap, and isolated dot', async () => {
  const source = specimen(16, 16, (x, y) => {
    if (x === y && x < 8) return [0, 0, 0, 255];
    if ((x === 10 || x === 12) && y >= 2 && y <= 13) return [0, 0, 0, 255];
    if (x === 15 && y === 15) return [0, 0, 0, 255];
  });
  await assertExact(source);
});

test('precise tracing keeps letter counters transparent and touching colour regions separate', async () => {
  const source = specimen(20, 15, (x, y) => {
    if (x >= 2 && x <= 12 && y >= 2 && y <= 12 && !(x >= 5 && x <= 9 && y >= 5 && y <= 9)) return [0, 0, 0, 255];
    if (x >= 13 && x <= 16 && y >= 2 && y <= 12) return [255, 255, 255, 255];
    if (x === 17 && y >= 2 && y <= 12) return [255, 0, 0, 255];
    if (x === 18 && y >= 2 && y <= 12) return [255, 216, 0, 255];
  });
  const traced = await assertExact(source);
  assert.match(traced.svg, /fill-rule="evenodd"/);
});

test('small palettes preserve exact RGB values instead of merging nearby ink colours', async () => {
  const colors = [[0, 0, 0, 255], [2, 3, 5, 255], [248, 249, 250, 255], [255, 255, 255, 255]];
  await assertExact(specimen(12, 4, (x) => colors[Math.floor(x / 3)]), { colors: 4 });
});

test('interleaved colours and diagonal contacts reproduce a mixed source without overlaps or missing pixels', async () => {
  const colors = [[0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 255], [255, 220, 0, 255], null];
  let state = 0x715D;
  await assertExact(specimen(35, 29, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return colors[state % colors.length];
  }));
});

test('alpha edge threshold and optional speck filtering are explicit and preserve fine details by default', async () => {
  const faint = specimen(5, 5, (x, y) => x === 2 && y === 2 ? [255, 255, 255, 80] : null);
  const omitted = await traceImage(faint.url, { mode: 'precise', alphaThreshold: 128 });
  assert.ok(renderedPixels(omitted.svg, 5, 5).every(color => color[3] === 0));
  const kept = await traceImage(faint.url, { mode: 'precise', alphaThreshold: 50 });
  assert.deepEqual(renderedPixels(kept.svg, 5, 5)[12], [255, 255, 255, 255]);
  const source = specimen(9, 9, (x, y) => x === 1 && y === 1 || x === 6 && y >= 3 && y <= 7 ? [0, 0, 0, 255] : null);
  await assertExact(source);
  const filtered = await traceImage(source.url, { mode: 'precise', minArea: 2 });
  const pixels = renderedPixels(filtered.svg, 9, 9);
  assert.equal(pixels[10][3], 0, 'single-pixel noise is removed only when requested');
  assert.equal(pixels[4 * 9 + 6][3], 255, 'thin connected strokes remain');
});

test('smooth tracing remains available at original dimensions with tighter fit controls', async () => {
  const source = specimen(24, 24, (x, y) => (x - 12) ** 2 + (y - 12) ** 2 <= 64 ? [10, 20, 30, 255] : null);
  const traced = await traceImage(source.url, { mode: 'smooth', detail: 100, colors: 64 });
  assert.equal(traced.mode, 'smooth');
  assert.equal(traced.width, 24);
  assert.equal(traced.height, 24);
  assert.match(traced.svg, /viewBox="0 0 24 24"/);
  assert.match(traced.svg, /fill="rgb\(10,20,30\)"/);
  assert.match(traced.svg, /<path\b/);
});

test('invalid precision settings are rejected before a worker is created', () => {
  const source = specimen(1, 1, () => [0, 0, 0, 255]);
  assert.throws(() => traceImage(source.url, { mode: 'unknown' }), /precise or smooth/);
  assert.throws(() => traceImage(source.url, { colors: 65 }), /between 2 and 64/);
  assert.throws(() => traceImage(source.url, { alphaThreshold: 0 }), /between 1 and 254/);
  assert.throws(() => traceImage(source.url, { minArea: 21 }), /between 0 and 20/);
});
