import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Download, FileImage, FolderOpen, Pencil, Save, Upload, X } from 'lucide-react';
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

export default function ProjectDialog({ mode, current, source, busy, onClose, onOpen, onSave, onRename, onImport, onDownload, onCopy }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [name, setName] = useState(() => current ? current.name.slice(0, 75).trimEnd() + ' copy'
    : (source?.name.replace(/\.[^.]+$/, '') || 'My decals').slice(0, 80));
  const naming = mode !== 'open' || !!renaming;
  const title = renaming ? 'Rename project' : mode === 'saveAs' ? 'Save As' : mode === 'save' ? 'Save project' : 'Open project';
  const action = renaming ? (busy ? 'Renaming…' : 'Rename') : (busy ? 'Saving…' : 'Save locally');
  const Icon = renaming ? Pencil : naming ? Save : FolderOpen;
  useEffect(() => {
    dialog.current.showModal();
    if (mode === 'open') projectRequest().then(setProjects).catch(error => setError(error.message));
  }, [mode]);
  useEffect(() => { input.current?.select(); }, [naming]);

  function cancel() {
    if (!renaming) return onClose();
    setRenaming(null);
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    try {
      if (renaming) {
        const renamed = await onRename(renaming, name.trim());
        setProjects(list => list.map(project => project === renaming ? renamed : project));
        setRenaming(null);
      } else {
        await onSave({ name: name.trim() });
      }
    } catch (error) { setError(error.message); }
  }

  return <dialog className="project-dialog" ref={dialog} aria-labelledby="project-title"
    onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
    <header>
      <Icon size={21}/>
      <h2 id="project-title">{title}</h2>
      <button className="icon-button" disabled={busy} onClick={onClose} aria-label="Close project menu"><X size={19}/></button>
    </header>
    {naming ? <form onSubmit={submit}>
      <label>Project name
        <input ref={input} value={name} onChange={event => setName(event.target.value)} required maxLength={80} disabled={busy}/>
      </label>
      <p>{renaming ? 'Only the file name will change. Unsaved edits stay in the editor.'
        : current ? 'The original stays unchanged. Future saves will update the new project.'
        : 'Saved on this computer. Choose Open project to return to it later.'}</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" className="button outline" onClick={cancel} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={!name.trim() || name.trim() === renaming?.name || busy}>
          <Icon size={15}/>{action}
        </button>
      </footer>
    </form> : <>
      <p>On this computer</p>
      {error && <p role="alert">{error}</p>}
      {!error && <div className="project-list">
        {!projects ? <p>Loading projects…</p> : !projects.length ?
          <p>No saved projects yet. Choose Save in the toolbar to add one.</p> :
          projects.map(project => <div className="project-row" key={project.name}>
            <button disabled={busy} onClick={() => onOpen(project.name)}>
              <FileImage size={20}/>
              <span><strong>{project.name}</strong><small>{new Date(project.updatedAt).toLocaleString()}</small></span>
              {project.name === current?.name && <b>Current</b>}<ArrowRight size={16}/>
            </button>
            <button disabled={busy} aria-label={'Rename ' + project.name}
              onClick={() => { setRenaming(project); setName(project.name); }}>
              <Pencil size={14}/>Rename
            </button>
          </div>)}
      </div>}
      <footer>
        <button className="button outline" disabled={busy} onClick={onImport}><Upload size={15}/>Import JSON</button>
        <button className="button outline" disabled={busy || !source} onClick={onDownload}><Download size={15}/>Download JSON</button>
        {current && <button className="button primary" disabled={busy} onClick={onCopy}><Save size={15}/>Save a copy</button>}
      </footer>
    </>}
  </dialog>;
}
