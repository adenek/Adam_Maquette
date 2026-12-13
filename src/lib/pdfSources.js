import { uid, validateComposition } from './composition.js';
import { readFile } from './image.js';

const maxBytes = 100 * 1024 * 1024;

async function parseFile(file, remaining) {
  const response = await fetch('/api/preview/pdf?remaining=' + remaining, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Decal-Studio': 'preview' },
    body: file.bytes,
  });
  if (response.status === 404) throw new Error('Restart Decal Studio to enable vector PDF previews.');
  const pages = await response.json();
  if (!response.ok) throw new Error(file.name + ' — ' + pages.error);
  return pages.map(page => ({ ...page, id: file.id + '-' + page.index, fileId: file.id }));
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
