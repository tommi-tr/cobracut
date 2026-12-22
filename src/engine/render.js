'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run, CancelledError } = require('./ffmpeg');
const { encoderArgs, pixFmt } = require('./encoders');
const color = require('./color');

const OUT = 30;
const MATRIX = { bt2020nc: 'bt2020', bt2020c: 'bt2020', smpte170m: 'smpte170m', bt470bg: 'smpte170m' };

/** True when the horizontal slow motion can be the original recording, only played slower: no quality loss, no encoding. */
function canCopy(info, geo, slomo, codec, profile) {
  return Boolean(slomo && slomo.smooth && slomo.step === 1 && info.gop.closed && !info.vfr && !info.rotated && info.square && !info.fullRange
    && !color.needsLut(profile) && profile !== 'custom'
    && geo.H.crop.w === info.width && geo.H.crop.h === info.height && geo.H.out.w === info.width && geo.H.out.h === info.height
    && ((codec === 'h264' && info.codec === 'h264' && info.pixFmt === 'yuv420p')
      || (codec === 'hevc' && info.codec === 'hevc' && /^yuv420p(10le)?$/.test(info.pixFmt))));
}

function colourChain(info, job, fmt) {
  const m = MATRIX[info.colorSpace] || 'bt709';
  const tags = 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';
  if (job.lut) {
    // Log curves are defined on raw code values, whatever range flag the camera wrote.
    const range = info.fullRange && ['hlg', 'pq'].includes(job.profile) ? 'pc' : 'tv';
    return `scale=in_color_matrix=${m}:in_range=${range}:out_range=pc,format=gbrp10le,lut3d=file=${path.basename(job.lut)}:interp=tetrahedral,scale=in_range=pc:out_color_matrix=bt709:out_range=tv,format=${fmt},${tags}`;
  }
  const conv = [];
  if (info.fullRange) conv.push('in_range=pc', 'out_range=tv');
  if (m !== 'bt709') conv.push(`in_color_matrix=${m}`, 'out_color_matrix=bt709');
  return `${conv.length ? `scale=${conv.join(':')},` : ''}format=${fmt},${tags}`;
}

const expected = (job) => {
  const n = job.clip.endFrame - job.clip.startFrame, real = n / (job.info.captureFps || job.info.fps);
  return { normal: Math.floor(real * OUT + 0.02), slomo: job.slomo ? (job.slomo.smooth ? Math.floor(n / job.slomo.step) : Math.floor(real / job.slomo.speed * OUT + 0.02)) : 0 };
};

function buildGraph(job, outputs, enc) {
  const { info, geo, clip } = job;
  const slow = info.captureFps ? info.captureFps / info.fps : 1;
  const colour = colourChain(info, job, pixFmt(enc));
  const normal = `setpts=(PTS-STARTPTS)/${slow},fps=${OUT}:round=near`;
  const s = job.slomo;
  const slowly = s && (s.smooth ? `${s.step > 1 ? `select=not(mod(n\\,${s.step})),` : ''}setpts=N/(${OUT}*TB)` : `setpts=(PTS-STARTPTS)/${(slow * s.speed).toFixed(6)},fps=${OUT}:round=near`);
  const lines = [];
  const pre = info.square ? '' : `scale=${info.width}:${info.height},setsar=1,`;
  const has = (o, sl) => outputs.some((x) => x.orientation === o && x.slomo === sl);
  const early = has('H', true); // every frame is needed at full size anyway: convert once
  const wantH = has('H', true) || has('H', false), wantV = has('V', true) || has('V', false);
  const heads = [wantH && '[h0]', wantV && '[v0]'].filter(Boolean);
  lines.push(`[0:${info.index}]${pre}${early ? colour : 'null'},split=${heads.length}${heads.join('')}`);

  const branch = (o, src, prep) => {
    const post = early ? 'null' : colour;
    const both = has(o, true) && has(o, false);
    const L = o.toLowerCase();
    if (both) lines.push(`${src}${prep},split=2[${L}a][${L}b]`, `[${L}a]${normal},${post}[${o}n]`, `[${L}b]${slowly},${post}[${o}s]`);
    else lines.push(`${src}${prep},${has(o, true) ? slowly : normal},${post}[${o}${has(o, true) ? 's' : 'n'}]`);
  };
  const window = (g, pathFn, name) => {
    // ffmpeg 6.0 (the Apple Silicon build) knows the filter as "cv", every other version as "crop@cv".
    const send = (t, k, v) => `${t} crop@${name} ${k} ${v},${name} ${k} ${v}`;
    const full = g.crop.w >= info.width && g.crop.h >= info.height;
    let chain = 'null';
    if (!full) {
      const n = clip.endFrame - clip.startFrame, t0 = clip.startFrame / info.fps, cmds = [];
      let lx = null, ly = null, first = null;
      for (let i = 0; i < n; i++) {
        const p = pathFn(t0 + i / info.fps), x = Math.round(p.x / 2) * 2, y = Math.round(p.y / 2) * 2;
        first ??= { x, y };
        const t = Math.max(0, (i - 0.2) / info.fps).toFixed(5);
        if (lx !== null && x !== lx) cmds.push(send(t, 'x', x));
        if (ly !== null && y !== ly) cmds.push(send(t, 'y', y));
        lx = x; ly = y;
      }
      chain = `${cmds.length ? `sendcmd=c='${cmds.join(';')}',` : ''}crop@${name}=w=${g.crop.w}:h=${g.crop.h}:x=${first.x}:y=${first.y}`;
    }
    if (g.out.w !== g.crop.w || g.out.h !== g.crop.h) chain += `,scale=${g.out.w}:${g.out.h}:flags=bicubic,setsar=1`;
    return chain;
  };
  if (wantH) branch('H', '[h0]', window(geo.H, job.pathH, 'ch'));
  if (wantV) branch('V', '[v0]', window(geo.V, job.pathV, 'cv'));
  return lines.join(';\n');
}

