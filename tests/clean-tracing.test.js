import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { traceImage } from '../server/processing.js';

const clamp = value => Math.max(0, Math.min(1, value));
function specimen(width, height, paint) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const color = paint(x + 0.5, y + 0.5) || [0, 0, 0, 0];
    color.forEach((value, channel) => { png.data[(y * width + x) * 4 + channel] = Math.round(value); });
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}
function distanceToSegment(x, y, ax, ay, bx, by) {
  const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}
function aCoverage(x, y) {
  return clamp(1.7 - Math.min(distanceToSegment(x, y, 4, 25, 13, 3), distanceToSegment(x, y, 13, 3, 22, 25), distanceToSegment(x, y, 8, 16, 18, 16)));
}
function grayscaleCoverage(coverage) {
  return coverage > 0 ? [255 * (1 - coverage), 255 * (1 - coverage), 255 * (1 - coverage), 255] : null;
}
function paths(svg) {
  return [...svg.matchAll(/<path\b([^>]*)\/>/g)].filter(([, attrs]) => /opacity="1"/.test(attrs)).map(([, attrs]) => ({
    fill: /fill="([^"]*)"/.exec(attrs)[1], d: /\bd="([^"]*)"/.exec(attrs)[1],
  })).filter(path => path.d.trim());
}

