import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorScrollAdjustment, wheelZoom, zoomAnchor } from '../src/lib/viewport.js';

test('wheel zoom moves in the expected direction and normalizes line/page events', () => {
  assert.ok(wheelZoom(100, -100) > 100);
  assert.ok(wheelZoom(100, 100) < 100);
  assert.equal(wheelZoom(100, 2, 1), wheelZoom(100, 32, 0));
  assert.equal(wheelZoom(100, -0.25, 2), wheelZoom(100, -200, 0));
  assert.equal(wheelZoom(100, 10000), wheelZoom(100, 400));
  assert.equal(wheelZoom(100, -10000), wheelZoom(100, -400));
  assert.equal(wheelZoom(100, 0), 100);
});

test('wheel zoom stays within useful bounds without accumulating excessive precision', () => {
  assert.equal(wheelZoom(1600, -400), 1600);
  assert.equal(wheelZoom(10, 400), 10);
  assert.equal(wheelZoom(2, 0), 10);
  assert.equal(wheelZoom(4000, 0), 1600);
  const result = wheelZoom(100, -37.25);
  assert.equal(result, Math.round(result * 100) / 100);
});

test('scroll correction preserves the cursor point when scaling and image centering both change', () => {
  const before = { left: 100, top: 50, width: 400, height: 800 };
  const pointer = { x: 150, y: 300 };
  const anchor = zoomAnchor(before, pointer);
  assert.deepEqual(anchor, { u: 0.125, v: 0.3125, clientX: 150, clientY: 300 });
  const after = { left: 40, top: -10, width: 800, height: 1600 };
  const shift = anchorScrollAdjustment(after, anchor);
  assert.deepEqual(shift, { x: -10, y: 190 });
  // Increasing scroll moves the image by the negative of that displacement.
  assert.equal(after.left - shift.x + after.width * anchor.u, pointer.x);
  assert.equal(after.top - shift.y + after.height * anchor.v, pointer.y);
});

test('anchors clamp outside-image mouse positions to an image edge', () => {
  const rect = { left: 200, top: 100, width: 300, height: 400 };
  assert.deepEqual(zoomAnchor(rect, { x: 50, y: 800 }), { u: 0, v: 1, clientX: 50, clientY: 800 });
  assert.deepEqual(zoomAnchor(rect, { x: 600, y: 50 }), { u: 1, v: 0, clientX: 600, clientY: 50 });
});

test('invalid wheel and geometry inputs are rejected before reaching browser scrolling', () => {
  for (const args of [[NaN, 1], [100, Infinity], [0, 1], [-1, 1], [100, 1, 3]]) {
    assert.throws(() => wheelZoom(...args), RangeError);
  }
  const rect = { left: 0, top: 0, width: 200, height: 100 };
  assert.throws(() => zoomAnchor({ ...rect, width: 0 }, { x: 1, y: 2 }), RangeError);
  assert.throws(() => zoomAnchor(rect, { x: Infinity, y: 2 }), RangeError);
  assert.throws(() => anchorScrollAdjustment(rect, { u: 2, v: 0, clientX: 0, clientY: 0 }), RangeError);
  assert.throws(() => anchorScrollAdjustment({ ...rect, top: NaN }, { u: 0, v: 0, clientX: 0, clientY: 0 }), RangeError);
});
