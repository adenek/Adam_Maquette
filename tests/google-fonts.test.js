import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import sharp from 'sharp';
import { PNG } from 'pngjs';
import { GoogleFontLibrary, parseGoogleFontMetadata } from '../server/google-fonts.js';
import { matchGoogleFonts, rebuildText, scoreFontMasks, extractFontInkMask } from '../server/text-reconstruction.js';

const families = [{ slug: 'arimo', family: 'Arimo' }, { slug: 'tinos', family: 'Tinos' }];
const fontPath = path.join(process.env.WINDIR || 'C:/Windows', 'Fonts', 'arial.ttf');
const metadata = filename => `name: "Mock family"\nlicense: "OFL"\nfonts {\n name: "Mock family"\n style: "normal"\n weight: 400\n filename: "${filename}"\n}\n`;

async function fixture(t, selected = families) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'decal-google-font-test-'));
  t.after(async () => {
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(`${path.resolve(os.tmpdir())}${path.sep}`));
    await rm(resolved, { recursive: true, force: true });
  });
  const font = await readFile(fontPath);
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    const filename = decodeURIComponent(new URL(url).pathname.split('/').pop());
    return new Response(filename === 'METADATA.pb' ? metadata('Arimo-Regular.ttf') : filename === 'OFL.txt' ? 'SIL OPEN FONT LICENSE Version 1.1' : font, { status: 200 });
  };
  const library = new GoogleFontLibrary({ cacheDirectory: directory, families: selected, fetchImpl });
  return { directory, requests, library };
}

test('Google metadata chooses font records and rejects unsafe files or unsupported licensing', () => {
  const parsed = parseGoogleFontMetadata(metadata('Arimo[wght].ttf'));
  assert.equal(parsed.license, 'OFL');
  assert.equal(parsed.entries[0].filename, 'Arimo[wght].ttf');
  assert.throws(() => parseGoogleFontMetadata(metadata('../../private.ttf')), /No supported/);
  assert.throws(() => parseGoogleFontMetadata(metadata('https://example.com/font.ttf')), /No supported/);
  assert.throws(() => parseGoogleFontMetadata(metadata('A.ttf').replace('OFL', 'PROPRIETARY')), /license/);
});

test('official font download cache stores metadata, license and fonts without sending source content', async t => {
  const { directory, requests, library } = await fixture(t);
  const result = await library.ensure();
  assert.equal(result.downloaded, 2);
  assert.deepEqual(result.failed, []);
  assert.equal(result.faces.length, 2);
  for (const { url, options } of requests) {
    assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/main\/ofl\/(arimo|tinos)\//);
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, 'error');
  }
  const files = await readdir(path.join(directory, 'arimo'));
  assert.ok(files.includes('manifest.json') && files.includes('OFL.txt') && files.includes('METADATA.pb') && files.includes('Arimo-Regular.ttf'));
  const offline = new GoogleFontLibrary({ cacheDirectory: directory, families, fetchImpl: () => { throw new Error('Offline test must not make any requests.'); } });
  const cached = await offline.ensure();
  assert.equal(cached.downloaded, 0);
  assert.deepEqual(cached.faces.map(face => face.id), result.faces.map(face => face.id));
  assert.ok(cached.faces.every(face => face.font.layout('A5e').glyphs.length === 3));
});

test('download validation refuses untrusted URLs, oversized files and invalid font bodies', async t => {
  const { library } = await fixture(t, [families[0]]);
  await assert.rejects(() => library.fetchUrl('https://example.com/font.ttf', 100, AbortSignal.timeout(1000)), /Unsupported/);
  await assert.rejects(() => library.fetchFile('../private.ttf', 100, AbortSignal.timeout(1000)), /Unsupported/);
  library.fetchImpl = async () => new Response('123456', { status: 200, headers: { 'content-length': '500' } });
  await assert.rejects(() => library.fetchFile('ofl/arimo/OFL.txt', 10, AbortSignal.timeout(1000)), /too large/);
  library.fetchImpl = async url => new Response(url.endsWith('METADATA.pb') ? metadata('A.ttf') : 'not a font', { status: 200 });
  const failed = await library.ensure();
  assert.equal(failed.faces.length, 0); assert.deepEqual(failed.failed, ['Arimo']);
});

