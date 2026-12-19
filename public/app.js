/* Travel Years: the page. Loads travels.json through /api, draws the map and the panels,
   and saves every change at once (the whole data, with the version it started from). */
'use strict';

/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SEASON = { spring: [3, 5], summer: [6, 8], autumn: [9, 11], winter: [12, 14] }; // winter runs into next year's Feb
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const QNAME = { dates: 'exact dates', months: 'months', season: 'season', year: 'year only' };
const PALETTE = ['#2a6fd6', '#17875a', '#d9822b', '#7a5cc7', '#0f8b8d', '#c0392b', '#8a6d3b'];
const THIS_YEAR = new Date().getFullYear();
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const uid = p => p + Math.random().toString(16).slice(2, 10);
const clone = o => JSON.parse(JSON.stringify(o));

async function api(action, body, query = '') {
  const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MTV': '1' }, body: JSON.stringify(body) };
  let r, j;
  try { r = await fetch(`/api?action=${action}${query}`, { credentials: 'same-origin', ...opt }); }
  catch { throw Object.assign(new Error('No connection to the server.'), { status: 0 }); }
  try { j = await r.json(); } catch { j = { ok: false, error: 'The server gave a strange answer.' }; }
  if (!j.ok) throw Object.assign(new Error(j.error || 'Something went wrong.'), { status: r.status, info: j });
  return j;
}

let tt;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, 5000); }

/* ---------- the data ---------- */
let D = null;          // what the server has
let P = {};            // places by id
function index() { P = {}; for (const p of D.places) P[p.id] = p; }

// every change goes through here: fn changes a copy; if the data changed elsewhere meanwhile
// (another device, or Claude), the newest is fetched and fn is done again on that
async function change(fn, msg) {
  $('#saving').textContent = 'Saving…';
  for (let i = 0; i < 3; i++) {
    const next = clone(D);
    const res = fn(next);
    if (res === false) { $('#saving').textContent = ''; return false; }
    try {
      const j = await api('save', { data: next, base: D.saved });
      D = j.data; index();
      $('#saving').textContent = 'Saved';
      setTimeout(() => { if ($('#saving').textContent === 'Saved') $('#saving').textContent = ''; }, 2500);
      if (msg) toast(msg);
      render();
      return true;
    } catch (e) {
      if (e.status === 409) { D = (await api('load')).data; index(); continue; }
      if (e.status === 401) { showLogin(); }
      $('#saving').textContent = '';
      toast('Not saved: ' + e.message);
      return false;
    }
  }
  $('#saving').textContent = '';
  toast('Not saved: the data kept changing. Try again.');
  return false;
}

/* ---------- what a stay means in time ---------- */
// span in months: [start, end] as month numbers (year*12 + month-1), or null for year-only
function span(s) {
  if (s.q === 'year') return null;
  if (s.q === 'season') { const [a, b] = SEASON[s.season]; return [s.year * 12 + a - 1, s.year * 12 + b - 1]; }
  const a = s.from, b = s.to || (s.q === 'dates' ? today() : s.from);
  return [+a.slice(0, 4) * 12 + +a.slice(5, 7) - 1, +b.slice(0, 4) * 12 + +b.slice(5, 7) - 1];
}
const today = () => new Date().toISOString().slice(0, 10);
function yearsOf(s) {
  if (s.q === 'year') return [s.year];
  const [a, b] = span(s); const out = [];
  for (let y = Math.floor(a / 12); y <= Math.floor(b / 12); y++) out.push(y);
  return out;
}
const firstYear = s => yearsOf(s)[0];
function monthsOf(s) {
  if (s.q === 'year') return 0;
  if (s.q === 'dates') { const b = s.to || today(); return Math.max(.25, (new Date(b) - new Date(s.from)) / 86400000 / 30.44); }
  const [a, b] = span(s); return b - a + 1;
}
const sortKey = s => s.q === 'year' ? `${s.year}-00` : s.q === 'season' ? `${s.year}-${String(SEASON[s.season][0]).padStart(2, '0')}` : s.from;
function when(s) {
  if (s.q === 'year') return `sometime in ${s.year}`;
  if (s.q === 'season') return `${cap(s.season)} ${s.year}${s.season === 'winter' ? '–' + String(s.year + 1).slice(2) : ''}`;
  const a = s.from, b = s.to;
  const m = v => MON[+v.slice(5, 7) - 1];
  if (s.q === 'months') {
    if (a === b) return `${m(a)} ${a.slice(0, 4)}`;
    return a.slice(0, 4) === b.slice(0, 4) ? `${m(a)}–${m(b)} ${a.slice(0, 4)}` : `${m(a)} ${a.slice(0, 4)} – ${m(b)} ${b.slice(0, 4)}`;
  }
  const d = v => `${+v.slice(8)} ${m(v)}`;
  if (!b) return `since ${d(a)} ${a.slice(0, 4)}`;
  if (a === b) return `${d(a)} ${a.slice(0, 4)}`;
  return a.slice(0, 4) === b.slice(0, 4) ? `${d(a)} – ${d(b)} ${a.slice(0, 4)}` : `${d(a)} ${a.slice(0, 4)} – ${d(b)} ${b.slice(0, 4)}`;
}
const fmtMonths = n => n < 1 ? `~${Math.max(1, Math.round(n * 30.44))} days` : `~${Math.round(n)} mo`;

/* ---------- year range ---------- */
let Y0 = 2011, Y1 = THIS_YEAR, YEARS = [];
function years() {
  const all = [...D.stays.flatMap(yearsOf), ...D.flights.map(f => f.year)];
  Y0 = Math.min(2011, ...all); Y1 = Math.max(THIS_YEAR, ...all);
  YEARS = []; for (let y = Y0; y <= Y1; y++) YEARS.push(y);
}
const yearColor = y => { const t = Y1 > Y0 ? (y - Y0) / (Y1 - Y0) : 0; return `hsl(${Math.round(175 + t * 170)} 64% 48%)`; };
const placeColor = id => (P[id] && P[id].color) || css('--oth');
function km(a, b) {
  const r = Math.PI / 180, A = P[a], B = P[b];
  const d = Math.sin((B.lat - A.lat) * r / 2) ** 2 + Math.cos(A.lat * r) * Math.cos(B.lat * r) * Math.sin((B.lon - A.lon) * r / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(d));
}

