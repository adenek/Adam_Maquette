/** Keep a floating panel accessible as the workspace or panel size changes. */
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function finite(value, label) {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite.`);
  return value;
}

function dimensions(size, label) {
  const width = finite(size?.width, `${label} width`);
  const height = finite(size?.height, `${label} height`);
  if (width <= 0 || height <= 0) throw new RangeError(`${label} dimensions must be positive.`);
  return { width, height };
}

export function clampPanelPosition(position, panelSize, workspaceSize, headerHeight = 40) {
  const panel = dimensions(panelSize, 'Panel');
  const workspace = dimensions(workspaceSize, 'Workspace');
  const margin = 10;
  const x = finite(position?.x, 'Panel x');
  const y = finite(position?.y, 'Panel y');
  finite(headerHeight, 'Panel header height');
  if (headerHeight <= 0) throw new RangeError('Panel header height must be positive.');
  const maxX = Math.max(margin, workspace.width - panel.width - margin);
  const maxY = panel.height <= workspace.height - margin * 2
    ? Math.max(margin, workspace.height - panel.height - margin)
    : Math.max(margin, workspace.height - headerHeight);
  return { x: clamp(x, margin, maxX), y: clamp(y, margin, maxY) };
}

export function initialPanelPosition(id, panelSize, workspaceSize, headerHeight = 40) {
  const panel = dimensions(panelSize, 'Panel');
  const workspace = dimensions(workspaceSize, 'Workspace');
  const initial = id === 'print'
    ? { x: workspace.width - panel.width - 18, y: 76 }
    : id === 'detail'
      ? { x: (workspace.width - panel.width) / 2, y: workspace.height - panel.height - 18 }
      : { x: 18, y: 76 };
  return clampPanelPosition(initial, panel, workspace, headerHeight);
}

export function parsePanelPositions(json) {
  if (typeof json !== 'string' || json.length > 10_000) return {};
  try {
    const raw = JSON.parse(json);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result = {};
    for (const id of ['preparation', 'print', 'detail']) {
      if (Number.isFinite(raw[id]?.x) && Number.isFinite(raw[id]?.y)) result[id] = { x: raw[id].x, y: raw[id].y };
    }
    return result;
  } catch { return {}; }
}
