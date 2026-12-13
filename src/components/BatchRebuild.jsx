import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { planRebuild, rebuildDecals } from '../lib/batchRebuild.js';
import { visionApi } from './Vision.jsx';

export default function BatchRebuild({ items, selectedId, review, onApply, onClose }) {
  const dialog = useRef(null);
  const controller = useRef(null);
  const [replace, setReplace] = useState(false);
  const [onlyIncluded, setOnlyIncluded] = useState(false);
  const [progress, setProgress] = useState(null);
  const [summary, setSummary] = useState(null);
  const plan = planRebuild(items, { selectedId, review, replace, onlyIncluded });
  const calls = plan.reduce((count, entry) => count + (entry.design ? 1 : 2), 0);
  const excluded = plan.filter(({ item }) => item.included === false).length;
  useEffect(() => {
    dialog.current.showModal();
    return () => controller.current?.abort();
  }, []);

  async function start() {
    if (!plan.length || controller.current) return;
    controller.current = new AbortController();
    const outcome = await rebuildDecals(plan, visionApi, controller.current.signal, setProgress);
    if (outcome.results.size) onApply(outcome.results);
    setSummary({ ...outcome, total: plan.length });
  }

  return <dialog ref={dialog} className="vision-settings batch-dialog" aria-labelledby="batch-title"
    onCancel={event => {
      event.preventDefault();
      if (progress && !summary) controller.current.abort();
      else onClose();
    }}>
    <div className="vision-heading"><Sparkles size={20}/><h2 id="batch-title">Rebuild all decals</h2></div>
    {summary ? <>
      <p role="status">{summary.cancelled ? 'Cancelled. ' : ''}{summary.results.size} of {summary.total} rebuilt and applied.
        {' '}Other decals are unchanged.</p>
      {summary.failures.map(({ name, message }, i) => <p role="alert" key={i}>{name} — {message}</p>)}
      {!!summary.results.size && <p>Check the artwork before printing. Undo reverses this batch in one step.</p>}
      <button className="button primary full" onClick={onClose}>Done</button>
    </> : progress ? <>
      <p role="status">{progress.stage} {progress.name} · {progress.completed + 1} of {plan.length}</p>
      <progress value={progress.completed} max={plan.length}/>
      <p>Cancelling keeps completed decals. Requests already sent may still be billed.</p>
      <button className="button outline full" onClick={() => controller.current.abort()}>Cancel rebuild</button>
    </> : <>
      <p>The app will use your edited descriptions and lettering where available. It will accept the detected design and text automatically for other decals and apply each result.</p>
      {items.some(item => item.included === false) && <label><input type="checkbox" checked={onlyIncluded} onChange={event => setOnlyIncluded(event.target.checked)}/> Only decals checked for print</label>}
      {items.some(item => item.svg) && <label><input type="checkbox" checked={replace} onChange={event => setReplace(event.target.checked)}/> Replace existing rebuilds</label>}
      {plan.length ? <>
        <p><strong>{plan.length} {plan.length === 1 ? 'decal' : 'decals'} · up to {calls} OpenAI {calls === 1 ? 'request' : 'requests'}</strong></p>
        {excluded > 0 && <p>{excluded} {excluded === 1 ? 'decal is' : 'decals are'} unchecked for print. Rebuilding keeps those print settings.</p>}
        <p>Each request sends one original crop. API charges may apply.</p>
      </> : <p>No decals match these options. Change the selection above to continue.</p>}
      <div className="vision-actions">
        <button className="button outline" onClick={onClose}>Cancel</button>
        <button className="button primary" disabled={!plan.length} onClick={start}>Start rebuild</button>
      </div>
    </>}
  </dialog>;
}
