import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProject } from '../src/lib/project.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10"><path fill="rgb(255,255,255)" opacity="1" d="M0 0L30 0L30 10L0 10Z"/></svg>';
function project() {
  return {
    version: 1, source: { url: PNG, name: 'My decals.png', width: -1, height: Infinity },
    clean: { removeBackground: true, background: [217, 250, 250], tolerance: 20, groupingDistance: 8 },
    calibration: { box: { x: 5, y: 10, width: 200, height: 50 }, knownMm: 20, axis: 'width' },
    items: [{ id: 'one', name: 'White stencil', box: { x: 5, y: 10, width: 30, height: 10 }, quantity: 2, scale: 1.5, image: PNG, svg: SVG }],
    page: { width: 210, height: 297 }, packing: { margin: 5, gap: 2, allowRotation: true },
    paper: 'clear', testSquare: true, traceOptions: { colors: 8, detail: 85 },
  };
}

test('valid projects preserve vectors and calibration while discarding untrusted unknown properties', () => {
  const raw = project(); raw.extra = { unsafe: true }; raw.items[0].extra = 'unknown'; raw.items[0].cleanKey = 'wrong';
  const parsed = validateProject(raw);
  assert.equal(parsed.items[0].svg, SVG);
  assert.deepEqual(parsed.calibration, raw.calibration);
  assert.equal(parsed.items[0].scale, 1.5);
  assert.equal(parsed.items[0].included, true);
  assert.deepEqual(parsed.traceOptions, { mode: 'clean', colors: 8, detail: 85, profile: 'auto', inkThreshold: 128, alphaThreshold: 1, minArea: 0 });
  assert.equal(parsed.items[0].cleanKey, JSON.stringify([true, [217, 250, 250], 20]));
  assert.equal('width' in parsed.source, false);
  assert.equal('height' in parsed.source, false);
  assert.equal('extra' in parsed, false);
  assert.equal('extra' in parsed.items[0], false);
});

test('free placement survives saving, disables auto-repack and requires a boolean', () => {
  const raw = project();
  raw.packing.freePlacement = true;
  raw.packing.autoRepack = true;
  const parsed = validateProject(raw);
  assert.equal(parsed.packing.freePlacement, true);
  assert.ok(!parsed.packing.autoRepack);
  raw.packing.freePlacement = 'true';
  assert.throws(() => validateProject(raw), /Free placement/);
});

test('optional reference images survive project round trips and must be bounded embedded PNGs', () => {
  const raw = project();
  assert.equal(validateProject(raw).items[0].references, undefined);
  const item = raw.items[0];
  item.references = [PNG];
  const [restored] = validateProject(JSON.parse(JSON.stringify(validateProject(raw)))).items;
  assert.deepEqual(restored.references, [PNG]);
  assert.equal(restored.svg, SVG);
  for (const bad of [null, PNG, ['https://example.com/image.png'], ['data:image/svg+xml;base64,YQ=='],
    Array(5).fill(PNG), ['data:image/png;base64,' + 'a'.repeat(3 * 1024 * 1024)]]) {
    item.references = bad;
    assert.throws(() => validateProject(raw), /reference images/);
  }
});

test('decal colors round trip separately from the original artwork and reject invalid paints', () => {
  const raw = project();
  const item = raw.items[0];
  item.colorOverrides = { all: '#123456', '#ffffff': '#ff0055' };
  const [restored] = validateProject(JSON.parse(JSON.stringify(validateProject(raw)))).items;
  assert.deepEqual(restored.colorOverrides, item.colorOverrides);
  assert.equal(restored.svg, SVG);
  for (const bad of [false, null, [], { all: 'url(#paint)' }, { all: '#fff" onclick="x' }, { red: '#000000' }]) {
    item.colorOverrides = bad;
    assert.throws(() => validateProject(raw), /colours/);
  }
});

test('missing optional settings receive independent sensible defaults', () => {
  const parsed = validateProject({ version: 1, source: { url: PNG }, items: [] });
  assert.equal(parsed.source.name, 'Imported image');
  assert.deepEqual(parsed.page, { width: 210, height: 297 });
  assert.deepEqual(parsed.packing, { margin: 5, gap: 2, allowRotation: true });
  assert.equal(parsed.calibration, null);
  assert.deepEqual(parsed.traceOptions, { mode: 'clean', colors: 8, detail: 85, profile: 'auto', inkThreshold: 128, alphaThreshold: 1, minArea: 0 });
  parsed.clean.background[0] = 0;
  assert.equal(validateProject({ version: 1, source: { url: PNG }, items: [] }).clean.background[0], 217);
});

test('saved cleanup revisions distinguish legacy artwork from current clean rasters', () => {
  assert.equal(validateProject(project()).cleanupVersion, 0);
  const current = project(); current.cleanupVersion = 3;
  assert.equal(validateProject(JSON.parse(JSON.stringify(validateProject(current)))).cleanupVersion, 3);
  for (const invalid of [-1, 1.5, 4, '3']) {
    const raw = project(); raw.cleanupVersion = invalid;
    assert.throws(() => validateProject(raw), /Background cleanup version/);
  }
});

