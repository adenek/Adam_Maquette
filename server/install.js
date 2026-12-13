import { execFileSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = 'https://github.com/adenek/Adam_Maquette.git';
const marker = join('.git', 'decal-studio-install');
const installer = 'Install-Decal-Studio.bat';
const script = fileURLToPath(import.meta.url);

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe', encoding: 'utf8' }).trim();
}

// Git cannot clone into the nonempty directory containing the running batch file.
function setup(root, bootstrap) {
  const stage = dirname(dirname(script));
  if (!/^\.decal-install-\d+-\d+$/.test(relative(root, stage))) throw new Error('Invalid staging folder.');
  const files = readdirSync(stage).filter(file => file !== installer);
  try {
    // npm ci and Vite can empty existing directories, even if Git would leave them alone.
    const reserved = [...files, 'node_modules', 'dist', '.cache', '.npmrc', '.env', '.env.local'];
    if (bootstrap.toLowerCase() !== installer.toLowerCase()) reserved.push(installer);
    const existing = new Set(readdirSync(root).map(file => file.toLowerCase()));
    const conflict = reserved.find(file => existing.has(file.toLowerCase()));
    if (conflict) throw new Error('Already present: ' + conflict + '. Put the installer in an empty folder.');
    writeFileSync(join(stage, marker), 'Decal Studio\n');
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }

  const moved = [];
  try {
    for (const file of files) {
      renameSync(join(stage, file), join(root, file));
      moved.push(file);
    }
    renameSync(join(stage, installer), join(root, installer));
  } catch (error) {
    for (const file of moved.reverse()) renameSync(join(root, file), join(stage, file));
    throw error;
  }
  rmdirSync(stage);
}

function contains(parent, child) {
  const path = relative(parent, child);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

function cleanInstall(old, current) {
  if (!lstatSync(join(old, '.git')).isDirectory() || existsSync(join(old, '.git', 'worktrees'))) return false;
  if (git(old, 'config', '--local', '--get', 'remote.origin.url') !== repository ||
      git(old, 'branch', '--show-current') !== 'main' ||
      git(old, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/stash') !== 'refs/heads/main' ||
      git(old, 'status', '--porcelain', '--untracked-files=no')) return false;
  // Only recycle a revision that also exists in the new installation's upstream history.
  git(current, 'merge-base', '--is-ancestor', git(old, 'rev-parse', 'HEAD'), 'origin/main');
  // Include ignored files, especially saved projects, exports and credentials.
  const extras = git(old, 'ls-files', '--others', '--directory', '-z').split('\0').filter(Boolean);
  if (!extras.every(path => ['node_modules/', 'dist/', '.cache/'].includes(path))) return false;
  return !git(old, 'ls-files', '--others', '--', ':(icase)*.decal.json', ':(icase)*.composition.json', ':(icase)vision.json');
}

function recycle(folder) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; " +
    "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:DECAL_OLD_FOLDER, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')",
  ], { env: { ...process.env, DECAL_OLD_FOLDER: folder }, windowsHide: true, stdio: 'pipe' });
}

export function cleanup(root, profile, settings, remove = recycle) {
  const current = realpathSync(root);
  const legacy = join(profile, 'Decal Studio');
  // Running a developer checkout should never register it for automatic removal.
  if (!existsSync(join(current, marker)) && relative(current, legacy)) return;
  const record = join(settings, 'installations.json');
  const previous = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : [];
  const keep = [current];
  for (const folder of new Set([legacy, ...previous])) {
    if (!isAbsolute(folder) || !existsSync(folder)) continue;
    try {
      const old = realpathSync(folder);
      if (!relative(old, current)) continue;
      if (contains(old, profile) || contains(old, current) || contains(current, old) ||
          contains(old, settings) || contains(settings, old) || relative(old, folder) ||
          (relative(old, legacy) && !existsSync(join(old, marker))) || !cleanInstall(old, current)) {
        throw new Error('Unverified installation or local files');
      }
      remove(old);
      console.log('Moved previous installation to the Recycle Bin:', old);
    } catch {
      console.warn('Kept previous folder. Check for local files, changes or an open app:', folder);
      keep.push(folder);
    }
  }
  mkdirSync(settings, { recursive: true });
  writeFileSync(record, JSON.stringify(keep));
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    if (process.argv[2] === 'setup') setup(process.cwd(), process.argv[3]);
    if (process.argv[2] === 'cleanup') {
      cleanup(process.cwd(), process.env.USERPROFILE, join(process.env.LOCALAPPDATA, 'Decal Studio'));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