/* ---------- map ---------- */
const R2D = 180 / Math.PI;
const proj = (lon, lat) => [lon, -Math.log(Math.tan(Math.PI / 4 + Math.max(-80, Math.min(84, lat)) * Math.PI / 360)) * R2D];
const unproj = (x, y) => [x, (2 * Math.atan(Math.exp(-y / R2D)) - Math.PI / 2) * R2D];
const VIEWS = { europe: { w: -26, e: 40, s: 27, n: 70 }, all: { w: -26, e: 50, s: -36, n: 70 }, atl: { w: -20, e: -12, s: 27.2, n: 34.2 } };
const svg = $('#map'), ov = $('#ov');
let vb = null, curView = 'europe';
const vbOf = v => { const a = proj(v.w, v.n), b = proj(v.e, v.s); return { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] }; };
const setVB = b => { vb = b; svg.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`); };
const unitsPerPx = () => { const r = svg.getBoundingClientRect(); return Math.max(vb.w / (r.width || 600), vb.h / (r.height || 550)); };

async function loadLand() {
  try {
    const geo = await (await fetch('geo.json')).json();
    let d = '';
    for (const c of geo) for (const r of c.p) d += 'M' + r.map(([x, y]) => { const p = proj(x, y); return p[0].toFixed(2) + ',' + p[1].toFixed(2); }).join('L') + 'Z';
    $('#land').setAttribute('d', d);
  } catch { toast('The country outlines did not load.'); }
}
function mineView() {
  const ps = D.places.filter(p => D.stays.some(s => s.place === p.id) || D.flights.some(f => f.from === p.id || f.to === p.id) || p.id === D.home);
  if (!ps.length) return VIEWS.europe;
  let w = Math.min(...ps.map(p => p.lon)), e = Math.max(...ps.map(p => p.lon)), s = Math.min(...ps.map(p => p.lat)), n = Math.max(...ps.map(p => p.lat));
  const px = Math.max(2, (e - w) * .12), py = Math.max(2.5, (n - s) * .14);
  return { w: w - px, e: e + px, s: s - py * 1.8, n: n + py }; // more room at the bottom, under the legend
}
function animateTo(to, animate = true) {
  if (!animate || !vb || matchMedia('(prefers-reduced-motion: reduce)').matches) { setVB(to); drawOverlay(); return; }
  const from = { ...vb }, t0 = performance.now(), Dur = 500;
  const step = now => {
    const t = Math.min(1, (now - t0) / Dur), k = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    setVB({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k });
    drawOverlay();
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function goView(name, animate = true) {
  curView = name;
  $$('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === name));
  animateTo(vbOf(name === 'mine' ? mineView() : VIEWS[name]), animate);
}
$$('[data-view]').forEach(b => b.addEventListener('click', () => goView(b.dataset.view)));
function zoomBy(f, cx, cy) {
  if (cx === undefined) { cx = vb.x + vb.w / 2; cy = vb.y + vb.h / 2; }
  const w = Math.min(400, Math.max(1.2, vb.w * f)), k = w / vb.w;
  curView = null; $$('[data-view]').forEach(b => b.setAttribute('aria-pressed', 'false'));
  setVB({ x: cx - (cx - vb.x) * k, y: cy - (cy - vb.y) * k, w, h: vb.h * k }); drawOverlay();
}
$('#zin').addEventListener('click', () => zoomBy(1 / 1.6));
$('#zout').addEventListener('click', () => zoomBy(1.6));
const svgPoint = e => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
svg.addEventListener('wheel', e => { e.preventDefault(); const p = svgPoint(e); zoomBy(e.deltaY > 0 ? 1.2 : 1 / 1.2, p.x, p.y); }, { passive: false });
// drag to move the map (mouse only, so a finger still scrolls the page on a phone)
let drag = null;
svg.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' || e.button !== 0) return; drag = { x: e.clientX, y: e.clientY, vb: { ...vb }, moved: false }; });
addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  if (!drag.moved) { drag.moved = true; svg.classList.add('drag'); curView = null; $$('[data-view]').forEach(b => b.setAttribute('aria-pressed', 'false')); }
  const k = unitsPerPx();
  setVB({ ...drag.vb, x: drag.vb.x - dx * k, y: drag.vb.y - dy * k }); drawOverlay();
});
addEventListener('pointerup', () => { if (drag && drag.moved) { svg.classList.remove('drag'); setTimeout(() => drag = null, 0); } else drag = null; });

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); (parent || ov).appendChild(e); return e; };
const arcPath = (cx, cy, r, a0, a1) => { const p0 = [cx + r * Math.sin(a0), cy - r * Math.cos(a0)], p1 = [cx + r * Math.sin(a1), cy - r * Math.cos(a1)]; return `M${p0[0]},${p0[1]}A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p1[0]},${p1[1]}`; };
function label(x, y, text, k, size = 12) { const t = el('text', { x, y, class: 'lbl', 'font-size': size * k, 'stroke-width': 3 * k }); t.textContent = text; return t; }
const zoomedIn = () => vb.w < 14;
function homeMark(k) {
  const h = P[D.home]; if (!h) return;
  const [x, y] = proj(h.lon, h.lat);
  const g = el('g', { class: 'pin', role: 'img', 'aria-label': 'Home: ' + h.name });
  el('rect', { x: x - 4.5 * k, y: y - 4.5 * k, width: 9 * k, height: 9 * k, fill: css('--home'), stroke: css('--surface'), 'stroke-width': 1.2 * k, transform: `rotate(45 ${x} ${y})` }, g);
  if (zoomedIn() || st.tab === 'flights') label(x + 9 * k, y + 4 * k, h.name, k);
}

const st = { tab: 'places', selYear: null, lockYear: null, selPlace: null, selStay: null, flightYear: null, sub: 'stay', form: null };

function placesByYear() {
  const m = new Map();
  for (const s of D.stays) { if (!m.has(s.place)) m.set(s.place, new Set()); for (const y of yearsOf(s)) m.get(s.place).add(y); }
  return m;
}

function drawOverlay() {
  if (!D || !vb) return;
  ov.innerHTML = '';
  const k = unitsPerPx();
  if (st.tab === 'stays') drawStayPins(k);
  else if (st.tab === 'flights') drawFlights(k);
  else drawPins(k);
  homeMark(k);
  const f = st.tab === 'edit' && st.form;
  const spot = f && f.spot;
  if (spot) {
    const [x, y] = proj(spot.lon, spot.lat);
    el('circle', { cx: x, cy: y, r: 10 * k, fill: 'none', stroke: css('--accent'), 'stroke-width': 2.5 * k, 'stroke-dasharray': `${3 * k} ${2 * k}` });
    el('circle', { cx: x, cy: y, r: 3.5 * k, fill: css('--accent') });
    if (spot.name) label(x + 13 * k, y + 4 * k, spot.name, k);
  }
}

function drawPins(k) {
  const yr = st.selYear, m = placesByYear();
  const order = [...m.entries()].sort((a, b) => a[1].size - b[1].size);
  for (const [id, ys] of order) {
    const pl = P[id]; if (!pl) continue;
    const [x, y] = proj(pl.lon, pl.lat);
    const yrs = [...ys].sort();
    const dim = yr != null && !ys.has(yr);
    const g = el('g', { class: 'pin', opacity: dim ? .18 : 1, tabindex: 0, role: 'button', 'aria-label': `${pl.name}: ${yrs.join(', ')}` });
    const pick = e => { e.stopPropagation(); if (drag && drag.moved) return; st.selPlace = id; if (st.tab === 'edit') { openPlace(id); } else { if (st.tab !== 'places') location.hash = 'places'; renderPanel(); drawOverlay(); } };
    g.addEventListener('click', pick);
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') pick(e); });
    let R;
    if (yrs.length === 1) {
      R = 6 * k;
      el('circle', { cx: x, cy: y, r: R, fill: yearColor(yrs[0]), stroke: css('--surface'), 'stroke-width': 1.5 * k }, g);
    } else {
      R = (9 + yrs.length * .45) * k; const gap = Math.min(.12, 1.2 / yrs.length);
      el('circle', { cx: x, cy: y, r: R - 3 * k, fill: css('--surface'), stroke: 'none' }, g);
      yrs.forEach((yy, i) => {
        const a0 = i / yrs.length * 2 * Math.PI + gap / 2, a1 = (i + 1) / yrs.length * 2 * Math.PI - gap / 2;
        el('path', { d: arcPath(x, y, R, a0, a1), fill: 'none', stroke: yearColor(yy), 'stroke-width': (yr === yy ? 7 : 4.5) * k }, g);
      });
      const t = el('text', { x, y: y + 3.6 * k, 'text-anchor': 'middle', 'font-size': 10.5 * k, fill: css('--ink') }, g); t.textContent = yrs.length;
    }
    if (st.selPlace === id) el('circle', { cx: x, cy: y, r: R + 5 * k, fill: 'none', stroke: css('--ink'), 'stroke-width': 1.5 * k }, g);
    if (!dim && (yrs.length > 1 || yr != null || st.selPlace === id || zoomedIn())) label(x + R + 4 * k, y + 4 * k, pl.name, k);
  }
}

function stayTotals() { const t = {}; for (const s of D.stays) t[s.place] = (t[s.place] || 0) + monthsOf(s); return t; }

function drawStayPins(k) {
  const tot = stayTotals();
  const sel = st.selStay && D.stays.find(s => s.id === st.selStay);
  for (const id of Object.keys(tot).sort((a, b) => tot[b] - tot[a])) {
    const pl = P[id]; if (!pl) continue;
    const [x, y] = proj(pl.lon, pl.lat), c = placeColor(id);
    const r = (4 + Math.sqrt(tot[id]) * 2.6) * k, on = sel && sel.place === id;
    const g = el('g', { class: 'pin', 'aria-label': pl.name });
    g.addEventListener('click', e => { e.stopPropagation(); const s = D.stays.filter(s => s.place === id).sort((a, b) => sortKey(b).localeCompare(sortKey(a)))[0]; if (s) { st.selStay = s.id; renderPanel(); drawOverlay(); } });
    el('circle', { cx: x, cy: y, r, fill: c, 'fill-opacity': .28, stroke: c, 'stroke-width': (on ? 3 : 1.5) * k }, g);
    el('circle', { cx: x, cy: y, r: 2.5 * k, fill: c }, g);
    if (tot[id] >= 6 || on || zoomedIn()) label(x + r + 4 * k, y + 4 * k, `${pl.name}${tot[id] ? ' · ' + fmtMonths(tot[id]) : ''}`, k);
  }
}

function drawFlights(k) {
  const list = D.flights.filter(f => st.flightYear == null || f.year === st.flightYear);
  const routes = {}, used = new Set();
  for (const f of list) { const key = [f.from, f.to].sort().join('|'); routes[key] = (routes[key] || 0) + 1; }
  for (const key in routes) {
    const [a, b] = key.split('|'); used.add(a); used.add(b);
    if (!P[a] || !P[b]) continue;
    const A = proj(P[a].lon, P[a].lat), B = proj(P[b].lon, P[b].lat);
    const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, dx = B[0] - A[0], dy = B[1] - A[1];
    const cx = mx - dy * .18, cy = my + dx * .18;
    el('path', { d: `M${A[0]},${A[1]}Q${cx},${cy} ${B[0]},${B[1]}`, fill: 'none', stroke: css('--accent'), 'stroke-width': 1.2 + Math.min(routes[key], 12) * .55, 'stroke-opacity': .75, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round' });
  }
  for (const id of used) {
    if (!P[id] || id === D.home) continue;
    const [x, y] = proj(P[id].lon, P[id].lat);
    el('circle', { cx: x, cy: y, r: 4 * k, fill: css('--surface'), stroke: css('--accent'), 'stroke-width': 2 * k });
    label(x + 8 * k, y + 4 * k, P[id].name, k);
  }
}

svg.addEventListener('click', e => {
  if (drag && drag.moved) return;
  if (st.tab === 'edit' && st.form && st.form.wantsSpot) {
    const p = svgPoint(e); const [lon, lat] = unproj(p.x, p.y);
    mapClicked(+lat.toFixed(4), +lon.toFixed(4));
    return;
  }
  if (st.selPlace) { st.selPlace = null; renderPanel(); drawOverlay(); }
});

/* ---------- legend ---------- */
function legend() {
  const L = $('#legend');
  const home = `<span><span class="sw" style="background:var(--home);border-radius:1px;transform:rotate(45deg);width:8px;height:8px"></span>Home</span>`;
  if (st.tab === 'stays') {
    const col = D.places.filter(p => p.color && D.stays.some(s => s.place === p.id));
    L.innerHTML = col.map(p => `<span><span class="sw" style="background:${esc(p.color)}"></span>${esc(p.name)}</span>`).join('') + `<span><span class="sw" style="background:var(--oth)"></span>${col.length ? 'Other places' : 'Places'}</span><span>Size = time spent there</span>`;
  } else if (st.tab === 'flights') L.innerHTML = `<span>Line thickness = how often you flew that route</span>${home}`;
  else {
    const ramp = `<span class="yramp" style="background:linear-gradient(90deg,${yearColor(Y0)},${yearColor((Y0 + Y1) / 2)},${yearColor(Y1)})"></span>`;
    L.innerHTML = `<span>${Y0} ${ramp} ${Y1}</span><span>Ring = one slice per year</span>${home}`;
  }
}

/* ---------- panels ---------- */
function render() { years(); renderSummary(); renderPanel(); drawOverlay(); }
function renderSummary() {
  const n = placesByYear().size, c = new Set(D.places.filter(p => D.stays.some(s => s.place === p.id)).map(p => p.country).filter(Boolean)).size;
  $('#summary').textContent = D.stays.length
    ? `${n} ${n === 1 ? 'place' : 'places'}${c ? ` in ${c} ${c === 1 ? 'country' : 'countries'}` : ''}, ${D.stays.length} ${D.stays.length === 1 ? 'stay' : 'stays'}, ${Y0}–${Y1}.`
    : 'Nothing entered yet. Tell Claude in the chat, or use Add & edit.';
}
function renderPanel() {
  const p = $('#panel');
  if (st.tab === 'places') p.innerHTML = panelPlaces();
  if (st.tab === 'stays') p.innerHTML = panelStays();
  if (st.tab === 'flights') p.innerHTML = panelFlights();
  if (st.tab === 'edit') p.innerHTML = panelEdit();
  wirePanel(); legend();
}
const stayChip = s => `<span class="chip"><span class="sw" style="background:${yearColor(firstYear(s))}"></span>${esc(when(s))}</span>`;
function yearFill(y) {
  const ss = D.stays.filter(s => yearsOf(s).includes(y));
  return [ss.length > 0, ss.length > 0 && ss.every(s => s.q !== 'year'), D.flightYears.includes(y)];
}

function panelPlaces() {
  const sel = st.selPlace && P[st.selPlace];
  let selHtml = '';
  if (sel) {
    const ss = D.stays.filter(s => s.place === sel.id).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    selHtml = `<div class="card"><div class="eyebrow">Selected pin${sel.id === D.home ? ' · home' : ''}</div><h2>${esc(sel.name)}</h2>
      <p class="muted">${esc(sel.country)}${sel.country ? ' · ' : ''}${ss.length} ${ss.length === 1 ? 'stay' : 'stays'}${sel.note ? ' · ' + esc(sel.note) : ''}</p>
      <div class="list">${ss.map(s => `<button type="button" class="it" data-edit-stay="${esc(s.id)}"><span>${esc(when(s))}${s.note ? ` <small>· ${esc(s.note)}</small>` : ''}</span><small>${QNAME[s.q]} · edit</small></button>`).join('')}</div>
      <div class="btns"><button type="button" class="btn small" data-new-stay="${esc(sel.id)}">Add a stay here</button><button type="button" class="btn small ghost" data-edit-place="${esc(sel.id)}">Edit place</button></div></div>`;
  }
  const m = placesByYear();
  const rows = YEARS.map(y => {
    const ids = [...new Set(D.stays.filter(s => yearsOf(s).includes(y)).map(s => s.place))];
    const f = yearFill(y);
    return `<div class="yrow ${st.selYear === y ? 'on' : ''}" data-year="${y}" tabindex="0" role="button" aria-pressed="${st.lockYear === y}">
      <span class="y"><span class="sw" style="background:${yearColor(y)}"></span>${y}</span>
      <span class="chips">${ids.length ? ids.map(id => `<span class="chip">${esc(P[id].name)}</span>`).join('') : '<span class="muted" style="font-size:12.5px">nothing yet</span>'}</span>
      <span class="fill" title="Filled in: places · dates · flights">${f.map(ok => `<i class="${ok ? 'ok' : ''}"></i>`).join('')}</span></div>`;
  }).join('');
  return `<div class="card lead"><div class="eyebrow">Layer 1 · Places &amp; years</div>
    <h2>${m.size} ${m.size === 1 ? 'place' : 'places'} in ${YEARS.length} years</h2>
    <p class="muted">Each place gets one pin, and every year you were there adds a coloured slice to its ring. Hover a year to see where you were; click it to keep it. Click a pin for its stays.</p></div>
    ${selHtml}
    <div class="card"><div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><h3>Year by year</h3>
      <span class="muted" style="font-size:12px;display:flex;align-items:center;gap:6px"><span class="fill"><i class="ok"></i><i class="ok"></i><i></i></span> filled in: places · dates · flights</span></div>
      <div class="years">${rows}</div></div>`;
}

function panelStays() {
  const tot = stayTotals();
  // the two places with a colour and the most stays get their own total; the rest are "other"
  const cnt = {}; for (const s of D.stays) cnt[s.place] = (cnt[s.place] || 0) + 1;
  const big = Object.keys(cnt).filter(id => P[id] && P[id].color).sort((a, b) => cnt[b] - cnt[a]).slice(0, 2);
  const other = D.stays.filter(s => !big.includes(s.place));
  const rows = YEARS.map(y => {
    let bars = ''; const some = [];
    for (const s of D.stays) {
      if (s.q === 'year') { if (s.year === y) some.push(`<span class="some" data-stay="${esc(s.id)}" title="${esc(P[s.place].name)}, sometime in ${y}"><b>${esc(P[s.place].name)}</b> sometime</span>`); continue; }
      const [a, b] = span(s); if (y < Math.floor(a / 12) || y > Math.floor(b / 12)) continue;
      let l = Math.max(a, y * 12) - y * 12, r = Math.min(b, y * 12 + 11) - y * 12 + 1; // in months 0..12
      if (s.q === 'dates') { // to the day
        const dayPos = (v, end) => { const d = new Date(v + 'T12:00:00'); const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return d.getMonth() + (d.getDate() - (end ? 0 : 1)) / dim; };
        if (+s.from.slice(0, 4) === y) l = dayPos(s.from, false);
        const e = s.to || today(); if (+e.slice(0, 4) === y) r = dayPos(e, true);
      }
      const q = s.q === 'months' ? 'month' : s.q;
      bars += `<div class="bar q-${q} ${st.selStay === s.id ? 'on' : ''}" data-stay="${esc(s.id)}" style="--c:${esc(placeColor(s.place))};left:calc(${l / 12 * 100}% + 1px);width:max(4px,calc(${(r - l) / 12 * 100}% - 2px))" title="${esc(P[s.place].name)}: ${esc(when(s))} (${QNAME[s.q]})"></div>`;
    }
    return `<div class="tlrow"><span class="y">${y}</span><div class="track">${bars}</div><span>${some.join('')}</span></div>`;
  }).reverse().join('');
  const s = st.selStay && D.stays.find(x => x.id === st.selStay);
  const det = s ? `<b>${esc(P[s.place].name)}</b> · ${esc(when(s))} · <span class="muted">${QNAME[s.q]}${s.note ? ' · ' + esc(s.note) : ''}${monthsOf(s) ? ' · ' + fmtMonths(monthsOf(s)) : ''}</span> <button type="button" class="link" data-edit-stay="${esc(s.id)}">Edit</button>` : '<span class="muted">Click a bar to see one stay.</span>';
  const tots = big.map(id => `<div class="tot"><b>${cnt[id]}</b><small>${cnt[id] === 1 ? 'stay' : 'stays'} in ${esc(P[id].name)}<br>${fmtMonths(tot[id])}</small></div>`).join('')
    + `<div class="tot"><b>${other.length}</b><small>${big.length ? 'other trips' : 'stays'}<br>${fmtMonths(other.reduce((n, x) => n + monthsOf(x), 0))}</small></div>`;
  return `<div class="card lead"><div class="eyebrow">Layer 2 · Seasons &amp; stays</div>
    <h2>How long, as roughly as you remember</h2>
    <p class="muted">Rough stays look rough (dashed), exact ones solid. Make a stay more exact any time: click its bar, then Edit. A stay with only the year shows on the right.</p></div>
    <div class="card"><div class="totals">${tots}</div></div>
    <div class="card"><h3>Your years, month by month</h3>
      <div class="tlrow"><span></span><div class="months">${MON.map(m => `<span>${m[0]}</span>`).join('')}</div><span></span></div>
      <div class="tl">${rows}</div>
      <div class="detail" id="detail">${det}</div>
      <div class="qlegend">
        <div><span class="bar q-dates"></span>Exact dates</div>
        <div><span class="bar q-month"></span>Which months</div>
        <div><span class="bar q-season"></span>Only the season</div>
        <div><span class="some" style="font-size:12.5px"><b>Place</b> sometime</span>&nbsp;Only the year</div>
      </div></div>`;
}

const flightWhen = f => f.date ? `${+f.date.slice(8)} ${MON[+f.date.slice(5, 7) - 1]} ${f.year}` : f.month ? `${MON[f.month - 1]} ${f.year}` : `${f.year}`;
function panelFlights() {
  const fy = st.flightYear, known = new Set(D.flightYears);
  const list = D.flights.filter(f => fy == null || f.year === fy);
  const dist = list.reduce((n, f) => n + (P[f.from] && P[f.to] ? km(f.from, f.to) : 0), 0);
  const per = {}; D.flights.forEach(f => per[f.year] = (per[f.year] || 0) + 1);
  const max = Math.max(1, ...Object.values(per));
  const cols = YEARS.map(y => {
    const n = per[y] || 0, k = known.has(y);
    return `<button type="button" class="fcol ${fy === y ? 'on' : ''}" data-fy="${n ? y : ''}" ${n ? '' : 'disabled'} aria-label="${y}: ${n} flights${k ? '' : ', not all filled in'}">
      <span class="v ${k ? '' : 'muted'}">${n ? n : k ? 0 : '?'}</span><span class="b ${k ? '' : 'unk'}" style="height:${k ? n / max * 100 : Math.max(n / max * 100, 38)}%"></span></button>`;
  }).join('');
  const routes = {}; list.forEach(f => { const k = [f.from, f.to].sort((a, b) => a === D.home ? -1 : b === D.home ? 1 : a.localeCompare(b)).join('|'); routes[k] = (routes[k] || 0) + 1; });
  const rl = Object.entries(routes).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => { const [a, b] = k.split('|'); return `<div><span>${esc(P[a]?.name)} ⇄ ${esc(P[b]?.name)}</span><span class="mono">${n}×</span></div>`; }).join('');
  const allKnown = fy != null ? known.has(fy) : YEARS.every(y => known.has(y));
  const flist = fy != null ? `<div class="card"><h3>Flights in ${fy}</h3><div class="list">${list.sort((a, b) => (a.date || String(a.month || 0).padStart(2, '0')).localeCompare(b.date || String(b.month || 0).padStart(2, '0'))).map(f => `<button type="button" class="it" data-edit-flight="${esc(f.id)}"><span>${esc(P[f.from]?.name)} → ${esc(P[f.to]?.name)}${f.note ? ` <small>· ${esc(f.note)}</small>` : ''}</span><small>${esc(flightWhen(f))} · edit</small></button>`).join('')}</div></div>` : '';
  const big = d => d >= 1000 ? (Math.round(d / 100) / 10).toFixed(1) + 'k' : String(Math.round(d));
  return `<div class="card lead"><div class="eyebrow">Layer 3 · Flights</div>
    <h2>${fy ? `${allKnown ? '' : 'At least '}${list.length} ${list.length === 1 ? 'flight' : 'flights'} in ${fy}` : `${allKnown ? '' : 'At least '}${list.length} ${list.length === 1 ? 'flight' : 'flights'}`}</h2>
    <p class="muted">A flight is only <i>from</i>, <i>to</i> and when. Years marked as complete (in Add &amp; edit → Flights) count fully; the others stay hatched, so the totals say "at least". Click a year to see its routes.</p></div>
    <div class="card"><div class="stats">
      <div class="stat"><b class="mono">${list.length}</b><small>flights</small></div>
      <div class="stat"><b class="mono">${big(dist)}</b><small>km in the air</small></div>
      <div class="stat"><b class="mono">${(dist / 40075).toFixed(1)}×</b><small>around the Earth</small></div></div>
      <div><div class="fchart" style="grid-template-columns:repeat(${YEARS.length},minmax(0,1fr))">${cols}</div><div class="fyears" style="grid-template-columns:repeat(${YEARS.length},minmax(0,1fr))">${YEARS.map(y => `<span>'${String(y).slice(2)}</span>`).join('')}</div></div>
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:12.5px" class="muted"><span>${YEARS.filter(y => known.has(y)).length} of ${YEARS.length} years complete</span>${fy ? '<button type="button" class="btn small ghost" id="fall">Show all years</button>' : ''}</div></div>
    ${rl ? `<div class="card"><h3>Routes you fly most${fy ? ' in ' + fy : ''}</h3><div class="routes">${rl}</div></div>` : ''}
    ${flist}`;
}

/* ---------- Add & edit ---------- */
// st.form is what's being edited: {kind:'stay'|'flight'|'place', id?, ...fields, picks:{...}}
function newStayForm(placeId) {
  return { kind: 'stay', q: 'year', year: THIS_YEAR, season: 'summer', m1: 6, y1: THIS_YEAR, m2: 8, y2: THIS_YEAR, d1: '', d2: '', still: false, note: '',
    pick: picker(placeId), wantsSpot: true };
}
function picker(id) { return { text: id && P[id] ? P[id].name : '', id: id && P[id] ? id : null, found: null, spot: null, country: '' }; }
function stayForm(s) {
  const f = newStayForm(s.place); f.id = s.id; f.q = s.q; f.note = s.note || '';
  if (s.q === 'year' || s.q === 'season') { f.year = s.year; if (s.season) f.season = s.season; }
  if (s.q === 'months') { f.y1 = +s.from.slice(0, 4); f.m1 = +s.from.slice(5, 7); f.y2 = +s.to.slice(0, 4); f.m2 = +s.to.slice(5, 7); }
  if (s.q === 'dates') { f.d1 = s.from; f.d2 = s.to || ''; f.still = !s.to; }
  f.year = s.q === 'months' || s.q === 'dates' ? firstYear(s) : f.year;
  return f;
}
function flightForm(fl) {
  const f = { kind: 'flight', a: picker(fl ? fl.from : D.home), b: picker(fl ? fl.to : null), year: fl ? fl.year : THIS_YEAR, month: fl ? fl.month || '' : '', date: fl ? fl.date || '' : '', note: fl ? fl.note || '' : '', back: false, bmonth: '', bdate: '', wantsSpot: false };
  if (fl) f.id = fl.id;
  return f;
}
function placeForm(id) {
  const p = P[id];
  return { kind: 'place', id, name: p.name, country: p.country || '', color: p.color || '', note: p.note || '', spot: { lat: p.lat, lon: p.lon, name: p.name }, home: D.home === id, wantsSpot: true };
}
function openStay(id) { const s = D.stays.find(x => x.id === id); if (!s) return; st.sub = 'stay'; st.form = stayForm(s); goEdit(); }
function openFlight(id) { const f = D.flights.find(x => x.id === id); if (!f) return; st.sub = 'flight'; st.form = flightForm(f); goEdit(); }
function openPlace(id) { st.sub = 'place'; st.form = placeForm(id); goEdit(); }
function goEdit() { if (location.hash !== '#edit') location.hash = 'edit'; else { renderPanel(); drawOverlay(); } scrollTo({ top: 0, behavior: 'smooth' }); }

const yearOptions = v => { let o = ''; for (let y = THIS_YEAR + 1; y >= 1990; y--) o += `<option ${+v === y ? 'selected' : ''}>${y}</option>`; return o; };
const monthSel = (id, v, empty) => `<select id="${id}">${empty ? `<option value="">${empty}</option>` : ''}${MON.map((m, i) => `<option value="${i + 1}" ${+v === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select>`;

function pickerHtml(key, label, hint) {
  const p = st.form[key];
  return `<div class="f picker" data-picker="${key}"><label class="f" for="pk-${key}">${label}<span class="h">${hint}</span></label>
    <div class="pickrow"><input id="pk-${key}" list="placelist" value="${esc(p.text)}" autocomplete="off" placeholder="e.g. Funchal"><button type="button" class="btn small ghost" data-search="${key}">Search</button></div>
    <div class="st" id="pst-${key}"></div><div class="found" id="pfd-${key}"></div></div>`;
}
function pickerStatus(key) {
  const p = st.form[key], s = $('#pst-' + key), fd = $('#pfd-' + key); if (!s) return;
  const t = p.text.trim();
  if (p.id) { s.className = 'st ok'; s.textContent = `✓ ${P[p.id].name}${P[p.id].country ? ', ' + P[p.id].country : ''} (on your map)`; }
  else if (p.spot) { s.className = 'st ok'; s.textContent = `✓ New place "${t}"${p.country ? ', ' + p.country : ''}, at ${p.spot.lat.toFixed(2)}, ${p.spot.lon.toFixed(2)}`; }
  else if (t) { s.className = 'st'; s.textContent = `"${t}" is new. Press Search${key === 'pick' ? ', or click the map where it is' : ''}.`; }
  else { s.className = 'st'; s.textContent = ''; }
  fd.innerHTML = (p.found || []).map((g, i) => `<button type="button" data-found="${key}:${i}">${esc(g.name)} <span class="muted">· ${esc(g.label)}</span></button>`).join('')
    + (p.found && !p.found.length ? '<span class="st">Nothing found. Try another spelling, or click the map.</span>' : '');
}
function findPlaceByName(t) { const n = t.trim().toLowerCase(); const hits = D.places.filter(p => p.name.toLowerCase() === n); return hits.length === 1 ? hits[0].id : null; }

function panelEdit() {
  const f = st.form || (st.form = st.sub === 'flight' ? flightForm() : newStayForm());
  const sub = f.kind;
  const tabs = `<div class="subtabs" role="group" aria-label="What to add">
    <button type="button" data-sub="stay" aria-pressed="${sub === 'stay' && !f.id}">Add a stay</button>
    <button type="button" data-sub="flight" aria-pressed="${sub === 'flight' && !f.id}">Add a flight</button></div>`;
  let form = '';
  if (sub === 'stay') {
    const q = f.q;
    form = `<form id="ef" novalidate>
      <div class="eyebrow">${f.id ? 'Edit a stay' : 'Add a stay'}</div>
      ${pickerHtml('pick', 'Where?', 'A place on your map, or a new one')}
      <div class="seg" role="radiogroup" aria-label="How exact">
        ${[['year', 'Only the year'], ['season', 'A season'], ['months', 'Month(s)'], ['dates', 'Exact dates']].map(([v, t]) => `<label><input type="radio" name="q" value="${v}" ${q === v ? 'checked' : ''}>${t}</label>`).join('')}
      </div>
      <div class="row2" ${q === 'year' || q === 'season' ? '' : 'hidden'}>
        <label class="f">Year<select id="f-year">${yearOptions(f.year)}</select></label>
        <label class="f" ${q === 'season' ? '' : 'hidden'}>Season<select id="f-season">${SEASONS.map(s => `<option value="${s}" ${f.season === s ? 'selected' : ''}>${cap(s)}${s === 'winter' ? ' (Dec–Feb)' : ''}</option>`).join('')}</select></label>
      </div>
      <div ${q === 'months' ? '' : 'hidden'} style="display:flex;flex-direction:column;gap:10px">
        <div class="row2"><label class="f">From${monthSel('f-m1', f.m1)}</label><label class="f">&nbsp;<select id="f-y1">${yearOptions(f.y1)}</select></label></div>
        <div class="row2"><label class="f">To${monthSel('f-m2', f.m2)}</label><label class="f">&nbsp;<select id="f-y2">${yearOptions(f.y2)}</select></label></div>
      </div>
      <div ${q === 'dates' ? '' : 'hidden'} style="display:flex;flex-direction:column;gap:10px">
        <div class="row2"><label class="f">Arrived<input type="date" id="f-d1" value="${esc(f.d1)}"></label><label class="f">Left<input type="date" id="f-d2" value="${esc(f.d2)}" ${f.still ? 'disabled' : ''}></label></div>
        <label class="check"><input type="checkbox" id="f-still" ${f.still ? 'checked' : ''}> I'm still there</label>
      </div>
      <label class="f">Note <span class="h">optional</span><input id="f-note" value="${esc(f.note)}" maxlength="500"></label>
      <div class="err" id="err" hidden></div>
      <div class="btns"><button class="btn" type="submit">${f.id ? 'Save changes' : 'Add to the map'}</button>
        ${f.id ? '<button class="btn ghost" type="button" id="cancel">Cancel</button><button class="btn danger" type="button" id="del">Delete this stay</button>' : ''}</div>
    </form>`;
  } else if (sub === 'flight') {
    form = `<form id="ef" novalidate>
      <div class="eyebrow">${f.id ? 'Edit a flight' : 'Add a flight'}</div>
      <div class="row2">${pickerHtml('a', 'From', 'Any place')}${pickerHtml('b', 'To', 'Any place')}</div>
      <div class="row2"><label class="f">Year<select id="f-year">${yearOptions(f.year)}</select></label>
        <label class="f">Month <span class="h">optional</span>${monthSel('f-month', f.month, 'not sure')}</label></div>
      <label class="f">Exact date <span class="h">optional, instead of the month</span><input type="date" id="f-date" value="${esc(f.date)}"></label>
      ${f.id ? '' : `<label class="check"><input type="checkbox" id="f-back" ${f.back ? 'checked' : ''}> Also the flight back</label>
      <div class="row2" ${f.back ? '' : 'hidden'} id="backbox"><label class="f">Back: month <span class="h">optional</span>${monthSel('f-bmonth', f.bmonth, 'same as above')}</label>
        <label class="f">or date<input type="date" id="f-bdate" value="${esc(f.bdate)}"></label></div>`}
      <label class="f">Note <span class="h">optional</span><input id="f-note" value="${esc(f.note)}" maxlength="500"></label>
      <div class="err" id="err" hidden></div>
      <div class="btns"><button class="btn" type="submit">${f.id ? 'Save changes' : 'Add'}</button>
        ${f.id ? '<button class="btn ghost" type="button" id="cancel">Cancel</button><button class="btn danger" type="button" id="del">Delete this flight</button>' : ''}</div>
    </form>`;
  } else {
    const used = D.stays.filter(s => s.place === f.id).length + D.flights.filter(x => x.from === f.id || x.to === f.id).length;
    form = `<form id="ef" novalidate>
      <div class="eyebrow">Edit a place</div>
      <div class="row2"><label class="f">Name<input id="f-name" value="${esc(f.name)}" maxlength="120"></label>
        <label class="f">Country<input id="f-country" value="${esc(f.country)}" maxlength="80"></label></div>
      <div class="f"><span style="font-weight:600;font-size:13.5px">Colour on Layer 2 <span class="h" style="font-weight:400;color:var(--muted)">for places you return to</span></span>
        <div class="colors" role="radiogroup" aria-label="Colour">
          <label title="No own colour"><input type="radio" name="color" value="" ${!f.color ? 'checked' : ''}><i class="none"></i></label>
          ${PALETTE.map(c => `<label title="${c}"><input type="radio" name="color" value="${c}" ${f.color === c ? 'checked' : ''}><i style="background:${c}"></i></label>`).join('')}
        </div></div>
      <label class="f">Note <span class="h">optional</span><input id="f-note" value="${esc(f.note)}" maxlength="500"></label>
      <p class="muted" style="font-size:13px">On the map at ${f.spot.lat.toFixed(3)}, ${f.spot.lon.toFixed(3)}. To move it, click the right spot on the map.</p>
      <label class="check"><input type="checkbox" id="f-home" ${f.home ? 'checked' : ''}> This is home</label>
      <div class="err" id="err" hidden></div>
      <div class="btns"><button class="btn" type="submit">Save changes</button><button class="btn ghost" type="button" id="cancel">Cancel</button>
        <button class="btn danger" type="button" id="del" ${used || f.home ? 'disabled title="Only places without stays or flights can be deleted"' : ''}>Delete this place</button></div>
    </form>`;
  }
  const datalist = `<datalist id="placelist">${D.places.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>`;

  // lists
  const byYear = {};
  for (const s of D.stays) (byYear[firstYear(s)] = byYear[firstYear(s)] || []).push(s);
  const stays = Object.keys(byYear).sort((a, b) => b - a).map(y => `<h4>${y}</h4>` + byYear[y].sort((a, b) => sortKey(a).localeCompare(sortKey(b))).map(s =>
    `<button type="button" class="it ${f.id === s.id ? 'on' : ''}" data-edit-stay="${esc(s.id)}"><span>${esc(P[s.place].name)} <small>· ${esc(when(s))}</small></span><small>edit</small></button>`).join('')).join('');
  const fByYear = {};
  for (const x of D.flights) (fByYear[x.year] = fByYear[x.year] || []).push(x);
  const flights = Object.keys(fByYear).sort((a, b) => b - a).map(y => `<h4>${y} · ${fByYear[y].length}${D.flightYears.includes(+y) ? ' · complete' : ''}</h4>` + fByYear[y].map(x =>
    `<button type="button" class="it ${f.id === x.id ? 'on' : ''}" data-edit-flight="${esc(x.id)}"><span>${esc(P[x.from]?.name)} → ${esc(P[x.to]?.name)}</span><small>${esc(flightWhen(x))}</small></button>`).join('')).join('');
  const places = [...D.places].sort((a, b) => a.name.localeCompare(b.name)).map(p => `<button type="button" class="it ${f.id === p.id ? 'on' : ''}" data-edit-place="${esc(p.id)}"><span>${p.color ? `<span class="sw" style="background:${esc(p.color)};display:inline-block;margin-right:6px"></span>` : ''}${esc(p.name)} <small>· ${esc(p.country)}${p.id === D.home ? ' · home' : ''}</small></span><small>${D.stays.filter(s => s.place === p.id).length} stays</small></button>`).join('');
  const yc = YEARS.slice().reverse().map(y => `<label><input type="checkbox" data-fyear="${y}" ${D.flightYears.includes(y) ? 'checked' : ''}>${y}</label>`).join('');

  return `<div class="card lead"><div class="eyebrow">Your data</div><h2>Add &amp; edit</h2>
    <p class="muted">The quickest way: tell Claude in the chat, in your own words, and it fills everything in. Here you can add or fix single things yourself. Everything saves at once.</p>${tabs}</div>
    <div class="card">${form}${datalist}</div>
    <div class="card"><details ${st.sub === 'stay' ? 'open' : ''} id="d-stays"><summary>All stays <small>${D.stays.length}</small></summary><div class="list">${stays || '<p class="empty">None yet.</p>'}</div></details>
      <details ${st.sub === 'flight' ? 'open' : ''} id="d-flights"><summary>All flights <small>${D.flights.length}</small></summary><div class="inner">
        <div class="f"><span style="font-weight:600;font-size:13.5px">Years with all flights filled in</span><span class="muted" style="font-size:12.5px">Tick a year once every flight of it is entered. Then it counts fully, not as "at least".</span><div class="yearchecks" style="margin-top:6px">${yc}</div></div>
        <div class="list">${flights || '<p class="empty">None yet.</p>'}</div></div></details>
      <details ${st.sub === 'place' ? 'open' : ''} id="d-places"><summary>All places <small>${D.places.length}</small></summary><div class="list">${places || '<p class="empty">None yet.</p>'}</div></details>
      <div class="btns"><a class="link" href="/api?action=backup">Download a backup of everything</a></div></div>`;
}

function mapClicked(lat, lon) {
  const f = st.form;
  if (f.kind === 'place') { f.spot = { lat, lon, name: f.name }; renderPanel(); drawOverlay(); toast('New spot chosen. Press Save changes to keep it.'); return; }
  if (f.kind === 'stay') {
    const p = f.pick;
    if (p.id) { toast(`This stay is in ${P[p.id].name}. To add a new place, type its name first.`); return; }
    if (!p.text.trim()) { toast('Type the name of the place first, then click where it is.'); $('#pk-pick')?.focus(); return; }
    p.spot = { lat, lon }; p.found = null; f.spot = { lat, lon, name: p.text.trim() }; pickerStatus('pick'); drawOverlay();
  }
}
async function search(key) {
  const p = st.form[key], q = p.text.trim();
  if (q.length < 2) { toast('Type a place name first.'); return; }
  $('#pst-' + key).textContent = 'Searching…';
  try { p.found = (await api('find', undefined, '&q=' + encodeURIComponent(q))).results; }
  catch (e) { p.found = null; toast(e.message); }
  pickerStatus(key);
}
function choose(key, i) {
  const p = st.form[key], g = p.found[i];
  p.text = g.name; p.spot = { lat: g.lat, lon: g.lon }; p.country = g.country; p.found = null; p.id = findPlaceByName(g.name);
  if (p.id && (Math.abs(P[p.id].lat - g.lat) > .3 || Math.abs(P[p.id].lon - g.lon) > .3)) p.id = null; // same name, other place
  $('#pk-' + key).value = g.name;
  if (st.form.kind === 'stay') st.form.spot = p.id ? null : { ...p.spot, name: g.name };
  pickerStatus(key); drawOverlay();
  const [x, y] = proj(g.lon, g.lat);
  if (x < vb.x || x > vb.x + vb.w || y < vb.y || y > vb.y + vb.h) goView('all');
}
// the place a picker points to, made in data d if it is new; null with a message if not ready
function resolvePick(d, p) {
  if (p.id && d.places.some(x => x.id === p.id)) return p.id;
  const name = p.text.trim();
  if (!name) return { err: 'Type where.' };
  if (!p.spot) return { err: `"${name}" isn't on your map yet. Press Search, or click the map where it is.` };
  const taken = new Set(d.places.map(x => x.id));
  let id = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'place';
  const base = id; let n = 2; while (taken.has(id)) id = `${base}-${n++}`;
  d.places.push({ id, name, country: p.country || '', lat: p.spot.lat, lon: p.spot.lon });
  return id;
}

function readStay() {
  const f = st.form, g = id => document.getElementById(id);
  f.q = ($('input[name=q]:checked') || {}).value || 'year';
  f.year = +g('f-year').value; f.season = g('f-season').value;
  f.m1 = +g('f-m1').value; f.y1 = +g('f-y1').value; f.m2 = +g('f-m2').value; f.y2 = +g('f-y2').value;
  f.d1 = g('f-d1').value; f.d2 = g('f-d2').value; f.still = g('f-still').checked; f.note = g('f-note').value;
}
function stayFromForm() {
  const f = st.form, s = { q: f.q };
  const pad = n => String(n).padStart(2, '0');
  if (f.q === 'year') s.year = f.year;
  if (f.q === 'season') { s.year = f.year; s.season = f.season; }
  if (f.q === 'months') { s.from = `${f.y1}-${pad(f.m1)}`; s.to = `${f.y2}-${pad(f.m2)}`; if (s.to < s.from) return { err: 'The stay ends before it starts.' }; }
  if (f.q === 'dates') {
    if (!f.d1) return { err: 'Choose the day you arrived.' };
    s.from = f.d1;
    if (!f.still) { if (!f.d2) return { err: 'Choose the day you left, or tick "I\'m still there".' }; if (f.d2 < f.d1) return { err: 'The stay ends before it starts.' }; s.to = f.d2; }
  }
  if (f.note.trim()) s.note = f.note.trim();
  return s;
}

function showErr(m) { const e = $('#err'); if (e) { e.textContent = m; e.hidden = false; } }

function wirePanel() {
  $$('[data-edit-stay]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); openStay(b.dataset.editStay); }));
  $$('[data-edit-flight]').forEach(b => b.addEventListener('click', () => openFlight(b.dataset.editFlight)));
  $$('[data-edit-place]').forEach(b => b.addEventListener('click', () => openPlace(b.dataset.editPlace)));
  $$('[data-new-stay]').forEach(b => b.addEventListener('click', () => { st.sub = 'stay'; st.form = newStayForm(b.dataset.newStay); goEdit(); }));
  if (st.tab === 'places') {
    const mark = () => $$('.yrow').forEach(r => { r.classList.toggle('on', +r.dataset.year === st.selYear); r.setAttribute('aria-pressed', +r.dataset.year === st.lockYear); });
    $$('.yrow').forEach(r => {
      const y = +r.dataset.year;
      r.addEventListener('mouseenter', () => { if (st.lockYear == null) { st.selYear = y; mark(); drawOverlay(); } });
      r.addEventListener('mouseleave', () => { if (st.lockYear == null) { st.selYear = null; mark(); drawOverlay(); } });
      const tog = () => { st.lockYear = st.lockYear === y ? null : y; st.selYear = st.lockYear; mark(); drawOverlay(); };
      r.addEventListener('click', tog);
      r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tog(); } });
    });
  }
  if (st.tab === 'stays') $$('[data-stay]').forEach(b => b.addEventListener('click', () => { st.selStay = b.dataset.stay; renderPanel(); drawOverlay(); }));
  if (st.tab === 'flights') {
    $$('.fcol[data-fy]').forEach(b => b.addEventListener('click', () => { if (!b.dataset.fy) return; const y = +b.dataset.fy; st.flightYear = st.flightYear === y ? null : y; renderPanel(); drawOverlay(); }));
    const fa = $('#fall'); if (fa) fa.addEventListener('click', () => { st.flightYear = null; renderPanel(); drawOverlay(); });
  }
  if (st.tab === 'edit') wireEdit();
}

