'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { run } = require('./ffmpeg');
const { probe, isVideo } = require('./probe');
const { FaceEngine, cosine } = require('./faces');
const { discover, refine } = require('./analyze');
const { cluster, prominence, suggest, matchKnown } = require('./cluster');
const { plan, slomoSpeed } = require('./planner');
const { geometry, follow } = require('./framing');
const encoders = require('./encoders');
const { renderClip, canCopy, expected } = require('./render');
const naming = require('./naming');
const getty = require('./getty');
const color = require('./color');
const { Book } = require('./book');

const ANALYSIS_VERSION = 1;
const DEFAULTS = {
  outputDir: '', auto: false, event: '', city: '', country: '', date: '', photographer: '',
  horizontal: true, vertical: true, normal: true, slomo: true,
  minClip: 5, maxClip: 10, minFace: 5, slomoPercent: 30, slomoMode: 'fluida',
  codec: 'h264', quality: 'massima', profile: 'auto', lutFile: '', lossless: true, remember: true, audio: true,
};

class Studio extends EventEmitter {
  constructor({ dataDir, modelDir, log = () => {} }) {
    super();
    this.dir = dataDir; this.modelDir = modelDir; this.log = log;
    for (const d of ['cache', 'lut', 'tmp']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
    this.settings = { ...DEFAULTS, ...readJson(path.join(dataDir, 'settings.json')) };
    this.book = new Book(path.join(dataDir, 'rubrica.json'));
    this.shots = []; this.people = []; this.clips = []; this.notices = []; this.picks = [];
    this.phase = 'idle'; this.progress = null; this.batch = null; this.lastRun = null; this.seq = 0;
    this.cleanCache();
  }

  // ---------- state ----------
  snapshot() {
    return {
      phase: this.phase, progress: this.progress, notices: this.notices, settings: this.settings, engine: this.engineInfo || null, batch: this.batch,
      shots: this.shots.map((s) => ({
        id: s.id, name: path.basename(s.path), folder: path.basename(path.dirname(s.path)), status: s.status, progress: s.progress || 0, error: s.error || null, note: s.note || null,
        thumb: s.thumb || null, clips: s.clipsDone || 0, planned: s.planned || 0, captureOverride: s.captureOverride || null, profileOverride: s.profileOverride || null,
        info: s.info && { width: s.info.width, height: s.info.height, fps: s.info.fps, captureFps: s.info.captureFps, duration: s.info.duration, codec: s.info.codec, camera: s.info.camera, colorProfile: s.info.colorProfile, size: s.info.size, audio: Boolean(s.info.audio) },
      })),
      clips: this.clips, profiles: color.PROFILES,
    };
  }
  changed(now = false) {
    if (now) { clearTimeout(this.timer); this.timer = null; this.emit('state', this.snapshot()); return; }
    this.timer ??= setTimeout(() => { this.timer = null; this.emit('state', this.snapshot()); }, 200);
  }
  peopleView() {
    return this.people.map((p) => ({ id: p.id, name: p.name, thumb: p.thumb, selected: p.selected, suggested: p.suggested, known: Boolean(p.known), seconds: p.stats.seconds, shots: p.stats.shots.size, leads: p.stats.leads }));
  }
  peopleChanged() { this.emit('people', this.peopleView()); this.saveSession(); }
  notice(level, text, extra = {}) { this.log(`[${level}] ${text}`); this.notices.push({ id: ++this.seq, level, text, ...extra }); if (this.notices.length > 40) this.notices.shift(); this.changed(); }
  dismiss(id) { this.notices = this.notices.filter((n) => n.id !== id); this.changed(); }

  setSettings(patch) {
    for (const k of Object.keys(patch)) if (k in DEFAULTS) this.settings[k] = patch[k];
    const s = this.settings;
    s.minClip = bound(s.minClip, 2, 60, 5); s.maxClip = Math.max(s.minClip, bound(s.maxClip, 2, 120, 10));
    s.minFace = bound(s.minFace, 1, 40, 5); s.slomoPercent = bound(s.slomoPercent, 10, 80, 30);
    writeJson(path.join(this.dir, 'settings.json'), s);
    this.changed();
    return s;
  }

  // ---------- session (survives crashes) ----------
  saveSession() {
    clearTimeout(this.sessTimer);
    this.sessTimer = setTimeout(() => this.flushSession(), 400);
  }
  flushSession() {
    clearTimeout(this.sessTimer);
    const picks = this.people.filter((p) => p.touched || p.name).map((p) => ({ embs: p.embs.slice(0, 3).map((e) => Array.from(e)), name: p.name, selected: p.selected }));
    try {
      writeJson(path.join(this.dir, 'session.json'), {
        phase: this.phase, lastRun: this.lastRun, picks: picks.length ? picks : this.picks,
        shots: this.shots.map((s) => ({ path: s.path, captureOverride: s.captureOverride, profileOverride: s.profileOverride })),
      });
    } catch (e) { this.log(`sessione non salvata: ${e.message}`); }
  }
  pendingSession() {
    const s = readJson(path.join(this.dir, 'session.json'));
    return s.shots?.length && s.phase !== 'done' ? { shots: s.shots.length, interrupted: ['analyzing', 'rendering'].includes(s.phase), phase: s.phase } : null;
  }
  async resume() {
    const s = readJson(path.join(this.dir, 'session.json'));
    if (!s.shots?.length) return false;
    this.picks = s.picks || []; this.lastRun = s.lastRun || null;
    const wasRendering = s.phase === 'rendering';
    await this.addPaths(s.shots.map((x) => x.path));
    for (const x of s.shots) { const shot = this.shots.find((k) => k.path === x.path); if (shot) { shot.captureOverride = x.captureOverride; shot.profileOverride = x.profileOverride; } }
    if (s.phase !== 'idle') await this.analyze({ thenRender: wasRendering });
    return true;
  }
  reset() {
    if (this.busy()) throw new Error('Ferma prima il lavoro in corso.');
    this.shots = []; this.people = []; this.clips = []; this.notices = []; this.picks = []; this.batch = null; this.progress = null; this.phase = 'idle'; this.lastRun = null;
    this.peopleChanged(); this.changed(true);
  }
  busy() { return this.phase === 'analyzing' || this.phase === 'rendering'; }

  cleanCache() {
    try {
      const dir = path.join(this.dir, 'cache');
      const old = fs.readdirSync(dir).map((f) => ({ f: path.join(dir, f), t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      for (const x of old.slice(600)) fs.unlinkSync(x.f);
      for (const f of fs.readdirSync(path.join(this.dir, 'tmp'))) fs.rmSync(path.join(this.dir, 'tmp', f), { force: true });
    } catch { /* cosmetic */ }
  }

  // ---------- shots ----------
  async addPaths(paths) {
    if (this.busy()) throw new Error('Aspetta la fine del lavoro in corso prima di aggiungere altri shot.');
    const files = [], ignored = [];
    const walk = async (p, depth) => {
      let st;
      try { st = await fs.promises.stat(p); } catch { ignored.push(path.basename(p)); return; }
      if (st.isDirectory()) {
        if (depth > 8) return;
        let names = [];
        try { names = (await fs.promises.readdir(p)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); } catch { ignored.push(path.basename(p)); return; }
        // Low-resolution proxies some cameras record next to the real footage.
        for (const n of names) if (!n.startsWith('.') && !/^(SUB|PROXY|THMBNL)$/i.test(n)) await walk(path.join(p, n), depth + 1);
      } else if (isVideo(p)) files.push(path.resolve(p));
      else if (depth === 0) ignored.push(path.basename(p));
    };
    for (const p of paths) await walk(p, 0);
    const known = new Set(this.shots.map((s) => s.path)), fresh = [...new Set(files)].filter((f) => !known.has(f));
    if (ignored.length) this.notice('warn', `Ignorati perché non sono video: ${ignored.slice(0, 4).join(', ')}${ignored.length > 4 ? ` e altri ${ignored.length - 4}` : ''}.`);
    if (!files.length && !ignored.length) this.notice('warn', 'In questa cartella non ci sono video.');
    const added = fresh.map((f) => ({ id: `s${++this.seq}`, path: f, status: 'reading' }));
    this.shots.push(...added);
    if (added.length && this.phase !== 'idle') this.phase = 'idle';
    this.changed(true);
    await pool(added, 3, async (s) => {
      try {
        s.info = await probe(s.path); s.status = 'ready';
        this.log(`shot ${s.info.codec} ${s.info.pixFmt} ${s.info.width}x${s.info.height} ${s.info.fps} fps ${s.info.duration.toFixed(1)}s gop ${s.info.gop.interval.toFixed(2)}${s.info.gop.closed ? ' chiuso' : ''} ${s.info.colorProfile}`);
        s.thumb = await stillFrame(s.path, s.info.duration * 0.4);
      } catch (e) { if (!s.info) { s.status = 'error'; s.error = e.message; this.log(e.stack); } }
      this.changed();
    });
    this.saveSession();
    return added.length;
  }
  removeShot(id) {
    if (this.busy()) throw new Error('Ferma prima il lavoro in corso.');
    this.shots = this.shots.filter((s) => s.id !== id);
    if (this.people.length) this.regroup();
    if (!this.shots.length) { this.phase = 'idle'; this.people = []; this.peopleChanged(); }
    this.saveSession(); this.changed(true);
  }
  setShot(id, patch) {
    const s = this.shots.find((x) => x.id === id);
    if (!s || this.busy()) return;
    if ('captureOverride' in patch) s.captureOverride = Number(patch.captureOverride) || null;
    if ('profileOverride' in patch) s.profileOverride = patch.profileOverride || null;
    this.saveSession(); this.changed(true);
  }
  infoOf(s) {
    const c = s.captureOverride || s.info.captureFps;
    return { ...s.info, captureFps: c && c > s.info.fps * 1.05 ? c : null };
  }

  // ---------- engine ----------
  async faces() { this.engine ??= FaceEngine.create(this.modelDir).catch((e) => { this.engine = null; throw e; }); return this.engine; }
  async prepare() {
    try {
      const list = await encoders.pick(this.settings.codec, this.log);
      this.engineInfo = { encoder: list[0].name, hardware: list[0].hardware, fps: list[0].fps };
      this.changed();
      return list;
    } catch (e) { this.notice('error', e.message); throw e; }
  }
  cancel() { this.abort?.abort(); }

  // ---------- analysis ----------
  async analyze({ thenRender = false } = {}) {
    if (this.busy()) return;
    const list = this.shots.filter((s) => s.info);
    if (!list.length) throw new Error('Aggiungi almeno uno shot leggibile.');
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.phase = 'analyzing'; this.clips = []; this.batch = null;
    const total = list.reduce((a, s) => a + s.info.duration, 0), t0 = Date.now(), cached = new Set();
    for (const s of list) { s.progress = 0; s.clipsDone = 0; s.planned = 0; s.note = null; s.error = null; if (s.analysis) cached.add(s); s.status = s.analysis ? 'analyzed' : 'queued'; }
    this.saveSession(); this.changed(true);
    const tick = () => {
      const done = list.reduce((a, s) => a + s.info.duration * (s.analysis ? 1 : s.progress || 0), 0);
      const skipped = [...cached].reduce((a, s) => a + s.info.duration, 0);
      this.progress = progressOf(done / total, (done - skipped) / Math.max(1e-6, total - skipped), t0, 'Cerco i volti negli shot');
      this.changed();
    };
    try {
      const engine = await this.faces();
      await pool(list.filter((s) => !s.analysis), os.cpus().length >= 8 ? 3 : 2, async (s) => {
        const file = path.join(this.dir, 'cache', cacheKey(s.info));
        try {
          s.analysis = JSON.parse(zlib.gunzipSync(await fs.promises.readFile(file)));
          cached.add(s); fs.promises.utimes(file, new Date(), new Date()).catch(() => {});
        } catch { /* not analysed yet */ }
        if (!s.analysis) {
          s.status = 'analyzing'; tick();
          try {
            const { hwaccel } = await encoders.pickDecoder(s.info, this.log);
            s.analysis = await discover(s.info, engine, { hwaccel, signal, onProgress: (p) => { s.progress = p; tick(); } });
            await fs.promises.writeFile(file, zlib.gzipSync(JSON.stringify(s.analysis))).catch((e) => this.log(`cache: ${e.message}`));
          } catch (e) {
            if (e.name === 'CancelledError') throw e;
            s.status = 'error'; s.error = fs.existsSync(s.path) ? `Analisi non riuscita: il video è danneggiato o in un formato non supportato (${e.message}).` : 'File non più raggiungibile: il disco o la scheda è stato scollegato?';
            this.log(e.stack);
          }
        }
        if (s.analysis) { s.status = 'analyzed'; s.progress = 1; if (!s.analysis.tracks.length) s.note = 'Nessun volto trovato'; }
        tick();
      }, signal);
      this.regroup();
      this.phase = 'review'; this.progress = null;
      this.saveSession();
    } catch (e) { return this.stopped(e, 'idle'); }
    if (!this.people.length) this.notice('warn', 'Non ho trovato volti in questi shot: controlla che i soggetti siano visibili e a fuoco.');
    this.changed(true);
    if ((thenRender || this.settings.auto) && this.people.some((p) => p.selected)) return this.render();
    if (this.settings.auto) this.notice('warn', 'Non sono riuscito a capire da solo chi è il personaggio: scegli tu i volti.');
  }

  stopped(e, phase) {
    this.phase = phase; this.progress = null;
    for (const s of this.shots) if (['queued', 'analyzing', 'rendering'].includes(s.status)) { s.status = s.analysis ? 'analyzed' : 'ready'; s.progress = 0; }
    this.saveSession(); this.changed(true);
    if (e.name !== 'CancelledError') { this.log(e.stack); this.notice('error', e.message); throw e; }
  }

  regroup() {
    const shots = this.shots.filter((s) => s.analysis);
    const old = this.people.filter((p) => p.touched || p.name).map((p) => ({ embs: p.embs.slice(0, 3), name: p.name, selected: p.selected }));
    const picks = old.length ? old : this.picks.map((p) => ({ ...p, embs: p.embs.map((e) => Float32Array.from(e)) }));
    const people = cluster(shots);
    matchKnown(people, this.book.people);
    const stats = prominence(shots, people), sug = suggest(shots, people, stats, this.settings.minClip);
    people.forEach((p, i) => { p.id = `p${++this.seq}`; p.stats = stats[i]; p.suggested = sug[i]; p.selected = sug[i]; p.name = p.known?.name || ''; });
    for (const k of picks) {
      let best = null, bs = 0.6;
      for (const p of people) for (const a of p.embs.slice(0, 4)) for (const b of k.embs) { const s = cosine(a, b); if (s > bs) { bs = s; best = p; } }
      if (best) { best.name = k.name || best.name; best.selected = k.selected; best.touched = true; }
    }
    // Passers-by seen for an instant only add noise to the choice.
    this.people = people.filter((p) => p.selected || p.known || p.stats.seconds >= 1).sort((a, b) => (b.selected - a.selected) || (b.stats.score - a.stats.score)).slice(0, 120);
    this.peopleChanged();
  }
  setPerson(id, patch) {
    const p = this.people.find((x) => x.id === id);
    if (!p || this.busy()) return;
    if ('selected' in patch) p.selected = Boolean(patch.selected);
    if ('name' in patch) { p.name = String(patch.name).slice(0, 80).trim(); if (p.name && !('selected' in patch)) p.selected = true; }
    p.touched = true;
    this.peopleChanged();
  }

  // ---------- planning ----------
  /** Cards with the same name are the same person: the user merges faces simply by naming them alike. */
  identities() {
    const byName = new Map(), idOf = new Map(), groups = new Map();
    for (const p of this.people.filter((x) => x.selected)) {
      const key = p.name.toLowerCase(), id = key && byName.has(key) ? byName.get(key) : p.id;
      if (key) byName.set(key, id);
      idOf.set(p.id, id);
      const g = groups.get(id) || { id, name: p.name, embs: [] };
      g.embs.push(...p.embs.slice(0, 8)); groups.set(id, g);
    }
    const owner = new Map();
    for (const p of this.people) for (const it of p.items) owner.set(`${it.shot}:${it.track}`, idOf.get(p.id) || p.id);
    return { groups, owner };
  }
  planAll() {
    const st = this.settings, { groups, owner } = this.identities(), wanted = new Set(groups.keys()), out = [];
    for (const s of this.shots.filter((x) => x.analysis && x.info)) {
      const info = this.infoOf(s), geo = geometry(info.width, info.height), fps = info.captureFps || info.fps;
      const slomo = st.slomo ? slomoSpeed(fps, st.slomoPercent / 100, st.slomoMode) : null;
      const profile = this.profileOf(s);
      const copy = st.lossless && st.horizontal && canCopy(info, geo, slomo, st.codec, profile);
      const clips = plan(info, s.analysis, (t) => owner.get(`${s.id}:${t}`), wanted, { minClip: st.minClip, maxClip: st.maxClip, minFace: st.minFace / 100, grid: copy ? s.analysis.keyframes : null });
      out.push({ shot: s, info, geo, slomo, profile, copy, clips });
    }
    return { plans: out, groups };
  }
  profileOf(s) {
    const p = s.profileOverride || this.settings.profile;
    return p === 'auto' ? s.info.colorProfile : p;
  }
  versions(slomo) {
    const st = this.settings, v = [];
    for (const [o, on] of [['H', st.horizontal], ['V', st.vertical]]) if (on) { if (st.normal) v.push({ orientation: o, slomo: false }); if (st.slomo && slomo) v.push({ orientation: o, slomo: true }); }
    return v;
  }
  /** What "Crea le clip" would do right now. */
  preview() {
    const { plans } = this.planAll();
    let clips = 0, files = 0, seconds = 0, bytes = 0, work = 0;
    for (const p of plans) for (const c of p.clips) {
      clips++; const e = expected({ clip: c, info: p.info, slomo: p.slomo });
      seconds += (c.endFrame - c.startFrame) / p.info.fps;
      for (const v of this.versions(p.slomo)) {
        const fr = v.slomo ? e.slomo : e.normal, area = v.orientation === 'H' ? 1 : (p.geo.V.out.w * p.geo.V.out.h) / (p.geo.H.out.w * p.geo.H.out.h);
        const free = p.copy && c.onGrid && v.slomo && v.orientation === 'H';
        files++; bytes += free ? p.info.size * (c.endFrame - c.startFrame) / Math.max(1, p.info.frames) : (fr / 30) * encoders.MBPS[this.settings.quality] * area * 125000 * (this.settings.codec === 'prores' ? 7 : 1);
        if (!free) work += fr * area * (p.geo.H.out.w * p.geo.H.out.h) / 8294400;
      }
    }
    const footage = plans.reduce((a, p) => a + p.info.duration, 0);
    return { clips, files, seconds, bytes, footage, eta: this.engineInfo ? work / this.engineInfo.fps * 1.25 : null };
  }

  // ---------- rendering ----------
  async render() {
    if (this.busy()) return;
    const st = this.settings;
    if (!st.outputDir) throw new Error('Scegli la cartella dove salvare le clip.');
    if (!st.horizontal && !st.vertical) throw new Error('Attiva almeno un formato: orizzontale o verticale.');
    if (!st.normal && !st.slomo) throw new Error('Attiva almeno una velocità: normale o slow motion.');
    if (!this.people.some((p) => p.selected)) throw new Error('Scegli almeno un volto.');
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.phase = 'rendering'; this.clips = []; this.progress = progressOf(0, 0, Date.now(), 'Preparo le clip'); this.changed(true);
    try { await this.renderAll(st, signal); } catch (e) {
      if (e.diskFull) e.message = 'Disco pieno. Libera spazio o scegli un’altra cartella e premi di nuovo “Crea le clip”: riparto da dove ero rimasto.';
      return this.stopped(e, 'review');
    }
  }

  async renderAll(st, signal) {
    const { plans, groups } = this.planAll();
    const queue = [];
    for (const p of plans) {
      p.shot.planned = p.clips.length; p.shot.clipsDone = 0; p.shot.bad = 0; p.shot.note = null;
      if (!p.clips.length) { p.shot.status = 'done'; p.shot.note = p.shot.analysis.tracks.length ? 'Nessun momento utile con i volti scelti' : 'Nessun volto trovato'; continue; }
      if (st.slomo && !p.slomo) p.shot.note = `Girato a ${fmt(p.info.fps)} fps: slow motion non possibile`;
      else if (p.slomo && Math.abs(p.slomo.speed - st.slomoPercent / 100) > 0.01) p.shot.note = `Girato a ${fmt(p.info.captureFps || p.info.fps)} fps: slow motion al ${Math.round(p.slomo.speed * 100)}% per restare fluida`;
      p.shot.status = 'queued'; p.shot.progress = 0;
      for (const c of p.clips) queue.push({ ...p, clip: c });
    }
    if (!queue.length) throw new Error(`Con i volti scelti non c’è nessun momento continuo di almeno ${st.minClip} secondi. Scegli altri volti o riduci la durata minima nelle impostazioni.`);

    for (const g of groups.values()) if (g.name && st.remember) { const p = this.people.find((x) => x.selected && x.name.toLowerCase() === g.name.toLowerCase()); this.book.learn(g.name, g.embs, p?.thumb); }

    const list = await this.prepare();
    const pre = this.preview();
    await fs.promises.mkdir(st.outputDir, { recursive: true }).catch((e) => { throw new Error(`Non posso scrivere nella cartella scelta (${e.message}).`); });
    const dir = await this.batchFolder(st, queue);
    const free = await fs.promises.statfs(st.outputDir).then((f) => f.bavail * f.bsize, () => Infinity);
    const already = await dirSize(dir);
    if (free < (pre.bytes - already) * 0.7) throw new Error(`Spazio insufficiente: servono circa ${gb(pre.bytes - already)}, liberi ${gb(free)}. Scegli un altro disco o una qualità più leggera.`);
    this.batch = { dir }; this.saveSession(); this.flushSession();

    const luts = new Map();
    for (const p of new Set(queue.map((q) => q.profile))) {
      if (p === 'custom') {
        if (!st.lutFile || !fs.existsSync(st.lutFile)) throw new Error('Hai scelto “LUT personale” ma il file .cube non è stato indicato o non esiste più.');
        const f = path.join(this.dir, 'lut', `custom-${crypto.createHash('sha1').update(fs.readFileSync(st.lutFile)).digest('hex').slice(0, 10)}.cube`);
        fs.copyFileSync(st.lutFile, f); luts.set(p, f);
      } else if (color.needsLut(p)) luts.set(p, color.ensureLut(p, path.join(this.dir, 'lut')));
    }

    const engine = await this.faces(), names = naming.uniqueShotNames(this.shots.map((s) => s.path));
    const counters = new Map(), rows = [], t0 = Date.now();
    const weight = (q) => (q.clip.endFrame - q.clip.startFrame) / q.info.fps;
    const total = queue.reduce((a, q) => a + weight(q), 0);
    let done = 0, skipped = 0, failed = 0, slotLimit = list[0].hardware ? (os.cpus().length >= 10 ? 3 : 2) : 1, fast = false;
    const live = new Map();
    const tick = () => {
      const now = done + [...live.entries()].reduce((a, [q, p]) => a + weight(q) * p, 0);
      this.progress = progressOf(now / total, (now - skipped) / Math.max(1e-6, total - skipped), t0, 'Creo le clip');
      // Falling behind real time: trade a little compression efficiency for speed.
      if (!fast && now - skipped > total * 0.04 && this.progress.eta !== null && this.progress.elapsed + this.progress.eta > pre.footage) { fast = true; this.log('più lento del girato: passo ai preset veloci'); }
      this.changed();
    };

    // Subject tracking runs one clip at a time, a few clips ahead of the encoders.
    let started = 0, wakeUp = null;
    const ready = queue.map(() => { const d = {}; d.promise = new Promise((r, j) => { d.resolve = r; d.reject = j; }); d.promise.catch(() => {}); return d; });
    const tracker = (async () => {
      for (let i = 0; i < queue.length; i++) {
        while (i > started + 3 && !signal.aborted) await new Promise((r) => { wakeUp = r; });
        const q = queue[i];
        try {
          if (signal.aborted) throw Object.assign(new Error('annullato'), { name: 'CancelledError' });
          if (q.shot.status === 'error') { ready[i].resolve(null); continue; }
          let points = [];
          const { hwaccel } = await encoders.pickDecoder(q.info, this.log);
          q.hwaccel = hwaccel;
          const index = (counters.get(q.shot.id) || 0) + 1;
          counters.set(q.shot.id, index);
          const people = q.clip.people.map((id) => groups.get(id)?.name).filter(Boolean);
          q.people = people;
          q.outputs = this.versions(q.slomo).map((v) => ({ ...v, file: path.join(dir, v.orientation === 'H' ? 'Orizzontali' : 'Verticali', naming.clipName({ shot: names.get(q.shot.path), index, people, orientation: v.orientation, slomo: v.slomo, ext: encoders.CODECS[st.codec].ext })) }));
          q.pending = q.outputs.filter((o) => !fs.existsSync(o.file));
          const moves = q.pending.some((o) => { const c = q.geo[o.orientation].crop; return q.info.width - c.w > 1 || q.info.height - c.h > 1; });
          if (moves) {
            const targets = q.clip.people.map((id) => groups.get(id)).filter(Boolean);
            points = await refine(q.info, q.clip, targets, engine, { hwaccel, signal }).catch((e) => { if (e.name === 'CancelledError') throw e; this.log(`inquadratura: ${e.message}`); return []; });
            if (points.filter((p) => p.hits.length).length < Math.max(3, points.length * 0.1)) points = this.coarsePoints(q);
          }
          q.points = points;
          ready[i].resolve(q);
        } catch (e) { ready[i].reject(e); if (e.name === 'CancelledError') { for (const r of ready.slice(i + 1)) r.reject(e); return; } }
      }
    })();
    signal.addEventListener('abort', () => wakeUp?.(), { once: true });

    const one = async (i) => {
      const q = await ready[i].promise;
      started = Math.max(started, i + 1); wakeUp?.();
      const s = queue[i].shot, w = weight(queue[i]);
      if (!q) { failed++; done += w; return; }
      s.status = 'rendering'; live.set(q, 0); tick();
      const k = 1 / workScale(q), W = q.info.width, H = q.info.height;
      const meta = this.metadata(q, st);
      for (const o of q.outputs) o.meta = { title: meta.headline, description: meta.caption, comment: meta.caption, artist: st.photographer, copyright: st.photographer ? `${st.photographer}/Getty Images` : '', keywords: getty.buildKeywords({ people: q.people, event: st.event, city: st.city, country: st.country, orientation: o.orientation, slomo: o.slomo }).join(', '), creation_time: q.info.created };
      let notes = [];
      try {
        if (q.pending.length) {
          for (const o of q.pending) await fs.promises.mkdir(path.dirname(o.file), { recursive: true });
          const job = { info: q.info, clip: q.clip, geo: q.geo, slomo: q.slomo, profile: q.profile, lut: luts.get(q.profile), quality: st.quality, audio: st.audio, copy: q.copy && q.clip.onGrid, outputs: q.pending, pathH: follow(q.points, k, q.geo.H.crop, W, H), pathV: follow(q.points, k, q.geo.V.crop, W, H) };
          ({ notes } = await renderClip(job, { encoders: list, hwaccel: q.hwaccel, fast, signal, log: this.log, scratch: path.join(this.dir, 'tmp'), onProgress: (p) => { live.set(q, p); s.progress = ((s.clipsDone || 0) + p) / s.planned; tick(); } }));
        } else skipped += w;
        s.clipsDone = (s.clipsDone || 0) + 1; s.progress = s.clipsDone / s.planned;
        this.clips.push({ id: `${s.id}-${q.clip.startFrame}`, shot: path.basename(s.path), people: q.people, start: q.clip.startFrame / q.info.fps, end: q.clip.endFrame / q.info.fps, files: q.outputs.map((o) => ({ file: o.file, name: path.basename(o.file), orientation: o.orientation, slomo: o.slomo })), note: notes[0] || null });
        for (const o of q.outputs) rows.push(this.csvRow(q, o, meta, st));
        await fs.promises.writeFile(path.join(dir, 'didascalie-getty.csv'), getty.buildCsv([...rows].sort((a, b) => a.filename.localeCompare(b.filename)))).catch((e) => this.log(`csv: ${e.message}`));
      } catch (e) {
        if (e.name === 'CancelledError' || e.diskFull) { this.abort.abort(); throw e; }
        failed++; this.log(e.stack + '\n' + (e.stderr || ''));
        if (e.missingInput) { s.status = 'error'; s.error = 'File non più raggiungibile: il disco o la scheda è stato scollegato?'; } else { s.bad = (s.bad || 0) + 1; s.note = `${s.bad} clip non riuscite: ${e.message}`; }
        this.emit('problem', e);
      } finally { live.delete(q); done += w; tick(); }
      if (s.status !== 'error' && !queue.slice(i + 1).some((x) => x.shot === s) && ![...live.keys()].some((x) => x.shot === s)) s.status = 'done';
    };
    await pool(queue.map((_, i) => i), slotLimit, one, signal);
    await tracker;
    for (const p of plans) if (p.shot.status !== 'error') p.shot.status = 'done';
    this.phase = 'done'; this.progress = null; this.lastRun = null;
    const elapsed = (Date.now() - t0) / 1000;
    this.batch = { dir, clips: this.clips.length, files: this.clips.reduce((a, c) => a + c.files.length, 0), failed, elapsed, footage: pre.footage };
    this.log(`finito: ${this.clips.length} clip in ${elapsed.toFixed(0)}s per ${pre.footage.toFixed(0)}s di girato`);
    if (failed) this.notice('error', `${failed} clip non sono state create. Il motivo è indicato accanto a ogni shot.`);
    this.saveSession(); this.flushSession(); this.changed(true);
    this.emit('finished', this.batch);
  }

  /** Reuses the folder of an interrupted identical job; otherwise never touches files already delivered. */
  async batchFolder(st, queue) {
    const pick = ['codec', 'quality', 'horizontal', 'vertical', 'normal', 'slomo', 'slomoPercent', 'slomoMode', 'profile', 'lutFile', 'event', 'date'];
    const sig = crypto.createHash('sha1').update(JSON.stringify([pick.map((k) => st[k]), queue.map((q) => [q.shot.path, q.clip.startFrame, q.clip.endFrame, q.profile, q.info.captureFps, q.clip.people.map((id) => this.people.find((p) => p.id === id)?.name)])])).digest('hex');
    if (this.lastRun?.sig === sig && path.dirname(this.lastRun.dir) === path.resolve(st.outputDir) && fs.existsSync(this.lastRun.dir)) return this.lastRun.dir;
    const day = st.date || String(queue[0].info.created).slice(0, 10), base = [day, naming.sanitize(st.event || 'Clip')].join('_');
    let dir = path.join(path.resolve(st.outputDir), base);
    for (let i = 2; fs.existsSync(dir); i++) dir = path.join(path.resolve(st.outputDir), `${base}_${i}`);
    await fs.promises.mkdir(dir, { recursive: true });
    this.lastRun = { sig, dir };
    return dir;
  }
  coarsePoints(q) {
    const a = q.shot.analysis, { owner } = this.identities(), t0 = q.clip.startFrame / q.info.fps, t1 = q.clip.endFrame / q.info.fps;
    return a.samples.filter((s) => s.t >= t0 - 0.6 && s.t <= t1 + 0.6).map((s) => ({ t: s.t, hits: s.faces.map((f) => ({ ...f, who: owner.get(`${q.shot.id}:${f.track}`) })).filter((f) => q.clip.people.includes(f.who)) }));
  }
  metadata(q, st) {
    const m = { people: q.people, event: st.event, city: st.city, country: st.country, date: st.date || String(q.info.created).slice(0, 10), photographer: st.photographer };
    return { ...m, caption: getty.buildCaption(m), headline: getty.buildHeadline(m) };
  }
  csvRow(q, o, m, st) {
    const g = q.geo[o.orientation].out, e = expected({ clip: q.clip, info: q.info, slomo: q.slomo });
    return { filename: path.basename(o.file), headline: m.headline, caption: m.caption, keywords: getty.buildKeywords({ people: q.people, event: st.event, city: st.city, country: st.country, orientation: o.orientation, slomo: o.slomo }), people: q.people, event: st.event, city: st.city, country: st.country, dateCreated: m.date, credit: st.photographer ? `${st.photographer}/Getty Images` : '', orientation: o.orientation === 'H' ? 'Horizontal' : 'Vertical', speed: o.slomo ? `Slow motion ${Math.round(q.slomo.speed * 100)}%` : 'Real time', resolution: `${g.w}x${g.h}`, frameRate: '30', duration: ((o.slomo ? e.slomo : e.normal) / 30).toFixed(2), sourceShot: path.basename(q.shot.path), sourceIn: (q.clip.startFrame / q.info.fps).toFixed(3), sourceOut: (q.clip.endFrame / q.info.fps).toFixed(3), camera: q.info.camera };
  }

  // ---------- address book ----------
  bookList() { return this.book.list(); }
  bookRemove(id) { this.book.remove(id); return this.book.list(); }
  bookRename(id, name) { this.book.rename(id, name); return this.book.list(); }
  async bookImport(paths) {
    const files = [];
    for (const p of paths) { const st = await fs.promises.stat(p); if (st.isDirectory()) files.push(...(await fs.promises.readdir(p)).filter((f) => !f.startsWith('.')).map((f) => path.join(p, f))); else files.push(p); }
    const res = await this.book.importPhotos(files, await this.faces());
    if (this.people.length && !this.busy()) this.regroup();
    return { ...res, list: this.book.list() };
  }
}

// ---------- helpers ----------
const workScale = (q) => q.shot.analysis.work.w / q.info.width;
const bound = (v, a, b, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
const fmt = (f) => String(+f.toFixed(2)).replace('.', ',');
const gb = (b) => `${(Math.max(0, b) / 1e9).toFixed(1).replace('.', ',')} GB`;
const cacheKey = (i) => crypto.createHash('sha1').update(`${ANALYSIS_VERSION}|${i.path}|${i.size}|${Math.round(i.mtime)}`).digest('hex') + '.json.gz';
function progressOf(value, own, t0, label) {
  const elapsed = (Date.now() - t0) / 1000;
  return { value: Math.min(1, value), label, elapsed, eta: own > 0.015 && elapsed > 4 ? elapsed / own * (1 - own) : null };
}
async function pool(items, n, fn, signal) {
  let i = 0, stop = null;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length && !stop && !signal?.aborted) { const it = items[i++]; try { await fn(it); } catch (e) { if (!stop || stop.name === 'CancelledError') stop = e; } }
  }));
  if (stop) throw stop;
  if (signal?.aborted) throw Object.assign(new Error('annullato'), { name: 'CancelledError' });
}
async function stillFrame(file, t) {
  const bufs = [];
  try { await run('ffmpeg', ['-v', 'error', '-noaccurate_seek', '-ss', Math.max(0, t).toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=240:240:force_original_aspect_ratio=decrease', '-q:v', '5', '-f', 'mjpeg', 'pipe:1'], { stallMs: 30000, onData: (c) => { bufs.push(c); } }); } catch { return null; }
  return bufs.length ? `data:image/jpeg;base64,${Buffer.concat(bufs).toString('base64')}` : null;
}
async function dirSize(dir) {
  let n = 0;
  for (const e of await fs.promises.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) if (e.isFile()) n += (await fs.promises.stat(path.join(e.parentPath, e.name)).catch(() => ({ size: 0 }))).size;
  return n;
}
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } }
function writeJson(f, o) { fs.writeFileSync(`${f}.tmp`, JSON.stringify(o)); fs.renameSync(`${f}.tmp`, f); }

module.exports = { Studio, DEFAULTS };
