'use strict';
const os = require('node:os');
const { run } = require('./ffmpeg');

const CODECS = {
  h264: { label: 'H.264', ext: 'mp4', candidates: { darwin: ['h264_videotoolbox', 'libx264'], win32: ['h264_nvenc', 'h264_qsv', 'h264_amf', 'libx264'], linux: ['h264_nvenc', 'libx264'] } },
  hevc: { label: 'HEVC 10 bit', ext: 'mp4', candidates: { darwin: ['hevc_videotoolbox', 'libx265'], win32: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'libx265'], linux: ['hevc_nvenc', 'libx265'] } },
  prores: { label: 'ProRes 422 HQ', ext: 'mov', candidates: { darwin: ['prores_videotoolbox', 'prores_ks'], win32: ['prores_ks'], linux: ['prores_ks'] } },
};
const MBPS = { massima: 100, alta: 60, leggera: 35 };
const isHardware = (e) => /_(videotoolbox|nvenc|qsv|amf)$/.test(e);

function pixFmt(enc) {
  if (enc === 'prores_videotoolbox') return 'p210le';
  if (enc === 'prores_ks') return 'yuv422p10le';
  if (enc === 'libx265') return 'yuv420p10le';
  if (/^hevc_/.test(enc)) return 'p010le';
  return enc === 'libx264' ? 'yuv420p' : 'nv12';
}

function encoderArgs(enc, w, h, quality = 'massima', fast = false) {
  const area = (w * h) / (3840 * 2160);
  const hevc = /265|hevc/.test(enc);
  const m = Math.max(8, MBPS[quality] * Math.pow(area, 0.9) * (hevc ? 0.7 : 1));
  const b = `${Math.round(m * 1000)}k`, max = `${Math.round(m * 1300)}k`, buf = `${Math.round(m * 2000)}k`;
  const a = ['-c:v', enc];
  switch (enc) {
    case 'h264_videotoolbox': a.push('-profile:v', 'high', '-b:v', b, '-g', '30'); break;
    case 'hevc_videotoolbox': a.push('-profile:v', 'main10', '-b:v', b, '-g', '30'); break;
    case 'prores_videotoolbox': a.push('-profile:v', 'hq'); break;
    case 'h264_nvenc': case 'hevc_nvenc':
      a.push('-preset', fast ? 'p2' : 'p4', '-tune', 'hq', '-rc', 'vbr', '-profile:v', hevc ? 'main10' : 'high', '-b:v', b, '-maxrate', max, '-bufsize', buf, '-g', '30'); break;
    case 'h264_qsv': case 'hevc_qsv':
      a.push('-preset', fast ? 'veryfast' : 'medium', '-profile:v', hevc ? 'main10' : 'high', '-b:v', b, '-maxrate', max, '-bufsize', buf, '-g', '30'); break;
    case 'h264_amf': case 'hevc_amf':
      a.push('-usage', 'transcoding', '-quality', fast ? 'speed' : 'balanced', '-rc', 'vbr_peak', '-b:v', b, '-maxrate', max, '-bufsize', buf, '-g', '30'); break;
    case 'libx264':
      a.push('-preset', fast ? 'ultrafast' : 'veryfast', '-profile:v', 'high', '-crf', quality === 'massima' ? '16' : quality === 'alta' ? '19' : '22', '-maxrate', max, '-bufsize', buf, '-g', '30', '-bf', fast ? '0' : '2'); break;
    case 'libx265':
      a.push('-preset', fast ? 'ultrafast' : 'superfast', '-crf', quality === 'massima' ? '17' : quality === 'alta' ? '20' : '23', '-maxrate', max, '-bufsize', buf, '-g', '30', '-x265-params', 'log-level=error'); break;
    case 'prores_ks': a.push('-profile:v', 'hq', '-vendor', 'apl0'); break;
  }
  if (hevc) a.push('-tag:v', 'hvc1');
  return [...a, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
}

/** Really encodes a few 4K frames: drivers often list encoders that then refuse to start. */
async function bench(enc, w, h, frames) {
  const t = Date.now();
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${w}x${h}:r=30,trim=end_frame=4,loop=loop=-1:size=4,format=${pixFmt(enc)}`,
    '-frames:v', String(frames), ...encoderArgs(enc, w, h), '-f', 'null', '-'], { stallMs: 25000 });
  return frames / ((Date.now() - t) / 1000);
}

const cache = new Map();
/** Returns the usable encoders for a codec, best first: [{name, hardware, fps}]. */
async function pick(codec, log = () => {}) {
  if (cache.has(codec)) return cache.get(codec);
  const list = CODECS[codec].candidates[process.platform] || CODECS[codec].candidates.linux;
  const ok = [];
  for (const name of list) {
    if (ok.length && isHardware(name)) continue; // the first working GPU is enough
    try {
      const fps = await bench(name, 3840, 2160, isHardware(name) ? 60 : 24);
      if (isHardware(name)) await bench(name, 1216, 2160, 8);
      ok.push({ name, hardware: isHardware(name), fps });
      log(`encoder ${name}: ${fps.toFixed(0)} fps 4K`);
    } catch (e) { log(`encoder ${name} non disponibile: ${e.message}`); }
  }
  if (!ok.length) throw new Error('Nessun codificatore video funziona su questo computer.');
  cache.set(codec, ok);
  return ok;
}

const decodeCache = new Map();
/** Fastest decoder for this kind of footage on this machine. */
async function pickDecoder(info, log = () => {}) {
  const key = [info.codec, info.pixFmt, info.codedWidth, Math.round(info.bitrate / 5e7)].join('/');
  if (decodeCache.has(key)) return decodeCache.get(key);
  const options = [null, ...({ darwin: ['videotoolbox'], win32: ['cuda', 'd3d11va'], linux: ['cuda'] }[process.platform] || [])];
  const n = Math.min(100, Math.max(10, Math.floor(info.frames * 0.8)));
  let best = { hwaccel: null, fps: 1 };
  for (const hw of options) {
    try {
      const t = Date.now();
      const { stderr } = await run('ffmpeg', ['-v', 'warning', ...(hw ? ['-hwaccel', hw] : []), '-i', info.path, '-map', `0:${info.index}`, '-frames:v', String(n), '-f', 'null', '-'], { stallMs: 30000 });
      if (hw && /Failed setup|not supported|No device|Device creation failed|unavailable/i.test(stderr)) continue;
      const fps = n / ((Date.now() - t) / 1000);
      log(`decoder ${hw || 'cpu'} ${key}: ${fps.toFixed(0)} fps`);
      // On equal speed the GPU wins: it leaves the CPU free for the faces.
      if (fps * (hw ? 1.35 : 1) > best.fps) best = { hwaccel: hw, fps };
    } catch (e) { log(`decoder ${hw || 'cpu'} ${key}: ${e.message}`); }
  }
  decodeCache.set(key, best);
  return best;
}

const threads = () => Math.max(2, os.cpus().length);
module.exports = { CODECS, pick, pickDecoder, encoderArgs, pixFmt, isHardware, MBPS, threads };
