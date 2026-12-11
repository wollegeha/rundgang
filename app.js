'use strict';
/* Rundgang – Begehungs- und Tagesberichte. Daten bleiben im Browser (IndexedDB). */
{
const APP = 'Rundgang';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = s => { if (!s) return ''; const [y,m,d] = s.split('-'); return `${d}.${m}.${y}`; };
const STATUS = { ok: 'OK', mangel: 'Mangel', hinweis: 'Hinweis' };
const PLURAL = { ok: 'OK', mangel: 'Mängel', hinweis: 'Hinweise', feststellung: 'Feststellungen' };
const SINGULAR = { ...STATUS, feststellung: 'Feststellung' };
const count = (n, k) => `${n} ${n === 1 ? SINGULAR[k] : PLURAL[k]}`;
const TYPES = { begehung: 'Begehungsbericht', tages: 'Tagesbericht' };
const TYPES_KURZ = { begehung: 'Begehung', tages: 'Tagesbericht' };
// Benennung je Projekt: 'nummer' (Begehungsbericht Nr. 3) oder 'datum' (Begehung vom 11.12.2026)
const byDate = p => p?.naming === 'datum';
const reportTitle = (p, r) => byDate(p) ? `${TYPES_KURZ[r.type]} vom ${fmtDate(r.date)}` : `${TYPES[r.type]} Nr. ${r.nr}`;
const reportFile = (p, r) => byDate(p) ? `${TYPES_KURZ[r.type]}_${r.date}` : `${TYPES[r.type]}_${r.nr}_${r.date}`;
const fromLabel = (p, e, r) => byDate(p) && e.fromDate ? `${TYPES_KURZ[r.type]} vom ${fmtDate(e.fromDate)}` : e.fromNr ? `Nr. ${e.fromNr}` : e.fromDate ? `vom ${fmtDate(e.fromDate)}` : '';
const FUNKTIONEN = ['Auftraggeber','Vorhabenträger','Ausführende Firma','Netzbetreiber','Bauüberwachung','Bauherr','Projektsteuerung','Architekt / Planer','Bauleitung','Objektüberwachung','SiGeKo','Tragwerksplanung','Prüfingenieur','Rohbau','Erdbau / Tiefbau','Gerüstbau','Zimmerer','Dachdecker','Elektro','Heizung / Lüftung / Sanitär','Trockenbau','Fenster / Fassade','Estrich','Maler','Fliesen','Aufzug','Abbruch','Vermessung'];

/* ---------- Projektkopf: drei Parteien mit umbenennbarer Bezeichnung ---------- */
const PARTY_DEFAULT = [['bauherr', 'Auftraggeber'], ['vt', 'Vorhabenträger'], ['af', 'Ausführende Firma']];
function parties(p) {
  if (!p.parties) { // ältere Projekte: Bauherr wird zum Auftraggeber (id bleibt für Anwesenheit erhalten)
    const b = p.bauherr || {};
    p.parties = PARTY_DEFAULT.map(([id, label], i) => ({ id, label, name: i ? '' : b.name || '', contact: i ? '' : b.contact || '', address: i ? '' : b.address || '', mail: i ? '' : b.mail || '', tel: i ? '' : b.tel || '' }));
    delete p.bauherr;
  }
  return p.parties;
}
const filled = x => x.name || x.contact || x.mail;

/* ---------- Speicher ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('rundgang', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('projects', { keyPath: 'id' });
        d.createObjectStore('reports', { keyPath: 'id' }).createIndex('project', 'projectId');
        d.createObjectStore('photos', { keyPath: 'id' });
        d.createObjectStore('settings', { keyPath: 'key' });
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode); const s = t.objectStore(store);
      const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error);
    });
  },
  get: (st, id) => DB.tx(st, 'readonly', s => s.get(id)),
  all: st => DB.tx(st, 'readonly', s => s.getAll()),
  put: (st, v) => DB.tx(st, 'readwrite', s => s.put(v)),
  del: (st, id) => DB.tx(st, 'readwrite', s => s.delete(id)),
  byProject: pid => DB.tx('reports', 'readonly', s => s.index('project').getAll(pid)),
};
const DEFAULT_CLOSING = 'Dieses Protokoll wurde elektronisch erstellt und ist ohne Unterschrift gültig. Einwände gegen den Inhalt sind innerhalb von 7 Tagen nach Zugang schriftlich mitzuteilen, andernfalls gilt das Protokoll als anerkannt.';
const closingOf = (p, me) => (p.closing ?? me.closing ?? DEFAULT_CLOSING).trim();
async function getSettings() { return (await DB.get('settings', 'me')) || { key: 'me', name: '', funktion: 'Bauüberwachung', firma: '', mail: '', tel: '' }; }

/* ---------- Hilfen ---------- */
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
const saveTimers = {};
function debounce(key, fn, ms = 400) { clearTimeout(saveTimers[key]); saveTimers[key] = setTimeout(fn, ms); }
const urls = new Map();
function photoURL(id, blob) { if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob)); return urls.get(id); }
function blobToDataURL(b) { return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
async function shrink(blobOrUrl, max, q = 0.82) {
  const src = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  const img = await loadImg(src);
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  if (typeof blobOrUrl !== 'string') URL.revokeObjectURL(src);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
  return { blob, w: c.width, h: c.height };
}

/* ---------- Standort, Adresse, Karte, Wetter ---------- */
function getPos() {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }),
      () => res(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
  });
}
async function reverseGeo(lat, lon) {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1&accept-language=de`);
  if (!r.ok) throw new Error('Adresse nicht gefunden');
  const a = (await r.json()).address || {};
  const street = a.road || a.pedestrian || a.footway || a.path || a.square || a.place || '';
  const city = a.city || a.town || a.village || a.municipality || '';
  const line1 = [street, a.house_number].filter(Boolean).join(' ');
  const line2 = [a.postcode, city].filter(Boolean).join(' ');
  return [line1, line2].filter(Boolean).join(', ');
}
async function staticMap(lat, lon, acc = 0, z = 17, W = 400, H = 400) {
  const n = 2 ** z, T = 256;
  const x = (lon + 180) / 360 * n * T;
  const lr = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * n * T;
  const x0 = x - W / 2, y0 = y - H / 2;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.fillStyle = '#e9e5dc'; g.fillRect(0, 0, W, H);
  const jobs = []; let ok = 0;
  for (let tx = Math.floor(x0 / T); tx <= Math.floor((x0 + W) / T); tx++)
    for (let ty = Math.floor(y0 / T); ty <= Math.floor((y0 + H) / T); ty++)
      jobs.push(new Promise(res => {
        const im = new Image(); im.crossOrigin = 'anonymous';
        im.onload = () => { g.drawImage(im, tx * T - x0, ty * T - y0); ok++; res(); };
        im.onerror = res;
        im.src = `https://tile.openstreetmap.org/${z}/${((tx % n) + n) % n}/${ty}.png`;
      }));
  await Promise.all(jobs);
  if (!ok) return null;
  const mpp = 156543.03 * Math.cos(lr) / n;
  const rad = acc / mpp;
  if (rad > 6) { g.beginPath(); g.arc(W/2, H/2, Math.min(rad, W/2), 0, 7); g.fillStyle = 'rgba(214,52,42,.12)'; g.fill(); g.strokeStyle = 'rgba(214,52,42,.5)'; g.lineWidth = 2; g.stroke(); }
  // Nadel
  const cx = W / 2, cy = H / 2;
  g.save(); g.translate(cx, cy);
  g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-6, -14, -16, -22, -16, -34); g.arc(0, -34, 16, Math.PI, 0); g.bezierCurveTo(16, -22, 6, -14, 0, 0);
  g.fillStyle = '#d6342a'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.fill(); g.stroke();
  g.beginPath(); g.arc(0, -34, 6, 0, 7); g.fillStyle = '#fff'; g.fill(); g.restore();
  g.font = '13px sans-serif'; const att = '© OpenStreetMap-Mitwirkende'; const tw = g.measureText(att).width;
  g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(W - tw - 10, H - 20, tw + 10, 20); g.fillStyle = '#333'; g.fillText(att, W - tw - 5, H - 6);
  return c.toDataURL('image/jpeg', 0.85);
}
const WMO = {0:'klar',1:'überwiegend klar',2:'teilweise bewölkt',3:'bedeckt',45:'Nebel',48:'Nebel mit Reif',51:'leichter Nieselregen',53:'Nieselregen',55:'starker Nieselregen',56:'gefrierender Nieselregen',57:'gefrierender Nieselregen',61:'leichter Regen',63:'Regen',65:'starker Regen',66:'gefrierender Regen',67:'gefrierender Regen',71:'leichter Schneefall',73:'Schneefall',75:'starker Schneefall',77:'Schneegriesel',80:'leichte Regenschauer',81:'Regenschauer',82:'heftige Regenschauer',85:'Schneeschauer',86:'starke Schneeschauer',95:'Gewitter',96:'Gewitter mit Hagel',99:'schweres Gewitter mit Hagel'};
async function fetchWeather(lat, lon) {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,wind_speed_10m,precipitation,relative_humidity_2m&wind_speed_unit=kmh&timezone=auto`);
  if (!r.ok) throw new Error('Wetter nicht verfügbar');
  const c = (await r.json()).current;
  return { text: `${WMO[c.weather_code] || 'Wetter'}, Wind ${Math.round(c.wind_speed_10m)} km/h, Luftfeuchte ${Math.round(c.relative_humidity_2m)} %`, temp: `${Math.round(c.temperature_2m)} °C` };
}

/* ---------- Routing ---------- */
const view = $('#view');
function go(h) { location.hash = h; }
function setHead(title, back) { $('#title').textContent = title; $('#back').hidden = !back; $('#back').onclick = () => go(back); }
async function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  window.scrollTo(0, 0);
  try {
    if (p[0] === 'p' && p[2] === 'edit') return await viewProjectEdit(p[1]);
    if (p[0] === 'p' && p[1]) return await viewProject(p[1]);
    if (p[0] === 'r' && p[1]) return await viewReport(p[1]);
    if (p[0] === 'e' && p[2]) return await viewEntry(p[1], p[2]);
    if (p[0] === 'settings') return await viewSettings();
    return await viewHome();
  } catch (e) { console.error(e); view.innerHTML = `<div class="empty">Fehler: ${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', route);
$('#menu').onclick = () => go('#/settings');

const ICON = {
  cam: '<svg viewBox="0 0 24 24"><path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="4"/></svg>',
  pdf: '<svg viewBox="0 0 24 24"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 14h6M9 18h6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 8l5-5 5 5M5 13v8h14v-8"/></svg>',
  img: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-6-6-9 9"/></svg>',
  loc: '<svg viewBox="0 0 24 24"><path d="M12 21s7-7 7-12a7 7 0 10-14 0c0 5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/></svg>',
};

/* ---------- Startseite: Projekte ---------- */
async function viewHome() {
  setHead(APP, null);
  const projects = (await DB.all('projects')).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  view.innerHTML = `
    ${projects.length ? `<h2>Projekte</h2><div class="list">${projects.map(p => `
      <a class="item" href="#/p/${esc(p.id)}"><div class="grow"><div class="t">${esc(p.name || 'Ohne Namen')}</div>
      <div class="s">${esc([p.address, parties(p)[0].name].filter(Boolean).join(' · '))}</div></div></a>`).join('')}</div>`
    : `<div class="empty"><p><b>Noch kein Projekt.</b></p><p>Lege ein Projekt mit Auftraggeber und Beteiligten an. Danach kannst du Begehungs- und Tagesberichte mit Fotos erstellen.</p></div>`}
    <div class="actions"><button class="btn primary" id="newP">${ICON.plus}Neues Projekt</button></div>`;
  $('#newP').onclick = async () => {
    const p = { id: uid(), naming: (await getSettings()).naming || 'nummer', name: '', address: '', number: '', participants: [], created: Date.now(), updated: Date.now() };
    parties(p); await DB.put('projects', p); go(`#/p/${p.id}/edit`);
  };
}

/* ---------- Projekt bearbeiten ---------- */
async function viewProjectEdit(id) {
  const p = await DB.get('projects', id); if (!p) return go('#/');
  setHead(p.name || 'Neues Projekt', `#/p/${id}`);
  const partHTML = (x, i) => `
    <div class="part" data-i="${i}">
      <div class="row"><div><label>Firma</label><input data-k="firma" value="${esc(x.firma)}"></div>
      <div><label>Funktion / Gewerk</label><input data-k="funktion" list="fkt" value="${esc(x.funktion)}"></div></div>
      <div class="row"><div><label>Ansprechpartner</label><input data-k="name" value="${esc(x.name)}"></div>
      <div><label>Telefon</label><input data-k="tel" type="tel" value="${esc(x.tel)}"></div></div>
      <label>E-Mail</label><input data-k="mail" type="email" inputmode="email" value="${esc(x.mail)}">
      <div style="margin-top:8px"><button class="btn small danger" data-del="${i}">Beteiligten entfernen</button></div>
    </div>`;
  view.innerHTML = `
    <datalist id="fkt">${FUNKTIONEN.map(f => `<option value="${esc(f)}">`).join('')}</datalist>
    <h2>Bauvorhaben</h2>
    <div class="card">
      <label>Projektname</label><input id="pName" value="${esc(p.name)}" placeholder="z. B. Neubau Wohnanlage Lindenhof">
      <div class="row3"><div><label>Baustellenadresse</label><input id="pAddr" value="${esc(p.address)}"></div>
      <div><label>Projekt-Nr.</label><input id="pNum" value="${esc(p.number)}"></div></div>
      <label for="pNaming">Berichte benennen</label>
      <select id="pNaming"><option value="nummer" ${byDate(p) ? '' : 'selected'}>Mit Nummer – „Begehungsbericht Nr. 3“</option>
      <option value="datum" ${byDate(p) ? 'selected' : ''}>Mit Datum – „Begehung vom 11.12.2026“</option></select>
    </div>
    ${parties(p).map((x, i) => `<h2 data-ph="${i}">${esc(x.label || 'Partei')}</h2>
    <div class="card">
      <label>Bezeichnung im Bericht</label><input data-pi="${i}" data-k="label" list="fkt" value="${esc(x.label)}">
      <label>Name / Firma</label><input data-pi="${i}" data-k="name" value="${esc(x.name)}">
      <div class="row"><div><label>Ansprechpartner</label><input data-pi="${i}" data-k="contact" value="${esc(x.contact)}"></div>
      <div><label>Telefon</label><input data-pi="${i}" data-k="tel" type="tel" value="${esc(x.tel)}"></div></div>
      <label>Anschrift</label><input data-pi="${i}" data-k="address" value="${esc(x.address)}">
      <label>E-Mail</label><input data-pi="${i}" data-k="mail" type="email" inputmode="email" value="${esc(x.mail)}">
    </div>`).join('')}
    <p class="muted" style="margin:4px">Leere Felder erscheinen nicht im Bericht. Die Bezeichnungen kannst du frei ändern, z. B. in „Bauherr“ oder „Netzbetreiber“.</p>
    <h2>Schlussvermerk im PDF</h2>
    <div class="card"><textarea id="pClosing" style="min-height:120px">${esc(closingOf(p, await getSettings()))}</textarea>
      <p class="muted" style="margin-bottom:0">Steht am Ende jedes Berichts dieses Projekts. Leer lassen, wenn du stattdessen eine Unterschriftslinie möchtest.</p></div>
    <h2>Beteiligte</h2>
    <div class="card" id="parts">${p.participants.length ? p.participants.map(partHTML).join('') : '<div class="muted">Noch keine Beteiligten.</div>'}
      <div style="margin-top:12px"><button class="btn wide" id="addPart">${ICON.plus}Beteiligten hinzufügen</button></div></div>
    <div style="margin-top:20px"><button class="btn danger wide" id="delP">Projekt löschen</button></div>
    <div class="actions"><button class="btn primary" id="done">Fertig</button></div>`;
  const save = () => { p.updated = Date.now(); debounce('p' + id, () => DB.put('projects', p)); };
  $('#pName').oninput = e => { p.name = e.target.value; $('#title').textContent = p.name || 'Neues Projekt'; save(); };
  $('#pAddr').oninput = e => { p.address = e.target.value; save(); };
  $('#pNum').oninput = e => { p.number = e.target.value; save(); };
  $('#pNaming').onchange = e => { p.naming = e.target.value; save(); };
  $('#pClosing').oninput = e => { p.closing = e.target.value; save(); };
  $$('[data-pi]').forEach(el => el.oninput = () => { const x = p.parties[+el.dataset.pi]; x[el.dataset.k] = el.value; if (el.dataset.k === 'label') $(`[data-ph="${el.dataset.pi}"]`).textContent = el.value || 'Partei'; save(); });
  $('#parts').oninput = e => { const row = e.target.closest('[data-i]'); if (!row || !e.target.dataset.k) return; p.participants[+row.dataset.i][e.target.dataset.k] = e.target.value; save(); };
  $('#parts').onclick = async e => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    if (!confirm('Diesen Beteiligten entfernen?')) return;
    p.participants.splice(+d.dataset.del, 1); await DB.put('projects', p); viewProjectEdit(id);
  };
  $('#addPart').onclick = async () => { p.participants.push({ id: uid(), firma: '', funktion: '', name: '', mail: '', tel: '' }); await DB.put('projects', p); await viewProjectEdit(id); const rows = $$('.part'); rows[rows.length - 1]?.scrollIntoView({ block: 'center' }); rows[rows.length - 1]?.querySelector('input')?.focus(); };
  $('#delP').onclick = async () => {
    if (!confirm('Projekt mit allen Berichten und Fotos löschen? Das kann nicht rückgängig gemacht werden.')) return;
    for (const r of await DB.byProject(id)) await deleteReport(r);
    await DB.del('projects', id); go('#/');
  };
  $('#done').onclick = async () => { clearTimeout(saveTimers['p' + id]); await DB.put('projects', p); go(`#/p/${id}`); };
}

/* ---------- Projekt ---------- */
function countStatus(r) { const c = { ok: 0, mangel: 0, hinweis: 0 }; (r.entries || []).forEach(e => { if (c[e.status] !== undefined) c[e.status]++; }); return c; }
async function viewProject(id) {
  const p = await DB.get('projects', id); if (!p) return go('#/');
  setHead(p.name || 'Projekt', '#/');
  const reports = (await DB.byProject(id)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const pts = parties(p).filter(filled);
  view.innerHTML = `
    <div class="card">
      <div class="t" style="font-weight:700;font-size:18px">${esc(p.name || 'Ohne Namen')}</div>
      <div class="muted">${esc([p.address, p.number && 'Nr. ' + p.number].filter(Boolean).join(' · '))}</div>
      ${pts.map((x, i) => `<div style="margin-top:${i ? 2 : 10}px"><b>${esc(x.label)}:</b> ${esc(x.name || '–')}${x.contact ? ', ' + esc(x.contact) : ''}</div>`).join('')}
      <div class="muted">${p.participants.length} Beteiligte</div>
      <div style="margin-top:12px"><a class="btn small" href="#/p/${esc(id)}/edit">Projekt und Beteiligte bearbeiten</a></div>
    </div>
    <h2>Berichte</h2>
    ${reports.length ? `<div class="list">${reports.map(r => { const c = countStatus(r); return `
      <a class="item" href="#/r/${esc(r.id)}"><div class="grow"><div class="t">${esc(reportTitle(p, r))}</div>
      <div class="s">${esc(fmtDate(r.date))}, ${esc(r.time)} Uhr · ${count((r.entries || []).length, 'feststellung')}</div>
      <div class="counts">${c.mangel ? `<span class="badge mangel">${count(c.mangel, 'mangel')}</span>` : ''}${c.hinweis ? `<span class="badge hinweis">${count(c.hinweis, 'hinweis')}</span>` : ''}${c.ok ? `<span class="badge ok">${c.ok} OK</span>` : ''}</div></div></a>`; }).join('')}</div>`
    : '<div class="empty">Noch keine Berichte in diesem Projekt.</div>'}
    <div class="actions"><button class="btn dark" id="newT">Tagesbericht</button><button class="btn primary" id="newB">${ICON.plus}Begehung</button></div>`;
  $('#newB').onclick = () => newReport(p, 'begehung', reports);
  $('#newT').onclick = () => newReport(p, 'tages', reports);
}
async function newReport(p, type, reports) {
  const prev = reports.filter(r => r.type === type);
  const r = { id: uid(), projectId: p.id, type, nr: prev.length ? Math.max(...prev.map(x => +x.nr || 0)) + 1 : 1,
    date: today(), time: nowTime(), weather: { text: '', temp: '' }, present: [], notes: '', entries: [], created: Date.now() };
  // offene Mängel aus dem letzten Bericht gleichen Typs anbieten
  const last = prev.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))[0];
  const open = last ? (last.entries || []).filter(e => e.status === 'mangel') : [];
  if (open.length && confirm(`${count(open.length, 'mangel')} aus „${reportTitle(p, last)}“ als „offen“ übernehmen?`)) {
    for (const e of open) {
      const ne = { ...e, id: uid(), fromNr: e.fromNr || last.nr, fromDate: e.fromDate || last.date, text: e.text };
      if (e.photoId) { const ph = await DB.get('photos', e.photoId); if (ph) { ne.photoId = uid(); await DB.put('photos', { ...ph, id: ne.photoId }); } }
      r.entries.push(ne);
    }
  }
  await DB.put('reports', r);
  p.updated = Date.now(); await DB.put('projects', p);
  go(`#/r/${r.id}`);
  refreshWeather(r, true);
}
async function refreshWeather(r, silent) {
  const pos = await getPos();
  if (!pos) { if (!silent) toast('Standort nicht verfügbar – Wetter bitte von Hand eintragen'); return; }
  try {
    const w = await fetchWeather(pos.lat, pos.lon);
    const cur = await DB.get('reports', r.id); cur.weather = w; await DB.put('reports', cur);
    const t = $('#wText'), tp = $('#wTemp');
    if (t && location.hash === `#/r/${r.id}`) { t.value = w.text; tp.value = w.temp; }
    toast('Wetter übernommen');
  } catch { toast('Wetter konnte nicht geladen werden'); }
}
async function deleteReport(r) { for (const e of r.entries || []) if (e.photoId) await DB.del('photos', e.photoId); await DB.del('reports', r.id); }

