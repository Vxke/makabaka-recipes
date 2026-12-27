// The executable is chosen exclusively on the host. Browser-supplied material
// is never placed in an argument, an environment variable or a command line.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

const WINDOWS = process.platform === 'win32';
const TIMEOUT = 120_000;
const LIMIT = 1_048_576;
const COMMANDS = {
  codex: ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only',
    '--ignore-user-config', '--web-search', 'live', '--no-read-memories', '--no-subagents', '-'],
  // AGY documents that -p is IGNORED when stdin is in stream-json mode.
  // Send one user event, then close stdin so this invocation cannot continue.
  agy: ['--mode', 'plan', '--sandbox', '--disable-slash-commands', '--print-timeout', '110s',
    '--input-format', 'stream-json', '--output-format', 'stream-json']
};
let busy = false;

export class CliError extends Error {
  constructor(status = 502, message = '本地工具未能完成解析，请在电脑上核对登录状态、权限和 CLI 版本，或改用手动交接。') {
    super(message);
    this.status = status;
  }
}

const same = (a, b) => WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b;
const absolute = value => WINDOWS ? /^[a-zA-Z]:[\\/]/.test(value) : isAbsolute(value);

/** Inspect files only. Neither the status route nor configuration runs a CLI. */
export function findCli(type) {
  if (type !== 'codex' && type !== 'agy') return null;
  const file = type + (WINDOWS ? '.exe' : '');
  const override = process.env['MAKABAKA_' + type.toUpperCase()];
  const candidates = override ? [override] : (process.env.PATH ?? '').split(delimiter)
    .map(path => path.trim().replace(/^"(.+)"$/, '$1'))
    .filter(absolute).map(path => join(path, file));
  for (const path of candidates) {
    if (!absolute(path) || !same(basename(path), file)) continue;
    try {
      const full = resolve(path);
      if (same(dirname(full), process.cwd())) continue;
      const actual = fs.realpathSync(full);
      if (!absolute(actual) || same(dirname(actual), process.cwd())) continue;
      if (WINDOWS && !same(basename(actual), file)) continue;
      if (!fs.statSync(actual).isFile()) continue;
      fs.accessSync(actual, fs.constants.X_OK);
      return full;
    } catch { /* Missing or inaccessible executable. */ }
  }
  return null;
}

function childEnv(file) {
  const env = { NO_COLOR: '1' };
  // Let each tool find its own login. Do not forward shell profiles, API keys,
  // model endpoints, Node injection flags, the parent session ID or user PATH.
  for (const name of ['HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
    'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'CODEX_HOME']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const system = WINDOWS ? [join(env.SystemRoot || 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'];
  env.PATH = [dirname(file), ...system].join(delimiter);
  return env;
}

function agyResult(text) {
  let result;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const data = JSON.parse(line);
    if (data.event === 'init' && data.init?.permission_mode === 'always-proceed') throw new CliError();
    if (data.event !== 'result') continue;
    if (result || data.result?.status !== 'SUCCESS' || typeof data.result?.response !== 'string') throw new CliError();
    result = data.result.response;
  }
  if (!result) throw new CliError();
  return result;
}

function invoke(type, file, cwd, prompt) {
  const stdin = type === 'agy'
    ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n'
    : prompt + '\n';
  return new Promise((resolve, reject) => {
    const proc = childProcess.spawn(file, [...COMMANDS[type]], {
      cwd, env: childEnv(file), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    const chunks = [];
    let bytes = 0, settled = false;
    const timer = setTimeout(() => stop(new CliError(504, '本地工具解析超时，请补充文字稿或改用手动交接。')), TIMEOUT);
    function stop(error = new CliError()) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { proc.kill('SIGKILL'); } catch { /* Process may have exited already. */ }
      reject(error);
    }
    proc.on('error', () => stop());
    for (const stream of [proc.stdin, proc.stdout, proc.stderr]) stream.on('error', () => stop());
    for (const stream of [proc.stdout, proc.stderr]) {
      stream.on('data', chunk => {
        if (settled) return;
        bytes += chunk.byteLength;
        if (bytes > LIMIT) return stop(new CliError(502, '本地工具输出过大，请缩短素材或改用手动交接。'));
        // Ignore stderr completely; it may contain paths or login diagnostics.
        if (stream === proc.stdout) chunks.push(chunk);
      });
    }
    proc.once('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) return reject(new CliError());
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(type === 'agy' ? agyResult(raw) : raw);
      } catch { reject(new CliError()); }
    });
    proc.stdin.end(stdin, 'utf8');
  });
}

export async function runCli(type, prompt) {
  if (busy) throw new CliError(429, '电脑正在解析另一条视频，请稍后再试。');
  const file = findCli(type);
  if (!file) throw new CliError(503, '未找到所选命令行工具，请在电脑上检查安装路径，或改用手动交接。');
  busy = true;
  let cwd;
  const base = resolve(tmpdir());
  try {
    cwd = await fsp.mkdtemp(join(base, 'makabaka-agent-'));
    return await invoke(type, file, cwd, prompt);
  } catch (error) {
    throw error instanceof CliError ? error : new CliError();
  } finally {
    // Remove only the temporary directory allocated for this one invocation.
    if (cwd && dirname(cwd) === base && /^makabaka-agent-[a-zA-Z0-9]{6}$/.test(basename(cwd))) {
      await fsp.rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
    busy = false;
  }
}
