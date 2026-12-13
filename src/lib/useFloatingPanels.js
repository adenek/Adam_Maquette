import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { clampPanelPosition, initialPanelPosition, parsePanelPositions } from './panelGeometry.js';

const STORAGE_KEY = 'decal-studio-panel-positions';
const IGNORE_DRAG = '[data-panel-toggle], input, select, textarea, a, [contenteditable="true"]';

function readPositions() {
  try { return parsePanelPositions(globalThis.localStorage?.getItem(STORAGE_KEY)); }
  catch { return {}; }
}

export default function useFloatingPanels(workspaceRef, panelRefs) {
  const [positions, setPositions] = useState({});
  const currentPositions = useRef(positions);
  const savedPositions = useRef(null);
  if (savedPositions.current === null) savedPositions.current = readPositions();
  const latestWorkspace = useRef(workspaceRef);
  const latestPanels = useRef(panelRefs);
  latestWorkspace.current = workspaceRef;
  latestPanels.current = panelRefs;
  const drag = useRef(null);
  const suppressClick = useRef(null);
  const observer = useRef(null);
  const observed = useRef(new Set());
  const resizeFrame = useRef(null);

  function panelMetrics(id) {
    const workspace = latestWorkspace.current?.current;
    const panel = latestPanels.current[id]?.current;
    if (!workspace || !panel) return null;
    const bounds = panel.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !workspace.clientWidth || !workspace.clientHeight) return null;
    const header = panel.querySelector('.draggable-panel-header');
    return {
      workspace, panel,
      panelSize: { width: bounds.width, height: bounds.height },
      workspaceSize: { width: workspace.clientWidth, height: workspace.clientHeight },
      headerHeight: header?.getBoundingClientRect().height || 40,
    };
  }

  const measure = useCallback(() => {
    const next = { ...currentPositions.current };
    let changed = false;
    for (const id of Object.keys(latestPanels.current)) {
      const metrics = panelMetrics(id);
      if (!metrics) continue;
      const old = currentPositions.current[id];
      const remembered = old || savedPositions.current[id];
      const position = remembered
        ? clampPanelPosition(remembered, metrics.panelSize, metrics.workspaceSize, metrics.headerHeight)
        : initialPanelPosition(id, metrics.panelSize, metrics.workspaceSize, metrics.headerHeight);
      if (!old || old.x !== position.x || old.y !== position.y) { next[id] = position; changed = true; }
    }
    if (changed) { currentPositions.current = next; setPositions(next); }
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (resizeFrame.current !== null) return;
    resizeFrame.current = requestAnimationFrame(() => { resizeFrame.current = null; measure(); });
  }, [measure]);

  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'function') observer.current = new ResizeObserver(scheduleMeasure);
    window.addEventListener('resize', scheduleMeasure);
    return () => {
      observer.current?.disconnect(); observer.current = null; observed.current.clear();
      window.removeEventListener('resize', scheduleMeasure);
      if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current);
      const active = drag.current;
      if (active) {
        try { if (active.capture.hasPointerCapture(active.pointerId)) active.capture.releasePointerCapture(active.pointerId); } catch { /* The header may have unmounted. */ }
      }
      drag.current = null;
    };
  }, [scheduleMeasure]);

  // Refs may point at newly mounted nodes even if their ref objects are stable.
  useLayoutEffect(() => {
    const targets = new Set([latestWorkspace.current?.current, ...Object.values(latestPanels.current).map(ref => ref.current)].filter(Boolean));
    for (const target of observed.current) if (!targets.has(target)) observer.current?.unobserve(target);
    for (const target of targets) if (!observed.current.has(target)) observer.current?.observe(target);
    observed.current = targets;
    measure();
  });

  function setPosition(id, position) {
    const previous = currentPositions.current[id];
    if (previous?.x === position.x && previous?.y === position.y) return;
    const next = { ...currentPositions.current, [id]: position };
    currentPositions.current = next; setPositions(next);
  }

  function moveDrag(id, event) {
    const active = drag.current;
    if (!active || active.id !== id || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.clientX;
    const dy = event.clientY - active.clientY;
    if (!active.moved && Math.hypot(dx, dy) < 4) return;
    active.moved = true;
    event.preventDefault();
    const metrics = panelMetrics(id);
    if (!metrics) return;
    setPosition(id, clampPanelPosition({ x: active.position.x + dx, y: active.position.y + dy }, metrics.panelSize, metrics.workspaceSize, metrics.headerHeight));
  }

  function endDrag(id, event, cancelled = false) {
    const active = drag.current;
    if (!active || active.id !== id || active.pointerId !== event.pointerId) return;
    if (!cancelled) moveDrag(id, event);
    drag.current = null;
    try { if (active.capture.hasPointerCapture(active.pointerId)) active.capture.releasePointerCapture(active.pointerId); } catch { /* Capture may already have ended. */ }
    if (active.moved && !cancelled) {
      suppressClick.current = { id, until: Date.now() + 400 };
      try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(currentPositions.current)); } catch { /* Private browsing can disable storage. */ }
    }
  }

  function dragBindings(id) {
    return {
      onPointerDown(event) {
        if (event.button !== 0 || drag.current || event.target.closest?.(IGNORE_DRAG)) return;
        const metrics = panelMetrics(id);
        if (!metrics) return;
        measure();
        const titleButton = event.target.closest?.('button');
        // Capture the nested title button itself, preserving a normal title click.
        const capture = titleButton && event.currentTarget.contains(titleButton) ? titleButton : event.currentTarget;
        drag.current = { id, pointerId: event.pointerId, capture, clientX: event.clientX, clientY: event.clientY, position: { ...currentPositions.current[id] }, moved: false };
        try { capture.setPointerCapture(event.pointerId); } catch { drag.current = null; }
      },
      onPointerMove(event) { moveDrag(id, event); },
      onPointerUp(event) { endDrag(id, event); },
      onPointerCancel(event) { endDrag(id, event, true); },
      onClickCapture(event) {
        const suppressed = suppressClick.current;
        if (suppressed?.id !== id || Date.now() > suppressed.until || event.detail === 0 || event.target.closest?.('[data-panel-toggle]')) return;
        suppressClick.current = null; event.preventDefault(); event.stopPropagation();
      },
    };
  }

  function panelStyle(id) {
    const position = positions[id];
    return position ? { position: 'absolute', left: position.x, top: position.y, right: 'auto', bottom: 'auto', transform: 'none' } : {};
  }

  return { panelStyle, dragBindings };
}

export { useFloatingPanels };
