'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { geometry, follow } = require('../../src/engine/framing');

test('geometry: dimensioni pari, dentro il sorgente, mai ingrandite, al massimo 4K', () => {
  const sizes = [[640, 360], [1280, 720], [1366, 768], [1440, 1080], [1920, 1080], [1080, 1920], [2704, 1520], [3840, 2160], [2160, 3840], [4096, 2160], [4000, 3000], [5952, 3968], [6000, 3376], [7680, 4320], [4320, 7680], [720, 576], [854, 480], [1000, 1000]];
  for (const [W, H] of sizes) {
    const g = geometry(W, H);
    for (const [o, maxW, maxH, ar] of [['H', 3840, 2160, 16 / 9], ['V', 2160, 3840, 9 / 16]]) {
      const { crop, out } = g[o], label = `${W}x${H} ${o} ${JSON.stringify(g[o])}`;
      for (const n of [crop.w, crop.h, out.w, out.h]) assert.equal(n % 2, 0, label);
      assert.ok(crop.w <= W && crop.h <= H && crop.w > 0 && crop.h > 0, label);
      assert.ok(out.w <= crop.w && out.h <= crop.h && out.w <= maxW && out.h <= maxH, label);
      assert.ok(Math.abs(out.w / out.h / ar - 1) < 0.03, `${label}: proporzioni`);
    }
  }
  assert.deepEqual(geometry(7680, 4320).V.out, { w: 2160, h: 3840 });
  assert.deepEqual(geometry(7680, 4320).H.out, { w: 3840, h: 2160 });
  assert.deepEqual(geometry(3840, 2160).V.out, { w: 1216, h: 2160 });
  assert.deepEqual(geometry(2160, 3840).V.out, { w: 2160, h: 3840 });
});

const W = 3840, H = 2160, crop = { w: 1216, h: 2160 };
const hit = (cx, cy = 800, who = 'a') => ({ x: cx - 100, y: cy - 130, w: 200, h: 260, who });
const frames = (fn, from, to) => Array.from({ length: Math.round((to - from) * 100) }, (_, i) => fn(from + i / 100));
function inBounds(list, c = crop, w = W, h = H) { for (const p of list) assert.ok(p.x >= 0 && p.y >= 0 && p.x <= w - c.w && p.y <= h - c.h, JSON.stringify(p)); }

test('follow: soggetto che cammina, senza scatti e sempre nei limiti', () => {
  const pts = Array.from({ length: 41 }, (_, i) => ({ t: i * 0.25, hits: [hit(-50 + i * 100)] }));
  const path = frames(follow(pts, 1, crop, W, H), -1, 12);
  inBounds(path);
  for (let i = 1; i < path.length; i++) assert.ok(Math.abs(path[i].x - path[i - 1].x) <= 6, `scatto di ${path[i].x - path[i - 1].x} px`);
  const mid = follow(pts, 1, crop, W, H)(5);
  assert.ok(Math.abs(mid.x + crop.w / 2 - 1950) < crop.w * 0.2, `il soggetto esce dal centro: ${mid.x}`);
});

test('follow: soggetto fermo che trema, inquadratura immobile', () => {
  const pts = Array.from({ length: 40 }, (_, i) => ({ t: i * 0.25, hits: [hit(1900 + ((i * 37) % 11) * 8 - 40)] }));
  const path = frames(follow(pts, 1, crop, W, H), 0, 9.7);
  const xs = path.map((p) => p.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 2, `si muove di ${Math.max(...xs) - Math.min(...xs)} px`);
});

test('follow: punti vuoti, un solo punto, nessun margine', () => {
  for (const pts of [[], [{ t: 1, hits: [] }]]) {
    assert.deepEqual(follow(pts, 1, crop, W, H)(3), { x: (W - crop.w) / 2, y: 0 });
    assert.deepEqual(follow(pts, 1, crop, W, H, { x: 0, y: 0 })(3), { x: 0, y: 0 });
  }
  inBounds(frames(follow([{ t: 2, hits: [hit(3800)] }], 1, crop, W, H), 0, 4));
  assert.deepEqual(follow([], 1, { w: W, h: H }, W, H)(1), { x: 0, y: 0 });
  inBounds(frames(follow([{ t: 0, hits: [hit(10, 10)] }, { t: 1, hits: [] }, { t: 2, hits: [hit(1900, 1060)] }], 2, { w: 1080, h: 608 }, W, H), 0, 3), { w: 1080, h: 608 });
});

test('follow: resta sulla stessa persona finché è presente', () => {
  const pts = Array.from({ length: 20 }, (_, i) => ({ t: i * 0.25, hits: [hit(800, 800, 'a'), { ...hit(3100, 800, 'b'), h: i > 5 ? 300 : 200 }] }));
  const p = follow(pts, 1, crop, W, H)(4);
  assert.ok(p.x < 800 && p.x + crop.w > 800);
});
