import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib';
import { arrange, arrangeSelection, compactSheets, defaults, duplicate, layoutProblem, newCopies, rotateGroup,
  setQuantities, validateComposition } from '../src/lib/composition.js';
import { composePdf, detectArtwork, pt, readBoundaries } from '../src/lib/pdfArtwork.js';
import { makePdf } from '../server/processing.js';

const regions = [
  { id: 'a', pageId: 'one', box: { x: 10, y: 10, width: 20, height: 10 } },
  { id: 'b', pageId: 'one', box: { x: 40, y: 10, width: 15, height: 5 } },
  { id: 'c', pageId: 'two', box: { x: 10, y: 10, width: 20, height: 10 } },
];
const pages = ['one', 'two'].map(id => ({ id, width: 100, height: 100, index: 0 }));
const settings = { ...defaults, allowRotation: false, autoRepack: true, freePlacement: false };

test('new PDF compositions allow free placement without automatic repacking', () => {
  assert.equal(defaults.freePlacement, true);
  assert.equal(defaults.autoRepack, false);
  assert.equal(layoutProblem(newCopies(regions, 0, false), defaults), '');
});

test('local packing preserves PDF groups, locked neighbours and selected copies on other sheets', () => {
  const copies = newCopies(regions, 0, true);
  copies[2].page = 0;
  copies[2].x = 100;
  copies.push({ ...copies[2], id: 'fixed', group: undefined, locked: true, x: 60 },
    { ...copies[2], id: 'other', group: undefined, page: 1 });
  const next = arrangeSelection(copies, settings, new Set(copies.map(p => p.id)), 0);
  assert.equal(next[1].x - next[0].x, 30);
  assert.equal(next[2].x, 82);
  assert.deepEqual(next.slice(3), copies.slice(3));
  assert.equal(layoutProblem(next, settings), '');
  assert.equal(copies[2].x, 100);
});

test('free placement persists and permits tight gaps without bypassing the test square or margins', () => {
  const copies = newCopies(regions, 0, false);
  const raw = { version: 1, regions, copies, settings: { ...settings, freePlacement: true, autoRepack: false } };
  const loaded = validateComposition(raw, pages);
  assert.equal(loaded.settings.freePlacement, true);
  assert.equal(layoutProblem(loaded.copies, loaded.settings), '');
  assert.match(layoutProblem(loaded.copies, settings), /overlap/);
  for (const change of [{ x: 0 }, { y: 271 }]) {
    assert.match(layoutProblem([{ ...copies[0], ...change }], loaded.settings), /outside/);
  }
  delete raw.settings.freePlacement;
  assert.equal(validateComposition(raw, pages).settings.freePlacement, false);
  raw.settings.freePlacement = 'true';
  assert.throws(() => validateComposition(raw, pages), /Invalid/);
});

test('keep positions groups each source page independently and packs the groups together', () => {
  const copies = newCopies(regions, 0, true);
  assert.equal(copies[0].group, copies[1].group);
  assert.notEqual(copies[0].group, copies[2].group);
  assert.deepEqual(copies.map(p => p.page), [0, 0, 1]);
  const packed = arrange(copies, settings);
  assert.deepEqual(packed.map(p => p.page), [0, 0, 0]);
  assert.equal(packed[1].x - packed[0].x, 30);
  assert.equal(layoutProblem(packed, settings), '');
  const cloned = duplicate(packed);
  assert.notEqual(cloned[0].group, packed[0].group);
  assert.equal(cloned[1].group, cloned[0].group);
  const turned = rotateGroup(cloned.slice(0, 2));
  assert.equal(turned[1].y - turned[0].y, 30);
  assert.deepEqual(rotateGroup(rotateGroup(rotateGroup(turned))), cloned.slice(0, 2));
});

test('bulk quantities preserve existing positions and groups, and reject oversize copies', () => {
  const copies = arrange(newCopies(regions, 0, false), settings);
  copies[0].locked = true;
  const more = setQuantities(copies, regions, 3, { ...settings, autoRepack: false });
  assert.equal(more.length, 9);
  assert.deepEqual(more.slice(0, 3), copies);
  assert.equal(layoutProblem(more, settings), '');
  const less = setQuantities(more, regions.slice(1), 1, settings);
  assert.equal(less.length, 5);
  assert.deepEqual(arrange(less, settings)[0], copies[0]);
  assert.throws(() => arrange(copies, { ...settings, width: 18 }), /outside/);
  assert.throws(() => arrange(more.slice(1), { ...settings, width: 18 }), /too large/);
  assert.match(layoutProblem([copies[0], copies[0]], settings), /overlap/);
  assert.equal(compactSheets([{ page: 5 }, { page: 2 }])[0].page, 1);
});

test('auto-repacking fills gaps around locked decals and refuses collisions inside groups', async () => {
  const copies = newCopies(regions, 0, false);
  copies[0].locked = true;
  copies[1].page = 1;
  const next = setQuantities(copies, regions, 2, { ...settings, gap: 8 });
  assert.equal(next.length, 6);
  assert.deepEqual(next[0], copies[0]);
  assert.ok(next.every(p => p.page === 0));
  assert.equal(layoutProblem(next, { ...settings, gap: 8 }), '');
  const grouped = newCopies(regions, 0, true);
  assert.throws(() => arrange(grouped, { ...settings, gap: 11 }), /Ungroup/);
  assert.equal(grouped[1].x, 40);
  await assert.rejects(composePdf({ copies, settings }), /overlap/);
});

