import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Layers, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { wheelZoom, zoomAnchor } from '../lib/viewport.js';
import { boxSelection, moveCopies, selectIds } from '../lib/selection.js';
import { bounds } from '../lib/geometry.js';
import { printArtwork } from '../lib/export.js';

const fit = { zoom: 100, x: 0, y: 0 };
function viewAt(zoom, x, y) {
  // Offsets are fractions of the fitted sheet, independent of panel resizing.
  const limit = Math.max(0, (zoom / 100 - 1) / 2);
  const clamp = value => Math.min(limit, Math.max(-limit, value));
  return { zoom, x: clamp(x), y: clamp(y) };
}

export default function PrintPreview({ page, pageIndex, pageCount, changeSheet, paper, margin, reserve,
  items, placements, showGuides, warning, selection, onSelect, onMove, onPaste, onDelete, busy,
  source, onDraw, renderArtwork, expandSelection = ids => ids, hint }) {
  const stage = useRef(null);
  const frame = useRef(null);
  const gesture = useRef(null);
  const clipboard = useRef([]);
  const [preview, setPreview] = useState(null);
  const [view, setView] = useState(fit);
  const [width, setWidth] = useState(1);
  const height = width * page.height / page.width;
  const artwork = useMemo(() => new Map(items?.map(item => [item.id, {
    name: item.name, url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(printArtwork(item, item.width, item.height))}`,
  }])), [items]);

  useLayoutEffect(() => {
    const area = stage.current;
    const resize = () => setWidth(Math.max(1, Math.min(area.clientWidth - 24, (area.clientHeight - 24) * page.width / page.height)));
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    resize();
    setView(fit);
    return () => observer.disconnect();
  }, [page.width, page.height]);

  useEffect(() => {
    const area = stage.current;
    function wheel(event) {
      event.preventDefault();
      if (gesture.current) return;
      const { u, v } = zoomAnchor(frame.current.getBoundingClientRect(), { x: event.clientX, y: event.clientY });
      setView(previous => {
        const zoom = wheelZoom(previous.zoom, event.deltaY, event.deltaMode);
        const delta = (previous.zoom - zoom) / 100;
        return viewAt(zoom, previous.x + (u - 0.5) * delta, previous.y + (v - 0.5) * delta);
      });
    }
    area.addEventListener('wheel', wheel, { passive: false });
    return () => area.removeEventListener('wheel', wheel);
  }, []);

  function start(event) {
    if (busy || gesture.current || ![0, 1].includes(event.button)) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const id = onDraw ? null : event.target.closest('[data-copy]')?.dataset.copy;
    const pan = event.button === 1;
    const modified = event.shiftKey || event.ctrlKey || event.metaKey;
    const ids = id && !modified && selection.includes(id) ? selection : selectIds(selection, id ? expandSelection([id]) : [], event);
    const bounds = frame.current.getBoundingClientRect();
    const scale = page.width / bounds.width;
    gesture.current = {
      pointer: event.pointerId, x: event.clientX, y: event.clientY, pan, id, modified, ids, scale,
      origin: { x: (event.clientX - bounds.left) * scale, y: (event.clientY - bounds.top) * scale },
      copies: placements.filter(copy => ids.includes(copy.instanceId)),
      modifiers: { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey || event.metaKey }, view,
    };
  }

  function track(event, finish = false) {
    const drag = gesture.current;
    if (drag?.pointer !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const moved = Math.hypot(dx, dy) >= 3;
    if (drag.pan) {
      setView(viewAt(drag.view.zoom, drag.view.x + dx / width, drag.view.y + dy / height));
    } else {
      let { ids } = drag;
      let rect;
      let changes = [];
      if (moved && (!drag.id || source)) {
        const box = boxSelection(placements, drag.origin, { x: drag.origin.x + dx * drag.scale, y: drag.origin.y + dy * drag.scale });
        rect = box.rect;
        ids = onDraw ? [] : selectIds(selection, expandSelection(box.hits), drag.modifiers);
      } else if (moved && ids.includes(drag.id)) {
        changes = moveCopies(drag.copies, dx * drag.scale, dy * drag.scale, page, margin, reserve);
      } else if (drag.id && !drag.modified) ids = expandSelection([drag.id]);
      if (finish) {
        if (onDraw) { if (rect) onDraw(rect); }
        else onSelect(ids);
        if (changes.some((p, i) => p.x !== drag.copies[i].x || p.y !== drag.copies[i].y)) onMove(changes, ids);
      } else setPreview({ ids, rect, changes: new Map(changes.map(p => [p.instanceId, p])) });
    }
    if (finish) cancel();
  }
  function cancel() { gesture.current = null; setPreview(null); }
  const highlighted = new Set(preview?.ids ?? selection);
  const movable = source ? [] : placements.filter(p => !p.locked && highlighted.has(p.instanceId));
  const showZone = !preview && new Set(movable.map(p => p.group ?? p.instanceId)).size > 1;
  const zoomBy = factor => setView(viewAt(Math.max(10, Math.min(1600, view.zoom * factor)), view.x, view.y));

  function shortcuts(event) {
    if (event.key === 'Escape') { cancel(); onSelect([]); return; }
    if (busy || gesture.current || source || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    const modified = event.ctrlKey || event.metaKey;
    if (modified && key === 'v' && onPaste && clipboard.current.length) {
      event.preventDefault();
      if (!event.repeat) onPaste(clipboard.current);
      return;
    }
    const copy = modified && key === 'c';
    const remove = !modified && key === 'delete';
    if (!(copy && onPaste) && !(remove && onDelete)) return;
    const selected = placements.filter(p => highlighted.has(p.instanceId));
    if (!selected.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (copy) clipboard.current = selected;
    else {
      stage.current.focus({ preventScroll: true });
      onDelete(selected);
    }
  }
  function navigate(index) {
    stage.current.focus({ preventScroll: true });
    changeSheet(index);
  }

  return <section className="print-preview-area" aria-label="Print preview" onKeyDown={shortcuts}>
    <div className="canvas-toolbar">
      <span className="print-hint">{onPaste && highlighted.size
        ? `${highlighted.size} selected · Ctrl+C copy · Ctrl+V paste · Delete`
        : hint || 'Drag to move or box-select · Shift adds · Ctrl toggles'}</span>
      <div className="zoom-controls">
        <button aria-label="Zoom out of print preview" disabled={view.zoom <= 10} onClick={() => zoomBy(0.8)}><ZoomOut size={15}/></button>
        <span>{Math.round(view.zoom)}%</span>
        <button aria-label="Zoom in on print preview" disabled={view.zoom >= 1600} onClick={() => zoomBy(1.25)}><ZoomIn size={15}/></button>
        <button aria-label="Fit sheet" title="Fit sheet" onClick={() => setView(fit)}><Maximize size={14}/></button>
      </div>
    </div>
    <div ref={stage} className="print-stage" tabIndex={0} aria-label="Wheel to zoom, middle-drag to pan"
      onPointerDown={start} onPointerMove={event => track(event)} onPointerUp={event => track(event, true)}
      onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <div ref={frame} className="print-sheet" style={{
        width: width * view.zoom / 100, height: height * view.zoom / 100,
        left: `calc(50% + ${view.x * width}px)`, top: `calc(50% + ${view.y * height}px)`,
      }}>
        <svg className="print-svg" viewBox={`0 0 ${page.width} ${page.height}`} aria-label="Print sheet">
          <defs><pattern id={renderArtwork ? 'composer-checker' : 'preview-checker'} width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#fff"/><path d="M0 0h2.5v2.5H0zm2.5 2.5H5V5H2.5z" fill="#f1f3f1"/></pattern></defs>
          <rect width={page.width} height={page.height} fill={paper === 'clear' ? renderArtwork ? 'url(#composer-checker)' : 'url(#preview-checker)' : '#fff'}/>
          {source && <image href={source.vectorUrl} width={page.width} height={page.height} preserveAspectRatio="none"/>}
          {showGuides && !source && <rect x={margin} y={margin} width={Math.max(0, page.width - margin * 2)} height={Math.max(0, page.height - margin * 2 - reserve)} fill="none" stroke="#aebcb1" strokeWidth="0.3" strokeDasharray="1.5 1.5"/>}
          {placements.map(copy => {
            const item = artwork.get(copy.id);
            const { x, y, width, height, rotation, instanceId } = preview?.changes.get(copy.instanceId) ?? copy;
            const active = highlighted.has(instanceId);
            return <g key={instanceId} role="button" aria-pressed={active} tabIndex={0} data-copy={instanceId}
              aria-label={`Select ${item?.name ?? copy.name}`} transform={`translate(${x} ${y})`}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(selectIds(selection, expandSelection([instanceId]), event));
                }
              }}>
              {renderArtwork ? renderArtwork(copy) : <image href={item.url} width={rotation ? height : width} height={rotation ? width : height}
                transform={rotation ? `translate(${width} 0) rotate(90)` : undefined} preserveAspectRatio="none"/>}
              <rect width={width} height={height} fill={source && active ? '#1c6b5622' : 'transparent'} vectorEffect="non-scaling-stroke"
                stroke={active ? '#1c6b56' : source ? '#629785' : showGuides ? '#c5cfc7' : 'none'} strokeWidth={active ? 2 : 1}/>
            </g>;
          })}
          {!!reserve && <g><rect x={margin} y={page.height - margin - 10} width={10} height={10} fill="none" stroke="#333" strokeWidth="0.15"/><text x={margin + 12} y={page.height - margin - 4} fontFamily="Arial" fontSize="2.3" fill="#333">10 × 10 mm · print at 100%</text></g>}
          {showZone && <rect {...bounds(movable)} fill="none" stroke="#1c6b56" strokeDasharray="5 3"
            pointerEvents="none" vectorEffect="non-scaling-stroke"/>}
          {preview?.rect && <rect {...preview.rect} fill="#1c6b5622" stroke="#1c6b56" vectorEffect="non-scaling-stroke"/>}
        </svg>
      </div>
      {!source && !placements.length && <div className="sheet-empty">
        <span><Layers size={24} strokeWidth={1.5}/></span><strong>Print preview</strong>
        <p>{warning || 'This sheet is empty.'}</p>
      </div>}
    </div>
    <div className="sheet-bottom">
      <span>{+page.width.toFixed(2)} × {+page.height.toFixed(2)} mm</span>
      <div>
        <button aria-label="Previous sheet" disabled={pageIndex === 0} onClick={() => navigate(pageIndex - 1)}><ArrowLeft size={14}/></button>
        <span>{source ? 'Page' : 'Sheet'} {pageIndex + 1} / {Math.max(1, pageCount)}</span>
        <button aria-label="Next sheet" disabled={pageIndex + 1 >= pageCount} onClick={() => navigate(pageIndex + 1)}><ArrowRight size={14}/></button>
      </div>
    </div>
  </section>;
}
