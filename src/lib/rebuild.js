/** Geometric artwork reconstruction. Every distance is an original-image pixel. */
const MAX_DIMENSION = 100000;
const MAX_RECTS = 20000;
const MAX_ANALYSIS_PIXELS = 1000000;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const median = values => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const number = (value, name, min, max, integer = false) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || integer && !Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`);
  }
  return value;
};
const format = value => String(Number(value.toFixed(5)));

function dimensions(size) {
  if (!size || typeof size !== 'object') throw new RangeError('Provide the selected decal dimensions.');
  return {
    width: number(size.width, 'Decal width', 0.001, MAX_DIMENSION),
    height: number(size.height, 'Decal height', 0.001, MAX_DIMENSION),
  };
}

export function defaultDashSettings(width, height) {
  const size = dimensions({ width, height });
  const orientation = size.width >= size.height ? 'horizontal' : 'vertical';
  const length = Math.max(size.width, size.height);
  const cross = Math.min(size.width, size.height);
  const thickness = Math.max(0.01, Math.min(cross / 3, length / 80));
  return {
    orientation, dashLength: Math.max(0.01, length / 30), gap: length / 30,
    thickness, rows: 1, rowSpacing: thickness * 3, offset: 0,
    inset: Math.min(length / 40, Math.max(0, length / 2 - 0.01)),
    crossOffset: 0, color: '#000000', cap: 'square',
  };
}

/** Return a complete safe setting object, also used when opening saved projects. */
export function validateDashSettings(size, input = {}) {
  const { width, height } = dimensions(size);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RangeError('Dash settings must be an object.');
  const defaults = defaultDashSettings(width, height);
  const settings = { ...defaults, ...input };
  if (!['horizontal', 'vertical'].includes(settings.orientation)) throw new RangeError('Choose horizontal or vertical dashed lines.');
  if (!['square', 'round'].includes(settings.cap)) throw new RangeError('Choose square or round dash ends.');
  if (typeof settings.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(settings.color)) throw new RangeError('Dash colour must be a six-digit hex colour.');
  const result = {
    orientation: settings.orientation,
    dashLength: number(settings.dashLength, 'Dash length', 0.01, MAX_DIMENSION),
    gap: number(settings.gap, 'Dash gap', 0, MAX_DIMENSION),
    thickness: number(settings.thickness, 'Line thickness', 0.01, MAX_DIMENSION),
    rows: number(settings.rows, 'Line count', 1, 100, true),
    rowSpacing: number(settings.rowSpacing, 'Line spacing', 0, MAX_DIMENSION),
    offset: number(settings.offset, 'Pattern offset', -MAX_DIMENSION, MAX_DIMENSION),
    inset: number(settings.inset, 'End inset', 0, MAX_DIMENSION),
    crossOffset: number(settings.crossOffset, 'Cross offset', -MAX_DIMENSION, MAX_DIMENSION),
    color: settings.color.toLowerCase(), cap: settings.cap,
  };
  const length = result.orientation === 'horizontal' ? width : height;
  if (result.inset * 2 >= length) throw new RangeError('End inset must leave room for the dashed line.');
  const rects = (Math.ceil((length - result.inset * 2) / (result.dashLength + result.gap)) + 1) * (result.rowSpacing === 0 ? 1 : result.rows);
  if (rects > MAX_RECTS) throw new RangeError('This pattern has too many dashes. Increase dash length or gap, or reduce the line count.');
  return result;
}

/** Build filled geometry so SVG and PDF do not depend on dash-stroke rendering. */
export function buildDashSvg(size, input = {}) {
  const { width, height } = dimensions(size);
  const settings = validateDashSettings(size, input);
  const horizontal = settings.orientation === 'horizontal';
  const length = horizontal ? width : height;
  const cross = horizontal ? height : width;
  const period = settings.dashLength + settings.gap;
  const start = settings.inset;
  const end = length - settings.inset;
  const phase = ((settings.offset % period) + period) % period;
  const first = start + phase - period;
  const rowCount = settings.rowSpacing === 0 ? 1 : settings.rows;
  const firstCenter = cross / 2 + settings.crossOffset - (rowCount - 1) * settings.rowSpacing / 2;
  const rects = [];
  for (let row = 0; row < rowCount; row++) {
    const center = firstCenter + row * settings.rowSpacing;
    const crossStart = Math.max(0, center - settings.thickness / 2);
    const crossEnd = Math.min(cross, center + settings.thickness / 2);
    if (crossEnd <= crossStart) continue;
    for (let dash = first; dash < end; dash += period) {
      const left = Math.max(start, dash);
      const right = Math.min(end, dash + settings.dashLength);
      if (right <= left) continue;
      const x = horizontal ? left : crossStart;
      const y = horizontal ? crossStart : left;
      const rectWidth = horizontal ? right - left : crossEnd - crossStart;
      const rectHeight = horizontal ? crossEnd - crossStart : right - left;
      const radius = settings.cap === 'round' ? ` rx="${format(Math.min(rectWidth, rectHeight) / 2)}"` : '';
      rects.push(`<rect x="${format(x)}" y="${format(y)}" width="${format(rectWidth)}" height="${format(rectHeight)}"${radius}/>`);
    }
  }
  if (!rects.length) throw new RangeError('The dashed lines fall outside the decal. Reduce line spacing or cross offset.');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${format(width)}" height="${format(height)}" viewBox="0 0 ${format(width)} ${format(height)}"><g fill="${settings.color}">${rects.join('')}</g></svg>`;
}

