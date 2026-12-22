'use strict';
// Log/HDR -> Rec.709 3D LUTs.
const fs = require('node:fs');
const path = require('node:path');

const PROFILES = [
  { id: 'auto', label: 'Automatico' },
  { id: 'rec709', label: 'Standard (nessuna conversione)' },
  { id: 'slog3', label: 'S-Log3 / S-Gamut3.Cine (Sony)' },
  { id: 'clog3', label: 'C-Log3 / Cinema Gamut (Canon)' },
  { id: 'clog2', label: 'C-Log2 / Cinema Gamut (Canon)' },
  { id: 'flog', label: 'F-Log / BT.2020 (Fujifilm)' },
  { id: 'flog2', label: 'F-Log2 / BT.2020 (Fujifilm)' },
  { id: 'nlog', label: 'N-Log / BT.2020 (Nikon)' },
  { id: 'vlog', label: 'V-Log / V-Gamut (Panasonic)' },
  { id: 'hlg', label: 'HLG / BT.2020' },
  { id: 'pq', label: 'HDR10 PQ / BT.2020' },
  { id: 'custom', label: 'LUT personale (.cube)' },
];

const D65 = [0.3127, 0.3290];
const GAMUTS = {
  rec709: [[0.640, 0.330], [0.300, 0.600], [0.150, 0.060]],
  bt2020: [[0.708, 0.292], [0.170, 0.797], [0.131, 0.046]],
  sgamut3cine: [[0.766, 0.275], [0.225, 0.800], [0.089, -0.087]],
  cinema: [[0.740, 0.270], [0.170, 1.140], [0.080, -0.100]],
  vgamut: [[0.730, 0.280], [0.165, 0.840], [0.100, -0.030]],
};

const mulVec = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const mulMat = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));

