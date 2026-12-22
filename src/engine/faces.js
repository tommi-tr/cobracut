'use strict';
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');

const IN = 640;
const STRIDES = [8, 16, 32];
// Standard 112x112 alignment template (ArcFace/SFace).
const TEMPLATE = [38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041];

class FaceEngine {
  static async create(modelDir) {
    const ort = require('onnxruntime-node');
    const threads = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 3)));
    const opt = { logSeverityLevel: 3, intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all' };
    const e = new FaceEngine();
    e.ort = ort;
    e.det = await ort.InferenceSession.create(path.join(modelDir, 'yunet.onnx'), opt);
    e.rec = await ort.InferenceSession.create(path.join(modelDir, 'sface.onnx'), opt);
    return e;
  }

  /** img: {data: Buffer bgr24, width, height}. Returns faces sorted by size, coordinates in img pixels. */
  async detect(img, minScore = 0.72) {
    const { input, scale } = letterbox(img);
    const out = await this.det.run({ input: new this.ort.Tensor('float32', input, [1, 3, IN, IN]) });
    const cands = [];
    for (const s of STRIDES) {
      const n = IN / s;
      const cls = out[`cls_${s}`].data, obj = out[`obj_${s}`].data, bb = out[`bbox_${s}`].data, kp = out[`kps_${s}`].data;
      for (let r = 0, i = 0; r < n; r++) for (let c = 0; c < n; c++, i++) {
        const score = Math.sqrt(clamp(cls[i], 0, 1) * clamp(obj[i], 0, 1));
        if (score < minScore) continue;
        const cx = (c + bb[i * 4]) * s, cy = (r + bb[i * 4 + 1]) * s, w = Math.exp(bb[i * 4 + 2]) * s, h = Math.exp(bb[i * 4 + 3]) * s;
        const pts = [];
        for (let k = 0; k < 5; k++) pts.push((kp[i * 10 + k * 2] + c) * s / scale, (kp[i * 10 + k * 2 + 1] + r) * s / scale);
        cands.push({ x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, w: w / scale, h: h / scale, score, pts });
      }
    }
    return nms(cands, 0.35).filter((f) => f.h > 12).sort((a, b) => b.h * b.w - a.h * a.w);
  }

  /** Adds `emb` (unit vector) and `sharp` to the face. */
  async embed(img, face) {
    const crop = align(img, face.pts);
    const t = new Float32Array(3 * 112 * 112), n = 112 * 112;
    for (let i = 0; i < n; i++) { t[i] = crop[i * 3 + 2]; t[n + i] = crop[i * 3 + 1]; t[2 * n + i] = crop[i * 3]; }
    const out = await this.rec.run({ data: new this.ort.Tensor('float32', t, [1, 3, 112, 112]) });
    face.emb = normalize(Float32Array.from(out.fc1.data));
    face.sharp = sharpness(crop);
    return face;
  }

  measure(img, face) { face.sharp = sharpness(align(img, face.pts)); return face; }
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function letterbox({ data, width, height }) {
  const scale = Math.min(IN / width, IN / height, 1);
  const w = Math.min(IN, Math.round(width * scale)), h = Math.min(IN, Math.round(height * scale));
  const input = new Float32Array(3 * IN * IN), P = IN * IN;
  const step = 1 / scale, taps = Math.max(1, Math.floor(step));
  const norm = 1 / (taps * taps);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - taps, Math.floor(y * step));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - taps, Math.floor(x * step));
      let b = 0, g = 0, r = 0;
      for (let j = 0; j < taps; j++) {
        let p = ((sy + j) * width + sx) * 3;
        for (let i = 0; i < taps; i++, p += 3) { b += data[p]; g += data[p + 1]; r += data[p + 2]; }
      }
      const q = y * IN + x;
      input[q] = b * norm; input[P + q] = g * norm; input[2 * P + q] = r * norm;
    }
  }
  return { input, scale };
}

