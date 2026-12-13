import test from 'node:test';
import assert from 'node:assert/strict';
import { withCleanedSource } from '../src/lib/artwork.js';

test('background changes preserve reconstructed paths and their print settings while refreshing the comparison raster', () => {
  for (const kind of ['text', 'dashes']) {
    const item = { id: 'one', svg: '<svg>paths</svg>', reconstruction: { kind, settings: {} }, included: false, scale: 1.5, quantity: 2, printPosition: { x: 15, y: 20 } };
    const refreshed = withCleanedSource(item, 'new-pixels', 'new-cleanup');
    assert.deepEqual(refreshed, { ...item, image: 'new-pixels', cleanKey: 'new-cleanup' });
    assert.equal('image' in item, false, 'the undo snapshot is never mutated');
  }
});

test('background changes invalidate image traces without converting them into reconstructed artwork', () => {
  const refreshed = withCleanedSource({ id: 'trace', svg: '<svg>old trace</svg>' }, 'new-pixels', 'new-cleanup');
  assert.equal(refreshed.svg, null);
  assert.equal(refreshed.image, 'new-pixels');
  assert.equal(refreshed.reconstruction, undefined);
});