test('rebuilt text and dashed-line settings survive saving alongside their portable vector artwork', () => {
  for (const reconstruction of [
    { kind: 'text', settings: { text: 'Achtung!\nKraftstoff', fontId: 'local-font-id', color: '#ff0000', tracking: 0.2, lineHeight: 1.2, padding: 0.1, fit: 'contain', align: 'center', bounds: { x: 1, y: 1, width: 28, height: 8 } } },
    { kind: 'dashes', settings: { orientation: 'horizontal', dashLength: 3, gap: 2, thickness: 1, rows: 2, rowSpacing: 4, offset: -0.5, crossOffset: 1, inset: 1, color: '#808080', cap: 'round' } },
  ]) {
    const raw = project(); raw.items[0].reconstruction = reconstruction;
    const parsed = validateProject(JSON.parse(JSON.stringify(validateProject(raw))));
    assert.deepEqual(parsed.items[0].reconstruction, reconstruction);
    assert.equal(parsed.items[0].svg, SVG);
    assert.deepEqual(parsed.items[0].box, raw.items[0].box);
    assert.equal(parsed.items[0].scale, 1.5);
  }
});

test('invalid reconstruction geometry and settings are rejected on project import', () => {
  const invalid = [
    { kind: 'script', settings: {} },
    { kind: 'text', settings: { text: '', fontId: 'arial' } },
    { kind: 'text', settings: { text: 'A', fontId: 'arial', color: 'url(https://example.com)' } },
    { kind: 'text', settings: { text: 'A', fontId: 'arial', tracking: Infinity } },
    { kind: 'text', settings: { text: 'A', fontId: 'arial', bounds: { x: 10, y: 0, width: 30, height: 10 } } },
    { kind: 'dashes', settings: { dashLength: -1 } },
    { kind: 'dashes', settings: { rows: 1.5 } },
  ];
  for (const reconstruction of invalid) {
    const raw = project(); raw.items[0].reconstruction = reconstruction;
    assert.throws(() => validateProject(raw), /Invalid project/);
  }
  const missing = project(); missing.items[0].svg = null;
  missing.items[0].reconstruction = { kind: 'text', settings: { text: 'A', fontId: 'arial' } };
  assert.throws(() => validateProject(missing), /requires its vector artwork/);
});

test('remote source images and non-PNG decal artwork are rejected', () => {
  for (const url of ['https://example.com/image.png', 'file:///image.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PHN2Zz4=']) {
    const raw = project(); raw.source.url = url;
    assert.throws(() => validateProject(raw), /Source image.*embedded/);
  }
  const raw = project(); raw.items[0].image = 'data:image/jpeg;base64,AAAA';
  assert.throws(() => validateProject(raw), /Decal 1 image.*PNG/);
});

test('malformed measurements and editor options are rejected before reaching layout calculations', () => {
  const mutations = [
    p => { p.version = '1'; }, p => { p.items[0].box.x = -1; },
    p => { p.items[0].box.width = Infinity; }, p => { p.items[0].box.height = 0; },
    p => { p.items[0].scale = NaN; }, p => { p.items[0].scale = 10001; },
    p => { p.items[0].quantity = 1.5; }, p => { p.items[0].quantity = 501; },
    p => { p.calibration.knownMm = 0; }, p => { p.calibration.axis = 'diagonal'; },
    p => { p.page.width = 20; }, p => { p.page.height = 2001; },
    p => { p.packing.gap = -1; }, p => { p.packing.allowRotation = 'true'; },
    p => { p.clean.background = [0, 0, 256]; }, p => { p.clean.tolerance = 101; },
    p => { p.clean.groupingDistance = 31; }, p => { p.traceOptions.colors = 0; },
    p => { p.traceOptions.detail = 101; }, p => { p.testSquare = 1; },
    p => { p.items[0].included = 'false'; }, p => { p.traceOptions.mode = 'fast'; },
    p => { p.traceOptions.colors = 65; }, p => { p.traceOptions.alphaThreshold = 0; },
    p => { p.traceOptions.alphaThreshold = 255; }, p => { p.traceOptions.alphaThreshold = 127.5; },
    p => { p.traceOptions.minArea = -1; }, p => { p.traceOptions.minArea = 21; },
    p => { p.traceOptions.profile = 'photo'; }, p => { p.traceOptions.inkThreshold = 0; },
    p => { p.traceOptions.inkThreshold = 255; }, p => { p.traceOptions.inkThreshold = 127.5; },
  ];
  for (const mutate of mutations) { const raw = project(); mutate(raw); assert.throws(() => validateProject(raw), /Invalid project:/); }
});

