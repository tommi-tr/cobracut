'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../../src/engine/ffmpeg');
const { Studio } = require('../../src/engine/studio');
const { shot, X264, X265 } = require('../footage');

const MODELS = path.join(__dirname, '../../assets/models');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cobracut l'è «edge» "));
const src = path.join(tmp, "girato dell'evento è");
const data = path.join(tmp, 'dati');
const lines = [];
const log = (l) => { lines.push(l); if (process.env.VERBOSE) console.log(l); };
const F = {};

const probe = async (f) => {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,codec_name,profile,width,height,r_frame_rate,nb_read_packets,pix_fmt', '-of', 'json', f]);
  const s = JSON.parse(stdout).streams;
  return { v: s.find((x) => x.codec_type === 'video'), a: s.find((x) => x.codec_type === 'audio') };
};
const raw = async (args) => { const b = []; await run('ffmpeg', ['-v', 'error', ...args], { onData: (c) => { b.push(c); } }); return Buffer.concat(b); };
const meanRgb = async (f, at = 0.5) => {
  const b = await raw(['-ss', String(at), '-i', f, '-frames:v', '1', '-vf', 'scale=64:64', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const m = [0, 0, 0];
  for (let i = 0; i < b.length; i++) m[i % 3] += b[i] / (b.length / 3);
  return m;
};
const md5s = async (f, vf = []) => (await raw(['-i', f, '-map', '0:v:0', ...vf, '-f', 'framemd5', 'pipe:1'])).toString().split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').pop().trim());
const parts = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.part'));
const videos = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(mp4|mov)$/.test(f)).sort();
const stamps = (dir) => Object.fromEntries(videos(dir).map((f) => { const s = fs.statSync(path.join(dir, f)); return [f, `${s.mtimeMs}:${s.size}`]; }));

function studio(out, settings = {}) {
  const s = new Studio({ dataDir: data, modelDir: MODELS, log });
  s.setSettings({ outputDir: path.join(tmp, out), event: "Festa d'Estate", date: '2026-07-01', photographer: 'Mario Rossi', minClip: 2, maxClip: 4, codec: 'h264', quality: 'alta', profile: 'auto', lutFile: '', auto: false, ...settings });
  return s;
}
const byName = (s, name) => s.shots.find((x) => path.basename(x.path) === name);
const clipsOf = (s, name) => s.clips.filter((c) => c.shot === name);
const view = (s, name) => s.snapshot().shots.find((x) => x.name === name);
const filesOf = (clip, o, slomo) => clip.files.find((f) => f.orientation === o && f.slomo === slomo)?.file;
const cancelAfter = (s, n) => { const on = (st) => { if (st.phase === 'rendering' && st.clips.length >= n) { s.off('state', on); s.cancel(); } }; s.on('state', on); };

test.before(async () => {
  const vip = (h, x, y) => ({ img: 'obama.jpg', h, x, y });
  const face720 = vip(660, '300+t*60', 40);
  const make = (name, o) => { F[name] = path.join(src, name); return shot(F[name], { size: '1280x720', seconds: 3, layers: [face720], audio: 'aac', ...o }); };
  await make("L'ingresso è aperto.mp4", { fps: 100, audio: null, codec: ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-x264opts', 'keyint=50:min-keyint=50:scenecut=0:open-gop=1', '-pix_fmt', 'yuv420p'] });
  await make('chiuso.mp4', { fps: 100, codec: X264(50) });
  await make('sq.mp4', { fps: 25, seconds: 9, codec: X264(25) });
  await make('ntsc.mp4', { fps: '120000/1001', codec: X264(60) });
  await make('hevc.mp4', { fps: 100, seconds: 2.2, codec: X265(50) });
  for (const [from, to] of [['chiuso.mp4', 'venticinque.mp4'], ['chiuso.mp4', 'log.mp4'], ['chiuso.mp4', 'mia lut.mp4']]) { F[to] = path.join(src, to); if (to !== 'venticinque.mp4') fs.copyFileSync(F[from], F[to]); }
  await make('venticinque.mp4', { fps: 25, codec: X264(25) });
  // Vertical recording as cameras write it: landscape pixels plus a rotation flag.
  const upright = path.join(tmp, 'upright.mp4'), side = path.join(tmp, 'side.mp4');
  await shot(upright, { size: '720x1280', fps: 100, seconds: 3, layers: [vip(900, '(W-w)/2', 150)], codec: X264(50), audio: 'aac' });
  await run('ffmpeg', ['-v', 'error', '-y', '-i', upright, '-vf', 'transpose=1', ...X264(50), '-c:a', 'copy', side]);
  F['ruotato.mp4'] = path.join(src, 'ruotato.mp4');
  await run('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', side, '-c', 'copy', F['ruotato.mp4']]);
  F.lut = path.join(tmp, "rosso dell'evento.cube");
  const cube = ['LUT_3D_SIZE 2'];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) cube.push(`${r ? 1 : 0.6} 0 0`);
  fs.writeFileSync(F.lut, cube.join('\n') + '\n');
});
test.after(() => { if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log(tmp); });

test('automatico: formati difficili in un solo giro', async (t) => {
  const s = studio('auto', { auto: true, lutFile: F.lut });
  const names = ["L'ingresso è aperto.mp4", 'chiuso.mp4', 'sq.mp4', 'venticinque.mp4', 'ntsc.mp4', 'ruotato.mp4', 'log.mp4', 'mia lut.mp4'];
  await s.addPaths(names.map((n) => F[n]));
  s.setShot(byName(s, 'sq.mp4').id, { captureOverride: 100 });
  s.setShot(byName(s, 'log.mp4').id, { profileOverride: 'slog3' });
  s.setShot(byName(s, 'mia lut.mp4').id, { profileOverride: 'custom' });
  await s.analyze();

  await t.test('parte da solo e finisce senza errori', () => {
    assert.equal(s.phase, 'done', JSON.stringify(s.notices) + lines.slice(-10).join('\n'));
    assert.equal(s.batch.failed, 0, lines.slice(-20).join('\n'));
    for (const n of names) assert.ok(clipsOf(s, n).length >= 1, `nessuna clip per ${n}: ${JSON.stringify(view(s, n))}`);
    assert.deepEqual(parts(s.batch.dir), []);
  });

  await t.test('open-GOP: ricodifica, e senza audio resta senza', async () => {
    assert.equal(byName(s, "L'ingresso è aperto.mp4").info.gop.closed, false);
    assert.ok(clipsOf(s, "L'ingresso è aperto.mp4").length, view(s, "L'ingresso è aperto.mp4").note);
    for (const c of clipsOf(s, "L'ingresso è aperto.mp4")) {
      assert.equal(c.files.length, 4);
      for (const f of c.files) { assert.equal((await probe(f.file)).a, undefined, f.name); assert.match(f.name, /^Lingresso-e-aperto_clip\d\d_/); }
    }
  });

  await t.test('GOP chiuso a 100 fps: il rallentato orizzontale è la copia esatta del girato', async () => {
    const source = await md5s(F['chiuso.mp4']);
    for (const c of clipsOf(s, 'chiuso.mp4')) {
      const got = await md5s(filesOf(c, 'H', true)), from = Math.round(c.start * 100);
      assert.equal(got.length, Math.round((c.end - c.start) * 100));
      assert.deepEqual(got, source.slice(from, from + got.length));
    }
  });

  await t.test('slow motion in camera dichiarata a mano su file a 25 fps', async () => {
    for (const c of clipsOf(s, 'sq.mp4')) {
      assert.equal(c.files.length, 4);
      const real = (c.end - c.start) / 4;
      assert.ok(real >= 2 - 0.05, `durata reale ${real}`);
      for (const f of c.files) {
        const { v, a } = await probe(f.file), n = Number(v.nb_read_packets);
        assert.equal(v.r_frame_rate, '30/1', f.name);
        assert.equal(a, undefined, `${f.name}: non deve avere audio`);
        assert.ok(Math.abs(n - (f.slomo ? real / 0.3 : real) * 30) <= 1, `${f.name}: ${n} fotogrammi per ${real} s`);
      }
    }
  });

  await t.test('25 fps: nessun rallentato e una nota', () => {
    for (const c of clipsOf(s, 'venticinque.mp4')) assert.deepEqual(c.files.map((f) => f.slomo), [false, false]);
    assert.match(view(s, 'venticinque.mp4').note || '', /25 fps.*slow motion non possibile/);
  });

  await t.test('119,88 fps', async () => {
    assert.ok(Math.abs(byName(s, 'ntsc.mp4').info.fps - 120000 / 1001) < 1e-3);
    for (const c of clipsOf(s, 'ntsc.mp4')) for (const f of c.files) {
      const n = Number((await probe(f.file)).v.nb_read_packets), real = c.end - c.start;
      assert.ok(Math.abs(n - (f.slomo ? real * (120000 / 1001) : real * 30)) <= 1.5, `${f.name}: ${n} per ${real}`);
    }
  });

  await t.test('file ruotato: verticale a tutto fotogramma, orizzontale ritagliato e dritto', async () => {
    const info = byName(s, 'ruotato.mp4').info;
    assert.deepEqual([info.width, info.height, info.rotated], [720, 1280, true]);
    const [c] = clipsOf(s, 'ruotato.mp4');
    for (const f of c.files) {
      const { v } = await probe(f.file);
      assert.deepEqual([v.width, v.height], f.orientation === 'V' ? [720, 1280] : [720, 404], f.name);
    }
    const [a, b] = [await meanRgb(filesOf(c, 'V', false)), await meanRgb(F['ruotato.mp4'])];
    a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 6, `colori diversi ${a} ${b}`));
  });

  await t.test('S-Log3 forzato e LUT personale cambiano il colore', async () => {
    const plain = await meanRgb(filesOf(clipsOf(s, 'chiuso.mp4')[0], 'H', false));
    const logc = await meanRgb(filesOf(clipsOf(s, 'log.mp4')[0], 'H', false));
    assert.ok(plain.some((x, i) => Math.abs(x - logc[i]) > 8), `S-Log3 non applicata: ${plain} ${logc}`);
    for (const f of clipsOf(s, 'mia lut.mp4')[0].files) {
      const [r, g, b] = await meanRgb(f.file);
      assert.ok(r > 120 && g < 25 && b < 25, `${f.name}: ${[r, g, b].map(Math.round)}`);
    }
  });

  await t.test('cartella con apostrofi e accenti: didascalie scritte', () => {
    assert.match(path.basename(s.batch.dir), /^2026-07-01_Festa-dEstate$/);
    assert.equal(fs.readFileSync(path.join(s.batch.dir, 'didascalie-getty.csv'), 'utf8').trim().split('\r\n').length, s.clips.reduce((a, c) => a + c.files.length, 0) + 1);
  });
});

