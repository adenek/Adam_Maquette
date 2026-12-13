/**
 * Convert a measured reference rectangle into millimetres per source pixel.
 * The reference is measured in the original image, independently of preview zoom.
 */
export function calibrate(referenceBoxPx, knownMm, axis = 'width') {
  if (axis !== 'width' && axis !== 'height') {
    throw new RangeError('Choose the width or height of the reference area.');
  }
  const pixels = Number(referenceBoxPx?.[axis]);
  const millimetres = Number(knownMm);
  if (!Number.isFinite(pixels) || pixels <= 0) {
    throw new RangeError('The reference area must have a positive pixel dimension.');
  }
  if (!Number.isFinite(millimetres) || millimetres <= 0) {
    throw new RangeError('Enter a reference measurement greater than zero.');
  }
  return millimetres / pixels;
}

const EPSILON = 1e-8;

function positive(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new RangeError(`${name} must be greater than zero.`);
  }
  return number;
}

function nonnegative(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new RangeError(`${name} cannot be negative.`);
  }
  return number;
}

function contains(outer, inner) {
  return inner.x >= outer.x - EPSILON && inner.y >= outer.y - EPSILON
    && inner.x + inner.width <= outer.x + outer.width + EPSILON
    && inner.y + inner.height <= outer.y + outer.height + EPSILON;
}

function intersects(a, b) {
  return a.x < b.x + b.width - EPSILON && a.x + a.width > b.x + EPSILON
    && a.y < b.y + b.height - EPSILON && a.y + a.height > b.y + EPSILON;
}

// MaxRects free rectangles may overlap each other. Every occupied rectangle is
// removed from every free rectangle, so the resulting placements cannot overlap.
function occupy(page, used) {
  const next = [];
  for (const free of page.free) {
    if (!intersects(free, used)) {
      next.push(free);
      continue;
    }
    const right = free.x + free.width;
    const bottom = free.y + free.height;
    const usedRight = used.x + used.width;
    const usedBottom = used.y + used.height;
    if (used.x > free.x + EPSILON) {
      next.push({ x: free.x, y: free.y, width: used.x - free.x, height: free.height });
    }
    if (usedRight < right - EPSILON) {
      next.push({ x: usedRight, y: free.y, width: right - usedRight, height: free.height });
    }
    if (used.y > free.y + EPSILON) {
      next.push({ x: free.x, y: free.y, width: free.width, height: used.y - free.y });
    }
    if (usedBottom < bottom - EPSILON) {
      next.push({ x: free.x, y: usedBottom, width: free.width, height: bottom - usedBottom });
    }
  }
  page.free = next.filter((rectangle, index) => !next.some((other, otherIndex) => (
    index !== otherIndex && contains(other, rectangle)
      && (!contains(rectangle, other) || otherIndex < index)
  )));
}

function isBetter(score, existing) {
  if (!existing) return true;
  for (let index = 0; index < score.length; index += 1) {
    if (score[index] < existing[index] - EPSILON) return true;
    if (score[index] > existing[index] + EPSILON) return false;
  }
  return false;
}

function bestFit(pages, item, gap, allowRotation) {
  let best = null;
  const orientations = [{ width: item.width, height: item.height, rotation: 0 }];
  if (allowRotation && Math.abs(item.width - item.height) > EPSILON) {
    orientations.push({ width: item.height, height: item.width, rotation: 90 });
  }
  pages.forEach((page, pageIndex) => {
    page.free.forEach((free) => {
      orientations.forEach((orientation) => {
        const paddedWidth = orientation.width + gap;
        const paddedHeight = orientation.height + gap;
        if (paddedWidth > free.width + EPSILON || paddedHeight > free.height + EPSILON) return;
        const remainingWidth = Math.max(0, free.width - paddedWidth);
        const remainingHeight = Math.max(0, free.height - paddedHeight);
        const score = [
          Math.min(remainingWidth, remainingHeight),
          Math.max(remainingWidth, remainingHeight),
          pageIndex, free.y, free.x, orientation.rotation,
        ];
        if (isBetter(score, best?.score)) {
          best = {
            ...orientation, pageIndex, x: free.x, y: free.y,
            paddedWidth, paddedHeight, score,
          };
        }
      });
    });
  });
  return best;
}

