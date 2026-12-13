/** Validate saved files before their values enter the editor or exported SVG. */
import { validateDashSettings } from './rebuild.js';
import { isHexColor } from './artwork.js';
import { validReferences, MAX_REFERENCES } from './references.js';
export const MAX_PROJECT_SIZE = 80 * 1024 * 1024;
const MAX_DATA_URL = 40 * 1024 * 1024;
const MAX_SVG = 25 * 1024 * 1024;
const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'clippath', 'title', 'desc']);

function fail(message) { throw new Error(`Invalid project: ${message}`); }
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object.`);
  return value;
}
function optionalObject(value, label) { return value === undefined ? {} : object(value, label); }
function number(value, fallback, min, max, label, integer = false) {
  const result = value === undefined ? fallback : value;
  if (typeof result !== 'number' || !Number.isFinite(result) || result < min || result > max || (integer && !Number.isSafeInteger(result))) {
    fail(`${label} must be ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`);
  }
  return result;
}
function positive(value, fallback, max, label) {
  const result = number(value, fallback, 0, max, label);
  if (result === 0) fail(`${label} must be greater than zero.`);
  return result;
}
function boolean(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(`${label} must be true or false.`);
  return value;
}
function text(value, fallback, max, label) {
  const result = value === undefined ? fallback : value;
  if (typeof result !== 'string' || !result.trim() || result.length > max) fail(`${label} must be text between 1 and ${max} characters.`);
  return result;
}
function choice(value, fallback, allowed, label) {
  const result = value === undefined ? fallback : value;
  if (!allowed.includes(result)) fail(`${label} must be ${allowed.join(' or ')}.`);
  return result;
}
function imageUrl(value, pngOnly, label) {
  const pattern = pngOnly ? /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/ : /^data:image\/(?:png|jpeg|webp|bmp);base64,[A-Za-z0-9+/]+={0,2}$/;
  if (typeof value !== 'string' || value.length > MAX_DATA_URL || !pattern.test(value)) fail(`${label} must be an embedded ${pngOnly ? 'PNG' : 'PNG, JPEG, WebP or BMP'} image under 40 MB.`);
  return value;
}
function box(value, label) {
  const raw = object(value, label);
  return {
    x: number(raw.x, NaN, 0, Number.MAX_SAFE_INTEGER, `${label} x`),
    y: number(raw.y, NaN, 0, Number.MAX_SAFE_INTEGER, `${label} y`),
    width: positive(raw.width, NaN, Number.MAX_SAFE_INTEGER, `${label} width`),
    height: positive(raw.height, NaN, Number.MAX_SAFE_INTEGER, `${label} height`),
  };
}

function vector(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > MAX_SVG || !/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(value) || !/<\/svg>\s*$/i.test(value)) fail(`${label} must be an SVG document under 25 MB.`);
  if (/<!DOCTYPE|<!ENTITY|\bon[a-z]+\s*=|\bstyle\s*=|@import|javascript\s*:/i.test(value)) fail(`${label} contains unsupported active SVG content.`);
  for (const tag of value.matchAll(/<\s*\/?\s*([A-Za-z][A-Za-z0-9:_-]*)\b/g)) {
    if (!SVG_TAGS.has(tag[1].toLowerCase())) fail(`${label} contains an unsupported SVG element.`);
  }
  for (const link of value.matchAll(/\b(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    if (!(link[1] ?? link[2] ?? link[3]).startsWith('#')) fail(`${label} contains an external SVG resource.`);
  }
  for (const link of value.matchAll(/url\(\s*([^)]*?)\s*\)/gi)) {
    if (!link[1].trim().replace(/^(["'])(.*)\1$/, '$2').startsWith('#')) fail(`${label} contains an external SVG resource.`);
  }
  return value;
}

function decalColors(value, label) {
  const overrides = {};
  for (const [ink, color] of Object.entries(object(value, label))) {
    if ((ink !== 'all' && !isHexColor(ink)) || !isHexColor(color)) fail(`${label} must use six-digit hex colours.`);
    overrides[ink.toLowerCase()] = color.toLowerCase();
  }
  return overrides;
}

function reconstruction(value, region, svg, label) {
  if (value === undefined || value === null) return undefined;
  const raw = object(value, `${label} reconstruction`);
  if (!svg) fail(`${label} reconstruction requires its vector artwork.`);
  const kind = choice(raw.kind, undefined, ['vision', 'characters', 'text', 'dashes'], `${label} reconstruction kind`);
  const settings = object(raw.settings, `${label} reconstruction settings`);
  if (kind === 'vision') {
    for (const field of ['description', 'lettering']) {
      if (typeof settings[field] !== 'string' || settings[field].length > 2000) fail(`${label} has invalid design details.`);
    }
    return { kind, settings: { description: settings.description, lettering: settings.lettering } };
  }
  if (kind === 'dashes') {
    try { return { kind, settings: validateDashSettings(region, settings) }; }
    catch (error) { fail(`${label}: ${error.message}`); }
  }
  const color = settings.color === undefined ? '#000000' : settings.color;
  if (!isHexColor(color)) fail(`${label} text colour must be a six-digit hex colour.`);
  if (typeof settings.text === 'string' && settings.text.split(/\r?\n/).length > 30) fail(`${label} rebuilt text must have at most 30 lines.`);
  if (kind === 'characters') {
    return { kind, settings: {
      text: text(settings.text, undefined, 400, `${label} confirmed characters`),
      color, weight: number(settings.weight, 1, 0.5, 1.5, `${label} stroke weight`),
    } };
  }
  let bounds;
  if (settings.bounds !== undefined) {
    bounds = box(settings.bounds, `${label} text bounds`);
    if (bounds.x + bounds.width > region.width + 0.000001 || bounds.y + bounds.height > region.height + 0.000001) fail(`${label} text bounds must stay inside the decal.`);
  }
  if (typeof settings.padding === 'number' && settings.padding * 2 >= Math.min(bounds?.width || region.width, bounds?.height || region.height)) fail(`${label} text inset must leave room for the lettering.`);
  return { kind, settings: {
    text: text(settings.text, undefined, 2000, `${label} rebuilt text`),
    fontId: text(settings.fontId, undefined, 160, `${label} font`),
    color,
    tracking: number(settings.tracking, 0, -100, 100, `${label} letter spacing`),
    lineHeight: number(settings.lineHeight, 1.15, 0.3, 5, `${label} line spacing`),
    align: choice(settings.align, 'left', ['left', 'center', 'right'], `${label} text alignment`),
    padding: number(settings.padding, 0, 0, Math.min(bounds?.width || region.width, bounds?.height || region.height) / 2, `${label} text inset`),
    fit: choice(settings.fit, 'stretch', ['stretch', 'contain'], `${label} text fit`),
    ...(bounds ? { bounds } : {}),
  } };
}

function analysis(value, label) {
  const raw = object(value, label);
  const result = {};
  for (const field of ['description', 'lettering', 'uncertainty']) {
    if (typeof raw[field] !== 'string' || raw[field].length > 2000) fail(`${label} has invalid ${field}.`);
    result[field] = raw[field];
  }
  return result;
}

function printPosition(value, label) {
  const position = object(value, label);
  if (position.rotation !== undefined && ![0, 90].includes(position.rotation)) fail(`${label} rotation must be 0 or 90 degrees.`);
  return {
    x: number(position.x, NaN, 0, 2000, `${label} x`),
    y: number(position.y, NaN, 0, 2000, `${label} y`),
    ...(position.page === undefined ? {} : { page: number(position.page, 0, 0, 99, `${label} sheet`, true) }),
    ...(position.rotation === undefined ? {} : { rotation: position.rotation }),
  };
}

export function validateProject(raw) {
  object(raw, 'File');
  if (raw.version !== 1) fail('choose a version 1 Decal Studio project saved by this app.');
  const source = object(raw.source, 'Source image');
  const cleanRaw = optionalObject(raw.clean, 'Cleanup settings');
  const background = cleanRaw.background === undefined ? [217, 250, 250] : cleanRaw.background;
  if (!Array.isArray(background) || background.length !== 3) fail('background colour must have exactly three channels.');
  const clean = {
    removeBackground: boolean(cleanRaw.removeBackground, true, 'Remove background'),
    background: background.map((channel, index) => number(channel, NaN, 0, 255, `Background channel ${index + 1}`)),
    tolerance: number(cleanRaw.tolerance, 20, 0, 100, 'Colour tolerance'),
    groupingDistance: number(cleanRaw.groupingDistance, 8, 0, 30, 'Grouping distance'),
  };
  const cleanKey = JSON.stringify([clean.removeBackground, clean.background, clean.tolerance]);
  if (!Array.isArray(raw.items) || raw.items.length > 2000) fail('the decal list must contain at most 2,000 elements.');
  const ids = new Set();
  let totalCopies = 0;
  const items = raw.items.map((entry, index) => {
    const item = object(entry, `Decal ${index + 1}`);
    const id = text(item.id, undefined, 120, `Decal ${index + 1} ID`);
    if (ids.has(id)) fail(`decal ID ${id} is repeated.`);
    ids.add(id);
    const quantity = number(item.quantity, 1, 1, 500, `Decal ${index + 1} quantity`, true);
    const included = boolean(item.included, true, `Decal ${index + 1} print inclusion`);
    if (included) totalCopies += quantity;
    if (totalCopies > 5000) fail('use at most 5,000 total included decal copies.');
    const positionLabel = `Decal ${index + 1} print position`;
    if (item.copyPositions !== undefined && (!Array.isArray(item.copyPositions) || item.copyPositions.length > quantity)) {
      fail(`${positionLabel} list must not exceed the number of copies.`);
    }
    const region = box(item.box, `Decal ${index + 1} region`);
    const svg = vector(item.svg, `Decal ${index + 1} vector`);
    const rebuilt = reconstruction(item.reconstruction, region, svg, `Decal ${index + 1}`);
    if (item.references !== undefined && !validReferences(item.references)) {
      fail(`Decal ${index + 1} accepts up to ${MAX_REFERENCES} embedded PNG reference images of up to 3 MB each.`);
    }
    return {
      id, name: text(item.name, `Decal ${String(index + 1).padStart(2, '0')}`, 160, `Decal ${index + 1} name`),
      box: region,
      image: imageUrl(item.image, true, `Decal ${index + 1} image`),
      ...(item.references?.length ? { references: item.references } : {}),
      svg,
      ...(item.colorOverrides === undefined ? {} : { colorOverrides: decalColors(item.colorOverrides, `Decal ${index + 1} colours`) }),
      ...(rebuilt ? { reconstruction: rebuilt } : {}),
      ...(item.analysis === undefined ? {} : { analysis: analysis(item.analysis, `Decal ${index + 1} analysis`) }),
      scale: positive(item.scale, 1, 10000, `Decal ${index + 1} size multiplier`),
      quantity, included, cleanKey,
      ...(item.printPosition === undefined ? {} : { printPosition: printPosition(item.printPosition, positionLabel) }),
      ...(item.copyPositions === undefined ? {} : {
        copyPositions: item.copyPositions.map(copy => copy == null ? null : printPosition(copy, positionLabel)),
      }),
    };
  });
  let calibration = null;
  if (raw.calibration !== undefined && raw.calibration !== null) {
    const measured = object(raw.calibration, 'Reference measurement');
    calibration = {
      box: box(measured.box, 'Reference region'),
      knownMm: positive(measured.knownMm, NaN, Number.MAX_SAFE_INTEGER, 'Reference measurement'),
      axis: choice(measured.axis, 'width', ['width', 'height'], 'Reference direction'),
    };
  }
  let setup;
  if (raw.setup !== undefined) {
    const draft = object(raw.setup, 'Image setup');
    setup = {
      reference: draft.reference == null ? null : box(draft.reference, 'Measurement area'),
      knownSize: draft.knownSize === '' ? '' : number(draft.knownSize, NaN, -Number.MAX_VALUE, Number.MAX_VALUE, 'Measurement'),
      axis: choice(draft.axis, 'width', ['width', 'height'], 'Reference direction'),
    };
  }
  const page = optionalObject(raw.page, 'Page');
  const packing = optionalObject(raw.packing, 'Packing settings');
  const freePlacement = boolean(packing.freePlacement, false, 'Free placement');
  const trace = optionalObject(raw.traceOptions, 'Vector settings');
  const traceMode = choice(trace.mode, 'clean', ['clean', 'precise', 'smooth'], 'Trace mode');
  return {
    version: 1,
    cleanupVersion: number(raw.cleanupVersion, 0, 0, 3, 'Background cleanup version', true),
    source: { url: imageUrl(source.url, false, 'Source image'), name: text(source.name, 'Imported image', 300, 'Source image name') },
    clean, calibration, items, ...(setup && { setup }),
    page: { width: number(page.width, 210, 30, 2000, 'Page width'), height: number(page.height, 297, 30, 2000, 'Page height') },
    packing: {
      margin: number(packing.margin, 5, 0, 100, 'Page margin'),
      gap: number(packing.gap, 2, 0, 50, 'Cutting gap'),
      allowRotation: boolean(packing.allowRotation, true, 'Allow rotation'),
      ...(boolean(packing.autoRepack, false, 'Auto-repack') && !freePlacement && { autoRepack: true }),
      ...(freePlacement && { freePlacement: true }),
    },
    paper: choice(raw.paper, 'clear', ['clear', 'white'], 'Decal paper'),
    testSquare: boolean(raw.testSquare, true, 'Calibration square'),
    traceOptions: {
      mode: traceMode,
      colors: number(trace.colors, 8, 2, 64, 'Vector colours', true),
      detail: number(trace.detail, 85, 0, 100, 'Vector detail'),
      profile: choice(trace.profile, 'auto', ['auto', 'stencil', 'color'], 'Artwork profile'),
      inkThreshold: number(trace.inkThreshold, 128, 1, 254, 'Ink threshold', true),
      alphaThreshold: number(trace.alphaThreshold, traceMode === 'clean' ? 1 : 128, 1, 254, 'Alpha threshold', true),
      minArea: number(trace.minArea, 0, 0, 20, 'Minimum traced area', true),
    },
  };
}
