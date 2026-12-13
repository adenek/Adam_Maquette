/** Non-destructive OCR preparation; original artwork never enters this working copy. */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const luma = (data, offset) => data[offset] * 0.2126 + data[offset + 1] * 0.7152 + data[offset + 2] * 0.0722;

function imageData(input) {
  if (!input || !Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width < 1 || input.height < 1
    || input.width * input.height > 24000000 || !input.data || input.data.length !== input.width * input.height * 4) {
    throw new RangeError('Provide an RGBA image under 24 megapixels.');
  }
  return input;
}

function histogramOf(data) {
  const histogram = new Uint32Array(256);
  for (let offset = 0; offset < data.length; offset += 4) histogram[data[offset]]++;
  return histogram;
}

function quantile(histogram, target) {
  let total = 0;
  for (let value = 0; value < 256; value++) {
    total += histogram[value];
    if (total >= Math.max(0.000001, target)) return value;
  }
  return 255;
}

/**
 * Composite onto white for OCR, preserving tiny disconnected marks and counters.
 * Enhancement only smooths low-contrast, non-extreme flat pixels; no median,
 * erosion, dilation, resampling, or source-colour edits are performed here.
 */
export function prepareOcrImage(raw, { enhance = true } = {}) {
  const { data: source, width, height } = imageData(raw);
  if (typeof enhance !== 'boolean') throw new RangeError('OCR enhancement must be true or false.');
  const data = new Uint8ClampedArray(source.length);
  let weight = 0; let lumaSum = 0; let dark = 0;
  for (let offset = 0; offset < source.length; offset += 4) {
    const alpha = source[offset + 3] / 255;
    const light = luma(source, offset);
    weight += alpha; lumaSum += alpha * light;
    if (light < 120) dark += alpha;
  }
  // White-only decals need dark OCR ink on white; mixed warning badges keep
  // their relative light/dark artwork so enclosed white lettering survives.
  const whiteOnly = weight > 0 && lumaSum / weight > 180 && dark / weight < 0.05 && weight < width * height * 0.9;
  for (let offset = 0; offset < source.length; offset += 4) {
    const alpha = source[offset + 3] / 255;
    const value = Math.round((whiteOnly ? 0 : luma(source, offset)) * alpha + 255 * (1 - alpha));
    data[offset] = data[offset + 1] = data[offset + 2] = value; data[offset + 3] = 255;
  }
  let changedPixels = 0;
  if (enhance && width > 2 && height > 2) {
    const original = new Uint8ClampedArray(data);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const offset = (y * width + x) * 4;
      const center = original[offset];
      const neighbors = [original[offset - 4], original[offset + 4], original[offset - width * 4], original[offset + width * 4]];
      const min = Math.min(...neighbors); const max = Math.max(...neighbors);
      // Local extrema can be real one-pixel dots or holes. Strong edges and
      // semitransparent silhouettes also keep their exact OCR coverage.
      if (center <= min || center >= max || Math.max(max, center) - Math.min(min, center) > 12 || source[offset + 3] < 250) continue;
      const value = Math.round((center * 4 + neighbors.reduce((sum, neighbor) => sum + neighbor, 0)) / 8);
      if (value !== center) changedPixels++;
      data[offset] = data[offset + 1] = data[offset + 2] = value;
    }
  }
  const histogram = histogramOf(data);
  const count = width * height;
  let nonWhite = 0;
  for (let value = 0; value < 245; value++) nonWhite += histogram[value];
  const low = nonWhite ? quantile(histogram, Math.min(nonWhite * 0.1, count * 0.005)) : 0;
  const high = quantile(histogram, count * 0.995);
  // A nearly uniform noisy backing is not text evidence. Do not amplify a
  // handful of JPEG levels into high-contrast shapes.
  const gain = enhance && high - low >= 24 ? Math.min(6, 255 / (high - low)) : 1;
  if (enhance && (gain > 1 || high < 255 && high - low >= 24)) {
    for (let offset = 0; offset < data.length; offset += 4) {
      const value = clamp(Math.round(255 + (data[offset] - high) * gain), 0, 255);
      data[offset] = data[offset + 1] = data[offset + 2] = value;
    }
  }
  return { data, width, height, metadata: { enhanced: enhance, whiteOnly, visibleWeight: weight, low, high, gain, denoisedPixels: changedPixels } };
}

/** Robust two-class threshold for a retry; plateau midpoints avoid a zero cutoff. */
export function otsuThreshold(raw) {
  const { data, width, height } = imageData(raw);
  const histogram = histogramOf(data);
  const count = width * height;
  let total = 0;
  for (let value = 0; value < 256; value++) total += value * histogram[value];
  let leftWeight = 0; let leftSum = 0; let bestScore = -1; let first = 128; let last = 128;
  for (let value = 0; value < 255; value++) {
    leftWeight += histogram[value]; leftSum += value * histogram[value];
    const rightWeight = count - leftWeight;
    if (!leftWeight || !rightWeight) continue;
    const difference = leftSum / leftWeight - (total - leftSum) / rightWeight;
    const score = leftWeight * rightWeight * difference * difference;
    if (score > bestScore + Math.max(0.000001, bestScore * 0.000000001)) { bestScore = score; first = last = value; }
    else if (Math.abs(score - bestScore) <= Math.max(0.000001, bestScore * 0.000000001)) last = value;
  }
  return clamp(Math.round((first + last) / 2), 16, 240);
}

export function thresholdOcrImage(raw, { threshold = otsuThreshold(raw) } = {}) {
  const { data: source, width, height } = imageData(raw);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 255) throw new RangeError('OCR threshold must be between 0 and 255.');
  const data = new Uint8ClampedArray(source.length);
  for (let offset = 0; offset < source.length; offset += 4) {
    const value = source[offset] <= threshold ? 0 : 255;
    data[offset] = data[offset + 1] = data[offset + 2] = value; data[offset + 3] = 255;
  }
  return { data, width, height };
}
