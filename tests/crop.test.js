import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCropBox, updateCropDrag } from '../src/lib/crop.js';

test('drawing in either direction keeps the same original-pixel corners without fractional span drift', () => {
  const start = { x: 10.6, y: 20.6 }; const end = { x: 100.4, y: 80.4 };
  const forward = updateCropDrag({ kind: 'draw', start }, end, 709, 700);
  const reverse = updateCropDrag({ kind: 'draw', start: end }, start, 709, 700);
  assert.deepEqual(forward, { x: 11, y: 21, width: 89, height: 59 });
  assert.deepEqual(reverse, forward);
});

test('moving an edge-constrained crop preserves its dimensions and stays within the source', () => {
  const operation = { kind: 'move', start: { x: 25, y: 35 }, box: { x: 10, y: 20, width: 80, height: 60 } };
  assert.deepEqual(updateCropDrag(operation, { x: -100, y: -100 }, 200, 150), { x: 0, y: 0, width: 80, height: 60 });
  assert.deepEqual(updateCropDrag(operation, { x: 500, y: 500 }, 200, 150), { x: 120, y: 90, width: 80, height: 60 });
});

test('all resize handles stay anchored without a click jump and cannot cross the opposite edge', () => {
  const box = { x: 10, y: 20, width: 80, height: 60 };
  const start = { x: 90, y: 80 };
  for (const handle of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    const operation = { kind: 'resize', handle, start, box };
    assert.deepEqual(updateCropDrag(operation, start, 200, 150), box);
    for (const current of [{ x: -500, y: -500 }, { x: 500, y: 500 }]) {
      const resized = updateCropDrag(operation, current, 200, 150);
      assert.ok(resized.width >= 1 && resized.height >= 1);
      assert.ok(resized.x >= 0 && resized.y >= 0);
      assert.ok(resized.x + resized.width <= 200 && resized.y + resized.height <= 150);
      assert.ok(Object.values(resized).every(Number.isInteger));
    }
  }
});

test('crop normalization clamps numeric edits and rejects invalid geometry', () => {
  assert.deepEqual(normalizeCropBox({ x: 699, y: 690, width: 100, height: 100 }, 709, 700), { x: 699, y: 690, width: 10, height: 10 });
  assert.deepEqual(normalizeCropBox({ x: 800, y: 900, width: 0, height: 0 }, 709, 700), { x: 708, y: 699, width: 1, height: 1 });
  assert.throws(() => normalizeCropBox({ x: NaN, y: 0, width: 10, height: 10 }, 709, 700), RangeError);
  assert.throws(() => normalizeCropBox({ x: 0, y: 0, width: 10, height: 10 }, 0, 700), RangeError);
});
