import { parentPort, workerData } from 'node:worker_threads';
import { PNG } from 'pngjs';
import ImageTracer from 'imagetracerjs';
import Potrace from 'potrace';
import { removeBackdrop } from '../src/lib/matting.js';

// Raw crops are matted once before palette analysis. Subsequent ink coverage
// operates on uncontaminated RGB and alpha, never on a second backing model.
let tracingBackground = workerData.background;
let decontaminated = false;

const MAX_EDGES = 1_500_000;
const rgbKey = (red, green, blue) => (red << 16) | (green << 8) | blue;
const binKey = (red, green, blue) => ((red >> 2) << 12) | ((green >> 2) << 6) | (blue >> 2);

/** Quantize colour only; source positions and source pixel dimensions never change. */
function quantize(data, colors, alphaThreshold) {
  const exact = new Map();
  const counts = new Uint32Array(262144);
  const redSums = new Uint32Array(262144);
  const greenSums = new Uint32Array(262144);
  const blueSums = new Uint32Array(262144);
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] < alphaThreshold) continue;
    const red = data[offset]; const green = data[offset + 1]; const blue = data[offset + 2];
    const key = binKey(red, green, blue);
    counts[key]++; redSums[key] += red; greenSums[key] += green; blueSums[key] += blue;
    if (exact.size <= colors) {
      const fullKey = rgbKey(red, green, blue);
      exact.set(fullKey, (exact.get(fullKey) || 0) + 1);
    }
  }
  let palette;
  let exactLookup;
  if (exact.size <= colors) {
    const entries = [...exact.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    palette = entries.map(([key]) => ({ r: key >> 16, g: (key >> 8) & 255, b: key & 255, a: 255 }));
    exactLookup = new Map(entries.map(([key], index) => [key, index]));
  } else {
    const bins = [];
    for (let key = 0; key < counts.length; key++) {
      if (!counts[key]) continue;
      bins.push({ key, count: counts[key], r: redSums[key] / counts[key], g: greenSums[key] / counts[key], b: blueSums[key] / counts[key], distance: Infinity });
    }
    bins.sort((a, b) => b.count - a.count || a.key - b.key);
    palette = [];
    let chosen = bins[0];
    // Weighted farthest-colour selection preserves tiny saturated warning marks.
    while (chosen && palette.length < colors) {
      const color = { r: Math.round(chosen.r), g: Math.round(chosen.g), b: Math.round(chosen.b), a: 255 };
      palette.push(color);
      let next = null; let bestScore = 0;
      for (const bin of bins) {
        const distance = (bin.r - color.r) ** 2 + (bin.g - color.g) ** 2 + (bin.b - color.b) ** 2;
        bin.distance = Math.min(bin.distance, distance);
        const score = bin.distance * Math.sqrt(bin.count);
        if (score > bestScore) { bestScore = score; next = bin; }
      }
      chosen = bestScore > 0.001 ? next : null;
    }
  }
  const labels = new Int16Array(data.length / 4).fill(-1);
  const lookup = new Int16Array(262144).fill(-1);
  for (let pixel = 0; pixel < labels.length; pixel++) {
    const offset = pixel * 4;
    if (data[offset + 3] < alphaThreshold) continue;
    const red = data[offset]; const green = data[offset + 1]; const blue = data[offset + 2];
    if (exactLookup) { labels[pixel] = exactLookup.get(rgbKey(red, green, blue)); continue; }
    const key = binKey(red, green, blue);
    if (lookup[key] < 0) {
      const r = redSums[key] / counts[key]; const g = greenSums[key] / counts[key]; const b = blueSums[key] / counts[key];
      let nearest = 0; let best = Infinity;
      palette.forEach((color, index) => {
        const distance = (r - color.r) ** 2 + (g - color.g) ** 2 + (b - color.b) ** 2;
        if (distance < best) { best = distance; nearest = index; }
      });
      lookup[key] = nearest;
    }
    labels[pixel] = lookup[key];
  }
  return { palette, labels };
}

function removeSmallRegions(labels, width, height, minArea) {
  if (minArea <= 1) return;
  const seen = new Uint8Array(labels.length);
  const queue = new Int32Array(labels.length);
  for (let start = 0; start < labels.length; start++) {
    if (seen[start] || labels[start] < 0) continue;
    const color = labels[start];
    queue[0] = start; seen[start] = 1;
    let head = 0; let tail = 1;
    while (head < tail) {
      const pixel = queue[head++]; const x = pixel % width; const y = Math.floor(pixel / width);
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const neighbor = ny * width + nx;
          if (!seen[neighbor] && labels[neighbor] === color) { seen[neighbor] = 1; queue[tail++] = neighbor; }
        }
      }
    }
    if (tail < minArea) for (let index = 0; index < tail; index++) labels[queue[index]] = -1;
  }
}

