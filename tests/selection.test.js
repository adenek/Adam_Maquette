import test from 'node:test';
import assert from 'node:assert/strict';
import { boxSelection, moveCopies, selectIds } from '../src/lib/selection.js';

const copies = [
  { id: 'a', instanceId: 'a-1', x: 10, y: 20, width: 10, height: 10 },
  { id: 'a', instanceId: 'a-2', x: 50, y: 40, width: 25, height: 15 },
];

test('pointer selection replaces, adds, toggles, and clears without changing previous selections', () => {
  const selected = ['a', 'b'];
  assert.deepEqual(selectIds(selected, ['b', 'c']), ['b', 'c']);
  assert.deepEqual(selectIds(selected, ['b', 'c'], { shiftKey: true }), ['a', 'b', 'c']);
  assert.deepEqual(selectIds(selected, ['b', 'c'], { ctrlKey: true }), ['a', 'c']);
  assert.deepEqual(selectIds(selected, ['b'], { metaKey: true }), ['a']);
  assert.deepEqual(selectIds(selected, []), []);
  assert.deepEqual(selected, ['a', 'b']);
});

test('reverse box drags select intersecting source zones and print copies independently', () => {
  const a = { x: 51, y: 42 };
  const b = { x: 16, y: 26 };
  const forward = boxSelection(copies, b, a);
  assert.deepEqual(boxSelection(copies, a, b), forward);
  assert.deepEqual(forward.hits, ['a-1', 'a-2']);
  assert.deepEqual(boxSelection([{ id: 'region', box: copies[0] }], a, b).hits, ['region']);
});

test('print dragging keeps the group intact at the margins and test square', () => {
  const page = { width: 100, height: 90 };
  const coords = group => group.map(p => [p.x, p.y]);
  assert.deepEqual(coords(moveCopies(copies, 100, 100, page, 5, 16)), [[30, 34], [70, 54]]);
  assert.deepEqual(coords(moveCopies(copies, -50, -50, page, 5, 16)), [[5, 5], [45, 25]]);
  assert.deepEqual(coords(copies), [[10, 20], [50, 40]]);
});
