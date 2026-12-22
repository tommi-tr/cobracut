'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ring = [];
let stream = null;
function init(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'cobracut.log');
  try { if (fs.statSync(file).size > 3e6) fs.renameSync(file, path.join(dir, 'cobracut.vecchio.log')); } catch { /* first run */ }
  stream = fs.createWriteStream(file, { flags: 'a' });
  stream.on('error', () => { stream = null; });
}
function log(line) {
  const s = `${new Date().toISOString()} ${line}`;
  ring.push(s); if (ring.length > 400) ring.shift();
  stream?.write(s + '\n');
}
module.exports = { init, log, tail: () => ring.slice() };