function iou(a, b) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const i = x * y;
  return i / (a.w * a.h + b.w * b.h - i || 1);
}

function nms(list, thr) {
  list.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const f of list) if (!keep.some((k) => iou(k, f) > thr)) keep.push(f);
  return keep;
}

function align({ data, width, height }, pts) {
  // Least-squares similarity transform template -> image.
  let mx = 0, my = 0, ux = 0, uy = 0;
  for (let i = 0; i < 5; i++) { mx += TEMPLATE[i * 2]; my += TEMPLATE[i * 2 + 1]; ux += pts[i * 2]; uy += pts[i * 2 + 1]; }
  mx /= 5; my /= 5; ux /= 5; uy /= 5;
  let sxx = 0, a = 0, b = 0;
  for (let i = 0; i < 5; i++) {
    const X = TEMPLATE[i * 2] - mx, Y = TEMPLATE[i * 2 + 1] - my, U = pts[i * 2] - ux, V = pts[i * 2 + 1] - uy;
    sxx += X * X + Y * Y; a += X * U + Y * V; b += X * V - Y * U;
  }
  a /= sxx; b /= sxx;
  const out = new Uint8Array(112 * 112 * 3);
  for (let y = 0; y < 112; y++) for (let x = 0; x < 112; x++) {
    const X = x - mx, Y = y - my;
    const fx = clamp(a * X - b * Y + ux, 0, width - 1.001), fy = clamp(b * X + a * Y + uy, 0, height - 1.001);
    const x0 = fx | 0, y0 = fy | 0, dx = fx - x0, dy = fy - y0;
    const p = (y0 * width + x0) * 3, q = p + width * 3, o = (y * 112 + x) * 3;
    for (let c = 0; c < 3; c++) {
      out[o + c] = (data[p + c] * (1 - dx) + data[p + 3 + c] * dx) * (1 - dy) + (data[q + c] * (1 - dx) + data[q + 3 + c] * dx) * dy;
    }
  }
  return out;
}

/** Contrast-normalised Laplacian energy of the aligned face: comparable between bright and dark faces. */
function sharpness(crop) {
  const g = new Float32Array(112 * 112);
  let m = 0;
  for (let i = 0; i < g.length; i++) { g[i] = 0.114 * crop[i * 3] + 0.587 * crop[i * 3 + 1] + 0.299 * crop[i * 3 + 2]; m += g[i]; }
  m /= g.length;
  let v = 0, l = 0, n = 0;
  for (let y = 12; y < 100; y++) for (let x = 12; x < 100; x++) {
    const i = y * 112 + x;
    v += (g[i] - m) ** 2; l += (4 * g[i] - g[i - 1] - g[i + 1] - g[i - 112] - g[i + 112]) ** 2; n++;
  }
  return l / n / (v / n + 40);
}

function normalize(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
function cosine(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

/** Square portrait around the face, as a PNG data URL. */
function thumbnail(img, face, size = 220) {
  const side = Math.min(Math.max(face.w, face.h) * 2.1, img.width, img.height);
  const x0 = clamp(face.x + face.w / 2 - side / 2, 0, img.width - side), y0 = clamp(face.y + face.h * 0.52 - side / 2, 0, img.height - side);
  const st = side / size, taps = Math.max(1, Math.round(st));
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < taps; j++) for (let i = 0; i < taps; i++) {
      const p = (Math.min(img.height - 1, (y0 + y * st + j) | 0) * img.width + Math.min(img.width - 1, (x0 + x * st + i) | 0)) * 3;
      b += img.data[p]; g += img.data[p + 1]; r += img.data[p + 2];
    }
    const o = y * (size * 3 + 1) + 1 + x * 3, n = taps * taps;
    raw[o] = r / n; raw[o + 1] = g / n; raw[o + 2] = b / n;
  }
  return 'data:image/png;base64,' + png(raw, size, size).toString('base64');
}

function png(raw, w, h) {
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
    b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { FaceEngine, iou, cosine, normalize, thumbnail, clamp };
