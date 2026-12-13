import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPrintPositions, layoutAtSourcePositions, packOverflow } from '../src/lib/printLayout.js';

const page = { width: 210, height: 297 };
const options = { margin: 5, mmPerPixel: 0.1, reserveBottom: 16 };
const decal = (id, x, y, extra = {}) => ({
  id, box: { x, y, width: 100, height: 40 }, width: 10, height: 4, quantity: 1, included: true, ...extra,
});

test('print positions follow calibrated source coordinates without changing size or rotation', () => {
  const result = layoutAtSourcePositions([decal('a', 100, 200), decal('b', 350, 50, { width: 21, height: 8.4 })], page, options);
  assert.deepEqual(result.placements, [
    { id: 'a', instanceId: 'a-1', page: 0, x: 15, y: 25, width: 10, height: 4, rotation: 0 },
    { id: 'b', instanceId: 'b-1', page: 0, x: 40, y: 10, width: 21, height: 8.4, rotation: 0 },
  ]);
  assert.equal(result.pageCount, 1);
  assert.equal(result.unplaced.length, 0);
});

test('adding or removing decals never moves any other decal', () => {
  const a = decal('a', 20, 70); const b = decal('b', 200, 300); const c = decal('c', 500, 60);
  const base = layoutAtSourcePositions([a, b], page, options);
  const added = layoutAtSourcePositions([c, b, a], page, options);
  const removed = layoutAtSourcePositions([b], page, options);
  for (const placement of base.placements) {
    assert.deepEqual(added.placements.find(candidate => candidate.id === placement.id), placement);
  }
  assert.deepEqual(removed.placements[0], base.placements[1]);
});

test('manual print coordinates are absolute millimetres and retain physical dimensions', () => {
  const result = layoutAtSourcePositions([decal('manual', 900, 800, { printPosition: { x: 12.5, y: 23.75 }, width: 35, height: 14 })], page, options);
  assert.deepEqual(result.placements[0], {
    id: 'manual', instanceId: 'manual-1', page: 0, x: 12.5, y: 23.75, width: 35, height: 14, rotation: 0,
  });
});

test('copies repeat at the same location on separate pages while excluded decals are ignored', () => {
  const result = layoutAtSourcePositions([
    decal('a', 100, 200, { quantity: 3 }),
    decal('b', 300, 400, { quantity: 2 }),
    { included: false, quantity: 9999, width: NaN },
  ], page, options);
  assert.equal(result.pageCount, 3);
  assert.equal(result.placements.length, 5);
  assert.deepEqual(result.placements.filter(item => item.id === 'a').map(item => [item.page, item.x, item.y]), [[0, 15, 25], [1, 15, 25], [2, 15, 25]]);
  assert.deepEqual(result.placements.filter(item => item.id === 'b').map(item => item.page), [0, 1]);
  assert.equal(new Set(result.placements.map(item => item.instanceId)).size, 5);
});

test('items outside page bounds or the reserved test-square strip are reported and never tiled or resized', () => {
  const result = layoutAtSourcePositions([
    decal('fits', 0, 0),
    decal('offRight', 1980, 0),
    decal('offBottom', 0, 2700, { quantity: 2 }),
    decal('insideMargin', 0, 0, { printPosition: { x: 0, y: 10 } }),
  ], page, options);
  assert.equal(result.placements.length, 1);
  assert.equal(result.pageCount, 1);
  assert.equal(result.unplaced.length, 4);
  assert.equal(result.unplaced.find(item => item.id === 'offRight').x, 203);
  assert.equal(result.unplaced.find(item => item.id === 'offBottom').height, 4);
  assert.ok(result.unplaced.every(item => /current position/.test(item.reason)));
  const noReserve = layoutAtSourcePositions([decal('atBottom', 0, 2760)], page, { ...options, reserveBottom: 0 });
  assert.equal(noReserve.placements.length, 1);
});