function invert(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [C / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

function rgbToXyz(primaries) {
  const xyz = ([x, y]) => [x / y, 1, (1 - x - y) / y];
  const cols = primaries.map(xyz);
  const m = [0, 1, 2].map((r) => cols.map((c) => c[r]));
  const s = mulVec(invert(m), xyz(D65));
  return m.map((r) => r.map((v, j) => v * s[j]));
}

const toRec709 = (gamut) => mulMat(invert(rgbToXyz(GAMUTS.rec709)), rgbToXyz(GAMUTS[gamut]));

// Decoders: input is 10-bit code value / 1023, output is scene reflectance.
const decodeSlog3 = (v) => (v >= 171.2102946929 / 1023
  ? 10 ** ((v * 1023 - 420) / 261.5) * 0.19 - 0.01
  : ((v * 1023 - 95) * 0.01125) / (171.2102946929 - 95));

// Canon Log 2/3 v1.2 yields IRE-scene values: x0.9 gives reflectance.
function decodeClog3(v) {
  if (v < 0.097465473) return (-(10 ** ((0.12783901 - v) / 0.36726845) - 1) / 14.98325) * 0.9;
  if (v <= 0.15277891) return ((v - 0.12512219) / 1.9754798) * 0.9;
  return ((10 ** ((v - 0.12240537) / 0.36726845) - 1) / 14.98325) * 0.9;
}

function decodeClog2(v) {
  const s = v < 0.092864125 ? -1 : 1;
  return ((s * (10 ** (Math.abs(v - 0.092864125) / 0.24136077) - 1)) / 87.099375) * 0.9;
}

const decodeFlog = (v) => (v >= 0.100537775223865
  ? 10 ** ((v - 0.790453) / 0.344676) / 0.555556 - 0.009468 / 0.555556
  : (v - 0.092864) / 8.735631);

const decodeFlog2 = (v) => (v >= 0.100686685370811
  ? 10 ** ((v - 0.384316) / 0.245281) / 5.555556 - 0.064829 / 5.555556
  : (v - 0.092864) / 8.799461);

const decodeNlog = (v) => (v < 452 / 1023
  ? (v / (650 / 1023)) ** 3 - 0.0075
  : Math.exp((v - 619 / 1023) / (150 / 1023)));

const decodeVlog = (v) => (v < 0.181
  ? (v - 0.125) / 5.6
  : 10 ** ((v - 0.598206) / 0.241514) - 0.00873);

function hlgInverseOetf(x) {
  const a = 0.17883277, b = 0.28466892, c = 0.55991073;
  return x <= 0.5 ? (x * x) / 3 : (Math.exp((x - c) / a) + b) / 12;
}

function pqNits(x) {
  const m1 = 2610 / 16384, m2 = (2523 / 4096) * 128;
  const c1 = 3424 / 4096, c2 = (2413 / 4096) * 32, c3 = (2392 / 4096) * 32;
  const p = x ** (1 / m2);
  return 10000 * (Math.max(p - c1, 0) / (c2 - c3 * p)) ** (1 / m1);
}

// HDR reference white (HLG 75%, PQ 203 nits) is placed at this reflectance.
const HDR_WHITE = 1.05;
const HLG_GAIN = HDR_WHITE / hlgInverseOetf(0.75);

// Legal-range RGB (64..940 -> 0..1) back to the code value the vendor formulas use.
const logDecoder = (fn) => (x) => fn((x * 876 + 64) / 1023);

const SPECS = {
  slog3: { decode: logDecoder(decodeSlog3), gamut: 'sgamut3cine' },
  clog3: { decode: logDecoder(decodeClog3), gamut: 'cinema' },
  clog2: { decode: logDecoder(decodeClog2), gamut: 'cinema' },
  flog: { decode: logDecoder(decodeFlog), gamut: 'bt2020' },
  flog2: { decode: logDecoder(decodeFlog2), gamut: 'bt2020' },
  nlog: { decode: logDecoder(decodeNlog), gamut: 'bt2020' },
  vlog: { decode: logDecoder(decodeVlog), gamut: 'vgamut' },
  hlg: { decode: (x) => hlgInverseOetf(x) * HLG_GAIN, gamut: 'bt2020' },
  pq: { decode: (x) => (pqNits(x) / 203) * HDR_WHITE, gamut: 'bt2020' },
};

// Pull out-of-gamut channels towards the achromatic axis so none goes negative.
function compressGamut(rgb) {
  const max = Math.max(...rgb);
  if (max <= 0) return [0, 0, 0];
  const t = 0.8;
  return rgb.map((c) => {
    const d = (max - c) / max;
    if (d <= t) return Math.max(c, 0);
    const dc = t + (1 - t) * (1 - Math.exp(-(d - t) / (1 - t)));
    return Math.max(max * (1 - dc), 0);
  });
}

// Filmic curve: power toe below middle grey, soft shoulder above, C1 at the join.
const GREY = 0.18;
const GREY_OUT = 0.132; // display linear, ~0.43 once encoded
const TOE = 1.55;
const SHOULDER = 8;
const SLOPE = (GREY_OUT * TOE) / GREY / (1 - GREY_OUT);

function toneMap(l) {
  if (l <= 0) return 0;
  if (l <= GREY) return GREY_OUT * (l / GREY) ** TOE;
  return 1 - (1 - GREY_OUT) * (1 + (SLOPE * (l - GREY)) / SHOULDER) ** -SHOULDER;
}

const encode = (d) => Math.min(Math.max(d, 0), 1) ** (1 / 2.4);

const needsLut = (id) => Object.hasOwn(SPECS, id);

function specFor(id) {
  if (!needsLut(id)) throw new Error(`Nessuna LUT disponibile per il profilo colore "${id}".`);
  return SPECS[id];
}

function makeTransform(id) {
  const { decode, gamut } = specFor(id);
  const matrix = toRec709(gamut);
  return (rgb) => compressGamut(mulVec(matrix, rgb.map(decode))).map((c) => encode(toneMap(c)));
}

function buildCube(id, size = 33) {
  const transform = makeTransform(id);
  const lines = [`TITLE "${id} to Rec709"`, `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0'];
  const n = size - 1;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        lines.push(transform([r / n, g / n, b / n]).map((v) => v.toFixed(6)).join(' '));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

function ensureLut(id, dir) {
  specFor(id);
  const file = path.join(dir, `${id}-v1.cube`);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, buildCube(id));
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    if (!fs.existsSync(file)) throw new Error(`Impossibile creare la LUT "${id}": ${err.message}`);
  }
  return file;
}

module.exports = { PROFILES, buildCube, ensureLut, needsLut };
