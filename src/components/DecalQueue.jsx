import React, { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import { matchesRequest, rebuildDecals } from '../lib/batchRebuild.js';
import { visionApi } from './Vision.jsx';

// Keep requests in the workspace so closing the editor or changing selection
// never changes which decal receives a result.
export function useDecalQueue(items, onApply, notify) {
  const [jobs, setJobs] = useState([]);
  const [progress, setProgress] = useState(null);
  const [failures, setFailures] = useState([]);
  const active = jobs[0];
  const current = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const pending = new Map();
  for (const job of jobs) {
    for (const { item, controller } of job.plan) {
      if (!controller.signal.aborted && matchesRequest(item, current.get(item.id))) pending.set(item.id, job);
    }
  }

  function enqueue(plan, analyseOnly) {
    const entries = plan.filter(({ item }) => !pending.has(item.id))
      .map(entry => ({ ...entry, controller: new AbortController() }));
    if (!entries.length) return;
    const job = { plan: entries, analyseOnly, controller: new AbortController() };
    setJobs(previous => [...previous, job]);
  }
  function cancel(job) {
    job.controller.abort();
    // Let the active batch finish committing its already completed entries.
    if (job !== active) setJobs(previous => previous.filter(entry => entry !== job));
  }
  function reset() {
    // Let the effect cleanup abort the request after the queue is detached.
    // A user cancellation commits partial results, a project change must not.
    setJobs([]);
    setProgress(null);
    setFailures([]);
  }

  useLayoutEffect(() => {
    if (!jobs.length) return;
    for (const job of jobs) {
      for (const { item, controller } of job.plan) {
        if (!matchesRequest(item, current.get(item.id))) controller.abort();
      }
    }
  }, [current, jobs]);

  const finish = useEffectEvent((job, outcome) => {
    if (job !== active) return;
    const { results, cancelled } = outcome;
    for (const { item, controller } of job.plan) {
      if (controller.signal.aborted || !matchesRequest(item, current.get(item.id))) results.delete(item.id);
    }
    if (results.size) onApply(results);
    if (outcome.failures.length) setFailures(previous => [...previous, ...outcome.failures]);
    const action = job.analyseOnly ? 'analysed' : 'rebuilt';
    const single = job.plan.length === 1;
    const name = job.plan[0].item.name;
    if (single) {
      if (results.size) notify(`${name} ${action}. ${job.analyseOnly ? 'Review the design and lettering.' : 'Use Undo to restore the previous artwork.'}`);
      else if (cancelled) notify(`Cancelled processing for ${name}.`, 'info');
    } else {
      const message = `${results.size} of ${job.plan.length} decals ${action}.`;
      notify(cancelled ? 'Cancelled. ' + message : message, outcome.failures.length ? 'error' : 'success');
    }
    setProgress(null);
    setJobs(previous => previous.filter(entry => entry !== job));
  });

  useEffect(() => {
    if (!active) return;
    const { plan, controller, analyseOnly } = active;
    let disposed = false;
    rebuildDecals(plan, visionApi, controller.signal, setProgress, analyseOnly)
      .then(outcome => { if (!disposed) finish(active, outcome); });
    return () => { disposed = true; controller.abort(); };
  }, [active]);

  return { active, pending, enqueue, reset, cancel, progress, failures, clearFailures: () => setFailures([]) };
}

export default function DecalQueue({ queue }) {
  const { active, pending, progress, failures } = queue;
  if (!active && !failures.length) return null;
  const queued = [...pending.values()].filter(job => job !== active).length;
  return <section className="decal-queue" aria-label="Background processing">
    {active && <>
      <div className="queue-line">
        <LoaderCircle size={15} className="spin"/>
        <strong role="status">{progress ? `${progress.stage} ${progress.name}` : 'Starting…'}</strong>
        <button type="button" className="text-button" onClick={() => queue.cancel(active)}>
          {active.plan.length > 1 ? 'Cancel batch' : 'Cancel'}
        </button>
      </div>
      <progress aria-label="Decal progress" max={active.plan.length}
        value={active.plan.length > 1 ? progress?.completed ?? 0 : undefined}/>
      <span>{(progress?.completed ?? 0) + 1} of {active.plan.length}{queued > 0 && ` · ${queued} queued`} · Keep this tab open</span>
    </>}
    {!!failures.length && <div className="queue-errors" role="alert">
      <button type="button" className="icon-button" aria-label="Dismiss processing errors" onClick={queue.clearFailures}><X size={15}/></button>
      {failures.map(({ name, message }, i) => <p key={i}>{name} — {message}</p>)}
    </div>}
  </section>;
}
