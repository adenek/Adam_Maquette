import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { InputError } from './processing.js';
import { defaultEffort, validEffort } from '../src/lib/reasoning.js';
import { model, modelLabel } from '../src/lib/visionModels.js';

const settingsFile = join(process.env.LOCALAPPDATA || homedir(), 'Decal Studio', 'vision.json');

function checkModel(value) {
  if (value !== undefined && value !== model) throw new InputError('Only ' + modelLabel + ' is supported. Reload Decal Studio.');
}

// .NET ProtectedData uses Windows DPAPI for the signed-in
// user. Only constant commands enter argv. The secret travels over stdin.
export function protect(value, decrypt = false) {
  const convert = decrypt
    ? "$a=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($v),$null,'CurrentUser'); [Console]::Write([Text.Encoding]::UTF8.GetString($a))"
    : "$a=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($v),$null,'CurrentUser'); [Console]::Write([Convert]::ToBase64String($a))";
  return new Promise((resolve, reject) => {
    const fail = () => reject(new InputError('Windows could not access the protected key. Re-enter it from the same Windows account.', 503));
    if (process.platform !== 'win32') return fail();
    const child = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';[void][Reflection.Assembly]::LoadWithPartialName('System.Security');$v=[Console]::In.ReadToEnd();"+convert],
      { windowsHide: true, timeout: 10000, stdio: ['pipe', 'pipe', 'ignore'] });
    let result = '';
    child.stdout.on('data', chunk => { result += chunk; });
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.on('close', code => code === 0 && result ? resolve(result) : fail());
    child.stdin.end(value);
  });
}

export function createSettings(file = settingsFile, crypt = protect) {
  async function load() {
    try {
      const record = JSON.parse(await readFile(file, 'utf8'));
      return {
        encrypted: record.encrypted || '',
        effort: validEffort(record.effort) ? record.effort : defaultEffort,
      };
    } catch (error) {
      if (error.code === 'ENOENT') return { encrypted: '', effort: defaultEffort };
      throw new InputError('Cannot read the local AI settings file.', 503);
    }
  }
  const summary = record => ({ model, effort: record.effort, configured: !!record.encrypted });
  const key = value => {
    if (typeof value !== 'string' || !/^[!-~]{12,512}$/.test(value.trim())) throw new InputError('Enter a valid API key without spaces.');
    return value.trim();
  };
  async function save(input) {
    if (input?.effort !== undefined && !validEffort(input.effort)) {
      throw new InputError('Choose Low, Medium or High reasoning.');
    }
    const current = await load();
    checkModel(input?.model);
    if (input?.onlyIfMissing === true && current.encrypted) {
      throw new InputError('A key is already saved. Reopen Settings to review or replace it.', 409);
    }
    const effort = input?.effort ?? current.effort;
    let encrypted = current.encrypted;
    if (input?.removeKey === true) encrypted = '';
    else if (input?.apiKey !== undefined) encrypted = await crypt(key(input.apiKey));
    else if (input?.effort === undefined && input?.model === undefined) throw new InputError('Choose a reasoning level or enter an API key.');
    const temp = file + '.' + randomUUID();
    try {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(temp, JSON.stringify({ model, effort, encrypted }), { flag:'wx', mode:0o600 });
      await rename(temp, file);
    } catch { throw new InputError('Could not save AI settings under your Windows account.', 503); }
    return summary({ effort, encrypted });
  }
  // Serialize read-modify-write operations from browsers sharing this server.
  let pending = Promise.resolve();
  return {
    async status() {
      await pending;
      return summary(await load());
    },
    save(input) {
      const result = pending.then(() => save(input));
      pending = result.catch(() => {});
      return result;
    },
    async credentials(input = {}) {
      await pending;
      const record = await load();
      checkModel(input.model);
      if (input.apiKey) return { model, effort: record.effort, apiKey: key(input.apiKey) };
      if (!record.encrypted) throw new InputError('Add your OpenAI API key in Settings first.');
      return { model, effort: record.effort, apiKey: key(await crypt(record.encrypted, true)) };
    },
  };
}
