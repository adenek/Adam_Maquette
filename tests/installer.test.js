import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup } from '../server/install.js';

const installer = 'Install-Decal-Studio.bat';
const remote = 'https://github.com/adenek/Adam_Maquette.git';

function fixture(t) {
  const profile = mkdtempSync(join(tmpdir(), 'decal install-'));
  t.after(() => rmSync(profile, { recursive: true, force: true, maxRetries: 3 }));
  const settings = join(profile, 'settings', 'Decal Studio');
  const source = join(profile, 'source');
  const legacy = join(profile, 'Decal Studio');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
  git(profile, 'init', '-b', 'main', source);
  mkdirSync(join(source, 'server'));
  copyFileSync(new URL('../server/install.js', import.meta.url), join(source, 'server/install.js'));
  for (const file of [installer, 'launch.bat', '.gitattributes', '.gitignore']) {
    copyFileSync(new URL('../' + file, import.meta.url), join(source, file));
  }
  writeFileSync(join(source, 'package.json'), '{"type":"module"}');
  git(source, 'add', '.');
  git(source, 'commit', '-m', 'fixture');
  function clone(path, managed = true) {
    git(profile, 'clone', source, path);
    git(path, 'remote', 'set-url', 'origin', remote);
    if (managed) writeFileSync(join(path, '.git/decal-studio-install'), 'Decal Studio\n');
    return path;
  }
  return { profile, settings, source, legacy, clone, git };
}

test('cleanup selects only the verified legacy and previously registered installs', t => {
  const { profile, settings, legacy, clone } = fixture(t);
  const old = clone(join(profile, 'old'));
  const current = clone(join(profile, 'current'));
  const other = clone(join(profile, 'developer'), false);
  const recycled = [];
  const run = root => cleanup(root, profile, settings, path => recycled.push(path));
  run(old);
  run(other);
  clone(legacy, false);
  mkdirSync(join(legacy, 'node_modules'));
  mkdirSync(join(legacy, 'dist'));
  run(current);
  assert.deepEqual(recycled, [legacy, old]);
  assert.deepEqual(JSON.parse(readFileSync(join(settings, 'installations.json'))), [current]);
});

test('cleanup preserves ignored projects, edited code, other repositories and the active install', t => {
  const { profile, settings, legacy, clone, git } = fixture(t);
  const current = clone(join(profile, 'current'));
  clone(legacy, false);
  const selected = [];
  const check = () => cleanup(current, profile, settings, path => selected.push(path));
  const project = join(legacy, 'saved.decal.json');
  writeFileSync(project, 'my project');
  check();
  rmSync(project);
  mkdirSync(join(legacy, 'dist'));
  const nested = join(legacy, 'dist', 'saved.composition.json');
  writeFileSync(nested, 'my composition');
  check();
  rmSync(nested);
  writeFileSync(join(legacy, 'launch.bat'), 'edited');
  check();
  git(legacy, 'restore', 'launch.bat');
  git(legacy, 'remote', 'set-url', 'origin', 'https://example.invalid/other.git');
  check();
  assert.deepEqual(selected, []);
});

test('Windows batch installs beside itself, retries after a failed build and refuses collisions',
  { skip: process.platform !== 'win32' }, t => {
    const { profile, settings, source, git } = fixture(t);
    const app = join(profile, 'Studio & art (1)');
    mkdirSync(app);
    copyFileSync(join(source, installer), join(app, installer));
    const bin = join(profile, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm.cmd'), '@if "%1"=="run" exit /b %BUILD_RESULT%\r\n@exit /b 0\r\n');
    // Keep launch.bat's build and cleanup, stopping before opening a browser or server.
    const launch = join(source, 'launch.bat');
    writeFileSync(launch, readFileSync(launch, 'utf8').replace('echo Opening', 'exit /b 0\r\necho Opening'));
    git(source, 'commit', '-am', 'stop before launching');
    const run = (build = '0') => spawnSync('cmd.exe', ['/d', '/c', 'call "%INSTALLER%"'], {
      cwd: profile, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, input: '\r\n',
      env: { ...process.env, USERPROFILE: profile, LOCALAPPDATA: join(profile, 'settings'),
        PATH: bin + ';' + process.env.PATH, INSTALLER: join(app, installer), BUILD_RESULT: build,
        GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.' + source.replaceAll('\\', '/') + '.insteadOf',
        GIT_CONFIG_VALUE_0: remote, GIT_ALLOW_PROTOCOL: 'file' },
    });
    writeFileSync(join(app, 'package.json'), 'unrelated');
    const conflict = run();
    assert.match(conflict.stdout + conflict.stderr, /Already present/);
    assert.deepEqual(readdirSync(app).sort(), [installer, 'package.json']);
    rmSync(join(app, 'package.json'));
    const failed = run('1');
    assert.match(failed.stdout, /could not start/);
    assert.equal(existsSync(settings), false);
    assert.equal(git(app, 'status', '--porcelain'), '');
    const retry = run();
    assert.equal(retry.status, 0, retry.stdout + retry.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(settings, 'installations.json'))), [app]);
  });
