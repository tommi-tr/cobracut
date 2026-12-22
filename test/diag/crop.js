const { execFileSync } = require('child_process'); const { bin } = require('../../src/engine/ffmpeg'); const { shot, X264 } = require('../footage'); const os = require('os'), path = require('path'), fs = require('fs');
const { probe } = require('../../src/engine/probe'), { FaceEngine } = require('../../src/engine/faces'), { discover, refine } = require('../../src/engine/analyze'), { follow, geometry } = require('../../src/engine/framing'), { buildGraph } = require('../../src/engine/render');
const ff = (a) => execFileSync(bin('ffmpeg'), a, { maxBuffer: 1e9 });
(async () => {
  console.log(ff(['-version']).toString().split('\n')[0]);
  for (const c of ["1.0 crop@cv x 800", "0.5 crop@cv x 300;1.0 crop@cv x 800", "1.0 crop x 800"]) { try { console.log(c, [...ff(['-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=1280x720:c0=black:c1=white:x0=0:y0=0:x1=1280:y1=0:speed=0.00001:r=10:d=2,format=yuv420p', '-vf', `sendcmd=c='${c}',crop@cv=w=100:h=720:x=0:y=0,format=gray,scale=1:1`, '-f', 'rawvideo', '-'])].join(' ')); } catch (e) { console.log(c, e.message); } }
  const f = path.join(os.tmpdir(), 'd.MOV'); await shot(f, { seconds: 6, size: '1920x1080', layers: [{ img: 'obama.jpg', h: 850, x: '75+t*95', y: 150 }], codec: X264(50) });
  const info = await probe(f), en = await FaceEngine.create('assets/models'), a = await discover(info, en);
  console.log('discover', a.samples.map((s) => `${s.t.toFixed(2)}:${s.faces.map((x) => x.x | 0)}`).join(' '));
  const pts = await refine(info, { startFrame: 0, endFrame: 600 }, [{ id: 'a', embs: [Float32Array.from(a.tracks[0].emb)] }], en);
  console.log('refine', pts.map((p) => `${p.t.toFixed(2)}:${p.hits.map((x) => x.x | 0)}`).join(' '));
  const geo = geometry(1920, 1080), p = follow(pts, 1, geo.V.crop, 1920, 1080); console.log('path', [0, 1, 2, 3, 4, 5, 6].map((t) => p(t).x | 0).join(' '));
  const g = buildGraph({ info, geo, clip: { startFrame: 0, endFrame: 600 }, slomo: null, profile: 'rec709', pathV: p, pathH: p }, [{ orientation: 'V', slomo: false }], 'libx264'); fs.writeFileSync('g.txt', g); console.log(g.slice(0, 300), '...', g.slice(-300));
  const raw = ff(['-v', 'verbose', '-i', f, '-filter_complex_script', 'g.txt', '-map', '[Vn]', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-']); const sz = 608 * 1080 * 3;
  for (let i = 0; i < 180; i += 30) { const [q] = await en.detect({ data: raw.subarray(i * sz, (i + 1) * sz), width: 608, height: 1080 }); console.log(i, q && ((q.x + q.w / 2) / 608).toFixed(2)); }
})();
