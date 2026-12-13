import path from 'node:path';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as fontkit from 'fontkit';
import sharp from 'sharp';
import { PNG } from 'pngjs';
import { InputError, decodeImage } from './processing.js';
import { googleFontLibrary } from './google-fonts.js';

const FONT_FILES = [
  'arial.ttf', 'arialbd.ttf', 'ariali.ttf', 'arialbi.ttf', 'ariblk.ttf',
  'arialn.ttf', 'arialnb.ttf', 'arialni.ttf', 'arialnbi.ttf',
  'times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf',
  'cour.ttf', 'courbd.ttf', 'couri.ttf', 'courbi.ttf',
  'impact.ttf', 'bahnschrift.ttf', 'framd.ttf', 'framdit.ttf',
  'georgia.ttf', 'georgiab.ttf', 'georgiai.ttf', 'georgiaz.ttf',
  'calibri.ttf', 'calibrib.ttf', 'calibrii.ttf', 'calibriz.ttf',
  'segoeui.ttf', 'segoeuib.ttf', 'segoeuii.ttf', 'segoeuiz.ttf',
  'consola.ttf', 'consolab.ttf',
];
const fonts = new Map();
let fontCatalog = null;
let matchingFonts = false;
const escapeXml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
const format = value => Number(value.toFixed(7));

function bounded(value, fallback, min, max, label) {
  const result = value === undefined ? fallback : value;
  if (typeof result !== 'number' || !Number.isFinite(result) || result < min || result > max) throw new InputError(`${label} must be between ${min} and ${max}.`);
  return result;
}

/** Font identifiers are mapped here, never accepted as caller-supplied paths. */
export function listFonts() {
  if (!fontCatalog) {
    const directory = path.join(process.env.WINDIR || 'C:/Windows', 'Fonts');
    fontCatalog = [];
    for (const filename of FONT_FILES) {
      const location = path.join(directory, filename);
      if (!existsSync(location)) continue;
      try {
        const font = fontkit.openSync(location);
        if (!font.layout || !font.unitsPerEm) continue;
        const id = `font-${createHash('sha256').update(filename.toLowerCase()).digest('hex').slice(0, 12)}`;
        const family = font.familyName || filename;
        const style = font.subfamilyName || 'Regular';
        fontCatalog.push({ id, family, style, label: `${family} · ${style}` });
        fonts.set(id, font);
      } catch { /* Skip unreadable or unsupported installed fonts. */ }
    }
  }
  const googleFaces = googleFontLibrary.getFaces();
  for (const face of googleFaces) fonts.set(face.id, face.font);
  return { fonts: [...fontCatalog.map(font => ({ ...font, source: 'windows' })), ...googleFaces.map(({ font, ...face }) => ({ ...face }))], defaultFontId: fontCatalog[0]?.id || googleFaces[0]?.id || null };
}

