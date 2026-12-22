'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { PROFILES, buildCube, ensureLut, needsLut } = require('../../src/engine/color');

const LOG = ['slog3', 'clog3', 'clog2', 'flog', 'flog2', 'nlog', 'vlog'];
const ALL = [...LOG, 'hlg', 'pq'];
const SIZE = 65;
const cubes = new Map();

function cube(id) {
  if (!cubes.has(id)) {
    cubes.set(id, buildCube(id, SIZE).trim().split('\n').slice(4).map((l) => l.split(' ').map(Number)));
  }
  return cubes.get(id);
}

// Linear interpolation along the neutral axis at input x.
function neutral(id, x) {
  const data = cube(id);
  const pos = x * (SIZE - 1);
  const i = Math.min(Math.floor(pos), SIZE - 2);
  const at = (k) => data[k * (1 + SIZE + SIZE * SIZE)][1];
  return at(i) + (at(i + 1) - at(i)) * (pos - i);
}

const legal = (code) => (code - 64) / 876;
// Published 10-bit code values (/1023) of 18% grey and 90% white.
const GREY = { slog3: 420, clog3: 0.343 * 1023, clog2: 0.398 * 1023, flog: 0.459 * 1023, flog2: 0.391 * 1023, nlog: 0.3637 * 1023, vlog: 0.4233 * 1023 };
const WHITE = { slog3: 598, clog3: 0.564 * 1023, clog2: 0.562 * 1023, flog: 0.705 * 1023, flog2: 0.557 * 1023, nlog: 0.589 * 1023, vlog: 0.590 * 1023 };

test('profiles and needsLut', () => {
  assert.deepStrictEqual(PROFILES.map((p) => p.id), ['auto', 'rec709', ...ALL, 'custom']);
  for (const id of ALL) assert.ok(needsLut(id));
  for (const id of ['auto', 'rec709', 'custom', 'toString']) assert.ok(!needsLut(id));
});

test('vendor 18% grey and 90% white land on display targets', () => {
  for (const id of LOG) {
    const grey = neutral(id, legal(GREY[id]));
    const white = neutral(id, legal(WHITE[id]));
    console.log(`${id}: grey ${grey.toFixed(3)} white ${white.toFixed(3)}`);
    assert.ok(grey > 0.41 && grey < 0.46, `${id} grey ${grey}`);
    assert.ok(white > 0.80 && white < 0.92, `${id} white ${white}`);
  }
});

test('HDR reference white', () => {
  for (const [id, x, g] of [['hlg', 0.75, 0.38], ['pq', 0.5807, 0.38]]) {
    const white = neutral(id, x);
    console.log(`${id}: grey(38%) ${neutral(id, g).toFixed(3)} white ${white.toFixed(3)}`);
    assert.ok(white > 0.84 && white < 0.92, `${id} ${white}`);
  }
});

test('cube is valid: finite, in range, neutral, monotonic', () => {
  for (const id of ALL) {
    const data = cube(id);
    assert.strictEqual(data.length, SIZE ** 3);
    assert.ok(data.every((v) => v.length === 3 && v.every((c) => c >= 0 && c <= 1)), id);
    let prev = 0;
    for (let i = 0; i < SIZE; i++) {
      const v = data[i * (1 + SIZE + SIZE * SIZE)];
      assert.ok(Math.max(...v) - Math.min(...v) < 0.005, `${id} tint at ${i}`);
      assert.ok(v[1] >= prev, `${id} not monotonic at ${i}`);
      prev = v[1];
    }
  }
});

test('red varies fastest', () => {
  const data = cube('slog3');
  const x = SIZE >> 1;
  assert.ok(data[x][0] > data[x][2]);
  assert.ok(data[x * SIZE * SIZE][2] > data[x * SIZE * SIZE][0]);
});

test('ensureLut writes once and ffmpeg accepts it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lut-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = ensureLut('slog3', dir);
  assert.strictEqual(path.basename(file), 'slog3-v1.cube');
  assert.strictEqual(ensureLut('slog3', dir), file);
  assert.deepStrictEqual(fs.readdirSync(dir), ['slog3-v1.cube']);
  assert.throws(() => ensureLut('rec709', dir), /Nessuna LUT/);
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    return t.skip('ffmpeg non disponibile');
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:d=0.1', '-vf', 'lut3d=file=slog3-v1.cube', '-f', 'null', '-'], { cwd: dir });
});
