import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import Jimp from 'jimp';
import { fileURLToPath } from 'node:url';
import { traceImage } from '../server/processing.js';
import { estimateBackground } from '../src/lib/matting.js';

const BACKING = [219, 250, 253];
const INKS = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [255, 220, 0]];

function makeSource({ blank = false } = {}) {
  const png = new PNG({ width: 104, height: 48 });
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const noise = ((x * 7 + y * 13) % 5) - 2;
    const background = BACKING.map(channel => Math.max(0, Math.min(255, channel + noise)));
    let rgb = background;
    if (!blank) {
      for (let index = 0; index < INKS.length; index++) {
        const left = 7 + index * 24;
        const distance = Math.min(x - left, left + 14 - x, y - 10, 36 - y);
        const coverage = distance >= 1 ? 1 : distance === 0 ? 0.72 : distance === -1 ? 0.3 : 0;
        if (coverage) rgb = INKS[index].map((ink, channel) => background[channel] * (1 - coverage) + ink * coverage);
      }
    }
    const offset = (y * png.width + x) * 4;
    for (let channel = 0; channel < 3; channel++) png.data[offset + channel] = Math.round(rgb[channel]);
    png.data[offset + 3] = 255;
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}

function visibleFills(svg) {
  return [...svg.matchAll(/<path\b([^>]*)>/g)].flatMap(([, attributes]) => {
    if (/\bopacity="0(?:\.0*)?"/.test(attributes)) return [];
    const data = /\bd="([^"]*)"/.exec(attributes)?.[1];
    if (!data?.trim()) return [];
    const fill = /\bfill="rgb\((\d+),(\d+),(\d+)\)"/.exec(attributes);
    assert.ok(fill, 'exported paths use explicit RGB inks');
    return [fill.slice(1).map(Number)];
  });
}

for (const mode of ['clean', 'smooth', 'precise']) {
  test(`${mode} tracing removes noisy cyan backing and mixed edge colour before choosing vector inks`, async () => {
    const result = await traceImage(makeSource(), {
      mode, profile: 'color', colors: 16, detail: 100, background: BACKING, backgroundTolerance: 20,
    });
    const fills = visibleFills(result.svg);
    assert.ok(fills.length >= 4, 'black, white, red and yellow artwork remain');
    for (const fill of fills) {
      assert.ok(INKS.some(ink => Math.hypot(...ink.map((value, channel) => value - fill[channel])) <= 8), `unexpected backing-contaminated ink ${fill}`);
    }
    for (const ink of INKS) assert.ok(fills.some(fill => Math.hypot(...ink.map((value, channel) => value - fill[channel])) <= 8), `missing ink ${ink}`);
    assert.equal(result.width, 104); assert.equal(result.height, 48);
    assert.match(result.svg, /viewBox="0 0 104 48"/);
  });
}

test('a blank JPEG-like backing never becomes printable vector artwork', async () => {
  for (const mode of ['clean', 'smooth', 'precise']) {
    const result = await traceImage(makeSource({ blank: true }), { mode, background: BACKING, backgroundTolerance: 20 });
    assert.deepEqual(visibleFills(result.svg), [], `${mode} must not retain an opaque sheet-sized background`);
  }
});

test('faint white ink is still recognized after matting even without opaque foreground cores', async () => {
  const png = new PNG({ width: 24, height: 24 });
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const coverage = x >= 9 && x <= 14 && y >= 4 && y <= 20 ? 0.35 : 0;
    const offset = (y * 24 + x) * 4;
    BACKING.forEach((value, channel) => { png.data[offset + channel] = Math.round(value + (255 - value) * coverage); });
    png.data[offset + 3] = 255;
  }
  const image = `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
  const result = await traceImage(image, { mode: 'clean', profile: 'auto', background: BACKING, inkThreshold: 200 });
  assert.ok(visibleFills(result.svg).some(fill => fill.every(channel => channel >= 250)), 'partial-opacity white artwork must not be mistaken for an empty or black stencil');
});

test('clean inference preserves genuine dark grey and blue inks after removing a cyan backing', async () => {
  const png = new PNG({ width: 40, height: 24 });
  const inks = [[70, 70, 70], [0, 80, 220]];
  for (let y = 0; y < 24; y++) for (let x = 0; x < 40; x++) {
    const ink = y >= 5 && y <= 18 ? x >= 5 && x <= 14 ? inks[0] : x >= 25 && x <= 34 ? inks[1] : BACKING : BACKING;
    const offset = (y * 40 + x) * 4;
    ink.forEach((value, channel) => { png.data[offset + channel] = value; }); png.data[offset + 3] = 255;
  }
  const image = `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
  const result = await traceImage(image, { mode: 'clean', profile: 'auto', background: BACKING });
  const fills = visibleFills(result.svg);
  for (const ink of inks) assert.ok(fills.some(fill => Math.hypot(...ink.map((value, channel) => value - fill[channel])) <= 8), `missing preserved ink ${ink}`);
  assert.equal(fills.some(fill => fill.every(channel => channel < 10)), false, 'a real dark-grey ink must not be changed into black');
});