function wireEdit() {
  const f = st.form;
  $$('[data-sub]').forEach(b => b.addEventListener('click', () => { st.sub = b.dataset.sub; st.form = st.sub === 'flight' ? flightForm() : newStayForm(); renderPanel(); drawOverlay(); }));
  $$('[data-fyear]').forEach(c => c.addEventListener('change', () => {
    const y = +c.dataset.fyear, on = c.checked;
    change(d => { d.flightYears = on ? [...new Set([...d.flightYears, y])] : d.flightYears.filter(x => x !== y); }, on ? `${y}: all flights filled in` : `${y}: not complete`);
  }));
  for (const key of ['pick', 'a', 'b']) {
    const inp = $('#pk-' + key); if (!inp) continue;
    inp.addEventListener('input', () => {
      const p = f[key]; p.text = inp.value; p.id = findPlaceByName(inp.value); p.spot = null; p.found = null; p.country = '';
      if (f.kind === 'stay') f.spot = null;
      pickerStatus(key); drawOverlay();
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !f[key].id) { e.preventDefault(); search(key); } });
    pickerStatus(key);
  }
  $$('[data-search]').forEach(b => b.addEventListener('click', () => search(b.dataset.search)));
  const form = $('#ef');
  if (!form) return;
  $('#cancel')?.addEventListener('click', () => { st.form = st.sub === 'flight' ? flightForm() : newStayForm(); if (st.sub === 'place') { st.sub = 'stay'; st.form = newStayForm(); } renderPanel(); drawOverlay(); });

  if (f.kind === 'stay') {
    form.addEventListener('change', e => { if (e.target.name === 'q' || e.target.id === 'f-still') { readStay(); renderPanel(); } });
    $('#del')?.addEventListener('click', async () => {
      if (!confirm('Delete this stay?')) return;
      if (await change(d => { d.stays = d.stays.filter(s => s.id !== f.id); }, 'Stay deleted')) { st.form = newStayForm(); renderPanel(); }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault(); readStay();
      const s = stayFromForm(); if (s.err) return showErr(s.err);
      let placeName = '';
      const ok = await change(d => {
        const pid = resolvePick(d, f.pick); if (pid.err) { showErr(pid.err); return false; }
        s.place = pid; placeName = d.places.find(p => p.id === pid).name;
        if (f.id) { const i = d.stays.findIndex(x => x.id === f.id); if (i < 0) { showErr('This stay was deleted elsewhere.'); return false; } d.stays[i] = { id: f.id, ...s }; }
        else d.stays.push({ id: uid('s'), ...s });
      }, `${f.id ? 'Saved' : 'Added'}: ${f.pick.text.trim()}, ${when(s)}`);
      if (ok) { st.form = newStayForm(); if (!f.id) { st.form.q = f.q; st.form.year = f.year; } st.selPlace = findPlaceByName(placeName) || null; renderPanel(); drawOverlay(); }
    });
  }
  if (f.kind === 'flight') {
    $('#f-back')?.addEventListener('change', e => { f.back = e.target.checked; $('#backbox').hidden = !f.back; });
    $('#del')?.addEventListener('click', async () => {
      if (!confirm('Delete this flight?')) return;
      if (await change(d => { d.flights = d.flights.filter(x => x.id !== f.id); }, 'Flight deleted')) { st.form = flightForm(); renderPanel(); }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const g = id => document.getElementById(id);
      const year = +g('f-year').value, month = +g('f-month').value || null, date = g('f-date').value || null, note = g('f-note').value.trim();
      if (date && +date.slice(0, 4) !== year) return showErr(`The date is not in ${year}.`);
      const back = !f.id && g('f-back').checked, bdate = back ? g('f-bdate').value || null : null, bmonth = back ? +g('f-bmonth').value || month : null;
      const leg = (from, to, y, m, dt) => { const x = { id: uid('f'), from, to, year: y }; if (dt) { x.date = dt; x.month = +dt.slice(5, 7); } else if (m) x.month = m; if (note) x.note = note; return x; };
      const ok = await change(d => {
        const a = resolvePick(d, f.a); if (a.err) { showErr('From: ' + a.err); return false; }
        const b = resolvePick(d, f.b); if (b.err) { showErr('To: ' + b.err); return false; }
        if (a === b) { showErr('From and To are the same place.'); return false; }
        const x = leg(a, b, year, month, date);
        if (f.id) { const i = d.flights.findIndex(y => y.id === f.id); if (i < 0) { showErr('This flight was deleted elsewhere.'); return false; } x.id = f.id; d.flights[i] = x; }
        else { d.flights.push(x); if (back) d.flights.push(leg(b, a, bdate ? +bdate.slice(0, 4) : year, bmonth, bdate)); }
      }, f.id ? 'Flight saved' : back ? 'Two flights added' : 'Flight added');
      if (ok) { const keepYear = year; st.form = flightForm(); st.form.year = keepYear; renderPanel(); drawOverlay(); }
    });
  }
  if (f.kind === 'place') {
    $('#f-name').addEventListener('input', e => { f.name = e.target.value; f.spot.name = f.name; drawOverlay(); });
    $('#del')?.addEventListener('click', async () => {
      if (!confirm(`Delete ${f.name}?`)) return;
      if (await change(d => { d.places = d.places.filter(p => p.id !== f.id); }, 'Place deleted')) { st.sub = 'stay'; st.form = newStayForm(); st.selPlace = null; renderPanel(); drawOverlay(); }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const name = $('#f-name').value.trim(); if (!name) return showErr('A place needs a name.');
      const color = ($('input[name=color]:checked') || {}).value || '', home = $('#f-home').checked;
      const ok = await change(d => {
        const p = d.places.find(x => x.id === f.id); if (!p) { showErr('This place was deleted elsewhere.'); return false; }
        p.name = name; p.country = $('#f-country').value.trim(); p.lat = f.spot.lat; p.lon = f.spot.lon;
        if (color) p.color = color; else delete p.color;
        const note = $('#f-note').value.trim(); if (note) p.note = note; else delete p.note;
        if (home) d.home = p.id; else if (d.home === p.id) d.home = null;
      }, `Saved: ${name}`);
      if (ok) { st.form = placeForm(f.id); renderPanel(); drawOverlay(); }
    });
  }
}

