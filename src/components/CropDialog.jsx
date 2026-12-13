import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Crop, Maximize, Move, RotateCcw, X } from 'lucide-react';
import { normalizeCropBox as normalizedBox, updateCropDrag } from '../lib/crop.js';

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function PixelField({ label, value, max, onChange, disabled }) {
  const [draft, setDraft] = useState(String(value));
  const active = useRef(false);
  useEffect(() => { if (!active.current) setDraft(String(value)); }, [value]);
  function commit() {
    active.current = false;
    if (draft.trim() && Number.isFinite(Number(draft))) {
      const next = clamp(Math.round(Number(draft)), label === 'Width' || label === 'Height' ? 1 : 0, max);
      setDraft(String(next)); onChange(next);
    }
    else setDraft(String(value));
  }
  return <label className="crop-pixel-field"><span>{label}</span><div><input aria-label={`Crop ${label.toLowerCase()}`} type="number" min={label === 'Width' || label === 'Height' ? 1 : 0} max={max} step="1" value={draft} disabled={disabled} onFocus={() => { active.current = true; }} onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); } }}/><small>px</small></div></label>;
}

export default function CropDialog({ image, name, onApply, onKeepOriginal, onCancel, busy = false, isUploaded = true }) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const [box, setBox] = useState({ x: 0, y: 0, width, height });
  const [mode, setMode] = useState('draw');
  const [collapsed, setCollapsed] = useState(false);
  const [size, setSize] = useState({ width: 600, height: 500 });
  const stage = useRef(null);
  const dialog = useRef(null);
  const drag = useRef(null);
  const boxRef = useRef(box);
  boxRef.current = box;
  const callbacks = useRef({ onCancel, onApply, busy });
  callbacks.current = { onCancel, onApply, busy };
  const maskId = useId().replace(/:/g, '');
  const fit = Math.min(size.width / width, size.height / height);
  const handleSize = 9 / fit;
  const handlePoints = [
    ['nw', box.x, box.y], ['n', box.x + box.width / 2, box.y], ['ne', box.x + box.width, box.y],
    ['e', box.x + box.width, box.y + box.height / 2], ['se', box.x + box.width, box.y + box.height],
    ['s', box.x + box.width / 2, box.y + box.height], ['sw', box.x, box.y + box.height], ['w', box.x, box.y + box.height / 2],
  ];

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    function resize() {
      setSize({ width: Math.max(50, element.clientWidth - 48), height: Math.max(50, element.clientHeight - 48) });
    }
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.focus();
    function keyDown(event) {
      if (event.key === 'Escape' && !callbacks.current.busy) { event.preventDefault(); callbacks.current.onCancel(); }
      if (event.key === 'Enter' && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(event.target.tagName) && !callbacks.current.busy) {
        event.preventDefault(); callbacks.current.onApply(boxRef.current);
      }
      if (event.key === 'Tab') {
        const focusable = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')].filter(element => element.getClientRects().length);
        const first = focusable[0]; const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }
    document.addEventListener('keydown', keyDown);
    return () => { document.removeEventListener('keydown', keyDown); previousFocus?.focus?.(); };
  }, []);

  function point(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: clamp((event.clientX - bounds.left) / bounds.width * width, 0, width), y: clamp((event.clientY - bounds.top) / bounds.height * height, 0, height) };
  }
  function pointerDown(event) {
    if (busy || event.button !== 0) return;
    const start = point(event);
    const handle = event.target.dataset.handle;
    const inside = start.x >= box.x && start.x <= box.x + box.width && start.y >= box.y && start.y <= box.y + box.height;
    const kind = handle ? 'resize' : mode === 'move' && inside ? 'move' : 'draw';
    drag.current = { start, box: { ...box }, kind, handle };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (kind === 'draw') setBox(normalizedBox({ x: start.x, y: start.y, width: 1, height: 1 }, width, height));
  }
  function pointerMove(event) {
    const operation = drag.current;
    if (!operation) return;
    setBox(updateCropDrag(operation, point(event), width, height));
  }
  function pointerUp(event) {
    if (!drag.current) return;
    pointerMove(event);
    drag.current = null;
    setMode('move');
  }
  function editBox(key, value) {
    setBox(previous => normalizedBox({ ...previous, [key]: value }, width, height));
  }
  function reset() { setBox({ x: 0, y: 0, width, height }); setMode('draw'); }

  return <div className="modal-backdrop crop-backdrop">
    <div ref={dialog} className="crop-dialog" role="dialog" aria-modal="true" aria-label="Crop picture" tabIndex={-1}>
      <header className="crop-dialog-header"><span className="crop-heading-icon"><Crop size={20}/></span><div><h2>Crop your picture</h2><p>{name} <span>·</span> {width} × {height} px</p></div><span className="crop-header-note">{isUploaded ? 'TRIM BEFORE YOU START' : 'KEEP THE PART YOU NEED'}</span><button className="icon-button" aria-label="Cancel crop" title="Cancel crop" disabled={busy} onClick={onCancel}><X size={20}/></button></header>
      <div className="crop-dialog-body">
        <div ref={stage} className="crop-image-stage">
          <div className="crop-image-frame" style={{ width: width * fit, height: height * fit }}>
            <svg className={`crop-selection-surface crop-mode-${mode}`} width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => { drag.current = null; }} aria-label="Image crop canvas">
              <defs><mask id={maskId}><rect width={width} height={height} fill="white"/><rect {...box} fill="black"/></mask></defs>
              <image href={image.src} width={width} height={height}/>
              <rect width={width} height={height} fill="#11291f" opacity="0.58" mask={`url(#${maskId})`} pointerEvents="none"/>
              <rect {...box} className="crop-selection-box"/>
              {[1, 2].map(part => <g key={part} className="crop-thirds"><line x1={box.x + box.width * part / 3} y1={box.y} x2={box.x + box.width * part / 3} y2={box.y + box.height}/><line x1={box.x} y1={box.y + box.height * part / 3} x2={box.x + box.width} y2={box.y + box.height * part / 3}/></g>)}
              {handlePoints.map(([handle, x, y]) => <rect key={handle} data-handle={handle} x={clamp(x - handleSize / 2, 0, width - handleSize)} y={clamp(y - handleSize / 2, 0, height - handleSize)} width={handleSize} height={handleSize} className={`crop-resize-handle crop-handle-${handle}`} aria-label={`Resize crop ${handle}`}/>)}
            </svg>
          </div>
          <div className="crop-stage-hint">{mode === 'draw' ? 'Drag to select the area to keep' : 'Drag inside to move · drag a handle to resize'}</div>
        </div>
        <aside className={`crop-toolbox ${collapsed ? 'collapsed' : ''}`}>
          <button className="crop-toolbox-heading" aria-expanded={!collapsed} aria-label={collapsed ? 'Expand crop tools' : 'Collapse crop tools'} onClick={() => setCollapsed(previous => !previous)}><span><Crop size={15}/>Crop tools</span>{collapsed ? <ChevronDown size={16}/> : <ChevronUp size={16}/>}</button>
          {!collapsed && <div className="crop-toolbox-content">
            {!isUploaded && <p className="crop-existing-note">Cropping resets measurements and decal selections. You can restore the uncropped picture in step 1.</p>}
            <div className="crop-mode-buttons"><button className={mode === 'draw' ? 'active' : ''} disabled={busy} onClick={() => setMode('draw')}><Crop size={14}/>Draw</button><button className={mode === 'move' ? 'active' : ''} disabled={busy} onClick={() => setMode('move')}><Move size={14}/>Move</button></div>
            <div className="crop-live-preview checker"><svg width="100%" height="100%" viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`} preserveAspectRatio="xMidYMid meet" aria-label="Live crop preview"><defs><clipPath id={`${maskId}-preview`}><rect {...box}/></clipPath></defs><image href={image.src} width={width} height={height} clipPath={`url(#${maskId}-preview)`}/></svg></div>
            <div className="crop-selection-dimensions" aria-live="polite">{box.width} × {box.height} px</div>
            <div className="crop-pixel-grid"><PixelField label="X" value={box.x} max={width - 1} disabled={busy} onChange={value => editBox('x', value)}/><PixelField label="Y" value={box.y} max={height - 1} disabled={busy} onChange={value => editBox('y', value)}/><PixelField label="Width" value={box.width} max={width - box.x} disabled={busy} onChange={value => editBox('width', value)}/><PixelField label="Height" value={box.height} max={height - box.y} disabled={busy} onChange={value => editBox('height', value)}/></div>
            <button className="button outline full" disabled={busy} onClick={reset}><RotateCcw size={14}/>Reset selection</button>
          </div>}
        </aside>
      </div>
      <footer className="crop-dialog-footer"><div><Check size={14}/><span>Keep {Math.round(box.width * box.height / (width * height) * 100)}% of the image · original pixels stay sharp</span></div><button className="button quiet" disabled={busy} onClick={onCancel}>Cancel</button><button className="button outline" disabled={busy} onClick={onKeepOriginal}><Maximize size={15}/>Use full image</button><button className="button primary" disabled={busy} onClick={() => onApply(box)}><Crop size={15}/>{busy ? 'Cropping…' : 'Crop & continue'}</button></footer>
    </div>
  </div>;
}