test('background tolerance is validated for every tracing mode', () => {
  for (const backgroundTolerance of [-1, 101, NaN, Infinity]) {
    assert.throws(() => traceImage(makeSource(), { background: BACKING, backgroundTolerance }), /between 0 and 100/);
  }
});

test('the actual sample grey walkway does not acquire a white vector fringe', async () => {
  const source = await Jimp.read(fileURLToPath(new URL('../public/demo-sheet.jpg', import.meta.url)));
  const background = estimateBackground(source.bitmap);
  const crop = source.clone().crop(90, 35, 210, 40);
  const image = `data:image/png;base64,${(await crop.getBufferAsync(Jimp.MIME_PNG)).toString('base64')}`;
  const result = await traceImage(image, { mode: 'clean', profile: 'auto', background });
  const fills = visibleFills(result.svg);
  assert.ok(fills.length, 'the real grey dashed marking remains visible');
  assert.equal(fills.some(fill => fill.every(channel => channel >= 244)), false, 'JPEG ringing must not become an invented white ink plane');
  assert.equal(fills.some(fill => Math.min(...fill) > 180 && Math.max(...fill) - Math.min(...fill) > 20), false, 'cyan backing must not become a vector ink');
});

test('real black lettering exports no cyan or white fringe while real white artwork survives', async () => {
  const source = await Jimp.read(fileURLToPath(new URL('../public/demo-sheet.jpg', import.meta.url)));
  const background = estimateBackground(source.bitmap);
  const blackCrop = source.clone().crop(160, 244, 50, 24);
  const blackImage = `data:image/png;base64,${(await blackCrop.getBufferAsync(Jimp.MIME_PNG)).toString('base64')}`;
  const black = await traceImage(blackImage, { mode: 'clean', profile: 'auto', background });
  const blackFills = visibleFills(black.svg);
  assert.ok(blackFills.length);
  assert.equal(blackFills.some(fill => fill.every(channel => channel > 180)), false, `bright backing or JPEG halos must not be reinterpreted as extra ink around black type: ${JSON.stringify(blackFills)}`);
  assert.deepEqual(blackFills, [[0, 0, 0]], 'black lettering must remain one clean ink instead of separate grey edge planes');
  const whiteCrop = source.clone().crop(180, 320, 45, 20);
  const whiteImage = `data:image/png;base64,${(await whiteCrop.getBufferAsync(Jimp.MIME_PNG)).toString('base64')}`;
  const white = await traceImage(whiteImage, { mode: 'clean', profile: 'auto', background });
  assert.ok(visibleFills(white.svg).some(fill => fill.every(channel => channel >= 244)), 'real white arrow artwork must remain printable');
});

test('the real red warning keeps its ink without a green or cyan vector fringe', async () => {
  const source = await Jimp.read(fileURLToPath(new URL('../public/demo-sheet.jpg', import.meta.url)));
  const background = estimateBackground(source.bitmap);
  const crop = source.clone().crop(526, 432, 38, 28);
  const image = `data:image/png;base64,${(await crop.getBufferAsync(Jimp.MIME_PNG)).toString('base64')}`;
  const result = await traceImage(image, { mode: 'clean', profile: 'auto', background });
  const fills = visibleFills(result.svg);
  assert.ok(fills.some(([red, green, blue]) => red > 200 && green < 100 && blue < 100), 'the warning remains red');
  assert.equal(fills.some(([red, green]) => green > 180 && green - red > 25), false, `backing colour must not become a green/cyan ink layer: ${JSON.stringify(fills)}`);
});

test('real light lettering inside the black warning badge remains a separate printable ink', async () => {
  const source = await Jimp.read(fileURLToPath(new URL('../public/demo-sheet.jpg', import.meta.url)));
  const background = estimateBackground(source.bitmap);
  const crop = source.clone().crop(452, 431, 41, 30);
  const image = `data:image/png;base64,${(await crop.getBufferAsync(Jimp.MIME_PNG)).toString('base64')}`;
  for (const colors of [8, 2]) {
    const result = await traceImage(image, { mode: 'clean', profile: 'auto', background, colors });
    const fills = visibleFills(result.svg);
    assert.ok(fills.some(fill => fill.every(channel => channel < 32)), 'the warning retains its black plate');
    assert.ok(fills.some(fill => fill.every(channel => channel > 200) && Math.max(...fill) - Math.min(...fill) < 14), `actual light lettering must not collapse into the black plate with ${colors} ink slots: ${JSON.stringify(fills)}`);
    assert.equal(fills.some(([red, green]) => green > 180 && green - red > 25), false, 'the badge must not acquire cyan backing ink');
  }
});