test('annulla, riprendi, sessione interrotta, seconda esportazione', async (t) => {
  const a = studio('riprese');
  const names = ['chiuso.mp4', 'venticinque.mp4', 'ruotato.mp4'];
  await a.addPaths(names.map((n) => F[n]));
  await a.analyze();
  a.people.filter((p) => p.selected).forEach((p) => a.setPerson(p.id, { name: 'Barack Obama' }));
  const total = a.preview().clips;
  assert.ok(total >= 3, `clip previste: ${total}`);
  let dir, before;

  await t.test('annulla a metà senza lasciare file parziali', async () => {
    cancelAfter(a, 1);
    await a.render();
    assert.equal(a.phase, 'review');
    assert.ok(a.clips.length >= 1 && a.clips.length < total);
    dir = a.batch.dir;
    assert.deepEqual(parts(dir), []);
    before = stamps(dir);
    assert.ok(Object.keys(before).length >= 2);
  });

  const session = path.join(data, 'session.json');
  let crashed;
  await t.test('riprende nella stessa cartella senza rifare i file finiti', async () => {
    cancelAfter(a, 2);
    const running = a.render();
    const on = (st) => { if (st.batch?.dir) { a.off('state', on); crashed = fs.readFileSync(session, 'utf8'); } };
    a.on('state', on);
    await running;
    assert.equal(a.batch.dir, dir);
    for (const [f, s] of Object.entries(before)) assert.equal(stamps(dir)[f], s, `${f} rifatto`);
    assert.deepEqual(parts(dir), []);
  });

  await t.test('una nuova sessione dopo un’interruzione riparte da sola', async () => {
    // As after a power cut: the file still says "rendering".
    a.flushSession();
    const s = crashed ? JSON.parse(crashed) : JSON.parse(fs.readFileSync(session, 'utf8'));
    s.phase = 'rendering'; s.lastRun = a.lastRun;
    fs.writeFileSync(session, JSON.stringify(s));
    before = stamps(dir);
    const b = new Studio({ dataDir: data, modelDir: MODELS, log });
    assert.deepEqual(b.pendingSession(), { shots: 3, interrupted: true, phase: 'rendering' });
    assert.equal(await b.resume(), true);
    assert.equal(b.phase, 'done', JSON.stringify(b.notices));
    assert.equal(b.batch.dir, dir);
    assert.equal(b.clips.length, total);
    for (const [f, st] of Object.entries(before)) assert.equal(stamps(dir)[f], st, `${f} rifatto`);
    assert.equal(videos(dir).length, b.clips.reduce((n, c) => n + c.files.length, 0));
    assert.deepEqual(parts(dir), []);
    assert.equal(b.pendingSession(), null);

    before = stamps(dir);
    await b.render();
    assert.notEqual(b.batch.dir, dir);
    assert.deepEqual(stamps(dir), before);
    assert.equal(videos(b.batch.dir).length, videos(dir).length);
  });
});

