'use strict';
// Drives the real application: window, engine process, analysis, face choice, clips.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { shot, X264 } = require('../footage');

test('l’app dall’inizio alla fine', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cobracut-app-')), shots = process.env.SHOTS_DIR;
  const src = process.env.COBRACUT_FOOTAGE || path.join(tmp, 'girato');
  if (!process.env.COBRACUT_FOOTAGE) await shot(path.join(src, 'C0001.MOV'), { seconds: 7, size: '1920x1080', layers: [{ img: 'obama.jpg', h: 850, x: '300+t*60', y: 150 }], codec: X264(50) });
  const packaged = process.env.COBRACUT_APP;
  const env = { ...process.env, COBRACUT_DATA: path.join(tmp, 'dati') }; delete env.NODE_OPTIONS;
  const app = await _electron.launch({ executablePath: packaged || require('electron'), args: [...(packaged ? [] : [path.join(__dirname, '../..')]), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  const page = await app.firstWindow(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const snap = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${process.platform}-${n}.png`) }); };
  try {
    await page.getByText('Trascina qui gli shot').waitFor(); await snap('1-vuoto');
    await page.evaluate(([dir, out]) => window.api.engine('setSettings', { outputDir: out, minClip: 5 }).then(() => window.api.engine('addPaths', [dir])), [src, path.join(tmp, 'uscita')]);
    await page.getByLabel('Nome dell’evento').fill('Festival di Prova'); await page.getByLabel('Città').fill('Sanremo');
    await page.locator('.shot').first().waitFor(); await page.waitForTimeout(1200); await snap('2-shot');
    await page.getByRole('button', { name: 'Trova i volti' }).click(); await page.waitForTimeout(1500); await snap('3-analisi');
    await page.getByText('Chi sono i personaggi?').waitFor({ timeout: 120000 });
    await page.locator('.face.on input').first().fill('Barack Obama'); await page.keyboard.press('Enter'); await page.waitForTimeout(900); await snap('4-volti');
    await page.getByRole('button', { name: 'Impostazioni' }).click(); await page.waitForTimeout(300); await snap('5-impostazioni'); await page.getByRole('button', { name: 'Fatto' }).click();
    await page.getByRole('button', { name: 'Crea le clip' }).click();
    await page.locator('.clip').first().waitFor({ timeout: 200000 }); await snap('6-lavoro');
    await page.getByText('Clip pronte').waitFor({ timeout: 600000 }); await snap('7-finito');
    const s = await page.evaluate(() => window.api.engine('snapshot'));
    console.log(`  motore: ${JSON.stringify(s.engine)}; ${s.batch.clips} clip in ${s.batch.elapsed.toFixed(1)} s per ${s.batch.footage} s di girato`);
    assert.equal(s.batch.failed, 0); assert.ok(s.clips.every((c) => c.files.length === 4 && c.files.every((f) => fs.statSync(f.file).size > 10000)));
    assert.match(s.clips[0].files[0].name, /Barack-Obama/);
    await page.getByRole('button', { name: 'Rubrica' }).click(); await page.locator('.person').waitFor(); await page.getByRole('button', { name: 'Fatto' }).click();

    // The engine dies: the app must stay up, write a report and start it again.
    if (!packaged || process.platform !== 'win32') {
      const pid = await app.evaluate(({ app: a }) => a.getAppMetrics().find((m) => m.type === 'Utility' && m.serviceName !== 'network.mojom.NetworkService' && /CobraCut/.test(m.name || ''))?.pid);
      assert.ok(pid, 'processo motore non trovato'); process.kill(pid, 'SIGKILL');
      await page.getByText('motore video si è chiuso').waitFor({ timeout: 20000 });
      assert.ok(await page.evaluate(() => window.api.engine('snapshot')));
      const rep = fs.readdirSync(path.join(tmp, 'dati', 'report')); assert.ok(rep.length >= 1);
      const text = fs.readFileSync(path.join(tmp, 'dati', 'report', rep[0]), 'utf8');
      assert.ok(!text.includes(os.homedir()) && !/Obama|C0001/.test(text), 'il report contiene dati personali');
    }
    assert.deepEqual(errors, []);
  } finally { await app.close(); if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
});
