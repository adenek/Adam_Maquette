/** Source-image viewport math. Zoom is a percentage; positions are CSS pixels. */
const MIN_ZOOM = 10;
const MAX_ZOOM = 1600;
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function finite(value, label) {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be a finite number.`);
  return value;
}

function imageBounds(rect) {
  const left = finite(rect?.left, 'Image left');
  const top = finite(rect?.top, 'Image top');
  const width = finite(rect?.width, 'Image width');
  const height = finite(rect?.height, 'Image height');
  if (width <= 0 || height <= 0) throw new RangeError('Image dimensions must be greater than zero.');
  return { left, top, width, height };
}

/** Normalize pixel, line, and page wheel events before calculating smooth zoom. */
export function wheelZoom(currentZoom, deltaY, deltaMode = 0) {
  finite(currentZoom, 'Current zoom');
  finite(deltaY, 'Wheel distance');
  if (currentZoom <= 0) throw new RangeError('Current zoom must be greater than zero.');
  if (![0, 1, 2].includes(deltaMode)) throw new RangeError('Wheel delta mode must be pixels, lines, or pages.');
  const units = deltaMode === 1 ? 16 : deltaMode === 2 ? 800 : 1;
  const distance = clamp(deltaY * units, -400, 400);
  const nextZoom = clamp(currentZoom * Math.exp(-distance * 0.0015), MIN_ZOOM, MAX_ZOOM);
  return Math.round(nextZoom * 100) / 100;
}

/** Remember the source-relative point beneath the mouse before a zoom render. */
export function zoomAnchor(imageRect, point) {
  const rect = imageBounds(imageRect);
  const clientX = finite(point?.x, 'Pointer x');
  const clientY = finite(point?.y, 'Pointer y');
  return {
    u: clamp((clientX - rect.left) / rect.width, 0, 1),
    v: clamp((clientY - rect.top) / rect.height, 0, 1),
    clientX,
    clientY,
  };
}

/**
 * Add this displacement to scrollLeft/scrollTop after rendering the new zoom.
 * It cancels changes to both image scale and centering. The browser may clamp
 * scrolling at the outer edges of the available image.
 */
export function anchorScrollAdjustment(newImageRect, anchor) {
  const rect = imageBounds(newImageRect);
  const u = finite(anchor?.u, 'Horizontal image anchor');
  const v = finite(anchor?.v, 'Vertical image anchor');
  const clientX = finite(anchor?.clientX, 'Pointer x');
  const clientY = finite(anchor?.clientY, 'Pointer y');
  if (u < 0 || u > 1 || v < 0 || v > 1) throw new RangeError('Image anchors must be within the image.');
  return {
    x: rect.left + rect.width * u - clientX,
    y: rect.top + rect.height * v - clientY,
  };
}
