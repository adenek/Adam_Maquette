import { fileURLToPath } from 'node:url';
import { createCanvas, SvgExportFlag } from '@napi-rs/canvas';
import { getDocument, AnnotationMode, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { detectArtwork, pt, readBoundaries } from '../src/lib/pdfArtwork.js';
import { InputError } from './processing.js';

const assets = fileURLToPath(new URL('../', import.meta.resolve('pdfjs-dist')));

async function calibrationMark(pdfPage, viewport) {
  // Older Studio sheets label the test square 12 mm from its left edge.
  const text = await pdfPage.getTextContent();
  const label = text.items.find(item => /10\s*[×x]\s*10\s*mm.*print at 100%/i.test(item.str));
  if (!label || viewport.rotation !== 0) return null;
  const [,,,, x, y] = Util.transform(viewport.transform, label.transform);
  return { x: x / pt - 12.4, y: y / pt - 6.4, width: 13 + label.width / pt, height: 10.8 };
}

async function render(pdfPage, viewport, canvas, transform) {
  const context = canvas.getContext('2d');
  await pdfPage.render({ canvasContext: context, viewport, transform,
    background: 'rgba(0,0,0,0)', annotationMode: AnnotationMode.DISABLE }).promise;
  return context;
}

async function vectorPreview(pdfPage, { width, height }) {
  // Record PDF drawing commands on an SVG surface. The viewport controls
  // sampling of embedded bitmaps and effects, not the resolution of paths.
  const viewport = pdfPage.getViewport({ scale: 4096 / Math.max(width, height) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height), SvgExportFlag.ConvertTextToPaths);
  await render(pdfPage, viewport, canvas);
  // Skia emits integer surface dimensions. Use the exact PDF extent so
  // fractional page edges line up with the millimetre crop coordinates.
  const svg = canvas.getContent().toString().replace('<svg ',
    `<svg viewBox="0 0 ${viewport.width} ${viewport.height}" preserveAspectRatio="none" `);
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

async function detectRegions(pdfPage, page, mark) {
  const viewport = pdfPage.getViewport({ scale: 1800 / (pt * Math.max(page.width, page.height)) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = await render(pdfPage, viewport, canvas,
    [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0]);
  return detectArtwork(context.getImageData(0, 0, canvas.width, canvas.height), page, 0.8, mark);
}

export async function previewPdf(bytes, remaining = 100) {
  if (!bytes?.length) throw new InputError('Choose a non-empty PDF.');
  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true,
    standardFontDataUrl: assets + 'standard_fonts/', cMapUrl: assets + 'cmaps/', wasmUrl: assets + 'wasm/' });
  try {
    const doc = await task.promise;
    if (doc.numPages > remaining) throw new InputError('Use up to 100 source pages in a composition.');
    const { info } = await doc.getMetadata();
    const pages = [];
    for (let index = 0; index < doc.numPages; index++) {
      const pdfPage = await doc.getPage(index + 1);
      const viewport = pdfPage.getViewport({ scale: 1 });
      const { width, height, transform, viewBox } = viewport;
      if (!(width > 0 && height > 0 && width <= 5000 * pt && height <= 5000 * pt)) throw new InputError('Unsupported PDF dimensions.');
      const page = { index, width: width / pt, height: height / pt, transform, viewBox };
      const exact = readBoundaries(info, page);
      const mark = !exact && info?.Creator === 'Decal Studio local app' ? await calibrationMark(pdfPage, viewport) : null;
      const boxes = exact ?? await detectRegions(pdfPage, page, mark);
      pages.push({ ...page, vectorUrl: await vectorPreview(pdfPage, viewport), exact: !!exact, boxes });
      pdfPage.cleanup();
    }
    return pages;
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(error.name === 'PasswordException' ? 'Choose an unlocked PDF.' : 'Could not preview this PDF. Check that the file is valid.');
  } finally { await task.destroy(); }
}
