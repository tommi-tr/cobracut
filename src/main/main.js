'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerSaveBlocker, shell, utilityProcess } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../../package.json');
const logger = require('./log');
const reports = require('./reports');
const { Updater } = require('./updater');
const { log } = logger;

if (process.env.COBRACUT_DATA) app.setPath('userData', process.env.COBRACUT_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
app.commandLine.appendSwitch('lang', 'it');
app.setAppUserModelId('it.cobracut.app');

const res = (...p) => (app.isPackaged ? path.join(process.resourcesPath, ...p) : path.join(__dirname, '../..', ...p));
let win = null, engine = null, updater = null, blocker = null, state = null, quitting = false, restarts = [], seq = 0;
const calls = new Map();
const emit = (name, data) => { if (win && !win.isDestroyed()) win.webContents.send('event', name, data); };
const busy = () => ['analyzing', 'rendering'].includes(state?.phase);

// ---------- engine process ----------
let engineReady;
function startEngine() {
  engineReady = new Promise((ready) => {
    const child = utilityProcess.fork(path.join(__dirname, '../engine/worker.js'), [], { serviceName: 'CobraCut Motore', stdio: 'pipe' });
    engine = child;
    child.stderr?.on('data', (d) => log(`motore: ${String(d).slice(0, 500)}`));
    child.on('message', (m) => {
      if (m.id) { const c = calls.get(m.id); calls.delete(m.id); if (c) m.error ? c.reject(new Error(m.error)) : c.resolve(m.result); return; }
      if (m.event === 'log') return log(m.data);
      if (m.event === 'ready') return ready();
      if (m.event === 'state') { state = m.data; onState(); }
      if (m.event === 'problem' || m.event === 'crash') { if (m.event === 'crash') child.crash = m.data; else problem(m.data); return; }
      if (m.event === 'finished') finished(m.data);
      emit(m.event, m.data);
    });
    child.on('exit', (code) => {
      if (engine !== child) return;
      engine = null;
      for (const c of calls.values()) c.reject(new Error('Il motore video si è riavviato.'));
      calls.clear();
      if (quitting) return;
      const wasBusy = busy();
      const file = reports.create('arresto del motore video', child.crash || new Error(`Processo terminato con codice ${code}`), summary());
      restarts = restarts.filter((t) => Date.now() - t < 10 * 60e3); restarts.push(Date.now());
      if (restarts.length > 3) {
        state = { ...state, phase: 'idle' }; onState();
        emit('fatal', { text: 'Il motore video continua a chiudersi. Riavvia CobraCut; se succede ancora, invia il report.', report: file && path.basename(file) });
        return;
      }
      startEngine();
      engineReady.then(() => {
        emit('restarted', { report: file && path.basename(file), resumed: wasBusy });
        // After repeated crashes the user decides whether to go on.
        if (wasBusy && restarts.length <= 2) engine.postMessage({ id: ++seq, method: 'resume', args: [] });
      });
    });
    child.postMessage({ init: { dataDir: app.getPath('userData'), modelDir: res('assets', 'models'), binDir: app.isPackaged ? res('bin') : res('vendor', 'bin'), defaults: { outputDir: path.join(app.getPath('videos'), 'CobraCut') } } });
  });
}
async function call(method, args) {
  await engineReady;
  if (!engine) throw new Error('Il motore video non è attivo: riavvia CobraCut.');
  return new Promise((resolve, reject) => { const id = ++seq; calls.set(id, { resolve, reject }); engine.postMessage({ id, method, args }); });
}
const summary = () => (state ? {
  Fase: state.phase, Codificatore: state.engine || 'n/d',
  Shot: state.shots.map((s) => s.info && `${s.info.codec} ${s.info.width}x${s.info.height} ${s.info.fps}fps ${s.info.duration.toFixed(1)}s ${s.info.camera} ${s.info.colorProfile} [${s.status}]`).filter(Boolean),
  Impostazioni: (({ outputDir, lutFile, event, city, country, date, photographer, ...x }) => x)(state.settings),
} : {});
let lastProblem = 0;
function problem(e) {
  if (Date.now() - lastProblem < 60e3) return; // one report per incident, not per clip
  lastProblem = Date.now();
  const f = reports.create('clip non riuscita', e, summary());
  emit('report', { report: f && path.basename(f) });
}

function onState() {
  const b = busy();
  if (b && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!b && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  if (win && !win.isDestroyed()) win.setProgressBar(b ? state.progress?.value ?? 2 : -1);
}
function finished(b) {
  if (win?.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title: 'Clip pronte', body: `${b.clips} clip, ${b.files} file${b.failed ? `. ${b.failed} non riuscite` : ''}.` });
  n.on('click', () => { win?.show(); win?.focus(); });
  n.show();
}

// ---------- window ----------
function confirmQuit() {
  return dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Continua a lavorare', 'Chiudi comunque'], defaultId: 0, cancelId: 0, message: 'CobraCut sta ancora lavorando', detail: 'Le clip già finite restano al loro posto. Alla prossima apertura potrai riprendere da dove eri.' }) === 1;
}
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 640, backgroundColor: '#1d1d1f', show: false, title: 'CobraCut',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', (_e, d) => { if (quitting) return; reports.create('arresto della finestra', new Error(d.reason), summary()); win.reload(); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') log(`finestra: ${e.message}`); });
  win.on('close', (e) => { if (quitting || !busy()) return; if (confirmQuit()) quitting = true; else e.preventDefault(); });
  win.on('closed', () => { win = null; app.quit(); });
}

