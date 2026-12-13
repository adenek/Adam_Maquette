import React from 'react';
import { ArrowRight, Check, Crop, Maximize, Ruler, Scan, Undo2, Upload } from 'lucide-react';

export function ImageDimensions({ width, height }) {
  return <>
    <span className="image-dimension horizontal">{width}</span>
    <span className="image-dimension vertical">{height}</span>
  </>;
}

export default function ImageSetup({
  source, busy, adjusting, onUpload, onCrop, onRestore,
  reference, whole, onReference, axis, onAxis, knownSize, onSize, dimensions, onFinish, children,
}) {
  const invalid = knownSize !== '' && Number(knownSize) <= 0;
  const hint = whole ? 'Enter the actual width or height of the entire image.'
    : reference ? 'Enter the actual width or height of the selected area.'
    : 'Drag a box around a feature you can measure, then enter its width or height.';
  return <form className="setup-card" aria-label="Image setup" onSubmit={event => {
    event.preventDefault();
    if (dimensions && !busy) onFinish(true);
  }}>
    <div className="setup-content">
      <h1>{adjusting ? 'Adjust image' : 'Image setup'}</h1>
      {children}
      <button type="button" className="setup-upload" onClick={onUpload} disabled={busy} aria-label="Upload image">
        <Upload size={21}/><span><strong>Upload image</strong><small>or drop a JPG, PNG, WebP or BMP</small></span>
      </button>
      {source && <div className="setup-file">
        <img src={source.url} alt=""/>
        <div>
          <strong title={source.name}>{source.name}</strong>
          <small>{source.url === '/demo-sheet.jpg' && <b>Demo</b>}{source.width} × {source.height} px</small>
        </div>
        <button type="button" className="button outline" aria-label="Crop picture" disabled={busy} onClick={onCrop}><Crop size={16}/>Crop</button>
      </div>}
      {onRestore && <button type="button" className="text-button" disabled={busy} onClick={onRestore}><Undo2 size={14}/>Restore uncropped picture</button>}
      <section className="setup-measure">
        <h2>Set real size</h2>
        <div className="setup-switch" role="group" aria-label="Measurement reference">
          <button type="button" aria-pressed={!whole} disabled={busy || !source} onClick={() => onReference(whole ? null : reference)}>
            <Scan size={16}/>Draw area
          </button>
          <button type="button" aria-pressed={whole} disabled={busy || !source} onClick={() => onReference({ x: 0, y: 0, width: source.width, height: source.height })}>
            <Maximize size={16}/>Whole image
          </button>
        </div>
        <p>{hint}</p>
        <label htmlFor="known-size">Known measurement {reference && <span>{reference[axis]} px</span>}</label>
        <div className="setup-input">
          <select value={axis} aria-label="Reference dimension" onChange={event => onAxis(event.target.value)}>
            <option value="width">Width</option><option value="height">Height</option>
          </select>
          <input id="known-size" aria-label="Known measurement" type="number" step="any" min="0" placeholder="e.g. 20"
            value={knownSize} aria-invalid={invalid} onChange={event => onSize(event.target.value)}/>
          <span>mm</span>
        </div>
        {invalid && <p role="alert">Enter a measurement greater than zero.</p>}
      </section>
    </div>
    <footer className="setup-footer">
      <div className="setup-result" aria-live="polite">
        <Ruler size={17}/>Image size
        <strong>{dimensions ? dimensions.width + ' × ' + dimensions.height + ' mm' : '—'}</strong>
      </div>
      <div className="setup-actions">
        {adjusting && <button type="button" className="button outline" disabled={busy} onClick={() => onFinish(false)}>Cancel</button>}
        <button className="button primary" disabled={!dimensions || busy}>
          {adjusting ? <>Apply changes <Check size={17}/></> : <>Continue to decals <ArrowRight size={17}/></>}
        </button>
      </div>
    </footer>
  </form>;
}