/* ---------- Bericht ---------- */
let currentReportId = null;
async function viewReport(id) {
  const r = await DB.get('reports', id); if (!r) return go('#/');
  const p = await DB.get('projects', r.projectId);
  currentReportId = id;
  setHead(reportTitle(p, r), `#/p/${r.projectId}`);
  const people = allPeople(p);
  const photos = {};
  for (const e of r.entries) if (e.photoId) { const ph = await DB.get('photos', e.photoId); if (ph) photos[e.id] = photoURL(ph.id, ph.blob); }
  view.innerHTML = `
    <div class="card">
      <div class="row"><div><label>Datum</label><input id="rDate" type="date" value="${esc(r.date)}"></div>
      <div><label>Uhrzeit</label><input id="rTime" type="time" value="${esc(r.time)}"></div></div>
      <div class="wx"><div class="grow"><label>Wetter</label><input id="wText" value="${esc(r.weather.text)}" placeholder="wird automatisch geholt"></div>
      <div style="width:90px"><label>Temp.</label><input id="wTemp" value="${esc(r.weather.temp)}"></div></div>
      <div style="margin-top:8px"><button class="btn small" id="wRef">${ICON.loc}Wetter neu holen</button></div>
    </div>
    <h2>Anwesend</h2>
    <div class="card">${people.length ? people.map(x => `<label class="chk"><input type="checkbox" data-pp="${esc(x.id)}" ${r.present.includes(x.id) ? 'checked' : ''}>
      <span><b>${esc(x.firma || x.name || '–')}</b> <span class="muted">${esc([x.funktion, x.name].filter(Boolean).join(', '))}</span></span></label>`).join('')
      : `<div class="muted">Keine Beteiligten im Projekt. <a href="#/p/${esc(p.id)}/edit">Jetzt anlegen</a></div>`}</div>
    <h2>Verteiler – bekommt das Protokoll</h2>
    <div class="card">${people.some(x => x.mail) ? people.filter(x => x.mail).map(x => `<label class="chk"><input type="checkbox" data-rc="${esc(x.id)}" ${recipients(p, r).some(y => y.id === x.id) ? 'checked' : ''}>
      <span><b>${esc(x.firma || x.name || '–')}</b> <span class="muted">${esc(x.mail)}</span></span></label>`).join('')
      : `<div class="muted">Noch keine Mail-Adressen im Projekt hinterlegt.</div>`}</div>
    <h2>Allgemeine Bemerkungen</h2>
    <div class="card"><textarea id="rNotes" placeholder="z. B. Baufortschritt, Anzahl Arbeitskräfte, Besprechungsergebnisse">${esc(r.notes)}</textarea></div>
    <h2>Feststellungen (${r.entries.length})</h2>
    ${r.entries.length ? `<div class="list">${r.entries.map((e, i) => `
      <a class="item" href="#/e/${esc(id)}/${esc(e.id)}"><span class="stripe ${esc(e.status)}"></span>
      ${photos[e.id] ? `<img class="thumb" src="${photos[e.id]}" alt="">` : '<span class="thumb"></span>'}
      <div class="grow"><div class="t">${i + 1}. ${e.status ? `<span class="badge ${esc(e.status)}">${esc(STATUS[e.status])}</span>` : '<span class="badge">ohne Einstufung</span>'}${fromLabel(p, e, r) ? ` <span class="muted">aus ${esc(fromLabel(p, e, r))}</span>` : ''}</div>
      <div class="s">${esc((e.text || 'Noch kein Text').slice(0, 90))}</div>
      <div class="s">${esc(e.address || (e.lat ? 'Adresse wird ermittelt …' : ''))}</div></div></a>`).join('')}</div>`
    : '<div class="empty">Tippe auf „Foto“, um die erste Feststellung aufzunehmen.</div>'}
    <div class="flex" style="margin-top:14px"><button class="btn" id="gal2">${ICON.img}Aus Galerie</button><button class="btn" id="noPhoto">${ICON.plus}Ohne Foto</button></div>
    <div style="margin-top:24px"><button class="btn danger wide" id="delR">Bericht löschen</button></div>
    <div class="actions"><button class="btn dark" id="pdf">${ICON.pdf}PDF</button><button class="btn primary" id="shoot">${ICON.cam}Foto</button></div>`;
  const save = () => debounce('r' + id, async () => { const cur = await DB.get('reports', id); Object.assign(cur, { date: r.date, time: r.time, weather: { text: $('#wText')?.value ?? cur.weather.text, temp: $('#wTemp')?.value ?? cur.weather.temp }, present: r.present, recipients: r.recipients, notes: r.notes }); await DB.put('reports', cur); });
  $('#rDate').oninput = e => { r.date = e.target.value; save(); };
  $('#rTime').oninput = e => { r.time = e.target.value; save(); };
  $('#wText').oninput = e => { r.weather.text = e.target.value; save(); };
  $('#wTemp').oninput = e => { r.weather.temp = e.target.value; save(); };
  $('#rNotes').oninput = e => { r.notes = e.target.value; save(); };
  $$('[data-pp]').forEach(c => c.onchange = () => { r.present = $$('[data-pp]').filter(x => x.checked).map(x => x.dataset.pp); save(); });
  $$('[data-rc]').forEach(c => c.onchange = () => { r.recipients = $$('[data-rc]').filter(x => x.checked).map(x => x.dataset.rc); save(); });
  $('#wRef').onclick = () => { toast('Wetter wird geladen …'); refreshWeather(r); };
  $('#shoot').onclick = () => { $('#cam').value = ''; $('#cam').click(); };
  $('#gal2').onclick = () => { $('#gal').value = ''; $('#gal').click(); };
  $('#noPhoto').onclick = () => addEntry(id, null);
  $('#pdf').onclick = () => go(`#/e/${id}/pdf`);
  $('#delR').onclick = async () => { if (!confirm('Bericht mit allen Fotos löschen?')) return; await deleteReport(await DB.get('reports', id)); go(`#/p/${r.projectId}`); };
}
function allPeople(p) {
  const list = parties(p).filter(filled).map(x => ({ id: x.id, firma: x.name, funktion: x.label, name: x.contact, mail: x.mail, tel: x.tel }));
  return list.concat(p.participants || []);
}
// Verteiler je Bericht; ohne Auswahl bekommen alle mit Mail-Adresse das Protokoll
function recipients(p, r) {
  const withMail = allPeople(p).filter(x => x.mail);
  return r.recipients ? withMail.filter(x => r.recipients.includes(x.id)) : withMail;
}
for (const inp of ['#cam', '#gal']) $(inp).addEventListener('change', e => { const f = e.target.files[0]; if (f && currentReportId) addEntry(currentReportId, f); });

