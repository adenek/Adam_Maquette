import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PNG } from 'pngjs';
import { createApp } from '../server/index.js';
import { traceImage, makePdf, validateSvg, decodeImage } from '../server/processing.js';

function specimen() {
  const png = new PNG({ width: 40, height: 20 });
  for (let y = 4; y < 16; y++) {
    for (let x = 4; x < 36; x++) {
      const offset = (y * 40 + x) * 4;
      const color = x < 14 ? [255, 255, 255] : x < 25 ? [0, 0, 0] : [255, 0, 0];
      png.data[offset] = color[0]; png.data[offset + 1] = color[1]; png.data[offset + 2] = color[2]; png.data[offset + 3] = 255;
    }
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}

test('tracing retains opaque white, red and black while keeping the backing transparent', async () => {
  const traced = await traceImage(specimen(), { colors: 8, detail: 100 });
  assert.equal(traced.width, 40);
  assert.equal(traced.height, 20);
  assert.match(traced.svg, /<path/);
  assert.match(traced.svg, /fill="rgb\(255,255,255\)"[^>]*opacity="1"/);
  assert.match(traced.svg, /fill="rgb\(255,0,0\)"[^>]*opacity="1"/);
  assert.match(traced.svg, /opacity="0"/);
  assert.doesNotMatch(traced.svg, /<image/);
});

test('PDF export uses exact A4 media dimensions and accepts embedded raster alongside vectors', async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><rect x="5" y="5" width="10" height="10" fill="black"/><image href="${specimen()}" x="20" y="5" width="20" height="10"/></svg>`;
  const pdf = await makePdf({ page: { width: 210, height: 297 }, svg });
  const content = pdf.toString('latin1');
  assert.match(content, /^%PDF-/);
  const mediaBox = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(content);
  assert.ok(mediaBox, 'PDF has a physical page box');
  assert.ok(Math.abs(Number(mediaBox[1]) - 210 * 72 / 25.4) < 0.00001);
  assert.ok(Math.abs(Number(mediaBox[2]) - 297 * 72 / 25.4) < 0.00001);
  assert.match(content, /\/Subtype \/Image/);
});

test('PDF export rejects out-of-page rotated placements', async () => {
  await assert.rejects(makePdf({ page: { width: 100, height: 100 }, items: [{ image: specimen(), x: 90, y: 0, width: 10, height: 20, rotation: 90 }] }), /outside/);
});

test('multi-page SVG export keeps every page at the requested physical size', async () => {
  const first = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297"><rect x="5" y="5" width="10" height="10" fill="black"/></svg>';
  const second = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297"><circle cx="30" cy="30" r="10" fill="red"/></svg>';
  const pdf = await makePdf({ page: { width: 210, height: 297 }, svg: first, pages: [first, second] });
  const content = pdf.toString('latin1');
  assert.equal((content.match(/\/Type \/Page\b/g) || []).length, 2);
  const boxes = [...content.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)];
  assert.equal(boxes.length, 2);
  for (const box of boxes) {
    assert.ok(Math.abs(Number(box[1]) - 210 * 72 / 25.4) < 0.00001);
    assert.ok(Math.abs(Number(box[2]) - 297 * 72 / 25.4) < 0.00001);
  }
  assert.match(content, /\/Count 2\b/);
  await assert.rejects(makePdf({ page: { width: 210, height: 297 }, pages: [] }), /between 1 and 100/);
});

test('external SVG resources and non-image inputs are rejected', () => {
  assert.throws(() => decodeImage('https://example.com/image.png'), /PNG or JPEG/);
  assert.throws(() => validateSvg('<svg><image href="file:///private.png"/></svg>'), /External/);
  assert.throws(() => validateSvg('<svg><script>alert(1)</script></svg>'), /active content/);
  assert.doesNotThrow(() => validateSvg('<svg><rect fill=\'url("#gradient")\'/></svg>'));
  assert.throws(() => validateSvg('<svg><rect fill=\'url("https://example.com/gradient")\'/></svg>'), /External/);
});

test('HTTP API health, error handling, removed legacy routes and PDF export', async t => {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(`${base}/api/health`)).json()).ok, true);
  for (const route of ['trace','ocr','fonts','fonts/match','rebuild/characters','rebuild/text']) {
    const response = await fetch(`${base}/api/${route}`, {method:route==='fonts'?'GET':'POST'});
    assert.equal(response.status,404,route);
  }
  const pdf = await fetch(`${base}/api/export/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: { width: 210, height: 297 }, items: [{ image: specimen(), x: 10, y: 10, width: 20, height: 10 }] }) });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.ok((await pdf.arrayBuffer()).byteLength > 500);
  const denied = await fetch(`${base}/api/health`, { headers: { Origin: 'https://other.example' } });
  assert.equal(denied.status, 403);
});