// a search result chosen (one listener for the whole panel, set once)
$('#panel').addEventListener('click', e => { const b = e.target.closest('[data-found]'); if (!b || !st.form) return; const [k, i] = b.dataset.found.split(':'); choose(k, +i); });

/* ---------- routing ---------- */
const TABS = ['places', 'stays', 'flights', 'edit'];
function route() {
  const h = location.hash.slice(1); st.tab = TABS.includes(h) ? h : 'places';
  $$('nav.layers a').forEach(a => a.toggleAttribute('aria-current', false));
  const cur = $(`nav.layers a[data-tab="${st.tab}"]`); if (cur) cur.setAttribute('aria-current', 'page');
  $('#mapcard').classList.toggle('picking', st.tab === 'edit');
  renderPanel(); drawOverlay();
}
addEventListener('hashchange', route);
addEventListener('resize', () => drawOverlay());
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => render());

/* ---------- sign in ---------- */
let setupMode = false;
function showLogin(needsSetup) {
  setupMode = !!needsSetup;
  $('#app').hidden = true; $('#login').hidden = false;
  $('#codebox').hidden = !setupMode;
  $('#pwlabel').textContent = setupMode ? 'Choose a password (at least 10 characters)' : 'Password';
  $('#pw').autocomplete = setupMode ? 'new-password' : 'current-password';
  $('#loginbtn').textContent = setupMode ? 'Set password and sign in' : 'Sign in';
  (setupMode ? $('#code') : $('#pw')).focus();
}
$('#loginform').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#loginerr'); err.hidden = true;
  try {
    await api(setupMode ? 'setup' : 'login', setupMode ? { code: $('#code').value, password: $('#pw').value } : { password: $('#pw').value });
    $('#pw').value = '';
    start();
  } catch (x) { err.textContent = x.message; err.hidden = false; }
});
$('#logout').addEventListener('click', async () => { try { await api('logout', {}); } catch { /* signed out anyway */ } D = null; showLogin(false); });

let landLoaded = false;
async function start() {
  try { D = (await api('load')).data; }
  catch (e) { if (e.status === 401) return showLogin(e.info && e.info.needsSetup); toast(e.message); return; }
  index();
  $('#login').hidden = true; $('#app').hidden = false;
  if (!landLoaded) { landLoaded = true; await loadLand(); }
  years();
  if (!vb) goView(D.places.length ? 'mine' : 'europe', false);
  renderSummary(); route();
}
// when the page comes back into view, fetch the newest (Claude may have added things meanwhile)
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !D) return;
  try { const n = (await api('load')).data; if (n.saved !== D.saved) { D = n; index(); render(); toast('Updated with the newest changes.'); } } catch { /* next time */ }
});
start();