function imageData(input) {
  if (!input || !Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width < 1 || input.height < 1
    || input.width * input.height > 24000000 || !input.data || input.data.length !== input.width * input.height * 4) {
    throw new RangeError('Provide an RGBA decal image under 24 megapixels.');
  }
  return input;
}

function components(input) {
  const { data, width, height } = input;
  const step = Math.max(1, Math.ceil(Math.sqrt(width * height / MAX_ANALYSIS_PIXELS)));
  const scanWidth = Math.ceil(width / step);
  const scanHeight = Math.ceil(height / step);
  const mask = new Uint8Array(scanWidth * scanHeight);
  for (let y = 0; y < height; y++) {
    const scanRow = Math.floor(y / step) * scanWidth;
    for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] >= 128) mask[scanRow + Math.floor(x / step)] = 1;
  }
  const queue = new Int32Array(mask.length);
  const result = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    mask[start] = 0; queue[0] = start;
    let head = 0; let tail = 1;
    let left = scanWidth; let right = 0; let top = scanHeight; let bottom = 0;
    while (head < tail) {
      const pixel = queue[head++]; const x = pixel % scanWidth; const y = Math.floor(pixel / scanWidth);
      left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || nx >= scanWidth || ny < 0 || ny >= scanHeight || !dx && !dy) continue;
        const next = ny * scanWidth + nx;
        if (mask[next]) { mask[next] = 0; queue[tail++] = next; }
      }
    }
    const boxWidth = right - left; const boxHeight = bottom - top;
    result.push({ x: left * step, y: top * step, right: Math.min(width, right * step), bottom: Math.min(height, bottom * step), area: tail * step * step, fill: tail / (boxWidth * boxHeight) });
    if (result.length > 20000) return null;
  }
  return result;
}

