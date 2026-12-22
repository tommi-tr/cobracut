'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { run } = require('./ffmpeg');
const { cosine, thumbnail } = require('./faces');

const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff']);

/** Address book of known faces. Lives only on this computer. */
class Book {
  constructor(file) {
    this.file = file;
    this.people = [];
    try { this.people = JSON.parse(fs.readFileSync(file, 'utf8')).people.map((p) => ({ ...p, embs: p.embs.map((e) => Float32Array.from(e)) })); }
    catch (e) { if (e.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.danneggiata`); } catch { /* keep going empty */ } } }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, people: this.people.map((p) => ({ ...p, embs: p.embs.map((e) => Array.from(e, (x) => +x.toFixed(5))) })) }));
    fs.renameSync(tmp, this.file);
  }

  learn(name, embs, thumb) {
    name = name.trim();
    if (!name || !embs.length) return;
    let p = this.people.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!p) { p = { id: crypto.randomUUID(), name, embs: [], thumb }; this.people.push(p); }
    // Only new looks are worth keeping; near-duplicates add nothing.
    for (const e of embs) if (!p.embs.some((k) => cosine(k, e) > 0.9)) p.embs.push(Float32Array.from(e));
    p.embs = p.embs.slice(-24);
    p.thumb ||= thumb;
    p.updated = new Date().toISOString();
    this.save();
  }

  remove(id) { this.people = this.people.filter((p) => p.id !== id); this.save(); }
  rename(id, name) { const p = this.people.find((x) => x.id === id); if (p && name.trim()) { p.name = name.trim(); this.save(); } }
  list() { return this.people.map(({ id, name, thumb, embs }) => ({ id, name, thumb, photos: embs.length })).sort((a, b) => a.name.localeCompare(b.name, 'it')); }

  /** Photos named after the person: "Monica Bellucci.jpg", "Monica Bellucci 2.jpg". */
  async importPhotos(paths, engine) {
    const res = { added: 0, skipped: [] };
    for (const f of paths) {
      const base = path.basename(f);
      if (!IMAGE.has(path.extname(f).toLowerCase())) { res.skipped.push(`${base}: formato non supportato`); continue; }
      try {
        const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]);
        const [w0, h0] = stdout.trim().split(',').map(Number), k = Math.min(1, 1600 / Math.max(w0, h0));
        const width = Math.max(2, Math.round(w0 * k)), height = Math.max(2, Math.round(h0 * k)), bufs = [];
        await run('ffmpeg', ['-v', 'error', '-noautorotate', '-i', f, '-frames:v', '1', '-vf', `scale=${width}:${height}`, '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1'], { onData: (c) => { bufs.push(c); } });
        const img = { data: Buffer.concat(bufs), width, height }, faces = await engine.detect(img);
        if (!faces.length) { res.skipped.push(`${base}: nessun volto trovato`); continue; }
        if (faces.length > 1 && faces[1].h > faces[0].h * 0.6) { res.skipped.push(`${base}: più persone nella foto, usane una con un volto solo`); continue; }
        await engine.embed(img, faces[0]);
        const name = path.basename(f, path.extname(f)).replace(/[_]+/g, ' ').replace(/[\s-]*\(?\d+\)?$/, '').trim();
        if (!name) { res.skipped.push(`${base}: il nome del file deve essere il nome della persona`); continue; }
        this.learn(name, [faces[0].emb], thumbnail(img, faces[0]));
        res.added++;
      } catch (e) { res.skipped.push(`${base}: ${e.message}`); }
    }
    return res;
  }
}

module.exports = { Book };
