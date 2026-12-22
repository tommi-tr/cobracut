'use strict';
const { app, net, shell } = require('electron');
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { log } = require('./log');
const exec = promisify(execFile);

/**
 * Windows: electron-updater + NSIS. macOS: Squirrel refuses apps without a paid Apple certificate,
 * so the new version is downloaded, checked against the published SHA-512 and swapped in at restart.
 */
class Updater {
  constructor(onChange) {
    this.state = { status: 'idle', version: null, percent: 0, message: '', checkedAt: null };
    this.onChange = onChange;
    this.ready = null;
    if (!app.isPackaged) return;
    const { autoUpdater } = require('electron-updater');
    this.au = autoUpdater;
    autoUpdater.autoDownload = process.platform === 'win32';
    autoUpdater.autoInstallOnAppQuit = process.platform === 'win32';
    autoUpdater.logger = { info: (m) => log(`update: ${m}`), warn: (m) => log(`update: ${m}`), error: (m) => log(`update: ${String(m).slice(0, 300)}`), debug() {} };
    autoUpdater.on('update-available', (i) => { this.set({ status: 'downloading', version: i.version, percent: 0 }); if (process.platform === 'darwin') this.fetchMac(i).catch((e) => this.fail(e)); });
    autoUpdater.on('update-not-available', () => this.set({ status: 'latest' }));
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', percent: p.percent }));
    autoUpdater.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version }));
    autoUpdater.on('error', (e) => this.fail(e));
  }
  set(p) { Object.assign(this.state, p); this.onChange(this.state); }
  fail(e) {
    log(`update: ${String(e?.message || e).slice(0, 300)}`);
    const s = String(e?.message || e);
    const message = /404|406|Unable to find latest|No published/i.test(s) ? 'Nessun aggiornamento pubblicato, oppure l’archivio degli aggiornamenti non è pubblico.'
      : /ENOTFOUND|ERR_INTERNET|ERR_NAME|ECONN|ETIMEDOUT|ERR_NETWORK/i.test(s) ? 'Connessione a internet assente: riproverò più tardi.' : 'Aggiornamento non riuscito: riproverò più tardi.';
    this.set({ status: 'error', message });
  }
  async check() {
    if (!this.au) { this.set({ status: 'error', message: 'Gli aggiornamenti funzionano solo nella versione installata.' }); return this.state; }
    if (['checking', 'downloading', 'ready'].includes(this.state.status)) return this.state;
    this.set({ status: 'checking', message: '', checkedAt: Date.now() });
    try { await this.au.checkForUpdates(); } catch (e) { this.fail(e); }
    return this.state;
  }
  start() {
    if (!this.au) return;
    setTimeout(() => this.check(), 8000);
    setInterval(() => this.check(), 6 * 3600e3);
  }

  bundle() { return path.resolve(app.getPath('exe'), '../../..'); }

  async fetchMac(info) {
    const f = info.files.find((x) => x.url.endsWith('.zip') && x.url.includes(process.arch)) || info.files.find((x) => x.url.endsWith('.zip'));
    if (!f?.sha512) throw new Error('pacchetto mac assente');
    const repo = require('../../package.json').cobracut.updateRepo;
    const url = `https://github.com/${repo}/releases/download/v${info.version}/${path.posix.basename(f.url)}`;
    const dir = path.join(app.getPath('userData'), 'aggiornamento');
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, 'nuova.zip'), hash = crypto.createHash('sha512'), out = fs.createWriteStream(zip);
    const res = await net.fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || f.size || 1;
    let got = 0, last = 0;
    for await (const chunk of res.body) {
      hash.update(chunk); got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      if (Date.now() - last > 300) { last = Date.now(); this.set({ status: 'downloading', percent: got / total * 100 }); }
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    if (hash.digest('base64') !== f.sha512) throw new Error('il pacchetto scaricato non corrisponde alla firma pubblicata');
    await exec('/usr/bin/ditto', ['-x', '-k', zip, dir]);
    fs.rmSync(zip);
    const name = fs.readdirSync(dir).find((n) => n.endsWith('.app'));
    if (!name) throw new Error('pacchetto non valido');
    await exec('/usr/bin/codesign', ['--verify', '--deep', path.join(dir, name)]);
    this.ready = path.join(dir, name);
    this.set({ status: 'ready', version: info.version });
  }

  install() {
    if (this.state.status !== 'ready') return false;
    if (process.platform === 'win32') { setImmediate(() => this.au.quitAndInstall(true, true)); return true; }
    const target = this.bundle();
    try { fs.accessSync(path.dirname(target), fs.constants.W_OK); if (target.startsWith('/Volumes/') || target.includes('/AppTranslocation/')) throw new Error(); }
    catch { this.set({ status: 'error', message: 'Sposta CobraCut nella cartella Applicazioni, riaprilo e riprova.' }); shell.showItemInFolder(this.ready); return false; }
    // The old copy is kept until the new one is in place, so a failure never leaves the user without the app.
    const script = `while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
rm -rf "$3.precedente"; mv "$3" "$3.precedente" && { ditto "$2" "$3" && rm -rf "$3.precedente" "$2" || { rm -rf "$3"; mv "$3.precedente" "$3"; }; }
open "$3"`;
    spawn('/bin/sh', ['-c', script, 'sh', String(process.pid), this.ready, target], { detached: true, stdio: 'ignore' }).unref();
    setImmediate(() => app.quit());
    return true;
  }
}
module.exports = { Updater };
