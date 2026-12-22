'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./ffmpeg');

const VIDEO_EXT = new Set(['.mp4', '.mov', '.mxf', '.m4v', '.mts', '.m2ts', '.avi', '.mkv', '.webm']);
const isVideo = (p) => VIDEO_EXT.has(path.extname(p).toLowerCase()) && !path.basename(p).startsWith('.');

const ratio = (s) => { const [a, b] = String(s || '0/0').split('/').map(Number); return b ? a / b : 0; };

/** Cameras advertise 99.98, 119.88...: near-integers are snapped only when they really are the same rate. */
function cleanFps(f) {
  const r = Math.round(f);
  return Math.abs(f - r) < 0.02 ? r : f;
}

/** Reads the camera's own metadata: model, true capture rate (in-camera slow motion) and gamma. */
async function readCameraMeta(file, size) {
  const N = 1 << 20;
  let text = '';
  const fh = await fs.promises.open(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(N, size));
    await fh.read(head, 0, head.length, 0);
    text = head.toString('latin1');
    if (size > N) {
      const tail = Buffer.alloc(Math.min(N * 2, size - N));
      await fh.read(tail, 0, tail.length, size - tail.length);
      text += tail.toString('latin1');
    }
  } finally { await fh.close(); }
  // Sony writes the same XML next to the clip (C0001M01.XML).
  const base = file.slice(0, -path.extname(file).length);
  for (const side of [`${base}M01.XML`, `${base}M01.xml`]) {
    try { text += '\n' + await fs.promises.readFile(side, 'latin1'); break; } catch { /* optional */ }
  }
  return parseCameraMeta(text);
}

function parseCameraMeta(text) {
  const out = { camera: '', captureFps: null, formatFps: null, gamma: null, created: null };
  const pick = (re) => { const m = re.exec(text); return m ? m[1].replace(/[^\x20-\x7e]/g, '').trim() : ''; };
  const sony = pick(/<Device[^>]*modelName="([^"]{2,40})"/);
  if (sony) out.camera = `Sony ${sony}`;
  const fps = (s) => {
    const m = /^([\d.]+)/.exec(s);
    return m ? Number(m[1]) : null;
  };
  out.captureFps = fps(pick(/captureFps="([\d.]+[pi]?)"/));
  out.formatFps = fps(pick(/formatFps="([\d.]+[pi]?)"/));
  out.gamma = pick(/CaptureGammaEquation"\s+value="([^"]+)"/).toLowerCase() || null;
  out.created = pick(/CreationDate\s+value="([^"]+)"/) || null;
  if (!out.camera) {
    out.camera = pick(/(Canon EOS [A-Za-z0-9 ]{1,24})/)
      || (/FUJIFILM/.test(text) ? ('Fujifilm ' + pick(/DIGITAL CAMERA ([A-Z0-9][A-Z0-9 -]{1,12})/)).trim() : '')
      || pick(/(NIKON Z ?[A-Za-z0-9_ ]{1,8})/)
      || (/Panasonic/.test(text) ? ('Panasonic ' + pick(/\b(DC-[A-Z0-9]{2,8})/)).trim() : '');
  }
  return out;
}

const GAMMA = [
  [/s-?log3/, 'slog3'], [/hlg|2100-hlg/, 'hlg'], [/pq|2084/, 'pq'],
];

function detectProfile(meta, stream) {
  if (meta.gamma) for (const [re, id] of GAMMA) if (re.test(meta.gamma)) return id;
  if (stream.color_transfer === 'arib-std-b67') return 'hlg';
  if (stream.color_transfer === 'smpte2084') return 'pq';
  return 'rec709';
}

function friendly(err, file) {
  const s = `${err.stderr || ''} ${err.message}`;
  const name = path.basename(file);
  if (/moov atom not found|Invalid data found/i.test(s)) return new Error(`${name}: file danneggiato o registrazione interrotta. Prova a ricopiarlo dalla scheda.`);
  if (/No such file|ENOENT/i.test(s)) return new Error(`${name}: file non trovato. Il disco o la scheda sono ancora collegati?`);
  if (/Permission denied|EACCES|EPERM|Operation not permitted/i.test(s)) return new Error(`${name}: CobraCut non ha il permesso di leggere questo file.`);
  return new Error(`${name}: impossibile leggere il video (${err.message})`);
}