/** Fit actual glyph ink bounds to the selected source region, retaining holes. */
export function rebuildText(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new InputError('Text reconstruction settings must be an object.');
  const width = bounded(payload.width, NaN, 1, 24000, 'Region width');
  const height = bounded(payload.height, NaN, 1, 24000, 'Region height');
  const tracking = bounded(payload.tracking, 0, -100, 100, 'Letter spacing');
  const lineHeight = bounded(payload.lineHeight, 1.15, 0.3, 5, 'Line spacing');
  if (payload.bounds !== undefined && (!payload.bounds || typeof payload.bounds !== 'object' || Array.isArray(payload.bounds))) throw new InputError('Text bounds must be a rectangle.');
  const rawBounds = payload.bounds || {};
  const bounds = {
    x: bounded(rawBounds.x, 0, 0, width - Number.EPSILON, 'Text left'),
    y: bounded(rawBounds.y, 0, 0, height - Number.EPSILON, 'Text top'),
    width: bounded(rawBounds.width, width, 0.001, width, 'Text width'),
    height: bounded(rawBounds.height, height, 0.001, height, 'Text height'),
  };
  if (bounds.x + bounds.width > width || bounds.y + bounds.height > height) throw new InputError('Text bounds must stay inside the selected region.');
  const padding = bounded(payload.padding, 0, 0, Math.min(bounds.width, bounds.height) / 2, 'Padding');
  if (padding * 2 >= Math.min(bounds.width, bounds.height)) throw new InputError('Padding must leave room for the lettering.');
  const align = payload.align ?? 'left';
  if (!['left', 'center', 'right'].includes(align)) throw new InputError('Choose left, center or right text alignment.');
  const fit = payload.fit ?? 'stretch';
  if (!['stretch', 'contain'].includes(fit)) throw new InputError('Choose stretch or contain text fitting.');
  const color = payload.color ?? '#000000';
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) throw new InputError('Text colour must be a six-digit hex colour.');
  if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(payload.text)) throw new InputError('Enter between 1 and 2,000 printable text characters.');
  const text = payload.text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  const lines = text.split('\n');
  if (lines.length > 30) throw new InputError('Use at most 30 lines per decal.');
  const catalog = listFonts();
  if (!catalog.fonts.length) throw new InputError('No fonts are available yet. Find similar Google fonts to download a local font library.', 422);
  const fontId = payload.fontId ?? catalog.defaultFontId;
  const font = fonts.get(fontId);
  if (!font) throw new InputError('Choose an available font from the font list.');
  let minY = Infinity; let maxY = -Infinity;
  const rows = lines.map((line, rowIndex) => {
    const run = font.layout(line);
    const glyphs = [];
    let advance = 0; let minX = Infinity; let maxX = -Infinity;
    const baseline = -rowIndex * font.unitsPerEm * lineHeight;
    run.glyphs.forEach((glyph, index) => {
      if (glyph.id === 0) throw new InputError('The selected font cannot draw one or more characters. Choose another font or correct the text.', 422);
      const position = run.positions[index];
      const outline = glyph.path.toSVG();
      const x = advance + position.xOffset;
      const y = baseline + position.yOffset;
      if (outline) {
        const bounds = glyph.bbox;
        minX = Math.min(minX, x + bounds.minX); maxX = Math.max(maxX, x + bounds.maxX);
        minY = Math.min(minY, y + bounds.minY); maxY = Math.max(maxY, y + bounds.maxY);
        glyphs.push({ outline, x, y, index, left: x + bounds.minX, right: x + bounds.maxX });
      }
      advance += position.xAdvance;
    });
    return { glyphs, minX: Number.isFinite(minX) ? minX : 0, maxX: Number.isFinite(maxX) ? maxX : 0, count: run.glyphs.length };
  });
  if (!Number.isFinite(minY) || maxY <= minY) throw new InputError('This text has no drawable glyph outlines.', 422);
  const availableWidth = bounds.width - padding * 2;
  const availableHeight = bounds.height - padding * 2;
  let scaleY = availableHeight / (maxY - minY);
  const visibleRows = rows.filter(row => row.glyphs.length);
  // Measure after spacing, including overhanging glyphs and negative tracking.
  const rowBounds = (row, scale) => {
    const min = Math.min(...row.glyphs.map(glyph => glyph.left * scale + glyph.index * tracking));
    const max = Math.max(...row.glyphs.map(glyph => glyph.right * scale + glyph.index * tracking));
    return { min, max, width: max - min };
  };
  const maxWidth = scale => Math.max(...visibleRows.map(row => rowBounds(row, scale).width));
  if (maxWidth(0) >= availableWidth) throw new InputError('Letter spacing is too large for this region. Reduce the spacing or use a wider region.');
  let low = 0;
  let high = Math.max(1, availableWidth / Math.min(...visibleRows.map(row => row.maxX - row.minX)) * 2);
  while (maxWidth(high) < availableWidth) high *= 2;
  for (let iteration = 0; iteration < 50; iteration++) {
    const middle = (low + high) / 2;
    if (maxWidth(middle) > availableWidth) high = middle; else low = middle;
  }
  let scaleX = low;
  if (fit === 'contain') { scaleX = Math.min(scaleX, scaleY); scaleY = scaleX; }
  const fittedHeight = (maxY - minY) * scaleY;
  const top = bounds.y + padding + (availableHeight - fittedHeight) / 2;
  const paths = [];
  for (const row of visibleRows) {
    const fitted = rowBounds(row, scaleX);
    const alignedX = bounds.x + padding + (availableWidth - fitted.width) * (align === 'right' ? 1 : align === 'center' ? 0.5 : 0) - fitted.min;
    for (const glyph of row.glyphs) {
      const x = alignedX + glyph.x * scaleX + glyph.index * tracking;
      const y = top + (maxY - glyph.y) * scaleY;
      paths.push(`<path fill="${color}" d="${glyph.outline}" transform="translate(${format(x)} ${format(y)}) scale(${format(scaleX)} ${format(-scaleY)})"/>`);
    }
  }
  const fontName = `${font.familyName} ${font.subfamilyName}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${escapeXml(text)}</title>${paths.join('')}</svg>`;
  return { svg, fontName, width, height };
}

