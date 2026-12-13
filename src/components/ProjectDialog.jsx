import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Download, FileImage, FolderOpen, Save, Upload, X } from 'lucide-react';
import './projects.css';

export async function projectRequest(query = '', body) {
  const response = await fetch('/api/projects' + query, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Decal-Studio': 'projects', 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    cache: 'no-store',
  });
  const result = await response.json();
  if (result.error === 'Unknown API route.') throw new Error('Restart Decal Studio to enable local projects.');
  if (!response.ok) throw new Error(result.error || 'Could not access your local projects.');
  return result;
}

export default function ProjectDialog({ mode, current, source, busy, onClose, onOpen, onSave, onImport, onDownload, onCopy }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState('');
  const saving = mode === 'save';
  const [name, setName] = useState(() => (current ? current.name + ' copy' : source?.name.replace(/\.[^.]+$/, '') || 'My decals').slice(0, 80));
  useEffect(() => {
    dialog.current.showModal();
    input.current?.select();
    if (!saving) projectRequest().then(setProjects).catch(error => setError(error.message));
  }, [saving]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    try { await onSave({ name: name.trim() }); }
    catch (error) { setError(error.message); }
  }

  return <dialog className="project-dialog" ref={dialog} aria-labelledby="project-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header>
      {saving ? <Save size={21}/> : <FolderOpen size={22}/>}
      <h2 id="project-title">{saving ? current ? 'Save a copy' : 'Save project' : 'Open project'}</h2>
      <button className="icon-button" disabled={busy} onClick={onClose} aria-label="Close project menu"><X size={19}/></button>
    </header>
    {saving ? <form onSubmit={submit}>
      <label>Project name
        <input ref={input} value={name} onChange={event => setName(event.target.value)} required maxLength={80} disabled={busy}/>
      </label>
      <p>Saved on this computer. Choose Open project to return to it later.</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" className="button outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={!name.trim() || busy}><Save size={15}/>{busy ? 'Saving…' : 'Save locally'}</button>
      </footer>
    </form> : <>
      <p>On this computer</p>
      {error && <p role="alert">{error}</p>}
      {!error && <div className="project-list">
        {!projects ? <p>Loading projects…</p> : !projects.length ?
          <p>No saved projects yet. Choose Save in the toolbar to add one.</p> :
          projects.map(project => <button key={project.name} disabled={busy} onClick={() => onOpen(project.name)}>
            <FileImage size={20}/>
            <span><strong>{project.name}</strong><small>{new Date(project.updatedAt).toLocaleString()}</small></span>
            {project.name === current?.name && <b>Current</b>}<ArrowRight size={16}/>
          </button>)}
      </div>}
      <footer>
        <button className="button outline" disabled={busy} onClick={onImport}><Upload size={15}/>Import JSON</button>
        <button className="button outline" disabled={busy || !source} onClick={onDownload}><Download size={15}/>Download JSON</button>
        {current && <button className="button primary" disabled={busy} onClick={onCopy}><Save size={15}/>Save a copy</button>}
      </footer>
    </>}
  </dialog>;
}