// Flatten exported cubic curves independently to check real holes/ink coverage.
function polygons(path) {
  const tokens = path.match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) || [];
  const result = []; let points = []; let x = 0; let y = 0; let command;
  for (let index = 0; index < tokens.length;) {
    if (/^[A-Za-z]$/.test(tokens[index])) command = tokens[index++];
    if (command === 'Z' || command === 'z') { result.push(points); points = []; command = undefined; continue; }
    if (command === 'M' || command === 'L') {
      x = Number(tokens[index++]); y = Number(tokens[index++]); points.push([x, y]);
      if (command === 'M') command = 'L';
    } else if (command === 'C') {
      const ax = Number(tokens[index++]); const ay = Number(tokens[index++]); const bx = Number(tokens[index++]); const by = Number(tokens[index++]);
      const endX = Number(tokens[index++]); const endY = Number(tokens[index++]);
      for (let step = 1; step <= 20; step++) {
        const t = step / 20; const s = 1 - t;
        points.push([s ** 3 * x + 3 * s ** 2 * t * ax + 3 * s * t ** 2 * bx + t ** 3 * endX, s ** 3 * y + 3 * s ** 2 * t * ay + 3 * s * t ** 2 * by + t ** 3 * endY]);
      }
      x = endX; y = endY;
    } else assert.fail(`Unexpected exported curve command ${command}`);
  }
  return result;
}
function contains(path, x, y) {
  let inside = false;
  for (const polygon of polygons(path)) for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]; const [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

test('default clean mode rebuilds antialiased stencil edges as one solid Bezier ink shape', async () => {
  const source = specimen(26, 29, (x, y) => grayscaleCoverage(aCoverage(x, y)));
  const result = await traceImage(source);
  assert.equal(result.mode, 'clean'); assert.equal(result.profile, 'stencil');
  assert.equal(result.width, 26); assert.equal(result.height, 29);
  assert.match(result.svg, /viewBox="0 0 26 29"/);
  const ink = paths(result.svg);
  assert.equal(ink.length, 1, 'grey antialias shades must not become separate vector layers');
  assert.equal(ink[0].fill, 'rgb(0,0,0)');
  assert.match(ink[0].d, /C/, 'actual cubic Bezier curves must replace grid stairs');
  assert.doesNotMatch(ink[0].d, /[HV]/);
  assert.doesNotMatch(result.svg, /<image\b/);
  assert.ok(contains(ink[0].d, 13, 16), 'the crossbar remains ink');
  assert.equal(contains(ink[0].d, 13, 10), false, 'the letter counter stays open');
});

test('clean curves preserve ring holes and fine connected strokes without speck removal', async () => {
  const ring = specimen(32, 32, (x, y) => grayscaleCoverage(clamp(Math.min(11.5 - Math.hypot(x - 16, y - 16), Math.hypot(x - 16, y - 16) - 6.5))));
  const traced = await traceImage(ring, { mode: 'clean', profile: 'stencil', minArea: 0 });
  const path = paths(traced.svg)[0].d;
  assert.match(path, /C/);
  assert.equal(contains(path, 16, 16), false, 'the counter is transparent');
  assert.ok(contains(path, 24.5, 16), 'the ring remains solid');
  const fine = specimen(15, 20, (x, y) => Math.abs(x - 7.5) < 0.6 && y >= 3 && y <= 17 ? [0, 0, 0, 255] : null);
  const thin = await traceImage(fine, { mode: 'clean', profile: 'stencil', minArea: 0 });
  assert.ok(contains(paths(thin.svg)[0].d, 7.5, 10), 'a one-source-pixel vertical stroke survives');
});

test('single red and white stencils keep their ink instead of becoming black masks', async () => {
  const red = specimen(26, 29, (x, y) => {
    const coverage = aCoverage(x, y);
    return coverage > 0 ? [255, 255 * (1 - coverage), 255 * (1 - coverage), 255] : null;
  });
  const tracedRed = await traceImage(red, { mode: 'clean', profile: 'stencil' });
  const redInk = paths(tracedRed.svg);
  assert.equal(redInk.length, 1); assert.equal(redInk[0].fill, 'rgb(255,0,0)');
  const white = specimen(26, 29, (x, y) => {
    const coverage = aCoverage(x, y);
    return coverage > 0 ? [255, 255, 255, 255 * coverage] : null;
  });
  const tracedWhite = await traceImage(white, { mode: 'clean', profile: 'stencil', alphaThreshold: 1 });
  assert.equal(paths(tracedWhite.svg)[0].fill, 'rgb(255,255,255)');
  assert.match(paths(tracedWhite.svg)[0].d, /C/);
});

test('auto clean colour tracing preserves genuinely different inks with curved outlines', async () => {
  const source = specimen(44, 24, (x, y) => {
    if (Math.hypot(x - 11, y - 12) < 8) return [255, 0, 0, 255];
    if (Math.hypot(x - 32, y - 12) < 8) return [255, 220, 0, 255];
    return null;
  });
  const traced = await traceImage(source, { mode: 'clean', profile: 'auto' });
  assert.equal(traced.profile, 'color');
  const ink = paths(traced.svg);
  assert.deepEqual(new Set(ink.map(path => path.fill)), new Set(['rgb(255,0,0)', 'rgb(255,220,0)']));
  assert.ok(ink.every(path => /C/.test(path.d)));
  assert.match(traced.svg, /viewBox="0 0 44 24"/);
});

test('raw backing projection retains white antialias coverage before cleanup and keeps backing transparent', async () => {
  const background = [219, 250, 253];
  const source = specimen(26, 29, (x, y) => {
    const coverage = aCoverage(x, y);
    return [...background.map(channel => channel + (255 - channel) * coverage), 255];
  });
  const traced = await traceImage(source, { mode: 'clean', profile: 'stencil', background, inkThreshold: 160 });
  const ink = paths(traced.svg);
  assert.equal(ink.length, 1); assert.equal(ink[0].fill, 'rgb(255,255,255)');
  assert.ok(contains(ink[0].d, 13, 16));
  assert.equal(contains(ink[0].d, 1, 1), false, 'the cyan backing must remain transparent');
  assert.equal(contains(ink[0].d, 13, 10), false, 'the letter counter stays clear');
});

test('clean-only settings are validated and do not accept remote background references', () => {
  const source = specimen(1, 1, () => [0, 0, 0, 255]);
  assert.throws(() => traceImage(source, { profile: 'invent' }), /auto, stencil or color/);
  assert.throws(() => traceImage(source, { inkThreshold: 0 }), /between 1 and 254/);
  assert.throws(() => traceImage(source, { background: 'https://example.com/image' }), /three RGB channels/);
});