function metaArgs(meta) {
  const a = [];
  for (const [k, v] of Object.entries(meta || {})) if (v) a.push('-metadata', `${k}=${v}`);
  return a;
}

const tmpName = (file) => path.join(path.dirname(file), `.${path.basename(file)}.part`);

async function encode(job, outputs, { encoder, hwaccel, fast, audio, scratch }, { signal, onProgress }) {
  const { info, clip } = job, exp = expected(job), ext = path.extname(outputs[0].file).slice(1);
  const n = clip.endFrame - clip.startFrame;
  const graph = path.join(scratch, `graph-${process.pid}-${Math.random().toString(36).slice(2)}.txt`);
  await fs.promises.writeFile(graph, buildGraph(job, outputs, encoder));
  const args = ['-hide_banner', '-nostats', '-v', 'error', '-y', '-progress', 'pipe:1'];
  if (hwaccel) args.push('-hwaccel', hwaccel);
  // Start and stop a fraction of a frame early, so rounding can never pick a neighbouring frame.
  const ss = (clip.startFrame - 0.3) / info.fps;
  if (ss > 0) args.push('-ss', ss.toFixed(6));
  args.push('-t', (n / info.fps).toFixed(6), '-i', info.path, '-filter_complex_script', graph);
  for (const o of outputs) {
    args.push('-map', `[${o.orientation}${o.slomo ? 's' : 'n'}]`);
    if (!o.slomo && audio) args.push('-map', `0:${info.audio.index}`, '-ac', '2', '-ar', '48000', ...(ext === 'mov' ? ['-c:a', 'pcm_s24le'] : ['-c:a', 'aac', '-b:a', '320k']));
    const count = o.slomo ? exp.slomo : exp.normal;
    args.push(...encoderArgs(encoder, job.geo[o.orientation].out.w, job.geo[o.orientation].out.h, job.quality, fast), '-r', String(OUT), '-frames:v', String(count),
      ...(!o.slomo && audio ? ['-t', (count / OUT).toFixed(6)] : []),
      '-map_metadata', '-1', '-map_chapters', '-1', ...metaArgs(o.meta), '-video_track_timescale', '30000', '-f', ext === 'mov' ? 'mov' : 'mp4', tmpName(o.file));
  }
  const total = Math.max(...outputs.map((o) => (o.slomo ? exp.slomo : exp.normal))) / OUT;
  try { await run('ffmpeg', args, { signal, cwd: job.lut ? path.dirname(job.lut) : undefined, stallMs: 180000, onProgress: (t) => onProgress?.(Math.min(1, t / total)) }); }
  finally { fs.promises.unlink(graph).catch(() => {}); }
  for (const o of outputs) await verify(tmpName(o.file), o.slomo ? exp.slomo : exp.normal, job.geo[o.orientation].out);
}

/** A lossless cut is only legal exactly on a keyframe. */
async function isKeyframe(info, frame) {
  const t = frame / info.fps, half = 0.5 / info.fps;
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', String(info.index), '-read_intervals', `${(t + half / 2).toFixed(6)}%+#3`, '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', info.path], { stallMs: 60000 });
  return stdout.split(/\r?\n/).some((l) => { const [p, f] = l.split(','); return /K/.test(f || '') && Math.abs(Number(p) - t) < half; });
}

