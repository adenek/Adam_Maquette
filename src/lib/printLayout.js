import { bounds, intersects, packItems, packZone, spacingProblem } from './geometry.js';

const EPSILON = 1e-8;

// Keep the selection together. Prefer a nearby spot before packing into free space.
export function placePaste(copies, visible, pageIndex, pageCount, { width, height, margin, gap, testSquare }) {
  const box = bounds(copies);
  const paper = { width, height: height - (testSquare ? 16 : 0) };
  const candidates = [
    box, { ...box, x: box.x + box.width + gap }, { ...box, y: box.y + box.height + gap },
    { ...box, x: box.x - box.width - gap }, { ...box, y: box.y - box.height - gap },
  ];
  let spot = candidates.find(p => p.x >= margin && p.y >= margin
    && p.x + p.width <= width - margin && p.y + p.height <= paper.height - margin
    && !visible.some(other => intersects(p, other, gap)));
  if (!spot) {
    const fixedPlacements = visible.map(p => ({ ...p, page: 0 }));
    const packed = packItems([box], paper, { margin, gap, fixedPlacements });
    if (packed.unplaced.length) throw new RangeError('The copied selection does not fit on this paper.');
    spot = packed.placements.at(-1);
    if (spot.page) pageIndex = pageCount;
  }
  if (pageIndex >= 100) throw new RangeError('Use at most 100 sheets.');
  return copies.map(p => ({ ...p, page: pageIndex, x: spot.x + (p.x - box.x), y: spot.y + (p.y - box.y) }));
}

export function appendPrintCopies(items, pasted) {
  const counts = new Map(items.map(item => [item.id, item.included === false ? 0 : item.quantity ?? 1]));
  const changes = pasted.map(p => {
    if (!counts.has(p.id)) throw new Error('The copied decal is no longer available.');
    const quantity = counts.get(p.id) + 1;
    if (quantity > 100) throw new RangeError('Use at most 100 copies of a decal.');
    counts.set(p.id, quantity);
    return { ...p, instanceId: `${p.id}-${quantity}` };
  });
  if ([...counts.values()].reduce((sum, n) => sum + n, 0) > 5000) {
    throw new RangeError('Use at most 5,000 total included decal copies.');
  }
  const updated = items.map(item => {
    const quantity = counts.get(item.id);
    if (!quantity || (item.included !== false && quantity === item.quantity)) return item;
    return { ...item, included: true, quantity, copyPositions: item.included === false ? undefined : item.copyPositions };
  });
  return { items: applyPrintPositions(updated, changes), selection: changes.map(p => p.instanceId) };
}

export function removePrintCopies(items, layout, selected) {
  const removed = new Set(selected.map(p => p.instanceId));
  const remaining = new Map();
  for (const p of [...layout.placements, ...layout.unplaced]) {
    if (!removed.has(p.instanceId)) remaining.set(p.instanceId, p);
  }
  // Close the gap only if the selection emptied the current sheet.
  const sheet = selected[0].page;
  const closeSheet = ![...remaining.values()].some(p => p.page === sheet);
  const changes = [];
  const updated = items.map(item => {
    if (item.included === false) return item;
    let quantity = 0;
    for (let i = 1; i <= (item.quantity ?? 1); i++) {
      const instanceId = `${item.id}-${i}`;
      if (removed.has(instanceId)) continue;
      quantity++;
      const p = remaining.get(instanceId);
      if (!p) continue;
      const page = closeSheet && p.page > sheet ? p.page - 1 : p.page;
      if (quantity !== i || page !== p.page) changes.push({ ...p, page, instanceId: `${item.id}-${quantity}` });
    }
    if (quantity === (item.quantity ?? 1)) return item;
    if (!quantity) return { ...item, included: false };
    return { ...item, quantity, copyPositions: item.copyPositions?.slice(0, quantity) };
  });
  return applyPrintPositions(updated, changes);
}

function finite(value, label, minimum, positive = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || (positive && value === minimum)) {
    throw new RangeError(`${label} must be ${positive ? 'greater than' : 'at least'} ${minimum}.`);
  }
  return value;
}

// Return just the new positions, so packing is a single undoable edit.
function packCopies(copies, fixedPlacements, page, options) {
  const items = copies.map(copy => ({
    id: copy.id, instanceId: copy.instanceId,
    width: copy.rotation ? copy.height : copy.width,
    height: copy.rotation ? copy.width : copy.height,
  }));
  const packed = packItems(items, {
    width: page.width, height: page.height - (options.reserveBottom ?? 16),
  }, { ...options, fixedPlacements });
  if (packed.pageCount > 100) throw new RangeError('Packing would exceed 100 sheets. Reduce copies or use larger paper.');
  const problem = !options.freePlacement && spacingProblem(packed.placements, options.gap ?? 2);
  if (problem) throw new RangeError(problem + ' Use Repack all.');
  return packed.placements.slice(fixedPlacements.length);
}

export function packOverflow(layout, page, options = {}) {
  return packCopies(layout.unplaced, layout.placements, page, options);
}

export function repackSelection(visible, selected, page, options = {}) {
  const moving = visible.filter(p => selected.has(p.instanceId));
  const fixed = visible.filter(p => !selected.has(p.instanceId));
  const rotations = new Map(moving.map(p => [p.instanceId, p.rotation ?? 0]));
  const packed = packZone(moving, fixed, page, { reserveBottom: 16, ...options });
  return packed.map(p => ({ ...p, rotation: (rotations.get(p.instanceId) + p.rotation) % 180 }));
}

export function repackAll(layout, page, options = {}) {
  const copies = [...layout.placements, ...layout.unplaced];
  const changes = packCopies(copies, [], page, options);
  // A skipped copy could overlap the new layout at its previous position.
  if (changes.length !== copies.length) {
    throw new RangeError('Some decals cannot fit. Check paper size, margins and rotation. Positions are unchanged.');
  }
  return changes;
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
 * Preserve calibrated positions unless the user has placed a decal or copy
 * or enabled automatic packing.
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

  // Use native dimensions and stable source order on each automatic pass.
  // Previously rotated or positioned copies must not influence the next fit.
  if (options.autoRepack) {
    const packed = packItems(active, { width: pageWidth, height: pageHeight - reserveBottom }, {
      margin, gap: options.gap, allowRotation: options.allowRotation,
    });
    if (packed.pageCount > 100) throw new RangeError('Packing would exceed 100 sheets. Reduce copies or use larger paper.');
    if (!packed.unplaced.length) {
      const conflict = spacingProblem(packed.placements, options.gap ?? 2);
      if (conflict) throw new RangeError(conflict);
      return packed;
    }
    // Keep every copy at its previous position if a full repack fails.
    const previous = layoutAtSourcePositions(items, page, { ...options, autoRepack: false });
    return { ...previous, error: 'Some decals cannot fit. Check paper size, margins and rotation.' };
  }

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
  const conflict = spacingProblem(placements, options.gap);
  return {
    placements, pageCount, unplaced,
    ...(conflict && (options.freePlacement ? { warning: conflict } : { error: conflict + ' Use Repack all or adjust the positions.' })),
    utilization: pageCount ? Math.min(1, usedArea / (availableWidth * availableHeight * pageCount)) : 0,
  };
}
