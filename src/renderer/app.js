'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const fill = (box, ...kids) => box.replaceChildren(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
const n1 = (x) => String(+x.toFixed(2)).replace('.', ',');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function dur(s) { s = Math.round(s); const H = Math.floor(s / 3600), M = Math.floor(s % 3600 / 60), S = s % 60; return H ? `${H} h ${M} min` : M ? `${M} min${S && M < 10 ? ` ${S} s` : ''}` : `${S} s`; }
const about = (s) => (s < 50 ? 'meno di un minuto' : s < 5400 ? `circa ${Math.round(s / 60)} min` : `circa ${n1(Math.round(s / 360) / 10)} ore`);
const size = (b) => (b > 1e9 ? `${n1(Math.round(b / 1e8) / 10)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

let S = null, people = [], step = 'shots', local = [], lid = 0, update = { status: 'idle' }, about_ = { version: '' }, est = null;
const working = () => S && ['analyzing', 'rendering'].includes(S.phase);
const engine = (...a) => window.api.engine(...a).catch((e) => { toast('error', e.message); throw e; });
const appCall = (...a) => window.api.app(...a).catch((e) => { toast('error', e.message); throw e; });
const quiet = (p) => p.catch(() => {});
function toast(level, text, actions = [], key = null) {
  if (S?.notices.some((n) => n.text === text)) return;
  local = local.filter((n) => n.text !== text && (!key || n.key !== key));
  local.push({ id: `l${++lid}`, level, text, actions, key }); drawAlerts();
}

// ---------- shots ----------
const CAPTURE = [['', 'Velocità di ripresa'], ['50', 'Girato a 50 fps'], ['59.94', 'Girato a 60 fps'], ['100', 'Girato a 100 fps'], ['119.88', 'Girato a 120 fps'], ['200', 'Girato a 200 fps'], ['239.76', 'Girato a 240 fps']];
const rows = new Map();
function drawShots() {
  const box = $('#shots');
  if (!S.shots.length) {
    rows.clear();
    fill(box, h('div', { class: 'empty' }, h('h1', {}, 'Trascina qui gli shot'),
      h('p', {}, 'File singoli o l’intera scheda di memoria. Sony, Canon, Nikon, Fujifilm, Panasonic e tutte le altre: ogni shot diventa il maggior numero possibile di clip.'),
      h('div', {}, h('button', { class: 'primary', onclick: addFiles }, 'Scegli i file'), h('button', { class: 'btn', onclick: addFolder }, 'Scegli una cartella'))));
    return;
  }
  let list = $('.list', box);
  if (!list) {
    rows.clear(); list = h('div', { class: 'list' });
    fill(box, h('div', { class: 'head' }, h('div', {}, h('h1', {}), h('p', { class: 'hint' })), h('button', { class: 'quiet', id: 'clear', onclick: () => quiet(engine('reset').then(() => go('shots'))) }, 'Svuota'), h('button', { class: 'btn add', onclick: addFolder }, 'Aggiungi cartella'), h('button', { class: 'btn add', onclick: addFiles }, 'Aggiungi file')), list);
  }
  const good = S.shots.filter((s) => s.info);
  $('h1', box).textContent = plural(S.shots.length, 'shot', 'shot');
  $('.head .hint', box).textContent = good.length ? `${dur(good.reduce((a, s) => a + s.info.duration, 0))} di girato, ${size(good.reduce((a, s) => a + s.info.size, 0))}` : 'Leggo i file';
  $$('.head button', box).forEach((b) => { b.disabled = working(); });
  const live = new Set(S.shots.map((s) => s.id));
  for (const [id, r] of rows) if (!live.has(id)) { r.el.remove(); rows.delete(id); }
  for (const s of S.shots) {
    let r = rows.get(s.id);
    if (!r) {
      const cap = h('select', { title: 'Se la macchina ha già rallentato il video in ripresa (S&Q, HFR), indica qui la velocità reale', 'aria-label': 'Velocità di ripresa', onchange: (e) => quiet(engine('setShot', s.id, { captureOverride: e.target.value })) });
      const col = h('select', { title: 'Profilo colore dello shot', 'aria-label': 'Profilo colore', onchange: (e) => quiet(engine('setShot', s.id, { profileOverride: e.target.value })) }, h('option', { value: '' }, 'Colore automatico'), S.profiles.filter((p) => p.id !== 'auto').map((p) => h('option', { value: p.id }, p.label)));
      r = { cap, col, bar: h('b'), pic: h('div', { class: 'pic' }), name: h('div', { class: 'name', title: `${s.folder}/${s.name}` }, s.name), meta: h('div', { class: 'meta' }), note: h('div', {}), del: h('button', { class: 'x', title: 'Togli dalla lista', 'aria-label': `Togli ${s.name}`, onclick: () => quiet(engine('removeShot', s.id)) }, '✕') };
      r.pic.append(r.bar); r.el = h('div', { class: 'shot' }, r.pic, h('div', { style: 'min-width:0' }, r.name, r.meta, r.note), cap, col, r.del);
      rows.set(s.id, r); list.append(r.el);
    }
    if (s.thumb && !r.pic.style.backgroundImage) r.pic.style.backgroundImage = `url(${s.thumb})`;
    r.cap.style.visibility = r.col.style.visibility = s.info ? '' : 'hidden';
    if (s.info && !r.cap.options.length) for (const [v, l] of CAPTURE) if (!v || Number(v) > s.info.fps * 1.05) r.cap.append(h('option', { value: v }, v ? l : `${s.info.captureFps ? 'S&Q, girato' : 'Girato'} a ${n1(s.info.captureFps || s.info.fps)} fps`));
    if (document.activeElement !== r.cap) r.cap.value = s.captureOverride ? String(s.captureOverride) : '';
    if (document.activeElement !== r.col) r.col.value = s.profileOverride || '';
    r.cap.disabled = r.col.disabled = r.del.disabled = working();
    const i = s.info;
    r.meta.textContent = i ? [i.camera, `${i.width}×${i.height}`, `${n1(i.fps)} fps`, dur(i.duration), i.colorProfile !== 'rec709' && S.profiles.find((p) => p.id === i.colorProfile)?.label.split(' /')[0]].filter(Boolean).join(' · ') : s.status === 'error' ? '' : 'Leggo il file';
    const st = { queued: 'In attesa', analyzing: 'Cerco i volti', rendering: `Clip ${Math.min(s.clips + 1, s.planned)} di ${s.planned}`, done: s.planned ? plural(s.clips, 'clip creata', 'clip create') : '' }[s.status];
    r.note.className = s.error ? 'err' : 'note'; r.note.textContent = s.error || [working() || s.status === 'done' ? st : '', s.note].filter(Boolean).join('. ');
    r.bar.style.width = ['analyzing', 'rendering'].includes(s.status) ? `${s.progress * 100}%` : '0';
  }
}
async function addPaths(p) { if (p?.length) { go('shots'); await quiet(engine('addPaths', p)); } }
async function addFiles() { addPaths(await appCall('pickShots')); }
async function addFolder() { const f = await appCall('pickFolder', 'Scegli la cartella degli shot'); if (f) addPaths([f]); }

// ---------- faces ----------
// Three hand-drawn circles, so a sheet of selects does not look stamped.
const RINGS = ['M62 9C36 3 10 22 9 52c-1 28 20 47 45 45 27-2 42-24 38-51C89 23 70 8 44 11', 'M38 8C15 14 5 38 9 60c5 26 30 38 54 32 24-6 34-30 29-53C87 16 62 3 33 13', 'M70 13C48 0 19 8 10 33 1 61 17 88 45 93c28 4 49-16 49-44C94 24 76 7 50 7'];
function ring(i) { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 102 102'); p.setAttribute('d', RINGS[i % 3]); s.append(p); return s; }
function card(p, i) {
  const toggle = () => { p.selected = !p.selected; el.classList.toggle('on', p.selected); b.setAttribute('aria-pressed', p.selected); saved(engine('setPerson', p.id, { selected: p.selected })); };
  const b = h('button', { class: 'shotbox', 'aria-pressed': String(p.selected), 'aria-label': p.name || `Persona ${i + 1}`, onclick: toggle, style: `background-image:url(${p.thumb})` }, ring(i));
  const input = h('input', { value: p.name, placeholder: 'Nome e cognome', spellcheck: false, 'aria-label': 'Nome del personaggio', onchange: (e) => { p.name = e.target.value; if (p.name && !p.selected) toggle(); saved(engine('setPerson', p.id, { name: p.name })); }, onkeydown: (e) => { if (e.key === 'Enter') { const all = $$('.face.on input'); (all[all.indexOf(input) + 1] || input).focus(); } } });
  const el = h('div', { class: `face${p.selected ? ' on' : ''}` }, b, input, h('div', { class: 'meta' }, `${plural(p.shots, 'shot', 'shot')} · ${dur(p.seconds)}${p.known ? ' · in rubrica' : ''}`));
  return el;
}
let mute = 0;
function saved(p) { mute++; quiet(p.finally(() => { mute--; refreshEstimate(); })); }
function drawFaces() {
  const box = $('#faces');
  if (!people.length) { fill(box, h('div', { class: 'empty' }, h('h1', {}, 'Ancora nessun volto'), h('p', {}, S?.phase === 'analyzing' ? 'Sto guardando gli shot: i volti compaiono qui appena finisco.' : 'Aggiungi gli shot e premi “Trova i volti”.'))); return; }
  const on = people.filter((p) => p.suggested || p.selected || p.known), off = people.filter((p) => !on.includes(p));
  fill(box, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Chi sono i personaggi?'), h('p', { class: 'hint' }, 'Le clip seguiranno solo i volti cerchiati. Il nome finisce nei file e nelle didascalie, e la prossima volta il personaggio viene riconosciuto da solo. Se la stessa persona compare due volte, dai lo stesso nome a entrambe.'))),
    h('div', { class: 'sheet' }, on.map(card)),
    off.length ? h('div', { class: 'divider' }, h('h2', {}, 'Altre persone'), h('p', { class: 'hint' }, 'Passanti, addetti, fotografi. Clicca su un volto per includerlo.')) : null,
    off.length ? h('div', { class: 'sheet' }, off.map((p, i) => card(p, i + on.length))) : null);
}

// ---------- clips ----------
let drawn = '';
function drawClips() {
  const box = $('#clips'), sig = `${S.phase}|${S.clips.length}|${S.batch?.dir}`;
  if (sig === drawn && box.childElementCount) return;
  drawn = sig;
  if (!S.clips.length) { fill(box, h('div', { class: 'empty' }, h('h1', {}, S.phase === 'rendering' ? 'Le prime clip arrivano tra poco' : 'Ancora nessuna clip'), h('p', {}, S.phase === 'rendering' ? 'Ogni clip compare qui appena è pronta, già utilizzabile.' : 'Scegli i volti e premi “Crea le clip”.'))); return; }
  const b = S.batch || {}, done = S.phase === 'done';
  const by = new Map();
  for (const c of S.clips) by.set(c.id.split('-')[0], [...(by.get(c.id.split('-')[0]) || []), c]);
  fill(box, h('div', { class: 'head' }, h('div', {}, h('h1', {}, done ? 'Clip pronte' : 'Clip già pronte')), h('button', { class: 'btn', onclick: () => quiet(appCall('reveal', b.dir)) }, 'Apri la cartella')),
    h('div', { class: 'summary' }, h('div', {}, h('b', {}, S.clips.length), h('span', {}, S.clips.length === 1 ? 'clip' : 'clip diverse')), h('div', {}, h('b', {}, S.clips.reduce((a, c) => a + c.files.length, 0)), h('span', {}, 'file')), done && b.elapsed ? h('div', {}, h('b', {}, dur(b.elapsed)), h('span', {}, `per ${dur(b.footage)} di girato`)) : null),
    [...by.values()].map((list) => [h('h2', {}, list[0].shot), list.sort((x, y) => x.start - y.start).map((c) => h('div', { class: 'clip' },
      h('div', {}, h('div', {}, c.people.join(', ') || 'Senza nome'), h('div', { class: 'meta' }, `da ${clock(c.start)} a ${clock(c.end)}${c.note ? ` · ${c.note}` : ''}`)),
      h('div', { class: 'files' }, c.files.map((f) => h('button', { title: f.name, onclick: () => quiet(appCall('reveal', f.file)) }, h('span', { class: `fmt ${f.orientation}` }), `${f.orientation === 'H' ? 'Orizzontale' : 'Verticale'}${f.slomo ? ' slomo' : ''}`)))))]).flat(2));
}

// ---------- side, progress, alerts ----------
function drawSide() {
  const st = S.settings;
  for (const i of $$('#side [data-set]')) { if (document.activeElement !== i) i.value = st[i.dataset.set] ?? ''; i.disabled = working(); }
  for (const b of $$('[data-auto]')) { b.setAttribute('aria-checked', String(String(st.auto) === b.dataset.auto)); b.disabled = working(); }
  $('#autoHint').textContent = st.auto ? 'Il programma sceglie chi è al centro degli shot e chi è già in rubrica, poi crea le clip senza fermarsi.' : 'Ti mostro tutti i volti, con i più probabili già cerchiati. Tu confermi.';
  $('#outDir').textContent = st.outputDir || 'Scegli una cartella'; $('#outDir').title = st.outputDir; $('#outDir').disabled = working();
  const a = $('#action'), ready = S.shots.some((s) => s.info), review = ['review', 'done'].includes(S.phase) && people.length;
  a.dataset.do = review && !(st.auto && S.phase !== 'done' && !people.some((p) => p.selected)) ? 'render' : 'analyze';
  if (review && step === 'shots' && S.phase === 'review' && !st.auto) a.dataset.do = 'faces';
  if (S.phase === 'done' && step === 'clips') a.dataset.do = 'new';
  a.textContent = working() ? 'Sto lavorando' : { render: 'Crea le clip', faces: 'Scegli i volti', new: 'Nuovo lavoro', analyze: st.auto ? 'Trova i volti e crea le clip' : 'Trova i volti' }[a.dataset.do];
  a.disabled = working() || (a.dataset.do !== 'new' && !ready) || (a.dataset.do === 'render' && (!people.some((p) => p.selected) || est?.clips === 0)) || S.shots.some((s) => s.status === 'reading');
  drawEstimate();
}
function drawEstimate() {
  const e = $('#estimate');
  if (working() || !est || a_() !== 'render') { e.replaceChildren(); return; }
  if (!est.clips) { e.textContent = people.some((p) => p.selected) ? `Nessun momento continuo di almeno ${n1(S.settings.minClip)} s con questi volti. Scegline altri o riduci la durata minima nelle impostazioni.` : 'Cerchia almeno un volto.'; return; }
  fill(e, h('b', {}, `${plural(est.clips, 'clip', 'clip')}, ${est.files} file`), ` · ${size(est.bytes)}`, est.eta ? h('div', {}, `Tempo previsto: ${about(est.eta)}`, est.eta > est.footage * 1.05 && est.footage > 120 ? `, più del girato (${dur(est.footage)}). ${S.engine && !S.engine.hardware ? 'Questo computer non ha una scheda video compatibile.' : 'Per accorciare, togli una versione nelle impostazioni.'}` : '') : '');
}
const a_ = () => $('#action').dataset.do;
let estTimer;
function refreshEstimate() {
  clearTimeout(estTimer);
  estTimer = setTimeout(async () => {
    if (!S || working() || !people.length) { est = null; return; }
    est = await window.api.engine('preview').catch(() => null); if (S) drawSide();
  }, 150);
}
function drawWork() {
  const w = $('#work'), p = S.progress; w.hidden = !working(); if (!p) return;
  $('.track b', w).style.width = `${p.value * 100}%`;
  $('.what', w).textContent = `${p.label}, ${Math.floor(p.value * 100)}%`;
  $('.eta', w).textContent = p.eta === null ? 'Calcolo il tempo' : `Mancano ${about(p.eta)}`;
}
function drawAlerts() {
  const list = [...local, ...(S?.notices || []).map((n) => ({ ...n, engine: true }))];
  $('#alerts').replaceChildren(...list.map((n) => h('div', { class: `alert ${n.level}`, role: n.level === 'error' ? 'alert' : null }, h('span', {}, n.text),
    (n.actions || []).map(([t, fn]) => h('button', { onclick: () => { local = local.filter((x) => x !== n && x.id !== n.id); drawAlerts(); fn(); } }, t)),
    h('button', { 'aria-label': 'Chiudi avviso', onclick: () => { if (n.engine) quiet(engine('dismiss', n.id)); else { local = local.filter((x) => x.id !== n.id); drawAlerts(); } } }, 'Chiudi'))));
}
function go(s) {
  step = s;
  for (const b of $$('#steps button')) b.dataset.step === s ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current');
  for (const x of ['shots', 'faces', 'clips']) $(`#${x}`).hidden = x !== s;
  $('#main').scrollTop = 0; if (S) draw();
}
function draw() { drawShots(); if (step === 'clips') drawClips(); drawSide(); drawWork(); drawAlerts(); }

