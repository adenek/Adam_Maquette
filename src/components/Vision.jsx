import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Download, KeyRound, LoaderCircle, Scan, Sparkles, X } from 'lucide-react';
import { defaultEffort, effortLabels } from '../lib/reasoning.js';
import { modelLabel } from '../lib/visionModels.js';
import './vision.css';

export function VisionModel({ settings }) {
  return <>{modelLabel} · {effortLabels[settings?.effort ?? defaultEffort]}</>;
}

export async function visionApi(route, body, signal) {
  const response = await fetch('/api/vision/' + route, {
    method: body ? 'POST' : 'GET', signal, cache: 'no-store', keepalive: route === 'settings' && !!body,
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
  const newKey = key.trim();
  const locked = !!job;
  function changeKey(event) {
    const value = event.target.value;
    setKey(value); setError(''); setMessage(''); setRemove(false);
    // Pasting supplies the entire key. For typing, wait for Enter or focus to leave the field.
    if (!configured && !key && value.trim().length >= 12) submit('auto', value.trim());
  }
  function closeSettings() {
    if (locked) return;
    if (!configured && newKey && !error) submit('autoClose');
    else onClose();
  }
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
  async function submit(action, apiKey = newKey) {
    setError(''); setMessage(''); setJob(action);
    try {
      if (action === 'test') {
        const result = await visionApi('test', newKey ? { apiKey: newKey, saveKey: true } : {});
        if (newKey) {
          if (!result.settings?.configured) throw new Error('Connection succeeded. Choose Save settings to keep this key.');
          setKey('');
          onSave(result.settings, action);
        }
        setMessage(`The saved key can access ${modelLabel}.`);
        return;
      }
      const auto = action === 'auto' || action === 'autoClose';
      const body = auto ? { apiKey, onlyIfMissing: true }
        : action === 'remove' ? { removeKey: true } : { apiKey: apiKey || undefined, effort };
      const result = await visionApi('settings', body);
      setKey(''); onSave(result, action);
      if (action !== 'auto') onClose();
    } catch (e) { setError(e.message); }
    finally { setJob(''); }
  }
  return <dialog className="vision-settings" ref={dialog} onCancel={event => {
    event.preventDefault(); closeSettings();
  }} aria-labelledby="vision-title">
    <button className="icon-button vision-close" disabled={locked} onClick={closeSettings} aria-label="Close settings"><X size={18}/></button>
    <div className="vision-heading"><KeyRound size={20}/><h2 id="vision-title">Settings</h2></div>
    <div className="vision-model">
      <span>Model<strong>{modelLabel}</strong></span>
      <label>Reasoning
        <select value={effort} disabled={locked} onChange={event => {
          setSelection(event.target.value); setError(''); setRemove(false);
        }}>
          {Object.entries(effortLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
    </div>
    <p>Applies to analysis and rebuilding, including batches.</p>
    <label className="vision-field">OpenAI API key
      <input type="password" value={key} autoComplete="new-password" spellCheck={false} disabled={locked}
        placeholder={configured ? 'Key saved · enter a new key to replace it' : 'Paste your API key'}
        onChange={changeKey}
        onKeyDown={event => { if (event.key === 'Enter' && !configured && newKey) submit('auto'); }}
        onBlur={event => {
          if (!locked && !configured && newKey && !error && !event.relatedTarget?.closest('button')) submit('auto');
        }}/>
    </label>
    <p role="status">{job.startsWith('auto') ? 'Saving key…' : configured ? 'Key saved for all browsers and projects on this Windows account.' : 'Your first key saves automatically for all browsers and projects on this Windows account.'} Windows encrypts the key and keeps it out of project files.</p>
    <p>Analysis and rebuilding send the selected crop and any attached reference images to OpenAI. Rebuilding also sends your reviewed description and lettering. API charges may apply.</p>
    {configured && <button className="text-button vision-remove" disabled={locked} onClick={() => remove ? submit('remove') : setRemove(true)}>{remove ? 'Confirm removal of saved key' : 'Remove saved key'}</button>}
    {error || settings?.error ? <p role="alert">{error || settings.error}</p> : message && <p role="status">{message}</p>}
    <div className="vision-actions">
      <button className="button outline" disabled={locked || (!newKey && !configured)} onClick={() => submit('test')}>
        {job === 'test' ? 'Checking…' : !newKey ? 'Test connection' : configured ? 'Test & replace key' : 'Test & save key'}
      </button>
      <button className="button primary" disabled={locked || (!newKey && effort === savedEffort)} onClick={() => submit('save')}>{job === 'save' ? 'Saving…' : 'Save settings'}</button>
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

export function VisionRebuild({ ref, item, settings, onSettings, disabled, pending, queued, onStart, onCancel }) {
  const saved = item?.analysis ?? (item?.reconstruction?.kind === 'vision' ? item.reconstruction.settings : null);
  const [review, setReview] = useState(saved);
  const [graphicsOnly, setGraphicsOnly] = useState(!saved?.lettering?.trim());
  const design = review && { description: review.description, lettering: graphicsOnly ? '' : review.lettering };
  useImperativeHandle(ref, () => ({ review: design }));
  function edit(name, value) {
    if (name === 'lettering') setGraphicsOnly(!value.trim());
    setReview(previous => ({ ...previous, [name]: value }));
  }
  const locked = disabled || !!pending || !item?.image;
  return <div className="vision-panel">
    <div className="vision-heading"><Sparkles size={16}/><strong>Rebuild decal</strong>
      <button className="text-button" onClick={onSettings}><VisionModel settings={settings}/></button></div>
    {!settings?.configured ? <>
      <p>{settings?.error || 'Add an OpenAI API key to rebuild lettering, graphics and patterns.'}</p>
      <button type="button" className="button primary" onClick={onSettings}><KeyRound size={14}/>Open settings</button>
    </> : !item ? <p>Select a marking on the image to begin.</p> : <>
      {!review && !pending && <p>Analyse the original crop, check its details, then rebuild it as transparent vector artwork.</p>}
      {review && <>
        <div className="vision-actions">
          <strong>{graphicsOnly ? 'Graphics only' : 'Review the lettering and artwork'}</strong>
          <label><input type="checkbox" checked={graphicsOnly} disabled={locked}
            onChange={event => { setGraphicsOnly(event.target.checked); }}/> No lettering</label>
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
      {pending ? <div className="vision-actions" role="status"><LoaderCircle className="spin" size={15}/>
        {queued ? 'Queued' : 'Processing in the background'}
        <button className="text-button" onClick={onCancel}>{pending.plan.length > 1 ? 'Cancel batch' : 'Cancel'}</button></div> :
        <div className="vision-actions">
            <button type="button" className={review ? 'button outline' : 'button primary'} disabled={locked}
              onClick={() => onStart([{ item }], true)}><Scan size={14}/>{review ? 'Analyse again' : 'Analyse decal'}</button>
            {review && <button type="button" className="button primary" disabled={locked || (graphicsOnly ? !review.description.trim() : !review.lettering.trim())}
              onClick={() => onStart([{ item, design }], false)}><Sparkles size={14}/>Confirm &amp; rebuild</button>}
        </div>}
      <p className="vision-disclosure">Rebuilds apply automatically. Each analysis or rebuild sends the crop{item.references?.length ? ' and its reference images' : ''} to OpenAI and may incur charges.</p>
    </>}
  </div>;
}