/** Soft outline overlap, not an assertion that the source font is identified. */
export function scoreFontMasks(source, candidate) {
  if (!source?.length || source.length !== candidate?.length) throw new InputError('Font comparison masks must have matching dimensions.');
  let intersection = 0; let union = 0; let dot = 0; let sourceSquared = 0; let candidateSquared = 0;
  for (let pixel = 0; pixel < source.length; pixel++) {
    const a = source[pixel] / 255; const b = candidate[pixel] / 255;
    intersection += Math.min(a, b); union += Math.max(a, b);
    dot += a * b; sourceSquared += a * a; candidateSquared += b * b;
  }
  if (!union || !sourceSquared || !candidateSquared) return 0;
  return Math.max(0, Math.min(100, 100 * (0.72 * 2 * dot / (sourceSquared + candidateSquared) + 0.28 * intersection / union)));
}

function comparisonSettings(payload, width, height) {
  const raw = payload.settings ?? {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InputError('Font matching settings must be an object.');
  const settings = { width, height, text: payload.text, color: '#000000' };
  for (const key of ['bounds', 'tracking', 'lineHeight', 'align', 'padding', 'fit']) if (raw[key] !== undefined) settings[key] = raw[key];
  return settings;
}

/** Recover lettering inside an opaque plate as well as isolated alpha ink. */
export function extractFontInkMask(source) {
  const alphaMask = Buffer.alloc(source.width * source.height);
  let translucent = 0; let opaque = 0; let neutral = 0; let dark = 0; let light = 0;
  let left = source.width; let right = -1; let top = source.height; let bottom = -1;
  const luminance = offset => source.data[offset] * 0.2126 + source.data[offset + 1] * 0.7152 + source.data[offset + 2] * 0.0722;
  for (let pixel = 0; pixel < alphaMask.length; pixel++) {
    const offset = pixel * 4;
    alphaMask[pixel] = source.data[offset + 3];
    if (alphaMask[pixel] < 250) translucent++;
    if (alphaMask[pixel] >= 128) {
      opaque++;
      const x = pixel % source.width; const y = Math.floor(pixel / source.width);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      const chroma = Math.max(source.data[offset], source.data[offset + 1], source.data[offset + 2]) - Math.min(source.data[offset], source.data[offset + 1], source.data[offset + 2]);
      if (chroma < 24) {
        neutral++;
        const luma = luminance(offset);
        if (luma < 80) dark++;
        if (luma > 190) light++;
      }
    }
  }
  const boxWidth = right - left + 1; const boxHeight = bottom - top + 1;
  // A black badge with white letters has full alpha across its rectangle.
  // Transparent outer margins do not make that plate into letter-shaped ink.
  // Single white/black or saturated-colour stencils retain their own alpha.
  const plate = boxWidth >= 4 && boxHeight >= 4 && opaque / (boxWidth * boxHeight) >= 0.85
    && neutral >= opaque * 0.85 && dark >= Math.max(2, opaque * 0.005) && light >= Math.max(2, opaque * 0.005);
  if (translucent < alphaMask.length * 0.05 || plate) {
    const border = [];
    for (let x = left; x <= right; x++) for (const y of [top, bottom]) {
      const offset = (y * source.width + x) * 4;
      if (source.data[offset + 3] >= 128) border.push(luminance(offset));
    }
    for (let y = top + 1; y < bottom; y++) for (const x of [left, right]) {
      const offset = (y * source.width + x) * 4;
      if (source.data[offset + 3] >= 128) border.push(luminance(offset));
    }
    border.sort((a, b) => a - b);
    const darkBacking = border[Math.floor(border.length / 2)] < 128;
    for (let pixel = 0; pixel < alphaMask.length; pixel++) {
      const offset = pixel * 4;
      const luma = luminance(offset);
      alphaMask[pixel] = Math.round((darkBacking ? luma : 255 - luma) * source.data[offset + 3] / 255);
    }
  }
  return alphaMask;
}

async function sourceFontMask(source, width, height) {
  const alphaMask = extractFontInkMask(source);
  return sharp(alphaMask, { raw: { width: source.width, height: source.height, channels: 1 } }).resize(width, height, { fit: 'fill' }).blur(0.65).greyscale().raw().toBuffer();
}

/** Network requests fetch public fonts only. Image pixels and text stay local. */
export async function matchGoogleFonts(payload = {}, { library = googleFontLibrary } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new InputError('Font matching settings must be an object.');
  if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 400) throw new InputError('Confirm up to 400 text characters before matching fonts.');
  const limit = bounded(payload.limit, 6, 1, 12, 'Font match count');
  if (!Number.isSafeInteger(limit)) throw new InputError('Font match count must be a whole number.');
  const buffer = decodeImage(payload.image, true);
  if (buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new InputError('This PNG image is invalid.');
  const width = buffer.readUInt32BE(16); const height = buffer.readUInt32BE(20);
  if (!width || !height || width * height > 4_000_000) throw new InputError('Match a smaller text selection (up to 4 million pixels).', 422);
  let source;
  try { source = PNG.sync.read(buffer); } catch { throw new InputError('This PNG image could not be decoded.'); }
  const settings = comparisonSettings(payload, width, height);
  // Validate text and geometry before making any font downloads.
  if (listFonts().fonts.length) rebuildText(settings);
  if (matchingFonts) throw new InputError('Font matching is already running. Please wait a moment.', 429);
  matchingFonts = true;
  try {
    const scale = Math.min(4, 512 / Math.max(width, height));
    const maskWidth = Math.max(1, Math.round(width * scale)); const maskHeight = Math.max(1, Math.round(height * scale));
    const mask = await sourceFontMask(source, maskWidth, maskHeight);
    if (!mask.some(value => value > 32)) throw new InputError('This selection has no visible text ink to compare.', 422);
    const available = await library.ensure();
    if (!available.faces.length) throw new InputError('Google Fonts could not be downloaded. Check your connection and try again. Installed fonts remain available for manual selection.', 503);
    for (const face of available.faces) fonts.set(face.id, face.font);
    const catalog = listFonts();
    const results = []; let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, available.faces.length) }, async () => {
      while (next < available.faces.length) {
        const face = available.faces[next++];
        try {
          const rebuilt = rebuildText({ ...settings, fontId: face.id });
          const candidate = await sharp(Buffer.from(rebuilt.svg), { limitInputPixels: 8_000_000 }).resize(maskWidth, maskHeight, { fit: 'fill' }).ensureAlpha().extractChannel(3).blur(0.65).raw().toBuffer();
          results.push({ id: face.id, family: face.family, style: face.style, label: face.label, score: Number(scoreFontMasks(mask, candidate).toFixed(1)), svg: rebuilt.svg });
        } catch { /* Missing glyphs in a candidate are not a match. */ }
      }
    }));
    results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
    if (!results.length) throw new InputError('The downloaded fonts could not draw this text. Check the text and try a different selection.', 422);
    const matches = results.slice(0, limit);
    const familyCount = new Set(available.faces.map(face => face.family)).size;
    const message = `Compared ${results.length} Google font faces from ${familyCount} families locally. ${available.failed.length ? `${available.failed.length} ${available.failed.length === 1 ? 'family' : 'families'} unavailable; cached fonts were used. ` : ''}Scores are approximate shape similarity; compare the preview before applying.`;
    const combined = new Map(catalog.fonts.map(face => [face.id, face]));
    for (const { font, ...face } of available.faces) combined.set(face.id, { ...face });
    return { matches, fonts: [...combined.values()], message };
  } finally { matchingFonts = false; }
}
