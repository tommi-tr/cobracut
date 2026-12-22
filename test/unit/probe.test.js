'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseCameraMeta, analyseGop, detectProfile, cleanFps } = require('../../src/engine/probe');

test('parseCameraMeta: XML Sony in S&Q', () => {
  const m = parseCameraMeta(`<?xml version="1.0"?><NonRealTimeMeta>
    <CreationDate value="2026-02-10T21:15:00+01:00"/>
    <VideoFormat><VideoFrame videoCodec="AVC_3840_2160_HP@L51" captureFps="100p" formatFps="25p"/></VideoFormat>
    <Device manufacturer="Sony" modelName="ILCE-7SM3" serialNo="1"/>
    <AcquisitionRecord><Group name="CameraUnitMetadataSet"><Item name="CaptureGammaEquation" value="s-log3-cine"/></Group></AcquisitionRecord>
  </NonRealTimeMeta>`);
  assert.deepEqual(m, { camera: 'Sony ILCE-7SM3', captureFps: 100, formatFps: 25, gamma: 's-log3-cine', created: '2026-02-10T21:15:00+01:00' });
  assert.equal(detectProfile(m, {}), 'slog3');
  const ntsc = parseCameraMeta('captureFps="119.88p" formatFps="29.97p"');
  assert.equal(ntsc.captureFps, 119.88); assert.equal(ntsc.formatFps, 29.97);
});

test('parseCameraMeta: Canon, Fujifilm, nessun dato', () => {
  assert.equal(parseCameraMeta('\x00\x00CNCV\x00Canon\x00Canon EOS R5 C\x00\x00CNFV').camera, 'Canon EOS R5 C');
  assert.equal(parseCameraMeta('\x00FUJIFILM\x00\x00FUJIFILM DIGITAL CAMERA X-H2S\x00\x00').camera, 'Fujifilm X-H2S');
  assert.equal(parseCameraMeta('FUJIFILM\x00').camera, 'Fujifilm');
  assert.deepEqual(parseCameraMeta(''), { camera: '', captureFps: null, formatFps: null, gamma: null, created: null });
});

test('detectProfile e cleanFps', () => {
  const none = { gamma: null };
  assert.equal(detectProfile(none, { color_transfer: 'arib-std-b67' }), 'hlg');
  assert.equal(detectProfile(none, { color_transfer: 'smpte2084' }), 'pq');
  assert.equal(detectProfile(none, { color_transfer: 'bt709' }), 'rec709');
  assert.equal(cleanFps(99.999), 100);
  assert.equal(cleanFps(120000 / 1001), 120000 / 1001);
  assert.equal(cleanFps(30000 / 1001), 30000 / 1001);
});

const gop = (times, keys) => times.map((t, i) => ({ t, key: keys.includes(i) }));

test('analyseGop: chiuso, aperto, intra, illeggibile', () => {
  const fps = 25, step = 1 / fps;
  const closed = analyseGop(gop(Array.from({ length: 75 }, (_, i) => i * step), [0, 25, 50]), fps);
  assert.equal(closed.closed, true); assert.equal(closed.regular, true); assert.equal(closed.intra, false);
  assert.ok(Math.abs(closed.interval - 1) < 1e-9);
  // decode order: the keyframe at 1.00 is followed by B-frames shown before it
  const open = analyseGop([{ t: 0, key: true }, { t: 0.08, key: false }, { t: 0.04, key: false }, { t: 1, key: true }, { t: 0.96, key: false }, { t: 2, key: true }], fps);
  assert.equal(open.closed, false);
  const intra = analyseGop(gop(Array.from({ length: 20 }, (_, i) => i * step), Array.from({ length: 20 }, (_, i) => i)), fps);
  assert.equal(intra.intra, true); assert.equal(intra.closed, true);
  assert.equal(analyseGop(gop([0, 0.04], [0]), fps).interval, 0);
  assert.equal(analyseGop(gop([0, 0.5, 1, 1.5, 2.5], [0, 1, 4]), fps).regular, false);
});
