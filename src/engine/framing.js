'use strict';
const { clamp } = require('./faces');

const even = (n) => Math.floor(n / 2) * 2;

/** Largest 16:9 and 9:16 windows inside the source, reduced only if larger than 4K, never enlarged. */
function geometry(W, H) {
  const make = (num, den, maxW, maxH) => {
    let w = Math.min(W, H * num / den), h = w * den / num;
    if (w > maxW && h > maxH) { w = even(w); h = even(h); return { crop: { w, h }, out: { w: maxW, h: maxH } }; }
    if (num < den) { // 16-pixel multiples: 1216x2160 from a 4K source, safe for every hardware encoder
      w = Math.min(W, Math.round(w / 16) * 16); h = Math.min(H, Math.round(w * den / num));
      if (H - h < 16) h = H;
    } else if (W - w < 16 && H - h < 16) { w = W; h = H; }
    w = even(w); h = even(h);
    const k = Math.min(1, maxW / w, maxH / h);
    const out = k < 1 ? { w: even(Math.round(w * k)), h: even(Math.round(h * k)) } : { w, h };
    return { crop: { w, h }, out };
  };
  return { H: make(16, 9, 3840, 2160), V: make(9, 16, 2160, 3840) };
}

/**
 * Camera path for a crop window following the subject: the window rests while the person stays
 * comfortably inside it and glides, without steps, when they walk out.
 * points: [{t, hits:[{x,y,w,h,who}]}] in work pixels. Returns fn(t) -> {x,y} in source pixels.
 */
function follow(points, scale, crop, W, H, fallback = null) {
  const roomX = W - crop.w, roomY = H - crop.h;
  if (roomX < 2 && roomY < 2) return () => ({ x: 0, y: 0 });
  const raw = [];
  let lead = null;
  for (const p of points) {
    if (!p.hits.length) continue;
    const hits = [...p.hits].sort((a, b) => b.h - a.h);
    // Keep following the same person unless they are gone.
    const main = hits.find((h) => h.who === lead) || hits[0];
    lead = main.who;
    const x0 = Math.min(...hits.map((h) => h.x)) * scale, x1 = Math.max(...hits.map((h) => h.x + h.w)) * scale;
    const all = x1 - x0 < crop.w * 0.86 && hits.length > 1;
    raw.push({ t: p.t, x: all ? (x0 + x1) / 2 : (main.x + main.w / 2) * scale, y: (main.y + main.h * 1.1) * scale });
  }
  if (!raw.length) { const c = fallback || { x: W / 2, y: H / 2 }; return () => place(c.x, c.y); }
  const med = raw.map((p, i) => {
    const near = raw.slice(Math.max(0, i - 1), i + 2);
    const m = (k) => near.map((q) => q[k]).sort((a, b) => a - b)[near.length >> 1];
    return near.length === 3 ? { t: p.t, x: m('x'), y: m('y') } : p;
  });
  const t0 = med[0].t, t1 = med[med.length - 1].t, dt = 0.05, n = Math.max(1, Math.ceil((t1 - t0) / dt) + 1);
  const interp = (t, k) => {
    let i = 0;
    while (i < med.length - 2 && med[i + 1].t < t) i++;
    const a = med[i], b = med[Math.min(i + 1, med.length - 1)];
    return b.t > a.t ? a[k] + (b[k] - a[k]) * clamp((t - a.t) / (b.t - a.t), 0, 1) : a[k];
  };
  const axis = (k, size) => {
    const v = Array.from({ length: n }, (_, i) => interp(t0 + i * dt, k));
    const lazy = (arr) => { const slack = size * 0.09, o = []; let c = arr.slice(0, 20).reduce((s, x) => s + x, 0) / Math.min(20, arr.length); for (const x of arr) { if (x > c + slack) c = x - slack; else if (x < c - slack) c = x + slack; o.push(c); } return o; };
    // Forward and backward passes averaged: the window starts moving with the person, not after.
    const f = lazy(v), b = lazy([...v].reverse()).reverse();
    return gauss(f.map((x, i) => (x + b[i]) / 2), 0.45 / dt);
  };
  const X = axis('x', crop.w), Y = roomY >= 2 ? axis('y', crop.h) : null;
  function place(cx, cy) { return { x: clamp(cx - crop.w / 2, 0, roomX), y: clamp(cy - crop.h / 2, 0, roomY) }; }
  return (t) => {
    const u = clamp((t - t0) / dt, 0, n - 1), i = Math.floor(u), j = Math.min(n - 1, i + 1), q = u - i;
    return place(X[i] + (X[j] - X[i]) * q, Y ? Y[i] + (Y[j] - Y[i]) * q : H / 2);
  };
}

function gauss(v, sigma) {
  const r = Math.ceil(sigma * 3), k = Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  return v.map((_, i) => { let s = 0, w = 0; for (let j = -r; j <= r; j++) { const x = v[clamp(i + j, 0, v.length - 1)]; s += x * k[j + r]; w += k[j + r]; } return s / w; });
}

module.exports = { geometry, follow };
