import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { planRebuild } from '../lib/batchRebuild.js';
import { VisionModel } from './Vision.jsx';

export default function BatchRebuild({ items, selectedOnly, selectedId, review, settings, skipped, onStart, onClose }) {
  const dialog = useRef(null);
  const [replace, setReplace] = useState(false);
  const [analyseOnly, setAnalyseOnly] = useState(!!selectedOnly);
  const [onlyIncluded, setOnlyIncluded] = useState(false);
  const plan = planRebuild(items, { selectedId, review, replace: analyseOnly || replace, onlyIncluded });
  const calls = plan.reduce((count, entry) => count + (analyseOnly || entry.design ? 1 : 2), 0);
  const excluded = plan.filter(({ item }) => item.included === false).length;
  const references = plan.reduce((count, { item }) => count + (item.references?.length ?? 0), 0);
  useEffect(() => { dialog.current.showModal(); }, []);

  return <dialog ref={dialog} className="vision-settings batch-dialog" aria-labelledby="batch-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="vision-heading"><Sparkles size={20}/><h2 id="batch-title">{selectedOnly ? 'Selected decals' : 'Rebuild all decals'}</h2></div>
    {skipped > 0 && <p>Already processing or queued · {skipped} skipped</p>}
    {selectedOnly && <label><input type="checkbox" checked={!analyseOnly} onChange={event => setAnalyseOnly(!event.target.checked)}/> Automatically rebuild and apply artwork</label>}
    {analyseOnly ? <p>Read the selected crops and save new design details and lettering for review. Existing artwork stays unchanged.</p>
      : <p>The app will use your edited descriptions and lettering where available. It will accept the detected design and text automatically for other decals and apply each result.</p>}
    {items.some(item => item.included === false) && <label><input type="checkbox" checked={onlyIncluded} onChange={event => setOnlyIncluded(event.target.checked)}/> Only decals checked for print</label>}
    {!analyseOnly && items.some(item => item.svg) && <label><input type="checkbox" checked={replace} onChange={event => setReplace(event.target.checked)}/> Replace existing rebuilds</label>}
    {plan.length ? <>
      <p><strong>{plan.length} {plan.length === 1 ? 'decal' : 'decals'} · up to {calls} OpenAI {calls === 1 ? 'request' : 'requests'}</strong></p>
      {excluded > 0 && <p>{excluded} {excluded === 1 ? 'decal is' : 'decals are'} unchecked for print. Print settings stay unchanged.</p>}
      <p>Batch model · <strong><VisionModel settings={settings}/></strong></p>
      {references > 0 && <p>{references} reference {references === 1 ? 'image' : 'images'} attached. Each request includes only the references for that decal.</p>}
      <p>Work continues in the background. Keep this tab open. Each request sends one crop{references > 0 ? ' and its attached references' : ''} to OpenAI and may incur charges.</p>
    </> : <p>No decals match these options. Change the selection above to continue.</p>}
    <div className="vision-actions">
      <button className="button outline" onClick={onClose}>Cancel</button>
      <button className="button primary" disabled={!plan.length} onClick={() => onStart(plan, analyseOnly)}>{analyseOnly ? 'Start analysis' : 'Start rebuild'}</button>
    </div>
  </dialog>;
}
