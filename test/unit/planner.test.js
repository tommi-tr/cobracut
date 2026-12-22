'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cut, plan, slomoSpeed } = require('../../src/engine/planner');

const EPS = 1e-6;
function rng(seed) { return () => (seed = (seed * 48271) % 2147483647) / 2147483647; }
const keyGrid = (step, end) => Array.from({ length: Math.ceil(end / step - EPS) }, (_, i) => +(i * step).toFixed(6));

/** Largest number of disjoint [g_i,g_j] pieces of at least `min`, by dynamic programming. */
function bestCount(points, min) {
  const best = points.map(() => 0);
  for (let j = 1; j < points.length; j++) {
    best[j] = best[j - 1];
    for (let i = 0; i < j; i++) if (points[j] - points[i] >= min - 0.002) best[j] = Math.max(best[j], best[i] + 1);
  }
  return best[points.length - 1] || 0;
}

function check(pieces, a, b, min, label) {
  let last = a - 0.002;
  for (const [s, e] of pieces) {
    assert.ok(s >= last - EPS, `${label}: sovrapposizione`);
    assert.ok(e <= b + 0.002, `${label}: oltre la fine`);
    assert.ok(e - s >= min - 0.002, `${label}: pezzo corto ${e - s}`);
    last = e;
  }
}

test('cut senza griglia: esempi', () => {
  assert.deepEqual(cut(0, 4.9, 5, 10, null), []);
  assert.deepEqual(cut(0, 5, 5, 10, null), [[0, 5]]);
  assert.equal(cut(0, 14.9, 5, 10, null).length, 2);
  assert.equal(cut(0, 9, 5, 7, null)[0][1], 7);
});

test('cut: proprietà su casi casuali, senza griglia', () => {
  const r = rng(7);
  for (let k = 0; k < 3000; k++) {
    const a = r() * 30, b = a + r() * 90, min = 2 + r() * 8, max = min + r() * 10;
    const out = cut(a, b, min, max, null), label = JSON.stringify({ a, b, min, max });
    check(out, a, b, min, label);
    assert.equal(out.length, b - a < min - EPS ? 0 : Math.max(1, Math.floor((b - a) / min + 1e-4)), label);
    for (const [s, e] of out) assert.ok(e - s <= max + 1e-4, `${label}: supera il massimo`);
  }
});

test('cut: proprietà su casi casuali, con griglia di keyframe', () => {
  const r = rng(11);
  for (let k = 0; k < 3000; k++) {
    const gop = [0.5, 1, 0.48, 1.001, 2][k % 5];
    const end = 10 + r() * 80, a = r() * end * 0.4, b = a + r() * (end - a), min = 2 + Math.floor(r() * 7), max = min + 3 + r() * 6;
    const grid = keyGrid(gop, end), out = cut(a, b, min, max, grid), label = JSON.stringify({ a, b, min, max, gop });
    check(out, a, b, min, label);
    for (const [s, e] of out) assert.ok(e - s <= max + gop + 0.01, `${label}: ${e - s} molto oltre il massimo`);
  }
});

test('cut: la griglia di keyframe non deve far perdere clip', () => {
  const r = rng(13), lost = [];
  for (let k = 0; k < 2000; k++) {
    const gop = k % 2 ? 0.5 : 1, end = 60, a = r() * 20, b = a + 5 + r() * 35;
    const n = cut(a, b, 5, 10, keyGrid(gop, end)).length, free = cut(a, b, 5, 10, null).length;
    if (n < free) lost.push({ a: +a.toFixed(2), b: +b.toFixed(2), gop, griglia: n, libero: free });
  }
  assert.equal(lost.length, 0, `${lost.length}/2000 intervalli danno meno clip con la griglia, es. ${JSON.stringify(lost[0])}`);
});

test('cut: sulla griglia il numero di pezzi è il massimo possibile', () => {
  const r = rng(17);
  for (let k = 0; k < 500; k++) {
    const grid = keyGrid(1, 60), a = Math.floor(r() * 10), b = a + 5 + Math.floor(r() * 40);
    assert.equal(cut(a, b, 5, 10, grid).length, bestCount(grid.concat(60).filter((t) => t >= a && t <= b), 5));
  }
});

