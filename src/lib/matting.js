/** Flat printed-artwork matting shared by the browser and the local tracer. */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const squaredDistance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function validateImage(image) {
  if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height)
    || image.width <= 0 || image.height <= 0 || !image.data || image.data.length !== image.width * image.height * 4) {
    throw new RangeError('Provide an RGBA image with positive pixel dimensions.');
  }
  return image;
}
function median(values) {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}
function validBackground(value) {
  return Array.isArray(value) && value.length === 3 && value.every(channel => Number.isFinite(channel) && channel >= 0 && channel <= 255);
}
function binKey(r, g, b) { return ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2); }

/** Use many flat source samples, so a mark in a corner is not mistaken for backing. */
export function estimateBackground(input) {
  const { data, width, height } = validateImage(input);
  const bins = new Map();
  const borderBins = new Map();
  let borderWeight = 0;
  const samples = [];
  const step = Math.max(1, Math.floor(Math.sqrt(width * height / 18000)));
  function sample(x, y, border = false) {
    const offset = (y * width + x) * 4;
    if (data[offset + 3] < 220) return;
    const color = [data[offset], data[offset + 1], data[offset + 2]];
    const key = ((color[0] >> 3) << 10) | ((color[1] >> 3) << 5) | (color[2] >> 3);
    let gradient = 0;
    if (x + 1 < width) for (let channel = 0; channel < 3; channel++) gradient += Math.abs(data[offset + channel] - data[offset + 4 + channel]);
    if (y + 1 < height) for (let channel = 0; channel < 3; channel++) gradient += Math.abs(data[offset + channel] - data[offset + width * 4 + channel]);
    const weight = (gradient < 15 ? 3 : 1) * (border ? 1.4 : 1);
    const entry = bins.get(key) || { weight: 0, sums: [0, 0, 0] };
    entry.weight += weight; color.forEach((value, index) => { entry.sums[index] += value * weight; });
    bins.set(key, entry); samples.push(color);
    if (border) {
      const borderEntry = borderBins.get(key) || { weight: 0, sums: [0, 0, 0] };
      borderEntry.weight += weight; color.forEach((value, index) => { borderEntry.sums[index] += value * weight; });
      borderBins.set(key, borderEntry); borderWeight += weight;
    }
  }
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) sample(x, y);
  const edgeStep = Math.max(1, Math.floor(Math.max(width, height) / 400));
  for (let x = 0; x < width; x += edgeStep) { sample(x, 0, true); if (height > 1) sample(x, height - 1, true); }
  for (let y = 0; y < height; y += edgeStep) { sample(0, y, true); if (width > 1) sample(width - 1, y, true); }
  let best = null;
  for (const entry of bins.values()) if (!best || entry.weight > best.weight) best = entry;
  if (!best) return [255, 255, 255];
  let borderBest = null;
  for (const entry of borderBins.values()) if (!borderBest || entry.weight > borderBest.weight) borderBest = entry;
  if (borderBest) {
    const borderCenter = borderBest.sums.map(value => value / borderBest.weight);
    const consistent = [...borderBins.values()].filter(entry => squaredDistance(entry.sums.map(value => value / entry.weight), borderCenter) <= 144);
    if (consistent.reduce((sum, entry) => sum + entry.weight, 0) >= borderWeight * 0.55) {
      best = { weight: consistent.reduce((sum, entry) => sum + entry.weight, 0), sums: [0, 1, 2].map(channel => consistent.reduce((sum, entry) => sum + entry.sums[channel], 0)) };
    }
  }
  const center = best.sums.map(value => value / best.weight);
  const local = samples.filter(color => squaredDistance(color, center) <= 144);
  return [0, 1, 2].map(channel => median(local.map(color => color[channel])));
}

function noiseRadius(data, background, tolerance) {
  const distances = [];
  const step = Math.max(1, Math.floor(data.length / 4 / 20000));
  const ceiling = Math.max(2, Math.min(12, tolerance * 0.5));
  for (let pixel = 0; pixel < data.length / 4; pixel += step) {
    const offset = pixel * 4;
    if (data[offset + 3] < 200) continue;
    const distance = Math.sqrt((data[offset] - background[0]) ** 2 + (data[offset + 1] - background[1]) ** 2 + (data[offset + 2] - background[2]) ** 2);
    if (distance <= ceiling) distances.push(distance);
  }
  distances.sort((a, b) => a - b);
  const measured = distances.length ? distances[Math.floor(distances.length * 0.9)] : 0;
  // This is a noise floor, not the foreground threshold. White is often only
  // 35 RGB units from cyan, so a fixed 20-unit eraser destroys its soft edges.
  return clamp(measured + 1.1, tolerance === 0 ? 0 : 1.25, ceiling);
}

