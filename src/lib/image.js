/** Browser-only image operations. All coordinates are source-image pixels. */
import { estimateBackground } from './matting.js';
import { MAX_REFERENCE_EDGE, MAX_REFERENCE_URL } from './references.js';

export function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('This image could not be opened. Try a PNG, JPEG, or WebP file.'));
    image.src = source;
  });
}

export function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The image file could not be read.'));
    reader.onabort = () => reject(new Error('Reading the image was cancelled.'));
    reader.readAsDataURL(file);
  });
}

function dimensions(image) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!(width > 0 && height > 0)) throw new Error('Wait for the image to finish loading.');
  return { width, height };
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Your browser could not create an image canvas.');
  return { canvas, context };
}

export async function openImageFile(file) {
  if (!/^image\/(png|jpeg|webp|bmp)$/.test(file.type)) throw new Error('Choose a PNG, JPG, WebP or BMP image.');
  if (file.size > 25 * 1024 * 1024) throw new Error('Choose an image smaller than 25 MB.');
  const url = await readFile(file);
  const image = await loadImage(url);
  if (image.width * image.height > 24_000_000) throw new Error('Please use an image under 24 megapixels.');
  return { url, image };
}

export async function referenceImage(file) {
  const { image } = await openImageFile(file);
  // Keep fine lines and transparency lossless. Reduce noisy photographs further if needed.
  let scale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(image.width, image.height));
  while (true) {
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const { canvas, context } = canvasOf(width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    const url = canvas.toDataURL('image/png');
    if (!url.startsWith('data:image/png;base64,')) throw new Error('Could not prepare the reference image.');
    if (url.length <= MAX_REFERENCE_URL) return url;
    scale *= 0.9 * Math.sqrt(MAX_REFERENCE_URL / url.length);
  }
}

/** Transparent PNG artwork already has its own backing mask. */
export function hasTransparentBacking(image) {
  const { width, height } = dimensions(image);
  const points = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1], [Math.floor(width / 2), Math.floor(height / 2)]];
  const { context } = canvasOf(points.length, 1);
  points.forEach(([x, y], index) => context.drawImage(image, x, y, 1, 1, index, 0, 1, 1));
  const pixels = context.getImageData(0, 0, points.length, 1).data;
  return points.some((_, index) => pixels[index * 4 + 3] < 255);
}

function sourceBox(image, box) {
  const size = dimensions(image);
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) {
    throw new Error('Select a rectangular area inside the image.');
  }
  const x = Math.max(0, Math.min(size.width, Math.floor(box.x)));
  const y = Math.max(0, Math.min(size.height, Math.floor(box.y)));
  const right = Math.max(0, Math.min(size.width, Math.ceil(box.x + box.width)));
  const bottom = Math.max(0, Math.min(size.height, Math.ceil(box.y + box.height)));
  if (right <= x || bottom <= y) throw new Error('The selected area is empty.');
  return { x, y, width: right - x, height: bottom - y };
}

/** Crop at source resolution, preserving the original colour and alpha channels. */
export function cropImage(image, box) {
  const crop = sourceBox(image, box);
  const { canvas, context } = canvasOf(crop.width, crop.height);
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return { dataUrl: canvas.toDataURL('image/png'), width: crop.width, height: crop.height };
}

function combine(left, right) {
  return {
    x: Math.min(left.x, right.x), y: Math.min(left.y, right.y),
    right: Math.max(left.right, right.right), bottom: Math.max(left.bottom, right.bottom),
    area: left.area + right.area, members: left.members + right.members,
    largestHeight: Math.max(left.largestHeight, right.largestHeight),
  };
}

/**
 * Suggest groups of nearby components; the user reviews semantic grouping.
 * Detection is bounded to 1.8 MP and 300 proposals. Working boxes are converted
 * back to source coordinates, so calibration is independent of this downsample.
 */
