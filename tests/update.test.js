import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/index.js';
import { createUpdater } from '../server/update.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'decal-updates-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const source = join(dir, 'source');
  const app = join(dir, 'app');
  const git = (cwd, ...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', ...args,
  ], { cwd, windowsHide: true, stdio: 'pipe', encoding: 'utf8' }).trim();
  function commit(cwd) {
    git(cwd, 'add', '-f', '.');
    git(cwd, 'commit', '-m', 'test version');
    return git(cwd, 'rev-parse', 'HEAD');
  }
  git(dir, 'init', '-b', 'main', source);
  await writeFile(join(source, '.gitignore'), '*.decal.json\nvision.json\nnode_modules/\n');
  await writeFile(join(source, 'app.js'), 'old');
  commit(source);
  git(dir, 'clone', source, app);
  const update = createUpdater(app, git(app, 'remote', 'get-url', 'origin'));
  return { app, source, update, commit };
}

test('anonymous update advances the app and preserves projects and local preferences', async t => {
  const { app, source, update, commit } = await fixture(t);
  await mkdir(join(app, 'node_modules'));
  await writeFile(join(app, 'mine.decal.json'), 'saved project');
  await writeFile(join(app, 'vision.json'), 'saved preferences');
  assert.equal((await update()).status, 'current');
  await writeFile(join(source, 'app.js'), 'new');
  await writeFile(join(source, 'package-lock.json'), '{}');
  const revision = commit(source);
  assert.deepEqual(await update(), { status: 'available', revision });
  assert.equal(await readFile(join(app, 'app.js'), 'utf8'), 'old');
  await assert.rejects(update('HEAD'), /version changed/);
  assert.deepEqual(await update(revision), { status: 'installed', revision });
  for (const [file, value] of Object.entries({
    'app.js': 'new', 'mine.decal.json': 'saved project', 'vision.json': 'saved preferences',
    'node_modules/.decal-studio-update': revision,
  })) assert.equal(await readFile(join(app, file), 'utf8'), value);
});

test('updates reject another remote, local edits, divergent commits and incoming project files', async t => {
  const { app, source, update, commit } = await fixture(t);
  await assert.rejects(createUpdater(app)(), /checkout/);
  await writeFile(join(source, 'mine.decal.json'), 'replacement');
  const revision = commit(source);
  await writeFile(join(app, 'mine.decal.json'), 'personal');
  await update();
  await assert.rejects(update(revision), /local data/);
  assert.equal(await readFile(join(app, 'mine.decal.json'), 'utf8'), 'personal');
  await writeFile(join(app, 'app.js'), 'local code');
  await assert.rejects(update(revision), /Local code/);
  commit(app);
  await assert.rejects(update(revision), /Local commits/);
});

test('only the local app can request an update', async t => {
  let calls = 0;
  const server = createApp({}, async () => { calls++; return { status: 'current' }; }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const request = headers => fetch(origin + '/api/update', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}',
  });
  assert.equal((await request({ origin })).status, 403);
  assert.equal((await request({ origin: 'http://localhost:5000', 'X-Decal-Studio': 'update' })).status, 403);
  assert.equal(calls, 0);
  assert.equal((await request({ origin, 'X-Decal-Studio': 'update' })).status, 200);
  assert.equal(calls, 1);
});