async function copySlomo(job, o, { signal }) {
  const { info, clip } = job, n = clip.endFrame - clip.startFrame, F = info.fps;
  if (!await isKeyframe(info, clip.startFrame) || (clip.endFrame < info.frames && !await isKeyframe(info, clip.endFrame))) throw new Error('il taglio non cade su un keyframe');
  const ss = (clip.startFrame + 0.3) / F;
  await run('ffmpeg', ['-hide_banner', '-nostats', '-v', 'error', '-y', '-ss', ss.toFixed(6), '-i', info.path, '-map', `0:${info.index}`, '-an', '-dn', '-frames:v', String(n), '-c', 'copy',
    '-bsf:v', `setts=pts=round((PTS-STARTPTS)*TB*${F})*1000:dts=round((DTS-STARTDTS)*TB*${F})*1000:duration=1000:time_base=1/30000`,
    '-video_track_timescale', '30000', ...(info.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []), '-map_metadata', '-1', '-map_chapters', '-1', ...metaArgs(o.meta), '-f', 'mp4', tmpName(o.file)], { signal, stallMs: 60000 });
  await verify(tmpName(o.file), n, job.geo.H.out, true);
}

async function verify(file, frames, size, decode = false) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames,avg_frame_rate,duration', '-of', 'json', file], { stallMs: 60000 });
  const s = JSON.parse(stdout).streams?.[0];
  if (!s || s.width !== size.w || s.height !== size.h) throw new Error('Il file creato ha dimensioni inattese');
  if (Math.abs(Number(s.nb_frames) - frames) > (decode ? 0 : 2)) throw new Error(`Il file creato è incompleto (${s.nb_frames} fotogrammi su ${frames})`);
  if (decode) {
    const { stderr } = await run('ffmpeg', ['-v', 'error', '-t', '0.4', '-i', file, '-an', '-f', 'null', '-'], { stallMs: 60000 });
    if (stderr.trim()) throw new Error('La copia diretta non è pulita');
  }
}

/**
 * Produces every requested version of one clip. Falls back step by step
 * (no lossless copy -> no GPU decoding -> no GPU encoding -> no audio) before giving up.
 */
async function renderClip(job, opts) {
  const { encoders, hwaccel, signal, log = () => {}, onProgress, fast } = opts;
  let todo = job.outputs;
  const done = [], notes = [];
  const commit = async (list) => { for (const o of list) { await fs.promises.rename(tmpName(o.file), o.file); done.push(o); } };
  try {
    const lossless = todo.find((o) => o.orientation === 'H' && o.slomo);
    if (lossless && job.copy) {
      try { await copySlomo(job, lossless, opts); lossless.lossless = true; await commit([lossless]); todo = todo.filter((o) => o !== lossless); }
      catch (e) { if (e.name === 'CancelledError' || e.diskFull || e.missingInput) throw e; log(`copia diretta non riuscita, ricodifico: ${e.message}`); }
    }
    if (todo.length) {
      const hard = encoders[0], soft = encoders.find((e) => !e.hardware) || hard, tries = [];
      if (hwaccel) tries.push({ encoder: hard.name, hwaccel });
      tries.push({ encoder: hard.name, hwaccel: null });
      if (soft !== hard) tries.push({ encoder: soft.name, hwaccel: null });
      const audio = Boolean(job.info.audio) && !job.info.captureFps && job.audio !== false;
      const plans = tries.map((t) => ({ ...t, audio }));
      if (audio) plans.push({ ...tries[tries.length - 1], audio: false });
      let last;
      for (const p of plans) {
        try {
          await encode(job, todo, { ...p, fast, scratch: opts.scratch }, { signal, onProgress });
          await commit(todo); last = null;
          if (audio && !p.audio) notes.push('audio non leggibile: clip senza audio');
          break;
        } catch (e) {
          if (e.name === 'CancelledError' || e.diskFull) throw e;
          last = e; log(`tentativo ${p.encoder}/${p.hwaccel || 'cpu'}${p.audio ? '' : '/muto'} fallito: ${e.message}`);
          if (!fs.existsSync(job.info.path)) { e.missingInput = true; throw e; }
        }
      }
      if (last) throw last;
    }
    return { done, notes };
  } finally {
    await Promise.all(job.outputs.map((o) => fs.promises.rm(tmpName(o.file), { force: true }).catch(() => {})));
  }
}

module.exports = { renderClip, canCopy, expected, buildGraph, tmpName, CancelledError };
