import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Check, Download, KeyRound, LoaderCircle, Scan, Sparkles, X } from 'lucide-react';
import { defaultEffort, effortLabels } from '../lib/reasoning.js';
import { defaultModel, modelLabels } from '../lib/visionModels.js';
import './vision.css';

export function VisionModel({ settings }) {
  return <>{modelLabels[settings?.model ?? defaultModel]} · {effortLabels[settings?.effort ?? defaultEffort]}</>;
}

function ModelSelect({ value, onChange, disabled, savedModel }) {
  return <select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    {Object.entries(modelLabels).map(([id, name]) =>
      <option key={id} value={id}>{name}{id === savedModel ? ' (default)' : ''}</option>)}
  </select>;
}

export async function visionApi(route, body, signal) {
  const response = await fetch('/api/vision/' + route, {
    method: body ? 'POST' : 'GET', signal, cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  if (response.status === 404) throw new Error('Restart Decal Studio to load the updated AI server.');
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Request failed. Please retry.'), { status: response.status });
  return result;
}

export function VisionSettings({ settings, onSave, onClose }) {
  const dialog = useRef(null);
  const [key, setKey] = useState('');
  const [modelChoice, setModelChoice] = useState(null);
  const savedModel = settings?.model ?? defaultModel;
  const model = modelChoice ?? savedModel;
  const [selection, setSelection] = useState(null);
  const savedEffort = settings?.effort ?? defaultEffort;
  const effort = selection ?? savedEffort;
  const [job, setJob] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [remove, setRemove] = useState(false);
  const [update, setUpdate] = useState(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  const configured = settings?.configured;
  const locked = !!job;
  async function updateApp() {
    const revision = update?.status === 'available' ? update.revision : undefined;
    setJob(revision ? 'install' : 'check');
    setError(''); setMessage(''); setRemove(false);
    try {
      const response = await fetch('/api/update', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Decal-Studio': 'update' },
        body: JSON.stringify({ revision }),
      });
      if (response.status === 404) throw new Error('Restart Decal Studio with launch.bat to enable updates.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setUpdate(result);
    } catch (e) {
      setUpdate({ error: e.message || 'Update failed. Please try again.' });
    } finally { setJob(''); }
  }
  async function submit(action) {
    setError(''); setMessage(''); setJob(action);
    try {
      const credentials = key.trim() ? { apiKey: key.trim() } : {};
      const result = action === 'test'
        ? await visionApi('test', { ...credentials, model })
        : await visionApi('settings', action === 'remove' ? { removeKey: true } : { ...credentials, model, effort });
      if (action === 'test') setMessage(`This key can access ${modelLabels[model]}.`);
      else { setKey(''); onSave(result, action); onClose(); }
    } catch (e) { setError(e.message); }
    finally { setJob(''); }
  }
  return <dialog className="vision-settings" ref={dialog} onCancel={event => {
    event.preventDefault(); if (!locked) onClose();
  }} aria-labelledby="vision-title">
    <button className="icon-button vision-close" disabled={locked} onClick={onClose} aria-label="Close settings"><X size={18}/></button>
    <div className="vision-heading"><KeyRound size={20}/><h2 id="vision-title">Settings</h2></div>
    <div className="vision-model">
      <label>Model
        <ModelSelect value={model} disabled={locked} onChange={value => {
          setModelChoice(value); setError(''); setMessage(''); setRemove(false);
        }}/>
      </label>
      <label>Reasoning
        <select value={effort} disabled={locked} onChange={event => {
          setSelection(event.target.value); setError(''); setRemove(false);
        }}>
          {Object.entries(effortLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
    </div>
    <p>Applies to analysis and rebuilding, including batches. Models are listed from lowest to highest token price.</p>
    <label className="vision-field">OpenAI API key
      <input type="password" value={key} autoComplete="new-password" spellCheck={false} disabled={locked}
        placeholder={configured ? 'Key saved · enter a new key to replace it' : 'Paste your API key'}
        onChange={event => { setKey(event.target.value); setError(''); setMessage(''); setRemove(false); }}/>
    </label>
    <p>Windows encrypts the key for this user account. Saved projects never include it.</p>
    <p>Analyse sends the selected crop to OpenAI. Rebuild sends it again with the reviewed description and lettering. API charges may apply.</p>
    {configured && <button className="text-button vision-remove" disabled={locked} onClick={() => remove ? submit('remove') : setRemove(true)}>{remove ? 'Confirm removal of saved key' : 'Remove saved key'}</button>}
    {error || settings?.error ? <p role="alert">{error || settings.error}</p> : message && <p role="status">{message}</p>}
    <div className="vision-actions">
      <button className="button outline" disabled={locked || (!key.trim() && !configured)} onClick={() => submit('test')}>{job === 'test' ? 'Checking…' : 'Test connection'}</button>
      <button className="button primary" disabled={locked || (!key.trim() && effort === savedEffort && model === savedModel)} onClick={() => submit('save')}>{job === 'save' ? 'Saving…' : 'Save settings'}</button>
    </div>
    <section className="app-update" aria-label="App updates">
      <strong>Decal Studio updates</strong>
      <p role={update?.error ? 'alert' : 'status'}>
        {update?.error || (update?.status === 'installed' ? 'Update installed. Save any open work, stop the server with Ctrl+C, then run launch.bat again.'
          : update?.status === 'available' ? 'A new version is available. Save open work before restarting. Your saved projects and settings will stay in place.'
          : update?.status === 'current' ? 'Decal Studio is up to date.'
          : 'Check GitHub for a new version. Your projects and settings stay on this computer.')}
      </p>
      {update?.status !== 'installed' && <button className="button outline" disabled={locked} onClick={updateApp}>
        <Download size={15}/>{job === 'check' ? 'Checking…' : job === 'install' ? 'Updating…' :
          update?.status === 'available' ? 'Install update' : 'Update from GitHub'}
      </button>}
    </section>
  </dialog>;
}

export function VisionRebuild({ ref, item, original, settings, onSettings, disabled, onPreview, onApply }) {
  const savedModel = settings?.model ?? defaultModel;
  const [override, setOverride] = useState(null);
  const model = override ?? savedModel;
  const saved = item?.analysis ?? (item?.reconstruction?.kind === 'vision' ? item.reconstruction.settings : null);
  const [review, setReview] = useState(saved);
  const [graphicsOnly, setGraphicsOnly] = useState(!saved?.lettering?.trim());
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [job, setJob] = useState('');
  useImperativeHandle(ref, () => ({
    working: !!job,
    review: review && { description: review.description, lettering: graphicsOnly ? '' : review.lettering },
  }));
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  function discard() { setDraft(null); onPreview(null); }
  function edit(name, value) {
    if (name === 'lettering') setGraphicsOnly(!value.trim());
    setReview(previous => ({ ...previous, [name]: value }));
    discard(); setError('');
  }
  async function run(stage) {
    const current = new AbortController();
    request.current = current;
    setError(''); setJob(stage);
    try {
      const body = stage === 'inspect' ? { image: original }
        : { image: original, confirmed: true, description: review.description, lettering: graphicsOnly ? '' : review.lettering };
      const result = await visionApi(stage, { ...body, model }, current.signal);
      if (current.signal.aborted) return;
      if (stage === 'inspect') { discard(); setReview(result); setGraphicsOnly(!result.lettering.trim()); }
      else { setDraft({ result, model }); onPreview(result.svg); }
    } catch (e) { if (!current.signal.aborted) setError(e.message); }
    finally { if (request.current === current) setJob(''); }
  }
  const locked = disabled || !!job || !original;
  return <div className="vision-panel">
    <div className="vision-heading"><Sparkles size={16}/><strong>Rebuild decal</strong>
      <button className="text-button" onClick={onSettings}>{effortLabels[settings?.effort ?? defaultEffort]} reasoning</button></div>
    {!settings?.configured ? <>
      <p>{settings?.error || 'Add an OpenAI API key to rebuild lettering, graphics and patterns.'}</p>
      <button type="button" className="button primary" onClick={onSettings}><KeyRound size={14}/>Open settings</button>
    </> : !item ? <p>Select a marking on the image to begin.</p> : <>
      <label className="decal-model">Model for this decal
        <ModelSelect value={model} savedModel={savedModel} disabled={locked} onChange={value => {
          setOverride(value === savedModel ? null : value); setError('');
        }}/>
      </label>
      {!review && <p>Analyse the original crop, check its details, then rebuild it as transparent vector artwork.</p>}
      {review && <>
        <div className="vision-actions">
          <strong>{graphicsOnly ? 'Graphics only' : 'Review the lettering and artwork'}</strong>
          <label><input type="checkbox" checked={graphicsOnly} disabled={locked}
            onChange={event => { discard(); setError(''); setGraphicsOnly(event.target.checked); }}/> No lettering</label>
        </div>
        <div className="vision-review">
        <label className="vision-field">Design details
          <textarea maxLength={2000} rows={2} value={review.description} disabled={locked} onChange={e=>edit('description',e.target.value)}/>
        </label>
        {graphicsOnly && review.lettering.trim() ? <p>Lettering will be omitted. Uncheck “No lettering” to restore it.</p> :
          <label className="vision-field">Confirm lettering
            <textarea maxLength={2000} rows={2} value={review.lettering} disabled={locked} placeholder={graphicsOnly ? 'Graphics only. Type any missed text here.' : 'Enter the exact text'} onChange={e=>edit('lettering',e.target.value)}/>
          </label>}
        </div>
      </>}
      {review?.uncertainty && <p className="vision-note">{review.uncertainty}</p>}
      {error && <p role="alert">{error}</p>}
      {job ? <div className="vision-actions" role="status"><LoaderCircle className="spin" size={15}/>
        {job === 'inspect' ? 'Reading the selected crop…' : 'Drawing the vector artwork…'}
        <button className="text-button" onClick={() => request.current?.abort()}>Cancel</button></div> :
        <div className="vision-actions">
          {draft ? <>
            {draft.model !== model && <button type="button" className="button outline full" disabled={locked}
              onClick={() => run('rebuild')}>Retry with {modelLabels[model]}</button>}
            <button type="button" className="button outline" onClick={discard}>Discard preview</button>
            <button type="button" className="button primary" disabled={disabled} onClick={() => {
              onApply({kind:'vision', ...draft.result}); setDraft(null); setReview(draft.result.settings);
            }}><Check size={14}/>Apply rebuild</button>
          </> : <>
            <button type="button" className={review ? 'button outline' : 'button primary'} disabled={locked}
              onClick={() => run('inspect')}><Scan size={14}/>{review ? 'Analyse again' : 'Analyse decal'}</button>
            {review && <button type="button" className="button primary" disabled={locked || (graphicsOnly ? !review.description.trim() : !review.lettering.trim())}
              onClick={() => run('rebuild')}><Sparkles size={14}/>Confirm &amp; rebuild</button>}
          </>}
        </div>}
      <p className="vision-disclosure">{draft ? `Preview by ${modelLabels[draft.model]}. Only applied artwork is printed.` : 'Analyse and rebuild each send the selected crop to OpenAI. API charges may apply.'}</p>
    </>}
  </div>;
}
