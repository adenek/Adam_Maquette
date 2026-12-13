import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MAX_PROJECT_SIZE, validateProject } from '../src/lib/project.js';
import { InputError } from './processing.js';

const defaultFolder = join(process.env.LOCALAPPDATA || homedir(), 'Decal Studio', 'Projects');
const prefix = 'Project - ';
const suffix = '.decal.json';

function projectName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
    throw new InputError('Use a project name of 1–80 characters without Windows filename symbols like / or :');
  }
  return name;
}

export function createProjects(folder = defaultFolder) {
  async function list() {
    let files;
    try { files = await readdir(folder, { withFileTypes: true }); }
    catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const records = files.filter(file => file.isFile() && file.name.startsWith(prefix) && file.name.endsWith(suffix));
    const projects = await Promise.all(records.map(async file => ({
      name: file.name.slice(prefix.length, -suffix.length),
      updatedAt: (await stat(join(folder, file.name))).mtimeMs,
    })));
    return projects.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function save(input) {
    const name = projectName(input?.name);
    const existing = (await list()).find(entry => entry.name.toLowerCase() === name.toLowerCase());
    if (existing && input.updatedAt == null) throw new InputError('That project name is already in use. Choose another name.', 409);
    if (existing?.updatedAt !== input.updatedAt || (existing && existing.name !== name)) {
      throw new InputError('This project changed on disk. Save a copy or reopen it before saving again.', 409);
    }
    let project;
    try { project = validateProject(input.project); }
    catch (error) { throw new InputError(error.message); }
    const data = JSON.stringify(project);
    if (Buffer.byteLength(data) > MAX_PROJECT_SIZE) throw new InputError('This project exceeds 80 MB.', 413);
    await mkdir(folder, { recursive: true });
    const file = join(folder, prefix + name + suffix);
    const temporary = join(folder, randomUUID() + '.tmp');
    try {
      await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
      await rename(temporary, file);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw new InputError('Could not save your project. Check the available disk space and folder permissions.', 503);
    }
    return { name, updatedAt: (await stat(file)).mtimeMs };
  }

  // Two browser tabs can save at once. Check the last edit and replace the file together.
  let pending = Promise.resolve();
  return {
    list,
    async open(value) {
      const name = projectName(value);
      const entry = (await list()).find(project => project.name === name);
      if (!entry) throw new InputError('This project is no longer available.', 404);
      const file = join(folder, prefix + name + suffix);
      if ((await stat(file)).size > MAX_PROJECT_SIZE) throw new InputError('This project exceeds 80 MB.', 413);
      const data = await readFile(file, 'utf8');
      try { return { ...entry, project: JSON.parse(data) }; }
      catch { throw new InputError('This project file is damaged. Try importing a backup.'); }
    },
    save(input) {
      const result = pending.then(() => save(input));
      pending = result.catch(() => {});
      return result;
    },
  };
}
