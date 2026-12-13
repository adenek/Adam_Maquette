import { bounds, defaultPacking, packItems, packZone, spacingProblem } from './geometry.js';
export { bounds, intersects } from './geometry.js';

export const uid = () => crypto.randomUUID();
export const defaults = { width: 210, height: 297, testSquare: true, ...defaultPacking };
const eps = 0.00001;
const bottom = settings => settings.height - settings.margin - (settings.testSquare ? 16 : 0);

export function validBox(box, page) {
  return box && [box.x, box.y, box.width, box.height].every(Number.isFinite)
    && box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0
    && box.x + box.width <= page.width + 0.001 && box.y + box.height <= page.height + 0.001;
}

export function layoutProblem(copies, settings) {
  const { width, margin, gap } = settings;
  if (width <= 2 * margin || bottom(settings) <= margin) return 'Reduce the margin or use larger paper.';
  if (copies.length > 2000) return 'Use up to 2,000 printed copies.';
  for (const p of copies) {
    if (p.page >= 100) return 'Use up to 100 sheets.';
    if (p.x < margin - eps || p.y < margin - eps || p.x + p.width > width - margin + eps
        || p.y + p.height > bottom(settings) + eps) return 'A decal is outside the printable area on sheet ' + (p.page + 1) + '.';
  }
  return settings.freePlacement ? '' : spacingProblem(copies, gap);
}

export function groups(copies) {
  const result = new Map();
  for (const p of copies) {
    const key = p.group ?? p.id;
    if (!result.has(key)) result.set(key, []);
    result.get(key).push(p);
  }
  return result;
}

export function rotateGroup(items) {
  const box = bounds(items);
  return items.map(p => ({ ...p, x: box.x + box.height - (p.y - box.y) - p.height,
    y: box.y + p.x - box.x, width: p.height, height: p.width, turn: (p.turn + 1) % 4 }));
}

// A group occupies one rectangle. Moving or rotating it never changes the
// relative positions of its members. Existing locked copies reserve their space.
function partitionGroups(copies, settings, only) {
  if (copies.length > 2000) throw new Error('Use up to 2,000 printed copies.');
  const fixedPlacements = [];
  const moving = new Map();
  for (const [id, members] of groups(copies)) {
    if (members.some(p => p.locked || (only && !only.has(p.id)))) fixedPlacements.push(...members);
    else {
      if (!settings.freePlacement && members.length > 1 && spacingProblem(members, settings.gap)) {
        throw new Error('Decals inside a group need more space. Ungroup them or reduce the cutting gap.');
      }
      moving.set(id, members);
    }
  }
  const boxes = Array.from(moving, ([id, members]) => ({ id, page: members[0].page, ...bounds(members) }));
  return { moving, boxes, fixedPlacements };
}

function placeGroups(copies, moving, placements) {
  const results = new Map();
  for (const placement of placements) {
    const members = moving.get(placement.id);
    const origin = bounds(members);
    for (const p of placement.rotation ? rotateGroup(members) : members) {
      results.set(p.id, { ...p, x: placement.x + (p.x - origin.x), y: placement.y + (p.y - origin.y), page: placement.page });
    }
  }
  return copies.map(p => results.get(p.id) ?? p);
}

export function arrangeSelection(copies, settings, selected, sheet) {
  const visible = copies.filter(p => p.page === sheet);
  const { moving, boxes, fixedPlacements } = partitionGroups(visible, settings, selected);
  const packed = packZone(boxes, fixedPlacements, settings, { ...settings, reserveBottom: settings.testSquare ? 16 : 0 });
  return placeGroups(copies, moving, packed);
}

export function arrange(copies, settings, only) {
  const { moving, boxes, fixedPlacements } = partitionGroups(copies, settings, only);
  const problem = layoutProblem(fixedPlacements, settings);
  if (problem) throw new Error(problem + ' Move or unlock fixed decals first.');
  const packed = packItems(boxes, { width: settings.width, height: bottom(settings) + settings.margin }, { ...settings, fixedPlacements });
  if (packed.unplaced.length) throw new Error('A decal or group is too large. Try larger paper, smaller margins or ungrouping.');
  const next = placeGroups(copies, moving, packed.placements.slice(fixedPlacements.length));
  const warning = layoutProblem(next, settings);
  if (warning) throw new Error(warning);
  return next;
}

