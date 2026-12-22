'use strict';
// Downloads pinned ffmpeg/ffprobe builds into vendor/bin (or vendor/<platform>-<arch>).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const TAG = 'b6.1.1', BASE = `https://github.com/eugeneware/ffmpeg-static/releases/download/${TAG}`;
const SUMS = require('./ffmpeg-sums.json');

async function get(url) {
  for (let i = 1; ; i++) {
    try { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); }
    catch (e) { if (i === 4) throw new Error(`${url}: ${e.message}`); await new Promise((r) => setTimeout(r, 2000 * 2 ** i)); }
  }
}
async function fetchBin(platform, arch) {
  const dir = path.join(__dirname, '../vendor', `${platform}-${arch}`), exe = platform === 'win32' ? '.exe' : '';
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ['ffmpeg', 'ffprobe']) {
    const out = path.join(dir, n + exe), name = `${n}-${platform}-${arch}`;
    if (!fs.existsSync(out)) {
      const gz = await get(`${BASE}/${name}.gz`), sum = crypto.createHash('sha256').update(gz).digest('hex');
      if (SUMS[name] !== sum) throw new Error(`${name}: impronta inattesa ${sum}`);
      fs.writeFileSync(out, zlib.gunzipSync(gz), { mode: 0o755 });
    }
    if (platform === process.platform && arch === process.arch) console.log(execFileSync(out, ['-version']).toString().split('\n')[0]);
  }
  fs.writeFileSync(path.join(dir, 'LICENZA-ffmpeg.txt'), `ffmpeg e ffprobe 6.x, licenza GNU GPL v3 (https://www.gnu.org/licenses/gpl-3.0.html).\nEseguibili: https://github.com/eugeneware/ffmpeg-static/releases/tag/${TAG}\nSorgenti: https://ffmpeg.org/releases/ (versione indicata da "ffmpeg -version")\nCobraCut li usa come programmi separati, non modificati.\n`);
  return dir;
}
(async () => {
  const want = process.argv.slice(2);
  for (const t of want.length ? want : [`${process.platform}-${process.arch}`]) {
    const [p, a] = t.split('-'), dir = await fetchBin(p, a);
    if (p === process.platform && a === process.arch) fs.cpSync(dir, path.join(__dirname, '../vendor/bin'), { recursive: true });
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
