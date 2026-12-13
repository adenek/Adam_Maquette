// Capture the scope once. A decal's print quantity never multiplies API calls.
export function planRebuild(items, { replace, onlyIncluded, selectedId, review }) {
  return items.filter(item => (replace || !item.svg) && (!onlyIncluded || item.included !== false))
    .map(item => {
      const saved = item.analysis ?? (item.reconstruction?.kind === 'vision' ? item.reconstruction.settings : null);
      const design = item.id === selectedId && review ? review : saved;
      return { item, design };
    });
}

// Changing the source images or analysis invalidates a request. Print edits do not.
export function matchesRequest(original, current) {
  return current?.id === original.id && current.image === original.image &&
    current.references === original.references && current.box === original.box && current.analysis === original.analysis &&
    current.reconstruction === original.reconstruction && current.svg === original.svg;
}

export async function rebuildDecals(plan, request, signal, onProgress, analyseOnly = false) {
  const results = new Map();
  const failures = [];
  for (const [index, { item, design, controller }] of plan.entries()) {
    if (signal.aborted) break;
    const itemSignal = controller ? AbortSignal.any([signal, controller.signal]) : signal;
    if (itemSignal.aborted) continue;
    const progress = stage => onProgress({ stage, name: item.name, completed: index });
    try {
      const images = { image: item.image };
      if (item.references?.length) images.references = item.references;
      if (!design || analyseOnly) progress('Analysing');
      const analysis = design && !analyseOnly ? design : await request('inspect', images, itemSignal);
      if (itemSignal.aborted) continue;
      if (analyseOnly) {
        results.set(item.id, { analysis });
        continue;
      }
      const { description, lettering } = analysis;
      progress('Rebuilding');
      const result = await request('rebuild', { ...images, confirmed: true, description, lettering }, itemSignal);
      if (itemSignal.aborted) continue;
      if (!result?.svg) throw new Error('No vector returned.');
      results.set(item.id, { svg: result.svg, reconstruction: { kind: 'vision', settings: result.settings }, analysis: undefined });
    } catch (error) {
      if (itemSignal.aborted) continue;
      failures.push({ name: item.name, message: error.message });
      // Skip an unreadable crop, but stop on a service, quota or connection failure.
      if (![400, 413, 422].includes(error.status)) break;
    }
  }
  return { results, failures, cancelled: signal.aborted };
}
