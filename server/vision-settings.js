import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { InputError } from './processing.js';
import { defaultEffort, validEffort } from '../src/lib/reasoning.js';
import { defaultModel, validModel } from '../src/lib/visionModels.js';

const settingsFile = join(process.env.LOCALAPPDATA || homedir(), 'Decal Studio', 'vision.json');

function chooseModel(value, fallback) {
  if (value === undefined) return fallback;
  if (!validModel(value)) throw new InputError('Choose a supported model.');
  return value;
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
        model: validModel(record.model) ? record.model : defaultModel,
        effort: validEffort(record.effort) ? record.effort : defaultEffort,
      };
    } catch (error) {
      if (error.code === 'ENOENT') return { encrypted: '', model: defaultModel, effort: defaultEffort };
      throw new InputError('Cannot read the local AI settings file.', 503);
    }
  }
  const summary = record => ({ model: record.model, effort: record.effort, configured: !!record.encrypted });
  const key = value => {
    if (typeof value !== 'string' || !/^[!-~]{12,512}$/.test(value.trim())) throw new InputError('Enter a valid API key without spaces.');
    return value.trim();
  };
  return {
    async status() { return summary(await load()); },
    async save(input) {
      if (input?.effort !== undefined && !validEffort(input.effort)) {
        throw new InputError('Choose Low, Medium or High reasoning.');
      }
      const current = await load();
      const model = chooseModel(input?.model, current.model);
      const effort = input?.effort ?? current.effort;
      let encrypted = current.encrypted;
      if (input?.removeKey === true) encrypted = '';
      else if (input?.apiKey !== undefined) encrypted = await crypt(key(input.apiKey));
      else if (input?.effort === undefined && input?.model === undefined) throw new InputError('Choose a model, reasoning level or API key.');
      const temp = file + '.' + randomUUID();
      try {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(temp, JSON.stringify({ model, effort, encrypted }), { flag:'wx', mode:0o600 });
        await rename(temp, file);
      } catch { throw new InputError('Could not save AI settings under your Windows account.', 503); }
      return summary({ model, effort, encrypted });
    },
    async credentials(input = {}) {
      const record = await load();
      const model = chooseModel(input.model, record.model);
      if (input.apiKey) return { model, effort: record.effort, apiKey: key(input.apiKey) };
      if (!record.encrypted) throw new InputError('Add your OpenAI API key in Settings first.');
      return { model, effort: record.effort, apiKey: key(await crypt(record.encrypted, true)) };
    },
  };
}