test('slomoSpeed', () => {
  const table = { 24: null, 25: null, 29.97: null, 30: null, 50: [0.6, 1], 59.94: [30 / 59.94, 1], 100: [0.3, 1], 119.88: [30 / 119.88, 1], 200: [0.3, 2], 240: [0.25, 2] };
  for (const [fps, want] of Object.entries(table)) {
    const f = Number(fps), smooth = slomoSpeed(f, 0.3, 'fluida');
    if (!want) assert.equal(smooth, null, fps);
    else { assert.ok(Math.abs(smooth.speed - want[0]) < 1e-9, `${fps}: ${smooth.speed}`); assert.equal(smooth.step, want[1], fps); assert.equal(smooth.smooth, true); }
    const exact = slomoSpeed(f, 0.3, 'esatta');
    assert.equal(exact.speed, 0.3);
    assert.ok(Math.abs(exact.step - 0.3 * f / 30) < 1e-9);
    assert.equal(exact.smooth, [100, 200].includes(f), `${fps} esatta`);
  }
});

const face = (track, o = {}) => ({ track, x: 860, y: 300, w: 200, h: 260, sharp: 0.5, ...o });
function scene(seconds, facesAt, { fps = 50, step = 0.5, captureFps = null } = {}) {
  const info = { fps, frames: Math.round(seconds * fps), duration: seconds, captureFps };
  const samples = [];
  for (let i = 0; i * step < seconds - EPS; i++) samples.push({ t: i * step, faces: facesAt(i * step) });
  return { info, analysis: { samples, step, work: { w: 1920, h: 1080 } } };
}
const WHO = ['anna', 'bruno', 'ignoto'];
const run = (s, wanted = ['anna'], opt = {}) => plan(s.info, s.analysis, (t) => WHO[t], new Set(wanted), opt);
const span = (c, fps = 50) => [c.startFrame / fps, c.endFrame / fps];
function disjoint(clips) { for (let i = 1; i < clips.length; i++) assert.ok(clips[i].startFrame >= clips[i - 1].endFrame); }

test('plan: una sparizione breve non spezza', () => {
  const clips = run(scene(8, (t) => (t >= 3 && t < 3.5 ? [] : [face(0)])));
  assert.equal(clips.length, 1);
  assert.deepEqual(span(clips[0]), [0, 8]);
  assert.deepEqual(clips[0].people, ['anna']);
});

test('plan: una lunga assenza spezza', () => {
  const clips = run(scene(16, (t) => (t >= 6 && t < 10 ? [] : [face(0)])));
  assert.equal(clips.length, 2);
  disjoint(clips);
  assert.ok(span(clips[0])[1] <= 6 && span(clips[1])[0] >= 10);
});

test('plan: uno sconosciuto che domina per due campioni spezza, per uno no', () => {
  const big = face(2, { x: 800, h: 600, w: 450, sharp: 0.8 });
  const for2 = (from, to) => run(scene(12, (t) => (t >= from && t < to ? [face(0), big] : [face(0)])), ['anna'], { minClip: 7 });
  assert.deepEqual(for2(5.5, 6.5), []);
  assert.equal(for2(6, 6.5).length, 1);
});

test('plan: un volto non scelto non genera clip', () => {
  assert.deepEqual(run(scene(20, () => [face(2)])), []);
  assert.deepEqual(run(scene(20, () => [face(1)])), []);
  assert.deepEqual(run(scene(20, () => [face(0, { h: 40 })])), [], 'troppo piccolo');
  assert.deepEqual(run(scene(20, () => [face(0, { sharp: 0.005 })])), [], 'fuori fuoco');
});

test('plan: due personaggi scelti insieme', () => {
  const clips = run(scene(11, () => [face(0, { x: 500 }), face(1, { x: 1200 })]), ['anna', 'bruno']);
  assert.equal(clips.length, 2);
  disjoint(clips);
  for (const c of clips) assert.deepEqual([...c.people].sort(), ['anna', 'bruno']);
});

test('plan: in-camera slow motion scala le durate', () => {
  const short = scene(16, () => [face(0)], { fps: 25, captureFps: 100 });
  assert.deepEqual(run(short), [], '16 s di file = 4 s reali');
  const long = scene(44, () => [face(0)], { fps: 25, captureFps: 100 });
  const clips = run(long);
  assert.equal(clips.length, 2);
  disjoint(clips);
  for (const c of clips) assert.ok((c.endFrame - c.startFrame) / 100 >= 5 - 0.05 && (c.endFrame - c.startFrame) / 100 <= 10);
});

test('plan: proprietà su scene casuali', () => {
  const r = rng(23);
  for (let k = 0; k < 300; k++) {
    let present = true;
    const s = scene(10 + r() * 60, () => { if (r() < 0.08) present = !present; return present ? [face(0)] : []; }, { fps: 100 });
    const grid = k % 2 ? keyGrid(0.5, s.info.duration) : null;
    const clips = run(s, ['anna'], { grid });
    disjoint(clips);
    for (const c of clips) assert.ok(c.startFrame >= 0 && c.endFrame <= s.info.frames && c.endFrame - c.startFrame >= 500 - 2);
  }
});