async function addEntry(reportId, file) {
  const r = await DB.get('reports', reportId);
  const e = { id: uid(), status: '', text: '', responsible: '', due: '', created: Date.now() };
  let exifPos = null;
  if (file) {
    toast('Foto wird gespeichert …', 1200);
    try { const g = await exifr.gps(file); if (g && isFinite(g.latitude)) exifPos = { lat: g.latitude, lon: g.longitude, acc: 0 }; } catch {}
    const { blob, w, h } = await shrink(file, 1800);
    e.photoId = uid();
    await DB.put('photos', { id: e.photoId, blob, w, h });
  }
  r.entries.push(e); await DB.put('reports', r);
  go(`#/e/${reportId}/${e.id}`);
  locate(reportId, e.id, exifPos);
}
async function locate(reportId, entryId, pos) {
  const upd = async patch => { const r = await DB.get('reports', reportId); const e = r?.entries.find(x => x.id === entryId); if (!e) return; Object.assign(e, patch); await DB.put('reports', r); if (location.hash === `#/e/${reportId}/${entryId}`) renderLoc(e); };
  await upd({ locState: 'suche' });
  pos = pos || await getPos();
  if (!pos) return upd({ locState: 'fehlt' });
  await upd({ lat: pos.lat, lon: pos.lon, acc: pos.acc, locState: 'adresse' });
  const [addr, map] = await Promise.allSettled([reverseGeo(pos.lat, pos.lon), staticMap(pos.lat, pos.lon, pos.acc)]);
  await upd({ address: addr.status === 'fulfilled' ? addr.value : '', map: map.status === 'fulfilled' ? map.value : null, locState: 'fertig' });
}
function renderLoc(e) {
  const box = $('#loc'); if (!box) return;
  const st = { suche: 'Standort wird bestimmt …', adresse: 'Adresse und Karte werden geladen …', fehlt: 'Kein Standort. Ortung im Browser erlauben und erneut versuchen.' }[e.locState];
  box.innerHTML = `<div class="loc">${e.map ? `<img src="${e.map}" alt="Karte">` : ''}<div class="grow">
    ${st && e.locState !== 'fertig' ? `<div class="muted">${esc(st)}</div>` : ''}
    <label for="eAddr" style="margin-top:0">Adresse</label><input id="eAddr" value="${esc(e.address || '')}" placeholder="Straße Hausnummer, PLZ Ort">
    ${e.lat ? `<div class="muted" style="margin-top:6px">${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}${e.acc ? ` (± ${e.acc} m)` : ''}</div>` : ''}
    <button class="btn small" id="reloc" style="margin-top:8px">${ICON.loc}Standort neu</button></div></div>`;
  $('#eAddr').oninput = ev => debounce('addr' + e.id, async () => { const r = await DB.get('reports', currentReportId); const x = r.entries.find(y => y.id === e.id); x.address = ev.target.value; await DB.put('reports', r); });
  $('#reloc').onclick = () => locate(currentReportId, e.id, null);
}

