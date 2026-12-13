import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Maximize } from 'lucide-react';
import { wheelZoom } from '../lib/viewport.js';

const DEFAULT_VIEW = { zoom: 100, x: 0, y: 0 };
const svgUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export default function DecalComparison({ item }) {
  const [view, setView] = useState(DEFAULT_VIEW);
  const [fittedSize, setFittedSize] = useState({ width: 1, height: 1 });
  const [dragging, setDragging] = useState(false);
  const leftPane = useRef(null);
  const rightPane = useRef(null);
  const viewRef = useRef(view);
  const drag = useRef(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const vectorSource = useMemo(() => item?.svg ? svgUrl(item.svg) : '', [item?.svg]);

  function updateView(next) { viewRef.current = next; setView(next); }
  function boundView(next, element) {
    const selected = itemRef.current;
    if (!selected || !element) return next;
    const width = element.clientWidth; const height = element.clientHeight;
    const fit = Math.min(width / selected.box.width, height / selected.box.height);
    const maxX = Math.max(0, (selected.box.width * fit * next.zoom / 100 - width) / 2);
    const maxY = Math.max(0, (selected.box.height * fit * next.zoom / 100 - height) / 2);
    return { ...next, x: Math.max(-maxX, Math.min(maxX, next.x)), y: Math.max(-maxY, Math.min(maxY, next.y)) };
  }
  function reset() { drag.current = null; setDragging(false); updateView({ ...DEFAULT_VIEW }); }

  useEffect(() => { reset(); }, [item?.id]);

  useEffect(() => {
    const element = leftPane.current;
    if (!element || !item) return;
    const resize = () => {
      const fit = Math.min(element.clientWidth / item.box.width, element.clientHeight / item.box.height);
      setFittedSize({ width: item.box.width * fit, height: item.box.height * fit });
      updateView(boundView(viewRef.current, element));
    };
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    return () => observer.disconnect();
  }, [item?.id, item?.box.width, item?.box.height]);

  useEffect(() => {
    const elements = [leftPane.current, rightPane.current].filter(Boolean);
    const wheel = event => {
      if (!itemRef.current) return;
      event.preventDefault(); event.stopPropagation();
      const element = event.currentTarget;
      const rect = element.getBoundingClientRect();
      const previous = viewRef.current;
      const zoom = wheelZoom(previous.zoom, event.deltaY, event.deltaMode);
      const ratio = zoom / previous.zoom;
      const cursorX = event.clientX - rect.left - rect.width / 2;
      const cursorY = event.clientY - rect.top - rect.height / 2;
      drag.current = null; setDragging(false);
      updateView(boundView({ zoom, x: cursorX + (previous.x - cursorX) * ratio, y: cursorY + (previous.y - cursorY) * ratio }, element));
    };
    for (const element of elements) element.addEventListener('wheel', wheel, { passive: false });
    return () => { for (const element of elements) element.removeEventListener('wheel', wheel); };
  }, []);

  function pointerDown(event) {
    if (!item || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { clientX: event.clientX, clientY: event.clientY, x: viewRef.current.x, y: viewRef.current.y };
    setDragging(true);
  }
  function pointerMove(event) {
    if (!drag.current) return;
    event.preventDefault(); event.stopPropagation();
    const start = drag.current;
    updateView(boundView({ ...viewRef.current, x: start.x + event.clientX - start.clientX, y: start.y + event.clientY - start.clientY }, event.currentTarget));
  }
  function pointerUp(event) {
    if (!drag.current) return;
    drag.current = null; setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  const artworkStyle = { width: fittedSize.width, height: fittedSize.height, transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.zoom / 100})` };
  const gestures = { onPointerDown: pointerDown, onPointerMove: pointerMove, onPointerUp: pointerUp, onPointerCancel: event => { drag.current = null; setDragging(false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }, onAuxClick: event => { if (event.button === 1) event.preventDefault(); } };

  return <div className={`comparison comparison-zoom ${dragging ? 'is-dragging' : ''}`} role="group" aria-label="Linked decal previews">
    <div className="comparison-cell checker">
      <span className="comparison-label">ORIGINAL IMAGE</span>
      <div ref={leftPane} className="comparison-viewport" aria-label="Original image zoom area" {...gestures}>
        {item ? <img className={`comparison-art ${view.zoom > 200 ? 'inspect-pixels' : ''}`} src={item.image} alt="Original selection" draggable="false" style={artworkStyle}/> : <span className="comparison-empty">Select a detected decal on the picture</span>}
      </div>
    </div>
    <div className="comparison-cell checker">
      <span className="comparison-label">VECTOR RESULT {item?.svg && <Check size={11}/>}</span>
      <div ref={rightPane} className="comparison-viewport" aria-label="Vector result zoom area" {...gestures}>
        {item?.svg ? <img className="comparison-art vector-art" src={vectorSource} alt="Rebuilt vector of selected decal" draggable="false" style={artworkStyle}/> : <span className="comparison-empty">{item ? 'Rebuild to preview the vector artwork' : 'A closer look, before you print'}</span>}
      </div>
    </div>
    <span className="comparison-gesture-hint">Wheel to zoom · drag to pan</span>
    <div className="comparison-zoom-controls"><output aria-label="Preview zoom">{Math.round(view.zoom)}%</output><button type="button" aria-label="Fit decal previews" title="Reset both previews to fit" disabled={!item} onClick={reset}><Maximize size={12}/><span>Fit</span></button></div>
  </div>;
}
