import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, packItems, spacingProblem } from '../src/lib/geometry.js';

const tolerance = 1e-7;

function verifyLayout(result, items, page, options) {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const placement of result.placements) {
    const source = byId.get(placement.id);
    assert.ok(source);
    assert.equal(placement.width, placement.rotation === 90 ? source.height : source.width);
    assert.equal(placement.height, placement.rotation === 90 ? source.width : source.height);
    assert.ok(placement.x >= options.margin - tolerance);
    assert.ok(placement.y >= options.margin - tolerance);
    assert.ok(placement.x + placement.width <= page.width - options.margin + tolerance);
    assert.ok(placement.y + placement.height <= page.height - options.margin + tolerance);
  }
  for (let i = 0; i < result.placements.length; i += 1) {
    for (let j = i + 1; j < result.placements.length; j += 1) {
      const a = result.placements[i];
      const b = result.placements[j];
      if (a.page !== b.page) continue;
      assert.ok(
        a.x + a.width + options.gap <= b.x + tolerance
          || b.x + b.width + options.gap <= a.x + tolerance
          || a.y + a.height + options.gap <= b.y + tolerance
          || b.y + b.height + options.gap <= a.y + tolerance,
        `Decals ${a.instanceId} and ${b.instanceId} must have the requested cutting gap.`,
      );
    }
  }
}

test('reference measurements establish one uniform millimetre-per-pixel conversion', () => {
  assert.equal(calibrate({ width: 200, height: 100 }, 20), 0.1);
  assert.equal(calibrate({ width: 200, height: 100 }, 20, 'height'), 0.2);
  assert.throws(() => calibrate({ width: 0 }, 20), RangeError);
  assert.throws(() => calibrate({ width: 200 }, -1), RangeError);
  assert.throws(() => calibrate({ width: 200 }, 20, 'diagonal'), RangeError);
});

test('quantities pack across pages, preserving dimensions, margins, and gaps', () => {
  const items = [{ id: 'marking', width: 44, height: 44, quantity: 6 }];
  const page = { width: 100, height: 100 };
  const options = { margin: 5, gap: 2, allowRotation: false };
  const result = packItems(items, page, options);
  assert.equal(result.placements.length, 6);
  assert.equal(result.pageCount, 2);
  assert.equal(result.unplaced.length, 0);
  assert.equal(new Set(result.placements.map((item) => item.instanceId)).size, 6);
  assert.ok(result.utilization > 0 && result.utilization <= 1);
  verifyLayout(result, items, page, options);
});

test('rotation is opt-in and reports a swapped final footprint', () => {
  const items = [{ id: 'wide', width: 45, height: 65 }];
  const page = { width: 80, height: 60 };
  assert.equal(packItems(items, page, { margin: 5 }).unplaced.length, 1);
  const options = { margin: 5, gap: 2, allowRotation: true };
  const result = packItems(items, page, options);
  assert.equal(result.pageCount, 1);
  assert.equal(result.placements[0].rotation, 90);
  assert.equal(result.placements[0].width, 65);
  assert.equal(result.placements[0].height, 45);
  verifyLayout(result, items, page, options);
});

test('an exact page fit does not need a cutting gap beyond its outer margin', () => {
  const items = [{ id: 'exact', width: 90, height: 90 }];
  const page = { width: 100, height: 100 };
  const options = { margin: 5, gap: 20 };
  const result = packItems(items, page, options);
  assert.equal(result.placements.length, 1);
  assert.equal(result.utilization, 1);
  verifyLayout(result, items, page, options);
});

test('oversized items are reported instead of being silently resized', () => {
  const result = packItems([{ id: 'oversized', width: 500, height: 500, quantity: 2 }], { width: 210, height: 297 });
  assert.equal(result.pageCount, 0);
  assert.equal(result.placements.length, 0);
  assert.equal(result.unplaced.length, 2);
  assert.equal(result.unplaced[0].width, 500);
  assert.equal(result.utilization, 0);
});

test('mixed decals pack reproducibly without overlaps or distortion', () => {
  const items = Array.from({ length: 60 }, (_, index) => ({
    id: `decal-${index}`, width: 2.5 + (index * 17 % 30),
    height: 3.25 + (index * 13 % 40), quantity: index % 3 + 1,
  }));
  const page = { width: 100, height: 140 };
  const options = { margin: 6, gap: 3, allowRotation: true };
  const result = packItems(items, page, options);
  assert.deepEqual(result, packItems(items, page, options));
  assert.equal(result.placements.length, items.reduce((total, item) => total + item.quantity, 0));
  assert.equal(result.unplaced.length, 0);
  verifyLayout(result, items, page, options);
});

test('packing a long strip first can eliminate a second sheet without losing cutting space', () => {
  const items = [[26, 28], [54, 42], [33, 27], [63, 16], [16, 23]]
    .map(([width, height], i) => ({ id: String(i), width, height }));
  const page = { width: 100, height: 100 };
  const options = { gap: 2, margin: 5, allowRotation: true };
  const result = packItems(items, page, options);
  assert.equal(result.pageCount, 1);
  assert.equal(result.placements.length, items.length);
  verifyLayout(result, items, page, options);
});

test('spacing checks respect sheet boundaries, exact gaps and touching edges', () => {
  const a = { x: 5, y: 5, page: 1, width: 12, height: 20 };
  const b = { ...a, y: 27 };
  const copies = [b, { ...a, page: 0 }, a];
  assert.equal(spacingProblem(copies, 2), '');
  assert.match(spacingProblem(copies, 2.01), /sheet 2/);
  assert.equal(spacingProblem([a, { ...a, x: 17 }], 0), '');
  assert.match(spacingProblem([a, { ...a, x: 16.99 }], 0), /overlap/);
  assert.equal(copies[0], b);
});

test('invalid dimensions, quantities, and margins give useful errors', () => {
  assert.throws(() => packItems([], { width: 0, height: 100 }), /Page width/);
  assert.throws(() => packItems([], { width: 10, height: 10 }), /Margins/);
  assert.throws(() => packItems([{ width: 10, height: 5, quantity: 1.5 }], { width: 100, height: 100 }), /whole number/);
  assert.throws(() => packItems([{ width: -2, height: 5 }], { width: 100, height: 100 }), /Decal width/);
  assert.throws(() => packItems([], { width: 100, height: 100 }, { gap: -1 }), /gap/);
  assert.deepEqual(packItems([], { width: 100, height: 100 }), {
    placements: [], pageCount: 0, unplaced: [], utilization: 0,
  });
});
