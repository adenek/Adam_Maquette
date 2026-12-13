import React, { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { MAX_REFERENCES } from '../lib/references.js';

export default function DecalReferences({ item, disabled, onAdd, onRemove }) {
  const { references = [] } = item;
  const input = useRef(null);
  const dialog = useRef(null);
  const [preview, setPreview] = useState(null);
  const [dragging, setDragging] = useState(false);
  const full = references.length >= MAX_REFERENCES;

  return <section className={`decal-references${dragging ? ' dragging' : ''}`} aria-label="Image references"
    onDragOver={event => {
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled || full ? 'none' : 'copy';
      setDragging(!disabled && !full);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
    onDrop={event => {
      event.preventDefault();
      event.stopPropagation();
      setDragging(false);
      if (!disabled) onAdd([...event.dataTransfer.files]);
    }}>
    <div className="reference-heading">
      <strong>Image references</strong>
      <span>{references.length} / {MAX_REFERENCES}</span>
      <button type="button" className="text-button" disabled={disabled || full} onClick={() => input.current.click()}>
        <ImagePlus size={15}/>Add images
      </button>
      <input ref={input} hidden type="file" multiple accept="image/png,image/jpeg,image/webp,image/bmp"
        aria-label="Add reference images" disabled={disabled || full} onChange={event => {
          onAdd([...event.target.files]);
          event.target.value = '';
        }}/>
    </div>
    {!!references.length && <div className="reference-strip">
      {references.map((url, index) => <div key={index}>
        <button type="button" className="reference-thumb checker" aria-label={`Compare reference ${index + 1} with original`}
          title="Compare with original" onClick={() => { setPreview(index); dialog.current.showModal(); }}>
          <img src={url} alt="" draggable="false"/>
        </button>
        <button type="button" className="icon-button" disabled={disabled} aria-label={`Remove reference ${index + 1}`}
          title="Remove reference" onClick={() => onRemove(index)}><X size={14}/></button>
      </div>)}
    </div>}
    <p>{references.length ? 'Click a photo to compare. Analysis and rebuilding send these photos to OpenAI to clarify the marking on the object.' :
      'Drop photos of the decal on the real object here. Close-ups help with fine details.'}</p>
    <dialog ref={dialog} className="vision-settings reference-dialog" aria-label="Compare reference with original"
      onClose={() => setPreview(null)}>
      <button className="icon-button vision-close" aria-label="Close comparison" onClick={() => dialog.current.close()}><X size={18}/></button>
      {references[preview] && <div className="reference-pair">
        <div><h2>Original decal</h2><img className="checker" src={item.image} alt="Original decal crop"/></div>
        <div><h2>Decal on the object · Photo {preview + 1}</h2><img className="checker" src={references[preview]} alt={`Reference ${preview + 1}`}/></div>
      </div>}
    </dialog>
  </section>;
}
