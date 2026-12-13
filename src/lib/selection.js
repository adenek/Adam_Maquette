// The last selected item is shown in the detail editor.
export function selectIds(previous, hits, { shiftKey, ctrlKey, metaKey } = {}) {
  const toggle = ctrlKey || metaKey;
  const selected = new Set(shiftKey || toggle ? previous : []);
  for (const id of hits) {
    if (toggle && selected.has(id)) selected.delete(id);
    else selected.add(id);
  }
  return [...selected];
}

export function boxSelection(items, start, end) {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.abs(start.x - end.x);
  const height = Math.abs(start.y - end.y);
  const hits = items.filter(item => {
    const p = item.box ?? item;
    return p.x <= x + width && p.x + p.width >= x && p.y <= y + height && p.y + p.height >= y;
  });
  return { rect: { x, y, width, height }, hits: hits.map(p => p.instanceId ?? p.id) };
}

// Constrain the entire selection with one translation to preserve the spacing.
export function moveCopies(copies, dx, dy, page, margin, reserve) {
  for (const p of copies) {
    dx = Math.max(margin - p.x, Math.min(dx, page.width - margin - p.width - p.x));
    dy = Math.max(margin - p.y, Math.min(dy, page.height - margin - reserve - p.height - p.y));
  }
  return copies.map(p => ({ ...p, x: p.x + dx, y: p.y + dy }));
}
