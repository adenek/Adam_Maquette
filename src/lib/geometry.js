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

export function intersects(a, b, gap = 0) {
  return a.x < b.x + b.width + gap - EPSILON && b.x < a.x + a.width + gap - EPSILON
    && a.y < b.y + b.height + gap - EPSILON && b.y < a.y + a.height + gap - EPSILON;
}

// Check final, rotated footprints independently of how the layout was created.
export function spacingProblem(placements, gap = 0) {
  const sorted = placements.toSorted((a, b) => a.page - b.page || a.y - b.y);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b.page !== a.page || b.y >= a.y + a.height + gap) break;
      if (intersects(a, b, gap)) return 'Decals overlap or need more cutting space on sheet ' + (a.page + 1) + '.';
    }
  }
  return '';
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

function bestFit(pages, item, gap, allowRotation, fillRows) {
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
        const score = fillRows ? [pageIndex, free.y + paddedHeight, free.x, orientation.rotation] : [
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
  const byArea = (a, b) => b.width * b.height - a.width * a.height;
  const bySide = (a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height);
  const byIndex = (a, b) => a.itemIndex - b.itemIndex || a.copyIndex - b.copyIndex;
  instances.sort((a, b) => byArea(a, b) || bySide(a, b) || byIndex(a, b));
  const run = fillRows => packPass(instances, options.fixedPlacements ?? [], availableWidth, availableHeight,
    margin, gap, allowRotation, fillRows);
  let best = run(false);
  // Long strips often get stranded by area-first packing. Try them first too,
  // preferring fewer sheets and then more uncut paper below the artwork.
  if (instances.length > 1 && instances.length <= 500 && !best.unplaced.length) {
    const score = result => {
      const heights = new Map();
      for (const p of result.placements) heights.set(p.page, Math.max(heights.get(p.page) ?? 0, p.y + p.height));
      return [heights.size, [...heights.values()].reduce((sum, h) => sum + h, 0), result.pageCount];
    };
    instances.sort((a, b) => bySide(a, b) || byArea(a, b) || byIndex(a, b));
    for (const fillRows of [false, true]) {
      const candidate = run(fillRows);
      if (isBetter(score(candidate), score(best))) best = candidate;
    }
  }
  return best;
}

function packPass(instances, fixedPlacements, availableWidth, availableHeight, margin, gap, allowRotation, fillRows) {
  // The trailing gap can extend past the page edge, so a decal can end at the margin.
  const newPage = () => ({ free: [{ x: 0, y: 0, width: availableWidth + gap, height: availableHeight + gap }] });
  const pages = [];
  const placements = [...fixedPlacements];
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
    let fit = bestFit(pages, item, gap, allowRotation, fillRows);
    if (!fit) {
      pages.push(newPage());
      fit = bestFit(pages, item, gap, allowRotation, fillRows);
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
