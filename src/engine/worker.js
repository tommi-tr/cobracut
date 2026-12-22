'use strict';
// Runs in its own process: heavy work never freezes the window, and a crash here never closes the app.
const { Studio } = require('./studio');
const ff = require('./ffmpeg');

const port = process.parentPort || { postMessage: (m) => process.send(m), on: (_, fn) => process.on('message', (data) => fn({ data })) };
const send = (m) => { try { port.postMessage(m); } catch { /* main is gone */ } };
const log = (line) => send({ event: 'log', data: String(line) });
let studio;

const METHODS = new Set(['addPaths', 'removeShot', 'setShot', 'analyze', 'render', 'cancel', 'setSettings', 'setPerson', 'preview', 'reset', 'dismiss', 'pendingSession', 'resume', 'bookList', 'bookRemove', 'bookRename', 'bookImport', 'snapshot', 'peopleView', 'prepare']);

port.on('message', async ({ data: m }) => {
  if (m.init) {
    ff.setBinDir(m.init.binDir);
    studio = new Studio({ dataDir: m.init.dataDir, modelDir: m.init.modelDir, log });
    studio.on('state', (s) => send({ event: 'state', data: s }));
    studio.on('people', (p) => send({ event: 'people', data: p }));
    studio.on('finished', (b) => send({ event: 'finished', data: b }));
    studio.on('problem', (e) => send({ event: 'problem', data: { message: e.message, stack: e.stack, stderr: e.stderr } }));
    if (m.init.defaults) for (const [k, v] of Object.entries(m.init.defaults)) if (!studio.settings[k]) studio.settings[k] = v;
    send({ event: 'ready' });
    studio.changed(true);
    studio.prepare().catch(() => {});
    return;
  }
  if (m.shutdown) { studio?.cancel(); studio?.flushSession(); ff.killAll(); process.exit(0); }
  try {
    if (!METHODS.has(m.method)) throw new Error(`Comando sconosciuto: ${m.method}`);
    send({ id: m.id, result: (await studio[m.method](...(m.args || []))) ?? null });
  } catch (e) { log(e.stack); send({ id: m.id, error: e.message }); }
});
process.on('exit', () => ff.killAll());
process.on('uncaughtException', (e) => { send({ event: 'crash', data: { message: e.message, stack: e.stack } }); ff.killAll(); setTimeout(() => process.exit(1), 200); });
process.on('unhandledRejection', (e) => log(`promessa non gestita: ${e?.stack || e}`));