/** Follow exact source-pixel boundaries, retaining counters, gaps and 1 px dots. */
function preciseSvg(width, height, labels, palette) {
  const stride = width + 1;
  const edges = palette.map(() => new Set());
  let edgeCount = 0;
  function add(color, x, y, direction) {
    if (++edgeCount > MAX_EDGES) throw new Error('This selection has too many tiny boundaries. Crop a smaller region or reduce the colour count.');
    edges[color].add((y * stride + x) * 4 + direction);
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x; const color = labels[pixel];
      if (color < 0) continue;
      if (!y || labels[pixel - width] !== color) add(color, x, y, 0);
      if (x + 1 === width || labels[pixel + 1] !== color) add(color, x + 1, y, 1);
      if (y + 1 === height || labels[pixel + width] !== color) add(color, x + 1, y + 1, 2);
      if (!x || labels[pixel - 1] !== color) add(color, x, y + 1, 3);
    }
  }
  const delta = [1, stride, -1, -stride];
  const paths = ['<path fill="rgb(0,0,0)" opacity="0" d=""/>'];
  edges.forEach((remaining, colorIndex) => {
    if (!remaining.size) return;
    const loops = [];
    while (remaining.size) {
      let edge = remaining.values().next().value;
      const start = Math.floor(edge / 4);
      const firstDirection = edge % 4;
      let previousDirection = -1;
      const corners = [];
      let steps = 0;
      for (;;) {
        const vertex = Math.floor(edge / 4); const direction = edge % 4;
        if (direction !== previousDirection) corners.push(vertex);
        previousDirection = direction;
        remaining.delete(edge);
        const end = vertex + delta[direction];
        if (end === start) break;
        // Turning right first separates diagonal contacts into simple loops.
        const candidates = [(direction + 1) % 4, direction, (direction + 3) % 4, (direction + 2) % 4];
        const nextDirection = candidates.find(candidate => remaining.has(end * 4 + candidate));
        if (nextDirection === undefined || ++steps > MAX_EDGES) throw new Error('This contour could not be traced. Try a smaller region.');
        edge = end * 4 + nextDirection;
      }
      if (previousDirection === firstDirection) corners.shift();
      if (corners.length < 3) continue;
      const first = corners[0];
      let path = `M${first % stride} ${Math.floor(first / stride)}`;
      for (let index = 1; index < corners.length; index++) {
        const point = corners[index]; const previous = corners[index - 1];
        path += Math.floor(point / stride) === Math.floor(previous / stride) ? `H${point % stride}` : `V${Math.floor(point / stride)}`;
      }
      loops.push(`${path}Z`);
    }
    const color = palette[colorIndex];
    paths.push(`<path fill="rgb(${color.r},${color.g},${color.b})" opacity="1" fill-rule="evenodd" d="${loops.join(' ')}"/>`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${paths.join('')}</svg>`;
}

const hueDistance = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
function colorHue(red, green, blue) {
  const maximum = Math.max(red, green, blue); const minimum = Math.min(red, green, blue); const delta = maximum - minimum;
  if (!delta) return 0;
  const raw = maximum === red ? (green - blue) / delta : maximum === green ? (blue - red) / delta + 2 : (red - green) / delta + 4;
  return ((raw * 60) % 360 + 360) % 360;
}

/** Distinguish ink families from lighter antialias shades of the same ink. */
function analyzeInk(data, alphaThreshold) {
  const hues = new Float64Array(36);
  const neutralWeights = new Map();
  const analysisAlpha = Math.max(alphaThreshold, decontaminated ? 1 : 160);
  const minimumInkWeight = decontaminated ? 1 / 255 : 1;
  let count = 0; let dark = 0; let white = 0; let minLuma = 255; let lumaSum = 0;
  let opaqueLightWeight = 0; let opaqueLightLuma = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] < analysisAlpha) continue;
    const r = data[offset]; const g = data[offset + 1]; const b = data[offset + 2];
    if (tracingBackground && Math.hypot(r - tracingBackground[0], g - tracingBackground[1], b - tracingBackground[2]) < 8) continue;
    const maximum = Math.max(r, g, b); const minimum = Math.min(r, g, b); const chroma = maximum - minimum;
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const weight = data[offset + 3] / 255;
    count += weight; lumaSum += luma * weight; minLuma = Math.min(minLuma, luma);
    if (decontaminated && chroma < 35) {
      const key = rgbKey(r, g, b);
      neutralWeights.set(key, (neutralWeights.get(key) || 0) + weight);
      // Tiny lettering on a black plate can have only JPEG grey cores, with
      // every letter pixel a different shade. Their combined opaque evidence
      // represents one light ink; weak translucent edge noise does not.
      if (chroma < 14 && luma > 190 && data[offset + 3] >= 224) {
        opaqueLightWeight += weight; opaqueLightLuma += luma * weight;
      }
    }
    if (chroma < 35 && luma < 90) dark += weight;
    if (minimum > 245) white += weight;
    if (chroma > 48 && chroma / Math.max(1, maximum) > 0.28) hues[Math.floor(colorHue(r, g, b) / 10) % 36] += weight;
  }
  const families = [];
  const remaining = [...hues];
  for (;;) {
    let best = -1; let weight = 0;
    for (let index = 0; index < remaining.length; index++) if (remaining[index] > weight) { best = index; weight = remaining[index]; }
    if (best < 0 || weight < Math.max(minimumInkWeight, count * 0.008)) break;
    const hue = best * 10 + 5;
    families.push({ hue, weight });
    for (let index = 0; index < remaining.length; index++) if (hueDistance(index * 10 + 5, hue) <= 40) remaining[index] = 0;
  }
  const hasDark = dark >= Math.max(minimumInkWeight, count * 0.015);
  const hasWhite = white >= Math.max(minimumInkWeight, count * 0.015);
  const neutralInks = [...neutralWeights.entries()]
    .filter(([, weight]) => weight >= Math.max(minimumInkWeight, count * 0.015))
    .sort((a, b) => b[1] - a[1])
    .slice(0, workerData.colors)
    .map(([key, weight]) => ({ r: key >> 16, g: key >> 8 & 255, b: key & 255, a: 255, weight }));
  if (opaqueLightWeight >= Math.max(3, count * 0.008)) {
    const light = Math.round(opaqueLightLuma / opaqueLightWeight);
    const existing = neutralInks.find(ink => Math.abs((ink.r + ink.g + ink.b) / 3 - light) <= 24);
    if (existing) existing.preserveLight = true;
    else {
      neutralInks.push({ r: light, g: light, b: light, a: 255, weight: opaqueLightWeight, preserveLight: true });
      neutralInks.sort((a, b) => b.weight - a.weight);
    }
  }
  const multicolor = families.length > 1 || families.length === 1 && (hasDark || hasWhite && white > count * 0.06 || neutralInks.length > 0)
    || !families.length && (neutralInks.length > 1 || hasDark && hasWhite && white > count * 0.08 && white < count * 0.85);

  function inkForHue(hue) {
    let maxChroma = 0;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] < alphaThreshold || hueDistance(colorHue(data[offset], data[offset + 1], data[offset + 2]), hue) > 35) continue;
      maxChroma = Math.max(maxChroma, Math.max(data[offset], data[offset + 1], data[offset + 2]) - Math.min(data[offset], data[offset + 1], data[offset + 2]));
    }
    let sum = 0; const rgb = [0, 0, 0]; const coreColors = new Map();
    for (let offset = 0; offset < data.length; offset += 4) {
      const channels = [data[offset], data[offset + 1], data[offset + 2]];
      const chroma = Math.max(...channels) - Math.min(...channels);
      if (data[offset + 3] < alphaThreshold || chroma < maxChroma * 0.95 || hueDistance(colorHue(...channels), hue) > 35) continue;
      const weight = data[offset + 3] / 255 * (chroma / 255) ** 4;
      sum += weight; channels.forEach((value, index) => { rgb[index] += value * weight; });
      const key = rgbKey(...channels); coreColors.set(key, (coreColors.get(key) || 0) + weight);
    }
    if (coreColors.size) {
      const dominant = [...coreColors].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      return { r: dominant >> 16, g: (dominant >> 8) & 255, b: dominant & 255, a: 255 };
    }
    return { r: Math.round(rgb[0] / (sum || 1)), g: Math.round(rgb[1] / (sum || 1)), b: Math.round(rgb[2] / (sum || 1)), a: 255 };
  }
  const familyColors = families.map(family => ({ ...inkForHue(family.hue), weight: family.weight }));
  const stencilInk = families.length && !hasDark && !neutralInks.length ? familyColors[0] : neutralInks.length ? neutralInks[0] : minLuma < 128 ? { r: 0, g: 0, b: 0, a: 255 }
    : white > count * 0.5 || white > 0 && minLuma > 190 ? { r: 255, g: 255, b: 255, a: 255 }
      : { r: Math.round(lumaSum / (count || 1)), g: Math.round(lumaSum / (count || 1)), b: Math.round(lumaSum / (count || 1)), a: 255 };
  const palette = [
    ...(neutralInks.length ? neutralInks : [
      ...(hasDark ? [{ r: 0, g: 0, b: 0, a: 255, weight: dark }] : []),
      ...(hasWhite ? [{ r: 255, g: 255, b: 255, a: 255, weight: white }] : []),
    ]),
    ...familyColors,
    // Keep supported small light lettering when many JPEG grey variants would
    // otherwise occupy every available colour slot.
  ].sort((a, b) => Number(Boolean(b.preserveLight)) - Number(Boolean(a.preserveLight)) || b.weight - a.weight);
  return { multicolor, stencilInk, palette };
}

async function traceCoverage(coverage, width, height, ink) {
  // Two-times interpolation before thresholding retains grayscale edge position.
  // Potrace scales every curve back into the original source-pixel viewBox.
  const scale = width * height <= 1_000_000 ? 2 : 1;
  const maskWidth = width * scale; const maskHeight = height * scale;
  const png = new PNG({ width: maskWidth, height: maskHeight });
  const cutoff = (255 - workerData.inkThreshold) / 255;
  for (let y = 0; y < maskHeight; y++) {
    const sourceY = (y + 0.5) / scale - 0.5;
    const top = Math.max(0, Math.min(height - 1, Math.floor(sourceY))); const bottom = Math.max(0, Math.min(height - 1, Math.floor(sourceY) + 1));
    const dy = sourceY - Math.floor(sourceY);
    for (let x = 0; x < maskWidth; x++) {
      const sourceX = (x + 0.5) / scale - 0.5;
      const left = Math.max(0, Math.min(width - 1, Math.floor(sourceX))); const right = Math.max(0, Math.min(width - 1, Math.floor(sourceX) + 1));
      const dx = sourceX - Math.floor(sourceX);
      const value = (coverage[top * width + left] * (1 - dx) + coverage[top * width + right] * dx) * (1 - dy)
        + (coverage[bottom * width + left] * (1 - dx) + coverage[bottom * width + right] * dx) * dy;
      const color = value >= cutoff ? 0 : 255; const offset = (y * maskWidth + x) * 4;
      png.data[offset] = png.data[offset + 1] = png.data[offset + 2] = color; png.data[offset + 3] = 255;
    }
  }
  const svg = await new Promise((resolve, reject) => Potrace.trace(PNG.sync.write(png), {
    width, height, color: `rgb(${ink.r},${ink.g},${ink.b})`, background: 'transparent', threshold: 128,
    blackOnWhite: true, turdSize: workerData.minArea * scale * scale,
    alphaMax: 0.75 + workerData.detail / 400, optCurve: true,
    optTolerance: 0.025 + (100 - workerData.detail) / 400,
  }, (error, result) => error ? reject(error) : resolve(result)));
  return [...svg.matchAll(/<path\b[^>]*\/>/g)].flatMap(match => {
    const data = /\bd="([^"]*)"/.exec(match[0])?.[1]?.trim();
    if (!data) return [];
    const closed = data.replace(/\s+M/g, ' Z M') + ' Z';
    return [match[0].replace(/\bd="[^"]*"/, `d="${closed}"`).replace(/fill="[^"]*"/, fill => `${fill} opacity="1"`)];
  }).join('');
}

async function cleanSvg(width, height, data) {
  const analysis = analyzeInk(data, workerData.alphaThreshold);
  const profile = workerData.profile === 'auto' ? analysis.multicolor ? 'color' : 'stencil' : workerData.profile;
  const paths = ['<path fill="rgb(0,0,0)" opacity="0" d=""/>'];
  let palette;
  if (profile === 'stencil') {
    palette = [analysis.stencilInk];
    const ink = palette[0]; const matte = tracingBackground || [255, 255, 255];
    const vector = [matte[0] - ink.r, matte[1] - ink.g, matte[2] - ink.b];
    const norm = vector.reduce((sum, channel) => sum + channel * channel, 0);
    const coverage = new Float32Array(width * height);
    for (let pixel = 0; pixel < coverage.length; pixel++) {
      const offset = pixel * 4; const alpha = data[offset + 3] / 255;
      if (data[offset + 3] < workerData.alphaThreshold) continue;
      // Dark/single-colour stencils use ink coverage, not separate grey fringe
      // colours. White ink uses its transparency coverage instead of darkness.
      const strength = norm < 100 ? tracingBackground ? 0 : 1 : Math.max(0, Math.min(1, vector.reduce((sum, channel, index) => sum + channel * (matte[index] - data[offset + index]), 0) / norm));
      coverage[pixel] = alpha * strength;
    }
    paths.push(await traceCoverage(coverage, width, height, ink));
  } else {
    palette = analysis.palette.slice(0, workerData.colors);
    if (palette.length < 2) palette = quantize(data, workerData.colors, workerData.alphaThreshold).palette;
    const labels = new Int16Array(width * height).fill(-1);
    for (let pixel = 0; pixel < labels.length; pixel++) {
      const offset = pixel * 4;
      if (data[offset + 3] < workerData.alphaThreshold) continue;
      let best = Infinity;
      palette.forEach((ink, index) => {
        const distance = (data[offset] - ink.r) ** 2 + (data[offset + 1] - ink.g) ** 2 + (data[offset + 2] - ink.b) ** 2;
        if (distance < best) { best = distance; labels[pixel] = index; }
      });
    }
    for (let index = 0; index < palette.length; index++) {
      const coverage = new Float32Array(labels.length);
      const ink = palette[index]; const matte = tracingBackground;
      const vector = matte ? [matte[0] - ink.r, matte[1] - ink.g, matte[2] - ink.b] : null;
      const norm = vector?.reduce((sum, channel) => sum + channel * channel, 0) || 0;
      for (let pixel = 0; pixel < labels.length; pixel++) {
        if (labels[pixel] !== index) continue;
        const offset = pixel * 4;
        const strength = !matte ? 1 : norm < 1 ? 0 : Math.max(0, Math.min(1, vector.reduce((sum, channel, channelIndex) => sum + channel * (matte[channelIndex] - data[offset + channelIndex]), 0) / norm));
        coverage[pixel] = data[offset + 3] / 255 * strength;
      }
      paths.push(await traceCoverage(coverage, width, height, palette[index]));
    }
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${paths.join('')}</svg>`, paletteSize: palette.length, profile };
}

try {
  const decoded = PNG.sync.read(Buffer.from(workerData.buffer));
  const { width, height } = decoded;
  if (width * height > 4_000_000) throw new Error('Trace a smaller selection (up to 4 million pixels).');
  const data = workerData.background
    ? removeBackdrop(decoded, { background: workerData.background, tolerance: workerData.backgroundTolerance }).data
    : decoded.data;
  if (workerData.background) { tracingBackground = null; decontaminated = true; }
  const { palette, labels } = workerData.mode === 'clean' ? { palette: [], labels: null } : quantize(data, workerData.colors, workerData.alphaThreshold);
  if (labels) removeSmallRegions(labels, width, height, workerData.minArea);
  let svg;
  let metadata = {};
  if (workerData.mode === 'clean') { const result = await cleanSvg(width, height, data); svg = result.svg; metadata = { profile: result.profile, paletteSize: result.paletteSize }; }
  else if (workerData.mode === 'precise') svg = preciseSvg(width, height, labels, palette);
  else {
    const cleanData = new Uint8ClampedArray(data.length);
    for (let pixel = 0; pixel < labels.length; pixel++) {
      if (labels[pixel] < 0) continue;
      const color = palette[labels[pixel]]; const offset = pixel * 4;
      cleanData[offset] = color.r; cleanData[offset + 1] = color.g; cleanData[offset + 2] = color.b; cleanData[offset + 3] = 255;
    }
    const tolerance = 0.001 + (100 - workerData.detail) / 40;
    svg = ImageTracer.imagedataToSVG({ width, height, data: cleanData }, {
      pal: [{ r: 0, g: 0, b: 0, a: 0 }, ...(palette.length ? palette : [{ r: 0, g: 0, b: 0, a: 255 }])],
      colorsampling: 0, colorquantcycles: 1,
      ltres: tolerance, qtres: tolerance,
      pathomit: 0, rightangleenhance: workerData.detail < 95,
      roundcoords: 4, scale: 1, strokewidth: 0,
      linefilter: false, viewbox: true, desc: false,
    });
  }
  if (svg.length > 25_000_000) throw new Error('The vector is too large. Crop a smaller selection or reduce the colour count.');
  parentPort.postMessage({ svg, width, height, mode: workerData.mode, paletteSize: palette.length, ...metadata });
} catch (error) {
  parentPort.postMessage({ error: error.message || 'The image could not be traced.' });
}
