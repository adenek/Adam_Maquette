import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { createApp } from '../server/index.js';
import { previewPdf } from '../server/pdfPreview.js';
import { makePdf } from '../server/processing.js';
import { printArtwork, sheetSvg } from '../src/lib/export.js';
import { pt } from '../src/lib/pdfArtwork.js';

function svgOf(page) {
  assert.match(page.vectorUrl, /^data:image\/svg\+xml;base64,/);
  return Buffer.from(page.vectorUrl.split(',')[1], 'base64').toString();
}

test('print preview and PDF import preserve the printed paths and exact bounds', async t => {
  const item = { id: 'one', name: 'Fine print', box: { width: 100, height: 50 },
    svg: '<svg><path fill="#123456" d="M1 0h0.1v50h-0.1z"/></svg>' };
  const box = { x: 13, y: 12, width: 20, height: 10 };
  const page = { width: 210, height: 297 };
  const preview = printArtwork(item, box.width, box.height);
  assert.match(preview, /viewBox="0 0 100 50"/);
  const svg = sheetSvg(page, [{ ...box, id: item.id }], [item], { testSquare: true });
  assert.ok(svg.includes(preview));
  const pdf = await makePdf({ page, pages: [svg, svg], regions: [[box], [box]] });
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/preview/pdf`;
  const options = { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Decal-Studio': 'preview' }, body: pdf };
  assert.equal((await fetch(url + '?remaining=1', options)).status, 400);
  const response = await fetch(url, options);
  assert.equal(response.status, 200);
  const pages = await response.json();
  assert.equal(pages.length, 2);
  for (const source of pages) {
    assert.equal(source.exact, true);
    assert.deepEqual(source.boxes, [box]);
    const vector = svgOf(source);
    assert.match(vector, /<path [^>]*fill="#123456"/i);
    assert.doesNotMatch(vector, /<image\b/);
  }
});

test('rotated and cropped PDF previews match detected regions on transparent paper', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([180 * pt, 120 * pt]);
  page.setRotation(degrees(90));
  page.setCropBox(10 * pt, 20 * pt, 150 * pt, 90 * pt);
  page.drawRectangle({ x: 20 * pt, y: 30 * pt, width: 15 * pt, height: 40 * pt, color: rgb(1, 0, 0) });
  const [source] = await previewPdf(await doc.save(), 1);
  assert.equal(source.exact, false);
  assert.equal(source.boxes.length, 1);
  const box = source.boxes[0];
  assert.ok(Math.abs(source.width - 90) < 0.001 && Math.abs(source.height - 150) < 0.001);
  assert.ok(Math.abs(box.x - 10) < 1 && Math.abs(box.y - 10) < 1);
  assert.ok(Math.abs(box.width - 40) < 2 && Math.abs(box.height - 15) < 2);
  const svg = svgOf(source);
  assert.doesNotMatch(svg, /<image\b/);
  const data = await sharp(Buffer.from(svg)).resize(900, 1500, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  const pixel = (x, y) => [...data.subarray((y * 900 + x) * 4, (y * 900 + x) * 4 + 4)];
  assert.deepEqual(pixel(490, 240), [255, 0, 0, 255]);
  assert.equal(pixel(510, 240)[3], 0);
  assert.equal(pixel(490, 260)[3], 0);
});

test('embedded scans remain images alongside vector shapes and outlined text', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
  page.drawImage(await doc.embedPng(png), { x: 10, y: 10 });
  page.drawText('ABC', { x: 60, y: 60, size: 12 });
  const [source] = await previewPdf(await doc.save(), 1);
  const svg = svgOf(source);
  assert.match(svg, /<image\b/);
  assert.match(svg, /<path\b/);
  assert.doesNotMatch(svg, /<text\b/);
});