test('duplicate IDs and excessive total copies are rejected', () => {
  const duplicate = project(); duplicate.items.push({ ...duplicate.items[0] });
  assert.throws(() => validateProject(duplicate), /repeated/);
  const many = project(); many.items = Array.from({ length: 11 }, (_, i) => ({ ...many.items[0], id: `decal-${i}`, quantity: 500 }));
  assert.throws(() => validateProject(many), /5,000 total/);
});

test('print inclusion and curve trace options survive project round trips', () => {
  const raw = project();
  raw.items[0].included = false;
  raw.traceOptions = { mode: 'clean', colors: 64, detail: 98, profile: 'stencil', inkThreshold: 175, alphaThreshold: 220, minArea: 3 };
  const roundTrip = validateProject(JSON.parse(JSON.stringify(validateProject(raw))));
  assert.equal(roundTrip.items[0].included, false);
  assert.equal(roundTrip.items[0].quantity, 2);
  assert.equal(roundTrip.items[0].svg, SVG);
  assert.deepEqual(roundTrip.traceOptions, raw.traceOptions);
});

test('explicit older tracing modes remain compatible while receiving clean-curve profile defaults', () => {
  for (const mode of ['precise', 'smooth']) {
    const raw = project(); raw.traceOptions.mode = mode;
    const parsed = validateProject(raw);
    assert.equal(parsed.traceOptions.mode, mode);
    assert.equal(parsed.traceOptions.profile, 'auto');
    assert.equal(parsed.traceOptions.inkThreshold, 128);
    assert.equal(parsed.traceOptions.colors, 8);
    assert.equal(parsed.traceOptions.detail, 85);
  }
});

test('excluded decals remain in the project without consuming the print-copy limit', () => {
  const raw = project();
  raw.items = Array.from({ length: 12 }, (_, i) => ({ ...raw.items[0], id: `decal-${i}`, quantity: 500, included: i < 10 }));
  const parsed = validateProject(raw);
  assert.equal(parsed.items.length, 12);
  assert.equal(parsed.items.filter(item => item.included).length, 10);
  assert.equal(parsed.items.filter(item => !item.included).length, 2);
  raw.items[10].included = true;
  assert.throws(() => validateProject(raw), /5,000 total included/);
});

test('manual print positions survive saving without assigning positions to legacy decals', () => {
  const raw = project();
  assert.equal(Object.hasOwn(validateProject(raw).items[0], 'printPosition'), false);
  raw.items[0].printPosition = { x: 137.25, y: 6.4, ignored: true };
  const parsed = validateProject(JSON.parse(JSON.stringify(validateProject(raw))));
  assert.deepEqual(parsed.items[0].printPosition, { x: 137.25, y: 6.4 });
  assert.equal(parsed.items[0].scale, 1.5);
  assert.notEqual(parsed.items[0].printPosition, raw.items[0].printPosition);
  raw.items[0].printPosition = { x: 0, y: 2000 };
  assert.deepEqual(validateProject(raw).items[0].printPosition, { x: 0, y: 2000 });
});

test('manual print positions require two finite millimetre coordinates within supported sheet bounds', () => {
  for (const printPosition of [null, [], 10, {}, { x: 10 }, { y: 10 }, { x: '10', y: 10 }, { x: -0.01, y: 10 }, { x: 10, y: 2000.01 }, { x: NaN, y: 10 }, { x: 10, y: Infinity }]) {
    const raw = project(); raw.items[0].printPosition = printPosition;
    assert.throws(() => validateProject(raw), /Invalid project: Decal 1 print/);
  }
});

test('projects keep analysis, sheet and orientation for independently placed copies', () => {
  const raw = project();
  const item = raw.items[0];
  item.copyPositions = [null, { x: 10, y: 20, page: 1, rotation: 90 }];
  item.analysis = { description: 'Lines', lettering: '', uncertainty: '' };
  const parsed = validateProject(JSON.parse(JSON.stringify(validateProject(raw)))).items[0];
  assert.deepEqual(parsed.copyPositions, item.copyPositions);
  assert.deepEqual(parsed.analysis, item.analysis);
  for (const extra of [{ page: 100 }, { rotation: 45 }, { x: -1 }]) {
    item.copyPositions[1] = { ...parsed.copyPositions[1], ...extra };
    assert.throws(() => validateProject(raw), /print position/);
  }
  item.copyPositions = [];
  item.analysis.description = 42;
  assert.throws(() => validateProject(raw), /analysis/);
});

test('active or externally linked SVG cannot enter saved projects', () => {
  const dangerous = [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"><path/></svg>',
    '<svg><foreignObject/></svg>',
    '<svg><path href="https://example.com/path"/></svg>',
    '<svg><path href=https://example.com/path /></svg>',
    '<svg><path fill="url(https://example.com/style)"/></svg>',
    '<svg><path style="fill:red"/></svg>',
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///x">]><svg/>',
  ];
  for (const svg of dangerous) { const raw = project(); raw.items[0].svg = svg; assert.throws(() => validateProject(raw), /SVG/); }
});
