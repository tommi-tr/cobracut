'use strict';
const { run } = require('./ffmpeg');
const { iou, cosine, thumbnail } = require('./faces');

const WORK = 1920;

function workSize(info) {
  const k = Math.min(1, WORK / Math.max(info.width, info.height));
  return { w: Math.max(2, Math.round(info.width * k / 2) * 2), h: Math.max(2, Math.round(info.height * k / 2) * 2), k };
}

/** Streams scaled BGR frames to `onFrame({data,width,height}, t)`, t in seconds of file time. */
async function frames(info, { start = 0, duration = null, rate = null, keyframes = false, hwaccel = null, signal }, onFrame) {
  const { w, h } = workSize(info);
  const bytes = w * h * 3;
  const args = ['-hide_banner', '-nostats', '-v', 'info'];
  // Skipping packets in the demuxer avoids reading the whole file, but confuses the decoder on open GOPs.
  if (keyframes) args.push(...(info.gop.closed ? ['-discard:v', 'nokey'] : []), '-skip_frame', 'nokey');
  else {
    if (hwaccel) args.push('-hwaccel', hwaccel);
    else args.push('-skip_loop_filter', 'all');
  }
  if (start > 0) args.push('-ss', start.toFixed(6));
  if (duration) args.push('-t', duration.toFixed(6));
  const vf = [];
  if (rate) vf.push(`fps=${rate}:round=near`);
  vf.push(`scale=${w}:${h}:flags=fast_bilinear`, 'format=bgr24', 'showinfo=checksum=0');
  args.push('-i', info.path, '-map', `0:${info.index}`, '-an', '-sn', '-dn', '-vf', vf.join(','), '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1');

  const times = [];
  let buf = Buffer.allocUnsafe(bytes), fill = 0, n = 0, wake = null;
  const push = async (chunk) => {
    let off = 0;
    while (off < chunk.length) {
      const c = Math.min(bytes - fill, chunk.length - off);
      chunk.copy(buf, fill, off, off + c); fill += c; off += c;
      if (fill === bytes) {
        fill = 0;
        // showinfo travels on stderr: give it a moment to catch up with the pixels.
        if (times.length <= n) await new Promise((r) => { wake = r; setTimeout(r, 500); });
        const t = times[n] ?? (rate ? n / rate : (times[n - 1] ?? 0));
        n++;
        await onFrame({ data: buf, width: w, height: h }, start + t);
      }
    }
  };
  await run('ffmpeg', args, {
    signal, onData: push,
    onStderrLine: (l) => {
      if (!l.includes('Parsed_showinfo')) return /^\s*(Stream|Metadata|Duration|Input|Output|frame=|Press|\s+\w+\s*:)/.test(l);
      const m = /pts_time:\s*([\d.-]+)/.exec(l);
      if (m) { times.push(Number(m[1])); if (wake) { const r = wake; wake = null; r(); } }
      return true;
    },
  });
  return n;
}

const slim = (f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, score: f.score, sharp: f.sharp ?? 0, track: f.track ?? -1 });

/**
 * First pass: who appears in the shot, when and how prominently.
 * Camera files have a keyframe every 0.5-1 s, so reading only those costs ~1% of a full decode.
 */