async function probe(file, { signal } = {}) {
  let stat, json, gop;
  try {
    stat = await fs.promises.stat(file);
    if (!stat.size) throw Object.assign(new Error('moov atom not found'), { stderr: '' });
    const r = await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { signal, stallMs: 60000 });
    json = JSON.parse(r.stdout);
  } catch (e) {
    if (e.name === 'CancelledError') throw e;
    throw friendly(e, file);
  }
  const videos = (json.streams || []).filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && s.width);
  const v = videos.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!v) throw new Error(`${path.basename(file)}: nel file non c'è una traccia video.`);
  const a = json.streams.find((s) => s.codec_type === 'audio' && s.codec_name && s.codec_name !== 'none');

  const avg = ratio(v.avg_frame_rate), real = ratio(v.r_frame_rate);
  const fps = cleanFps(avg > 1 ? avg : real);
  const duration = Number(v.duration) || Number(json.format.duration) || 0;
  if (!(fps > 1) || !(duration > 0)) throw new Error(`${path.basename(file)}: durata o fotogrammi al secondo non leggibili, il file sembra incompleto.`);

  const rot = Math.abs(Number(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0)) % 180;
  const sar = ratio(String(v.sample_aspect_ratio || '1:1').replace(':', '/')) || 1;
  let width = Math.round(v.width * sar), height = v.height;
  if (rot === 90) [width, height] = [height, width];

  const meta = await readCameraMeta(file, stat.size).catch(() => parseCameraMeta(''));
  if (!meta.camera) {
    const t = json.format.tags || {};
    meta.camera = [t['com.apple.quicktime.make'], t['com.apple.quicktime.model']].filter(Boolean).join(' ');
  }
  try { gop = await probeGop(file, v.index, fps, signal); } catch (e) { if (e.name === 'CancelledError') throw e; gop = { interval: 0, closed: false, intra: false, regular: false }; }

  // In-camera slow motion (Sony S&Q, Canon/Fuji HFR): the file plays slower than reality.
  const capture = meta.captureFps && meta.formatFps && meta.captureFps > meta.formatFps * 1.15 ? cleanFps(meta.captureFps) : null;

  return {
    path: file, size: stat.size, mtime: stat.mtimeMs,
    index: v.index, codec: v.codec_name, pixFmt: v.pix_fmt || 'yuv420p', profile: v.profile || '',
    codedWidth: v.width, codedHeight: v.height, width, height, rotated: rot === 90, square: sar === 1,
    fps, vfr: avg > 1 && real > 1 && Math.abs(avg - real) / real > 0.02,
    captureFps: capture, duration, frames: Math.floor(duration * fps + 0.01),
    fullRange: v.color_range === 'pc' || /^yuvj/.test(v.pix_fmt || ''),
    colorProfile: detectProfile(meta, v), colorSpace: v.color_space || 'unknown',
    audio: a ? { index: a.index, codec: a.codec_name, channels: a.channels } : null,
    camera: meta.camera, created: (meta.created || v.tags?.creation_time || json.format.tags?.creation_time || new Date(stat.mtimeMs).toISOString()),
    bitrate: Number(v.bit_rate) || Number(json.format.bit_rate) || 0, gop,
  };
}

async function probeGop(file, index, fps, signal) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', String(index), '-read_intervals', '%+6',
    '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file], { signal, stallMs: 60000 });
  return analyseGop(stdout.trim().split(/\r?\n/).map((l) => { const [t, f] = l.split(','); return { t: Number(t), key: /K/.test(f || '') }; }).filter((p) => Number.isFinite(p.t)), fps);
}

function analyseGop(packets, fps) {
  const keys = packets.filter((p) => p.key).map((p) => p.t);
  if (keys.length < 2) return { interval: 0, closed: false, intra: false, regular: false };
  const gaps = keys.slice(1).map((t, i) => t - keys[i]);
  const interval = Math.max(...gaps);
  let closed = true, key = -Infinity;
  for (const p of packets) { if (p.key) key = p.t; else if (p.t < key) { closed = false; break; } }
  const regular = Math.max(...gaps) - Math.min(...gaps) < 0.5 / fps;
  return { interval, closed, regular, first: keys[0], intra: interval < 1.5 / fps };
}

module.exports = { probe, isVideo, parseCameraMeta, analyseGop, detectProfile, cleanFps };
