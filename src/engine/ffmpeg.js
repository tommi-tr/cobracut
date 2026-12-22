'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EXE = process.platform === 'win32' ? '.exe' : '';
const children = new Set();
let binDir = null;

function setBinDir(dir) { binDir = dir; }

function bin(name) {
  const dirs = [process.env.COBRACUT_BIN, binDir, path.join(__dirname, '../../vendor/bin')];
  for (const d of dirs) {
    if (d && fs.existsSync(path.join(d, name + EXE))) return path.join(d, name + EXE);
  }
  return name + EXE;
}

class FfmpegError extends Error {
  constructor(message, { stderr = '', code = null, stalled = false } = {}) {
    super(message);
    this.name = 'FfmpegError';
    this.stderr = stderr;
    this.code = code;
    this.stalled = stalled;
    this.diskFull = /No space left on device|There is not enough space|ENOSPC|error code: -28\b/i.test(stderr);
    this.missingInput = /No such file or directory|Input\/output error|Device not configured/i.test(stderr);
  }
}
class CancelledError extends Error {
  constructor() { super('Operazione annullata'); this.name = 'CancelledError'; }
}

function launch(name, args, stdio, cwd) {
  const child = spawn(bin(name), args, { stdio, cwd, windowsHide: true });
  children.add(child);
  child.once('close', () => children.delete(child));
  child.once('error', () => children.delete(child));
  // Il computer deve restare usabile durante l'elaborazione.
  try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
  return child;
}

function killAll() { for (const c of children) { try { c.kill('SIGKILL'); } catch { /* already gone */ } } }

/**
 * Runs ffmpeg/ffprobe to completion. `onData(chunk)` may return a promise: stdout is paused until it settles.
 * A process that produces nothing for `stallMs` is killed, so a damaged file can never block the queue.
 */
function run(name, args, { signal, onData, onStderrLine, onProgress, cwd, stallMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CancelledError());
    const child = launch(name, args, ['ignore', 'pipe', 'pipe'], cwd);
    let out = [], err = '', line = '', stalled = false, aborted = false, failure = null, pending = Promise.resolve();
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; child.kill('SIGKILL'); }, stallMs); };
    alive();
    const onAbort = () => { aborted = true; child.kill('SIGKILL'); };
    signal?.addEventListener('abort', onAbort, { once: true });

    let progressBuf = '';
    child.stdout.on('data', (chunk) => {
      alive();
      if (onProgress) {
        progressBuf += chunk;
        const lines = progressBuf.split(/\r?\n/);
        progressBuf = lines.pop();
        for (const l of lines) {
          const m = /^out_time_us=(\d+)/.exec(l);
          if (m) onProgress(Number(m[1]) / 1e6);
        }
      } else if (onData) {
        const r = onData(chunk);
        if (r && typeof r.then === 'function') {
          child.stdout.pause();
          clearTimeout(timer);
          pending = r.then(() => { alive(); child.stdout.resume(); }, (e) => { failure = e; child.kill('SIGKILL'); });
        }
      } else out.push(chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (s) => {
      alive();
      if (onStderrLine) {
        line += s;
        const lines = line.split(/\r?\n/);
        line = lines.pop();
        for (const l of lines) if (!onStderrLine(l)) err += l + '\n';
      } else err += s;
      if (err.length > 24000) err = err.slice(-12000);
    });
    const finish = async (code, spawnErr) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      await pending.catch(() => {});
      if (aborted) return reject(new CancelledError());
      if (failure) return reject(failure);
      if (spawnErr) return reject(new FfmpegError(`Impossibile avviare ${name}: ${spawnErr.message}`));
      if (stalled) return reject(new FfmpegError(`${name} si è bloccato ed è stato interrotto`, { stderr: err, stalled: true }));
      if (code !== 0) return reject(new FfmpegError(lastLine(err) || `${name} terminato con codice ${code}`, { stderr: err, code }));
      resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: err });
    };
    child.once('error', (e) => finish(null, e));
    child.once('close', (code) => finish(code));
  });
}

function lastLine(s) { return s.trim().split('\n').filter(Boolean).pop() || ''; }

module.exports = { run, bin, setBinDir, killAll, FfmpegError, CancelledError };
