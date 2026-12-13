import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, FilePlus2, FolderOpen, Layers, Redo2, Save, Undo2, X } from 'lucide-react';
import { arrange, arrangeSelection, compactSheets, defaults, duplicate, groups, layoutProblem, rotateGroup, newCopies, setQuantities, uid } from '../lib/composition.js';
import { spacingProblem } from '../lib/geometry.js';
import { composePdf } from '../lib/pdfArtwork.js';
import { importPdfs, openComposition, saveComposition } from '../lib/pdfSources.js';
import { selectIds } from '../lib/selection.js';
import { placePaste } from '../lib/printLayout.js';
import { download } from '../lib/export.js';
import PrintPreview from './PrintPreview.jsx';
import PackingControls from './PackingControls.jsx';
import './pdfComposer.css';

const empty = { files: [], pages: [], regions: [], copies: [], settings: defaults };
const size = p => +p.width.toFixed(2) + ' × ' + +p.height.toFixed(2) + ' mm';
const papers = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] };

function DecalImage({ page, box, turn = 0 }) {
  const { x, y, width, height } = box;
  const transform = ['', 'translate(' + height + ' 0) rotate(90)', 'translate(' + width + ' ' + height + ') rotate(180)', 'translate(0 ' + width + ') rotate(270)'][turn];
  return <g transform={transform}>
    <svg width={width} height={height} viewBox={[x, y, width, height].join(' ')} overflow="hidden">
      <use href={'#pc-page-' + page.id}/>
    </svg>
  </g>;
}

function Field({ label, value, min = 0, max = 100, onChange }) {
  return <label className="pc-field">{label}<input type="number" min={min} max={max} step="any"
    key={value} defaultValue={value} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
    onBlur={e => {
      const n = e.target.valueAsNumber;
      e.target.value = value;
      if (n >= min && n <= max && n !== value) onChange(n);
    }}/></label>;
}

