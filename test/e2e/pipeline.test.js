'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../../src/engine/ffmpeg');
const { Studio } = require('../../src/engine/studio');
const { FaceEngine } = require('../../src/engine/faces');
const { makeSet } = require('../footage');

const MODELS = path.join(__dirname, '../../assets/models');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cobracut è «test» '));
const lines = [];
const log = (l) => { lines.push(l); if (process.env.VERBOSE) console.log(l); };
let footage, studio;

const info = async (f) => {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_packets,pix_fmt:format_tags', '-of', 'json', f]);
  const j = JSON.parse(stdout);
  return { v: j.streams.find((s) => s.codec_type === 'video'), a: j.streams.find((s) => s.codec_type === 'audio'), tags: j.format.tags || {} };
};

test.before(async () => { footage = process.env.COBRACUT_FOOTAGE || await makeSet(path.join(tmp, 'girato')); });
test.after(() => { if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log(tmp); });

test('dagli shot alle clip', async (t) => {
  studio = new Studio({ dataDir: path.join(tmp, 'dati'), modelDir: MODELS, log });
  studio.setSettings({ outputDir: path.join(tmp, 'uscita'), event: 'Festival di Prova', city: 'Sanremo', country: 'Italy', date: '2026-02-10', photographer: 'Mario Rossi', ...(process.env.CODEC ? { codec: process.env.CODEC } : {}) });

  await t.test('legge i file e segnala quello rotto', async () => {
    await studio.addPaths([footage]);
    assert.equal(studio.shots.length, 5);
    const bad = studio.shots.filter((s) => s.status === 'error');
    assert.equal(bad.length, 1); assert.match(bad[0].error, /C0010.*danneggiato/);
    assert.ok(studio.shots.filter((s) => s.info).every((s) => s.thumb));
  });

  await t.test('trova i personaggi e ignora la comparsa', async () => {
    const t0 = Date.now();
    await studio.analyze();
    console.log(`  analisi: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    assert.equal(studio.phase, 'review');
    const sel = studio.people.filter((p) => p.selected);
    assert.equal(sel.length, 2, JSON.stringify(studio.peopleView().map((p) => ({ ...p, thumb: 0 }))));
    const star = sel.find((p) => p.stats.shots.size === 2);
    assert.ok(star, 'la stessa persona in due shot diversi deve essere una sola scheda');
    studio.setPerson(star.id, { name: 'Barack Obama' });
    studio.setPerson(sel.find((p) => p !== star).id, { name: 'Eileen Collins' });
    const extra = studio.people.find((p) => !p.selected);
    assert.ok(extra, 'la comparsa deve restare visibile ma non scelta');
  });

  await t.test('crea tutte le versioni', async () => {
    const p = studio.preview();
    const t0 = Date.now();
    await studio.render();
    console.log(`  clip: ${studio.clips.length}, ${((Date.now() - t0) / 1000).toFixed(1)} s (stima ${p.eta?.toFixed(0)} s), ${studio.engineInfo.encoder}`);
    assert.equal(studio.phase, 'done');
    assert.equal(studio.batch.failed, 0, lines.slice(-20).join('\n'));
    assert.equal(studio.clips.length, p.clips);
    assert.ok(studio.clips.length >= 4, `clip: ${studio.clips.length}`);
  });

  await t.test('nessuna sovrapposizione', () => {
    const by = new Map();
    for (const c of studio.clips) { const k = c.files[0].name.split('_clip')[0]; by.set(k, [...(by.get(k) || []), c]); }
    assert.ok(by.has('C0001') && by.has('C0001-b'), [...by.keys()].join());
    for (const list of by.values()) { list.sort((a, b) => a.start - b.start); for (let i = 1; i < list.length; i++) assert.ok(list[i].start >= list[i - 1].end - 1e-9); }
    assert.ok(by.get('C0002')[0].start >= 1.9, 'la clip parte solo quando il personaggio è in scena');
  });

  await t.test('formato, velocità, nomi e metadati', async () => {
    for (const c of studio.clips) {
      assert.equal(c.files.length, 4);
      const n = {};
      for (const f of c.files) {
        const { v, a, tags } = await info(f.file);
        assert.equal(v.r_frame_rate, '30/1', f.name);
        assert.deepEqual([v.width, v.height], f.orientation === 'H' ? [3840, 2160] : [1216, 2160], f.name);
        assert.equal(/_slomo\.\w+$/.test(f.name), f.slomo);
        assert.equal(Boolean(a), !f.slomo, `${f.name}: audio`);
        assert.match(tags.title || '', /Festival di Prova/); assert.match(JSON.stringify(tags), /Mario Rossi/);
        n[f.orientation + f.slomo] = Number(v.nb_read_packets);
      }
      const real = c.end - c.start, slow = c.files[0].name.startsWith('C0001-b') ? 0.6 : 0.3;
      assert.ok(Math.abs(n.Hfalse - real * 30) <= 1 && n.Hfalse === n.Vfalse, JSON.stringify(n));
      assert.ok(Math.abs(n.Htrue - real / slow * 30) <= 1 && n.Htrue === n.Vtrue, JSON.stringify({ n, real }));
    }
    const csv = fs.readFileSync(path.join(studio.batch.dir, 'didascalie-getty.csv'), 'utf8');
    assert.match(csv, /SANREMO, ITALY - FEBRUARY 10: Barack Obama/);
    assert.equal(csv.trim().split('\r\n').length, studio.clips.length * 4 + 1);
    assert.ok(!fs.readdirSync(path.join(studio.batch.dir, 'Orizzontali')).some((f) => f.endsWith('.part')));
  });

  await t.test('il personaggio resta nell’inquadratura verticale, anche rallentata', async () => {
    const engine = await FaceEngine.create(MODELS);
    for (const c of studio.clips) for (const f of c.files.filter((x) => x.orientation === 'V')) {
      const { v } = await info(f.file), dur = Number(v.nb_read_packets) / 30;
      for (const at of [0.03, 0.5, 0.95]) {
        const bufs = [];
        await run('ffmpeg', ['-v', 'error', '-ss', String(dur * at), '-i', f.file, '-frames:v', '1', '-vf', 'scale=608:1080', '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1'], { onData: (b) => { bufs.push(b); } });
        const [face] = await engine.detect({ data: Buffer.concat(bufs), width: 608, height: 1080 });
        assert.ok(face, `${f.name} @${at}: volto assente`);
        const cx = (face.x + face.w / 2) / 608;
        assert.ok(cx > 0.25 && cx < 0.75, `${f.name} @${at}: volto fuori centro (${cx.toFixed(2)})`);
      }
    }
  });

  await t.test('la rubrica riconosce chi è già stato nominato', async () => {
    const again = new Studio({ dataDir: path.join(tmp, 'dati'), modelDir: MODELS, log });
    await again.addPaths([path.join(footage, 'CARD_B', 'C0001.MP4')]);
    await again.analyze();
    assert.equal(again.people.find((p) => p.selected)?.name, 'Barack Obama');
  });
});