test('saved compositions keep auto-repack preferences, older files keep manual placement', () => {
  const raw = { version: 1, regions, copies: newCopies(regions, 0, true), settings: { ...settings } };
  assert.equal(validateComposition(raw, pages).settings.autoRepack, true);
  delete raw.settings.autoRepack;
  assert.equal(validateComposition(raw, pages).settings.autoRepack, false);
  raw.settings.autoRepack = 'yes';
  assert.throws(() => validateComposition(raw, pages), /Invalid/);
});

test('sheet limits and test square reserve are respected without shrinking', () => {
  const small = { ...settings, width: 30, height: 36 };
  const packed = arrange(newCopies(regions, 0, false), small);
  assert.deepEqual(packed.map(p => p.width), [20, 15, 20]);
  assert.equal(new Set(packed.map(p => p.page)).size, 3);
  assert.equal(new Set(arrange(packed, { ...small, testSquare: false }).map(p => p.page)).size, 2);
  assert.throws(() => setQuantities([], regions, 100, small), /100 sheets/);
});

test('reopening derives sizes from source boxes and rejects broken references and invalid geometry', () => {
  const raw = { version: 1, regions, copies: newCopies(regions, 0, true), settings };
  raw.copies[0].width = 987;
  assert.equal(validateComposition(raw, pages).copies[0].width, 20);
  assert.throws(() => validateComposition(raw, pages.slice(0, 1)), /Invalid/);
  assert.throws(() => validateComposition({ ...raw, regions: [...regions, regions[0]] }, pages), /Invalid/);
  raw.copies[0].page = 33;
  assert.throws(() => validateComposition(raw, pages), /Invalid/);
});

test('fallback detection includes white ink on clear film, ignores empty paper and excludes the calibration mark', () => {
  const page = { width: 80, height: 50 };
  const image = { ...page, data: new Uint8ClampedArray(80 * 50 * 4) };
  function rect(x, y, color) {
    for (let j = y; j < y + 10; j++) for (let i = x; i < x + 20; i++) image.data.set(color, 4 * (j * 80 + i));
  }
  rect(4, 5, [255, 255, 255, 255]); rect(35, 10, [0, 0, 0, 255]); rect(4, 35, [0, 0, 0, 255]);
  const boxes = detectArtwork(image, page, 1, { x: 4, y: 35, width: 20, height: 10 });
  assert.deepEqual(boxes, [{ x: 4, y: 5, width: 20, height: 10 }, { x: 35, y: 10, width: 20, height: 10 }]);
  image.data.fill(255);
  assert.deepEqual(detectArtwork(image, page), []);
});

function metadata(doc) {
  return { Custom: new Map([['DecalStudioRegions', doc.context.lookup(doc.context.trailerInfo.Info)
    .lookup(PDFName.of('DecalStudioRegions')).decodeText()]]) };
}

test('Studio exports record the exact original selection without the printed test square', async () => {
  const box = regions[0].box;
  const pdf = await makePdf({ page: pages[0], pages: ['<svg width="100" height="100"><rect width="20" height="10"/></svg>'],
    regions: [[box]], calibrationMark: true });
  const doc = await PDFDocument.load(pdf);
  assert.deepEqual(readBoundaries(metadata(doc), pages[0]), [box]);
  assert.equal(readBoundaries(metadata(doc), { index: 0, width: 5, height: 5 }), null);
});

test('combined output reuses PDF forms, records per-sheet clips and leaves vector paths intact', async () => {
  const files = [], sources = [];
  for (const [i, source] of pages.entries()) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100 * pt, 100 * pt]);
    if (i) page.setRotation(degrees(90));
    page.drawRectangle({ x: 10 * pt, y: (i ? 10 : 80) * pt, width: (i ? 10 : 20) * pt,
      height: (i ? 20 : 10) * pt, color: rgb(1, 0, 0) });
    files.push({ id: source.id, bytes: await doc.save() });
    sources.push({ ...source, fileId: source.id, viewBox: [0, 0, 100 * pt, 100 * pt],
      transform: i ? [0, 1, 1, 0, 0, 0] : [1, 0, 0, -1, 0, 100 * pt] });
  }
  const copies = newCopies(regions, 0, true);
  const pdf = await composePdf({ files, pages: sources, regions, copies, settings });
  const output = await PDFDocument.load(pdf);
  assert.equal(output.getPageCount(), 2);
  assert.ok(Math.abs(output.getPage(0).getWidth() - 210 * pt) < 1e-6);
  assert.deepEqual(readBoundaries(metadata(output), { ...settings, index: 1 }), [regions[2].box]);
  const types = output.context.enumerateIndirectObjects().map(([, obj]) => obj.dict?.get(PDFName.of('Subtype'))?.toString());
  assert.equal(types.filter(type => type === '/Form').length, 2);
  assert.ok(!types.includes('/Image'));
});
