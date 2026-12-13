import assert from 'node:assert/strict';
import test from 'node:test';
import { clampPanelPosition, initialPanelPosition, parsePanelPositions } from '../src/lib/panelGeometry.js';

test('new panels start at the canvas edges or bottom center without consuming canvas space', () => {
  const workspace = { width: 1200, height: 800 };
  assert.deepEqual(initialPanelPosition('preparation', { width: 270, height: 600 }, workspace), { x: 18, y: 76 });
  assert.deepEqual(initialPanelPosition('print', { width: 310, height: 600 }, workspace), { x: 872, y: 76 });
  assert.deepEqual(initialPanelPosition('detail', { width: 660, height: 300 }, workspace), { x: 270, y: 482 });
});

test('dragged panels remain wholly visible when they fit inside a resized workspace', () => {
  const position = clampPanelPosition({ x: 900, y: 700 }, { width: 310, height: 400 }, { width: 1000, height: 650 });
  assert.deepEqual(position, { x: 680, y: 240 });
  assert.ok(position.x + 310 <= 990);
  assert.ok(position.y + 400 <= 640);
  assert.deepEqual(clampPanelPosition({ x: -500, y: -400 }, { width: 270, height: 400 }, { width: 1000, height: 650 }), { x: 10, y: 10 });
});

test('expansion keeps oversized panel headers accessible without trapping their position offscreen', () => {
  const workspace = { width: 1000, height: 650 };
  const expanded = clampPanelPosition({ x: 700, y: 1000 }, { width: 660, height: 900 }, workspace, 41);
  assert.deepEqual(expanded, { x: 330, y: 609 });
  assert.equal(expanded.y + 41, workspace.height);
  assert.deepEqual(clampPanelPosition({ x: 80, y: 200 }, { width: 1200, height: 900 }, workspace, 41), { x: 10, y: 200 });
  // Once collapsed, the whole header fits with the usual edge margin again.
  assert.deepEqual(clampPanelPosition(expanded, { width: 300, height: 41 }, workspace, 41), { x: 330, y: 599 });
});

test('stored panel positions are parsed defensively and clamp correctly after a smaller screen is used', () => {
  const stored = parsePanelPositions('{"preparation":{"x":1600,"y":900},"print":{"x":10,"y":"bad"},"detail":{"x":20,"y":30},"unknown":{"x":1,"y":2}}');
  assert.deepEqual(stored, { preparation: { x: 1600, y: 900 }, detail: { x: 20, y: 30 } });
  assert.deepEqual(clampPanelPosition(stored.preparation, { width: 270, height: 500 }, { width: 1000, height: 700 }), { x: 720, y: 190 });
  for (const value of ['not json', 'null', '[]', '{}', undefined, '{"preparation":{"x":null,"y":1}}']) assert.deepEqual(parsePanelPositions(value), {});
  assert.deepEqual(parsePanelPositions(' '.repeat(10_001)), {});
});

test('invalid panel geometry is rejected before positioning the browser UI', () => {
  const panel = { width: 270, height: 500 }; const workspace = { width: 1000, height: 700 };
  assert.throws(() => clampPanelPosition({ x: NaN, y: 10 }, panel, workspace), RangeError);
  assert.throws(() => clampPanelPosition({ x: 10, y: 10 }, { ...panel, width: 0 }, workspace), RangeError);
  assert.throws(() => initialPanelPosition('print', panel, { ...workspace, height: Infinity }), RangeError);
  assert.throws(() => clampPanelPosition({ x: 10, y: 10 }, panel, workspace, 0), RangeError);
});
