/** Crop geometry stays in original source pixels, independently of display zoom. */
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

export function normalizeCropBox(box, width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) {
    throw new RangeError('The crop must have valid source-pixel coordinates.');
  }
  const x = clamp(Math.round(box.x), 0, width - 1);
  const y = clamp(Math.round(box.y), 0, height - 1);
  return { x, y, width: clamp(Math.round(box.width), 1, width - x), height: clamp(Math.round(box.height), 1, height - y) };
}

export function updateCropDrag(operation, current, width, height) {
  const original = operation.box;
  if (![operation.start.x, operation.start.y, current.x, current.y].every(Number.isFinite)) {
    throw new RangeError('The crop pointer must have valid source-pixel coordinates.');
  }
  if (operation.kind === 'draw') {
    // Round endpoints, rather than a fractional span, to avoid a one-pixel
    // mismatch between the selected corners and the saved crop dimensions.
    const startX = clamp(Math.round(operation.start.x), 0, width);
    const startY = clamp(Math.round(operation.start.y), 0, height);
    const endX = clamp(Math.round(current.x), 0, width);
    const endY = clamp(Math.round(current.y), 0, height);
    return normalizeCropBox({ x: Math.min(startX, endX), y: Math.min(startY, endY), width: Math.abs(endX - startX), height: Math.abs(endY - startY) }, width, height);
  }
  const deltaX = current.x - operation.start.x;
  const deltaY = current.y - operation.start.y;
  if (operation.kind === 'move') {
    return normalizeCropBox({ ...original, x: clamp(original.x + deltaX, 0, width - original.width), y: clamp(original.y + deltaY, 0, height - original.height) }, width, height);
  }
  if (operation.kind !== 'resize' || !/^(?:n|ne|e|se|s|sw|w|nw)$/.test(operation.handle)) {
    throw new RangeError('Choose a valid crop operation or resize handle.');
  }
  let left = original.x; let top = original.y; let right = left + original.width; let bottom = top + original.height;
  if (operation.handle.includes('w')) left = Math.round(clamp(left + deltaX, 0, right - 1));
  if (operation.handle.includes('e')) right = Math.round(clamp(right + deltaX, left + 1, width));
  if (operation.handle.includes('n')) top = Math.round(clamp(top + deltaY, 0, bottom - 1));
  if (operation.handle.includes('s')) bottom = Math.round(clamp(bottom + deltaY, top + 1, height));
  return normalizeCropBox({ x: left, y: top, width: right - left, height: bottom - top }, width, height);
}