/**
 * Pack complete decal footprints without changing their physical dimensions.
 *
 * @param {Array<{id: string, width: number, height: number, quantity?: number}>} items
 * @param {{width: number, height: number}} pageSize All dimensions are millimetres.
 * @param {{margin?: number, gap?: number, allowRotation?: boolean, fixedPlacements?: Array}} options
 * @returns {{placements: Array, pageCount: number, unplaced: Array, utilization: number}}
 *
 * Placement page indexes are zero-based. Its width and height describe the
 * final footprint, including any 90-degree rotation; x/y are its top-left.
 * Utilization is a 0..1 fraction of the printable area on the used pages.
 * An item that is too large is returned in unplaced and never shrunk.
 */
export function packItems(items, pageSize, options = {}) {
  if (!Array.isArray(items)) throw new TypeError('Items must be an array.');
  const pageWidth = positive(pageSize?.width, 'Page width');
  const pageHeight = positive(pageSize?.height, 'Page height');
  const margin = nonnegative(options.margin ?? 5, 'Page margin');
  const gap = nonnegative(options.gap ?? 2, 'Decal gap');
  const allowRotation = options.allowRotation === true;
  const availableWidth = pageWidth - margin * 2;
  const availableHeight = pageHeight - margin * 2;
  if (availableWidth <= 0 || availableHeight <= 0) {
    throw new RangeError('Margins leave no printable area on the page.');
  }

  const instances = items.flatMap((item, itemIndex) => {
    const width = positive(item.width, 'Decal width');
    const height = positive(item.height, 'Decal height');
    const quantity = Number(item.quantity ?? 1);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new RangeError('Decal quantity must be a positive whole number.');
    }
    if (quantity > 10000) throw new RangeError('Use at most 10,000 copies of a decal.');
    const id = item.id ?? `item-${itemIndex + 1}`;
    return Array.from({ length: quantity }, (_, copyIndex) => ({
      id, instanceId: quantity === 1 && item.instanceId != null ? item.instanceId : `${id}-${copyIndex + 1}`,
      width, height, itemIndex, copyIndex,
    }));
  });
  instances.sort((a, b) => (
    b.width * b.height - a.width * a.height
      || Math.max(b.width, b.height) - Math.max(a.width, a.height)
      || a.itemIndex - b.itemIndex || a.copyIndex - b.copyIndex
  ));

  // The trailing gap can extend past the page edge, so a decal can end at the margin.
  const newPage = () => ({ free: [{ x: 0, y: 0, width: availableWidth + gap, height: availableHeight + gap }] });
  const pages = [];
  const placements = [...(options.fixedPlacements ?? [])];
  const unplaced = [];
  let usedArea = 0;
  // Fixed placements are already checked against the margins by the source layout.
  // Reserve their footprints in the same margin-relative coordinates as bestFit.
  for (const fixed of placements) {
    if (!Number.isSafeInteger(fixed.page) || fixed.page < 0 || fixed.page >= 100) throw new RangeError('Choose a sheet between 1 and 100.');
    while (pages.length <= fixed.page) pages.push(newPage());
    occupy(pages[fixed.page], {
      x: fixed.x - margin, y: fixed.y - margin, width: fixed.width + gap, height: fixed.height + gap,
    });
    usedArea += fixed.width * fixed.height;
  }
  for (const item of instances) {
    const fitsNormally = item.width <= availableWidth + EPSILON
      && item.height <= availableHeight + EPSILON;
    const fitsRotated = allowRotation && item.height <= availableWidth + EPSILON
      && item.width <= availableHeight + EPSILON;
    if (!fitsNormally && !fitsRotated) {
      unplaced.push({
        id: item.id, instanceId: item.instanceId, width: item.width, height: item.height,
        reason: 'Too large for the printable area.',
      });
      continue;
    }
    let fit = bestFit(pages, item, gap, allowRotation);
    if (!fit) {
      pages.push(newPage());
      fit = bestFit(pages, item, gap, allowRotation);
    }
    occupy(pages[fit.pageIndex], {
      x: fit.x, y: fit.y, width: fit.paddedWidth, height: fit.paddedHeight,
    });
    placements.push({
      id: item.id, instanceId: item.instanceId, page: fit.pageIndex,
      x: fit.x + margin, y: fit.y + margin,
      width: fit.width, height: fit.height, rotation: fit.rotation,
    });
    usedArea += item.width * item.height;
  }
  return {
    placements, pageCount: pages.length, unplaced,
    utilization: pages.length ? Math.min(1, usedArea / (availableWidth * availableHeight * pages.length)) : 0,
  };
}
