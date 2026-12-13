import { Worker } from 'node:worker_threads';
import PDFDocument from 'pdfkit';
import SVGtoPDF from 'svg-to-pdfkit';
import sharp from 'sharp';

const MM_TO_PT = 72 / 25.4;

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function decodeImage(dataUrl, onlyPng = false) {
  if (typeof dataUrl !== 'string') throw new InputError('An image data URL is required.');
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
  if (!match || (onlyPng && match[1] !== 'png')) throw new InputError(onlyPng ? 'Tracing requires a PNG image.' : 'Use a PNG or JPEG image.');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > 20 * 1024 * 1024) throw new InputError('Images must be smaller than 20 MB.');
  return buffer;
}

function bounded(value, fallback, min, max) {
  const number = value == null ? fallback : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new InputError(`Value must be between ${min} and ${max}.`);
  return number;
}

export function traceImage(image, options = {}) {
  const buffer = decodeImage(image, true);
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new InputError('Trace options must be an object.');
  if (buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new InputError('This PNG image is invalid.');
  if (buffer.readUInt32BE(16) * buffer.readUInt32BE(20) > 4_000_000) throw new InputError('Trace a smaller selection (up to 4 million pixels).', 422);
  const colors = Math.round(bounded(options.colors, 8, 2, 64));
  const detail = bounded(options.detail, 85, 0, 100);
  const mode = options.mode ?? 'clean';
  if (!['clean', 'precise', 'smooth'].includes(mode)) throw new InputError('Choose clean, precise or smooth tracing.');
  const profile = options.profile ?? 'auto';
  if (!['auto', 'stencil', 'color'].includes(profile)) throw new InputError('Choose auto, stencil or color tracing.');
  const inkThreshold = Math.round(bounded(options.inkThreshold, 128, 1, 254));
  const background = options.background ?? null;
  if (background !== null && (!Array.isArray(background) || background.length !== 3 || background.some(channel => typeof channel !== 'number' || !Number.isFinite(channel) || channel < 0 || channel > 255))) {
    throw new InputError('The source background must contain three RGB channels between 0 and 255.');
  }
  const backgroundTolerance = bounded(options.backgroundTolerance, 20, 0, 100);
  const alphaThreshold = Math.round(bounded(options.alphaThreshold, mode === 'clean' ? 1 : 128, 1, 254));
  const minArea = Math.round(bounded(options.minArea, 0, 0, 20));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./trace-worker.js', import.meta.url), {
      workerData: { buffer, colors, detail, mode, profile, inkThreshold, background, backgroundTolerance, alphaThreshold, minArea }, resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    let finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true; clearTimeout(timer); worker.terminate();
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new InputError('Tracing took too long. Try a smaller region or fewer colours.', 422)), 45_000);
    worker.once('message', value => value.error ? finish(new InputError(value.error, 422)) : finish(null, value));
    worker.once('error', error => finish(new InputError(`Tracing failed: ${error.message}`, 422)));
    worker.once('exit', code => { if (!finished) finish(new InputError(`Tracing stopped (code ${code}).`, 422)); });
  });
}