function fitOrientation(all, horizontal, width, height) {
  const axisLength = horizontal ? width : height;
  const crossLength = horizontal ? height : width;
  const rectangles = all.filter(component => component.fill >= 0.65).map(component => ({
    ...component,
    start: horizontal ? component.x : component.y,
    end: horizontal ? component.right : component.bottom,
    cross: horizontal ? (component.y + component.bottom) / 2 : (component.x + component.right) / 2,
    thickness: horizontal ? component.bottom - component.y : component.right - component.x,
    length: horizontal ? component.right - component.x : component.bottom - component.y,
  })).filter(component => component.length >= component.thickness * 0.75 && component.length < axisLength * 0.85);
  if (rectangles.length < 3) return null;
  const length = median(rectangles.map(component => component.length));
  const thickness = median(rectangles.map(component => component.thickness));
  const similar = rectangles.filter(component => component.length >= length * 0.45 && component.length <= length * 1.65
    && component.thickness >= thickness * 0.45 && component.thickness <= thickness * 1.65).sort((a, b) => a.cross - b.cross);
  const rows = [];
  for (const component of similar) {
    let row = rows.find(candidate => Math.abs(candidate.cross - component.cross) <= Math.max(1, thickness * 0.65));
    if (!row) { row = { cross: component.cross, components: [] }; rows.push(row); }
    row.components.push(component);
    row.cross = median(row.components.map(value => value.cross));
  }
  const consistentRows = rows.filter(row => row.components.length >= 3).map(row => {
    row.components.sort((a, b) => a.start - b.start);
    row.gaps = row.components.slice(1).map((component, index) => component.start - row.components[index].end).filter(gap => gap > 0);
    return row;
  }).filter(row => row.gaps.length >= 2);
  if (!consistentRows.length || consistentRows.length > 100) return null;
  const selected = consistentRows.flatMap(row => row.components);
  const gaps = consistentRows.flatMap(row => row.gaps);
  const dashLength = median(selected.map(component => component.length));
  const startSteps = consistentRows.flatMap(row => row.components.slice(1).map((component, index) => component.start - row.components[index].start));
  const firstPeriod = median(startSteps);
  // Fit the repeating pitch over a complete row, avoiding accumulated error
  // from integer-pixel JPEG bounds and tolerating an occasional missing dash.
  const pitches = consistentRows.map(row => {
    const first = row.components[0].start;
    const points = row.components.map(component => ({ index: Math.round((component.start - first) / firstPeriod), start: component.start }));
    const meanIndex = points.reduce((sum, point) => sum + point.index, 0) / points.length;
    const meanStart = points.reduce((sum, point) => sum + point.start, 0) / points.length;
    const denominator = points.reduce((sum, point) => sum + (point.index - meanIndex) ** 2, 0);
    return denominator ? points.reduce((sum, point) => sum + (point.index - meanIndex) * (point.start - meanStart), 0) / denominator : firstPeriod;
  });
  const gap = Math.max(0, median(pitches) - dashLength);
  const lineThickness = median(selected.map(component => component.thickness));
  const centers = consistentRows.map(row => row.cross).sort((a, b) => a - b);
  const spacings = centers.slice(1).map((center, index) => center - centers[index]);
  const rowSpacing = spacings.length ? median(spacings) : Math.max(lineThickness * 3, crossLength / 2);
  const relativeError = (values, target) => median(values.map(value => Math.max(0, Math.abs(value - target) - 1))) / Math.max(1, target);
  const regularity = clamp(1 - relativeError(gaps, gap) * 2.5 - relativeError(selected.map(component => component.length), dashLength) * 2
    - relativeError(selected.map(component => component.thickness), lineThickness), 0, 1);
  const coverage = selected.reduce((sum, component) => sum + component.area, 0) / Math.max(1, all.reduce((sum, component) => sum + component.area, 0));
  const crossRegularity = spacings.length > 1 ? clamp(1 - relativeError(spacings, rowSpacing) * 2, 0, 1) : 1;
  const support = Math.min(1, 0.55 + selected.length / 20);
  const confidence = clamp(coverage * regularity * crossRegularity * support, 0, 1);
  const first = median(consistentRows.map(row => row.components[0].start));
  const last = median(consistentRows.map(row => row.components[row.components.length - 1].end));
  const inset = Math.max(0, Math.min(first, axisLength - last));
  return {
    selected, confidence,
    settings: { ...defaultDashSettings(width, height), orientation: horizontal ? 'horizontal' : 'vertical',
      dashLength, gap, thickness: lineThickness, rows: consistentRows.length, rowSpacing,
      inset, offset: first - inset, crossOffset: (centers[0] + centers[centers.length - 1]) / 2 - crossLength / 2 },
  };
}

/** Estimate a repeated rectangular pattern from an already-cleaned RGBA crop. */
export function estimateDashes(raw) {
  const input = imageData(raw);
  const { width, height, data } = input;
  const fallback = defaultDashSettings(width, height);
  const all = components(input);
  if (!all) return { settings: fallback, confidence: 0, message: 'Too many tiny details to identify dashes. Select a smaller dashed marking.' };
  const fits = [fitOrientation(all, true, width, height), fitOrientation(all, false, width, height)].filter(Boolean).sort((a, b) => b.confidence - a.confidence);
  const best = fits[0];
  if (!best || best.confidence < 0.35) return { settings: fallback, confidence: best?.confidence || 0, message: 'No consistent dashed line found. Set the dash dimensions manually.' };
  const colors = [[], [], []];
  // Sample actual opaque ink, not transparent RGB or a bounding-box average.
  const componentStep = Math.max(1, Math.ceil(best.selected.length / 120));
  for (let index = 0; index < best.selected.length; index += componentStep) {
    const component = best.selected[index];
    const step = Math.max(1, Math.ceil(Math.sqrt((component.right - component.x) * (component.bottom - component.y) / 200)));
    for (let y = component.y; y < component.bottom; y += step) for (let x = component.x; x < component.right; x += step) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3] >= 192) for (let channel = 0; channel < 3; channel++) colors[channel].push(data[offset + channel]);
    }
  }
  if (colors[0].length) best.settings.color = `#${colors.map(values => Math.round(median(values)).toString(16).padStart(2, '0')).join('')}`;
  return { settings: validateDashSettings({ width, height }, best.settings), confidence: best.confidence,
    message: best.confidence >= 0.65 ? `Fitted ${best.settings.rows} ${best.settings.orientation} ${best.settings.rows === 1 ? 'line' : 'lines'} from repeated dashes.` : 'Possible dashed pattern found. Check the preview and adjust its dimensions.' };
}
