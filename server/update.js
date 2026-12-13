import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { InputError } from './processing.js';

const run = promisify(execFile);
const repository = 'https://github.com/adenek/Adam_Maquette.git';
const upstream = 'refs/remotes/origin/main';

export function createUpdater(root, expectedRemote = repository) {
  let busy = false;
  let installed = null;
  async function git(...args) {
    const { stdout } = await run('git', args, {
      cwd: root, windowsHide: true, timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    });
    return stdout.trim();
  }

  return async function update(revision) {
    if (busy) throw new InputError('An update is already in progress.', 409);
    if (installed) return installed;
    busy = true;
    try {
      if (await git('rev-parse', '--show-prefix') ||
          await git('remote', 'get-url', 'origin') !== expectedRemote ||
          await git('branch', '--show-current') !== 'main') {
        throw new InputError('Updates require the Adam_Maquette checkout on the main branch.', 409);
      }
      if (revision === undefined) {
        try {
          await git('-c', 'credential.helper=', '-c', 'http.extraHeader=',
            'fetch', '--no-tags', '--no-recurse-submodules', 'origin', 'refs/heads/main:' + upstream);
        } catch {
          throw new InputError('Could not download the update from GitHub. Check your internet connection and try again.', 503);
        }
      }
      const current = await git('rev-parse', 'HEAD');
      const latest = await git('rev-parse', '--verify', upstream + '^{commit}');
      if (current === latest) return { status: 'current', revision: current };
      if (revision !== undefined && revision !== latest) {
        throw new InputError('The available version changed. Check for updates again.', 409);
      }
      if (await git('status', '--porcelain', '--untracked-files=no')) {
        throw new InputError('Local code has changes. Save or commit them before updating.', 409);
      }
      if (await git('merge-base', current, latest) !== current) {
        throw new InputError('Local commits differ from GitHub. Resolve them in Git before updating.', 409);
      }
      if (revision === undefined) return { status: 'available', revision: latest };

      // Protect local data even if a future commit starts tracking an ignored file.
      const paths = (await git('diff', '--name-only', '--no-renames', '-z', current, latest)).split('\0');
      if (paths.some(path => /(^|\/)(vision\.json(\..*)?|.*\.decal\.json|\.env(\..*)?|output|\.cache|node_modules)(\/|$)/i.test(path))) {
        throw new InputError('This update touches local data files. Update cancelled.', 409);
      }
      if (paths.includes('package-lock.json') || paths.includes('package.json')) {
        // npm ci removes the marker along with the old dependencies on next launch.
        await writeFile(join(root, 'node_modules', '.decal-studio-update'), latest);
      }
      try {
        await git('merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', latest);
      } catch {
        throw new InputError('Git could not safely apply the update. Check local files and try again.', 409);
      }
      installed = { status: 'installed', revision: latest };
      return installed;
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError('Use Git for Windows and a Git clone of adenek/Adam_Maquette to update.', 409);
    } finally {
      busy = false;
    }
  };
}
