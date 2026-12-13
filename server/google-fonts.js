import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import * as fontkit from 'fontkit';

export const GOOGLE_FONT_FAMILIES = [
  ['arimo', 'Arimo'], ['tinos', 'Tinos'], ['cousine', 'Cousine'],
  ['roboto', 'Roboto'], ['notosans', 'Noto Sans'], ['opensans', 'Open Sans'], ['lato', 'Lato'],
  ['robotocondensed', 'Roboto Condensed'], ['barlowcondensed', 'Barlow Condensed'], ['oswald', 'Oswald'],
  ['montserrat', 'Montserrat'], ['sourcesans3', 'Source Sans 3'], ['ptsans', 'PT Sans'],
  ['ptserif', 'PT Serif'], ['librebaskerville', 'Libre Baskerville'], ['playfairdisplay', 'Playfair Display'],
  ['allertastencil', 'Allerta Stencil'], ['stardosstencil', 'Stardos Stencil'], ['blackopsone', 'Black Ops One'],
  ['anton', 'Anton'], ['ibmplexmono', 'IBM Plex Mono'], ['robotomono', 'Roboto Mono'],
  ['archivo', 'Archivo'], ['barlow', 'Barlow'], ['notoserif', 'Noto Serif'], ['bitter', 'Bitter'],
].map(([slug, family]) => ({ slug, family }));

const CACHE_DIRECTORY = fileURLToPath(new URL('../.cache/fonts/', import.meta.url));
const safeFilename = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._,\[\]-]*\.ttf$/.test(value);
const faceId = (slug, filename, weight, italic) => `font-${createHash('sha256').update(`google:${slug}:${filename}:${weight}:${italic}`).digest('hex').slice(0, 12)}`;

/** Read only the font records, never arbitrary source_file references. */
export function parseGoogleFontMetadata(text) {
  if (typeof text !== 'string' || text.length > 200000) throw new Error('Invalid Google Fonts metadata.');
  const license = /^license:\s*"(OFL|APACHE2)"/m.exec(text)?.[1];
  if (!license) throw new Error('This Google font has no supported open license.');
  const entries = [];
  for (const [, block] of text.matchAll(/^fonts\s*\{([\s\S]*?)^\}/gm)) {
    const filename = /^\s*filename:\s*"([^"]+)"/m.exec(block)?.[1];
    const style = /^\s*style:\s*"(normal|italic)"/m.exec(block)?.[1];
    const weight = Number(/^\s*weight:\s*(\d+)/m.exec(block)?.[1]);
    if (safeFilename(filename) && style && weight >= 100 && weight <= 900) entries.push({ filename, style, weight });
  }
  if (!entries.length) throw new Error('No supported TrueType files were listed by Google Fonts.');
  return { license, entries };
}

function requestedFiles(metadata) {
  const normal = metadata.entries.filter(entry => entry.style === 'normal');
  const italic = metadata.entries.filter(entry => entry.style === 'italic');
  const near = (entries, weight) => entries.toSorted((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight))[0];
  return [...new Map([near(normal, 400), near(normal, 700), near(italic, 400)].filter(Boolean).map(entry => [entry.filename, entry])).values()];
}

function facesForFile(slug, family, filename, font, metadataEntry) {
  const axis = font.variationAxes?.wght;
  const weights = axis ? [400, 700].filter(weight => weight >= axis.min && weight <= axis.max) : [metadataEntry.weight];
  return weights.map(weight => {
    const italic = metadataEntry.style === 'italic';
    const style = `${weight >= 600 ? 'Bold' : weight <= 350 ? 'Light' : 'Regular'}${italic ? ' Italic' : ''}`.replace('Regular Italic', 'Italic');
    return {
      id: faceId(slug, filename, weight, italic), family, style,
      label: `${family} · ${style} · Google Fonts`, source: 'google',
      url: `https://fonts.google.com/specimen/${family.replaceAll(' ', '+')}`,
      font: axis ? font.getVariation({ wght: weight }) : font,
    };
  });
}

/** Downloads are restricted to Google's public font repository and known names. */
export class GoogleFontLibrary {
  constructor({ cacheDirectory = CACHE_DIRECTORY, fetchImpl = globalThis.fetch, families = GOOGLE_FONT_FAMILIES } = {}) {
    this.cacheDirectory = cacheDirectory;
    this.fetchImpl = fetchImpl;
    this.families = families;
    this.faces = new Map();
    this.complete = new Set();
    this.loaded = false;
    this.pending = null;
    this.lastAttempt = 0;
  }

  loadCache() {
    if (this.loaded) return;
    this.loaded = true;
    for (const { slug, family } of this.families) {
      try {
        const directory = path.join(this.cacheDirectory, slug);
        const manifest = JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
        if (manifest.version !== 1 || manifest.slug !== slug || !['OFL', 'APACHE2'].includes(manifest.license) || !Array.isArray(manifest.files) || manifest.files.length > 4) continue;
        if (!existsSync(path.join(directory, manifest.license === 'OFL' ? 'OFL.txt' : 'LICENSE.txt'))) continue;
        const loaded = [];
        for (const entry of manifest.files) {
          if (!safeFilename(entry.filename) || !['normal', 'italic'].includes(entry.style) || !Number.isSafeInteger(entry.weight) || entry.weight < 100 || entry.weight > 900) throw new Error('Invalid font cache entry.');
          const font = fontkit.openSync(path.join(directory, entry.filename));
          if (!font.layout || !font.unitsPerEm) throw new Error('Unsupported font.');
          loaded.push(...facesForFile(slug, family, entry.filename, font, entry));
        }
        if (!loaded.length) continue;
        for (const face of loaded) this.faces.set(face.id, face);
        this.complete.add(slug);
      } catch { /* Incomplete caches are repaired by the next download. */ }
    }
  }

