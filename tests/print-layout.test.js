import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPrintPositions, layoutAtSourcePositions, packOverflow, repackAll, repackSelection, placePaste, appendPrintCopies, removePrintCopies } from '../src/lib/printLayout.js';
import { bounds, spacingProblem } from '../src/lib/geometry.js';

const page = { width: 210, height: 297 };
const options = { margin: 5, mmPerPixel: 0.1, reserveBottom: 16 };
const decal = (id, x, y, extra = {}) => ({
  id, box: { x, y, width: 100, height: 40 }, width: 10, height: 4, quantity: 1, included: true, ...extra,
});

const settings = { ...page, margin: 5, gap: 2, testSquare: true };

test('packing ten selected copies stays local and respects neighbours, rotation and copy IDs', () => {
  const positions = Array.from({ length: 10 }, (_, i) => ({
    x: 50 + (i % 5) * 20, y: 80 + Math.floor(i / 5) * 25, page: 2, rotation: i === 1 ? 90 : 0,
  }));
  const items = [decal('a', 0, 0, { quantity: 11, copyPositions: [...positions,
    { x: 62, y: 80, page: 2, rotation: 0 }] }), decal('b', 450, 750)];
  const before = layoutAtSourcePositions(items, page, options).placements;
  const sheet = before.filter(p => p.page === 2);
  const selected = new Set(sheet.slice(0, 10).map(p => p.instanceId));
  const changes = repackSelection(sheet, selected, page, { ...options, gap: 2 });
  assert.equal(changes.length, 10);
  assert.ok(changes.every(p => p.page === 2 && p.x >= 50 && p.y >= 80 && p.x + p.width <= 140 && p.y + p.height <= 109));
  assert.equal(changes.find(p => p.instanceId === 'a-2').rotation, 90);
  const box = bounds(changes);
  assert.ok(box.width * box.height < 90 * 29);
  const after = layoutAtSourcePositions(applyPrintPositions(items, changes), page, options);
  assert.deepEqual(after.placements.slice(10), before.slice(10));
  assert.equal(spacingProblem(after.placements, 2), '');
});

test('free placement tolerates conflicts, local repacking grows only as needed and fails atomically', () => {
  const items = [decal('a', 450, 450), decal('b', 450, 450)];
  const free = { ...options, gap: 2, freePlacement: true };
  const layout = layoutAtSourcePositions(items, page, free);
  assert.equal(layout.error, undefined);
  assert.match(layout.warning, /overlap/);
  const selected = new Set(['a-1', 'b-1']);
  const changes = repackSelection(layout.placements, selected, page, free);
  assert.equal(spacingProblem(changes, 2), '');
  assert.ok(changes.every(p => p.x >= 47 && p.y >= 47 && p.x + p.width <= 63 && p.y + p.height <= 57));
  const before = structuredClone(layout.placements);
  assert.throws(() => repackSelection(layout.placements, selected, { width: 20, height: 30 }, free), /cannot fit/);
  assert.deepEqual(layout.placements, before);
  const outside = layoutAtSourcePositions([decal('x', 0, 2700)], page, free);
  assert.equal(outside.unplaced.length, 1);
});

test('pasting a selection preserves spacing and rotation, selects fresh copies and leaves originals in place', () => {
  const items = [decal('a-b', 0, 0, { printPosition: { x: 5, y: 5, rotation: 90 } }), decal('b', 60, 0)];
  const { placements } = layoutAtSourcePositions(items, page, options);
  const pasted = placePaste(placements, placements, 0, 1, settings);
  assert.deepEqual(pasted.map(p => [p.x, p.y, p.rotation]), [[23, 5, 90], [29, 5, 0]]);
  const next = appendPrintCopies(items, pasted);
  assert.deepEqual(next.selection, ['a-b-2', 'b-2']);
  const after = layoutAtSourcePositions(next.items, page, options);
  assert.equal(after.pageCount, 1);
  assert.deepEqual(after.placements.filter(p => !next.selection.includes(p.instanceId)), placements);
  const again = placePaste(placements, after.placements, 0, 1, settings);
  assert.deepEqual(again.map(p => [p.x, p.y]), [[5, 17], [11, 17]]);
  assert.equal(items[0].quantity, 1);
});

test('paste targets the active sheet and opens a new sheet when the test square leaves no room', () => {
  const copies = [{ x: 5, y: 5, width: 200, height: 135, page: 0 }];
  assert.equal(placePaste(copies, [], 2, 4, settings)[0].page, 2);
  assert.equal(placePaste(copies, copies, 0, 4, settings)[0].page, 4);
  assert.equal(placePaste(copies, copies, 0, 4, { ...settings, testSquare: false })[0].page, 0);
  assert.throws(() => placePaste(copies, copies, 0, 100, settings), /100 sheets/);
  assert.throws(() => appendPrintCopies([decal('a', 0, 0, { quantity: 99 })], [{ id: 'a' }, { id: 'a' }]), /100 copies/);
});

