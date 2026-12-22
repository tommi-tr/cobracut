'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sanitize, clipName, uniqueShotNames } = require('../../src/engine/naming');

test('sanitize', () => {
  assert.strictEqual(sanitize('Penélope Cruz'), 'Penelope-Cruz');
  assert.strictEqual(sanitize('Mads Ørsted Łukasz Straße Đorđe Æ'), 'Mads-Orsted-Lukasz-Strasse-Dorde-AE');
  assert.strictEqual(sanitize("  Conan O'Brien / ..\\x?  "), 'Conan-OBrien-x');
  assert.strictEqual(sanitize('a -- __ b'), 'a_b');
  assert.strictEqual(sanitize('con'), 'con-file');
  assert.strictEqual(sanitize('x'.repeat(100)).length, 60);
  assert.strictEqual(sanitize(undefined), '');
});

test('clipName', () => {
  assert.strictEqual(
    clipName({ shot: 'C0001', index: 3, people: ['Monica Bellucci'], orientation: 'V', slomo: true, ext: 'mp4' }),
    'C0001_clip03_Monica-Bellucci_V_slomo.mp4');
  assert.strictEqual(clipName({ shot: 'C0001', index: 1, people: [], orientation: 'horizontal', ext: '.mov' }), 'C0001_clip01_H.mov');
  assert.strictEqual(clipName({ shot: 'A', index: 123, people: ['B', 'C'], orientation: 'H', ext: 'mp4' }), 'A_clip123_B-e-C_H.mp4');
  const long = clipName({ shot: 's'.repeat(60), index: 1, people: Array(5).fill('p'.repeat(60)), orientation: 'V', slomo: true, ext: 'mp4' });
  assert.ok(long.length <= 150);
  assert.ok(long.startsWith('s'.repeat(60)) && long.endsWith('_V_slomo.mp4'));
});

test('uniqueShotNames', () => {
  const paths = ['/a/C0001.MP4', 'D:\\b\\c0001.mp4', '/c/C0001.MP4', '/d/C0001-b.mp4'];
  assert.deepStrictEqual([...uniqueShotNames(paths).values()], ['C0001', 'c0001-b', 'C0001-c', 'C0001-b-b']);
  const long = [`/a/${'z'.repeat(80)}.mp4`, `/b/${'z'.repeat(80)}.mp4`];
  const names = [...uniqueShotNames(long).values()];
  assert.ok(names[1].endsWith('-b'));
  assert.strictEqual(sanitize(names[1]), names[1]);
});
