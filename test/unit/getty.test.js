'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildCaption, buildHeadline, buildKeywords, buildCsv } = require('../../src/engine/getty');

const base = { people: ['Monica Bellucci'], event: 'Title', city: 'Cannes', country: 'France', date: '2026-05-14', photographer: 'Mario Rossi' };

test('full caption', () => {
  assert.strictEqual(buildCaption(base),
    'CANNES, FRANCE - MAY 14: Monica Bellucci attends the "Title" event on May 14, 2026 in Cannes, France. (Video by Mario Rossi/Getty Images)');
  assert.match(buildCaption({ ...base, people: ['A', 'B', 'C'], date: new Date(2026, 4, 14) }), /: A, B and C attend .* May 14, 2026/);
});

test('every combination of missing fields degrades cleanly', () => {
  const keys = Object.keys(base);
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const input = Object.fromEntries(keys.filter((_, i) => mask & (1 << i)).map((k) => [k, base[k]]));
    const out = buildCaption(input);
    assert.doesNotMatch(out, /undefined|null|NaN| {2}| [.,:]|\.\.|,\.|^[-:,. ]| - :/, out);
  }
  assert.strictEqual(buildCaption({}), '(Video by Getty Images)');
  assert.doesNotMatch(buildCaption({ date: '2026-02-31' }), /FEBRUARY/);
});

test('headline and keywords', () => {
  assert.strictEqual(buildHeadline(base), 'Monica Bellucci - Title');
  assert.strictEqual(buildHeadline({}), '');
  const k = buildKeywords({ ...base, country: 'cannes', orientation: 'V', slomo: true });
  assert.strictEqual(k.filter((x) => x.toLowerCase() === 'cannes').length, 1);
  assert.ok(k.includes('Vertical') && k.includes('Slow Motion'));
});

test('csv', () => {
  const csv = buildCsv([{ filename: 'a.mp4', caption: 'He said "hi",\nbye', keywords: ['x', 'y'], event: '=HYPERLINK("x")', city: '@cmd', duration: -1 }]);
  assert.ok(csv.startsWith('\uFEFFFilename,Headline,Caption,'));
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(csv.includes('"He said ""hi"",\nbye","x, y",'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")",\'@cmd'));
  assert.ok(csv.includes(',-1,'));
});