// ---------- settings ----------
function set(patch) { return quiet(engine('setSettings', patch).then((s) => { S.settings = s; refreshEstimate(); drawSide(); })); }
function opt(title, small, control) { return h('div', { class: 'opt' }, h('div', {}, title, small ? h('small', {}, small) : null), control); }
function sel(key, items) { const s = h('select', { onchange: (e) => set({ [key]: e.target.value }).then(openSettings), 'aria-label': key }, items.map(([v, l]) => h('option', { value: v }, l))); s.value = S.settings[key]; return s; }
function num(key, unit, min, max) { return h('span', { class: 'unit' }, h('input', { type: 'number', min, max, step: 1, value: S.settings[key], 'aria-label': key, onchange: (e) => set({ [key]: e.target.value }).then(() => { e.target.value = S.settings[key]; }) }), unit); }
function chk(key, label) { return h('label', {}, h('input', { type: 'checkbox', checked: S.settings[key], onchange: (e) => set({ [key]: e.target.checked }) }), label); }
function updateText() { return { idle: 'Controllo automatico attivo', checking: 'Controllo in corso', latest: 'Hai l’ultima versione', downloading: `Scarico la versione ${update.version || ''} (${Math.round(update.percent || 0)}%)`, ready: `La versione ${update.version} è pronta`, error: update.message }[update.status]; }
function openSettings() {
  const d = $('#settings'), top = $('.in', d)?.scrollTop || 0;
  fill(d, h('header', {}, h('h1', { id: 'setTitle' }, 'Impostazioni'), h('button', { class: 'btn', onclick: () => d.close() }, 'Fatto')), h('div', { class: 'in' },
    working() ? h('p', { class: 'hint', style: 'margin-top:16px' }, 'C’è un lavoro in corso: le modifiche valgono dal prossimo.') : null,
    h('h2', {}, 'Clip'),
    opt('Formati', null, h('div', { class: 'checks' }, chk('horizontal', 'Orizzontale'), chk('vertical', 'Verticale'))),
    opt('Velocità', null, h('div', { class: 'checks' }, chk('normal', 'Normale'), chk('slomo', 'Slow motion'))),
    opt('Durata minima', 'Più è breve, più clip ottieni. Vale per la velocità normale.', num('minClip', 'secondi', 2, 60)),
    opt('Durata massima', null, num('maxClip', 'secondi', 2, 120)),
    opt('Audio nelle clip a velocità normale', 'Le versioni slomo sono sempre mute.', h('div', { class: 'checks' }, chk('audio', 'Mantieni l’audio originale'))),
    h('h2', {}, 'Slow motion'),
    opt('Velocità dello slomo', '30% significa rallentato del 70%.', num('slomoPercent', '%', 10, 80)),
    opt('Shot non girati a 100 fps', 'A 120 fps il 30% esatto va a scatti: la versione fluida usa il 25%.', sel('slomoMode', [['fluida', 'Sempre fluido'], ['esatta', 'Percentuale esatta']])),
    opt('Slomo orizzontale senza ricompressione', 'Quando il file lo permette usa i fotogrammi originali: qualità identica e molto più veloce.', h('div', { class: 'checks' }, chk('lossless', 'Attivo'))),
    h('h2', {}, 'Video'),
    opt('Formato file', 'H.264 si apre ovunque. ProRes occupa circa 7 volte tanto.', sel('codec', [['h264', 'H.264 (.mp4)'], ['hevc', 'HEVC 10 bit (.mp4)'], ['prores', 'ProRes 422 HQ (.mov)']])),
    opt('Qualità', null, sel('quality', [['massima', 'Massima (100 Mbit/s)'], ['alta', 'Alta (60 Mbit/s)'], ['leggera', 'Leggera (35 Mbit/s)']])),
    opt('Colore', 'Automatico converte S-Log3, HLG e PQ quando la macchina lo dichiara. Per gli altri Log scegli il profilo.', sel('profile', S.profiles.map((p) => [p.id, p.label]))),
    S.settings.profile === 'custom' || S.settings.lutFile || S.shots.some((s) => s.profileOverride === 'custom') ? opt('LUT personale', S.settings.lutFile ? S.settings.lutFile.split(/[\\/]/).pop() : 'Nessun file scelto', h('button', { class: 'btn', onclick: async () => { const f = await appCall('pickLut'); if (f) await set({ lutFile: f }); openSettings(); } }, 'Scegli il file .cube')) : null,
    h('h2', {}, 'Volti'),
    opt('Grandezza minima del volto', 'Rispetto all’altezza dell’immagine. Sotto questa soglia il personaggio è troppo lontano.', num('minFace', '%', 1, 40)),
    opt('Ricorda i personaggi nominati', 'I volti restano solo su questo computer.', h('div', { class: 'checks' }, chk('remember', 'Attivo'))),
    h('h2', {}, 'Programma'),
    opt(`CobraCut ${about_.version}`, updateText(), update.status === 'ready' ? h('button', { class: 'primary', onclick: installUpdate }, 'Riavvia e aggiorna') : h('button', { class: 'btn', disabled: ['checking', 'downloading'].includes(update.status), onclick: () => quiet(appCall('checkUpdate')) }, 'Cerca aggiornamenti')),
    opt('Video', S.engine ? `${S.engine.hardware ? 'Accelerazione della scheda video attiva' : 'Solo processore, più lento'} (${S.engine.encoder}, ${Math.round(S.engine.fps)} fps in 4K)` : 'Verifica in corso', h('span')),
    opt('Report dei problemi', 'Si creano da soli. Non contengono volti, nomi o filmati.', h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => quiet(appCall('openReports')) }, 'Apri'), h('button', { class: 'btn', onclick: async () => { const f = await appCall('makeReport'); await quiet(appCall('sendReport', f)); } }, 'Crea e invia')))));
  if (!d.open) d.showModal(); $('.in', d).scrollTop = top;
}
const installUpdate = () => quiet(appCall('installUpdate'));