test('il disco sparisce a metà; HEVC e ProRes', async (t) => {
  const gone = path.join(src, 'scheda', 'sparisce.mp4');
  fs.mkdirSync(path.dirname(gone), { recursive: true });
  fs.copyFileSync(F['venticinque.mp4'], gone);
  const s = studio('altro');
  await s.addPaths([F['venticinque.mp4'], gone, F['ntsc.mp4']]);
  await s.analyze();

  await t.test('lo shot sparito va in errore, gli altri finiscono', async () => {
    const on = (st) => { if (st.batch?.dir && fs.existsSync(gone)) fs.rmSync(gone); };
    s.on('state', on);
    await s.render();
    s.off('state', on);
    assert.equal(s.phase, 'done');
    assert.equal(byName(s, 'sparisce.mp4').status, 'error', `${JSON.stringify(view(s, 'sparisce.mp4'))}`);
    assert.match(byName(s, 'sparisce.mp4').error, /non più raggiungibile/);
    assert.ok(clipsOf(s, 'venticinque.mp4').length && clipsOf(s, 'ntsc.mp4').length);
    assert.ok(s.batch.failed >= 1);
    assert.deepEqual(parts(s.batch.dir), []);
  });

  for (const [codec, ext, name] of [['hevc', 'mp4', 'hevc'], ['prores', 'mov', 'prores']]) {
    await t.test(`esporta in ${codec}`, async () => {
      s.reset();
      s.setSettings({ codec, quality: 'leggera' });
      await s.addPaths([F['hevc.mp4']]);
      await s.analyze();
      await s.render();
      assert.equal(s.batch.failed, 0, lines.slice(-15).join('\n'));
      assert.ok(s.clips.length);
      for (const c of s.clips) {
        assert.equal(c.files.length, 4);
        for (const f of c.files) {
          assert.equal(path.extname(f.file), `.${ext}`);
          const { v, a } = await probe(f.file);
          assert.equal(v.codec_name, name, f.name);
          assert.match(v.pix_fmt, /10le/);
          assert.equal(v.r_frame_rate, '30/1');
          if (!f.slomo) assert.equal(a.codec_name, ext === 'mov' ? 'pcm_s24le' : 'aac');
        }
      }
    });
  }
});
