'use strict';
const MAX_PART = 60;
const MAX_NAME = 150;
const SPECIAL = {
  ø: 'o', Ø: 'O', ß: 'ss', ẞ: 'SS', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D',
  æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', þ: 'th', Þ: 'Th', ı: 'i', ħ: 'h', Ħ: 'H', '&': '-and-',
};
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

const trimEdges = (s) => s.replace(/^[-_]+|[-_]+$/g, '');

function sanitize(str) {
  let s = String(str ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[øØßẞłŁđĐðÐæÆœŒþÞıħĦ&]/g, (c) => SPECIAL[c])
    .replace(/['’‘`´]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-*_[-_]*/g, '_')
    .replace(/-{2,}/g, '-');
  s = trimEdges(trimEdges(s).slice(0, MAX_PART));
  return RESERVED.test(s) ? `${s}-file` : s;
}

function clipName({ shot, index, people = [], orientation, slomo = false, ext = 'mp4' }) {
  const head = `${sanitize(shot) || 'shot'}_clip${String(index).padStart(2, '0')}`;
  const side = /^v/i.test(orientation ?? '') ? 'V' : 'H';
  const tail = `_${side}${slomo ? '_slomo' : ''}.${String(ext).replace(/^\.+/, '')}`;
  let who = (people || []).map(sanitize).filter(Boolean).join('-e-');
  who = trimEdges(who.slice(0, Math.max(0, MAX_NAME - head.length - tail.length - 1)));
  return `${head}${who ? `_${who}` : ''}${tail}`;
}

function letters(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s;
  return s;
}

function uniqueShotNames(paths) {
  const result = new Map();
  const used = new Set();
  for (const p of paths) {
    if (result.has(p)) continue;
    const file = String(p).split(/[\\/]/).pop();
    const base = sanitize(file.replace(/(?!^)\.[^.]*$/, '')) || 'shot';
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = `-${letters(n)}`;
      name = trimEdges(base.slice(0, MAX_PART - suffix.length)) + suffix;
    }
    used.add(name.toLowerCase());
    result.set(p, name);
  }
  return result;
}

module.exports = { sanitize, clipName, uniqueShotNames };