test('overlapping source regions are preserved and utilization stays a bounded fraction', () => {
  const result = layoutAtSourcePositions(Array.from({ length: 60 }, (_, index) => decal(`overlap-${index}`, 0, 0, { width: 190, height: 260 })), page, options);
  assert.equal(result.placements.length, 60);
  assert.equal(result.utilization, 1);
  assert.ok(result.placements.every(item => item.x === 5 && item.y === 5));
  assert.deepEqual(layoutAtSourcePositions([], page, options), { placements: [], pageCount: 0, unplaced: [], utilization: 0 });
});

test('packing moves only overflow, respecting gaps, existing positions and the test-square strip', () => {
  const items = [
    decal('fixed', 0, 0, { width: 100, height: 271 }),
    decal('off', 2200, 0, { width: 98, height: 271, quantity: 2 }),
    decal('oversized', 0, 0, { width: 200, height: 272 }),
    decal('excluded', 2200, 0, { included: false }),
  ];
  const before = layoutAtSourcePositions(items, page, options);
  const changes = packOverflow(before, page, { ...options, gap: 2 });
  assert.deepEqual(changes.map(p => [p.instanceId, p.page, p.x, p.y]), [['off-1', 0, 107, 5], ['off-2', 1, 5, 5]]);
  const updated = applyPrintPositions(items, changes);
  assert.equal(updated[0], items[0]);
  assert.equal(items[1].copyPositions, undefined);
  const after = layoutAtSourcePositions(updated, page, options);
  assert.deepEqual(after.placements, [...before.placements, ...changes]);
  assert.deepEqual(after.unplaced.map(p => p.id), ['oversized']);
  assert.deepEqual(packOverflow(after, page, options), []);
});

test('rotation and independent copy edits survive re-layout and repacking', () => {
  const items = [decal('wide', 3000, 0, { width: 230, height: 40, quantity: 2 })];
  const before = layoutAtSourcePositions(items, page, options);
  assert.deepEqual(packOverflow(before, page, options), []);
  const changes = packOverflow(before, page, { ...options, allowRotation: true });
  assert.ok(changes.every(p => p.rotation === 90 && p.width === 40 && p.height === 230));
  const packed = applyPrintPositions(items, changes);
  const moved = applyPrintPositions(packed, [{ ...changes[1], x: 90 }]);
  const after = layoutAtSourcePositions(moved, page, options);
  assert.deepEqual(after.placements, [changes[0], { ...changes[1], x: 90 }]);
  assert.equal(after.pageCount, 1);
  const shifted = layoutAtSourcePositions(moved, page, { ...options, margin: 6 });
  assert.deepEqual(packOverflow(shifted, page, { ...options, margin: 6, allowRotation: true }).map(p => p.rotation), [90, 90]);
});

test('invalid input, copy limits and unusable page margins are rejected before layout', () => {
  assert.throws(() => layoutAtSourcePositions(null, page, options), TypeError);
  assert.throws(() => layoutAtSourcePositions([], { width: Infinity, height: 297 }, options), RangeError);
  assert.throws(() => layoutAtSourcePositions([], page, { ...options, mmPerPixel: 0 }), /millimetres per pixel/);
  assert.throws(() => layoutAtSourcePositions([], page, { ...options, margin: 120 }), /no printable area/);
  assert.throws(() => layoutAtSourcePositions([decal('a', 0, 0, { quantity: 1.5 })], page, options), /whole number/);
  assert.throws(() => layoutAtSourcePositions([decal('a', 0, 0, { quantity: 101 })], page, options), /100 copies/);
  assert.throws(() => layoutAtSourcePositions([decal('a', -1, 0)], page, options), /Source x/);
  assert.throws(() => layoutAtSourcePositions([decal('a', 0, 0, { printPosition: { x: 5, y: NaN } })], page, options), /Print y/);
  assert.throws(() => layoutAtSourcePositions(Array.from({ length: 51 }, (_, index) => decal(String(index), 0, 0, { quantity: 100 })), page, options), /5,000 total/);
});
