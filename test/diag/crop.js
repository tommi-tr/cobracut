const { execFileSync } = require('child_process'); const { bin } = require('../../src/engine/ffmpeg');
const ff = (a) => execFileSync(bin('ffmpeg'), a, { maxBuffer: 1e9 });
console.log(ff(['-version']).toString().split('\n')[0]);
for (const c of ['1.0 cv x 800', '1.0 Parsed_crop@cv_1 x 800', '1.0 crop@cv x 800,cv x 800', '1.0 crop@cv x 800,Parsed_crop@cv_1 x 800']) { try { console.log('PROVA', c, [...ff(['-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=1280x720:c0=black:c1=white:x0=0:y0=0:x1=1280:y1=0:speed=0.00001:r=10:d=2,format=yuv420p', '-vf', `sendcmd=c='${c}',crop@cv=w=100:h=720:x=0:y=0,format=gray,scale=1:1`, '-f', 'rawvideo', '-'])].join(' ')); } catch (e) { console.log(c, e.message.slice(0, 300)); } }