/* ---------- Feststellung ---------- */
async function viewEntry(reportId, entryId) {
  if (entryId === 'pdf') return viewPdf(reportId);
  const r = await DB.get('reports', reportId); if (!r) return go('#/');
  const e = r.entries.find(x => x.id === entryId); if (!e) return go(`#/r/${reportId}`);
  const p = await DB.get('projects', r.projectId);
  currentReportId = reportId;
  const idx = r.entries.indexOf(e) + 1;
  setHead(`Feststellung ${idx}`, `#/r/${reportId}`);
  const ph = e.photoId ? await DB.get('photos', e.photoId) : null;
  view.innerHTML = `
    ${ph ? `<img class="photo" src="${photoURL(ph.id, ph.blob)}" alt="Foto">` : `<div class="card"><button class="btn wide" id="addPh">${ICON.cam}Foto hinzufügen</button></div>`}
    <h2>Einstufung</h2>
    <div class="status">${Object.entries(STATUS).map(([k, v]) => `<button class="${k} ${e.status === k ? 'on' : ''}" data-st="${k}">${v}</button>`).join('')}</div>
    <h2>Beschreibung</h2>
    <div class="card"><textarea id="eText" placeholder="Was ist festgestellt worden? Was ist zu tun?">${esc(e.text)}</textarea>
      <div class="row"><div><label>Zuständig</label><select id="eResp"><option value="">–</option>${allPeople(p).map(x => `<option value="${esc(x.id)}" ${e.responsible === x.id ? 'selected' : ''}>${esc([x.firma, x.funktion].filter(Boolean).join(' – ') || x.name)}</option>`).join('')}</select></div>
      <div><label>Frist</label><input id="eDue" type="date" value="${esc(e.due)}"></div></div>
    </div>
    <h2>Standort</h2>
    <div class="card" id="loc"></div>
    <div style="margin-top:20px"><button class="btn danger wide" id="delE">Feststellung löschen</button></div>
    <div class="actions"><button class="btn dark" id="next">${ICON.cam}Nächstes Foto</button><button class="btn primary" id="ok">Fertig</button></div>`;
  renderLoc(e);
  const save = () => debounce('e' + entryId, async () => { const cur = await DB.get('reports', reportId); const x = cur.entries.find(y => y.id === entryId); Object.assign(x, { status: e.status, text: e.text, responsible: e.responsible, due: e.due }); await DB.put('reports', cur); }, 250);
  $$('[data-st]').forEach(b => b.onclick = () => { e.status = b.dataset.st; $$('[data-st]').forEach(x => x.classList.toggle('on', x === b)); save(); });
  $('#eText').oninput = ev => { e.text = ev.target.value; save(); };
  $('#eResp').onchange = ev => { e.responsible = ev.target.value; save(); };
  $('#eDue').oninput = ev => { e.due = ev.target.value; save(); };
  const flush = async () => { clearTimeout(saveTimers['e' + entryId]); const cur = await DB.get('reports', reportId); const x = cur.entries.find(y => y.id === entryId); Object.assign(x, { status: e.status, text: e.text, responsible: e.responsible, due: e.due }); await DB.put('reports', cur); };
  $('#ok').onclick = async () => { await flush(); go(`#/r/${reportId}`); };
  $('#next').onclick = async () => { await flush(); $('#cam').value = ''; $('#cam').click(); };
  if ($('#addPh')) $('#addPh').onclick = () => { const inp = $('#cam'); inp.value = ''; inp.onchange = null; pendingPhotoFor = entryId; inp.click(); };
  $('#delE').onclick = async () => {
    if (!confirm('Feststellung löschen?')) return;
    const cur = await DB.get('reports', reportId); cur.entries = cur.entries.filter(x => x.id !== entryId); await DB.put('reports', cur);
    if (e.photoId) await DB.del('photos', e.photoId);
    go(`#/r/${reportId}`);
  };
}
let pendingPhotoFor = null;
$('#cam').addEventListener('change', async ev => {
  // Foto nachträglich an bestehende Feststellung hängen
  if (!pendingPhotoFor) return;
  ev.stopImmediatePropagation();
  const f = ev.target.files[0]; const entryId = pendingPhotoFor; pendingPhotoFor = null; if (!f) return;
  const { blob, w, h } = await shrink(f, 1800); const r = await DB.get('reports', currentReportId); const e = r.entries.find(x => x.id === entryId);
  e.photoId = uid(); await DB.put('photos', { id: e.photoId, blob, w, h }); await DB.put('reports', r); route();
}, true);

