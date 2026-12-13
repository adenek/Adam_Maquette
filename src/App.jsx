import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ArrowRight, Check, ChevronDown, Crop, Download, FileImage, FolderOpen, HelpCircle, Layers, LoaderCircle, LockKeyhole, Maximize, Plus, Ruler, ScanLine, Settings2, Sparkles, Trash2, X, ZoomIn, ZoomOut, Save, RotateCw, Undo2, Redo2, Hand, MousePointer2 } from 'lucide-react';
import { calibrate, defaultPacking, spacingProblem } from './lib/geometry.js';
import PrintPreview from './components/PrintPreview.jsx';
import PackingControls from './components/PackingControls.jsx';
import { boxSelection, selectIds } from './lib/selection.js';
import { updateCropDrag } from './lib/crop.js';
import { layoutAtSourcePositions, applyPrintPositions, packOverflow, repackAll, repackSelection, placePaste, appendPrintCopies, removePrintCopies } from './lib/printLayout.js';
import { loadImage, openImageFile, referenceImage, cropImage, detectRegions } from './lib/image.js';
import { MAX_REFERENCES } from './lib/references.js';
import { download, sheetSvg } from './lib/export.js';
import { decalSvg } from './lib/artwork.js';
import { MAX_PROJECT_SIZE, validateProject } from './lib/project.js';
import ProjectDialog, { projectRequest } from './components/ProjectDialog.jsx';
import { VisionSettings, VisionRebuild, visionApi } from './components/Vision.jsx';
import CropDialog from './components/CropDialog.jsx';
import ImageSetup, { ImageDimensions } from './components/ImageSetup.jsx';
import { wheelZoom, zoomAnchor, anchorScrollAdjustment } from './lib/viewport.js';
import DecalComparison from './components/DecalComparison.jsx';
import DecalReferences from './components/DecalReferences.jsx';
import DecalColor from './components/DecalColor.jsx';
import BatchRebuild from './components/BatchRebuild.jsx';
import DecalQueue, { useDecalQueue } from './components/DecalQueue.jsx';
import Workspace from './components/Workspace.jsx';

const PdfComposer = React.lazy(() => import('./components/PdfComposer.jsx'));
const STEPS = ['Decal creation', 'Print preparation'];
const A4 = { width: 210, height: 297 };
const PAGE_SIZES = { a4: A4, letter: { width: 215.9, height: 279.4 }, a5: { width: 148, height: 210 } };
const uid = () => globalThis.crypto.randomUUID();
const format = (value, digits = 2) => Number.isFinite(value) ? Number(value.toFixed(digits)).toString() : '—';
const svgUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function ResizeHandles({ box, size }) {
  // Keep the crop visible and leave its interior clear for selecting and drawing.
  const offset = size * 0.75;
  const left = box.x - offset;
  const top = box.y - offset;
  const right = box.x + box.width + offset;
  const bottom = box.y + box.height + offset;
  return <g>
    <rect x={left} y={top} width={right - left} height={bottom - top} fill="none" stroke="#1c6b56" strokeOpacity=".5" pointerEvents="none"/>
    {['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(handle => {
      const x = handle.includes('w') ? left : handle.includes('e') ? right : (left + right) / 2;
      const y = handle.includes('n') ? top : handle.includes('s') ? bottom : (top + bottom) / 2;
      return <rect key={handle} className="zone-handle" data-handle={handle} aria-label={'Resize decal ' + handle}
        x={x - size / 2} y={y - size / 2} width={size} height={size} rx={size / 6} style={{ cursor: handle + '-resize' }}/>;
    })}
  </g>;
}