export default function PdfComposer({ open, onClose }) {
  const dialog = useRef(null), input = useRef(null), saved = useRef(null), anchor = useRef(null);
  const [state, setState] = useState(empty);
  const [past, setPast] = useState([]), [future, setFuture] = useState([]);
  const [printing, setPrinting] = useState(false);
  const [sheet, setSheet] = useState(0), [pageId, setPageId] = useState(null);
  const [selected, setSelected] = useState([]);
  const [draw, setDraw] = useState(false);
  const [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [quantity, setQuantity] = useState('1');
  const { files, pages, copies, regions, settings } = state;
  const current = pages.find(p => p.id === pageId) ?? pages[0];
  const byPage = new Map(pages.map(p => [p.id, p]));
  const decals = new Map(regions.map(r => [r.id, r]));
  const counts = new Map();
  for (const p of copies) counts.set(p.regionId, (counts.get(p.regionId) ?? 0) + 1);
  const sheets = Math.max(0, ...copies.map(p => p.page + 1));
  const index = Math.max(0, Math.min(sheet, sheets - 1));
  const all = printing ? copies.toSorted((a, b) => a.page - b.page)
    : pages.flatMap(page => regions.filter(r => r.pageId === page.id));
  const ids = new Set(selected);
  const chosen = all.filter(p => ids.has(p.id));
  const problem = layoutProblem(copies, settings);
  const warning = settings.freePlacement && spacingProblem(copies, settings.gap);
  const reserve = settings.testSquare ? 16 : 0;
  const area = (settings.width - settings.margin * 2) * (settings.height - settings.margin * 2 - reserve);
  const usage = area > 0 && sheets ? copies.reduce((sum, p) => sum + p.width * p.height, 0) / area / sheets : 0;
  const visible = printing ? copies.filter(p => p.page === index) : regions.filter(p => p.pageId === current?.id);
  const placements = visible.map((p, i) => ({ ...(printing ? p : p.box), instanceId: p.id, name: 'decal ' + (i + 1) }));
  const locked = chosen.some(p => p.locked);
  const canPack = printing && groups(visible.filter(p => ids.has(p.id) && !p.locked)).size > 1;
  const quantityValid = Number.isInteger(+quantity) && +quantity >= 1 && +quantity <= 100;

  useEffect(() => {
    if (open) dialog.current.showModal();
    else dialog.current.close();
  }, [open]);

  function commit(changes, next = []) {
    setPast([...past.slice(-29), state]); setFuture([]);
    const updated = { ...state, ...changes };
    if (changes.copies) updated.copies = compactSheets(changes.copies);
    setState(updated); setSelected(next); setMessage(''); setDraw(false);
  }
  function history(redo) {
    const stack = redo ? future : past;
    if (!stack.length) return;
    if (redo) { setPast([...past, state]); setFuture(stack.slice(0, -1)); }
    else { setFuture([...future, state]); setPast(stack.slice(0, -1)); }
    setState(stack.at(-1)); setSelected([]); setDraw(false); setMessage('');
  }
  function switchView(print, selection = []) {
    setPrinting(print); setSelected(selection); setMessage(''); setDraw(false); anchor.current = null;
  }
  async function run(label, action) {
    if (busy) return;
    setBusy(label); setMessage('');
    try { await action(); } catch (error) { setMessage(error.message); }
    finally { setBusy(''); }
  }
  function load(list) {
    const incoming = Array.from(list);
    if (!incoming.length) return;
    run('Reading PDFs…', async () => {
      const added = await importPdfs(incoming, state);
      commit({ files: files.concat(added.files), pages: pages.concat(added.pages), regions: regions.concat(added.regions) });
      switchView(false, added.regions.map(r => r.id)); setPageId(added.pages[0].id);
    });
  }
  function reopen(file) {
    if (!file) return;
    run('Opening composition…', async () => {
      const loaded = await openComposition(file);
      commit(loaded); switchView(!!loaded.copies.length);
      setSheet(0); setPageId(loaded.pages[0].id);
    });
  }
  function expand(hits, items = printing ? copies : null) {
    if (!items) return hits;
    const set = new Set(hits);
    const groupIds = new Set(items.filter(p => p.group && set.has(p.id)).map(p => p.group));
    return items.filter(p => set.has(p.id) || groupIds.has(p.group)).map(p => p.id);
  }
  function choose(p, event) {
    const from = all.findIndex(item => item.id === anchor.current);
    const to = all.indexOf(p);
    if (event.shiftKey && from >= 0) {
      const range = all.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSelected(selectIds(selected, expand(range.map(item => item.id)), { shiftKey: true }));
    } else {
      anchor.current = p.id;
      setSelected(selectIds(selected, expand([p.id]), event));
    }
    if (printing) setSheet(p.page);
    else setPageId(p.pageId);
  }
  function changePage(page) { setPageId(page.id); setDraw(false); }
  function addBox(rect) {
    const x = Math.max(0, rect.x), y = Math.max(0, rect.y);
    const width = Math.min(current.width, rect.x + rect.width) - x;
    const height = Math.min(current.height, rect.y + rect.height) - y;
    if (width < 0.1 || height < 0.1) return setMessage('Draw a rectangle inside the source page.');
    if (regions.length >= 5000) return setMessage('Use up to 5,000 source decals.');
    const region = { id: uid(), pageId: current.id, box: { x, y, width, height } };
    commit({ regions: [...regions, region] }, [region.id]);
  }
  function remove() {
    if (!chosen.length) return;
    if (printing) reflow({ copies: copies.filter(p => !ids.has(p.id)) });
    else if (chosen.some(r => counts.has(r.id))) setMessage('Remove the corresponding print copies before deleting their source regions.');
    else commit({ regions: regions.filter(r => !ids.has(r.id)) });
  }
  function applyCopies(next, selection = selected) {
    const issue = layoutProblem(next, settings);
    if (issue) return setMessage(issue);
    commit({ copies: next }, selection);
  }
  function pasteCopies(copied) {
    try {
      if (copied.some(p => !decals.has(p.regionId))) throw new Error('The copied decal is no longer available.');
      const extra = duplicate(copied.map(({ instanceId, name, ...copy }) => copy));
      if (settings.autoRepack) return pack([...copies, ...extra], undefined, extra.map(p => p.id));
      const pasted = placePaste(extra, visible, index, sheets, settings);
      const next = [...copies, ...pasted];
      const issue = layoutProblem(next, settings);
      if (issue) return setMessage(issue);
      commit({ copies: next }, pasted.map(p => p.id));
      setSheet(pasted[0].page);
    } catch (error) { setMessage(error.message); }
  }
  function pack(next, only, selection = selected, options = settings) {
    try {
      const placed = compactSheets(arrange(next, options, only));
      commit({ copies: placed }, selection);
      switchView(true, selection);
      setSheet(placed.find(p => p.id === selection[0])?.page ?? 0);
    } catch (error) { setMessage(error.message); }
  }
  function packSelection() {
    try {
      const placed = arrangeSelection(copies, settings, ids, index);
      commit({ copies: placed, settings: { ...settings, autoRepack: false } }, selected);
    } catch (error) { setMessage(error.message); }
  }
  function add(preserve = false, repack = false) {
    if (!quantityValid || !chosen.length) return;
    if (copies.length + chosen.length * +quantity > 2000) return setMessage('Use up to 2,000 printed copies.');
    const extra = [];
    let start = sheets;
    for (let i = 0; i < +quantity; i++) {
      const batch = printing ? duplicate(chosen) : newCopies(chosen, start, preserve);
      extra.push(...batch);
      if (preserve) start = Math.max(...batch.map(p => p.page)) + 1;
    }
    const next = [...copies, ...extra], selection = extra.map(p => p.id);
    if (preserve) {
      const issue = layoutProblem(next, settings);
      if (issue) return setMessage(issue + ' Adjust paper, gap or margin, or use Auto-arrange.');
      commit({ copies: next, settings: { ...settings, autoRepack: false } }, selection);
      switchView(true, selection); setSheet(sheets);
    } else pack(next, repack || settings.autoRepack ? undefined : new Set(selection), selection);
  }
  function setTotals() {
    try {
      const next = compactSheets(setQuantities(copies, chosen, +quantity, settings));
      const selection = expand(next.filter(p => ids.has(p.regionId)).map(p => p.id), next);
      commit({ copies: next });
      switchView(true, selection);
      setSheet(next.find(p => p.id === selection[0])?.page ?? 0);
    } catch (error) { setMessage(error.message); }
  }
  function edit(changes) {
    commit({ copies: copies.map(p => ids.has(p.id) ? { ...p, ...changes } : p) }, selected);
  }
  function rotate() {
    const turned = new Map();
    for (const members of groups(chosen).values()) {
      for (const p of rotateGroup(members)) turned.set(p.id, p);
    }
    const next = copies.map(p => turned.get(p.id) ?? p);
    if (layoutProblem(next, settings)) pack(next, ids, selected, { ...settings, allowRotation: false });
    else applyCopies(next);
  }
  function move(changes, selection) {
    const map = new Map(changes.map(p => [p.id, p]));
    if (changes.some(p => p.locked)) return setMessage('Unlock the selected decals before moving them.');
    applyCopies(copies.map(p => map.has(p.id) ? { ...p, x: map.get(p.id).x, y: map.get(p.id).y } : p), selection);
  }
  // Save the edit and its resulting positions as a single undo step.
  function reflow(changes, selection = []) {
    const options = changes.settings ?? settings;
    const next = changes.copies ?? copies;
    if (!options.autoRepack || !next.length) return commit(changes, selection);
    try {
      const placed = compactSheets(arrange(next, options));
      commit({ ...changes, copies: placed }, selection);
      const focus = placed.find(p => p.id === selection[0]);
      if (focus) setSheet(focus.page);
    } catch (error) { setMessage(error.message + ' Change was not applied.'); }
  }
  function configure(change) {
    reflow({ settings: { ...settings, ...change } }, selected);
  }
  function shortcuts(event) {
    if (busy || ['INPUT', 'SELECT'].includes(event.target.tagName)) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === 'a') setSelected(all.map(p => p.id));
      else if (key === 'z' || key === 'y') history(key === 'y' || event.shiftKey);
      else return;
      event.preventDefault();
    } else if (key === 'delete') remove();
  }

  function crop(p) {
    const region = printing ? decals.get(p.regionId) : p;
    return <DecalImage page={byPage.get(region.pageId)} box={region.box} turn={p.turn}/>;
  }
  function row(p, i) {
    const box = printing ? p : p.box;
    const count = counts.get(p.id);
    return <button key={p.id} className="pc-row" aria-pressed={ids.has(p.id)} onClick={e => choose(p, e)}>
      <svg viewBox={`0 0 ${box.width} ${box.height}`}>{crop(p)}</svg>
      <span>Decal {i + 1}<small>{size(box)}</small></span>
      <small>{printing ? [p.group && 'Group', p.locked && 'Locked'].filter(Boolean).join(' · ') : count ? '×' + count : ''}</small>
    </button>;
  }
  const paper = Object.keys(papers).find(name => papers[name][0] === settings.width && papers[name][1] === settings.height);
  const canAdd = chosen.length > 0 && quantityValid;
  return <dialog ref={dialog} className="pc" aria-label="PDF Composer" onKeyDown={shortcuts}
    onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.stopPropagation(); if (!busy) load(e.dataTransfer.files); }}>
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <defs>{pages.map(page => <image key={page.id} id={'pc-page-' + page.id} href={page.vectorUrl}
        width={page.width} height={page.height} preserveAspectRatio="none"/>)}</defs>
    </svg>
    <header>
      <button className="button quiet" disabled={!!busy} onClick={onClose}><ArrowLeft size={16}/>Studio</button>
      <h2><Layers size={19}/> PDF Composer</h2>
      <button className="icon-button" disabled={!!busy || !past.length} title="Undo" aria-label="Undo" onClick={() => history(false)}><Undo2 size={17}/></button>
      <button className="icon-button" disabled={!!busy || !future.length} title="Redo" aria-label="Redo" onClick={() => history(true)}><Redo2 size={17}/></button>
      <span className="pc-spacer"/>
      <button className="button quiet" disabled={!!busy} onClick={() => saved.current.click()}><FolderOpen size={16}/>Open composition</button>
      <button className="button outline" disabled={!files.length || !!busy} onClick={() => run('Saving…', async () =>
        download(await saveComposition(state), 'decal-sheet.composition.json', 'application/json'))}><Save size={16}/>Save composition</button>
      <button className="button primary" disabled={!!busy} onClick={() => input.current.click()}><FilePlus2 size={16}/>Import PDFs</button>
      <input hidden ref={input} type="file" multiple accept=".pdf,application/pdf" onChange={e => { load(e.target.files); e.target.value = ''; }}/>
      <input hidden ref={saved} type="file" accept=".composition.json,.json" onChange={e => { reopen(e.target.files[0]); e.target.value = ''; }}/>
    </header>
    <div className="pc-work" inert={!!busy}>
      <aside className="pc-library">
        <div className="pc-tools">
          <div className="pc-tabs">
            <button aria-pressed={!printing} onClick={() => switchView(false)}>Sources · {regions.length}</button>
            <button aria-pressed={printing} onClick={() => switchView(true)}>Print · {copies.length}</button>
          </div>
          <div className="pc-line">
            <button className="button" disabled={!all.length} onClick={() => setSelected(all.map(p => p.id))}>Select all</button>
            <button className="button quiet" disabled={!all.length} onClick={() => setSelected(all.filter(p => !ids.has(p.id)).map(p => p.id))}>Invert</button>
            <button className="button quiet" disabled={!selected.length} onClick={() => setSelected([])}>Deselect all</button>
          </div>
        </div>
        <div className="pc-list">
          {printing ? Array.from({ length: sheets }, (_, i) => {
            const members = copies.filter(p => p.page === i);
            return <section key={i}>
              <div className="pc-title"><button onClick={() => setSheet(i)}>Sheet {i + 1} · {members.length}</button>
                <button onClick={() => { setSheet(i); setSelected(members.map(p => p.id)); }}>Select sheet</button></div>
              {members.map(row)}
            </section>;
          }) : files.map(file => {
            const sourcePages = pages.filter(p => p.fileId === file.id);
            return <section key={file.id}>
              <div className="pc-title">
                <button title={file.name} onClick={() => changePage(sourcePages[0])}>{file.name}</button>
                <button onClick={() => { changePage(sourcePages[0]); setSelected(regions.filter(p => byPage.get(p.pageId).fileId === file.id).map(p => p.id)); }}>Select PDF</button>
                <button aria-label={'Remove ' + file.name} title="Remove PDF and its copies" onClick={() => {
                  const keep = r => byPage.get(r.pageId).fileId !== file.id;
                  reflow({ files: files.filter(f => f !== file), pages: pages.filter(p => p.fileId !== file.id),
                    regions: regions.filter(keep), copies: copies.filter(p => keep(decals.get(p.regionId))) });
                }}><X size={14}/></button>
              </div>
              {sourcePages.map(page => {
                const members = regions.filter(r => r.pageId === page.id);
                return <div key={page.id}>
                  <div className={'pc-title pc-page' + (page === current ? ' active' : '')}>
                    <button onClick={() => changePage(page)}>Page {page.index + 1} · {members.length}</button>
                    <button onClick={() => { changePage(page); setSelected(members.map(p => p.id)); }}>Select page</button>
                  </div>
                  {members.map(row)}
                </div>;
              })}
            </section>;
          })}
          {!all.length && <p>{printing ? 'Add decals from Sources to start a sheet.' : files.length ? 'Draw a region on the source page.' : 'Import one or more prepared PDFs. Each page will appear here.'}</p>}
        </div>
        <div className="pc-tools pc-foot">
          <strong>{chosen.length} of {all.length} selected</strong>
          <p>Ctrl+click toggles · Shift+click selects a range</p>
        </div>
      </aside>
      <main className={printing ? '' : 'pc-source'}>
        {!printing && !current ? <div className="pc-empty">
          <div><Layers size={38}/></div>
          <h1>Combine decals at actual size</h1>
          <p>Drop PDFs here or choose files. Review the detected decals, then arrange them together on one or more sheets.</p>
          <button className="button primary" onClick={() => input.current.click()}><FilePlus2 size={16}/>Choose PDFs</button>
          <small>Files stay on this computer.</small>
        </div> : <PrintPreview key={printing ? 'print' : current.id} source={printing ? null : current}
          page={printing ? settings : current} pageIndex={printing ? index : pages.indexOf(current)}
          pageCount={printing ? sheets : pages.length} changeSheet={i => printing ? setSheet(i) : changePage(pages[i])}
          paper="clear" margin={settings.margin} reserve={printing ? reserve : 0} placements={placements}
          showGuides selection={selected} onSelect={setSelected} onMove={move} busy={!!busy}
          onPaste={printing ? pasteCopies : undefined} onDelete={printing ? remove : undefined}
          expandSelection={expand} renderArtwork={p => printing ? crop(p) : null}
          onDraw={draw && !printing ? addBox : null}
          warning="Choose decals in Sources to begin."
          hint={!printing ? draw ? 'Drag around a complete decal' : 'Click or drag to select · Wheel to zoom' : 'Drag to move · Middle-drag to pan'}/>}
        {message && <div role="alert" className="pc-alert">{message}<button className="icon-button" aria-label="Dismiss" onClick={() => setMessage('')}><X size={15}/></button></div>}
      </main>
      <aside className="pc-options">
        <div className="pc-list">
          {!printing && current && <section>
            <h2>Source page {current.index + 1}</h2>
            <p>{current.exact ? 'The PDF includes original decal boundaries.' : 'Review automatic detection. Redraw any missing or split markings.'}</p>
            <div className="pc-pair">
              <button className={'button ' + (draw ? 'primary' : '')} onClick={() => setDraw(!draw)}>{draw ? 'Cancel drawing' : 'Draw region'}</button>
              <button className="button outline" disabled={!chosen.length} onClick={remove}>Delete regions</button>
            </div>
            <button className="button quiet full" onClick={() => addBox({ x: 0, y: 0, width: current.width, height: current.height })}>Select whole page as one region</button>
          </section>}
          <section>
            <h2>{printing ? 'Print selection' : 'Add to sheet'}</h2>
            <div className="pc-line">
              <label className="pc-quantity">{printing ? 'Extra copies each' : 'Copies each'} <input type="number" min="1" max="100"
                value={quantity} onChange={e => setQuantity(e.target.value)}/></label>
              {(printing || !settings.autoRepack) && <button className="button" disabled={!canAdd} onClick={() => add()}>{printing ? 'Duplicate' : 'Add selected'}</button>}
            </div>
            {printing ? <div className="pc-pair">
              <button className="button outline" disabled={!chosen.length || locked} onClick={rotate}>Rotate 90°</button>
              <button className="button outline" disabled={!chosen.length} onClick={() => edit({ locked: !locked })}>{locked ? 'Unlock' : 'Lock position'}</button>
              <button className="button outline" disabled={chosen.length < 2 || locked || chosen.some(p => p.page !== chosen[0].page)} onClick={() => edit({ group: uid() })}>Group</button>
              <button className="button outline" disabled={!chosen.some(p => p.group)} onClick={() => edit({ group: undefined })}>Ungroup</button>
              <button className="button danger-light" disabled={!chosen.length} onClick={remove}>Remove</button>
            </div> : <>
              {chosen.some(p => counts.has(p.id)) && <button className="button outline full" disabled={!canAdd}
                onClick={setTotals}>Set total to {quantity || '…'} per selected decal</button>}
              <button className="button outline full" disabled={!canAdd} onClick={() => add(true)}>Keep source positions</button>
              <p>Keep positions groups each source page on a separate sheet and turns off auto-repack.</p>
            </>}
            <button className="button full primary" disabled={printing ? !copies.length : !canAdd}
              onClick={() => printing ? pack(copies) : add(false, true)}>Auto-arrange</button>
            <p>{printing ? 'Repack unlocked decals at actual size. Ungroup to pack decals individually.' : 'Add the selection and repack unlocked decals.'}</p>
            <PackingControls settings={settings} busy={!!busy} onMode={configure}
              onPack={printing ? packSelection : undefined} canPack={canPack}/>
            {settings.autoRepack && <p>Repack when paper, spacing or copy counts change. Locked decals stay in place.</p>}
          </section>
          <section>
            <h2>Paper &amp; spacing</h2>
            <div className="pc-line">
              <select aria-label="Composer paper" value={paper ?? 'Custom'} onChange={e => {
                const [width, height] = papers[e.target.value]; configure({ width, height });
              }}>
                {Object.keys(papers).map(name => <option key={name}>{name}</option>)}
                <option disabled>Custom</option>
              </select>
              <button className="button" onClick={() => configure({ width: settings.height, height: settings.width })}>Rotate paper</button>
            </div>
            <div className="pc-pair">
              {['width', 'height', 'margin', 'gap'].map((key, i) => <Field key={key} label={['Width', 'Height', 'Margin', 'Cutting gap'][i] + ' (mm)'}
                value={settings[key]} min={i < 2 ? 30 : 0} max={i < 2 ? 2000 : 100} onChange={value => configure({ [key]: value })}/>)}
            </div>
            <label><input type="checkbox" checked={settings.allowRotation} onChange={e => configure({ allowRotation: e.target.checked })}/> Allow rotation when packing</label>
            <label><input type="checkbox" checked={settings.testSquare} onChange={e => configure({ testSquare: e.target.checked })}/> 10 mm test square</label>
          </section>
        </div>
        <div className="pc-tools pc-foot">
          <strong>{copies.length} prints · {sheets} {sheets === 1 ? 'sheet' : 'sheets'} · {Math.round(usage * 100)}% used</strong>
          {problem && <div className="inline-warning">{problem} Adjust the layout before exporting.</div>}
          {!problem && warning && <div className="inline-warning">{warning}</div>}
          <button className="button primary full" disabled={!copies.length || !!problem} onClick={() => run('Creating PDF…', async () => {
            download(await composePdf(state), 'combined-decals.pdf', 'application/pdf');
          })}><Download size={16}/>Export combined PDF</button>
          <p>Print at 100% with Fit to page disabled.</p>
        </div>
      </aside>
    </div>
    {busy && <div className="busy-indicator" role="status">{busy}</div>}
  </dialog>;
}
