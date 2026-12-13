import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';
import { createProjects } from '../server/projects.js';
import { validateProject } from '../src/lib/project.js';

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
const box = { x: 0, y: 0, width: 1, height: 1 };
const project = {
  version: 1, source: { url: image, name: 'sheet.png' },
  calibration: { box, knownMm: 10, axis: 'width' },
  items: [{ id: 'one', image, box, references: [image], svg: '<svg><path d="M0 0L1 1"/></svg>' }],
  page: { width: 148, height: 210 }, packing: { gap: 4, freePlacement: true },
};

async function temporaryFolder(t) {
  const folder = await mkdtemp(join(tmpdir(), 'decal-projects-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test('local projects survive restart, retain setup drafts and update independently', async t => {
  const folder = await temporaryFolder(t);
  const first = createProjects(folder);
  assert.deepEqual(await first.list(), []);
  const a = await first.save({ name: ' First ', project });
  const setup = { reference: box, knownSize: 24, axis: 'height' };
  const b = await first.save({ name: 'Second', project: { ...project, items: [], calibration: null, setup } });
  const reopened = createProjects(folder);
  assert.equal((await reopened.list()).length, 2);
  assert.deepEqual(await reopened.open('First'), { ...a, project: validateProject(project) });
  assert.deepEqual(validateProject((await reopened.open(b.name)).project).setup, setup);
  const updated = await reopened.save({ ...a, project: { ...project, paper: 'white' } });
  assert.equal((await reopened.open(a.name)).project.paper, 'white');
  assert.equal((await reopened.open(b.name)).project.paper, 'clear');
  assert.equal((await reopened.list())[0].name, updated.name);
  assert.equal((await readdir(folder)).length, 2);
});

test('duplicate names, invalid projects and stale saves cannot overwrite a local project', async t => {
  const store = createProjects(await temporaryFolder(t));
  const saved = await store.save({ name: 'Original', project });
  await assert.rejects(store.save({ name: 'original', project }), /already in use/);
  await assert.rejects(store.save({ ...saved, project: { version: 0 } }), /Invalid project/);
  await assert.rejects(store.save({ ...saved, updatedAt: 1, project }), /changed on disk/);
  assert.deepEqual(await store.open(saved.name), { ...saved, project: validateProject(project) });
  for (const name of ['', '../outside', '..\\outside', 'file:stream', 'X'.repeat(81)]) {
    await assert.rejects(store.save({ name, project }), /project name/);
    await assert.rejects(store.open(name), /project name/);
  }
});

test('renaming moves the saved file and subsequent saves update only the new name', async t => {
  const folder = await temporaryFolder(t);
  const store = createProjects(folder);
  const original = await store.save({ name: 'Original', project });
  const copy = await store.save({ name: 'Copy', project });
  const renamed = await store.rename({ ...copy, newName: '  Revision 2  ' });
  assert.equal(renamed.name, 'Revision 2');
  assert.deepEqual(await store.open(renamed.name), { ...renamed, project: validateProject(project) });
  await assert.rejects(store.open(copy.name), /no longer available/);
  await assert.rejects(store.save({ ...copy, project }), /changed on disk/);
  const recased = await store.rename({ ...renamed, newName: 'revision 2' });
  await store.save({ ...recased, project: { ...project, paper: 'white' } });
  assert.equal((await store.open('revision 2')).project.paper, 'white');
  assert.deepEqual(await store.open(original.name), { ...original, project: validateProject(project) });
  assert.equal((await readdir(folder)).length, 2);
});

test('renaming rejects invalid names, stale revisions and collisions with concurrent saves', async t => {
  const store = createProjects(await temporaryFolder(t));
  const saved = await store.save({ name: 'First', project });
  for (const newName of [' ', '../bad', 'x'.repeat(81)]) {
    await assert.rejects(store.rename({ ...saved, newName }), /project name/);
  }
  await assert.rejects(store.rename({ ...saved, updatedAt: 1, newName: 'Second' }), /changed on disk/);
  const [second] = await Promise.all([
    store.save({ name: 'Second', project }),
    assert.rejects(store.rename({ ...saved, newName: 'second' }), /already in use/),
  ]);
  for (const entry of [saved, second]) {
    assert.deepEqual(await store.open(entry.name), { ...entry, project: validateProject(project) });
  }
});

test('the project API restricts access and lists only metadata', async t => {
  const projects = createProjects(await temporaryFolder(t));
  const server = createApp(undefined, undefined, projects).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/projects';
  const headers = { 'X-Decal-Studio': 'projects', 'Content-Type': 'application/json' };
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { ...headers, Origin: 'https://other.example' } })).status, 403);
  const name = 'Sheet #2 & decals';
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ name, project }) });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.deepEqual(Object.keys(saved).sort(), ['name', 'updatedAt']);
  const list = await fetch(url, { headers });
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await list.json(), [saved]);
  const result = await fetch(url + '?name=' + encodeURIComponent(name), { headers });
  assert.deepEqual(await result.json(), { ...saved, project: validateProject(project) });
  const body = JSON.stringify({ ...saved, newName: 'Updated' });
  assert.equal((await fetch(url + '/rename', { method: 'POST', body })).status, 403);
  const renamed = await fetch(url + '/rename', { method: 'POST', headers, body });
  assert.equal(renamed.status, 200);
  assert.deepEqual(await renamed.json(), (await projects.list())[0]);
  assert.deepEqual((await projects.open('Updated')).project, validateProject(project));
});