test('deleting individual copies preserves surviving positions, and paste can restore an excluded decal', () => {
  const items = [decal('a', 0, 0, { quantity: 3, svg: '<svg/>', copyPositions: [
    null, { x: 60, y: 70, page: 0, rotation: 90 }, { x: 80, y: 10, page: 0 },
  ] }), decal('b', 2200, 0)];
  const layout = layoutAtSourcePositions(items, page, options);
  const [first, middle, last] = layout.placements;
  const one = removePrintCopies(items, layout, [first, last]);
  assert.equal(one[1], items[1]);
  const after = layoutAtSourcePositions(one, page, options);
  assert.deepEqual(after.placements, [{ ...middle, instanceId: 'a-1' }]);
  const none = removePrintCopies(one, after, after.placements);
  assert.equal(none[0].included, false);
  assert.equal(none[0].svg, items[0].svg);
  const restored = appendPrintCopies(none, [middle]);
  assert.deepEqual(layoutAtSourcePositions(restored.items, page, options), after);
});

test('deleting the only copy on a sheet closes the empty sheet without moving other artwork', () => {
  const items = [decal('a', 0, 0, { quantity: 3 }), decal('b', 100, 200, { printPosition: { x: 30, y: 60, page: 2 } })];
  const layout = layoutAtSourcePositions(items, page, options);
  const next = removePrintCopies(items, layout, [layout.placements[1]]);
  const after = layoutAtSourcePositions(next, page, options);
  assert.deepEqual(after.placements.map(p => [p.instanceId, p.page, p.x, p.y]), [
    ['a-1', 0, 5, 5], ['a-2', 1, 5, 5], ['b-1', 1, 30, 60],
  ]);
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
  assert.match(result.error, /overlap.*Repack all/);
  assert.equal(result.utilization, 1);
  assert.ok(result.placements.every(item => item.x === 5 && item.y === 5));
  assert.deepEqual(layoutAtSourcePositions([], page, options), { placements: [], pageCount: 0, unplaced: [], utilization: 0 });
});

test('auto-repack responds to gap, paper and copy changes and freezes at the displayed positions', () => {
  const items = [decal('a', 0, 0, { width: 98, height: 271, quantity: 2 }),
    decal('b', 0, 0, { included: false })];
  const auto = { ...options, autoRepack: true, gap: 4 };
  const first = layoutAtSourcePositions(items, page, auto);
  assert.equal(first.pageCount, 1);
  assert.equal(first.error, undefined);
  assert.equal(layoutAtSourcePositions(items, page, { ...auto, gap: 5 }).pageCount, 2);
  assert.equal(layoutAtSourcePositions(items, { ...page, width: 209 }, auto).pageCount, 2);
  const more = layoutAtSourcePositions([{ ...items[0], quantity: 3 }], page, auto);
  assert.equal(more.pageCount, 2);
  assert.equal(more.placements.length, 3);
  const frozen = applyPrintPositions(items, first.placements);
  assert.deepEqual(layoutAtSourcePositions(frozen, page, options).placements, first.placements);
  assert.equal(items[0].copyPositions, undefined);
});

test('auto-repack repairs manual collisions and preserves all positions if any copy is too big', () => {
  const items = [decal('a', 0, 0), decal('b', 0, 0, { width: 225, height: 10 })];
  const auto = { ...options, gap: 3, autoRepack: true, allowRotation: true };
  const result = layoutAtSourcePositions(items, page, auto);
  assert.equal(result.error, undefined);
  assert.equal(result.placements.find(p => p.id === 'b').rotation, 90);
  const manual = layoutAtSourcePositions(items, page, options);
  const failed = layoutAtSourcePositions(items, page, { ...auto, allowRotation: false });
  assert.match(failed.error, /cannot fit/);
  assert.deepEqual(failed.placements, manual.placements);
  assert.deepEqual(failed.unplaced, manual.unplaced);
  const overlap = layoutAtSourcePositions([decal('a', 0, 0), decal('b', 0, 0), decal('c', 3000, 0)], page, options);
  assert.throws(() => packOverflow(overlap, page, options), /overlap/);
});

test('repack all consolidates placed copies even when nothing is outside the print area', () => {
  const items = [decal('a', 100, 0, { width: 98, height: 271, quantity: 2 }), decal('b', 0, 0, { included: false })];
  const before = layoutAtSourcePositions(items, page, options);
  assert.equal(before.pageCount, 2);
  assert.equal(before.unplaced.length, 0);
  const changes = repackAll(before, page, { ...options, gap: 4 });
  const updated = applyPrintPositions(items, changes);
  const after = layoutAtSourcePositions(updated, page, options);
  assert.equal(after.pageCount, 1);
  assert.deepEqual(after.placements.map(p => [p.instanceId, p.x, p.y]), [['a-1', 5, 5], ['a-2', 107, 5]]);
  assert.equal(updated[1], items[1]);
  assert.deepEqual(layoutAtSourcePositions(items, page, options), before);
});

test('repack all includes overflow and leaves the layout intact if any copy cannot fit', () => {
  const items = [decal('a', 0, 0), decal('wide', 3000, 0, { width: 230, height: 40 })];
  const before = layoutAtSourcePositions(items, page, options);
  assert.throws(() => repackAll(before, page, options), /cannot fit/);
  assert.deepEqual(before, layoutAtSourcePositions(items, page, options));
  const changes = repackAll(before, page, { ...options, allowRotation: true });
  const after = layoutAtSourcePositions(applyPrintPositions(items, changes), page, options);
  assert.equal(after.unplaced.length, 0);
  assert.equal(after.placements.length, 2);
  assert.equal(after.placements[1].rotation, 90);
  assert.throws(() => repackAll(after, page, options), /cannot fit/);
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