/* ---------- PDF ---------- */
async function viewPdf(reportId) {
  const r = await DB.get('reports', reportId); const p = await DB.get('projects', r.projectId);
  setHead('PDF-Bericht', `#/r/${reportId}`);
  view.innerHTML = `<div class="card"><b>${esc(reportTitle(p, r))}</b><div class="muted">${esc(p.name)} · ${esc(fmtDate(r.date))}</div>
    <div id="pdfState" style="margin-top:12px">PDF wird erstellt …</div></div>`;
  let blob;
  try {
    // fehlende Karten nachladen, solange online
    for (const e of r.entries) if (e.lat && !e.map) { try { e.map = await staticMap(e.lat, e.lon, e.acc); } catch {} }
    await DB.put('reports', r);
    blob = await buildPdf(p, r);
  } catch (err) { console.error(err); $('#pdfState').textContent = 'Fehler beim Erstellen: ' + err.message; return; }
  const name = `${reportFile(p, r)}_${(p.name || 'Projekt').replace(/[^\wäöüÄÖÜß-]+/g, '_')}.pdf`;
  const file = new File([blob], name, { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const mails = recipients(p, r).map(x => x.mail);
  $('#pdfState').innerHTML = `<div class="muted">${esc(name)} · ${(blob.size / 1024 / 1024).toFixed(1)} MB</div>
    <div class="flex" style="margin-top:12px"><a class="btn" href="${url}" target="_blank" rel="noopener">${ICON.pdf}Ansehen</a>
    <a class="btn" href="${url}" download="${esc(name)}">Speichern</a></div>
    ${mails.length ? `<h2 style="margin-left:0">Verteiler</h2><div class="muted" style="word-break:break-all">${esc(mails.join('; '))}</div>
    <button class="btn small" id="copyMails" style="margin-top:8px">Adressen kopieren</button>` : ''}`;
  view.insertAdjacentHTML('beforeend', `<div class="actions"><button class="btn primary" id="share">${ICON.share}Teilen / per Mail senden</button></div>`);
  $('#share').onclick = async () => {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name, text: `${reportTitle(p, r)} – ${p.name}${byDate(p) ? '' : ', ' + fmtDate(r.date)}` }); } catch {}
    } else { const a = document.createElement('a'); a.href = url; a.download = name; a.click(); toast('Teilen wird hier nicht unterstützt – PDF wurde gespeichert'); }
  };
  if ($('#copyMails')) $('#copyMails').onclick = async () => { try { await navigator.clipboard.writeText(mails.join('; ')); toast('Adressen kopiert – im Mailprogramm einfügen'); } catch { toast('Kopieren nicht möglich'); } };
}

