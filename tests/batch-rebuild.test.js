import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesRequest, planRebuild, rebuildDecals } from '../src/lib/batchRebuild.js';

const saved = { description: 'Small black lettering', lettering: 'A' };
const items = [
  { id: 'a', name: 'First', image: 'original-1', quantity: 3, included: false },
  { id: 'b', name: 'Second', image: 'original-2', included: true },
  { id: 'c', name: 'Third', image: 'original-3', svg: 'previous', reconstruction: { kind: 'vision', settings: saved } },
];
const build = ({ description, lettering }) => ({ svg: '<svg/>', settings: { description, lettering } });
const noop = () => {};

test('background results tolerate print changes but reject deleted, resized or replaced artwork', () => {
  const original = { ...items[2], box: { x: 1, y: 1, width: 10, height: 20 } };
  assert.ok(matchesRequest(original, { ...original, included: false, quantity: 3, scale: 2, name: 'Renamed' }));
  assert.equal(matchesRequest(original, undefined), false);
  for (const change of [{ id: 'new' }, { box: { ...original.box, x: 2 } }, { image: 'new crop' },
    { references: ['new reference'] }, { analysis: saved }, { reconstruction: null }, { svg: 'new art' }]) {
    assert.equal(matchesRequest(original, { ...original, ...change }), false);
  }
});

test('references stay with their own crop for both stages and reviewed rebuilds', async () => {
  const plan = planRebuild([
    { ...items[0], references: ['close-up', 'side view'] },
    items[1],
    { ...items[2], references: ['label'] },
  ], { replace: true });
  const calls = [];
  await rebuildDecals(plan, async (stage, body) => {
    calls.push([stage, body.image, body.references]);
    return stage === 'inspect' ? saved : build(body);
  }, new AbortController().signal, noop);
  assert.deepEqual(calls, [
    ['inspect', 'original-1', ['close-up', 'side view']],
    ['rebuild', 'original-1', ['close-up', 'side view']],
    ['inspect', 'original-2', undefined],
    ['rebuild', 'original-2', undefined],
    ['rebuild', 'original-3', ['label']],
  ]);
});

test('removing a queued crop or changing an active crop skips its remaining requests and continues the batch', async () => {
  const plan = planRebuild(items, { replace: true }).map(entry => ({ ...entry, controller: new AbortController() }));
  plan[1].controller.abort();
  const calls = [];
  const outcome = await rebuildDecals(plan, async (stage, body, signal) => {
    calls.push([stage, body.image]);
    if (stage === 'inspect') {
      plan[0].controller.abort();
      assert.equal(signal.aborted, true);
      return saved;
    }
    return build(body);
  }, new AbortController().signal, noop);
  assert.deepEqual(calls, [['inspect', 'original-1'], ['rebuild', 'original-3']]);
  assert.deepEqual([...outcome.results.keys()], ['c']);
  assert.deepEqual(outcome.failures, []);
});

test('analysis only inspects the selected crops and saves reviews for later rebuilding', async () => {
  const calls = [];
  const chosen = [items[0], items[2]];
  const analysis = { ...saved, uncertainty: 'Check the first letter' };
  const plan = planRebuild(chosen, { replace: true });
  const outcome = await rebuildDecals(plan, async (stage, body) => {
    calls.push([stage, body.image]);
    return analysis;
  }, new AbortController().signal, noop, true);
  assert.deepEqual(calls, [['inspect', 'original-1'], ['inspect', 'original-3']]);
  assert.deepEqual([...outcome.results.keys()], ['a', 'c']);
  assert.deepEqual(outcome.results.get('c'), { analysis });
  assert.equal(planRebuild([{ ...items[0], ...outcome.results.get('a') }], {})[0].design, analysis);
});

test('all regions are eligible once, existing artwork is protected until explicitly replaced', () => {
  assert.deepEqual(planRebuild(items, {}).map(entry => entry.item.id), ['a', 'b']);
  const plan = planRebuild(items, { onlyIncluded: true, replace: true });
  assert.deepEqual(plan.map(entry => entry.item.id), ['b', 'c']);
  assert.deepEqual(plan[1].design, saved);
});

test('batch uses original crops, honours current lettering edits and keeps saved designs', async () => {
  const review = { description: 'A stripe', lettering: '' };
  const plan = planRebuild(items, { replace: true, selectedId: 'b', review });
  const calls = [];
  const request = async (stage, body) => {
    calls.push([stage, body]);
    return stage === 'inspect' ? { description: 'Automatic', lettering: 'C' } : build(body);
  };
  const { results, failures } = await rebuildDecals(plan, request, new AbortController().signal, noop);
  assert.deepEqual(calls, [
    ['inspect', { image: 'original-1' }],
    ['rebuild', { image: 'original-1', confirmed: true, description: 'Automatic', lettering: 'C' }],
    ['rebuild', { image: 'original-2', confirmed: true, ...review }],
    ['rebuild', { image: 'original-3', confirmed: true, ...saved }],
  ]);
  assert.equal(results.size, 3);
  assert.deepEqual(results.get('b').reconstruction, { kind: 'vision', settings: review });
  assert.equal(items[2].svg, 'previous');
  assert.deepEqual(failures, []);
});

test('cancellation keeps finished results and stops before sending another crop', async () => {
  const controller = new AbortController();
  const calls = [];
  const request = async (stage, body) => {
    calls.push(stage);
    if (body.image === 'original-2') controller.abort();
    return stage === 'inspect' ? saved : build(body);
  };
  const outcome = await rebuildDecals(planRebuild(items, { replace: true }), request, controller.signal, noop);
  assert.equal(outcome.cancelled, true);
  assert.deepEqual([...outcome.results.keys()], ['a']);
  assert.deepEqual(calls, ['inspect', 'rebuild', 'inspect']);
  assert.deepEqual(outcome.failures, []);
});

test('individual invalid crops are skipped while a service failure stops the queue', async () => {
  for (const [status, successCount] of [[422, 1], [502, 0]]) {
    const request = async (stage, body) => {
      if (body.image === 'original-1') throw Object.assign(new Error('Failed'), { status });
      return stage === 'inspect' ? saved : build(body);
    };
    const outcome = await rebuildDecals(planRebuild(items, {}), request, new AbortController().signal, noop);
    assert.deepEqual(outcome.failures, [{ name: 'First', message: 'Failed' }]);
    assert.equal(outcome.results.size, successCount);
  }
});