// ---------- address book ----------
async function openBook(list) {
  const d = $('#book'); list = Array.isArray(list) ? list : await engine('bookList');
  fill(d, h('header', {}, h('h1', { id: 'bookTitle' }, 'Rubrica dei personaggi'), h('button', { class: 'btn', onclick: () => d.close() }, 'Fatto')), h('div', { class: 'in' },
    h('p', { class: 'hint', style: 'margin:16px 0' }, 'Chi è qui viene riconosciuto da solo in ogni nuovo lavoro. Puoi prepararla prima di un evento con una foto per persona, chiamando il file con il nome: “Monica Bellucci.jpg”. I volti restano solo su questo computer.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: async (e) => { const f = await appCall('pickPhotos'); if (!f.length) return; e.target.disabled = true; e.target.textContent = 'Leggo le foto'; const r = await engine('bookImport', f).catch(() => null); if (r) { toast(r.skipped.length ? 'warn' : 'info', `${plural(r.added, 'foto aggiunta', 'foto aggiunte')} alla rubrica.${r.skipped.length ? ` Saltate: ${r.skipped.slice(0, 5).join('; ')}.` : ''}`); } openBook(r?.list); } }, 'Aggiungi da foto')),
    h('div', { style: 'margin-top:14px' }, list.length ? list.map((p) => h('div', { class: 'person' }, h('img', { src: p.thumb, alt: '' }), h('input', { value: p.name, 'aria-label': 'Nome', onchange: (e) => quiet(engine('bookRename', p.id, e.target.value)) }), h('button', { class: 'quiet', onclick: async () => openBook(await engine('bookRemove', p.id)) }, 'Elimina'))) : h('p', { class: 'hint' }, 'La rubrica è vuota: si riempie da sola quando dai un nome ai volti.'))));
  if (!d.open) d.showModal();
}

// ---------- events ----------
let prev = null;
window.api.on((name, data) => {
  if (name === 'state') {
    const before = S?.phase; S = data; draw();
    if (before && before !== S.phase) {
      if (S.phase === 'review' && before === 'analyzing' && !S.settings.auto) go('faces');
      if (S.phase === 'rendering') go('clips');
      if (S.phase === 'done') { drawn = ''; go('clips'); }
      if (S.phase === 'review' || S.phase === 'done') refreshEstimate();
      drawFaces();
    }
    const sig = JSON.stringify(S.shots.map((s) => [s.captureOverride, s.profileOverride])); if (sig !== prev) { prev = sig; refreshEstimate(); }
  } else if (name === 'people') { if (!mute || data.length !== people.length) { people = data; drawFaces(); } if (S) { drawSide(); refreshEstimate(); } }
  else if (name === 'update') { update = data; if (data.status === 'ready') toast('info', `CobraCut ${data.version} è pronto da installare.`, [['Riavvia e aggiorna', installUpdate]], 'update'); if ($('#settings').open) openSettings(); }
  else if (name === 'report') toast('error', 'C’è stato un problema e ho preparato un report. Il lavoro va avanti.', [['Invia report', () => quiet(appCall('sendReport', data.report))]], 'report');
  else if (name === 'restarted') toast('warn', `Il motore video si è chiuso all’improvviso e l’ho riavviato${data.resumed ? ': riprendo da dove ero' : ''}. Il report è pronto.`, [['Invia report', () => quiet(appCall('sendReport', data.report))]], 'report');
  else if (name === 'fatal') toast('error', data.text, [['Invia report', () => quiet(appCall('sendReport', data.report))]], 'report');
});
$('#steps').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.step); });
$('#openSettings').onclick = openSettings; $('#openBook').onclick = () => quiet(openBook()); $('#stop').onclick = () => quiet(engine('cancel'));
$('#outDir').onclick = async () => { const f = await appCall('pickFolder', 'Dove salvo le clip?'); if (f) set({ outputDir: f }); };
$$('[data-set]').forEach((i) => i.addEventListener('change', () => set({ [i.dataset.set]: i.value.trim() })));
$$('[data-auto]').forEach((b) => b.addEventListener('click', () => set({ auto: b.dataset.auto === 'true' })));
$('#action').onclick = async () => {
  document.activeElement?.blur();
  const d = a_();
  if (d === 'faces') return go('faces');
  if (d === 'new') { await quiet(engine('reset')); return go('shots'); }
  if (d === 'analyze') { go('shots'); return quiet(window.api.engine('analyze').catch(() => {})); }
  quiet(engine('render'));
};
let depth = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); depth++; if (!working() && !document.querySelector('dialog[open]')) $('#drop').hidden = false; });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); depth = 0; $('#drop').hidden = true; if (!working()) addPaths([...e.dataTransfer.files].map((f) => window.api.pathOf(f)).filter(Boolean)); });

if (window.api.platform === 'darwin') document.body.classList.add('mac');
go('shots');
(async () => {
  about_ = await window.api.app('info'); update = about_.update;
  const p = await window.api.engine('pendingSession').catch(() => null);
  S = await window.api.engine('snapshot'); people = await window.api.engine('peopleView'); draw(); drawFaces();
  if (p && !S.shots.length) toast('info', `${p.interrupted ? 'L’ultimo lavoro si è interrotto' : 'Hai un lavoro lasciato a metà'} (${plural(p.shots, 'shot', 'shot')}).`, [['Riprendi', () => quiet(engine('resume'))]], 'resume');
})();
