'use strict';
const { app, crashReporter } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const logger = require('./log');

const dir = () => path.join(app.getPath('userData'), 'report');

function init() {
  // Native crashes (graphics drivers, face engine) leave a minidump next to the text reports.
  crashReporter.start({ uploadToServer: false });
}

/** Reports travel by e-mail: no names, no folders, no footage. */
function anonymise(s) {
  const home = os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(s ?? '')
    .replace(new RegExp(home, 'gi'), '~')
    .replace(/(?:[A-Za-z]:\\|\/(?:Volumes|Users|media|mnt|home)\/|~[\\/])[^\n:"'<>|]*?([^\\/\n:"'<>|]*\.(?:js|node|dll|dylib|exe|onnx|asar|txt))/g, '…/$1')
    .replace(/(?:[A-Za-z]:\\|\/(?:Volumes|Users|media|mnt|home)\/|~[\\/])[^\n"'<>|]*/g, '…/[percorso]')
    .replace(/[^\s/\\"']+\.(mp4|mov|mxf|m4v|mts|m2ts|avi|mkv|cube|jpe?g|png)\b/gi, '[file].$1');
}

function create(kind, error, extra = {}) {
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const file = path.join(dir(), `report-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.txt`);
    const gb = (n) => (n / 2 ** 30).toFixed(1) + ' GB';
    const body = [
      `CobraCut ${app.getVersion()} — ${kind}`, `Data: ${new Date().toISOString()}`,
      `Sistema: ${process.platform} ${os.release()} ${process.arch}`, `CPU: ${os.cpus()[0]?.model} × ${os.cpus().length}`,
      `Memoria: ${gb(os.totalmem())} (libera ${gb(os.freemem())})`, `Electron ${process.versions.electron}, Node ${process.versions.node}`,
      ...Object.entries(extra).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`),
      '', '--- Errore ---', error?.stack || error?.message || String(error), error?.stderr || '',
      '', '--- Ultime operazioni ---', ...logger.tail(),
    ].join('\n');
    fs.writeFileSync(file, anonymise(body));
    prune();
    logger.log(`report creato: ${path.basename(file)}`);
    return file;
  } catch (e) { logger.log(`report non creato: ${e.message}`); return null; }
}
function prune() {
  const all = fs.readdirSync(dir()).filter((f) => f.startsWith('report-')).sort();
  for (const f of all.slice(0, -30)) fs.rmSync(path.join(dir(), f), { force: true });
}
const list = () => { try { return fs.readdirSync(dir()).filter((f) => f.startsWith('report-')).sort().reverse(); } catch { return []; } };
module.exports = { init, create, list, dir, anonymise };