function canonical(color, stableCore = false) {
  const min = Math.min(...color); const max = Math.max(...color);
  if (max <= 70 && max - min < 42 && !(stableCore && min > 18)) return [0, 0, 0];
  if (min > 244) return [255, 255, 255];
  return color.map(channel => channel <= 8 ? 0 : channel >= 247 ? 255 : Math.round(channel));
}
function familyOf(color) {
  const max = Math.max(...color); const min = Math.min(...color); const chroma = max - min;
  if (chroma < 24) return `n${Math.round((color[0] + color[1] + color[2]) / 3 / 32)}`;
  let hue = max === color[0] ? (color[1] - color[2]) / chroma : max === color[1] ? (color[2] - color[0]) / chroma + 2 : (color[0] - color[1]) / chroma + 4;
  hue = ((hue * 60) % 360 + 360) % 360;
  return `h${Math.round(hue / 30) % 12}`;
}

function inferPalette(data, width, height, background, noise) {
  const bins = new Map();
  const sampleStep = Math.max(1, Math.floor(width * height / 180000));
  const nearSquared = Math.max(noise * noise * 2.25, 4);
  for (let pixel = 0; pixel < width * height; pixel += sampleStep) {
    const offset = pixel * 4;
    if (data[offset + 3] < 16) continue;
    const r = data[offset]; const g = data[offset + 1]; const b = data[offset + 2];
    if ((r - background[0]) ** 2 + (g - background[1]) ** 2 + (b - background[2]) ** 2 <= nearSquared) continue;
    const key = binKey(r, g, b);
    const bin = bins.get(key) || { count: 0, sums: [0, 0, 0], flat: 0 };
    bin.count++; bin.sums[0] += r; bin.sums[1] += g; bin.sums[2] += b;
    const x = pixel % width; const y = Math.floor(pixel / width);
    if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
      let flat = true;
      for (const neighbor of [offset - 4, offset + 4, offset - width * 4, offset + width * 4]) {
        if (Math.abs(data[neighbor] - r) + Math.abs(data[neighbor + 1] - g) + Math.abs(data[neighbor + 2] - b) > 12) { flat = false; break; }
      }
      if (flat) bin.flat++;
    }
    bins.set(key, bin);
  }
  const merged = new Map();
  const inferredAnchors = new Map();
  for (const bin of bins.values()) {
    const observed = bin.sums.map(value => value / bin.count);
    // A small white marking may contain no fully opaque white source pixel.
    // Its RGB direction still identifies the white endpoint on a cyan matte.
    for (const anchor of [[0, 0, 0], [255, 255, 255]]) {
      const direction = anchor.map((channel, index) => channel - background[index]);
      const norm = direction.reduce((sum, channel) => sum + channel * channel, 0);
      if (norm < 16) continue;
      const alpha = direction.reduce((sum, channel, index) => sum + channel * (observed[index] - background[index]), 0) / norm;
      const residual = Math.sqrt(observed.reduce((sum, channel, index) => sum + (channel - background[index] - alpha * direction[index]) ** 2, 0));
      if (alpha >= 0.15 && alpha <= 1.05 && residual <= Math.max(2.5, noise * 0.55)) {
        const key = anchor.join(',');
        const previous = inferredAnchors.get(key) || { color: anchor, count: 0, flat: 0, distance: Math.sqrt(norm) };
        previous.count += bin.count; inferredAnchors.set(key, previous);
      }
    }
    const color = canonical(observed, bin.flat >= 3 && bin.flat >= bin.count * 0.18);
    const key = color.join(',');
    const entry = merged.get(key) || { color, count: 0, flat: 0, distance: Math.sqrt(squaredDistance(color, background)) };
    entry.count += bin.count; entry.flat += bin.flat; merged.set(key, entry);
  }
  for (const [key, anchor] of inferredAnchors) if (!merged.has(key)) merged.set(key, anchor);
  const endpointPriority = entry => entry.color.every(channel => channel === 255) ? 2 : entry.color.every(channel => channel === 0) ? 1 : 0;
  const families = new Map();
  for (const candidate of merged.values()) {
    const family = familyOf(candidate.color);
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(candidate);
  }
  const shortlist = new Set();
  for (const group of families.values()) {
    group.sort((a, b) => b.count - a.count);
    group.slice(0, 3).forEach(candidate => shortlist.add(candidate));
    shortlist.add(group.reduce((best, candidate) => candidate.distance > best.distance ? candidate : best));
  }
  for (const candidate of merged.values()) if (endpointPriority(candidate)) shortlist.add(candidate);
  const candidates = [...shortlist].sort((a, b) => endpointPriority(b) - endpointPriority(a) || b.distance - a.distance || b.count - a.count);
  const palette = [];
  for (const candidate of candidates) {
    const { color, distance } = candidate;
    if (distance <= noise * 1.5) continue;
    const neutral = Math.max(...color) - Math.min(...color) < 8;
    const protectedCore = candidate.flat >= 3 && candidate.flat >= candidate.count * 0.18;
    const isWhite = color.every(channel => channel === 255);
    if (distance < Math.max(70, noise * 4) && !protectedCore && !isWhite) continue;
    let blend = false;
    for (const endpoint of palette) {
      const direction = endpoint.color.map((channel, index) => channel - background[index]);
      const norm = direction.reduce((sum, channel) => sum + channel * channel, 0);
      if (!norm) continue;
      const alpha = direction.reduce((sum, channel, index) => sum + channel * (color[index] - background[index]), 0) / norm;
      if (alpha <= 0 || alpha >= 0.985) continue;
      const residual = Math.sqrt(color.reduce((sum, channel, index) => sum + (channel - background[index] - alpha * direction[index]) ** 2, 0));
      const threshold = neutral && (protectedCore || candidate.count >= 3) ? 1.5 : Math.max(7, noise * 1.8, distance * 0.1);
      if (residual <= threshold) { blend = true; break; }
    }
    if (!blend && !palette.some(entry => squaredDistance(entry.color, color) < 36)) palette.push({ ...candidate, protectedCore });
  }
  // Large valid grey/coloured areas should not be crowded out by isolated JPEG
  // extremes. Keep the highest support endpoints after ray pruning.
  palette.sort((a, b) => endpointPriority(b) - endpointPriority(a) || b.count - a.count);
  const selected = [];
  const represented = new Set();
  for (const entry of palette) {
    const family = familyOf(entry.color);
    if (represented.has(family)) continue;
    selected.push(entry); represented.add(family);
    if (selected.length >= 16) break;
  }
  for (const entry of palette) if (selected.length < 16 && !selected.includes(entry)) selected.push(entry);
  return selected.map(entry => ({
    color: entry.color, protectedCore: entry.protectedCore,
    direction: entry.color.map((channel, index) => channel - background[index]),
    norm: squaredDistance(entry.color, background),
  }));
}

