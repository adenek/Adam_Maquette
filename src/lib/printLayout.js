import { packItems } from './geometry.js';

const EPSILON = 1e-8;

function finite(value, label, minimum, positive = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || (positive && value === minimum)) {
    throw new RangeError(`${label} must be ${positive ? 'greater than' : 'at least'} ${minimum}.`);
  }
  return value;
}

// Return just the new positions, so packing is a single undoable edit.
export function packOverflow(layout, page, options = {}) {
  const overflow = layout.unplaced.map(copy => ({
    id: copy.id, instanceId: copy.instanceId,
    width: copy.rotation ? copy.height : copy.width,
    height: copy.rotation ? copy.width : copy.height,
  }));
  const packed = packItems(overflow, {
    width: page.width, height: page.height - (options.reserveBottom ?? 16),
  }, { ...options, fixedPlacements: layout.placements });
  if (packed.pageCount > 100) throw new RangeError('Packing would exceed 100 sheets. Reduce copies or use larger paper.');
  return packed.placements.slice(layout.placements.length);
}

export function applyPrintPositions(items, changes) {
  const positions = new Map(changes.map(({ instanceId, x, y, page, rotation }) => [
    instanceId, { x, y, page, rotation },
  ]));
  return items.map(item => {
    let updated = item;
    const quantity = item.quantity ?? 1;
    for (let i = 0; i < quantity; i++) {
      const position = positions.get(`${item.id}-${i + 1}`);
      if (!position) continue;
      if (quantity === 1) return { ...item, printPosition: position, copyPositions: undefined };
      if (updated === item) updated = { ...item, copyPositions: [...(item.copyPositions ?? [])] };
      updated.copyPositions[i] = position;
    }
    return updated;
  });
}

/**
 * Preserve calibrated positions unless the user has placed a decal or copy.
 * By default, copies repeat on separate pages at the same physical position.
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
    if (quantity > 100) throw new RangeError('Use at most 100 copies of a decal.');
    totalCopies += quantity;
    if (totalCopies > 5000) throw new RangeError('Use at most 5,000 total included decal copies.');
    let x = margin + sourceX * mmPerPixel;
    let y = margin + sourceY * mmPerPixel;
    if (item.printPosition !== undefined && item.printPosition !== null) {
      x = finite(item.printPosition.x, 'Print x position', 0);
      y = finite(item.printPosition.y, 'Print y position', 0);
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError('The calibrated print position must be finite.');
    return { id: item.id ?? `item-${index + 1}`, x, y, width, height, quantity,
      printPosition: item.printPosition, copyPositions: item.copyPositions };
  });

  const placements = [];
  const unplaced = [];
  let pageCount = 0;
  let usedArea = 0;
  for (const item of active) {
    for (let copyIndex = 0; copyIndex < item.quantity; copyIndex++) {
      const override = item.copyPositions?.[copyIndex];
      const x = override?.x ?? item.x;
      const y = override?.y ?? item.y;
      const rotation = override?.rotation ?? item.printPosition?.rotation ?? 0;
      const width = rotation ? item.height : item.width;
      const height = rotation ? item.width : item.height;
      const sheet = override?.page ?? ((item.printPosition?.page ?? 0) + copyIndex);
      if (sheet >= 100) throw new RangeError('Use at most 100 sheets. Reduce copies or reset the print position.');
      const instance = {
        id: item.id, instanceId: `${item.id}-${copyIndex + 1}`, page: sheet, x, y, width, height, rotation,
      };
      if (x >= margin - EPSILON && y >= margin - EPSILON
        && x + width <= pageWidth - margin + EPSILON && y + height <= pageHeight - margin - reserveBottom + EPSILON) {
        placements.push(instance);
        pageCount = Math.max(pageCount, sheet + 1);
        usedArea += width * height;
      } else {
        unplaced.push({ ...instance, reason: 'Outside the printable page at its current position. Move it manually or use a larger page.' });
      }
    }
  }
  return {
    placements, pageCount, unplaced,
    utilization: pageCount ? Math.min(1, usedArea / (availableWidth * availableHeight * pageCount)) : 0,
  };
}