  getFaces() {
    this.loadCache();
    const order = new Map(this.families.map((family, index) => [family.family, index]));
    const styleOrder = face => face.style === 'Regular' ? 0 : face.style === 'Bold' ? 1 : face.style === 'Italic' ? 2 : 3;
    return [...this.faces.values()].sort((a, b) => order.get(a.family) - order.get(b.family) || styleOrder(a) - styleOrder(b) || a.id.localeCompare(b.id));
  }

  async fetchFile(repositoryPath, maximum, signal) {
    if (!/^(ofl|apache)\/[a-z0-9]+\/[A-Za-z0-9._,%\[\]-]+$/.test(repositoryPath)) throw new Error('Unsupported Google Fonts resource.');
    const url = `https://raw.githubusercontent.com/google/fonts/main/${repositoryPath}`;
    return this.fetchUrl(url, maximum, signal);
  }

  async fetchUrl(url, maximum, signal) {
    if (!/^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/main\/(ofl|apache)\/[a-z0-9]+\/[A-Za-z0-9._,%\[\]-]+$/.test(url)
      && url !== 'https://raw.githubusercontent.com/googlefonts/tinos/main/OFL.txt') throw new Error('Unsupported Google Fonts host or resource.');
    const response = await this.fetchImpl(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), redirect: 'error' });
    if (!response.ok) throw new Error(`Google Fonts returned HTTP ${response.status}.`);
    if (Number(response.headers.get('content-length')) > maximum) throw new Error('The Google Fonts file is too large.');
    const chunks = []; let length = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > maximum) throw new Error('The Google Fonts file is too large.');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks);
  }

  async saveFile(directory, filename, buffer) {
    const temporary = path.join(directory, `${filename}.${randomUUID()}.tmp`);
    await writeFile(temporary, buffer);
    await rename(temporary, path.join(directory, filename));
  }

  async downloadFamily({ slug, family }, signal) {
    let metadataBuffer; let repository;
    for (const root of ['ofl', 'apache']) {
      try { metadataBuffer = await this.fetchFile(`${root}/${slug}/METADATA.pb`, 200000, signal); repository = root; break; }
      catch (error) { if (signal.aborted || !error.message.includes('HTTP 404')) throw error; }
    }
    if (!metadataBuffer) throw new Error('Google font metadata is unavailable.');
    const metadata = parseGoogleFontMetadata(metadataBuffer.toString('utf8'));
    const licenseName = metadata.license === 'OFL' ? 'OFL.txt' : 'LICENSE.txt';
    let license;
    try { license = await this.fetchFile(`${repository}/${slug}/${licenseName}`, 200000, signal); }
    catch (error) {
      // The current public Tinos package omits its OFL file; its official
      // Google Fonts upstream repository carries the same font's license.
      if (slug !== 'tinos' || metadata.license !== 'OFL' || !error.message.includes('HTTP 404')) throw error;
      license = await this.fetchUrl('https://raw.githubusercontent.com/googlefonts/tinos/main/OFL.txt', 200000, signal);
    }
    const files = requestedFiles(metadata);
    const downloaded = [];
    for (const entry of files) {
      const buffer = await this.fetchFile(`${repository}/${slug}/${encodeURIComponent(entry.filename)}`, 8 * 1024 * 1024, signal);
      const signature = buffer.subarray(0, 4).toString('hex');
      if (!['00010000', '4f54544f', '74727565'].includes(signature)) throw new Error('Google Fonts did not return a valid font file.');
      const font = fontkit.create(buffer);
      if (!font.layout || !font.unitsPerEm) throw new Error('The downloaded font cannot provide outlines.');
      downloaded.push({ entry, buffer, faces: facesForFile(slug, family, entry.filename, font, entry) });
    }
    const directory = path.join(this.cacheDirectory, slug);
    await mkdir(directory, { recursive: true });
    await this.saveFile(directory, 'METADATA.pb', metadataBuffer);
    await this.saveFile(directory, licenseName, license);
    for (const file of downloaded) await this.saveFile(directory, file.entry.filename, file.buffer);
    await this.saveFile(directory, 'manifest.json', Buffer.from(JSON.stringify({ version: 1, slug, license: metadata.license, files })));
    for (const file of downloaded) for (const face of file.faces) this.faces.set(face.id, face);
    this.complete.add(slug);
  }

  async ensure() {
    this.loadCache();
    if (this.pending) return this.pending;
    const missing = this.families.filter(family => !this.complete.has(family.slug));
    if (!missing.length) return { faces: this.getFaces(), downloaded: 0, failed: [] };
    if (Date.now() - this.lastAttempt < 30000) return { faces: this.getFaces(), downloaded: 0, failed: missing.map(item => item.family) };
    this.lastAttempt = Date.now();
    this.pending = (async () => {
      let next = 0; let downloaded = 0; const failed = [];
      const signal = AbortSignal.timeout(30000);
      await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
        while (next < missing.length) {
          const family = missing[next++];
          if (signal.aborted) { failed.push(family.family); continue; }
          try { await this.downloadFamily(family, signal); downloaded++; }
          catch { failed.push(family.family); }
        }
      }));
      return { faces: this.getFaces(), downloaded, failed };
    })();
    try { return await this.pending; } finally { this.pending = null; }
  }
}

export const googleFontLibrary = new GoogleFontLibrary();