/**
 * Recover flat ink from its backing: observed = alpha*ink + (1-alpha)*backing.
 * Soft edge alpha is retained, but its RGB is the ink, not a cyan-tinted blend.
 */
export function removeBackdrop(input, options = {}) {
  const { data, width, height } = validateImage(input);
  const background = options.background === undefined ? estimateBackground(input) : options.background;
  if (!validBackground(background)) throw new RangeError('The background must contain three RGB channels between 0 and 255.');
  const tolerance = options.tolerance === undefined ? 20 : Number(options.tolerance);
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 441) throw new RangeError('Background tolerance must be between 0 and 441.');
  const output = new Uint8ClampedArray(data.length);
  const noise = noiseRadius(data, background, tolerance);
  const palette = inferPalette(data, width, height, background, noise);
  const whiteSupport = new Uint8Array(width * height);
  const whiteSeen = new Uint8Array(width * height);
  const whiteQueue = [];
  const isWhiteCore = pixel => {
    const offset = pixel * 4;
    return data[offset + 3] >= 200 && data[offset] >= 244 && data[offset + 1] >= 244 && data[offset + 2] >= 244
      && squaredDistance([data[offset], data[offset + 1], data[offset + 2]], background) > noise * noise * 2;
  };
  for (let start = 0; start < whiteSupport.length; start++) {
    if (whiteSeen[start] || !isWhiteCore(start)) continue;
    whiteQueue.length = 0; whiteQueue.push(start); whiteSeen[start] = 1;
    for (let head = 0; head < whiteQueue.length; head++) {
      const pixel = whiteQueue[head]; const x = pixel % width; const y = Math.floor(pixel / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || (!dx && !dy)) continue;
        const neighbor = ny * width + nx;
        if (!whiteSeen[neighbor] && isWhiteCore(neighbor)) { whiteSeen[neighbor] = 1; whiteQueue.push(neighbor); }
      }
    }
    const hasWhiteArea = whiteQueue.some(pixel => {
      const x = pixel % width; const y = Math.floor(pixel / width);
      return x + 1 < width && y + 1 < height && isWhiteCore(pixel + 1) && isWhiteCore(pixel + width) && isWhiteCore(pixel + width + 1);
    });
    if (hasWhiteArea) for (const pixel of whiteQueue) whiteSupport[pixel] = 1;
  }
  function whiteRinging(pixel) {
    const x = pixel % width; const y = Math.floor(pixel / width);
    let nearbyInk = false;
    let nearbyBacking = false;
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
      const nx = x + dx; const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const neighbor = ny * width + nx;
      if (whiteSupport[neighbor]) return false;
      const offset = neighbor * 4;
      if (data[offset + 3] < 180) continue;
      const mean = (data[offset] + data[offset + 1] + data[offset + 2]) / 3;
      const distance = squaredDistance([data[offset], data[offset + 1], data[offset + 2]], background);
      if (mean < 200 && distance > 1600) nearbyInk = true;
      if (distance <= Math.max(64, noise * noise * 4)) nearbyBacking = true;
    }
    return nearbyInk && nearbyBacking;
  }
  function insideOpaqueArtwork(pixel) {
    const x = pixel % width; const y = Math.floor(pixel / width);
    let strongInk = false;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const nx = x + dx; const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const offset = (ny * width + nx) * 4;
      if (data[offset + 3] < 128) return false;
      const distance = (data[offset] - background[0]) ** 2 + (data[offset + 1] - background[1]) ** 2 + (data[offset + 2] - background[2]) ** 2;
      if (distance <= Math.max(400, noise * noise * 2.5)) return false;
      if (distance > 6400) strongInk = true;
    }
    return strongInk;
  }
  const cache = new Map();
  const residualLimit = Math.max(5, noise * 2.2);
  for (let offset = 0; offset < data.length; offset += 4) {
    const sourceAlpha = data[offset + 3];
    if (!sourceAlpha) continue;
    const r = data[offset]; const g = data[offset + 1]; const b = data[offset + 2];
    const key = (r << 16) | (g << 8) | b;
    let result = cache.get(key);
    if (!result) {
      const color = [r, g, b];
      const distance = Math.sqrt(squaredDistance(color, background));
      if (distance <= noise) result = [0, 0, 0, 0];
      else {
        let best = null; let bestScore = Infinity;
        for (const ink of palette) {
          const alpha = clamp(ink.direction.reduce((sum, channel, index) => sum + channel * (color[index] - background[index]), 0) / ink.norm, 0, 1);
          if (alpha <= 0.005) continue;
          const error = Math.sqrt(color.reduce((sum, channel, index) => sum + (channel - background[index] - alpha * ink.direction[index]) ** 2, 0));
          const coreMatch = ink.protectedCore && squaredDistance(color, ink.color) < 4;
          const score = error - (coreMatch ? 0.75 : 0);
          if (score < bestScore) { best = { ink, alpha, error }; bestScore = score; }
        }
        if (best && best.error <= Math.max(residualLimit, distance * 0.1)) result = [...best.ink.color, best.alpha, true];
        else if (distance < Math.max(70, noise * 5)) result = [0, 0, 0, 0];
        else result = [r, g, b, 1]; // A genuinely different ink is never erased.
      }
      if (cache.size < 300000) cache.set(key, result);
    }
    // Lettering inside an opaque black badge is artwork, not a mixture with
    // the outer cyan backing. Preserve its real neutral antialias shades.
    const neutralInterior = Math.max(r, g, b) - Math.min(r, g, b) < 14 && insideOpaqueArtwork(offset / 4);
    const opaqueInterior = !result[4] && neutralInterior;
    if (opaqueInterior) {
      const neutral = Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722);
      const ink = neutral < 32 ? 0 : neutral;
      result = [ink, ink, ink, 1];
    }
    const alpha = Math.round(sourceAlpha * result[3]);
    if (!alpha) continue;
    // JPEG ringing can overshoot the cyan backing toward white around black
    // letters. True white strokes support their own edges; isolated bright
    // fringes next to another ink do not become invented white artwork.
    if (!neutralInterior && result[0] === 255 && result[1] === 255 && result[2] === 255 && whiteRinging(offset / 4)) continue;
    output[offset] = result[0]; output[offset + 1] = result[1]; output[offset + 2] = result[2]; output[offset + 3] = alpha;
  }
  return { data: output, width, height, palette: palette.map(entry => [...entry.color]) };
}