function Button({ children, icon: Icon, className = '', ...props }) {
  return <button className={`button ${className}`} {...props}>{Icon && <Icon size={16} strokeWidth={1.8} />}{children}</button>;
}
function NumberField({ label, value, onChange, unit = 'mm', min = 0.1, max = 2000, step = 0.1, disabled = false, ...props }) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(String(value)); }, [value]);
  return <label className={`number-field ${disabled ? 'is-disabled' : ''}`}><span>{label}</span><div><input type="number" value={draft} min={min} max={max} step={step} disabled={disabled} onFocus={() => { focused.current = true; }} onChange={event => {
    const text = event.target.value; setDraft(text);
    if (text !== '' && Number.isFinite(Number(text)) && Number(text) >= min && Number(text) <= max) onChange(text);
  }} onBlur={() => { focused.current = false; setDraft(String(value)); }} onKeyDown={event => { if (event.key === 'Enter') event.target.blur(); }} {...props}/><em>{unit}</em></div></label>;
}
export default function App() {
  const [source, setSource] = useState(null);
  const [image, setImage] = useState(null);
  const [groupingDistance, setGroupingDistance] = useState(8);
  const [decalTool, setDecalTool] = useState('extract');
  const [setupTool, setSetupTool] = useState('reference');
  const [zoom, setZoom] = useState(100);
  const [drag, setDrag] = useState(null);
  const [reference, setReference] = useState(null);
  const [knownSize, setKnownSize] = useState('');
  const [axis, setAxis] = useState('width');
  const [calibration, setCalibration] = useState(null);
  const [items, setItems] = useState([]);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [selection, setSelection] = useState([]);
  const listAnchor = useRef(null);
  const selectedId = selection.at(-1);
  const selectedIds = new Set(selection);
  const setSelectedId = id => setSelection(id ? [id] : []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [vision, setVision] = useState(null);
  const visionLoad = useRef(null);
  useEffect(() => {
    // Other browsers share the same local server and may have changed the key.
    async function refreshSettings() {
      visionLoad.current?.abort();
      const controller = new AbortController();
      visionLoad.current = controller;
      try {
        const data = await visionApi('settings', undefined, controller.signal);
        if (!controller.signal.aborted) setVision(data);
      } catch (error) {
        if (!controller.signal.aborted) setVision({ error: error.message });
      }
    }
    refreshSettings();
    window.addEventListener('focus', refreshSettings);
    return () => {
      visionLoad.current?.abort();
      window.removeEventListener('focus', refreshSettings);
    };
  }, [settingsOpen]);
  function settingsSaved(data, action) {
    // A status request started before the save may still be in flight.
    visionLoad.current?.abort();
    setVision(data);
    if (action === 'save' || action === 'remove') notify(action === 'remove' ? 'API key removed.' : 'Settings saved.');
  }
  const [rebuildRevision, setRebuildRevision] = useState(0);
  const [batch, setBatch] = useState(null);
  const rebuildEditor = useRef(null);
  const [page, setPage] = useState(A4);
  const [pagePreset, setPagePreset] = useState('a4');
  const [packing, setPacking] = useState(defaultPacking);
  const [paper, setPaper] = useState('clear');
  const [showGuides, setShowGuides] = useState(true);
  const [testSquare, setTestSquare] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null);
  const [help, setHelp] = useState(false);
  const [composer, setComposer] = useState(null);
  const [step, setStep] = useState(1);
  const [adjusting, setAdjusting] = useState(false);
  const measuring = !calibration || adjusting;
  const creating = !measuring && step === 1;
  const printing = !measuring && step === 2;
  const [tool, setTool] = measuring ? [setupTool, setSetupTool] : [decalTool, setDecalTool];
  const [printSelection, setPrintSelection] = useState([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [pendingCrop, setPendingCrop] = useState(null);
  const [cropUndo, setCropUndo] = useState(null);
  const [projectDialog, setProjectDialog] = useState(null);
  const [localProject, setLocalProject] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [sourceFitWidth, setSourceFitWidth] = useState(700);
  const fileInput = useRef(null);
  const projectInput = useRef(null);
  const sourceArea = useRef(null);
  const imageFrame = useRef(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pendingZoomAnchor = useRef(null);
  const panStart = useRef(null);
  const sourceVersion = useRef(0);
  const dragStart = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const notify = (text, type = 'success') => setNotice({ text, type, id: uid() });
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.type === 'error' ? 10000 : 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const queue = useDecalQueue(items, applyBatch, notify);
  const pending = queue.pending.get(selectedId);

  // Compare immutable editor values without serializing the images on every edit.
  const work = { items, calibration, groupingDistance, page, packing, paper, testSquare,
    reference: measuring ? reference : null, knownSize: measuring ? knownSize : '', axis: measuring ? axis : 'width' };
  const dirty = source && (!baseline || Object.keys(work).some(key => work[key] !== baseline[key]));
  function canSwitchProject() {
    if (!dirty && !queue.active) return true;
    return window.confirm('Switch projects? Unsaved edits will be lost and any running decal jobs will stop.');
  }

  async function importSource(url, name, project = null, { local = null, recrop = false } = {}) {
    sourceVersion.current++;
    const version = sourceVersion.current;
    setBusy('Opening image…');
    try {
      const nextImage = await loadImage(url);
      if (nextImage.width * nextImage.height > 24_000_000) throw new Error('Please use an image under 24 megapixels.');
      if (project) {
        const boxes = [...project.items.map(item => item.box), project.calibration?.box, project.setup?.reference].filter(Boolean);
        if (boxes.some(box => box.x + box.width > nextImage.width || box.y + box.height > nextImage.height)) throw new Error('This project contains a region outside its source image.');
      }
      if (version !== sourceVersion.current) return false;
      // Older project files may have saved processed thumbnails. Always recover
      // the original selection from the source and keep any applied vectors.
      const regions = (project?.items || []).map(({ cleanKey, ...item }) => ({
        ...item, image: cropImage(nextImage, item.box).dataUrl,
      }));
      resetCanvasInteraction();
      listAnchor.current = null;
      setImage(nextImage);
      setSource({ url, name, width: nextImage.width, height: nextImage.height });
      const next = {
        items: regions, calibration: project?.calibration ?? null, groupingDistance: project?.clean.groupingDistance ?? 8,
        reference: project?.setup?.reference ?? null, knownSize: String(project?.setup?.knownSize ?? ''), axis: project?.setup?.axis ?? 'width',
        page: project?.page ?? A4, packing: project?.packing ?? defaultPacking,
        paper: project?.paper ?? 'clear', testSquare: project?.testSquare ?? true,
      };
      setGroupingDistance(next.groupingDistance);
      setCalibration(next.calibration);
      setReference(next.reference);
      setKnownSize(next.knownSize);
      setAxis(next.axis);
      queue.reset();
      setItems(regions);
      setUndoStack([]); setRedoStack([]);
      setSelectedId(project?.items?.[0]?.id || null);
      setStep(1);
      setAdjusting(!!project?.setup && !!next.calibration);
      setSetupTool('reference');
      setDecalTool(regions.length ? 'select' : 'extract');
      setPrintSelection([]);
      setZoom(100);
      pendingZoomAnchor.current = null;
      setPageIndex(0);
      setDetailOpen(!!project?.calibration && !!regions.length);
      if (!recrop || project) {
        setPage(next.page);
        const preset = Object.keys(PAGE_SIZES).find(key => PAGE_SIZES[key].width === next.page.width && PAGE_SIZES[key].height === next.page.height);
        setPagePreset(preset || 'custom');
        setPacking(next.packing); setPaper(next.paper);
        setTestSquare(next.testSquare);
      }
      if (!recrop) {
        setLocalProject(local);
        setCropUndo(null);
        setShowGuides(true);
      }
      setBaseline(recrop ? null : next);
      return true;
    } catch (error) { notify(error.message, 'error'); return false; }
    finally { if (version === sourceVersion.current) setBusy(''); }
  }

  useEffect(() => { importSource('/demo-sheet.jpg', 'd48012_z1.jpg'); }, []);

  let mmPerPixel = null;
  if (calibration) {
    try { mmPerPixel = calibrate(calibration.box, calibration.knownMm, calibration.axis); } catch { /* Invalid saved calibration stays uncalibrated. */ }
  }
  const physicalItems = useMemo(() => items.map(item => ({
    ...item, svg: decalSvg(item), width: item.box.width * (mmPerPixel || 1) * (item.scale || 1), height: item.box.height * (mmPerPixel || 1) * (item.scale || 1)
  })), [items, mmPerPixel]);
  const selected = items.find(item => item.id === selectedId);
  const reviewing = creating && selected && detailOpen;
  const printItems = useMemo(() => physicalItems.filter(item => item.svg), [physicalItems]);
  const printableItems = useMemo(() => physicalItems.filter(item => item.included !== false && item.svg), [physicalItems]);
  const waitingCount = items.filter(item => item.included !== false && !item.svg).length;
  const reserve = testSquare ? 16 : 0;
  const layout = useMemo(() => {
    if (!mmPerPixel || !items.length) return { placements: [], pageCount: 0, unplaced: [], utilization: 0 };
    try {
      if (printableItems.reduce((sum, item) => sum + item.quantity, 0) > 5000) throw new Error('Use at most 5,000 total decal copies per project.');
      return layoutAtSourcePositions(printableItems, page, { ...packing, mmPerPixel, reserveBottom: reserve });
    } catch (error) { return { placements: [], pageCount: 0, unplaced: [], utilization: 0, error: error.message }; }
  }, [printableItems, mmPerPixel, page, packing, reserve]);
  useEffect(() => setPageIndex(index => Math.min(index, Math.max(0, layout.pageCount - 1))), [layout.pageCount]);
  const placements = layout.placements.filter(item => item.page === pageIndex);
  const selectedCopies = new Set(printSelection);
  const printIds = new Set(printSelection.map(instance => instance.slice(0, instance.lastIndexOf('-'))));
  const activeCopy = printSelection.at(-1);
  const printSelected = physicalItems.find(item => item.id === activeCopy?.slice(0, activeCopy.lastIndexOf('-')));
  const printPosition = layout.placements.find(p => p.instanceId === activeCopy)
    ?? layout.unplaced.find(p => p.instanceId === activeCopy);
  const canExport = !waitingCount && layout.placements.length > 0
    && !busy && !layout.unplaced.length && !layout.error;
  const measured = reference && Number(knownSize) > 0 && Number.isFinite(Number(knownSize));
  const currentSvg = useMemo(() => sheetSvg(page, placements, printItems, { testSquare, margin: packing.margin }), [page, placements, printItems, testSquare, packing.margin]);

  useEffect(() => {
    const element = sourceArea.current;
    if (!element || !source) return;
    const resize = () => {
      if (!element.clientWidth) return;
      const style = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      setSourceFitWidth(Math.max(100, Math.min(width, height * source.width / source.height)));
    };
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    return () => observer.disconnect();
  }, [source?.width, source?.height]);

  function changeCanvasZoom(value, point = null) {
    const area = sourceArea.current; const frame = imageFrame.current;
    if (!area || !frame) return;
    const next = Math.max(10, Math.min(1600, value));
    if (next === zoomRef.current) return;
    const bounds = area.getBoundingClientRect();
    pendingZoomAnchor.current = zoomAnchor(frame.getBoundingClientRect(), point || { x: bounds.left + area.clientWidth / 2, y: bounds.top + area.clientHeight / 2 });
    zoomRef.current = next; setZoom(next);
  }
  useLayoutEffect(() => {
    if (!pendingZoomAnchor.current || !imageFrame.current || !sourceArea.current) return;
    const adjustment = anchorScrollAdjustment(imageFrame.current.getBoundingClientRect(), pendingZoomAnchor.current);
    sourceArea.current.scrollLeft += adjustment.x;
    sourceArea.current.scrollTop += adjustment.y;
    pendingZoomAnchor.current = null;
  }, [zoom, sourceFitWidth]);
  useEffect(() => {
    const area = sourceArea.current;
    const onWheel = event => {
      if (!imageFrame.current) return;
      event.preventDefault();
      changeCanvasZoom(wheelZoom(zoomRef.current, event.deltaY, event.deltaMode), { x: event.clientX, y: event.clientY });
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, []);

  function selectDecal(id, event = {}) {
    listAnchor.current = null;
    const ids = selectIds(selection, [id], event);
    setSelection(ids);
    if (ids.length === 1) setDetailOpen(true);
  }
  function hitDecal(point) {
    return items.filter(item => point.x >= item.box.x && point.x <= item.box.x + item.box.width && point.y >= item.box.y && point.y <= item.box.y + item.box.height)
      .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)[0];
  }

  function eventPoint(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(source.width, (event.clientX - bounds.left) / bounds.width * source.width)), y: Math.max(0, Math.min(source.height, (event.clientY - bounds.top) / bounds.height * source.height)) };
  }
  function rectFrom(start, point) {
    const x = Math.round(Math.min(start.x, point.x)); const y = Math.round(Math.min(start.y, point.y));
    return { x, y, width: Math.round(Math.max(start.x, point.x)) - x, height: Math.round(Math.max(start.y, point.y)) - y };
  }
  function pointerDown(event) {
    if (!image || busy || (event.button !== 0 && event.button !== 1)) return;
    if (tool === 'pan' || event.button === 1) {
      event.preventDefault();
      panStart.current = { x: event.clientX, y: event.clientY, left: sourceArea.current.scrollLeft, top: sourceArea.current.scrollTop };
      event.currentTarget.setPointerCapture(event.pointerId); return;
    }
    const point = eventPoint(event);
    const modified = event.ctrlKey || event.metaKey || event.shiftKey;
    const handle = !modified && event.target.dataset.handle;
    const selecting = creating && (tool === 'select' || modified);
    const kind = handle ? 'resize' : selecting ? 'select' : 'draw';
    dragStart.current = { kind, handle, start: point, box: selected?.box,
      modifiers: { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey || event.metaKey } };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (kind === 'resize') setDrag(selected.box);
  }
  function pointerMove(event) {
    if (panStart.current) {
      sourceArea.current.scrollLeft = panStart.current.left - (event.clientX - panStart.current.x);
      sourceArea.current.scrollTop = panStart.current.top - (event.clientY - panStart.current.y); return;
    }
    if (!dragStart.current) return;
    const operation = dragStart.current;
    setDrag(operation.kind === 'resize'
      ? updateCropDrag(operation, eventPoint(event), source.width, source.height)
      : rectFrom(operation.start, eventPoint(event)));
  }
  function pointerUp(event) {
    if (panStart.current) { panStart.current = null; return; }
    if (!dragStart.current) return;
    const operation = dragStart.current;
    const end = eventPoint(event);
    dragStart.current = null; setDrag(null);
    if (operation.kind === 'resize') {
      const box = updateCropDrag(operation, end, source.width, source.height);
      if (Object.keys(box).every(key => box[key] === operation.box[key])) return;
      const imageUrl = cropImage(image, box).dataUrl;
      rememberEdit();
      updateItem(selectedId, { box, image: imageUrl, svg: null, reconstruction: undefined, analysis: undefined });
      setRebuildRevision(value => value + 1);
      if (selected.svg || selected.analysis) notify('Zone resized. Reanalyse the new crop or undo to restore the previous artwork.');
      return;
    }
    const box = rectFrom(operation.start, end);
    if (operation.kind === 'select') {
      if (box.width < 3 || box.height < 3) {
        const hit = hitDecal(operation.start);
        if (hit) selectDecal(hit.id, operation.modifiers);
        else setSelection(selectIds(selection, [], operation.modifiers));
      } else {
        const { hits } = boxSelection(items, operation.start, end);
        setSelection(selectIds(selection, hits, operation.modifiers));
      }
      return;
    }
    if (box.width < 3 || box.height < 3) { const hit = creating && hitDecal(eventPoint(event)); if (hit) selectDecal(hit.id); return; }
    if (tool === 'reference') setReference(box);
    else addRegions([box]);
  }
  function addRegions(boxes, included = true) {
    if (boxes.length) rememberEdit();
    const added = boxes.map((box, index) => ({ id: uid(), name: `Decal ${String(itemsRef.current.length + index + 1).padStart(2, '0')}`, box, image: cropImage(image, box).dataUrl, quantity: 1, scale: 1, svg: null, included }));
    setItems(previous => [...previous, ...added]);
    if (added.length) selectDecal(added[0].id);
    return added.length;
  }
  function resetCanvasInteraction() {
    dragStart.current = null; panStart.current = null; setDrag(null);
    setNotice(null);
  }
  function adjustImage() {
    resetCanvasInteraction();
    setReference(calibration.box);
    setKnownSize(String(calibration.knownMm));
    setAxis(calibration.axis);
    setSetupTool('reference');
    setAdjusting(true);
  }
  function finishSetup(apply) {
    if (busy || (apply && !measured)) return;
    if (apply) setCalibration({ box: reference, knownMm: Number(knownSize), axis });
    resetCanvasInteraction();
    setAdjusting(false);
  }
  function goToStep(next) {
    if (busy || measuring || next === step) return;
    resetCanvasInteraction();
    setStep(next);
    if (next === 2) {
      const copy = layout.placements.find(p => p.id === selectedId && p.page === pageIndex);
      setPrintSelection(copy ? [copy.instanceId] : selectedId ? [selectedId + '-1'] : []);
    }
  }
  async function autoDetect() {
    if (!image || busy) return;
    setBusy('Finding decal regions…');
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const boxes = detectRegions(image, { groupingDistance }).filter(box => !itemsRef.current.some(item => Math.abs(item.box.x - box.x) < 3 && Math.abs(item.box.y - box.y) < 3 && Math.abs(item.box.width - box.width) < 3 && Math.abs(item.box.height - box.height) < 3));
      const count = addRegions(boxes.slice(0, 200), false);
      if (count) setTool('select');
      notify(count ? `${count} regions detected. Click a marking to preview it, then choose Add to print.` : 'No new regions found. Try changing the grouping distance or draw a decal manually.', count ? 'success' : 'info');
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  }
  function editSnapshot() {
    return { items: itemsRef.current, autoRepack: !!packing.autoRepack, freePlacement: !!packing.freePlacement };
  }
  function rememberEdit() {
    const snapshot = editSnapshot();
    setUndoStack(previous => [...previous.slice(-19), snapshot]);
    setRedoStack([]);
  }
  function restoreItems({ items: snapshot, autoRepack, freePlacement }) {
    setPacking(previous => ({ ...previous, autoRepack, freePlacement }));
    setNotice(null);
    setPrintSelection([]);
    setRebuildRevision(value => value + 1);
    setItems(snapshot);
    const restored = snapshot.find(item => item.id === selectedId) || snapshot[0];
    setSelectedId(restored?.id || null);
  }
  function undoEdit() {
    if (!undoStack.length || busy) return;
    const snapshot = editSnapshot();
    setRedoStack(previous => [...previous, snapshot]);
    restoreItems(undoStack[undoStack.length - 1]);
    setUndoStack(previous => previous.slice(0, -1));
  }
  function redoEdit() {
    if (!redoStack.length || busy) return;
    const snapshot = editSnapshot();
    setUndoStack(previous => [...previous, snapshot]);
    restoreItems(redoStack[redoStack.length - 1]);
    setRedoStack(previous => previous.slice(0, -1));
  }
  function updateItem(id, change) { setItems(previous => previous.map(item => item.id === id ? { ...item, ...change } : item)); }
  function openBatch(selectedOnly = false) {
    if (!vision?.configured) { setSettingsOpen(true); return; }
    const scope = selectedOnly ? items.filter(item => selectedIds.has(item.id)) : items;
    const available = scope.filter(item => !queue.pending.has(item.id));
    if (!available.length) {
      notify('These decals are already processing or queued.', 'info');
      return;
    }
    setBatch({ items: available, skipped: scope.length - available.length, selectedOnly, selectedId, review: rebuildEditor.current?.review });
  }
  function applyBatch(results) {
    rememberEdit();
    setItems(previous => previous.map(item => results.has(item.id) ? { ...item, ...results.get(item.id) } : item));
    if (results.has(selectedId)) setRebuildRevision(value => value + 1);
  }
  function setPrintInclusion(id, included) {
    rememberEdit(); updateItem(id, { included });
  }
  function setAllIncluded(included, ids) {
    if (!items.length) return;
    rememberEdit();
    setItems(previous => previous.map(item => !ids || ids.has(item.id) ? { ...item, included } : item));
  }
  function deleteSelection() {
    if (!activeIds.size || busy) return;
    rememberEdit();
    setItems(previous => previous.filter(item => !activeIds.has(item.id)));
    setSelection([]);
    setPrintSelection([]);
  }
  function mergeSelectedWithPrevious() {
    const index = items.findIndex(item => item.id === selectedId);
    if (index < 1) return;
    const a = items[index - 1]; const b = items[index];
    const references = [...new Set([...(a.references ?? []), ...(b.references ?? [])])];
    if (references.length > MAX_REFERENCES) {
      notify(`Remove some reference images before joining. A decal can have up to ${MAX_REFERENCES}.`, 'error');
      return;
    }
    rememberEdit();
    const box = { x: Math.min(a.box.x, b.box.x), y: Math.min(a.box.y, b.box.y) };
    box.width = Math.max(a.box.x + a.box.width, b.box.x + b.box.width) - box.x;
    box.height = Math.max(a.box.y + a.box.height, b.box.y + b.box.height) - box.y;
    setItems(previous => previous.filter(item => item.id !== b.id).map(item => item.id === a.id ? { ...item, box, references: references.length ? references : undefined, included: a.included !== false || b.included !== false, svg: null, reconstruction: null, analysis: undefined, image: cropImage(image, box).dataUrl } : item));
    setSelectedId(a.id); notify('The two regions are now one decal.');
  }
  async function importFile(file) {
    if (!file) return;
    setBusy('Opening image…');
    try {
      setPendingCrop({ id: uid(), ...await openImageFile(file), name: file.name, uploaded: true });
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  }
  async function addReferences(files) {
    if (!files.length || busy || pending || !selected) return;
    const references = [...(selected.references ?? [])];
    if (references.length + files.length > MAX_REFERENCES) {
      notify(`Choose up to ${MAX_REFERENCES} reference images per decal.`, 'error');
      return;
    }
    setBusy('Preparing reference images…');
    try {
      for (const file of files) references.push(await referenceImage(file));
      rememberEdit();
      updateItem(selected.id, { references });
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  }
  function openCrop() {
    if (image && !busy) setPendingCrop({ id: uid(), url: source.url, image, name: source.name, uploaded: false });
  }
  function positionedItems() {
    return packing.autoRepack && !layout.error ? applyPrintPositions(items, layout.placements) : items;
  }
  function projectSnapshot() {
    // Keep the version 1 grouping setting readable by older versions of the app.
    const setup = measuring ? { reference, knownSize: knownSize === '' ? '' : Number(knownSize), axis } : undefined;
    return { version: 1, source, clean: { removeBackground: false, groupingDistance }, calibration, setup, items: positionedItems(), page, packing, paper, testSquare };
  }
  async function applyPictureCrop(box) {
    if (!pendingCrop || busy) return;
    const pending = pendingCrop;
    if (pending.uploaded && !canSwitchProject()) return;
    if (box.width === pending.image.width && box.height === pending.image.height) {
      if (pending.uploaded) await keepFullPicture();
      return;
    }
    const previous = { url: pending.url, name: pending.name, project: pending.uploaded ? null : projectSnapshot() };
    try {
      const cropped = cropImage(pending.image, box);
      setPendingCrop(null);
      if (!await importSource(cropped.dataUrl, pending.name, null, { recrop: !pending.uploaded })) return;
      setCropUndo(previous);
      setBaseline(null);
    } catch (error) { notify(error.message, 'error'); }
  }
  async function keepFullPicture() {
    const pending = pendingCrop; setPendingCrop(null);
    if (pending?.uploaded && await importSource(pending.url, pending.name)) setCropUndo(null);
  }
  async function restorePicture() {
    if (!cropUndo || busy) return;
    const previous = cropUndo;
    if (!await importSource(previous.url, previous.name, previous.project, { recrop: true })) return;
    setCropUndo(null); notify('Restored the picture and its previous measurements and decals.');
  }
  function portableProject() {
    const url = source.url.startsWith('data:') ? source.url : cropImage(image, fullImage).dataUrl;
    return { ...projectSnapshot(), source: { ...source, url } };
  }
  async function saveProject(target) {
    setBusy('Saving project…');
    try {
      const saved = await projectRequest('', { ...target, project: portableProject() });
      setLocalProject(saved);
      setBaseline(work);
      setProjectDialog(null);
      notify(`Saved “${saved.name}” on this computer.` + (queue.active ? ' Save again when processing finishes.' : ''));
    } finally { setBusy(''); }
  }
  async function renameProject(project, newName) {
    const active = localProject?.name === project.name;
    setBusy('Renaming project…');
    try {
      // Keep the editor's revision check and unsaved changes when renaming the active file.
      const renamed = await projectRequest('/rename', { ...(active ? localProject : project), newName });
      if (active) setLocalProject(renamed);
      return renamed;
    } finally { setBusy(''); }
  }
  function downloadProject() {
    setProjectDialog(null);
    try {
      const file = new Blob([JSON.stringify(portableProject())], { type: 'application/json' });
      if (file.size > MAX_PROJECT_SIZE) throw new Error('This project exceeds 80 MB. Reduce the image size or remove some references before saving.');
      download(file, (localProject?.name || 'my-decals') + '.decal.json');
    } catch (error) { notify(error.message, 'error'); }
  }
  async function openProject({ name, file }) {
    if ((!name && !file) || !canSwitchProject()) return;
    setProjectDialog(null);
    setBusy('Opening project…');
    try {
      if (file?.size > MAX_PROJECT_SIZE) throw new Error('Choose a project smaller than 80 MB.');
      const saved = file ? null : await projectRequest('?name=' + encodeURIComponent(name));
      const project = validateProject(file ? JSON.parse(await file.text()) : saved.project);
      const local = saved && { name: saved.name, updatedAt: saved.updatedAt };
      if (!await importSource(project.source.url, project.source.name, project, { local })) return;
      notify(local ? `Opened “${local.name}”.` : 'Project imported. Choose Save to keep a local copy.');
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  }
  async function exportSheet(format) {
    const pdf = format === 'pdf';
    if (!canExport || (!pdf && !placements.length)) return;
    setBusy(pdf ? 'Creating print PDF…' : 'Rendering PNG at 600 dpi…');
    try {
      const payload = pdf ? { page, regions: Array.from({ length: layout.pageCount }, (_, index) =>
        layout.placements.filter(p => p.page === index).map(({ x, y, width, height }) => ({ x, y, width, height }))),
        pages: Array.from({ length: layout.pageCount }, (_, index) =>
        sheetSvg(page, layout.placements.filter(p => p.page === index), printItems, { testSquare, margin: packing.margin })) }
        : { page, svg: currentSvg };
      const response = await fetch('/api/export/' + format, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (response.status === 404) throw new Error('Restart Decal Studio to load the updated export tools.');
      if (!response.ok) throw new Error((await response.json()).error || 'Export failed.');
      download(await response.blob(), pdf ? 'decal-sheet.pdf' : `decal-sheet-${pageIndex + 1}-600dpi.png`);
      notify(pdf ? 'PDF ready. Print at Actual size / 100%.' : 'Current sheet exported as a transparent 600 dpi PNG.');
    } catch (error) { notify(error.message, 'error'); }
    finally { setBusy(''); }
  }
  function changePagePreset(preset) {
    setPagePreset(preset);
    if (PAGE_SIZES[preset]) setPage(PAGE_SIZES[preset]);
  }

  function changePlacementMode(mode) {
    rememberEdit();
    if (packing.autoRepack) setItems(positionedItems());
    setPacking(previous => ({ ...previous, ...mode }));
    if (mode.autoRepack) setPageIndex(0);
  }
  function placeCopies(changes) {
    if (!packing.freePlacement && !layout.error) {
      const moved = new Map(changes.map(p => [p.instanceId, p]));
      const problem = spacingProblem(placements.map(p => moved.get(p.instanceId) ?? p), packing.gap);
      if (problem) return notify(problem + ' Enable Free placement to move freely.', 'error');
    }
    rememberEdit();
    if (packing.autoRepack) setPacking(previous => ({ ...previous, autoRepack: false }));
    setItems(applyPrintPositions(positionedItems(), changes));
  }
  function pasteCopies(copied) {
    try {
      if (layout.error) throw new Error(layout.error);
      const byId = new Map(physicalItems.map(item => [item.id, item]));
      const copies = copied.map(p => {
        const item = byId.get(p.id);
        if (!item?.svg) throw new Error('The copied decal is no longer available.');
        return { ...p, width: p.rotation ? item.height : item.width, height: p.rotation ? item.width : item.height };
      });
      const pasted = packing.autoRepack ? copies : placePaste(copies, placements, pageIndex, layout.pageCount, { ...page, ...packing, testSquare });
      const next = appendPrintCopies(items, pasted);
      rememberEdit();
      setItems(next.items);
      setPageIndex(pasted[0].page);
      setPrintSelection(next.selection);
    } catch (error) { notify(error.message, 'error'); }
  }
  function deleteCopies(copies) {
    rememberEdit();
    setItems(removePrintCopies(items, layout, copies));
    setPrintSelection([]);
  }
  function packDecals(scope) {
    try {
      const options = { ...packing, reserveBottom: reserve };
      if (scope === 'selection') {
        const changes = repackSelection(placements, selectedCopies, page, options);
        placeCopies(changes);
        return;
      }
      const pack = scope === 'all' ? repackAll : packOverflow;
      const changes = pack(layout, page, options);
      if (!changes.length) return notify('These decals are too large. Try larger paper, smaller margins or a smaller decal size.', 'error');
      rememberEdit();
      setItems(applyPrintPositions(items, changes));
      setPageIndex(changes[0].page);
      setPrintSelection([changes[0].instanceId]);
      const result = scope === 'all' ? 'Repacked all decals' : `Packed ${changes.length} of ${layout.unplaced.length}`;
      notify(`${result}. Undo restores the previous positions.`);
    } catch (error) { notify(error.message, 'error'); }
  }
  function selectListItem(item, event) {
    const ids = items.map(entry => entry.id);
    const anchor = activeIds.has(listAnchor.current) ? listAnchor.current : [...activeIds].at(-1);
    const first = ids.indexOf(anchor);
    const last = ids.indexOf(item.id);
    const range = event.shiftKey && first >= 0;
    if (!range) listAnchor.current = item.id;
    const hits = range ? ids.slice(Math.min(first, last), Math.max(first, last) + 1) : [item.id];
    if (first > last) hits.reverse();
    const toggle = event.ctrlKey || event.metaKey;
    const next = range ? selectIds(toggle ? [...activeIds] : [], hits, { shiftKey: true })
      : selectIds([...activeIds], hits, event);
    if (creating) {
      setSelection(next);
      if (next.length === 1) setDetailOpen(true);
      return;
    }
    const copies = new Map();
    for (const p of [...placements, ...layout.unplaced, ...layout.placements]) {
      if (!copies.has(p.id)) copies.set(p.id, p);
    }
    const copy = copies.get(item.id);
    if (next.length === 1 && copy && copy.page < layout.pageCount) setPageIndex(copy.page);
    setPrintSelection(next.map(id => copies.get(id)?.instanceId ?? id + '-1'));
  }
  function changePrintPosition(axis, value) {
    const { id, box, printPosition: saved } = printSelected;
    const position = printPosition ?? {
      instanceId: id + '-1', x: saved?.x ?? packing.margin + box.x * mmPerPixel,
      y: saved?.y ?? packing.margin + box.y * mmPerPixel, page: saved?.page ?? 0, rotation: saved?.rotation ?? 0,
    };
    setItems(previous => applyPrintPositions(previous, [{ ...position, [axis]: Number(value) }]));
  }
  const activeIds = printing ? printIds : selectedIds;
  const colorItem = printing ? items.find(item => item.id === printSelected?.id) : selected;
  const colorEditor = colorItem && activeIds.size === 1 && <DecalColor key={`${sourceVersion.current}-${colorItem.id}`} item={colorItem}
    disabled={!!busy} onChange={(colorOverrides, continuous) => {
      if (!continuous) rememberEdit();
      updateItem(colorItem.id, { colorOverrides });
    }}/>;
  const resizing = dragStart.current?.kind === 'resize';
  const activeBox = resizing && drag ? drag : selected?.box;
  const sourceScale = source ? sourceFitWidth * zoom / (100 * source.width) : 1;
  const labelAbove = activeBox && activeBox.y * sourceScale >= 42;
  const fullImage = source && { x: 0, y: 0, width: source.width, height: source.height };
  const wholeReference = !!reference && reference.width === source.width && reference.height === source.height;
  const referenceHint = wholeReference ? 'Whole image selected' : reference ? 'Drag to redraw the area' : 'Draw a reference area';
  const draftScale = measured ? Number(knownSize) / reference[axis] : null;
  const dimensions = draftScale && {
    width: format(source.width * draftScale), height: format(source.height * draftScale),
  };
  const exportWarning = !mmPerPixel ? 'Set the real size in Image setup before printing.'
    : waitingCount ? `${waitingCount} awaiting rebuild. Rebuild in Decal creation or uncheck them here.`
    : !printableItems.length ? 'Include a rebuilt decal to export a sheet.'
    : layout.error || (layout.unplaced.length ? 'Some decals are outside the print area. Pack them or adjust their size or position.' : layout.warning);

  return <div className={measuring ? "app-shell studio image-setup" : "app-shell studio"} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy && !batch && !projectDialog) importFile(event.dataTransfer.files[0]); }}>
    <header className="app-header">
      <div className="brand"><span className="brand-icon"><Layers size={23} strokeWidth={1.6}/></span>
        <span>decal<span className="brand-light">studio</span>
          {localProject && <small className="project-name" title={localProject.name + (dirty ? ' · Unsaved changes' : '')}>
            {dirty && <span aria-label="Unsaved changes">● </span>}{localProject.name}
          </small>}
        </span>
      </div>
      {!measuring && <nav className="step-nav" aria-label="Workflow">
        {STEPS.map((title, index) => {
          const number = index + 1;
          const done = number === 1 && !!printableItems.length && !waitingCount;
          return <button key={title} aria-current={step === number ? 'step' : undefined}
            className={done ? 'complete' : ''} disabled={!!busy} onClick={() => goToStep(number)}>
            <span>{done && step !== number ? <Check size={15}/> : number}</span>{title}
          </button>;
        })}
      </nav>}
      <nav className="header-actions" aria-label="Project">
        {!measuring && <Button icon={Ruler} className="quiet" disabled={!!busy} onClick={adjustImage} title="Adjust crop and real size">Image setup</Button>}
        <Button icon={Layers} disabled={!!busy} onClick={() => setComposer(true)}>PDF Composer</Button>
        <Button icon={Plus} className="quiet" disabled={!!busy} onClick={() => fileInput.current.click()} title="Start a new project with an image">New project</Button>
        <Button icon={FolderOpen} className="quiet" disabled={!!busy} onClick={() => setProjectDialog('open')} aria-label="Open project" aria-haspopup="dialog" title="Open project or manage JSON files">{measuring ? 'Open project' : 'Open'}</Button>
        <div className="project-save-actions">
          <Button icon={Save} className="outline" disabled={!source || !!busy} aria-label="Save project"
            title={localProject ? 'Save changes to ' + localProject.name : 'Save project locally'}
            onClick={() => localProject ? saveProject(localProject).catch(error => notify(error.message, 'error')) : setProjectDialog('save')}>Save</Button>
          <Button className="outline" disabled={!source || !!busy} aria-haspopup="dialog"
            title="Save as a new local project" onClick={() => setProjectDialog('saveAs')}>Save As</Button>
        </div>
        <button className="icon-button" title="Settings" aria-label="Settings" onClick={() => setSettingsOpen(true)}><Settings2 size={19}/></button>
        <button className="icon-button" title="How to use Decal Studio" aria-label="Help" onClick={() => setHelp(true)}><HelpCircle size={19}/></button>
      </nav>
    </header>
    {composer !== null && <React.Suspense fallback={<div className="busy-indicator">Loading PDF Composer…</div>}>
      <PdfComposer open={composer} onClose={() => setComposer(false)}/>
    </React.Suspense>}

    <Workspace setup={measuring} rightPanel={printing ? 'print' : reviewing ? 'detail' : null}>
      {measuring ? <ImageSetup source={source} adjusting={adjusting} busy={!!busy}
        onUpload={() => fileInput.current.click()} onCrop={openCrop} onRestore={cropUndo && restorePicture}
        reference={reference} whole={wholeReference} onReference={box => { setReference(box); setSetupTool('reference'); }}
        axis={axis} onAxis={setAxis} knownSize={knownSize} onSize={setKnownSize}
        dimensions={dimensions} onFinish={finishSetup}>
        <DecalQueue queue={queue}/>
      </ImageSetup> : <aside id="preparation-tools" className="settings-panel">
        <h2 className="dock-title">{creating ? <><Crop/>Create decals</> : <><Layers/>Decals on sheet</>}</h2>
        <DecalQueue queue={queue}/>
        <div className="settings-scroll" key={step}>
          {creating && <section className="setting-section">
            <h2>Select markings</h2>
            <p className="section-copy">Draw a decal or auto-detect markings. Drag a handle to resize. In Select mode, drag a box or use Shift or Ctrl to select several.</p>
            <div className="button-pair"><Button icon={Crop} className={tool === 'extract' ? 'tool-active' : 'outline'} onClick={() => setTool('extract')} disabled={!!busy}>Draw decal</Button><Button icon={ScanLine} className="outline" disabled={!!busy || !image} onClick={autoDetect}>Auto-detect</Button></div>
            <details className="advanced"><summary>Detection settings <ChevronDown size={13}/></summary><label className="range-label"><span>Group nearby details <b>{groupingDistance} px</b></span><input aria-label="Grouping distance" type="range" min="0" max="30" value={groupingDistance} onChange={event => setGroupingDistance(Number(event.target.value))}/></label></details>
          </section>}
          <section className="setting-section decals-heading">
            <div><h2>{creating ? 'Your decals' : 'Include in print'}</h2><p>{items.length} {items.length === 1 ? 'region' : 'regions'} · {printItems.length} rebuilt · {printableItems.length} printable</p></div>
            <div className="history-buttons"><button className="icon-button" aria-label="Undo decal edit" title="Undo decal edit" disabled={!undoStack.length || !!busy} onClick={undoEdit}><Undo2 size={17}/></button><button className="icon-button" aria-label="Redo decal edit" title="Redo decal edit" disabled={!redoStack.length || !!busy} onClick={redoEdit}><Redo2 size={17}/></button></div>
          </section>
          {creating && <div className="batch-action">
            <Button icon={Sparkles} className="full outline" disabled={!items.length || !!busy} onClick={() => openBatch(selection.length > 1)}>
              {selection.length > 1 ? 'Analyse selected' : 'Rebuild all decals'}
            </Button>
          </div>}
          {!items.length ? <div className="empty-list"><Layers size={26}/><strong>No decals yet</strong>
            <p>{creating ? 'Select a marking to preview and rebuild it here.' : 'Add a marking in Decal creation to include it on the sheet.'}</p>
          </div> : <>
          {activeIds.size > 1 ? <div className="multi-actions">
            <div><strong>{activeIds.size} selected</strong>
              <button className="text-button" disabled={!!busy} onClick={() => setAllIncluded(false, activeIds)}>Remove from print</button>
              <button className="text-button" onClick={() => printing ? setPrintSelection([]) : setSelection([])}>Clear selection</button>
            </div>
            <div>
              <Button className="primary" disabled={!!busy} onClick={() => setAllIncluded(true, activeIds)}>Add selected to print</Button>
              <Button className="danger-light" disabled={!!busy} onClick={deleteSelection}>Delete selected</Button>
            </div>
          </div> : <div className="decal-bulk-actions">
            <Button className="outline" disabled={!!busy} onClick={() => setAllIncluded(true)}>Add all to print</Button>
            <Button className="quiet" disabled={!!busy} onClick={() => setAllIncluded(false)}>Remove all from print</Button>
          </div>}
          <div className="decal-list">{physicalItems.map(item =>
            <div key={item.id} className={`decal-row ${activeIds.has(item.id) ? 'selected' : ''} ${item.included === false ? 'excluded' : ''}`}>
              <button className="decal-select" aria-label={`Preview ${item.name}`} aria-pressed={activeIds.has(item.id)} onClick={event => selectListItem(item, event)}>
                <div className="decal-thumb checker"><img src={item.svg ? svgUrl(item.svg) : item.image} alt=""/></div>
                <div className="decal-row-info"><strong>{item.name}</strong><span>{mmPerPixel ? `${format(item.width)} × ${format(item.height)} mm` : `${item.box.width} × ${item.box.height} px`}</span></div>
                {queue.pending.has(item.id) ? <span className="format-tag processing">{queue.pending.get(item.id) === queue.active ? 'In progress' : 'Queued'}</span> :
                <span className={`format-tag ${item.svg ? 'vector' : ''}`}>{item.svg ? 'Rebuilt' : item.analysis ? 'Analysed' : 'To rebuild'}</span>}
                {printing && <b className="quantity-tag">×{item.quantity}</b>}
              </button>
              <input className="print-inclusion" type="checkbox" aria-label={`Include ${item.name} in print`} title="Include in print sheet" checked={item.included !== false} disabled={!!busy} onChange={event => setPrintInclusion(item.id, event.target.checked)}/>
            </div>)}
          </div>
          </>}
          {creating && selected && selection.length === 1 && <section className="setting-section selected-settings">
            <div className="field-label">Decal name</div>
            <input className="name-input" aria-label="Decal name" value={selected.name} onChange={event => updateItem(selected.id, { name: event.target.value })}/>
            {!detailOpen && <Button icon={Layers} className="outline full" onClick={() => setDetailOpen(true)}>View detail &amp; rebuild</Button>}
            <div className="button-pair"><Button icon={Layers} className="outline" disabled={items.findIndex(item => item.id === selectedId) < 1 || !!busy} onClick={mergeSelectedWithPrevious} title="Join this region with the previous decal in the list">Join previous</Button><Button icon={Trash2} className="danger-light" disabled={!!busy} onClick={deleteSelection}>Delete decal</Button></div>
          </section>}
          {printing && printSelected && <section className="setting-section selected-settings">
            <h2>{printSelected.name}</h2>
            {colorEditor}
            {mmPerPixel && <>
              <div className="two-fields"><NumberField label="Width" value={format(printSelected.width)} disabled={!mmPerPixel || !!busy} onChange={value => { if (Number(value) > 0 && Number(value) <= 2000) updateItem(printSelected.id, { scale: Number(value) / (printSelected.box.width * mmPerPixel) }); }}/><NumberField label="Height" value={format(printSelected.height)} disabled={!mmPerPixel || !!busy} onChange={value => { if (Number(value) > 0 && Number(value) <= 2000) updateItem(printSelected.id, { scale: Number(value) / (printSelected.box.height * mmPerPixel) }); }}/></div>
              <div className="locked-note"><LockKeyhole size={11}/>Proportions locked · follows your reference</div>
              {!packing.autoRepack && <><div className="two-fields">{['x', 'y'].map(axis => <NumberField key={axis} label={`Print ${axis.toUpperCase()}`}
                value={format(printPosition?.[axis] ?? printSelected.printPosition?.[axis] ?? (packing.margin + printSelected.box[axis] * mmPerPixel))}
                min={0} disabled={!!busy} onChange={value => changePrintPosition(axis, value)}/>)}</div>
              <button className="text-button source-position-reset" disabled={(!printSelected.printPosition && !printSelected.copyPositions) || !!busy}
                onClick={() => { rememberEdit(); updateItem(printSelected.id, { printPosition: undefined, copyPositions: undefined }); }}>Reset to source position</button></>}
            </>}
            <NumberField label="Copies" value={printSelected.quantity} min={1} max={100} step={1} unit="qty" disabled={!!busy} onChange={value => {
              const quantity = Math.floor(Number(value));
              updateItem(printSelected.id, { quantity, copyPositions: printSelected.copyPositions?.slice(0, quantity) });
              if (quantity < printSelected.quantity) setPrintSelection([printSelected.id + '-1']);
            }}/>
            <p className="copy-position-note">{packing.autoRepack ? 'Copies fill available space before starting a new sheet.' : 'Increasing Copies adds sheets. Use Ctrl+C and Ctrl+V in the preview to paste on this sheet.'}</p>
          </section>}
        </div>
        <div className="step-actions">
          {creating
            ? <Button className="primary full" disabled={!items.length || !!busy} onClick={() => goToStep(2)}>Next · Print preparation <ArrowRight size={16}/></Button>
            : <Button icon={ArrowLeft} className="quiet full" disabled={!!busy} onClick={() => goToStep(1)}>{STEPS[0]}</Button>}
        </div>
      </aside>}

      <section className={printing ? 'editor-panel hidden' : 'editor-panel'} aria-label="Source image">
        <div className="canvas-toolbar">
          <div className="tool-group">
            {creating && <button className={tool === 'select' ? 'active' : ''} title="Select a decal" aria-label="Select decal tool" onClick={() => setTool('select')}><MousePointer2 size={17}/></button>}
            <button className={tool === 'pan' ? 'active' : ''} title="Pan the picture" aria-label="Pan tool" onClick={() => setTool('pan')}><Hand size={17}/></button>
            {measuring ? <button className={tool === 'reference' ? 'active' : ''} title="Draw a measured reference" aria-label="Reference tool" onClick={() => setTool('reference')}><Ruler size={17}/></button>
              : <button className={tool === 'extract' ? 'active' : ''} title="Draw a whole decal" aria-label="Extract tool" onClick={() => setTool('extract')}><Crop size={17}/></button>}
          </div>
          <span className="toolbar-hint">{tool === 'select' ? 'Click or drag a box to select' : tool === 'reference' ? referenceHint : tool === 'pan' ? 'Drag to move the picture' : 'Draw a complete decal'}</span>
          {creating && <button className="icon-button delete-zones" disabled={!selection.length || !!busy} onClick={deleteSelection}
            aria-label="Delete selected decal zones" title={selection.length > 1 ? 'Delete ' + selection.length + ' selected zones' : 'Delete selected zone'}><Trash2 size={16}/></button>}
          <div className="zoom-controls"><button aria-label="Zoom out" disabled={zoom <= 10} onClick={() => changeCanvasZoom(zoomRef.current / 1.25)}><ZoomOut size={15}/></button><span>{format(zoom, 0)}%</span><button aria-label="Zoom in" disabled={zoom >= 1600} onClick={() => changeCanvasZoom(zoomRef.current * 1.25)}><ZoomIn size={15}/></button><button aria-label="Fit image" title="Fit image" onClick={() => { pendingZoomAnchor.current = null; setZoom(100); requestAnimationFrame(() => { if (sourceArea.current) { sourceArea.current.scrollLeft = 0; sourceArea.current.scrollTop = 0; } }); }}><Maximize size={14}/></button></div>
        </div>
        <div ref={sourceArea} className="source-scroll">
          {source && <div ref={imageFrame} className={`image-frame ${tool === 'pan' ? 'panning' : ''}`} style={{ width: sourceFitWidth * zoom / 100, aspectRatio: `${source.width}/${source.height}` }}>
            {measuring && <ImageDimensions width={dimensions ? dimensions.width + ' mm' : source.width + ' px'}
              height={dimensions ? dimensions.height + ' mm' : source.height + ' px'}/>}
            <img className="source-image" src={source.url} alt="Decal sheet source" draggable="false"/>
            <svg className={`source-overlay ${tool === 'select' ? 'is-selecting' : ''}`} viewBox={`0 0 ${source.width} ${source.height}`} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => { dragStart.current = null; panStart.current = null; setDrag(null); }}>
              {creating && items.map(item => <g key={item.id} data-decal-id={item.id} role="button" tabIndex={0}
                aria-label={'Preview ' + item.name + ' on picture'} aria-pressed={selectedIds.has(item.id)}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectDecal(item.id, event); } }}
                className={(selectedIds.has(item.id) ? 'selected-region' : 'extracted-region') + (item.included === false ? ' excluded-region' : '')}>
                <title>{item.name} · {item.included === false ? 'not in print' : 'in print'}</title>
                <rect {...(item.id === selectedId ? activeBox : item.box)}/>
              </g>)}
              {creating && activeBox && selection.length === 1 && tool !== 'pan' &&
                <ResizeHandles box={activeBox} size={8 / sourceScale}/>}
              {measuring && reference && !drag && <rect className="setup-selection" fill={wholeReference ? 'none' : '#00b48a24'} {...reference}/>}
              {drag && !resizing && <rect className={`drag-region ${tool === 'reference' ? 'reference-drag' : ''}`} {...drag}/>}
            </svg>
            {creating && activeBox && selection.length === 1 && tool !== 'pan' &&
              <div className="zone-controls" style={{
                left: `clamp(0px, ${activeBox.x / source.width * 100}%, max(0px, 100% - 112px))`,
                top: (activeBox.y + (labelAbove ? 0 : activeBox.height)) / source.height * 100 + '%',
                transform: labelAbove ? 'translateY(-41px)' : 'translateY(14px)',
              }}>
                <span>{resizing ? `${activeBox.width} × ${activeBox.height} px` : selected.name}</span>
                {!resizing && <button className="zone-delete" aria-label="Delete decal zone" title="Delete decal zone" disabled={!!busy} onClick={deleteSelection}>
                  <Trash2 size={15}/>
                </button>}
              </div>}
          </div>}
        </div>
      </section>

      {/* Keep the current review across steps. */}
      <aside className={`detail-preview ${reviewing ? '' : 'hidden'}`}>
          <h2 className="dock-title">Detail &amp; rebuild<span>{selected?.name}</span>
            <button className="icon-button" aria-label="Close detail panel" onClick={() => setDetailOpen(false)}><X size={17}/></button>
          </h2>
          <DecalComparison item={physicalItems.find(item => item.id === selectedId)}/>
          {reviewing && <DecalReferences key={selected.id} item={selected} disabled={!!busy || !!pending}
            onAdd={addReferences} onRemove={index => {
              const references = selected.references.filter((_, i) => i !== index);
              rememberEdit();
              updateItem(selected.id, { references: references.length ? references : undefined });
            }}/>}
          {reviewing && colorEditor}
          <div className="detail-selection-actions">{selected ? <><Button icon={selected.included === false ? Plus : X} className={selected.included === false ? 'primary' : 'outline'} disabled={!!busy} onClick={() => setPrintInclusion(selected.id, selected.included === false)}>{selected.included === false ? 'Add to print' : 'Remove from print'}</Button><span>{selected.included === false ? 'Detected only · not printed' : !selected.svg ? 'Selected for print · rebuild required' : `${selected.quantity} ${selected.quantity === 1 ? 'copy' : 'copies'} included in the sheet`}</span></> : <span>Click a detected decal on the picture to preview it.</span>}</div>
          <VisionRebuild ref={rebuildEditor} key={`${sourceVersion.current}-${selectedId}-${rebuildRevision}`}
            item={selected} settings={vision} disabled={!!busy} pending={pending} queued={pending !== queue.active}
            onSettings={() => setSettingsOpen(true)}
            onStart={queue.enqueue} onCancel={() => queue.cancel(pending)}/>
      </aside>

      {printing && <>
        <PrintPreview page={page} pageIndex={pageIndex} pageCount={layout.pageCount} paper={paper}
          changeSheet={index => { setPageIndex(index); setPrintSelection([]); }}
          margin={packing.margin} reserve={reserve} items={printItems} placements={placements}
          showGuides={showGuides} warning={exportWarning} selection={printSelection}
          onSelect={setPrintSelection} onMove={placeCopies} onPaste={pasteCopies} onDelete={deleteCopies} busy={!!busy}/>
      <aside id="print-tools" className="print-panel">
        <div className="dock-title">
          <Download/><h2>Paper &amp; export</h2>
          <Button icon={Layers} disabled={!!busy || packing.autoRepack || (!layout.placements.length && !layout.unplaced.length)}
            title="Rearrange all printable copies across sheets at their current size" onClick={() => packDecals('all')}>Repack all</Button>
        </div>
        <div className="print-settings"><div className="paper-row"><label>Paper size<select aria-label="Paper size" value={pagePreset} onChange={event => changePagePreset(event.target.value)}><option value="a4">A4 · 210 × 297 mm</option><option value="a5">A5 · 148 × 210 mm</option><option value="letter">Letter · 216 × 279 mm</option><option value="custom">Custom size</option></select></label><button className="icon-button paper-rotate" title="Rotate page" aria-label="Rotate page" onClick={() => { setPage({ width: page.height, height: page.width }); setPagePreset('custom'); }}><RotateCw size={17}/></button></div>{pagePreset === 'custom' && <div className="two-fields"><NumberField label="Page width" min={30} value={page.width} onChange={value => { if (Number(value) >= 30 && Number(value) <= 2000) setPage(previous => ({ ...previous, width: Number(value) })); }}/><NumberField label="Page height" min={30} value={page.height} onChange={value => { if (Number(value) >= 30 && Number(value) <= 2000) setPage(previous => ({ ...previous, height: Number(value) })); }}/></div>}<NumberField label="Page margin" value={packing.margin} min={0} max={100} onChange={value => setPacking(previous => ({ ...previous, margin: Math.max(0, Math.min(100, Number(value) || 0)) }))}/>
          <div className="packing-options">
            <NumberField label="Cutting gap" value={packing.gap} min={0} max={50} onChange={value => setPacking(previous => ({ ...previous, gap: Number(value) }))}/>
            <label><input type="checkbox" checked={packing.allowRotation} onChange={event => setPacking(previous => ({ ...previous, allowRotation: event.target.checked }))}/> Allow 90° rotation</label>
            <PackingControls settings={packing} busy={!!busy} onMode={changePlacementMode}
              canPack={placements.filter(p => selectedCopies.has(p.instanceId)).length > 1} onPack={() => packDecals('selection')}/>
            {!packing.autoRepack && layout.unplaced.length > 0 && <>
              <strong>{layout.unplaced.length} outside the print area</strong>
              <p>Keep placed decals fixed and use extra sheets if needed. Sizes stay unchanged.</p>
              <Button className="outline full" icon={Layers} disabled={!!busy} onClick={() => packDecals('outside')}>Pack outside decals</Button>
            </>}
          </div>
          {!layout.unplaced.length && <p className="fixed-layout-note">{packing.autoRepack ? 'Paper, spacing and decal changes repack all copies. Drag a decal to switch to manual placement.' : 'Drag decals to position them. Use the wheel to zoom and the middle button to pan.'}</p>}
        </div>
        <div className="print-bottom"><div className="packing-stats"><div><strong>{layout.placements.length}</strong><span>total prints</span></div><div><strong>{layout.pageCount || '—'}</strong><span>{layout.pageCount === 1 ? 'sheet' : 'sheets'}</span></div><div><strong>{format(layout.utilization * 100, 1)}<small>%</small></strong><span>paper used</span></div></div>
          <div className="paper-mode"><span>Decal film</span><div className="segmented"><button className={paper === 'clear' ? 'active' : ''} onClick={() => setPaper('clear')}>Clear</button><button className={paper === 'white' ? 'active' : ''} onClick={() => setPaper('white')}>White</button></div></div><div className="paper-note"><span className="info-circle">i</span><p>{paper === 'clear' ? 'A standard home printer leaves white areas transparent on clear film.' : 'White film supplies the white. Trim closely around each finished decal.'}</p></div>
          <div className="preview-toggles"><label><input type="checkbox" checked={showGuides} onChange={event => setShowGuides(event.target.checked)}/>Preview guides</label><label><input type="checkbox" checked={testSquare} onChange={event => setTestSquare(event.target.checked)}/>10 mm test square</label></div>
          {exportWarning && <div className="inline-warning">{exportWarning}</div>}
          <Button icon={Download} className="primary full export-button" disabled={!canExport} onClick={() => exportSheet('pdf')}>Export print PDF <span>{layout.pageCount > 1 ? `${layout.pageCount} sheets` : '100% size'}</span></Button>
          <Button icon={FileImage} className="outline full export-button png-export" disabled={!canExport || !placements.length} onClick={() => exportSheet('png')}>Export HD PNG <span>Sheet {pageIndex + 1} · 600 dpi</span></Button>
          <button className="svg-export text-button" disabled={!canExport || !placements.length} onClick={() => { download(currentSvg, `decal-sheet-${pageIndex + 1}.svg`, 'image/svg+xml'); notify('SVG exported with its physical dimensions in millimetres.'); }}><ArrowDownToLine size={13}/>Save current sheet as SVG</button>
        </div>
      </aside>
      </>}
    </Workspace>
    <input ref={fileInput} className="hidden" type="file" accept="image/png,image/jpeg,image/webp,image/bmp" onChange={event => { importFile(event.target.files[0]); event.target.value = ''; }}/>
    <input ref={projectInput} className="hidden" type="file" accept=".json,.decal.json" onChange={event => { openProject({ file: event.target.files[0] }); event.target.value = ''; }}/>
    {projectDialog && <ProjectDialog key={projectDialog} mode={projectDialog} current={localProject} source={source} busy={!!busy}
      onClose={() => setProjectDialog(null)} onSave={saveProject} onOpen={name => openProject({ name })}
      onImport={() => { setProjectDialog(null); projectInput.current.click(); }}
      onDownload={downloadProject} onRename={renameProject} onCopy={() => setProjectDialog('saveAs')}/>}
    {pendingCrop && <CropDialog key={pendingCrop.id} image={pendingCrop.image} name={pendingCrop.name} isUploaded={pendingCrop.uploaded} onApply={applyPictureCrop} onCancel={() => setPendingCrop(null)} busy={!!busy}/>}
    {notice && <div className={`toast ${notice.type}`} role="status">{notice.type === 'error' ? <HelpCircle size={18}/> : <Check size={18}/>}<span>{notice.text}</span><button aria-label="Dismiss message" onClick={() => setNotice(null)}><X size={15}/></button></div>}
    {settingsOpen && <VisionSettings settings={vision} onSave={settingsSaved} onClose={() => setSettingsOpen(false)}/>}
    {batch && <BatchRebuild {...batch} settings={vision} onStart={(plan, analyseOnly) => { queue.enqueue(plan, analyseOnly); setBatch(null); }} onClose={() => setBatch(null)}/>}
    {busy && <div className="busy-indicator" role="status"><LoaderCircle size={17} className="spin"/>{busy}</div>}
    {help && <div className="modal-backdrop" onClick={() => setHelp(false)}>
      <div className="help-modal" role="dialog" aria-modal="true" aria-label="Getting started" onClick={event => event.stopPropagation()}>
        <button className="icon-button close-modal" aria-label="Close help" onClick={() => setHelp(false)}><X size={20}/></button>
        <h2>From picture to print</h2>
        <div className="help-note"><strong>Image setup</strong><br/>Upload and crop your image. Draw around a known feature or use the whole image. Enter its real width or height in millimetres and continue. To adjust it later, choose Image setup in the header.</div>
        <ol>
          <li><strong>{STEPS[0]}</strong><p>Draw a decal or use Auto-detect. Select a region and choose Analyse decal. Check the lettering and design, then choose Confirm &amp; rebuild. The result applies automatically. Use Undo to revert it. Use Rebuild all decals to process multiple crops automatically. Rebuilding requires an API key in Settings.</p></li>
          <li><strong>{STEPS[1]}</strong><p>Choose paper and film. Check the decals to include, adjust their size, position and copies, then export. Print the PDF at Actual size / 100% and verify the 10 mm test square.</p></li>
        </ol>
        <div className="help-note">Zoom with the wheel and pan with the middle mouse button. Close the detail panel for a wider view and select a decal to reopen it.</div>
        <Button className="primary full" onClick={() => setHelp(false)}>Back to the workbench</Button>
      </div>
    </div>}
  </div>;
}
