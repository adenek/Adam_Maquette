const EPSILON = 1e-8;

function finite(value, label, minimum, positive = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || (positive && value === minimum)) {
    throw new RangeError(`${label} must be ${positive ? 'greater than' : 'at least'} ${minimum}.`);
  }
  return value;
}

/**
 * Preserve the picture's calibrated positions on the page. Nothing is packed,
 * rotated, scaled, or moved to accommodate other decals or paper dimensions.
 * Additional copies repeat on separate pages at the same physical position.
 */
export function layoutAtSourcePositions(items, page, options = {}) {
  if (!Array.isArray(items)) throw new TypeError('Decals must be an array.');
  const pageWidth = finite(page?.width, 'Page width', 0, true);
  const pageHeight = finite(page?.height, 'Page height', 0, true);
  const mmPerPixel = finite(options.mmPerPixel, 'Reference millimetres per pixel', 0, true);
  const margin = finite(options.margin ?? 5, 'Page margin', 0);
  const reserveBottom = finite(options.reserveBottom ?? 16, 'Reserved bottom space', 0);
  const availableWidth = pageWidth - margin * 2;
  const availableHeight = pageHeight - margin * 2 - reserveBottom;
  if (availableWidth <= 0 || availableHeight <= 0) {
    throw new RangeError('Margins and the test-square space leave no printable area.');
  }

  let totalCopies = 0;
  const active = items.filter(item => item?.included !== false).map((item, index) => {
    if (!item || typeof item !== 'object') throw new TypeError('Each decal must be an object.');
    const width = finite(item.width, 'Decal width', 0, true);
    const height = finite(item.height, 'Decal height', 0, true);
    const sourceX = finite(item.box?.x, 'Source x position', 0);
    const sourceY = finite(item.box?.y, 'Source y position', 0);
    finite(item.box?.width, 'Source region width', 0, true);
    finite(item.box?.height, 'Source region height', 0, true);
    const quantity = item.quantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 500) {
      throw new RangeError('Decal copies must be a whole number between 1 and 500.');
    }
    if (quantity > 100) throw new RangeError('Use at most 100 copies of a decal; each copy repeats on a separate page.');
    totalCopies += quantity;
    if (totalCopies > 5000) throw new RangeError('Use at most 5,000 total included decal copies.');
    let x = margin + sourceX * mmPerPixel;
    let y = margin + sourceY * mmPerPixel;
    if (item.printPosition !== undefined && item.printPosition !== null) {
      x = finite(item.printPosition.x, 'Print x position', 0);
      y = finite(item.printPosition.y, 'Print y position', 0);
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError('The calibrated print position must be finite.');
    return { id: item.id ?? `item-${index + 1}`, x, y, width, height, quantity };
  });

  const placements = [];
  const unplaced = [];
  let pageCount = 0;
  let usedArea = 0;
  for (const item of active) {
    const fits = item.x >= margin - EPSILON && item.y >= margin - EPSILON
      && item.x + item.width <= pageWidth - margin + EPSILON
      && item.y + item.height <= pageHeight - margin - reserveBottom + EPSILON;
    for (let copyIndex = 0; copyIndex < item.quantity; copyIndex++) {
      const instance = {
        id: item.id, instanceId: `${item.id}-${copyIndex + 1}`, page: copyIndex,
        x: item.x, y: item.y, width: item.width, height: item.height, rotation: 0,
      };
      if (fits) placements.push(instance);
      else unplaced.push({ ...instance, reason: 'Outside the printable page at its current position. Move it manually or use a larger page.' });
    }
    if (fits) {
      pageCount = Math.max(pageCount, item.quantity);
      usedArea += item.width * item.height * item.quantity;
    }
  }
  return {
    placements, pageCount, unplaced,
    utilization: pageCount ? Math.min(1, usedArea / (availableWidth * availableHeight * pageCount)) : 0,
  };
}