test('outline similarity scores exact masks highest and empty or displaced ink lower', () => {
  const source = Uint8Array.from([0, 0, 255, 255, 0, 0]);
  assert.equal(scoreFontMasks(source, source), 100);
  assert.equal(scoreFontMasks(source, Uint8Array.from([255, 255, 0, 0, 0, 0])), 0);
  assert.ok(scoreFontMasks(source, Uint8Array.from([0, 128, 255, 128, 0, 0])) > 50);
  assert.equal(scoreFontMasks(source, new Uint8Array(source.length)), 0);
  assert.throws(() => scoreFontMasks(source, new Uint8Array(1)), /dimensions/);
});

test('font masks compare contrasting badge lettering rather than its opaque plate or transparent margins', () => {
  for (const inverted of [false, true]) {
    const png = new PNG({ width: 30, height: 24 });
    for (let y = 4; y <= 19; y++) for (let x = 4; x <= 25; x++) {
      const letter = y >= 8 && y <= 15 && (x === 10 || x === 11 || x === 18 || x === 19);
      const value = (letter !== inverted) ? 255 : 0;
      png.data.set([value, value, value, 255], (y * png.width + x) * 4);
    }
    const original = Buffer.from(png.data);
    const mask = extractFontInkMask(png);
    assert.equal(mask[0], 0, 'transparent margin is never text ink');
    assert.equal(mask[5 * png.width + 5], 0, 'the rectangular plate is removed from the comparison');
    assert.equal(mask[10 * png.width + 10], 255, 'contrasting lettering remains full ink');
    assert.deepEqual(png.data, original, 'comparison does not alter the source image');
  }
});

test('single white, black and saturated-colour stencils keep their exact soft alpha masks', () => {
  for (const color of [[255, 255, 255], [0, 0, 0], [255, 0, 0]]) {
    const png = new PNG({ width: 20, height: 18 });
    for (let y = 4; y <= 13; y++) for (let x = 6; x <= 13; x++) png.data.set([...color, x === 6 ? 90 : 255], (y * png.width + x) * 4);
    const mask = extractFontInkMask(png);
    assert.equal(mask[0], 0);
    assert.equal(mask[8 * png.width + 6], 90);
    assert.equal(mask[8 * png.width + 10], 255);
  }
});

test('a local visual comparison ranks a matching Arial substitute and returns font paths for review', async t => {
  const { library, requests } = await fixture(t, [families[0]]);
  const svg = rebuildText({ width: 180, height: 40, text: 'Model A5e 123' }).svg;
  const image = `data:image/png;base64,${(await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')}`;
  const result = await matchGoogleFonts({ image, text: 'Model A5e 123', settings: { tracking: 0 }, limit: 3 }, { library });
  assert.equal(result.matches[0].family, 'Arimo');
  assert.ok(result.matches[0].score >= 85, `font similarity was ${result.matches[0].score}`);
  assert.match(result.matches[0].svg, /<path /);
  assert.doesNotMatch(result.matches[0].svg, /<text|font-family/);
  assert.ok(result.fonts.some(font => font.id === result.matches[0].id));
  assert.ok(requests.every(request => !request.url.includes('Model') && !request.options.body), 'no source text or pixels are sent to a remote service');
});

test('font match validation and empty masks do not cause any downloads', async t => {
  const { library, requests } = await fixture(t, [families[0]]);
  const png = new PNG({ width: 20, height: 20 });
  const image = `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
  for (const body of [{ image, text: '' }, { image, text: 'x'.repeat(401) }, { image, text: 'A', limit: 1.5 }, { image, text: 'A', settings: { tracking: Infinity } }, { image, text: 'A' }]) {
    await assert.rejects(() => matchGoogleFonts(body, { library }));
  }
  assert.equal(requests.length, 0);

});