export function validateSvg(svg) {
  if (typeof svg !== 'string' || !/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg) || svg.length > 25_000_000) throw new InputError('A valid SVG document is required.');
  if (/<!DOCTYPE|<!ENTITY|<(?:script|foreignObject|iframe|object|embed)\b|\bon[a-z]+\s*=/i.test(svg)) throw new InputError('This SVG contains unsupported active content.');
  const links = [...svg.matchAll(/\b(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)].map(match => match[1]);
  if (links.some(link => !link.startsWith('#') && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=\r\n]+$/.test(link))) throw new InputError('External SVG resources are not supported.');
  for (const match of svg.matchAll(/url\(\s*([^)]*?)\s*\)/gi)) {
    const target = match[1].trim().replace(/^(["'])(.*)\1$/, '$2');
    if (!target.startsWith('#')) throw new InputError('External SVG resources are not supported.');
  }
  return svg;
}

function addSvg(doc, svg, x, y, width, height) {
  SVGtoPDF(doc, validateSvg(svg), x, y, {
    width, height, preserveAspectRatio: 'xMidYMid meet',
    imageCallback: url => decodeImage(url),
    documentCallback: () => { throw new InputError('External SVG resources are not supported.'); },
    warningCallback: () => {},
  });
}

function addCalibrationMark(doc, height) {
  doc.save().lineWidth(0.35).strokeColor('#1e293b').rect(5 * MM_TO_PT, (height - 15) * MM_TO_PT, 10 * MM_TO_PT, 10 * MM_TO_PT).stroke();
  doc.fontSize(6).fillColor('#1e293b').text('10 mm', 5 * MM_TO_PT, (height - 4) * MM_TO_PT, { lineBreak: false });
  doc.restore();
}

export async function makePrintPng({ page, svg } = {}) {
  const density = 600;
  const pixels = mm => Math.round(bounded(mm, NaN, 10, 2000) * density / 25.4);
  const width = pixels(page?.width);
  const height = pixels(page?.height);
  const limitInputPixels = 100_000_000;
  if (width * height > limitInputPixels) throw new InputError('This sheet exceeds 100 megapixels at 600 dpi. Use PDF or a smaller sheet.', 422);
  // Render the sheet's millimetre viewBox directly at the target pixel size.
  // Applying input density to physical SVG units can scale them twice.
  const source = validateSvg(svg).replace(/<svg\b[^>]*>/i, root =>
    root.replace(/\s(width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace('<svg', `<svg width="${width}" height="${height}"`));
  try {
    return await sharp(Buffer.from(source), { limitInputPixels })
      .withMetadata({ density })
      .png().toBuffer();
  } catch {
    throw new InputError('Could not render the sheet as a PNG. Check the artwork and paper size.', 422);
  }
}

export async function makePdf(payload = {}) {
  const page = payload.page || {};
  const width = bounded(page.width, NaN, 10, 2000);
  const height = bounded(page.height, NaN, 10, 2000);
  const svgPages = payload.pages ?? (payload.svg ? [payload.svg] : null);
  if (svgPages && (!Array.isArray(svgPages) || !svgPages.length || svgPages.length > 100)) throw new InputError('Export between 1 and 100 pages.');
  if (!svgPages && (!Array.isArray(payload.items) || !payload.items.length)) throw new InputError('Add at least one decal before exporting.');
  if (payload.items?.length > 5000) throw new InputError('A sheet can contain at most 5,000 decals.');
  const doc = new PDFDocument({ size: [width * MM_TO_PT, height * MM_TO_PT], margin: 0, compress: true,
    info: { Title: 'Decal Studio — print at 100%', Creator: 'Decal Studio local app' } });
  if (svgPages && Array.isArray(payload.regions) && payload.regions.length === svgPages.length) {
    doc.info.DecalStudioRegions = JSON.stringify(payload.regions);
  }
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  // Avoid an unhandled rejection if synchronous SVG parsing fails first.
  completed.catch(() => {});
  try {
    if (svgPages) {
      for (let index = 0; index < svgPages.length; index++) {
        if (index) doc.addPage({ size: [width * MM_TO_PT, height * MM_TO_PT], margin: 0 });
        addSvg(doc, svgPages[index], 0, 0, width * MM_TO_PT, height * MM_TO_PT);
        if (payload.calibrationMark) addCalibrationMark(doc, height);
      }
    } else {
      for (const item of payload.items) {
        const x = bounded(item.x, NaN, 0, width);
        const y = bounded(item.y, NaN, 0, height);
        const itemWidth = bounded(item.width, NaN, 0.01, 2000);
        const itemHeight = bounded(item.height, NaN, 0.01, 2000);
        const rotation = Number(item.rotation || 0);
        if (rotation !== 0 && rotation !== 90) throw new InputError('Rotation must be 0 or 90 degrees.');
        const footprintWidth = rotation ? itemHeight : itemWidth;
        const footprintHeight = rotation ? itemWidth : itemHeight;
        if (x + footprintWidth > width + 0.02 || y + footprintHeight > height + 0.02) throw new InputError('A decal is outside the printable page. Repack the sheet before exporting.');
        doc.save().translate(x * MM_TO_PT, y * MM_TO_PT);
        if (rotation) doc.translate(itemHeight * MM_TO_PT, 0).rotate(90);
        if (item.svg) addSvg(doc, item.svg, 0, 0, itemWidth * MM_TO_PT, itemHeight * MM_TO_PT);
        else doc.image(decodeImage(item.image), 0, 0, { width: itemWidth * MM_TO_PT, height: itemHeight * MM_TO_PT });
        doc.restore();
      }
    }
    if (payload.calibrationMark && !svgPages) addCalibrationMark(doc, height);
    doc.end();
    return await completed;
  } catch (error) {
    doc.destroy();
    if (error instanceof InputError) throw error;
    throw new InputError(`The PDF could not be created: ${error.message}`, 422);
  }
}