const APP = {
  async pickShots() {
    const r = await dialog.showOpenDialog(win, { title: 'Aggiungi shot', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'mxf', 'm4v', 'mts', 'm2ts', 'avi', 'mkv', 'webm', 'MP4', 'MOV', 'MXF', 'MTS'] }] });
    return r.filePaths;
  },
  async pickFolder(title) { const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] }); return r.filePaths[0] || null; },
  async pickLut() { const r = await dialog.showOpenDialog(win, { title: 'Scegli la LUT', properties: ['openFile'], filters: [{ name: 'LUT', extensions: ['cube'] }] }); return r.filePaths[0] || null; },
  async pickPhotos() { const r = await dialog.showOpenDialog(win, { title: 'Aggiungi foto alla rubrica', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Foto', extensions: ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'bmp'] }] }); return r.filePaths; },
  reveal(p) {
    // Only what this app produced can be opened from the page.
    const root = state?.batch?.dir && path.resolve(state.batch.dir), f = path.resolve(String(p));
    if (!root || !(f === root || f.startsWith(root + path.sep))) throw new Error('Percorso non valido');
    if (!fs.existsSync(f)) throw new Error('Il file non c’è più: è stato spostato o eliminato.');
    if (f === root) shell.openPath(f); else shell.showItemInFolder(f);
  },
  info: () => ({ version: app.getVersion(), update: updater.state, reports: reports.list().length, packaged: app.isPackaged }),
  checkUpdate: () => updater.check(),
  installUpdate() { if (busy()) throw new Error('Aspetta la fine del lavoro: l’aggiornamento resta pronto.'); quitting = true; const ok = updater.install(); if (!ok) quitting = false; return ok; },
  openReports: () => { fs.mkdirSync(reports.dir(), { recursive: true }); shell.openPath(reports.dir()); },
  sendReport(name) {
    const file = path.join(reports.dir(), path.basename(name || reports.list()[0] || ''));
    if (!fs.existsSync(file) || !name && !reports.list().length) throw new Error('Non c’è nessun report da inviare.');
    const body = `Ciao,\nCobraCut ha avuto un problema. Allego il file ${path.basename(file)} (è quello evidenziato nella cartella che si è appena aperta).\n\nCosa stavo facendo: \n`;
    shell.showItemInFolder(file);
    shell.openExternal(`mailto:${encodeURIComponent(pkg.cobracut.supportEmail)}?subject=${encodeURIComponent(`CobraCut ${app.getVersion()}: report di un problema`)}&body=${encodeURIComponent(body)}`);
  },
  makeReport() { const f = reports.create('report richiesto dall’utente', new Error('nessun errore: report manuale'), summary()); return f && path.basename(f); },
};
const wrap = (fn) => async (_e, method, args) => { try { return { value: await fn(method, args || []) }; } catch (e) { return { error: e.message }; } };
ipcMain.handle('engine', wrap(call));
ipcMain.handle('app', wrap((m, a) => { if (!Object.hasOwn(APP, m)) throw new Error('Comando sconosciuto'); return APP[m](...a); }));

process.on('uncaughtException', (e) => { log(e.stack); const f = reports.create('errore del programma', e, summary()); emit('report', { report: f && path.basename(f) }); });
process.on('unhandledRejection', (e) => log(`promessa non gestita: ${e?.stack || e}`));

app.whenReady().then(() => {
  logger.init(path.join(app.getPath('userData'), 'log')); reports.init();
  log(`avvio ${app.getVersion()} ${process.platform} ${process.arch}`);
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu', label: 'Modifica' }, { role: 'windowMenu', label: 'Finestra' }]) : null);
  updater = new Updater((s) => emit('update', s));
  startEngine(); createWindow(); updater.start();
});
app.on('second-instance', () => { win?.restore(); win?.focus(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => { if (!quitting && busy() && win && !confirmQuit()) { e.preventDefault(); return; } quitting = true; });
// Give the engine a moment to stop ffmpeg and save where it was.
app.on('will-quit', (e) => {
  if (!engine) return;
  e.preventDefault();
  const child = engine, end = () => { engine = null; app.exit(0); };
  child.once('exit', end); setTimeout(end, 2000);
  try { child.postMessage({ shutdown: true }); } catch { end(); }
});
