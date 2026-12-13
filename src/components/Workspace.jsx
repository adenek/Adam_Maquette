import React, { useLayoutEffect, useRef, useState } from 'react';
import { DIVIDER_WIDTH, dockWidths } from '../lib/panelGeometry.js';

function Divider({ label, side, size: { width, min, max }, onChange }) {
  const drag = useRef(null);
  const direction = side === 'left' ? 1 : -1;
  const resize = value => onChange(Math.max(min, Math.min(max, Math.round(value))));

  function start(event) {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, width };
  }

  function move(event) {
    const origin = drag.current;
    if (origin?.id !== event.pointerId) return;
    resize(origin.width + direction * (event.clientX - origin.x));
  }

  function keyDown(event) {
    if (event.key === 'ArrowLeft') resize(width - direction * 10);
    else if (event.key === 'ArrowRight') resize(width + direction * 10);
    else if (event.key === 'Enter') onChange(undefined);
    else return;
    event.preventDefault();
  }

  return <div className={`panel-divider ${side}`} role="separator" tabIndex={0}
    aria-label={label} aria-orientation="vertical" aria-valuenow={width}
    aria-valuemin={min} aria-valuemax={max} aria-valuetext={`${width} pixels`}
    title="Drag to resize · Double-click to reset"
    onPointerDown={start} onPointerMove={move} onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={keyDown} onDoubleClick={() => onChange(undefined)} />;
}

export default function Workspace({ setup, rightPanel, children }) {
  const workspace = useRef(null);
  const [width, setWidth] = useState(window.innerWidth);
  const [preferred, setPreferred] = useState({});
  useLayoutEffect(() => {
    const element = workspace.current;
    const measure = () => setWidth(element.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  const { left, right } = dockWidths(width, rightPanel, preferred);
  const change = panel => value => setPreferred(previous => ({ ...previous, [panel]: value }));
  const mode = rightPanel === 'detail' ? 'reviewing' : rightPanel ? 'printing' : '';
  return <main ref={workspace} className={`workspace ${mode}`} style={{
    '--left-width': `${left.width}px`, '--right-width': `${right.width}px`, '--divider-width': `${DIVIDER_WIDTH}px`,
  }}>
    {!setup && <Divider label="Left tools" side="left" size={left} onChange={change('preparation')} />}
    {children}
    {rightPanel && <Divider key={rightPanel} label={rightPanel === 'detail' ? 'Detail & rebuild' : 'Paper & export'}
      side="right" size={right} onChange={change(rightPanel)} />}
  </main>;
}
