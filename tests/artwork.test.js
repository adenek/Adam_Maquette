import test from 'node:test';
import assert from 'node:assert/strict';
import { decalPalette, decalSvg, withCleanedSource } from '../src/lib/artwork.js';
import { sheetSvg } from '../src/lib/export.js';
import sharp from 'sharp';

test('individual inks can swap without changing the original vector, holes or opacity', () => {
  const svg = `<svg><g fill="#AABBCC"><path fill-rule="evenodd" d="M0 0H10V10Z"/>
    <path fill="none" stroke='rgb(255, 0, 0)' stroke-opacity="0.5"/>
    <rect fill="#abc" stroke="none"/><circle fill="red"/></g></svg>`;
  const item = { svg, colorOverrides: { '#aabbcc': '#ff0000', '#ff0000': '#aabbcc' } };
  assert.deepEqual(decalPalette(svg), ['#aabbcc', '#ff0000']);
  const result = decalSvg(item);
  assert.match(result, /<g fill="#ff0000"><path fill-rule="evenodd"/);
  assert.match(result, /fill="none" stroke='#aabbcc' stroke-opacity="0.5"/);
  assert.match(result, /<rect fill="#ff0000" stroke="none"\/><circle fill="#aabbcc"/);
  assert.equal(item.svg, svg);
  assert.equal(decalSvg({ ...item, colorOverrides: undefined }), svg);
  assert.equal(decalSvg({ ...item, svg: null }), null);
});

test('whole decal color survives sheet composition with default fills, overrides and transparent cutouts', async () => {
  const item = {
    id: 'one', name: 'Test', box: { width: 40, height: 10 },
    svg: '<svg><rect width="10" height="10"/><rect x="10" width="10" height="10" fill="none"/><rect x="20" width="10" height="10" fill="#ffffff"/><rect x="30" width="10" height="10" fill="black" opacity="0.5"/></svg>',
    colorOverrides: { all: '#123456', '#ffffff': '#ff0000' },
  };
  const sheet = sheetSvg(item.box, [{ id: 'one', x: 0, y: 0, ...item.box }], [{ ...item, svg: decalSvg(item) }]);
  const pixels = await sharp(Buffer.from(sheet)).resize(40, 10).ensureAlpha().raw().toBuffer();
  const sample = x => [...pixels.subarray((200 + x) * 4, (201 + x) * 4)];
  assert.deepEqual(sample(5), [18, 52, 86, 255]);
  assert.equal(sample(15)[3], 0);
  assert.deepEqual(sample(25), [255, 0, 0, 255]);
  assert.equal(sample(35)[3], 128);
});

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
