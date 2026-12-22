'use strict';
// English editorial metadata. Only states what the user supplied.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const cleanList = (v) => (Array.isArray(v) ? v : [v]).map(clean).filter(Boolean);

function joinPeople(people) {
  const list = cleanList(people);
  if (list.length < 2) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function parseDate(date) {
  let y, m, d;
  if (date instanceof Date) {
    if (Number.isNaN(date.getTime())) return null;
    [y, m, d] = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  } else {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean(date));
    if (!match) return null;
    [y, m, d] = match.slice(1).map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  }
  return { month: MONTHS[m - 1], day: d, year: y };
}

const eventName = (event) => clean(event).replace(/["“”]/g, "'");

function eventPhrase(event) {
  const name = eventName(event);
  if (!name) return '';
  const selfDescribing = /\b(event|premiere|festival|gala|wedding|awards?|ceremony|show|party|photocall|carpet)\b/i.test(name);
  return `the "${name}"${selfDescribing ? '' : ' event'}`;
}

function buildCaption({ people, event, city, country, date, photographer } = {}) {
  const who = joinPeople(people);
  const many = cleanList(people).length > 1;
  const what = eventPhrase(event);
  const place = [clean(city), clean(country)].filter(Boolean).join(', ');
  const day = parseDate(date);
  const when = [day && `on ${day.month} ${day.day}, ${day.year}`, place && `in ${place}`].filter(Boolean).join(' ');

  let subject = '';
  if (who && what) subject = `${who} ${many ? 'attend' : 'attends'} ${what}`;
  else if (who) subject = `${who} ${many ? 'are' : 'is'} seen`;
  else if (what) subject = `Scene at ${what}`;
  else if (when) subject = 'Scene';

  const dateline = [place.toUpperCase(), day && `${day.month.toUpperCase()} ${day.day}`].filter(Boolean).join(' - ');
  const body = subject ? `${[subject, when].filter(Boolean).join(' ')}.` : '';
  const author = clean(photographer);
  const credit = `(Video by ${author ? `${author}/` : ''}Getty Images)`;
  return [dateline && `${dateline}:`, body, credit].filter(Boolean).join(' ');
}

function buildHeadline({ people, event } = {}) {
  return [joinPeople(people), clean(event)].filter(Boolean).join(' - ');
}

function buildKeywords({ people, event, city, country, orientation, slomo } = {}) {
  const names = cleanList(people);
  const side = clean(orientation);
  const all = [
    ...names,
    clean(event),
    clean(city),
    clean(country),
    names.length ? 'Celebrity' : '',
    'Arts Culture and Entertainment',
    'Video',
    side && (/^v/i.test(side) ? 'Vertical' : 'Horizontal'),
    slomo ? 'Slow Motion' : '',
  ].filter(Boolean);
  const seen = new Set();
  return all.filter((k) => !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
}

const COLUMNS = [
  ['Filename', 'filename'], ['Headline', 'headline'], ['Caption', 'caption'], ['Keywords', 'keywords'],
  ['People', 'people'], ['Event', 'event'], ['City', 'city'], ['Country', 'country'],
  ['Date Created', 'dateCreated'], ['Credit', 'credit'], ['Orientation', 'orientation'], ['Speed', 'speed'],
  ['Resolution', 'resolution'], ['Frame Rate', 'frameRate'], ['Duration', 'duration'],
  ['Source Shot', 'sourceShot'], ['Source In', 'sourceIn'], ['Source Out', 'sourceOut'], ['Camera', 'camera'],
];

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = Array.isArray(value) ? value.join(', ') : String(value);
  // A leading quote stops spreadsheets from evaluating the cell as a formula.
  if (typeof value !== 'number' && /^(\s*[=+\-@＝＋－＠]|[\t\r\n])/.test(s)) s = `'${s}`;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCsv(rows = []) {
  const lines = [COLUMNS.map(([title]) => title).join(',')];
  for (const row of rows) lines.push(COLUMNS.map(([, key]) => csvCell(row[key])).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

module.exports = { buildCaption, buildHeadline, buildKeywords, buildCsv };
