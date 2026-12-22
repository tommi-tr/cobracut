'use strict';
// Builds synthetic "camera" files with real faces, in the formats cameras actually write.
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../src/engine/ffmpeg');
const FX = path.join(__dirname, 'fixtures');

async function shot(out, { size = '3840x2160', fps = 100, seconds, layers = [], codec, audio = 'pcm_s16be' }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=640x360:c0=0x402020:c1=0x203040:x0=0:y0=0:x1=640:y1=360:speed=0.01:r=${fps}:d=${seconds}`];
  for (const l of layers) args.push('-loop', '1', '-framerate', String(fps), '-t', String(seconds), '-i', path.join(FX, l.img));
  if (audio) args.push('-f', 'lavfi', '-i', `sine=440:r=48000:d=${seconds}`);
  let g = `[0:v]scale=${size.replace('x', ':')}:flags=fast_bilinear,setsar=1[b0]`;
  layers.forEach((l, i) => { g += `;[${i + 1}:v]scale=-2:${l.h}[l${i}];[b${i}][l${i}]overlay=x='${l.x}':y=${l.y}:shortest=1${l.on ? `:enable='${l.on}'` : ''}[b${i + 1}]`; });
  args.push('-filter_complex', g, '-map', `[b${layers.length}]`);
  if (audio) args.push('-map', `${layers.length + 1}:a`, '-c:a', audio);
  args.push(...codec, '-t', String(seconds), out);
  await run('ffmpeg', args, { stallMs: 1200000 });
  return out;
}
const X264 = (gop, fmt = 'yuv420p') => ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-x264opts', `keyint=${gop}:min-keyint=${gop}:scenecut=0:open-gop=0`, '-b:v', '60M', '-pix_fmt', fmt, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
const X265 = (gop) => ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', `log-level=error:keyint=${gop}:min-keyint=${gop}:scenecut=0:open-gop=0`, '-b:v', '40M', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1'];

/** Sony 4K 100p with the VIP crossing the frame and a passer-by; Sony HEVC; a second card reusing the name C0001. */
async function makeSet(dir) {
  const a = path.join(dir, 'CARD_A'), b = path.join(dir, 'CARD_B');
  const vip = { img: 'obama.jpg', h: 1700, x: '150+t*190', y: 300 }, extra = { img: 'biden.jpg', h: 900, x: '3300', y: 700 };
  await Promise.all([
    shot(path.join(a, 'C0001.MOV'), { seconds: 12, layers: [extra, vip], codec: X264(50) }),
    shot(path.join(a, 'C0002.MP4'), { seconds: 8, layers: [{ img: 'astronaut.jpg', h: 1700, x: '1000', y: 200, on: 'gte(t,2)' }], codec: X265(50), audio: 'aac' }),
    shot(path.join(b, 'C0001.MP4'), { seconds: 7, fps: 50, audio: 'aac', layers: [{ img: 'obama2.jpg', h: 1600, x: '1700', y: 400 }], codec: X264(25, 'yuv422p10le') }),
    shot(path.join(b, 'C0009.MOV'), { seconds: 3, fps: 50, size: '1920x1080', codec: X264(25), audio: null }),
  ]);
  const buf = fs.readFileSync(path.join(a, 'C0002.MP4'));
  fs.writeFileSync(path.join(b, 'C0010.MP4'), buf.subarray(0, buf.length >> 2)); // recording cut off: index missing
  return dir;
}
// Hi422 must live in MP4: ffmpeg's MOV writer mislabels it as AVC-Intra.
module.exports = { shot, makeSet, X264, X265 };
if (require.main === module) makeSet(process.argv[2]).then(() => console.log('ok'), (e) => { console.error(e.message, e.stderr); process.exit(1); });