async function discover(info, engine, { hwaccel, signal, onProgress } = {}) {
  const useKeys = info.gop.interval > 0 && info.gop.interval <= 1.05 && !info.gop.intra;
  const samples = [], tracks = [];
  let recent = [];
  const each = async (img, t) => {
    const found = (await engine.detect(img)).slice(0, 8);
    for (const f of found.slice(0, 6)) await engine.embed(img, f);
    const faces = found.filter((f) => f.emb);
    assignTracks(faces, t, tracks, recent, img);
    recent = recent.filter((r) => t - r.t < 2.5);
    for (const f of faces) { recent = recent.filter((r) => r.track !== f.track); recent.push({ t, face: f, track: f.track }); }
    samples.push({ t, faces: faces.map(slim) });
    onProgress?.(Math.min(1, t / info.duration));
  };
  const modes = useKeys ? [{ keyframes: true }, { rate: 3, hwaccel }, { rate: 3 }] : [{ rate: 3, hwaccel }, { rate: 3 }];
  let lastErr = null;
  for (const mode of modes) {
    samples.length = 0; tracks.length = 0; recent = [];
    try {
      await frames(info, { ...mode, signal }, each);
      const expected = info.duration / (mode.keyframes ? info.gop.interval : 1 / 3);
      const ordered = samples.every((x, i) => !i || x.t > samples[i - 1].t);
      if (ordered && samples.length >= Math.max(1, Math.floor(expected * (mode.keyframes ? 0.9 : 0.5)))) {
        const { w, h } = workSize(info), g = info.gop;
        // When non-key packets are skipped ffmpeg reports times a few frames off: put them back on the camera's own grid.
        const exact = Boolean(mode.keyframes && g.regular);
        if (exact) for (const s of samples) { const k = Math.round(s.t / g.interval) * g.interval; if (Math.abs(k - s.t) < 6 / info.fps) s.t = k; }
        return { work: { w, h }, keyframes: exact ? samples.map((s) => s.t) : null, step: mode.keyframes ? info.gop.interval : 1 / 3, samples, tracks: tracks.map(finishTrack) };
      }
      lastErr = new Error('Il video non è leggibile per intero');
    } catch (e) {
      if (e.name === 'CancelledError') throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}

function assignTracks(faces, t, tracks, recent, img) {
  const pairs = [];
  faces.forEach((f, i) => recent.forEach((r, j) => {
    const sim = cosine(f.emb, r.face.emb), near = iou(f, r.face);
    const d = Math.hypot(f.x + f.w / 2 - r.face.x - r.face.w / 2, f.y + f.h / 2 - r.face.y - r.face.h / 2) / Math.max(f.h, r.face.h);
    if (sim > 0.45 || (sim > 0.25 && (near > 0.15 || d < 1.2))) pairs.push({ i, j, s: sim + near * 0.5 - d * 0.02 });
  }));
  pairs.sort((a, b) => b.s - a.s);
  const uf = new Set(), ur = new Set();
  for (const p of pairs) {
    if (uf.has(p.i) || ur.has(p.j)) continue;
    uf.add(p.i); ur.add(p.j);
    faces[p.i].track = recent[p.j].track;
  }
  for (const f of faces) {
    if (f.track === undefined) { f.track = tracks.length; tracks.push({ sum: new Float32Array(128), n: 0, best: 0, weight: 0, thumb: null, t0: t }); }
    const tr = tracks[f.track];
    const frontal = frontality(f), q = f.score * frontal * Math.min(1, f.h / 110) * Math.min(1, 0.3 + f.sharp * 2);
    for (let i = 0; i < 128; i++) tr.sum[i] += f.emb[i] * q;
    tr.n++; tr.weight += q; tr.t1 = t;
    if (q > tr.best * 1.08) { tr.best = q; tr.thumb = thumbnail(img, f); }
  }
}

/** 1 = looking at the camera, 0 = profile. */
function frontality(f) {
  const [rx, , lx, , nx] = f.pts;
  const a = Math.abs(nx - rx), b = Math.abs(lx - nx);
  return Math.max(0.15, Math.min(a, b) / (Math.max(a, b) || 1));
}

function finishTrack(t) {
  let n = 0;
  for (const x of t.sum) n += x * x;
  n = Math.sqrt(n) || 1;
  return { emb: Array.from(t.sum, (x) => +(x / n).toFixed(5)), n: t.n, weight: t.weight, best: t.best, thumb: t.thumb, t0: t.t0, t1: t.t1 };
}

/** Second pass on a chosen clip: dense position of the wanted people, used to frame the vertical version. */
async function refine(info, clip, targets, engine, { hwaccel, signal } = {}) {
  const start = clip.startFrame / info.fps, duration = (clip.endFrame - clip.startFrame) / info.fps;
  const speed = info.captureFps ? info.captureFps / info.fps : 1;
  const rate = Math.min(info.fps, +(4 / speed).toFixed(4));
  const attempt = async (hw) => {
    const out = [];
    let prev = [];
    await frames(info, { start: Math.max(0, start), duration, rate, hwaccel: hw, signal }, async (img, t) => {
      const faces = (await engine.detect(img)).slice(0, 6);
      const hits = [];
      for (const f of faces) {
        const near = prev.filter((p) => iou(p, f) > 0.3), rivals = faces.filter((o) => o !== f && prev.some((p) => iou(p, o) > 0.05));
        if (near.length === 1 && !rivals.length) { f.who = near[0].who; engine.measure(img, f); hits.push(f); continue; }
        await engine.embed(img, f);
        let best = null, sim = 0.34;
        for (const tg of targets) for (const e of tg.embs) { const s = cosine(f.emb, e); if (s > sim) { sim = s; best = tg.id; } }
        if (best !== null) { f.who = best; hits.push(f); }
      }
      prev = hits;
      out.push({ t, hits: hits.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, who: f.who, sharp: f.sharp })) });
    });
    return out;
  };
  try { return await attempt(hwaccel); } catch (e) {
    if (e.name === 'CancelledError' || !hwaccel) throw e;
    return attempt(null);
  }
}

module.exports = { discover, refine, workSize, frames };