async function buildPdf(p, r) {
  const { jsPDF } = window.jspdf;
  const me = await getSettings();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const M = 15, W = 210 - 2 * M, BOTTOM = 282;
  const col = { ok: [31, 157, 85], mangel: [214, 52, 42], hinweis: [217, 138, 0] };
  const title = reportTitle(p, r);
  let y = M;
  const ensure = h => { if (y + h > BOTTOM) { doc.addPage(); y = 22; } };
  const people = allPeople(p);

  // Kopf
  doc.setFillColor(31, 35, 40); doc.rect(0, 0, 210, 30, 'F'); doc.setFillColor(255, 196, 0); doc.rect(0, 30, 210, 1.5, 'F');
  doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text(title, M, 14);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(`${p.name || ''}${p.number ? '  ·  Projekt-Nr. ' + p.number : ''}`, M, 21);
  doc.text(`${fmtDate(r.date)}, ${r.time} Uhr`, 210 - M, 14, { align: 'right' });
  doc.setTextColor(20); y = 40;

  const kv = [['Bauvorhaben', [p.name, p.address].filter(Boolean).join(', ')],
    ...parties(p).filter(filled).map(x => [x.label || 'Partei', [x.name, x.contact && 'vertreten durch ' + x.contact, x.address].filter(Boolean).join(', ')]),
    ['Datum / Uhrzeit', `${fmtDate(r.date)}, ${r.time} Uhr`],
    ['Wetter', [r.weather.text, r.weather.temp].filter(Boolean).join(', ') || '–'],
    ['Erstellt von', [me.name, me.funktion, me.firma].filter(Boolean).join(', ') || '–']];
  doc.setFontSize(10);
  for (const [k, v] of kv) {
    const lines = doc.splitTextToSize(v || '–', W - 38);
    doc.setFont('helvetica', 'bold'); doc.text(k, M, y); doc.setFont('helvetica', 'normal'); doc.text(lines, M + 38, y);
    y += lines.length * 4.6 + 1.5;
  }

  // Teilnehmer / Verteiler
  if (people.length) {
    y += 4; doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Beteiligte und Verteiler', M, y); y += 6;
    const cx = [M, M + 44, M + 78, M + 110, M + 160, M + 171];
    const rcp = recipients(p, r).map(x => x.id);
    doc.setFontSize(8.5); doc.setFillColor(238, 240, 242); doc.rect(M, y - 4, W, 6, 'F');
    ['Firma', 'Funktion', 'Name', 'E-Mail', 'anw.', 'Vert.'].forEach((h, i) => doc.text(h, cx[i] + 1, y));
    doc.setFont('helvetica', 'normal'); y += 5;
    for (const x of people) {
      const cells = [x.firma, x.funktion, x.name, x.mail].map((t, i) => doc.splitTextToSize(t || '', (cx[i + 1] - cx[i]) - 2));
      const h = Math.max(...cells.map(c => c.length)) * 3.8 + 1.5;
      ensure(h);
      cells.forEach((c, i) => doc.text(c, cx[i] + 1, y));
      doc.text(r.present.includes(x.id) ? 'ja' : '–', cx[4] + 1, y);
      doc.text(rcp.includes(x.id) ? 'ja' : '–', cx[5] + 1, y);
      y += h; doc.setDrawColor(220); doc.line(M, y - 3, M + W, y - 3);
    }
  }

  if (r.notes) {
    y += 4; ensure(14); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Allgemeine Bemerkungen', M, y); y += 6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    for (const l of doc.splitTextToSize(r.notes, W)) { ensure(5); doc.text(l, M, y); y += 4.6; }
  }

  // Übersicht
  const c = countStatus(r);
  y += 4; ensure(16); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(`Feststellungen (${r.entries.length})`, M, y);
  let bx = M + 60;
  for (const k of ['mangel', 'hinweis', 'ok']) { if (!c[k]) continue; const t = count(c[k], k); doc.setFontSize(9); const tw = doc.getTextWidth(t) + 6; doc.setFillColor(...col[k]); doc.roundedRect(bx, y - 4.2, tw, 6, 3, 3, 'F'); doc.setTextColor(255); doc.text(t, bx + 3, y); doc.setTextColor(20); bx += tw + 3; }
  y += 6;

  // Einträge: Foto | Text | Karte + Adresse
  const PW = 72, PH = 54, MW = 42, TX = M + PW + 5, TW = W - PW - MW - 10, MX = M + W - MW;
  for (let i = 0; i < r.entries.length; i++) {
    const e = r.entries[i];
    doc.setFontSize(9.5); doc.setFont('helvetica', 'normal');
    const meta = [];
    const resp = people.find(x => x.id === e.responsible);
    if (resp) meta.push('Zuständig: ' + [resp.firma, resp.funktion].filter(Boolean).join(', '));
    if (e.due) meta.push('Frist: ' + fmtDate(e.due));
    if (fromLabel(p, e, r)) meta.push(`übernommen aus ${fromLabel(p, e, r)}`);
    const tl = doc.splitTextToSize(e.text || '', TW);
    const ml = doc.splitTextToSize(meta.join('\n'), TW);
    const addr = doc.splitTextToSize(e.address || (e.lat ? `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}` : ''), MW);
    const h = Math.max(PH, 10 + tl.length * 4.3 + ml.length * 4 + 4, MW + 3 + addr.length * 3.4) + 8;
    ensure(h);
    const top = y;
    // Nummer + Status
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(`${i + 1}.`, TX, top + 4);
    if (e.status) { doc.setFontSize(9); const t = STATUS[e.status].toUpperCase(); const tw = doc.getTextWidth(t) + 6; doc.setFillColor(...col[e.status]); doc.roundedRect(TX + 8, top, tw, 5.6, 2.8, 2.8, 'F'); doc.setTextColor(255); doc.text(t, TX + 11, top + 4); doc.setTextColor(20); doc.setDrawColor(...col[e.status]); doc.setLineWidth(1.2); doc.line(M - 3, top, M - 3, top + h - 8); doc.setLineWidth(0.2); }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.text(tl, TX, top + 11);
    doc.setFontSize(8.5); doc.setTextColor(90); doc.text(ml, TX, top + 12 + tl.length * 4.3 + 2); doc.setTextColor(20);
    if (e.photoId) {
      const ph = await DB.get('photos', e.photoId);
      if (ph) {
        const { blob, w, h: hh } = await shrink(ph.blob, 1100, 0.78);
        const k = Math.min(PW / w, PH / hh); const iw = w * k, ih = hh * k;
        doc.addImage(await blobToDataURL(blob), 'JPEG', M + (PW - iw) / 2, top + (PH - ih) / 2, iw, ih);
      }
    }
    if (e.map) { doc.addImage(e.map, 'JPEG', MX, top, MW, MW); doc.setDrawColor(200); doc.rect(MX, top, MW, MW); }
    if (addr.length) { doc.setFontSize(8); doc.setTextColor(60); doc.text(addr, MX, top + MW + 4); doc.setTextColor(20); }
    y = top + h; doc.setDrawColor(225); doc.line(M, y - 4, M + W, y - 4);
  }

  // Schlussvermerk oder Unterschriftslinie
  const closing = closingOf(p, me);
  const author = [me.name, me.funktion, me.firma].filter(Boolean).join(', ');
  if (closing) {
    doc.setFontSize(9); const cl = doc.splitTextToSize(closing, W);
    ensure(cl.length * 4.2 + 16); y += 4;
    if (author) { doc.setFont('helvetica', 'normal'); doc.text(`Aufgestellt: ${author}, ${fmtDate(r.date)}`, M, y); y += 7; }
    doc.setFont('helvetica', 'italic'); doc.setTextColor(70); doc.text(cl, M, y); doc.setTextColor(20); doc.setFont('helvetica', 'normal');
  } else {
    ensure(28); y += 10; doc.setDrawColor(120); doc.line(M, y + 8, M + 70, y + 8);
    doc.setFontSize(8.5); doc.text(author || 'Unterschrift', M, y + 12);
  }

  // Kopf- und Fußzeilen
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(110);
    if (i > 1) doc.text(`${p.name || ""} · ${title}${byDate(p) ? "" : " · " + fmtDate(r.date)}`, M, 12);
    doc.text(`Seite ${i} von ${n}`, 210 - M, 290, { align: 'right' });
    doc.text('Kartendaten © OpenStreetMap-Mitwirkende', M, 290);
  }
  return doc.output('blob');
}

