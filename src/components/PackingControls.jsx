import React from 'react';
import { ScanLine } from 'lucide-react';

export default function PackingControls({ settings, onMode, onPack, canPack, busy }) {
  const { autoRepack, freePlacement } = settings;
  return <>
    {onPack && <>
      <button className="button outline full" disabled={busy || !canPack} onClick={onPack}>
        <ScanLine size={15}/>Repack selection
      </button>
      <p>{canPack ? 'Pack inside the outline on this sheet. Expand only if needed.' : 'Select two or more unlocked decals or groups on this sheet.'}</p>
    </>}
    <label><input type="checkbox" checked={!!autoRepack} disabled={busy}
      onChange={e => onMode({ autoRepack: e.target.checked, freePlacement: false })}/> Auto-repack on changes</label>
    <label><input type="checkbox" checked={!!freePlacement} disabled={busy}
      onChange={e => onMode({ freePlacement: e.target.checked, autoRepack: false })}/> Free placement</label>
    {freePlacement && <p>Drag freely inside the margins. Cutting gaps and overlaps only trigger warnings.</p>}
  </>;
}
