import { PDFDocument, PDFName, PDFString, rgb, pushGraphicsState, popGraphicsState, rectangle, clip,
  endPath, concatTransformationMatrix } from 'pdf-lib';
import { bounds, intersects, layoutProblem, validBox } from './composition.js';

export const pt = 72 / 25.4;

export function readBoundaries(info, page) {
  try {
    const data = info?.Custom;
    const boxes = JSON.parse(data?.get?.('DecalStudioRegions') ?? data?.DecalStudioRegions)[page.index];
    if (Array.isArray(boxes) && boxes.length <= 5000 && boxes.every(b => validBox(b, page))) {
      return boxes.map(({ x, y, width, height }) => ({ x, y, width, height }));
    }
  } catch { /* Older and third-party PDFs have no region map. */ }
  return null;
}

// Label connected occupied tiles, then merge overlapping envelopes (e.g.
// the centre of a ring). Preview pixels are used only to propose clip bounds.
export function detectArtwork({ data, width, height }, page, spacing = 0.8, mark = null) {
  const scaleX = page.width / width, scaleY = page.height / height;
  const tile = Math.max(1, Math.round(spacing / scaleX));
  const cols = Math.ceil(width / tile), rows = Math.ceil(height / tile);
  const grid = new Uint8Array(cols * rows);
  let transparent = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) { transparent = true; break; }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (!data[i + 3] || (!transparent && Math.min(data[i], data[i + 1], data[i + 2]) >= 248)) continue;
      if (mark && x * scaleX >= mark.x && x * scaleX <= mark.x + mark.width
        && y * scaleY >= mark.y && y * scaleY <= mark.y + mark.height) continue;
      grid[Math.floor(y / tile) * cols + Math.floor(x / tile)] = 1;
    }
  }
  const boxes = [];
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i]) continue;
    const queue = [i];
    grid[i] = 0;
    let left = cols, top = rows, right = 0, bottom = 0;
    while (queue.length) {
      const n = queue.pop(), col = n % cols, row = Math.floor(n / cols);
      left = Math.min(left, col); right = Math.max(right, col + 1);
      top = Math.min(top, row); bottom = Math.max(bottom, row + 1);
      for (let a = Math.max(0, row - 1); a <= Math.min(rows - 1, row + 1); a++) {
        for (let b = Math.max(0, col - 1); b <= Math.min(cols - 1, col + 1); b++) {
          const index = a * cols + b;
          if (grid[index]) { grid[index] = 0; queue.push(index); }
        }
      }
    }
    const x = left * tile * scaleX, y = top * tile * scaleY;
    let box = { x, y, width: Math.min(page.width, right * tile * scaleX) - x,
      height: Math.min(page.height, bottom * tile * scaleY) - y };
    for (let j = boxes.length - 1; j >= 0; j--) {
      if (intersects(box, boxes[j])) {
        box = bounds([box, ...boxes.splice(j, 1)]);
        j = boxes.length;
      }
    }
    boxes.push(box);
    // Extremely noisy scans are best selected manually.
    if (boxes.length > 500) return [];
  }
  return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
}

function drawCrop(sheet, source, form, box, copy, height) {
  const x = copy.x * pt, y = (height - copy.y - copy.height) * pt;
  const w = copy.width * pt, h = copy.height * pt;
  const matrix = [
    [1, 0, 0, 1, x, y], [0, -1, 1, 0, x, y + h],
    [-1, 0, 0, -1, x + w, y + h], [0, 1, -1, 0, x + w, y],
  ][copy.turn];
  sheet.pushOperators(pushGraphicsState(), rectangle(x, y, w, h), clip(), endPath(), concatTransformationMatrix(...matrix));
  sheet.drawPage(form, { x: -box.x * pt, y: (box.y + box.height - source.height) * pt, xScale: 1, yScale: 1 });
  sheet.pushOperators(popGraphicsState());
}

export async function composePdf({ files, pages, regions, copies, settings }) {
  const problem = layoutProblem(copies, settings);
  if (problem || !copies.length) throw new Error(problem || 'Add decals to the print sheet first.');
  const output = await PDFDocument.create();
  output.setTitle('Decal Studio - print at 100%');
  const docs = new Map(), forms = new Map();
  const sources = new Map(pages.map(page => [page.id, page]));
  const decals = new Map(regions.map(region => [region.id, region]));
  const maps = [];
  for (const index of [...new Set(copies.map(p => p.page))].sort((a, b) => a - b)) {
    const { width, height, margin, testSquare } = settings;
    const sheet = output.addPage([width * pt, height * pt]);
    const placed = copies.filter(p => p.page === index);
    maps.push(placed.map(({ x, y, width, height }) => ({ x, y, width, height })));
    for (const copy of placed) {
      const region = decals.get(copy.regionId);
      const source = sources.get(region.pageId);
      if (!forms.has(source.id)) {
        const { fileId, viewBox, transform } = source;
        if (!docs.has(fileId)) docs.set(fileId, await PDFDocument.load(files.find(f => f.id === fileId).bytes));
        const [left, bottom, right, top] = viewBox;
        // PDF.js maps original user space (including /Rotate, /UserUnit and
        // CropBox offsets) to top-down points. Flip once for PDF output.
        const [a, b, c, d, e, f] = transform;
        const form = await output.embedPage(docs.get(fileId).getPage(source.index), { left, bottom, right, top },
          [a, -b, c, -d, e, source.height * pt - f]);
        forms.set(source.id, form);
      }
      drawCrop(sheet, source, forms.get(source.id), region.box, copy, height);
    }
    if (testSquare) {
      sheet.drawRectangle({ x: margin * pt, y: margin * pt, width: 10 * pt, height: 10 * pt, borderColor: rgb(0, 0, 0), borderWidth: 0.15 * pt });
      if (width - 2 * margin >= 40) sheet.drawText('10 mm / print at 100%', { x: (margin + 12) * pt, y: (margin + 4) * pt, size: 6 });
    }
  }
  output.context.lookup(output.context.trailerInfo.Info).set(PDFName.of('DecalStudioRegions'), PDFString.of(JSON.stringify(maps)));
  return output.save();
}