/* ---------- Einstellungen, Sicherung ---------- */
async function viewSettings() {
  setHead('Einstellungen', '#/');
  const s = await getSettings();
  view.innerHTML = `
    <h2>Verfasser (erscheint im PDF)</h2>
    <div class="card">
      <div class="row"><div><label>Name</label><input data-s="name" value="${esc(s.name)}"></div><div><label>Funktion</label><input data-s="funktion" value="${esc(s.funktion)}"></div></div>
      <label>Firma / Büro</label><input data-s="firma" value="${esc(s.firma)}">
      <div class="row"><div><label>E-Mail</label><input data-s="mail" type="email" value="${esc(s.mail)}"></div><div><label>Telefon</label><input data-s="tel" type="tel" value="${esc(s.tel)}"></div></div>
    </div>
    <h2>Neue Projekte</h2>
    <div class="card"><label for="sNaming" style="margin-top:0">Berichte standardmäßig benennen</label>
      <select id="sNaming" data-s="naming"><option value="nummer" ${s.naming === 'datum' ? '' : 'selected'}>Mit Nummer – „Begehungsbericht Nr. 3“</option>
      <option value="datum" ${s.naming === 'datum' ? 'selected' : ''}>Mit Datum – „Begehung vom 11.12.2026“</option></select>
      <p class="muted" style="margin-bottom:0">Für ein bestehendes Projekt änderst du das unter „Projekt und Beteiligte bearbeiten“.</p></div>
    <h2>Schlussvermerk für neue Projekte</h2>
    <div class="card"><textarea data-s="closing" style="min-height:120px">${esc(s.closing ?? DEFAULT_CLOSING)}</textarea>
      <p class="muted" style="margin-bottom:0">Gilt für alle Projekte, in denen du keinen eigenen Vermerk eingetragen hast. Leer = Unterschriftslinie statt Vermerk.</p></div>
    <h2>Datensicherung</h2>
    <div class="card"><p class="muted" style="margin-top:0">Alle Daten liegen nur auf diesem Gerät. Sichere sie regelmäßig als Datei, zum Beispiel vor einem Handywechsel.</p>
      <div class="flex"><button class="btn" id="exp">Sicherung erstellen</button><button class="btn" id="impB">Sicherung einspielen</button></div></div>
    <p class="muted" style="text-align:center;margin-top:24px">Rundgang · Prototyp · Karten © OpenStreetMap, Wetter Open-Meteo</p>`;
  $$('[data-s]').forEach(el => el.oninput = el.onchange = () => { s[el.dataset.s] = el.value; debounce('s', () => DB.put('settings', s)); });
  $('#exp').onclick = async () => {
    toast('Sicherung wird erstellt …');
    const photos = await Promise.all((await DB.all('photos')).map(async ph => ({ id: ph.id, w: ph.w, h: ph.h, data: await blobToDataURL(ph.blob) })));
    const data = { app: 'rundgang', version: 1, exported: new Date().toISOString(), settings: await getSettings(), projects: await DB.all('projects'), reports: await DB.all('reports'), photos };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const name = `rundgang-sicherung-${today()}.json`; const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch {} }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  };
  $('#impB').onclick = () => { $('#imp').value = ''; $('#imp').click(); };
}
$('#imp').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); if (d.app !== 'rundgang') throw new Error('Keine Rundgang-Sicherung');
    if (!confirm(`${d.projects.length} Projekte und ${d.reports.length} Berichte einspielen? Gleiche Einträge werden überschrieben.`)) return;
    for (const p of d.projects) await DB.put('projects', p);
    for (const r of d.reports) await DB.put('reports', r);
    for (const ph of d.photos) await DB.put('photos', { id: ph.id, w: ph.w, h: ph.h, blob: await (await fetch(ph.data)).blob() });
    if (d.settings) await DB.put('settings', d.settings);
    toast('Sicherung eingespielt'); go('#/');
  } catch (err) { toast('Einspielen fehlgeschlagen: ' + err.message, 4000); }
});

/* ---------- Start ---------- */
(async () => {
  try { await DB.open(); } catch { view.innerHTML = '<div class="empty">Speicher nicht verfügbar. Bitte im normalen Browserfenster öffnen (nicht im privaten Modus).</div>'; return; }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  route();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
}