export function newCopies(regions, startSheet, preserve) {
  const pages = new Map();
  return regions.map(r => {
    if (!pages.has(r.pageId)) pages.set(r.pageId, { page: startSheet + pages.size, group: uid() });
    return { id: uid(), regionId: r.id, ...r.box, turn: 0, page: 0, ...(preserve ? pages.get(r.pageId) : {}) };
  });
}

export function duplicate(copies) {
  const groupIds = new Map();
  return copies.map(p => {
    if (p.group && !groupIds.has(p.group)) groupIds.set(p.group, uid());
    return { ...p, id: uid(), locked: false, group: groupIds.get(p.group) };
  });
}

// Set the total for each chosen source, retaining existing placements first.
export function setQuantities(copies, regions, quantity, settings) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new Error('Use 1 to 100 copies.');
  const left = new Map(regions.map(r => [r.id, quantity]));
  const keep = copies.filter(p => {
    if (!left.has(p.regionId)) return true;
    const count = left.get(p.regionId);
    if (!count && (p.locked || p.group)) throw new Error('Unlock or ungroup the extra copies before reducing the total.');
    if (count) left.set(p.regionId, count - 1);
    return count > 0;
  });
  if (keep.length + Array.from(left.values()).reduce((a, b) => a + b, 0) > 2000) throw new Error('Use up to 2,000 printed copies.');
  const extra = newCopies(regions.flatMap(r => Array(left.get(r.id)).fill(r)), 0, false);
  return arrange([...keep, ...extra], settings, settings.autoRepack ? undefined : new Set(extra.map(p => p.id)));
}

export function compactSheets(copies) {
  const pages = [...new Set(copies.map(p => p.page))].sort((a, b) => a - b);
  const indices = new Map(pages.map((page, i) => [page, i]));
  return copies.map(p => p.page === indices.get(p.page) ? p : { ...p, page: indices.get(p.page) });
}

export function validateComposition(raw, pages) {
  const fail = () => { throw new Error('Invalid PDF composition. Choose a file saved by PDF Composer.'); };
  if (raw?.version !== 1 || !Array.isArray(raw.regions) || !Array.isArray(raw.copies)
    || raw.regions.length > 5000 || raw.copies.length > 2000) fail();
  const settings = {};
  for (const [key, value] of Object.entries(defaults)) {
    // Older compositions were arranged manually.
    if ((key === 'autoRepack' || key === 'freePlacement') && raw.settings?.[key] === undefined) {
      settings[key] = false;
      continue;
    }
    const input = raw.settings?.[key];
    const dimension = key === 'width' || key === 'height';
    if (typeof value === 'boolean' ? typeof input !== 'boolean'
      : !Number.isFinite(input) || input < (dimension ? 30 : 0) || input > (dimension ? 2000 : 100)) fail();
    settings[key] = input;
  }
  if (settings.freePlacement) settings.autoRepack = false;
  const ids = new Set();
  function checkId(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id) || ids.has(id)) fail();
    ids.add(id);
  }
  const sources = new Map(pages.map(page => [page.id, page]));
  const regions = raw.regions.map(r => {
    checkId(r?.id);
    if (!sources.has(r.pageId) || !validBox(r.box, sources.get(r.pageId))) fail();
    const { x, y, width, height } = r.box;
    return { id: r.id, pageId: r.pageId, box: { x, y, width, height } };
  });
  const boxes = new Map(regions.map(r => [r.id, r.box]));
  const copies = raw.copies.map(p => {
    checkId(p?.id);
    const box = boxes.get(p.regionId);
    if (!box || ![0, 1, 2, 3].includes(p.turn) || !Number.isInteger(p.page) || p.page < 0 || p.page >= 100
      || ![p.x, p.y].every(n => Number.isFinite(n) && n >= -eps && n <= 2000)
      || (p.group !== undefined && (typeof p.group !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(p.group)))) fail();
    return { id: p.id, regionId: p.regionId, x: p.x, y: p.y, page: p.page, turn: p.turn,
      width: p.turn % 2 ? box.height : box.width, height: p.turn % 2 ? box.width : box.height,
      group: p.group, locked: p.locked === true };
  });
  for (const members of groups(copies).values()) {
    if (members.some(p => p.group && ids.has(p.group) || p.page !== members[0].page || p.locked !== members[0].locked)) fail();
  }
  return { regions, copies, settings };
}
