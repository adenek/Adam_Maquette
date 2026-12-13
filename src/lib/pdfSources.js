import { getDocument, GlobalWorkerOptions, AnnotationMode, Util } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { detectArtwork, pt, readBoundaries } from './pdfArtwork.js';
import { uid, validateComposition } from './composition.js';
import { readFile } from './image.js';

GlobalWorkerOptions.workerSrc = worker;
const maxBytes = 100 * 1024 * 1024;

async function calibrationMark(pdfPage, viewport) {
  // Older Studio sheets label the test square 12 mm from its left edge.
  const text = await pdfPage.getTextContent();
  const label = text.items.find(item => /10\s*[×x]\s*10\s*mm.*print at 100%/i.test(item.str));
  if (!label || viewport.rotation !== 0) return null;
  const [,,,, x, y] = Util.transform(viewport.transform, label.transform);
  return { x: x / pt - 12.4, y: y / pt - 6.4, width: 13 + label.width / pt, height: 10.8 };
}

async function parseFile(file, remaining) {
  const task = getDocument({ data: file.bytes.slice(), useSystemFonts: true });
  try {
    const doc = await task.promise;
    if (doc.numPages > remaining) throw new Error('Use up to 100 source pages in a composition.');
    const { info } = await doc.getMetadata();
    const pages = [];
    for (let index = 0; index < doc.numPages; index++) {
      const pdfPage = await doc.getPage(index + 1);
      const viewport = pdfPage.getViewport({ scale: 1 });
      const { width, height, transform, viewBox } = viewport;
      if (!(width > 0 && height > 0 && width <= 5000 * pt && height <= 5000 * pt)) throw new Error('Unsupported PDF dimensions.');
      const page = { id: file.id + '-' + index, fileId: file.id, index, width: width / pt, height: height / pt, transform, viewBox };
      const canvas = document.createElement('canvas');
      const scale = 1800 / Math.max(width, height);
      canvas.width = Math.ceil(width * scale);
      canvas.height = Math.ceil(height * scale);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const preview = pdfPage.getViewport({ scale });
      await pdfPage.render({ canvasContext: context, viewport: preview,
        transform: [canvas.width / preview.width, 0, 0, canvas.height / preview.height, 0, 0],
        background: 'rgba(0,0,0,0)', annotationMode: AnnotationMode.DISABLE }).promise;
      const exact = readBoundaries(info, page);
      const mark = !exact && info?.Creator === 'Decal Studio local app' ? await calibrationMark(pdfPage, viewport) : null;
      const boxes = exact ?? detectArtwork(context.getImageData(0, 0, canvas.width, canvas.height), page, 0.8, mark);
      pages.push({ ...page, preview: canvas.toDataURL(), exact: !!exact, boxes });
      canvas.width = canvas.height = 0;
      pdfPage.cleanup();
    }
    return pages;
  } catch (error) {
    throw new Error(file.name + ' — ' + (error.name === 'PasswordException' ? 'Choose an unlocked PDF.' : error.message));
  } finally { await task.destroy(); }
}

export async function importPdfs(input, current) {
  let total = current.files.reduce((sum, f) => sum + f.bytes.length, 0);
  const files = [], pages = [], regions = [];
  for (const file of input) {
    total += file.size;
    if (total > maxBytes) throw new Error('Use up to 100 MB of source PDFs.');
    const source = { id: uid(), name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
    const added = await parseFile(source, 100 - pages.length - current.pages.length);
    for (const page of added) {
      for (const box of page.boxes) regions.push({ id: uid(), pageId: page.id, box });
    }
    if (regions.length + current.regions.length > 5000) throw new Error('Use up to 5,000 source decals.');
    files.push(source);
    pages.push(...added);
  }
  return { files, pages, regions };
}

export async function saveComposition({ files, regions, copies, settings }) {
  const sources = await Promise.all(files.map(async ({ id, name, bytes }) => ({
    id, name, data: (await readFile(new Blob([bytes]))).split(',')[1],
  })));
  return JSON.stringify({ version: 1, files: sources, regions, copies, settings });
}

export async function openComposition(file) {
  if (file.size > 145 * 1024 * 1024) throw new Error('Choose a composition under 145 MB.');
  const raw = JSON.parse(await file.text());
  if (raw?.version !== 1 || !Array.isArray(raw.files) || !raw.files.length || raw.files.length > 100) throw new Error('Choose a saved PDF composition.');
  const files = [], pages = [];
  let total = 0;
  for (const source of raw.files) {
    if (typeof source?.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(source.id) || files.some(f => f.id === source.id)
      || typeof source.name !== 'string' || typeof source.data !== 'string') throw new Error('Invalid source in composition.');
    const bytes = Uint8Array.from(atob(source.data), char => char.charCodeAt(0));
    total += bytes.length;
    if (total > maxBytes) throw new Error('Use up to 100 MB of source PDFs.');
    const pdf = { id: source.id, name: source.name, bytes };
    pages.push(...await parseFile(pdf, 100 - pages.length));
    files.push(pdf);
  }
  return { files, pages, ...validateComposition(raw, pages) };
}