export function detectRegions(image, settings = {}) {
  const source = dimensions(image);
  const scale = Math.min(1, 1800 / Math.max(source.width, source.height), Math.sqrt(1800000 / (source.width * source.height)));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const scaleX = width / source.width;
  const scaleY = height / source.height;
  const { context } = canvasOf(width, height);
  context.drawImage(image, 0, 0, width, height);
  const sourcePixels = context.getImageData(0, 0, width, height);
  // Contrast only determines candidate bounds. Never edit the source or the crop.
  const { data } = sourcePixels;
  const backing = hasTransparentBacking(image) ? null : estimateBackground(sourcePixels);
  const mask = new Uint8Array(width * height);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const offset = pixel * 4;
    if (data[offset + 3] < 40) continue;
    if (backing) {
      const distance = (data[offset] - backing[0]) ** 2 + (data[offset + 1] - backing[1]) ** 2
        + (data[offset + 2] - backing[2]) ** 2;
      if (distance <= 20 ** 2) continue;
    }
    mask[pixel] = 1;
  }

  const queue = new Int32Array(mask.length);
  const components = [];
  const minimumArea = Math.max(2, (Number(settings.minArea) || 3) * scaleX * scaleY);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    mask[start] = 0;
    queue[0] = start;
    let head = 0;
    let tail = 1;
    let left = start % width;
    let right = left;
    let top = Math.floor(start / width);
    let bottom = top;
    while (head < tail) {
      const pixel = queue[head++];
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++) {
        const neighborY = y + dy;
        if (neighborY < 0 || neighborY >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const neighborX = x + dx;
          if (neighborX < 0 || neighborX >= width || (!dx && !dy)) continue;
          const neighbor = neighborY * width + neighborX;
          if (!mask[neighbor]) continue;
          mask[neighbor] = 0;
          queue[tail++] = neighbor;
        }
      }
    }
    if (tail >= minimumArea && (right > left || bottom > top)) {
      components.push({ x: left, y: top, right: right + 1, bottom: bottom + 1, area: tail, members: 1, largestHeight: bottom - top + 1 });
    }
  }

  // Dense photo noise must not turn a background operation into unbounded work.
  const candidates = components.length > 5000 ? components.sort((a, b) => b.area - a.area).slice(0, 5000) : components;
  const parents = candidates.map((_, index) => index);
  const bounds = candidates.map((component) => ({ ...component }));
  const find = (index) => {
    let root = index;
    while (parents[root] !== root) root = parents[root];
    while (parents[index] !== index) { const next = parents[index]; parents[index] = root; index = next; }
    return root;
  };
  const distance = Math.max(0, Math.min(100, Number.isFinite(Number(settings.groupingDistance)) ? Number(settings.groupingDistance) : 8)) * scale;
  const cellSize = Math.max(8, Math.ceil(distance * 2));
  const grid = new Map();
  const keyOf = (x, y) => `${x},${y}`;

  candidates.forEach((current, index) => {
    const near = new Set();
    const minCellX = Math.floor((current.x - distance) / cellSize);
    const maxCellX = Math.floor((current.right + distance) / cellSize);
    const minCellY = Math.floor((current.y - distance) / cellSize);
    const maxCellY = Math.floor((current.bottom + distance) / cellSize);
    if ((maxCellX - minCellX + 1) * (maxCellY - minCellY + 1) < 1200) {
      for (let cy = minCellY; cy <= maxCellY; cy++) {
        for (let cx = minCellX; cx <= maxCellX; cx++) {
          for (const neighbor of grid.get(keyOf(cx, cy)) || []) near.add(neighbor);
        }
      }
    }
    for (const neighbor of near) {
      const other = candidates[neighbor];
      const overlapX = Math.min(current.right, other.right) - Math.max(current.x, other.x);
      const overlapY = Math.min(current.bottom, other.bottom) - Math.max(current.y, other.y);
      const gapX = Math.max(0, -overlapX);
      const gapY = Math.max(0, -overlapY);
      const minHeight = Math.min(current.bottom - current.y, other.bottom - other.y);
      const minWidth = Math.min(current.right - current.x, other.right - other.x);
      const horizontal = gapX <= distance && overlapY >= minHeight * 0.35;
      const vertical = gapY <= distance * 0.65 && overlapX >= minWidth * 0.6;
      if (!horizontal && !vertical) continue;
      const root = find(index);
      const otherRoot = find(neighbor);
      if (root === otherRoot) continue;
      const joined = combine(bounds[root], bounds[otherRoot]);
      // These limits stop chains of adjacent words/rows swallowing a whole sheet.
      const maxHeight = Math.max(28 * scale, distance * 4, joined.largestHeight * 2);
      if (joined.bottom - joined.y > maxHeight || joined.right - joined.x > Math.max(80 * scale, width * 0.62) || joined.members > 160) continue;
      parents[otherRoot] = root;
      bounds[root] = joined;
    }
    const leftCell = Math.floor(current.x / cellSize);
    const rightCell = Math.floor(current.right / cellSize);
    const topCell = Math.floor(current.y / cellSize);
    const bottomCell = Math.floor(current.bottom / cellSize);
    if ((rightCell - leftCell + 1) * (bottomCell - topCell + 1) < 1200) {
      for (let cy = topCell; cy <= bottomCell; cy++) {
        for (let cx = leftCell; cx <= rightCell; cx++) {
          const key = keyOf(cx, cy);
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(index);
        }
      }
    }
  });

  const grouped = candidates.map((_, index) => find(index) === index ? bounds[index] : null).filter(Boolean);
  const limit = Math.max(1, Math.min(300, Number(settings.maxRegions) || 300));
  const selected = grouped.length > limit ? grouped.sort((a, b) => b.area - a.area).slice(0, limit) : grouped;
  return selected.map((box) => {
    const x = Math.max(0, Math.floor(box.x / scaleX) - 1);
    const y = Math.max(0, Math.floor(box.y / scaleY) - 1);
    const right = Math.min(source.width, Math.ceil(box.right / scaleX) + 1);
    const bottom = Math.min(source.height, Math.ceil(box.bottom / scaleY) + 1);
    return { x, y, width: right - x, height: bottom - y };
  }).sort((a, b) => Math.floor(a.y / 8) - Math.floor(b.y / 8) || a.x - b.x);
}
