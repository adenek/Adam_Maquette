import React, { useMemo, useRef, useState } from 'react';
import { Pipette, RotateCcw } from 'lucide-react';
import { decalPalette, isHexColor } from '../lib/artwork.js';

export default function DecalColor({ item, disabled, onChange }) {
  const { svg, colorOverrides: overrides } = item;
  const palette = useMemo(() => decalPalette(svg), [svg]);
  const [ink, setInk] = useState('all');
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const pickerEdit = useRef(null);
  const target = palette.includes(ink) ? ink : 'all';
  const colorOf = source => overrides?.[source] ?? overrides?.all ?? source;
  const colors = new Set(palette.map(colorOf));
  const mixed = target === 'all' && colors.size > 1;
  const color = target === 'all' ? colorOf(palette[0]) : colorOf(target);

  function apply(value, fromPicker = false) {
    setDraft(null);
    setError('');
    if (!isHexColor(value) || (!mixed && color === value)) return;
    const next = target === 'all' ? { all: value } : { ...overrides, [target]: value };
    // A native picker can emit many input events during a single drag.
    onChange(next, fromPicker && pickerEdit.current === overrides);
    pickerEdit.current = fromPicker ? next : null;
  }

  function commitHex() {
    if (draft === null) return;
    const hex = '#' + draft.trim().replace(/^#/, '').toLowerCase();
    if (isHexColor(hex)) apply(hex);
    else {
      setDraft(null);
      setError('Enter six hex digits, such as #2468AC.');
    }
  }

  async function sample() {
    try {
      const { sRGBHex } = await new window.EyeDropper().open();
      apply(sRGBHex.toLowerCase());
    } catch (reason) {
      if (reason.name !== 'AbortError') setError('Could not sample the screen. Choose a color using the swatch.');
    }
  }

  return <fieldset className="decal-color" disabled={disabled} aria-label="Decal color">
    <div className="ink-heading">
      <strong>Decal color</strong>
      <button type="button" className="text-button" disabled={!overrides} title="Restore all original colors"
        onClick={() => { setInk('all'); setError(''); onChange(undefined); }}><RotateCcw size={12}/>Reset</button>
    </div>
    {palette.length > 1 && <div className="ink-targets" role="group" aria-label="Colors to change">
      <button type="button" aria-pressed={target === 'all'} onClick={() => setInk('all')}>All</button>
      {palette.map(source => <button key={source} type="button" aria-label={`Change original ${source}`}
        title={`Original ${source.toUpperCase()}`} aria-pressed={target === source}
        style={{ background: `linear-gradient(135deg, ${source} 48%, ${colorOf(source)} 52%)` }}
        onClick={() => setInk(source)}/>)}
    </div>}
    <div className="ink-inputs">
      <input type="color" aria-label="Choose decal color" title="Choose decal color" value={color ?? '#000000'}
        className={mixed ? 'mixed' : ''} onClick={() => { pickerEdit.current = null; }}
        onChange={event => apply(event.target.value, true)}/>
      <input type="text" aria-label="Decal hex color" spellCheck={false} autoComplete="off"
        placeholder={mixed ? 'Mixed' : 'Original'} value={draft ?? (mixed ? '' : color?.toUpperCase() ?? '')}
        onChange={event => { setDraft(event.target.value); setError(''); }} onBlur={commitHex}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { setDraft(null); setError(''); }
        }}/>
      {window.EyeDropper && <button type="button" className="button outline icon-only" title="Pick a color from the screen"
        aria-label="Pick a color from the screen" onClick={sample}><Pipette size={16}/></button>}
    </div>
    {error ? <p role="alert">{error}</p> : !svg ? <p>Applies after rebuilding.</p> : item.quantity > 1 && <p>Applies to all {item.quantity} copies.</p>}
  </fieldset>;
}
