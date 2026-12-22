(() => {
"use strict";
const A = window.Android;
const $ = id => document.getElementById(id);
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
const pad = n => String(n).padStart(2, "0");
const isoOf = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const today = () => isoOf(new Date());
const hm = t => { const d = new Date(t); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const num = v => { if (v === null || v === undefined || String(v).trim() === "") return null; const n = parseFloat(String(v).replace(/[^0-9.\-]/g, "")); return isNaN(n) ? null : n; };
const money = n => "$" + (n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n, d = 0) => (n || 0).toLocaleString("es-MX", { minimumFractionDigits: d, maximumFractionDigits: d });
const coordStr = (lat, lon) => (typeof lat === "number" && typeof lon === "number") ? lat.toFixed(6) + ", " + lon.toFixed(6) : "";
const parseCoords = s => { const m = String(s || "").match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/); if (!m) return null; const lat = +m[1], lon = +m[2]; return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null; };
const fechaLarga = iso => { if (!iso) return ""; const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" }); };
const fechaCorta = iso => { if (!iso) return ""; const [y, m, d] = iso.split("-"); return d + "/" + m; };
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const has = v => v !== undefined && v !== null && String(v).trim() !== "";
const isNum = v => num(v) !== null;
const metersBetween = (a, b) => { const r = 6371000, t = Math.PI / 180, dLat = (b.lat - a.lat) * t, dLon = (b.lon - a.lon) * t; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLon / 2) ** 2; return 2 * r * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)); };

if (!A) { document.body.innerHTML = "<p style='padding:20px;color:#fff'>Abre esta pantalla desde la app Bitácora Flotilla en Android.</p>"; return; }

// ---------- puente con Android ----------
let cbSeq = 1; const cbs = {};
window.__cb = (id, s) => { const f = cbs[id]; delete cbs[id]; if (f) f(JSON.parse(s)); };
const nat = (fn, ...args) => new Promise(res => { if (/Stop|Tracking/.test(fn) && typeof trackDirty === "function") trackDirty(); const id = cbSeq++; cbs[id] = res; A[fn](id, ...args); });
const rawCall = async (action, payload) => {
  const r = await nat("call", action, JSON.stringify(payload));
  if (!r.ok && /^USUARIO_NO_REGISTRADO/.test(r.error || "")) { A.setConfig(JSON.stringify({ userKey: "" })); cfg = JSON.parse(A.config()); r.error = r.error.replace(/^USUARIO_NO_REGISTRADO:\s*/, ""); setTimeout(render, 0); }
  if (!r.ok && /Acci[oó]n desconocida/.test(r.error || "")) r.error = "El servicio de Google es de una versión anterior. Actualízalo (Extensiones → Apps Script → pega el nuevo Code.gs → Implementar → Nueva versión).";
  if (r.ok && r.archived) setTimeout(() => banner("ok", "Empezó un mes nuevo", "La bitácora de " + r.archived.label + " se guardó en Drive (Meses anteriores) y la hoja quedó lista para este mes. Puedes exportarla en Ajustes → Exportar.", null, "month"), 0);
  return r;
};

// ---------- cola sin señal ----------
// Si no hay señal, el registro se guarda en el teléfono con una fila provisional (p1, p2…) y se sube
// solo, en el mismo orden, cuando vuelve la conexión. Las fotos se copian para que no se pierdan.
const QKEY = "bitacora-cola", QMAP = "bitacora-cola-filas", FKEY = "bitacora-no-guardados";
// lo que está en el teléfono sin llegar a la hoja (para la revisión): por subir y no guardados
function unsent() {
  const f = load(FKEY, []), d = x => (x.payload.carga && x.payload.carga.fCarga) || x.payload.date || (x.payload.entry && x.payload.entry.fecha) || "";
  return queue.map(x => ({ kind: "cola", action: x.action, date: d(x), carga: x.payload.carga })).concat(f.map(x => ({ kind: "fallo", action: x.action, date: d(x), carga: x.payload.carga, error: x.error })));
}
function retryFailed() {
  const f = load(FKEY, []); if (!f.length) return;
  f.forEach(x => { queue.push({ action: x.action, payload: Object.assign({}, x.payload, { row: x.action === "carga" ? x.payload.row : x.payload.row }), t: x.t }); });
  save(QKEY, queue); save(FKEY, []); renderQueue(); flushQueue();
}
let queue = [], rowMap = {};   // se cargan del teléfono más abajo, junto con el estado del día
const QUEUED = ["save", "carga", "rest", "header"];
const isTmp = r => typeof r === "string" && /^p\d+$/.test(r);
const enFila = r => isTmp(r) ? "(pendiente de subir)" : "en la fila " + r;
const call = async (action, payload) => {
  payload = payload || {};
  if (action === "save" && payload.entry && !payload.keepCarga) payload.entry = stripCarga(payload.entry);
  delete payload.keepCarga;
  if (QUEUED.includes(action)) {
    if (queue.length || isTmp(payload.row)) { const q = enqueue(action, payload); setTimeout(flushQueue, 300); return q; }
    const r = await rawCall(action, payload);
    return !r.ok && r.net ? enqueue(action, payload) : r;
  }
  if ((action === "delete" || action === "insert") && queue.length) {
    await flushQueue();
    if (queue.length) return { ok: false, error: "Hay registros pendientes de subir. Espera a tener señal para quitar o insertar filas." };
  }
  return rawCall(action, payload);
};
function enqueue(action, payload) {
  payload = JSON.parse(JSON.stringify(payload));
  if (payload.photoSlots && payload.photoSlots.length) {
    let map = {}; try { map = JSON.parse(A.stashSlots(JSON.stringify(payload.photoSlots.map(x => x.slot)))); } catch (e) {}
    payload.photoSlots = payload.photoSlots.filter(x => map[x.slot]).map(x => Object.assign({}, x, { slot: map[x.slot] }));
  }
  let row = payload.row || null;
  if (!row && action !== "header") { const n = load("bitacora-cola-n", 0) + 1; save("bitacora-cola-n", n); row = "p" + n; payload.__tmp = row; }
  queue.push({ action, payload, t: Date.now() }); save(QKEY, queue);
  setTimeout(renderQueue, 0);
  return { ok: true, queued: true, row, net: true };
}
let flushing = false;
async function flushQueue() {
  if (flushing || !queue.length || !cfg.registered) return;
  flushing = true; let sent = 0;
  try {
    while (queue.length) {
      const op = queue[0];
      const p = JSON.parse(JSON.stringify(op.payload)); const tmp = p.__tmp; delete p.__tmp;
      if (isTmp(p.row)) p.row = rowMap[p.row] || null;
      const r = await rawCall(op.action, p);
      if (!r.ok && r.net) break;
      queue.shift(); save(QKEY, queue);
      if (!r.ok) {
        // no se tira: queda en "no guardados" con sus fotos, para reintentarlo o revisarlo (antes se perdía, p. ej. una carga)
        const f = load(FKEY, []); f.push({ action: op.action, payload: op.payload, t: op.t, error: r.error || "Error", tf: Date.now() }); save(FKEY, f);
        banner("bad", (op.action === "carga" ? "Una carga de gasolina" : "Un registro pendiente") + " no se guardó", (r.error || "") + ". Quedó en el teléfono: puedes reintentarlo desde el aviso de registros.", null, "qfail");
        if (tmp) mapRows(x => x === tmp ? null : x); continue;
      }
      (p.photoSlots || []).forEach(x => A.clearPhoto(x.slot));
      sent++;
      if (tmp && r.row) { rowMap[tmp] = r.row; save(QMAP, rowMap); mapRows(x => x === tmp ? r.row : x); }
    }
  } finally {
    flushing = false;
    if (!queue.length) { rowMap = {}; save(QMAP, rowMap); }
    renderQueue();
    if (sent) { banner("ok", "Registros pendientes subidos", sent + (sent === 1 ? " registro se guardó" : " registros se guardaron") + " en la hoja.", null, "qok"); loadSheet(); }
  }
}
// Cambia las referencias a filas guardadas en el teléfono: fn(fila) → fila nueva, o null si se quitó
function mapRows(fn) {
  if (day.row != null) day.row = fn(day.row);
  day.done.forEach(d => { d.row = fn(d.row); }); day.done = day.done.filter(d => d.row != null);
  Object.values(day.stopsDone).forEach(st => { if (st.row != null) { const n = fn(st.row); if (n == null) { st.row = null; st.ignored = true; } else st.row = n; } });
  Object.keys(rowGps).forEach(k => { const i = k.lastIndexOf("|"), r0 = k.slice(i + 1), r = isTmp(r0) ? r0 : +r0, n = fn(r); const v = rowGps[k]; delete rowGps[k]; if (n != null) rowGps[k.slice(0, i) + "|" + n] = v; });
  save(RGKEY, rowGps);
  queue.forEach(op => { if (op.payload.row != null && !isTmp(op.payload.row)) op.payload.row = fn(op.payload.row); }); save(QKEY, queue);
  const c = load(CKEY, {}); if (c.c_row && /^(\d+|p\d+)$/.test(c.c_row)) { const n = fn(isTmp(c.c_row) ? c.c_row : +c.c_row); c.c_row = n == null ? "" : String(n); save(CKEY, c); }
  persist();
}
// Al quitar (delta −1) o insertar (delta +1) una fila en la hoja, las de abajo cambian de número
const shiftRows = (at, delta) => mapRows(r => typeof r !== "number" ? r : delta < 0 ? (r === at ? null : r > at ? r - 1 : r) : (r >= at ? r + 1 : r));
function renderQueue() {
  try { applyFocus(); } catch (e) {}
  const n = queue.length, b = $("qInfo"); if (!b) return;
  const nf = load(FKEY, []).length;
  b.hidden = !n && !nf; b.textContent = "";
  if (nf) {
    b.append(el("span", "", "⚠ " + nf + (nf === 1 ? " registro no se guardó" : " registros no se guardaron") + " en la hoja. "));
    const r = el("button", "statusbtn", "Reintentar"); r.onclick = () => retryFailed(); b.appendChild(r);
    const d = el("button", "statusbtn", "Descartar"); d.onclick = () => { if (d.dataset.sure) { load(FKEY, []).forEach(x => (x.payload.photoSlots || []).forEach(s => A.clearPhoto(s.slot))); save(FKEY, []); renderQueue(); } else { d.dataset.sure = 1; d.textContent = "¿Seguro? Toca otra vez"; } }; b.appendChild(d);
    if (n) b.append(el("br"));
  }
  if (!n) return;
  b.append(el("span", "", "⏳ " + n + (n === 1 ? " registro por subir" : " registros por subir") + " · sin señal; se suben solos al volver la conexión. "));
  const x = el("button", "statusbtn", "Subir ahora"); x.onclick = () => flushQueue(); b.appendChild(x);
}
window.addEventListener("online", () => flushQueue());

// ---------- estado ----------
const DKEY = "bitacora-dia-v1";
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
queue = load(QKEY, []); rowMap = load(QMAP, {});
let cfg = JSON.parse(A.config());
let sheet = { rows: [], header: {}, firstFree: null, lastKm: null, loaded: false };
const FIELDS = ["fTras", "kmIni", "kmFin", "asunto", "de", "deC", "a", "aC"];
const CARGAF = ["fCarga", "importe", "litros", "ticket", "factura"];
const ROWF = FIELDS.concat(CARGAF);
const ADJ = "AJUSTE DE ODÓMETRO · recorrido sin registro";

function freshDay() { return { date: today(), stage: "idle", row: null, entry: { fTras: today() }, photos: {}, cargaSaved: false, tramoStart: 0, stopsDone: {}, done: [], gapOff: false }; }
let day = load(DKEY, null);
// si la vista perdió sus datos (o están dañados), se recupera el respaldo guardado en archivos del teléfono
if ((!day || typeof day !== "object" || !day.stage) && A.loadState) { try { const b = JSON.parse(A.loadState(DKEY) || "null"); if (b && b.stage) { day = b; window.__restored = true; } } catch (e) {} }
if (!day || (day.date !== today() && day.stage !== "running")) day = freshDay();
day.stopsDone = day.stopsDone || {}; day.done = day.done || []; day.photos = day.photos || {};
// desde la 2.1 la carga va aparte: los registros del recorrido no tocan las columnas A–E
const stripCarga = e => { const o = Object.assign({}, e || {}); CARGAF.forEach(k => delete o[k]); return o; };
day.entry = stripCarga(day.entry); day.done.forEach(d => { if (d.entry) d.entry = stripCarga(d.entry); });
const RGKEY = "bitacora-gps-filas";
const rowGps = load(RGKEY, {});
const tramoKm = to => { try { return A.trackKm(day.date, day.tramoStart || 0, to || 0); } catch (e) { return null; } };
const gpsDay = () => { const t = trackInfo(); return t.points > 1 ? t.km : null; };
const dayKmStart = () => num(day.kmStart) ?? (day.done[0] ? num(day.done[0].entry.kmIni) : num(day.entry.kmIni));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let _stSig = "";
const persist = () => {
  save(DKEY, day);
  A.setDay(JSON.stringify({ date: day.date, started: day.stage === "running" || day.stage === "closed", ended: day.stage === "closed", rest: day.stage === "rest" }));
  // respaldo en archivo del teléfono (sobrevive si se borran los datos de la vista) con historial de cambios
  if (A.saveState) try { A.saveState(DKEY, JSON.stringify(day)); } catch (e) {}
  // estado del día en Google (servicio v10): en curso, cerrado o descanso, para recuperarlo en otro teléfono
  const sig = [day.date, day.stage, day.row, day.kmEnd].join("|");
  if (sig !== _stSig && cfg.registered && cfg.scriptUrl) {
    _stSig = sig;
    rawCall("state", { state: { date: day.date, stage: day.stage, row: day.row, kmStart: dayKmStart(), kmEnd: day.kmEnd ?? null } }).catch(() => {});
  }
};

// ---------- domicilio ----------
const home = () => cfg.home && typeof cfg.home.lat === "number" ? cfg.home : null;
const homeLabel = () => "Domicilio particular" + (home() && home().address ? " · " + home().address : "");
const homeCoords = () => home() ? coordStr(home().lat, home().lon) : "";
const isHomeText = s => /^Domicilio particular/i.test(String(s || ""));
const nearHome = (lat, lon) => home() && typeof lat === "number" ? metersBetween(home(), { lat, lon }) <= (cfg.stopRadius || 150) : false;
const lastKnownKm = () => sheet.lastKm !== null && sheet.lastKm !== undefined ? sheet.lastKm : (cfg.lastKm >= 0 ? cfg.lastKm : null);

// ---------- avisos en pantalla ----------
function banner(kind, title, text, actions, id) {
  const box = $("banners");
  if (id) { const old = box.querySelector('[data-id="' + id + '"]'); if (old) old.remove(); }
  const b = el("div", "banner " + kind); if (id) b.dataset.id = id;
  if (title) b.appendChild(el("b", "", title));
  if (text) b.appendChild(el("div", "", text));
  const row = el("div", "actions");
  (actions || []).forEach(a => { const x = el("button", "small " + (a.cls || "ghost"), a.label); x.onclick = () => { a.run && a.run(); if (!a.keep) b.remove(); }; row.appendChild(x); });
  if (!actions || !actions.length) { const x = el("button", "small ghost", "Entendido"); x.onclick = () => b.remove(); row.appendChild(x); }
  b.appendChild(row);
  box.prepend(b);
  window.scrollTo({ top: 0, behavior: "smooth" });
  return b;
}
function dropBanner(id) { const o = $("banners").querySelector('[data-id="' + id + '"]'); if (o) o.remove(); }
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, .35, .7].forEach(t => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(.4, ctx.currentTime + t + .02); g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + t + .25);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .3); });
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  } catch (e) {}
}

window.onNative = (type, s) => {
  if (type !== "perms") trackDirty();
  const d = JSON.parse(s);
  if (type === "alert" && d.kind !== "test") showAlert(d.kind, d.title, d.text);
  if (type === "openAlert") showAlert(d.kind);
  if (type === "departed") { cfg = JSON.parse(A.config()); startFromDeparture(d.t); }
  if (type === "track" || type === "stopClosed") { renderToday(); autoRegisterPending(); }
  if (type === "resume") { setTimeout(flushQueue, 500); cfg = JSON.parse(A.config()); renderPerms(); checkDeparture(); renderToday(); checkReminders(); setTimeout(autoRegisterPending, 500); }
  if (type === "perms") { cfg.perms = d; renderPerms(); }
};
function showAlert(kind, title, text) {
  if ($("tab-hoy").hidden && kind !== "test") showTab("hoy");
  if (kind === "start") banner("alert", title || "Registra el inicio de día", text || "Toca Inicio de día y toma la foto del odómetro.", [{ label: "Inicio de día", cls: "primary", run: () => openStart() }], "a-start");
  else if (kind === "end") banner("alert", title || "Registra el fin de día", text || "Toca Fin de día y toma la foto del odómetro.", [{ label: "Fin de día", cls: "primary", run: () => openFinish() }], "a-end");
  else if (kind === "home") setTimeout(() => { const h = pendingStops().find(o => isHomeStop(o.s)); if (h && !flow) openFinish(h.s); else autoRegisterPending(); }, 300);
  else if (kind === "stop") setTimeout(() => autoRegisterPending(), 300);
  else if (kind === "departed") checkDeparture();
  // accesos rápidos (ícono de la app o notificación del recorrido)
  else if (kind === "addstop") setTimeout(() => { if (day.stage === "running" && !pastDay()) openStop(); else banner("alert", "Primero inicia el día", "Agregar parada se usa con el recorrido en curso.", null, "sc"); }, 300);
  else if (kind === "finish") setTimeout(() => { if (day.stage === "running") openFinish(); else banner("alert", "No hay un día en curso", "", null, "sc"); }, 300);
  else if (kind === "startday") setTimeout(() => { if (day.stage === "idle") openStart(); else showTab("hoy"); }, 300);
  else if (kind === "resume") banner("bad", "La grabación del recorrido se detuvo", "Toca Reanudar para seguir grabando.", [{ label: "Reanudar", cls: "primary", run: startTracking }], "a-resume");
}

// ---------- lectura de fotos (texto reconocido en el teléfono) ----------
// El reconocimiento se hace en varias versiones de la foto (v): original, alto contraste, invertida y centro ampliado.
// En pantallas de 7 segmentos se confunden letras con dígitos: O→0, I/l→1, S→5, B→8, Z→2, G/b→6, g/q→9.
const CONF = { O: "0", o: "0", Q: "0", D: "0", U: "0", I: "1", l: "1", "|": "1", "!": "1", i: "1", S: "5", s: "5", B: "8", Z: "2", z: "2", G: "6", b: "6", g: "9", q: "9", T: "7" };
function fixDigits(tok) {
  const t = tok.replace(/[^0-9A-Za-z|!]/g, "");
  if (t.length < 3 || t.length > 8) return tok;
  const real = (t.match(/\d/g) || []).length, conf = t.split("").filter(c => CONF[c]).length;
  if (real + conf < t.length || real < Math.ceil(t.length / 3)) return tok;
  return t.split("").map(c => CONF[c] || c).join("");
}
function rowsOf(lines) {
  // une piezas de texto a la misma altura (el odómetro a veces sale partido: "56" "565")
  const byV = {};
  lines.forEach(l => (byV[l.v || 0] = byV[l.v || 0] || []).push(l));
  const out = [];
  Object.keys(byV).forEach(v => {
    const L = byV[v].slice().sort((a, b) => a.y - b.y);
    const used = new Set();
    L.forEach((l, i) => {
      if (used.has(i)) return;
      const row = [l]; used.add(i);
      L.forEach((m, j) => { if (!used.has(j) && Math.abs((m.y + m.h / 2) - (l.y + l.h / 2)) < Math.max(l.h, m.h) * 0.5) { row.push(m); used.add(j); } });
      row.sort((a, b) => a.x - b.x);
      out.push({ v: +v, h: Math.max(...row.map(r => r.h || 0)), parts: row.map(r => r.text), text: row.map(r => r.text).join(" ") });
    });
  });
  return out;
}
function odoCands(lines, ref, regionBonus) {
  const R = ref && typeof ref === "object" ? ref : { min: ref ?? null, exp: null };
  const map = {};
  const add = (val, score, v) => { const k = String(val); const c = map[k] || (map[k] = { v: val, score: 0, seen: new Set() }); c.score = Math.max(c.score, score); c.seen.add(v); };
  const consider = (text, h, v, joined) => {
    const up = text.toUpperCase();
    if (/TRIP|ODO\s*B|RPM|°|\d:\d\d|KM\/H|MPH|AVG|PROM|L\/100|KM\/L/.test(up) && !/\bODO\b(?!\s*B)/.test(up)) return;
    const t = text.split(/\s+/).map(fixDigits).join(" ");
    (t.match(/\d[\d ,.]{1,9}\d/g) || []).forEach(raw => {
      if (/[.,]\d$/.test(raw.trim())) return;                 // 1234.5 suele ser el parcial
      const digits = raw.replace(/[^\d]/g, "");
      if (digits.length < 3 || digits.length > 7) return;
      const val = parseInt(digits, 10);
      if (val < 100) return;
      let sc = Math.min(120, h || 10) * 0.6 + (/KM/.test(up) ? 25 : 0) + (/ODO/.test(up) ? 30 : 0);
      sc += digits.length >= 5 ? 40 : digits.length === 4 ? 12 : -25;
      if (joined) sc -= 6;
      if (R.min !== null && val < R.min - 1) sc -= 60;
      if (R.exp !== null) { const dd = Math.abs(val - R.exp); sc += dd <= 15 ? 90 : dd <= 100 ? 60 : dd <= 1000 ? 15 : -30; }
      else if (R.min !== null && val >= R.min && val <= R.min + 3000) sc += 80 - Math.min(40, (val - R.min) / 50);
      add(val, sc + (regionBonus || 0), v);
    });
  };
  lines.forEach(l => consider(l.text, l.h, l.v || 0, false));
  rowsOf(lines).forEach(r => { if (r.parts.length > 1) consider(r.parts.join(""), r.h, r.v, true); });
  return Object.values(map).map(c => ({ v: c.v, score: c.score + (c.seen.size - 1) * 15 })).sort((a, b) => b.score - a.score).slice(0, 5);
}
function readOdometer(lines, ref) { const c = odoCands(lines, ref); return c.length ? c[0].v : null; }

// Tickets de bomba y vouchers: cada etiqueta (IMPORTE, LITROS, FOLIO…) se empareja con el valor que está
// en la misma línea, a su derecha (otra columna) o justo debajo; luego se comprueba importe = litros × precio.
const MES3 = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
function money_(s) {
  const t = String(s).toUpperCase().replace(/[OQ](?=\d)|(?<=\d)[OQ]/g, "0").replace(/(?<=\d)[Il]|[Il](?=\d)/g, "1").replace(/\$\s+/g, "$");
  const m = t.match(/\$?\s*(\d{1,3}(?:[,\s]\d{3})+|\d+)\s*[.,]\s*(\d{2,3})(?!\d)/);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/[,\s]/g, "") + "." + m[2]);
  return isNaN(v) ? null : v;
}
function readTicketOne(lines) {
  const items = lines.map(l => ({ t: String(l.text || "").toUpperCase(), x: l.x || 0, y: l.y || 0, h: Math.max(8, l.h || 20), w: l.w || 300 }))
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const cy = it => it.y + it.h / 2;
  // valor de una etiqueta: resto de su línea → misma altura a la derecha → la línea de abajo
  const near = (res, fn, bad) => {
    for (const re of res) for (const it of items) {
      if (!re.test(it.t) || (bad && bad.test(it.t))) continue;
      const rest = fn(it.t.replace(re, " "));
      if (rest !== null && rest !== undefined) return rest;
      const right = items.filter(o => o !== it && o.x > it.x && Math.abs(cy(o) - cy(it)) < Math.max(o.h, it.h) * .65).sort((a, b) => a.x - b.x);
      for (const o of right) { const v = fn(o.t); if (v !== null && v !== undefined) return v; }
      const below = items.filter(o => o.y > it.y + it.h * .4 && o.y < it.y + it.h * 2.6 && o.x < it.x + it.w * 1.6 && o.x + o.w > it.x - it.w * .6);
      for (const o of below) { const v = fn(o.t); if (v !== null && v !== undefined) return v; }
    }
    return null;
  };
  const out = {};
  out.importe = near([/\bTOTAL\s*(A\s*PAGAR|M\.?N\.?)?\b/, /\bIMPORTE\b/, /\bMONTO\b/, /\bVENTA\b|\bPAGAR\b|\bCARGO\b/], money_, /SUB\s*TOTAL|\bIVA\b|IEPS|PRECIO/);
  out.litros = near([/\bLITROS?\b/, /\bLTS?\.?\b/, /\bVOLUMEN\b|\bVOL\.?\b/, /\bCANTIDAD\b|\bCANT\.?\b/], s => { const v = money_(s); return v !== null && v > 0 && v < 400 ? v : null; });
  if (out.litros === null) for (const it of items) { const m = it.t.match(/(\d{1,3}[.,]\d{2,3})\s*(L|LT|LTS|LITROS)\b/); if (m) { out.litros = parseFloat(m[1].replace(",", ".")); break; } }
  out.precio = near([/\bPRECIO\b|P\.?\s*UNIT|\$\s*\/\s*L(T|TS)?\b|\bP\/L\b/], s => { const v = money_(s); return v !== null && v > 10 && v < 60 ? v : null; });
  if (out.importe === null) { let best = null; items.forEach(it => { if (/\$/.test(it.t) && !/SUB\s*TOTAL|\bIVA\b|IEPS|PRECIO|\/\s*L/.test(it.t)) { const v = money_(it.t); if (v !== null && v < 20000 && (best === null || v > best)) best = v; } }); out.importe = best; }
  if (out.litros === null) for (const it of items) { const m = it.t.match(/(?<![\d$.,])(\d{1,3}[.,]\d{3})(?![\d])/); if (m && !/\$/.test(it.t)) { const v = parseFloat(m[1].replace(",", ".")); if (v > 0 && v < 400) { out.litros = v; break; } } }
  // coherencia: importe ≈ litros × precio (gana el dato que cuadra; se calcula el que falta)
  const { importe: I, litros: Lt, precio: P } = out;
  if (I && Lt && P && Math.abs(I - Lt * P) > Math.max(2, I * .03)) {
    if (Math.abs(I / P - Lt) > Lt * .2) out.litros = Math.round(I / P * 1000) / 1000;
  }
  if (out.litros === null && out.importe && out.precio) out.litros = Math.round(out.importe / out.precio * 1000) / 1000;
  if (out.importe === null && out.litros && out.precio) out.importe = Math.round(out.litros * out.precio * 100) / 100;
  // fecha y hora
  const allT = items.map(i => i.t);
  for (const s of allT) {
    let m = s.match(/(20\d\d)[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) { out.fecha = m[1] + "-" + pad(m[2]) + "-" + pad(m[3]); break; }
    m = s.match(/(?<!\d)(\d{1,2})\s*[\/\-.]\s*(\d{1,2}|[A-Z]{3})\s*[\/\-.]\s*(\d{2,4})(?!\d)/);
    if (m) {
      let y = +m[3]; if (y < 100) y += 2000;
      const mo = /^\d+$/.test(m[2]) ? +m[2] : MES3.indexOf(m[2]) + 1, d = +m[1];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2020 && y <= 2099) { out.fecha = y + "-" + pad(mo) + "-" + pad(d); break; }
    }
  }
  for (const s of allT) {
    const m = s.match(/(?<![\d.,$])([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*[0-5]\d)?\s*(A\.?\s?M\.?|P\.?\s?M\.?)?(?![\d.,])/);
    if (m && !/\$|LITRO|TOTAL|IMPORTE|PRECIO/.test(s)) { let h = +m[1]; const pm = m[3] && /P/.test(m[3]); if (pm && h < 12) h += 12; if (m[3] && !pm && h === 12) h = 0; out.hora = pad(h) + ":" + m[2]; break; }
  }
  // folio / número de ticket o transacción (al menos 4 dígitos)
  const code = s => { const m = String(s).replace(/[:#.]/g, " ").match(/\b([A-Z]{0,3}-?\d[\dA-Z\-]{3,})\b/); return m && (m[1].match(/\d/g) || []).length >= 4 ? m[1] : null; };
  out.folio = near([/\bFOLIO\b/, /\bNO\.?\s*(DE\s*)?TICKET\b|\bTICKET\b|\bTKT\b/, /TRANSACCI[OÓ]N|\bTRANS\b|\bTRX\b/, /OPERACI[OÓ]N|\bOPER\b|\bNO\.?\s*OP\b/, /\bREF(ERENCIA)?\b|\bAUT(ORIZACI[OÓ]N)?\b|\bNO\.?\s*AUT\b/], code);
  out.factura = near([/\bFACTURA\b/], code);
  return out;
}
function readTicket(lines) {
  const byV = {}; lines.forEach(l => (byV[l.v || 0] = byV[l.v || 0] || []).push(l));
  const res = Object.keys(byV).sort().map(v => readTicketOne(byV[v]));
  const out = {};
  // por campo, el valor que más versiones de la foto coinciden en leer
  ["importe", "litros", "precio", "fecha", "hora", "folio", "factura"].forEach(k => {
    const votes = {}; res.forEach(r => { if (r[k] !== null && r[k] !== undefined) votes[r[k]] = (votes[r[k]] || 0) + 1; });
    const best = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
    out[k] = best === undefined ? null : (typeof res.find(r => String(r[k]) === best)[k] === "number" ? +best : best);
  });
  return out;
}

// ---------- tarjetas de foto ----------
const SLOTS = {
  ini: { title: "Odómetro al salir", sub: "lee el km inicial" },
  fin: { title: "Odómetro al llegar", sub: "lee el km final" },
  pman: { title: "Odómetro en la parada", sub: "lee el km de la parada" },
  ticket: { title: "Ticket de bomba", sub: "folio, fecha, importe y litros" },
  ticketCar: { title: "Voucher de cobro", sub: "comprobante de la tarjeta" },
  odoCarga: { title: "Odómetro en la carga", sub: "lee el km" },
  extra: { title: "Evidencia adicional", sub: "opcional (respaldo)" }
};
const isOdoSlot = slot => slot === "ini" || slot === "fin" || slot === "odoCarga" || slot[0] === "p";
function slotInfo(slot) {
  if (SLOTS[slot]) return SLOTS[slot];
  if (slot[0] === "p") return { title: "Odómetro en la parada", sub: "lee el km de la parada" };
  return { title: slot, sub: "" };
}
// Llena un campo de la hoja abierta; con soft no pisa lo que el usuario ya escribió
function setField(id, v, soft) {
  const e = $(id); if (!e || v === null || v === undefined || v === "") return;
  if (soft && e.dataset.edited) return;
  e.value = v; e.classList.add("auto"); e.classList.remove("bad");
  e.dispatchEvent(new Event("autofill"));
}
function bindInput(i, fn) {
  i.addEventListener("input", () => { i.dataset.edited = "1"; i.classList.remove("auto", "bad"); if (fn) fn(); });
  i.addEventListener("autofill", () => { if (fn) fn(); });
}
// Lo que se espera leer: al salir, el último km registrado; en parada o llegada, km inicial del tramo + GPS grabado
function odoRef(slot) {
  if (slot === "ini") { const l = lastKnownKm(); return { min: null, exp: l }; }
  if (slot === "odoCarga") return { min: null, exp: num(day.entry.kmIni) ?? lastKnownKm() };
  const ini = num(day.entry.kmIni) ?? lastKnownKm(), g = tramoKm(pastDay() ? lastPointT() : 0);
  return { min: ini, exp: ini !== null && g !== null ? ini + g : ini };
}
// Una lectura que no cuadra con el GPS pide confirmación antes de guardarse
function mismatch(odo, gps) {
  if (odo === null || gps === null || gps === undefined) return null;
  if (Math.abs(odo - gps) > Math.max(15, gps * 0.6)) return "El odómetro da " + fmt(odo) + " km en este tramo y el GPS grabó " + fmt(gps, 1) + " km. Revisa la lectura (toca los números en la foto o elige otra). Toca otra vez para guardar así.";
  return null;
}
function applyOdo(slot, km) {
  const p = day.photos[slot];
  if (p) { p.km = km; p.read = km !== null ? fmt(km) + " km" : ""; p.note = km === null ? "No se distingue el odómetro: toca los números en la foto o escribe el km." : ""; }
  if (km === null) return;
  setField(slot === "odoCarga" ? "c_km" : "f_km", km);
}

function drawShot(slot) {
  const box = $("shot-" + slot); if (!box) return;
  const p = day.photos[slot]; box.textContent = "";
  const s = el("div", "shot" + (p && p.preview ? " has" : ""));
  const t = el("div", "t"); t.append(el("span", "", slotInfo(slot).title), el("span", "", slotInfo(slot).sub));
  s.appendChild(t);
  if (p && p.busy) s.appendChild(el("div", "hint", "Leyendo la foto…"));
  if (p && p.preview) {
    const wrap = el("div", isOdoSlot(slot) ? "tap" : "");
    const img = el("img"); img.src = p.preview; img.alt = slotInfo(slot).title; wrap.appendChild(img); s.appendChild(wrap);
    if (isOdoSlot(slot)) img.onclick = ev => readZone(slot, ev, wrap);
    if (p.read) s.appendChild(el("div", "read", p.read));
    if (isOdoSlot(slot) && p.cands && p.cands.length > 1) {
      const ch = el("div", "chips"); ch.appendChild(el("span", "hint", "¿No es ese? Elige la lectura correcta:"));
      p.cands.forEach(c => { const b = el("button", "chip" + (c.v === p.km ? " on" : ""), fmt(c.v)); b.onclick = () => { applyOdo(slot, c.v); persist(); drawShot(slot); }; ch.appendChild(b); });
      s.appendChild(ch);
    }
    const kv = el("dl", "kv");
    const add = (k, v) => { kv.append(el("dt", "", k), el("dd", "", v)); };
    add("Fecha y hora", new Date(p.time).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" }) + (p.timeSource === "foto" ? "" : " *"));
    add("Coordenadas", coordStr(p.lat, p.lon) || "—");
    if (p.address) add("Lugar", p.address);
    s.appendChild(kv);
    if (p.note) s.appendChild(el("div", "err", p.note));
    if (typeof p.lat !== "number" && isOdoSlot(slot)) {
      const r = el("div", "actions");
      const here = el("button", "small ghost", "Agregar mi ubicación a la foto"); here.onclick = () => locateFor(slot);
      r.appendChild(here); s.appendChild(r);
    }
    if (p.uploaded) s.appendChild(el("div", "hint", "Subida a Drive ✓"));
  }
  const pick = el("div", "choice");
  const cam = el("button", "primary small", p && p.preview ? "Tomar otra" : "Tomar foto"); cam.onclick = () => takePhoto(slot, "camera");
  const gal = el("button", "ghost small", "De la galería"); gal.onclick = () => takePhoto(slot, "gallery");
  pick.append(cam, gal); s.appendChild(pick);
  box.appendChild(s);
}

// Lee de nuevo solo la zona tocada (útil cuando la foto trae reloj, temperatura o el parcial)
async function readZone(slot, ev, wrap) {
  const r = ev.target.getBoundingClientRect();
  const x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
  wrap.classList.add("reading");
  const res = await nat("ocrRegion", slot, x, y);
  wrap.classList.remove("reading");
  if (!res.ok) { banner("bad", "No se pudo leer la zona", res.error); return; }
  const p = day.photos[slot];
  const cands = odoCands(res.lines || [], odoRef(slot), 30);
  const merged = cands.concat((p.cands || []).filter(c => !cands.some(x => x.v === c.v)).map(c => ({ v: c.v, score: c.score - 40 })));
  p.cands = merged.sort((a, b) => b.score - a.score).slice(0, 5);
  applyOdo(slot, cands.length ? cands[0].v : (p.km ?? null));
  if (!cands.length) p.note = "No encontré números en esa zona; toca justo sobre el kilometraje.";
  persist(); drawShot(slot);
}

// Ubicación de la foto → lugar del registro (salida para el inicio; llegada para parada y fin)
function placeFromPhoto(slot, lat, lon, address) {
  if (typeof lat !== "number") return;
  const atHome = nearHome(lat, lon);
  const label = atHome ? homeLabel() : (address || coordStr(lat, lon)), coords = atHome ? homeCoords() : coordStr(lat, lon);
  if (slot === "ini") {
    if (home() && isHomeText($("f_de") && $("f_de").value) && !atHome) return;   // sigue saliendo del domicilio
    setField("f_de", label, true); setField("f_deC", coords, true);
  } else if (slot === "fin" || slot[0] === "p") {
    setField("f_a", label, true); setField("f_aC", coords, true);
    if (atHome) setField("f_asunto", "Regreso a domicilio", true);
  }
}

async function takePhoto(slot, source) {
  const prev = day.photos[slot];
  day.photos[slot] = Object.assign({}, prev || {}, { busy: true }); drawShot(slot);
  const r = await nat("photo", slot, source);
  if (!r.ok) { if (prev) day.photos[slot] = prev; else delete day.photos[slot]; drawShot(slot); if (!r.cancelled) banner("bad", "No se pudo procesar la foto", r.error); return; }
  const p = { preview: r.preview, lat: r.lat, lon: r.lon, time: r.time, timeSource: r.timeSource, address: r.address || "", uploaded: false };
  day.photos[slot] = p;
  const lines = r.lines || [];
  if (isOdoSlot(slot)) {
    p.cands = odoCands(lines, odoRef(slot));
    applyOdo(slot, p.cands.length ? p.cands[0].v : null);
    placeFromPhoto(slot, r.lat, r.lon, r.address);
  } else if (slot === "ticket" || slot === "ticketCar") {
    const t = readTicket(lines);
    const bits = []; if (t.folio) bits.push("Folio " + t.folio); if (t.importe) bits.push(money(t.importe)); if (t.litros) bits.push(fmt(t.litros, 3) + " L");
    p.read = bits.join(" · ");
    if (!t.importe && !t.litros && slot === "ticket") p.note = "No pude leer importe ni litros; escríbelos o toma la foto más de frente y con luz.";
    // el ticket de bomba manda; el voucher solo completa lo que falte
    const put = (id, v) => { if (v === null || v === undefined) return; if (slot === "ticket" || !has($(id) && $(id).value)) setField(id, v); };
    put("c_folio", t.folio); put("c_importe", t.importe); put("c_litros", t.litros); put("c_factura", t.factura);
    put("c_fecha", t.fecha || isoOf(new Date(r.time)));
    put("c_hora", t.hora || (r.timeSource === "foto" ? hm(r.time) : null));
    saveCargaForm();
  }
  persist(); drawShot(slot); renderCluster();
}

async function locateFor(slot) {
  const r = await nat("location");
  if (!r.ok) { banner("bad", "Sin ubicación", r.error); return; }
  const w = await nat("rewatermark", slot, r.lat, r.lon);
  if (!w.ok) { banner("bad", "No se pudo actualizar la foto", w.error); return; }
  Object.assign(day.photos[slot], { preview: w.preview, lat: r.lat, lon: r.lon, address: r.address || "", uploaded: false });
  placeFromPhoto(slot, r.lat, r.lon, r.address);
  persist(); drawShot(slot);
}

// ---------- piezas de las hojas ----------
function drums(box, value, digits, withDec) {
  box.textContent = "";
  if (value === null || value === undefined || isNaN(value)) { box.classList.add("empty"); for (let i = 0; i < digits; i++) box.appendChild(el("span", "", "-")); return; }
  box.classList.remove("empty");
  const int = Math.floor(value), s = String(int).padStart(digits, "0");
  s.split("").forEach(c => box.appendChild(el("span", "", c)));
  if (withDec) box.appendChild(el("span", "dec", String(Math.floor((value - int) * 10))));
}
// Tabla odómetro vs GPS grabado; devuelve true si la diferencia es grande
function compareBox(box, label, odo, gps) {
  box.textContent = "";
  let warn = false, dtxt = "—";
  if (odo !== null && gps !== null) {
    const d = odo - gps, pct = gps > 0 ? Math.abs(d) / gps * 100 : 0;
    warn = pct > 15 && Math.abs(d) > 3; dtxt = (d > 0 ? "+" : "") + fmt(d, 1) + " km";
  }
  if (label) box.appendChild(el("div", "k2", label));
  const g = el("div", "cmp");
  [["Odómetro", odo !== null ? fmt(odo) + " km" : "—"], ["GPS grabado", gps !== null ? fmt(gps, 1) + " km" : "—"], ["Diferencia", dtxt]].forEach(([k, v], i) => {
    const c = el("div"); c.append(el("div", "k", k), el("div", "v" + (i === 2 && warn ? " warn" : ""), v)); g.appendChild(c);
  });
  box.appendChild(g);
  return warn;
}
function kmField(sh, label, value, estimated) {
  const l = el("label", "", label); const i = el("input", "num bigkm" + (estimated ? " auto" : "")); i.id = "f_km"; i.type = "number"; i.inputMode = "numeric"; i.value = value ?? ""; l.appendChild(i); sh.appendChild(l);
  return i;
}
const AKEY = "bitacora-asuntos";
function rememberAsunto(t) { t = String(t || "").trim(); if (!t || /^Regreso a domicilio$/i.test(t)) return; const l = load(AKEY, []).filter(x => x.toLowerCase() !== t.toLowerCase()); l.unshift(t); save(AKEY, l.slice(0, 6)); }
// El asunto es obligatorio en cada parada y en el cierre del día
function asuntoOk(asu, err) {
  const v = asu.value.trim();
  if (v.length >= 3) return true;
  asu.classList.add("bad"); failMsg(err, "Escribe el asunto: es obligatorio en cada parada y en el cierre del día."); asu.focus();
  try { asu.scrollIntoView({ block: "center" }); } catch (e) {}
  return false;
}
const sinAsunto = d => d && d.entry && !String(d.entry.asunto || "").trim() && !/^AJUSTE/i.test(d.entry.asunto || "");
// ---------- asuntos de un toque ----------
// Botones con tus asuntos más usados (de la hoja del mes y de lo último que escribiste). Si la parada es
// en un lugar conocido, su asunto de siempre sale primero marcado con 📍.
const ASUNTOS_BASE = ["Auditorías a cuadrilla", "Visita a cuadrilla en campo", "Supervisión de OS", "Comida", "Gasolinería", "Junta"];
function topAsuntos(n) {
  const c = {};
  (sheet.rows || []).forEach(x => { const t = String(x.asunto || "").trim(); if (t && !/^(AJUSTE|DÍA DE DESCANSO|Regreso a domicilio|Arranque de operaciones)/i.test(t)) c[t] = (c[t] || 0) + 1; });
  load(AKEY, []).forEach((t, i) => { c[t] = (c[t] || 0) + 3 - i * 0.3; });   // lo reciente pesa un poco más
  const out = Object.keys(c).sort((a, b) => c[b] - c[a]);
  ASUNTOS_BASE.forEach(t => { if (!out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t); });
  return out.slice(0, n);
}
function asuntoChips(i, suggest, n) {
  const c = el("div", "chips");
  const list = topAsuntos(n || 8).filter(t => !suggest || t.toLowerCase() !== suggest.toLowerCase());
  (suggest ? [suggest] : []).concat(list).forEach((t, k) => {
    const b = el("button", "chip asu" + (t === i.value ? " on" : "") + (suggest && k === 0 ? " sug" : ""), (suggest && k === 0 ? "📍 " : "") + t);
    b.type = "button";
    b.onclick = () => { i.value = t; i.dataset.edited = "1"; i.classList.add("auto"); i.classList.remove("bad"); c.querySelectorAll(".chip").forEach(x => x.classList.toggle("on", x === b)); i.dispatchEvent(new Event("input")); };
    c.appendChild(b);
  });
  return c;
}
function asuntoField(sh, value, suggest) {
  const l = el("label", "", "Asunto (obligatorio)"); const i = el("input"); i.id = "f_asunto"; i.required = true; i.placeholder = "Toca un asunto o escríbelo"; i.value = value || ""; bindInput(i); l.appendChild(i); sh.appendChild(l);
  sh.appendChild(asuntoChips(i, suggest));
  return i;
}

// ---------- lugares conocidos ----------
// Cada vez que guardas una parada con asunto, la app recuerda ese sitio (radio de detección). También aprende
// de lo que ya está en la hoja. En la siguiente parada ahí mismo propone el mismo nombre y asunto.
const PKEY = "bitacora-lugares";
const parseC = s => { const m = String(s || "").match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/); return m ? { lat: +m[1], lon: +m[2] } : null; };
let _sheetPlaces = null, _sheetPlacesFor = null;
function sheetPlaces() {
  if (_sheetPlacesFor === sheet.rows) return _sheetPlaces;
  const out = [];
  (sheet.rows || []).forEach(x => {
    const c = parseC(x.aC), t = String(x.asunto || "").trim();
    if (!c || !t || isHomeText(x.a) || /^(AJUSTE|DÍA DE DESCANSO|Regreso a domicilio)/i.test(t)) return;
    const p = out.find(q => metersBetween(q, c) <= (cfg.stopRadius || 150));
    if (p) { p.n++; p.asuntos[t] = (p.asuntos[t] || 0) + 1; p.a = x.a || p.a; }
    else out.push({ lat: c.lat, lon: c.lon, a: x.a, asuntos: { [t]: 1 }, n: 1 });
  });
  out.forEach(p => { p.asunto = Object.keys(p.asuntos).sort((a, b) => p.asuntos[b] - p.asuntos[a])[0]; });
  _sheetPlaces = out; _sheetPlacesFor = sheet.rows; return out;
}
function knownPlace(c) {
  if (!c) return null;
  const r = cfg.stopRadius || 150, near = l => l.map(p => ({ p, d: metersBetween(p, c) })).filter(o => o.d <= r).sort((a, b) => a.d - b.d)[0];
  const mine = near(load(PKEY, [])); if (mine) return mine.p;
  const sp = near(sheetPlaces()); return sp ? sp.p : null;
}
function learnPlace(aC, a, asunto) {
  const c = parseC(aC); asunto = String(asunto || "").trim();
  if (!c || !asunto || isHomeText(a) || nearHome(c.lat, c.lon) || /^Regreso a domicilio$/i.test(asunto)) return;
  const l = load(PKEY, []); const r = cfg.stopRadius || 150;
  const p = l.find(q => metersBetween(q, c) <= r);
  if (p) Object.assign(p, { a: a || p.a, asunto, n: (p.n || 1) + 1, t: Date.now() });
  else l.push({ lat: c.lat, lon: c.lon, a, asunto, n: 1, t: Date.now() });
  l.sort((x, y) => y.t - x.t); save(PKEY, l.slice(0, 300));
}
// ---------- varias filas de un solo envío ----------
// Manda varias filas juntas (servicio v10: acción saveMany). Si el servicio es anterior o no hay señal,
// las guarda una por una con el método de siempre (que usa la cola sin señal).
async function saveRows(items) {
  if (!items.length) return [];
  if (items.length > 1 && !queue.length) {
    const r = await rawCall("saveMany", { items: items.map(x => ({ row: x.row || null, entry: x.entry })) });
    if (r.ok && Array.isArray(r.rows)) return r.rows;
    if (!r.net && !/desconocida|unknown|saveMany|versi[oó]n anterior/i.test(r.error || "")) throw new Error(r.error);
  }
  const out = [];
  for (const x of items) {
    const r = await call("save", { row: x.row || null, entry: x.entry });
    if (!r.ok) { const e = new Error(r.error); e.partial = out; throw e; }   // las que sí se guardaron van en e.partial
    out.push(r.row);
  }
  return out;
}

// ---------- completar asuntos en una sola pantalla ----------
// Lista de las filas sin asunto (de hoy o de todo el mes) con sus botones de asunto; se guardan todas de un envío.
function openBatchAsuntos(scope) {
  const rows = (sheet.rows || []).filter(x => (x.kmIni !== "" || x.kmFin !== "") && x.kmFin !== "" && !String(x.asunto || "").trim() && (scope !== "hoy" || x.fTras === day.date));
  const extra = scope === "hoy" ? day.done.filter(d => sinAsunto(d) && isTmp(d.row)) : [];
  if (!rows.length && !extra.length) { banner("ok", "No hay registros sin asunto", "", null, "batch"); return; }
  openModal(sh => {
    sh.append(el("h2", "", "Completar asuntos"), el("p", "hint", (rows.length + extra.length) + (rows.length + extra.length === 1 ? " registro" : " registros") + " sin asunto. Toca un asunto en cada uno (📍 = el que usas en ese lugar) y guarda todo junto."));
    const inputs = [];
    rows.forEach(x => {
      const box = el("div", "batch");
      const kp = knownPlace(parseC(x.aC));
      box.append(el("div", "bh", "Fila " + x.r + " · " + fechaCorta(x.fTras) + " · " + (x.kmFin - x.kmIni) + " km"), el("div", "bt", (x.de || "—") + " → " + (x.a || "—")));
      const i = el("input"); i.placeholder = "Asunto"; i.value = kp ? kp.asunto : ""; if (kp) i.classList.add("auto"); bindInput(i);
      box.append(i, asuntoChips(i, kp ? kp.asunto : "", 5));
      inputs.push({ x, i }); sh.appendChild(box);
    });
    if (extra.length) sh.appendChild(el("p", "hint", extra.length + " parada(s) aún no se suben a la hoja; complétalas desde su pin en el mapa cuando haya señal."));
    const err = errBox(sh);
    const ok = el("button", "primary big", "Guardar asuntos"), no = el("button", "ghost", "Después"); no.onclick = closeModal;
    sh.append(ok, no);
    ok.onclick = async () => {
      const fill = inputs.filter(o => o.i.value.trim().length >= 3);
      if (!fill.length) { inputs.forEach(o => o.i.classList.add("bad")); failMsg(err, "Escribe o toca al menos un asunto."); return; }
      ok.disabled = true; ok.textContent = "Guardando " + fill.length + "…";
      try {
        await saveRows(fill.map(o => ({ row: o.x.r, entry: Object.assign(rowEntry(o.x), { asunto: o.i.value.trim() }) })));
        fill.forEach(o => {
          const t = o.i.value.trim(); rememberAsunto(t); learnPlace(o.x.aC, o.x.a, t); o.x.asunto = t;
          const d = day.done.find(q => q.row === o.x.r && o.x.fTras === day.date); if (d) d.entry.asunto = t;
        });
        persist(); closeModal(); render(); loadSheet();
        const left = inputs.length - fill.length;
        banner("ok", fill.length + (fill.length === 1 ? " asunto guardado" : " asuntos guardados"), left ? "Faltan " + left + "." : "Ya no hay registros sin asunto" + (scope === "hoy" ? " hoy." : " este mes."), null, "batch");
      } catch (e) { failMsg(err, e.message); ok.disabled = false; ok.textContent = "Reintentar"; }
    };
  }, "batch");
}

// nombre para el destino de una parada: el que usaste ahí antes, si no la dirección del GPS
const placeName = (s, addr) => { const p = knownPlace({ lat: s.lat, lon: s.lon }); return p && p.a && !/^-?\d/.test(p.a) ? p.a : addr; };

function placeBox(sh, prefix, title, val, coords) {
  const d = el("details", "place"); const sm = el("summary"); const v = el("b", "", val || "Ubicando…");
  sm.append(el("span", "chg", "cambiar"), el("span", "", title + ": "), v);
  const li = el("label", "", title); const i = el("input"); i.id = "f_" + prefix; i.value = val || ""; li.appendChild(i);
  const lc = el("label", "", "Coordenadas"); const c = el("input", "num"); c.id = "f_" + prefix + "C"; c.value = coords || ""; lc.appendChild(c);
  const upd = () => { v.textContent = i.value || c.value || "—"; };
  bindInput(i, upd); bindInput(c, upd);
  d.append(sm, li, lc); sh.appendChild(d);
  return d;
}
function fuelCheck(sh) {
  const l = el("label", "check"); const c = el("input"); c.type = "checkbox";
  l.append(c, el("span", "", "Aquí cargué combustible (después de guardar se abre la carga con sus fotos)"));
  sh.appendChild(l); return c;
}
function errBox(sh) { const e = el("div", "err"); e.hidden = true; sh.appendChild(e); return e; }
function failMsg(e, msg) { e.textContent = msg; e.hidden = false; }
async function hereInto(prefix) {
  const r = await nat("location");
  if (!r.ok) { setField("f_" + prefix, "Sin ubicación: escríbela", true); return null; }
  const atHome = nearHome(r.lat, r.lon);
  setField("f_" + prefix, atHome ? homeLabel() : (r.address || coordStr(r.lat, r.lon)), true);
  setField("f_" + prefix + "C", atHome ? homeCoords() : coordStr(r.lat, r.lon), true);
  if (atHome && prefix === "a") setField("f_asunto", "Regreso a domicilio", true);
  return r;
}
function openCargaFor(row, km) {
  save(CKEY, Object.assign(load(CKEY, {}), { c_row: String(row), c_km: km !== null && km !== undefined ? String(km) : "" }));
  openCarga();
}

// ---------- registros ----------
function slotsToSend(list) { return list.filter(s => day.photos[s.slot] && day.photos[s.slot].preview && !day.photos[s.slot].uploaded); }
function markUploaded(list) { list.forEach(s => { if (day.photos[s.slot]) day.photos[s.slot].uploaded = true; }); }
async function saveRow(extraSlots) {
  const slots = slotsToSend(extraSlots);
  const r = await call("save", { row: day.row, entry: day.entry, photoSlots: slots });
  if (!r.ok) throw new Error(r.error || "Error al guardar");
  day.row = r.row; markUploaded(slots); persist();
  return r;
}

// Si el km de hoy no empieza donde terminó el último registro, se agrega una fila de ajuste
// para que la suma de KM RECORRIDO de la hoja coincida con el odómetro.
function lastSheetRow() { const r = sheet.rows || []; for (let i = r.length - 1; i >= 0; i--) if (r[i].kmFin !== "" || r[i].kmIni !== "") return r[i]; return null; }
function gapInfo(km, last) {
  last = last === undefined ? lastKnownKm() : last;
  if (last === null || km === null) return null;
  return { last, ini: km, diff: km - last };
}
function renderGapNote(box, km) {
  box.textContent = ""; const g = gapInfo(km);
  if (!g || g.diff === 0) { box.hidden = true; return; }
  box.hidden = false;
  if (g.diff > 0) {
    box.className = "note fuel";
    // la bitácora no lleva filas de "ajuste": esos km se capturan como recorrido en el día que corresponde
    box.appendChild(el("div", "", "El último registro termina en " + fmt(g.last) + " km: hay " + fmt(g.diff) + " km sin registrar. Después agrégalos como recorrido en Pendientes (con la Cronología o a mano)."));
  } else {
    box.className = "note bad";
    box.appendChild(el("div", "", "Es menor que el último km registrado (" + fmt(g.last) + "). Revisa la lectura de la foto."));
  }
}
async function saveGapRow(g) {
  const prev = lastSheetRow();
  const entry = { fTras: day.entry.fTras || today(), kmIni: String(g.last), kmFin: String(g.ini), asunto: ADJ,
    de: prev ? (prev.a || prev.de || "Último registro") : "Último registro", deC: prev ? (prev.aC || prev.deC || "") : "",
    a: day.entry.de || "", aC: day.entry.deC || "" };
  const r = await call("save", { row: null, entry, photoSlots: [] });
  if (!r.ok) throw new Error(r.error || "No se guardó el registro de ajuste");
  return r.row;
}

// ---------- 1. INICIO DE DÍA ----------
async function beginDay(label) {
  if (day.prevKm === undefined) day.prevKm = lastKnownKm();
  const g = gapInfo(num(day.entry.kmIni), day.prevKm);
  let gapRow = null;
  // ya no se escriben filas de ajuste de odómetro; los km faltantes quedan en Pendientes para capturarlos
  day.kmStart = num(day.entry.kmIni);
  await saveRow([{ slot: "ini" }]);
  if (has(day.entry.kmIni)) A.setConfig(JSON.stringify({ lastKm: num(day.entry.kmIni) }));
  banner("ok", label || "Día iniciado", (gapRow ? "Registro de ajuste " + enFila(gapRow) + ". " : "") + "Primer tramo " + enFila(day.row) + ". El recorrido se está grabando.", null, "ok");
  loadSheet();
}

function openStart(mode) {
  if (!cfg.scriptUrl) { banner("bad", "Primero conecta tu hoja", ""); return; }
  const confirm = mode === "confirm";
  if (!confirm && day.stage !== "idle") return;
  if (!confirm) { day.entry.fTras = today(); if (!has(day.entry.de) && home()) { day.entry.de = homeLabel(); day.entry.deC = homeCoords(); } }
  openModal(sh => {
    sh.append(el("h2", "", confirm ? "Km inicial del día" : "Inicio de día"),
      el("p", "hint", fechaLarga(today()) + ". Toma o sube la foto del odómetro: la app lee el kilometraje. Si no acierta, toca los números en la foto."));
    const d = el("div"); d.id = "shot-ini"; sh.appendChild(d);
    const start = day.entry.kmIni || (lastKnownKm() ?? "");
    const ik = kmField(sh, "Km inicial", start, !day.photos.ini && start !== "");
    if (!day.photos.ini && start !== "") sh.appendChild(el("div", "hint", "Prellenado con el último km registrado. Confírmalo con la foto."));
    const gap = el("div", "note fuel"); gap.hidden = true; sh.appendChild(gap);
    bindInput(ik, () => renderGapNote(gap, num(ik.value)));
    renderGapNote(gap, num(ik.value));
    placeBox(sh, "de", "Sale de", day.entry.de || "", day.entry.deC || "");
    const err = errBox(sh);
    const go = el("button", "go big", confirm ? "Guardar km inicial" : "Iniciar día y grabar"); sh.appendChild(go);
    if (!confirm) { const rest = el("button", "linkbtn", "Hoy no uso el vehículo: descanso o apoyo en oficina"); rest.onclick = openRest; sh.appendChild(rest); }
    const no = el("button", "ghost", "Cancelar"); no.onclick = closeModal; sh.appendChild(no);
    let low = false;
    go.onclick = async () => {
      const km = num(ik.value);
      if (km === null) { ik.classList.add("bad"); failMsg(err, "Falta el km inicial: toma la foto o escríbelo."); return; }
      const g = gapInfo(km);
      if (!confirm && g && g.diff < 0 && !low) { low = true; failMsg(err, "El km es menor que el último registrado (" + fmt(g.last) + "). Toca otra vez si es correcto."); return; }
      day.entry.de = $("f_de").value.trim(); day.entry.deC = $("f_deC").value.trim();
      go.disabled = true; go.textContent = confirm ? "Guardando…" : "Arrancando…";
      try {
        if (confirm) { await confirmIni(km); closeModal(); }
        else {
          day.entry.kmIni = String(km); day.prevKm = lastKnownKm();
          markDeparture();
          const t = await nat("startTracking");
          if (!t.ok) throw new Error(t.error || "No se pudo iniciar el GPS");
          day.stage = "running"; day.startedAt = Date.now(); day.tramoStart = Date.now(); persist();
          closeModal(); render();
          await beginDay();
        }
      } catch (e) {
        if (!confirm && day.stage === "running") banner("bad", "El inicio no se guardó en la hoja", e.message + ". El recorrido sí se está grabando.", [{ label: "Reintentar", cls: "primary", run: () => beginDay().catch(x => banner("bad", "Sigue sin guardarse", x.message)) }], "startfail");
        else { failMsg(err, e.message); go.disabled = false; go.textContent = "Reintentar"; }
      } finally { render(); }
    };
  }, "start");
  drawShot("ini");
}

// Después de una salida automática: corrige el km inicial con la foto
async function confirmIni(km) {
  const prev = day.prevKm ?? null;
  const needGap = prev !== null && km > prev && !day.gapOff;
  const first = day.done[0];
  if (!day.row && !first) { day.entry.kmIni = String(km); await beginDay(); }
  else if (!first) {
    day.entry.kmIni = String(km); await saveRow([{ slot: "ini" }]);
    A.setConfig(JSON.stringify({ lastKm: km }));
  } else {
    const ne = Object.assign({}, first.entry, { kmIni: String(km), de: day.entry.de || first.entry.de, deC: day.entry.deC || first.entry.deC });
    const slots = slotsToSend([{ slot: "ini" }]);
    const r = await call("save", { row: first.row, entry: ne, photoSlots: slots }); if (!r.ok) throw new Error(r.error);
    markUploaded(slots); first.entry = ne; first.km = num(ne.kmFin) - km;
  }
  day.kmStart = km; day.iniConfirmed = true; persist(); render(); loadSheet();
  banner("ok", "Km inicial confirmado", fmt(km) + " km.", null, "ok");
}

// Hoy sin vehículo: descanso o apoyo en oficina. El vehículo no se mueve: mismo km al inicio y al final.
function openRest() {
  const km = lastKnownKm();
  openModal(sh => {
    sh.append(el("h2", "", "Hoy no uso el vehículo"),
      el("p", "hint", "Se escribe una fila de " + fechaLarga(today()) + " con el mismo kilometraje al inicio y al final (" + (km !== null ? fmt(km) + " km" : "último km registrado") + "). Hoy no habrá alertas ni grabación de recorrido."));
    const rest = el("button", "warnbtn big", "Día de descanso"), ofi = el("button", "primary big", "Apoyo en oficina"), no = el("button", "ghost", "Cancelar");
    no.onclick = closeModal;
    const go = async (kind, b) => {
      rest.disabled = ofi.disabled = true; b.textContent = "Guardando…";
      const res = kind === "rest" ? await call("rest", { date: today(), km }) : await saveDayCompat({ date: today(), replace: false, entries: [noMoveEntry("oficina", km !== null ? String(km) : "")] });
      closeModal();
      if (!res.ok) { banner("bad", "No se guardó el día", saveDayErr(res.error)); return; }
      A.disarm();
      day = freshDay(); day.stage = "rest"; day.noMove = kind; day.row = res.row || (res.rows || [])[0] || null; persist(); render(); loadSheet();
      banner("ok", kind === "rest" ? "Día de descanso registrado" : "Apoyo en oficina registrado", "El vehículo queda en km " + (km !== null ? fmt(km) : "—") + ". Las alertas de hoy quedan apagadas.", null, "ok");
    };
    rest.onclick = () => go("rest", rest); ofi.onclick = () => go("oficina", ofi);
    sh.append(ofi, rest, no);
  });
}

// Salida detectada por el GPS con la app cerrada o abierta (se atiende una sola vez)
const DEPKEY = "bitacora-salida-atendida";
function markDeparture() { if (cfg.departedAt > 0) save(DEPKEY, cfg.departedAt); }
function checkDeparture() {
  cfg = JSON.parse(A.config());
  if (cfg.departedAt > 0 && cfg.departedAt !== load(DEPKEY, 0) && day.stage === "idle" && day.date === today()) startFromDeparture(cfg.departedAt);
}
let departing = false;
async function startFromDeparture(t) {
  if (departing || day.stage !== "idle") return;
  departing = true; save(DEPKEY, t);
  try {
    day.prevKm = lastKnownKm();
    if (!has(day.entry.kmIni) && day.prevKm !== null) day.entry.kmIni = String(day.prevKm);
    day.entry.fTras = today();
    if (home()) { day.entry.de = homeLabel(); day.entry.deC = homeCoords(); }
    day.stage = "running"; day.startedAt = t; day.tramoStart = t; persist(); render(); showTab("hoy");
    if (!cfg.scriptUrl) return;
    if (!has(day.entry.kmIni)) { openStart("confirm"); return; }
    await beginDay("Saliste del domicilio a las " + hm(t));
    banner("alert", "Confirma el km inicial", "Se tomó " + fmt(num(day.entry.kmIni)) + " km del último registro. Toma la foto del odómetro para confirmarlo.", [{ label: "Tomar foto", cls: "primary", run: () => openStart("confirm") }], "confirmIni");
  } catch (e) {
    banner("bad", "La salida quedó grabada, pero no se guardó en la hoja", e.message, [{ label: "Reintentar", cls: "primary", run: () => beginDay().catch(x => banner("bad", "Sigue sin guardarse", x.message)) }], "startfail");
  } finally { departing = false; }
}

// ---------- 2. AGREGAR PARADA ----------
const pastDay = () => day.stage === "running" && day.date !== today();
const lastPointT = () => { const t = trackInfo(); return t.last ? t.last.t : 0; };
// El resumen del GPS se guarda unos segundos: una sola actualización de pantalla lo pedía hasta 10 veces.
// Se vuelve a pedir cuando llega un punto o parada nueva (onNative), al cambiar de día o al agregar/quitar paradas.
let _ti = null, _tiAt = 0;
const trackDirty = () => { _ti = null; _route = null; };
const trackInfo = () => {
  if (_ti && _ti.date === day.date && Date.now() - _tiAt < 4000) return _ti;
  try { _ti = JSON.parse(A.track(day.date)); } catch (e) { _ti = { km: 0, stops: [], active: false, points: 0, last: null }; }
  _ti.date = day.date; _tiAt = Date.now(); return _ti;
};
let _route = null;
const routePts = () => { if (!_route || _route.date !== day.date) { let p = []; try { p = JSON.parse(A.route(day.date)); } catch (e) {} _route = { date: day.date, p }; } return _route.p; };
const pendingStops = () => trackInfo().stops.map((s, i) => ({ s, i })).filter(o => !day.stopsDone[o.s.start]);
const isHomeStop = s => isHomeText(s.address) || nearHome(s.lat, s.lon);

async function closeTramo(s, km, a, aC, asunto, slots, gpsTo) {
  const withPhoto = slots.some(k => day.photos[k] && day.photos[k].preview);
  day.entry = Object.assign({}, day.entry, { kmFin: String(km), a, aC, asunto });
  const r = await saveRow(slots.map(x => ({ slot: x })));
  const g = A.trackKm(day.date, day.tramoStart || 0, gpsTo || s.end || Date.now());
  const prev = { start: day.tramoStart };
  rowGps[day.entry.fTras + "|" + r.row] = g; save(RGKEY, rowGps);
  day.done.push({ row: r.row, de: day.entry.de, a, km: km - (num(day.entry.kmIni) ?? km), gps: g, entry: Object.assign({}, day.entry), prev, stop: s.start, photo: withPhoto });
  day.stopsDone[s.start] = { row: r.row, km, confirmed: withPhoto };
  slots.concat(["ini"]).forEach(k => { delete day.photos[k]; A.clearPhoto(k); });
  // el siguiente tramo sale de aquí con el km de este registro
  day.entry = { fTras: day.date, kmIni: String(km), de: a, deC: aC, asunto: "" };
  day.row = null; day.tramoStart = gpsTo || s.end || Date.now();
  A.setConfig(JSON.stringify({ lastKm: km }));
  persist(); render(); loadSheet();
  return r.row;
}

// Una sola ventana para todas las paradas: asunto, foto del odómetro, km comparado con el GPS y lugar
function stopSheet(o) {
  openModal(sh => {
    sh.append(el("h2", "", o.title), el("p", "hint", o.hint));
    const kp0 = knownPlace(parseC(o.aC));
    const asu = asuntoField(sh, o.asunto || (kp0 ? kp0.asunto : ""), kp0 ? kp0.asunto : "");
    if (!o.asunto && kp0) asu.classList.add("auto");
    const d = el("div"); d.id = "shot-" + o.slot; sh.appendChild(d);
    const ik = kmField(sh, "Km en esta parada", o.kmValue ?? "", !!o.kmEstimated);
    const cmp = el("div", "cmpbox"); sh.appendChild(cmp);
    const use = el("button", "ghost small"); sh.appendChild(use);
    const recompute = () => {
      const km = num(ik.value), g = o.gps();
      const odo = km !== null && o.ini !== null ? km - o.ini : null;
      const warn = compareBox(cmp, "Este tramo", odo, g);
      if (odo !== null && odo < 0) cmp.appendChild(el("div", "err", "Es menor que el km inicial del tramo (" + fmt(o.ini) + ")."));
      else if (warn) cmp.appendChild(el("div", "err", "La diferencia con el GPS es grande: revisa que la lectura sea correcta."));
      const e = o.ini !== null && g !== null ? Math.round(o.ini + g) : null;
      use.hidden = e === null || km !== null; use.textContent = "Usar km estimado por GPS: " + fmt(e); use.onclick = () => setField("f_km", e);
    };
    bindInput(ik, recompute); recompute();
    placeBox(sh, "a", "Lugar", o.a || "", o.aC || "");
    const fuel = fuelCheck(sh);
    const err = errBox(sh);
    const ok = el("button", "primary big", "Guardar parada"); const no = el("button", "ghost", o.cancel || "Cancelar"); no.onclick = closeModal;
    sh.append(ok, no);
    ok.onclick = async () => {
      const km = num(ik.value);
      if (!asuntoOk(asu, err)) return;
      if (km === null) { ik.classList.add("bad"); failMsg(err, "Falta el km: toma la foto del odómetro o usa el estimado por GPS."); return; }
      if (o.ini !== null && km < o.ini) { ik.classList.add("bad"); failMsg(err, "El km no puede ser menor al inicial del tramo (" + fmt(o.ini) + ")."); return; }
      const mm = mismatch(o.ini !== null ? km - o.ini : null, o.gps());
      if (mm && ok.dataset.sure !== String(km)) { ok.dataset.sure = String(km); ik.classList.add("bad"); failMsg(err, mm); return; }
      ok.disabled = true; ok.textContent = "Guardando…"; err.hidden = true;
      try {
        const asunto = asu.value.trim();
        const row = await o.save(km, $("f_a").value.trim(), $("f_aC").value.trim(), asunto);
        rememberAsunto(asunto); learnPlace($("f_aC") ? $("f_aC").value : o.aC, $("f_a") ? $("f_a").value.trim() : o.a, asunto);
        closeModal();
        banner("ok", "Parada guardada " + enFila(row), "Km " + fmt(km) + (asunto ? " · " + asunto : "") + ". El siguiente tramo arranca aquí.", null, "ok");
        if (fuel.checked) openCargaFor(row, km);
      } catch (e) { failMsg(err, e.message); ok.disabled = false; ok.textContent = "Reintentar"; }
    };
    if (o.undo) {
      const undo = el("button", "linkbtn", "No fue parada: quitar este registro"); undo.style.color = "var(--bad)";
      let armed = false;
      undo.onclick = async () => {
        if (!armed) { armed = true; undo.textContent = "Toca otra vez para quitarlo"; return; }
        undo.disabled = true;
        try { await o.undo(); closeModal(); } catch (e) { failMsg(err, e.message); undo.disabled = false; }
      };
      sh.appendChild(undo);
    }
  }, "stop");
  drawShot(o.slot);
  if (o.locate) hereInto("a");
}

async function openStop() {
  if (day.stage !== "running") return;
  if (pastDay()) { openFinish(); return; }
  // si el vehículo ya está detenido en una parada registrada, se edita esa en lugar de duplicarla
  const t = trackInfo();
  const cur = t.stops.map((s, i) => ({ s, i })).filter(o => o.s.open).pop();
  if (cur && day.stopsDone[cur.s.start] && day.stopsDone[cur.s.start].row) { const st = day.stopsDone[cur.s.start]; openConfirm(cur.s, cur.i, st.row, st.km); return; }
  if (pendingStops().some(o => o.s !== (cur && cur.s) && !isHomeStop(o.s))) await autoRegisterPending(true);
  const ini = num(day.entry.kmIni);
  delete day.photos.pman; A.clearPhoto("pman");
  const existing = cur && !day.stopsDone[cur.s.start] ? cur.s : null;
  stopSheet({
    title: "Agregar parada",
    hint: "Tramo " + (day.done.length + 1) + " · sale de " + (day.entry.de || "inicio") + (ini !== null ? " (km " + fmt(ini) + ")" : "") + ". Escribe el asunto y toma o sube la foto del odómetro: la app lee el km y lo compara con lo grabado.",
    slot: "pman", ini, gps: () => tramoKm(), kmValue: "", locate: true,
    save: (km, a, aC, asunto) => saveManualStop(existing, km, a, aC, asunto)
  });
}

async function saveManualStop(existing, km, a, aC, asunto) {
  registering = true;
  try {
    let s = existing;
    if (!s) {
      const before = new Set(trackInfo().stops.map(x => x.start));
      const r = await nat("addStop", day.date);
      if (!r.ok) throw new Error(r.error || "No se obtuvo la ubicación");
      for (let i = 0; i < 12 && !s; i++) { await sleep(250); s = trackInfo().stops.filter(x => !before.has(x.start)).pop() || null; }
      if (!s) s = { start: Date.now(), end: Date.now(), lat: r.lat, lon: r.lon, address: r.address || "" };
      if (!a) a = r.address || coordStr(r.lat, r.lon);
      if (!aC) aC = coordStr(r.lat, r.lon);
    }
    return await closeTramo(s, km, a || s.address || coordStr(s.lat, s.lon), aC || coordStr(s.lat, s.lon), asunto, ["pman"], s.start);
  } finally { registering = false; }
}

// Paradas detectadas solas (7 min dentro de 150 m): se registran con el km estimado por GPS
// y se pide el asunto; la foto del odómetro es opcional para corregir el km.
let registering = false;
async function autoRegisterPending(silent) {
  if (day.stage !== "running" || registering || !cfg.scriptUrl || !cfg.registered) return;
  if (!silent && flow && flow !== "carga") return;
  const pend = pendingStops(); if (!pend.length) return;
  if (num(day.entry.kmIni) === null) { if (!silent && $("modal").hidden) openStart("confirm"); return; }
  registering = true;
  let last = null, homeStop = null;
  try {
    const n = pend.filter(o => !isHomeStop(o.s)).length; let k = 0;
    const firstHome = pend.findIndex(o => isHomeStop(o.s));
    const before = firstHome < 0 ? pend : pend.slice(0, firstHome);
    if (before.length > 1) {   // varias paradas juntas: se calculan en cadena y se guardan en un solo envío
      banner("alert", "Registrando " + before.length + " paradas en la hoja…", "Se guardan todas juntas; al terminar se abre la última para su asunto.", null, "regprog");
      last = await registerBatch(before);
      if (firstHome >= 0) homeStop = pend[firstHome];
    } else
    for (const o of pend) {
      const s = o.s;
      if (isHomeStop(s)) { homeStop = o; break; }
      if (n > 1) banner("alert", "Registrando paradas en la hoja… " + (++k) + " de " + n, "Puedes seguir usando la app; al terminar se abre la última para su asunto.", null, "regprog");
      const ini = num(day.entry.kmIni), tk = A.trackKm(day.date, day.tramoStart || 0, s.start);
      const km = Math.round(ini + (tk || 0));
      const row = await closeTramo(s, km, placeName(s, s.address || coordStr(s.lat, s.lon)), coordStr(s.lat, s.lon), ((x => x && x.sure ? x.asunto : "")(iaAsunto({ lat: s.lat, lon: s.lon }))), [], s.start);
      last = { s, i: o.i, row, km };
    }
  } catch (e) {
    banner("bad", "La parada quedó en el recorrido, pero no se guardó en la hoja", e.message + ". Se reintentará sola.", [{ label: "Reintentar ahora", cls: "primary", run: () => autoRegisterPending() }], "regfail");
  } finally { registering = false; dropBanner("regprog"); renderToday(); }
  if (silent) return;
  if (homeStop && day.homeAsked !== homeStop.s.start && $("modal").hidden) { day.homeAsked = homeStop.s.start; persist(); showTab("hoy"); openFinish(homeStop.s); return; }
  if (last && $("modal").hidden) { showTab("hoy"); openConfirm(last.s, last.i, last.row, last.km); }
}

async function registerBatch(list) {
  const date = day.date; let ini = num(day.entry.kmIni), from = day.tramoStart || 0, entry = Object.assign({}, day.entry);
  const plan = [];
  list.forEach((o, j) => {
    const s = o.s, g = A.trackKm(date, from, s.start), km = Math.round(ini + (g || 0));
    const a = placeName(s, s.address || coordStr(s.lat, s.lon)), aC = coordStr(s.lat, s.lon);
    const ia = iaAsunto({ lat: s.lat, lon: s.lon }), e = Object.assign({}, entry, { kmFin: String(km), a, aC, asunto: ia && ia.sure ? ia.asunto : "" });
    plan.push({ o, s, g, km, a, aC, e, from, row: j === 0 ? day.row : null });
    entry = { fTras: date, kmIni: String(km), de: a, deC: aC, asunto: "" }; ini = km; from = s.start;
  });
  let rows, fail = null;
  try { rows = await saveRows(plan.map(p => ({ row: p.row, entry: p.e }))); }
  catch (e) { rows = e.partial || []; fail = e; if (!rows.length) throw e; }
  plan.length = rows.length; entry = rows.length < list.length ? Object.assign({}, entry, { kmIni: String(plan[plan.length - 1].km), de: plan[plan.length - 1].a, deC: plan[plan.length - 1].aC }) : entry;
  plan.forEach((p, j) => {
    const row = rows[j];
    rowGps[date + "|" + row] = p.g;
    day.done.push({ row, de: p.e.de, a: p.a, km: p.km - (num(p.e.kmIni) ?? p.km), gps: p.g, entry: p.e, prev: { start: p.from }, stop: p.s.start, photo: false });
    day.stopsDone[p.s.start] = { row, km: p.km, confirmed: false };
  });
  save(RGKEY, rowGps);
  delete day.photos.ini; A.clearPhoto("ini");
  const lp = plan[plan.length - 1];
  day.entry = entry; day.row = null; day.tramoStart = lp.s.start;
  A.setConfig(JSON.stringify({ lastKm: lp.km }));
  persist(); render(); loadSheet();
  if (fail) throw fail;
  return { s: lp.s, i: lp.o.i, row: rows[rows.length - 1], km: lp.km };
}

// Parada ya registrada (detectada sola o manual): asunto, foto y corrección del km
function openConfirm(s, i, row, kmEst) {
  const kp = "p" + s.start;
  const done = day.done.find(d => d.row === row); if (!done) return;
  const last = day.done[day.done.length - 1] === done;
  stopSheet({
    title: "Parada " + (i + 1) + (isTmp(row) ? " · pendiente de subir" : " · fila " + row),
    hint: (s.address || coordStr(s.lat, s.lon)) + " · " + hm(s.start) + (s.open ? " (sigues aquí)" : "–" + hm(s.end)) + (done.photo ? ". Ya tiene foto del odómetro." : ". Se registró con el km estimado por GPS: escribe el asunto y, si puedes, toma la foto del odómetro para el km real."),
    slot: kp, ini: num(done.entry.kmIni), gps: () => done.gps ?? null,
    kmValue: num(done.entry.kmFin) ?? kmEst, kmEstimated: !done.photo, asunto: done.entry.asunto || "", a: done.entry.a, aC: done.entry.aC, cancel: "Después",
    save: (km, a, aC, asunto) => updateStop(done, s, km, a, aC, asunto, kp),
    undo: last ? async () => {
      const res = await call("delete", { row });
      if (!res.ok) throw new Error(res.error);
      const e = done.entry;
      day.entry = Object.assign({}, e, { kmFin: "", a: "", aC: "", asunto: "" });
      day.row = null; day.tramoStart = done.prev ? done.prev.start : day.tramoStart;
      day.done.pop(); day.stopsDone[s.start] = { ignored: true };
      if (res.shifted) shiftRows(row, -1);
      persist(); render(); loadSheet();
      banner("ok", "Registro quitado", "El tramo sigue abierto desde " + (e.de || "el inicio") + ".", null, "ok");
    } : null
  });
}

// Guarda la parada y encadena los registros siguientes: cada uno empieza donde terminó el anterior.
// Si el km cambió, los siguientes que eran estimados por GPS se recorren la misma diferencia.
async function updateStop(done, s, km, a, aC, asunto, kp) {
  const oldFin = num(done.entry.kmFin);
  const entry = Object.assign({}, done.entry, { kmFin: String(km), a, aC, asunto });
  const slots = slotsToSend([{ slot: kp }]);
  const res = await call("save", { row: done.row, entry, photoSlots: slots });
  if (!res.ok) throw new Error(res.error);
  slots.forEach(x => { delete day.photos[x.slot]; A.clearPhoto(x.slot); });
  done.entry = entry; done.km = km - (num(entry.kmIni) ?? km); done.a = a;
  if (slots.length) done.photo = true;
  const st = day.stopsDone[s.start] || (day.stopsDone[s.start] = { row: done.row });
  st.km = km; st.confirmed = st.confirmed || slots.length > 0;
  const delta = oldFin !== null ? km - oldFin : 0;
  let prevFin = km, prevA = a, prevAC = aC, stuck = null;
  const upd = [];   // se calculan todas las filas siguientes y se mandan juntas (un solo envío)
  for (let j = day.done.indexOf(done) + 1; j < day.done.length; j++) {
    const nx = day.done[j], fin = num(nx.entry.kmFin);
    const ne = Object.assign({}, nx.entry, { kmIni: String(prevFin), de: prevA, deC: prevAC });
    if (!nx.photo && delta && fin !== null) ne.kmFin = String(fin + delta);
    if (num(ne.kmFin) !== null && num(ne.kmFin) < prevFin) { stuck = nx.row; break; }   // km real con foto menor: se deja para revisar
    upd.push({ nx, ne, from: prevFin });
    prevFin = num(ne.kmFin) ?? prevFin; prevA = ne.a; prevAC = ne.aC;
  }
  if (upd.length) {
    try { await saveRows(upd.map(u => ({ row: u.nx.row, entry: u.ne }))); }
    catch (e) { stuck = upd[0].nx.row; upd.length = 0; prevFin = km; prevA = a; prevAC = aC; }
    upd.forEach(u => {
      u.nx.entry = u.ne; u.nx.km = num(u.ne.kmFin) - u.from;
      const sd = u.nx.stop && day.stopsDone[u.nx.stop]; if (sd && num(u.ne.kmFin) !== null) sd.km = num(u.ne.kmFin);
    });
  }
  if (!stuck && day.stage === "running") {
    day.entry.kmIni = String(prevFin); day.entry.de = prevA; day.entry.deC = prevAC;
    if (day.row) await saveRow([]);
    A.setConfig(JSON.stringify({ lastKm: prevFin }));
  }
  persist(); render(); loadSheet();
  if (stuck) banner("alert", "Revisa el registro " + (isTmp(stuck) ? "pendiente" : "de la fila " + stuck), "Tiene un km con foto menor al nuevo km de esta parada. Corrígelo en Registros → Revisar bitácora.", null, "cascade");
  return done.row;
}

// ---------- km en cadena (registros) ----------
// Filas siguientes que dependen del km final que cambió: la siguiente empieza con ese km, y así sucesivamente.
function kmChain(x, oldFin) {
  const rows = (sheet.rows || []).filter(y => y.r > x.r && (y.kmIni !== "" || y.kmFin !== "")).sort((a, b) => a.r - b.r);
  const out = []; let prev = oldFin;
  for (const y of rows) { if (num(y.kmIni) !== prev) break; out.push(y); prev = num(y.kmFin); if (prev === null) break; }
  return out;
}
async function cascadeKm(chain, newFin, delta) {
  let prev = newFin; const items = [];
  for (const y of chain) {
    const e = rowEntry(y); e.kmIni = String(prev);
    if (delta && num(y.kmFin) !== null) e.kmFin = String(num(y.kmFin) + delta);
    if (num(e.kmFin) !== null && num(e.kmFin) < prev) { banner("alert", "La cadena se detuvo en la fila " + y.r, "Su km final quedaría menor que el inicial. Revísala a mano.", null, "cascade"); break; }
    items.push({ row: y.r, entry: e }); prev = num(e.kmFin) ?? prev;
  }
  try { await saveRows(items); banner("ok", "Km corregidos en cadena", items.length + (items.length === 1 ? " fila ajustada" : " filas ajustadas") + " (" + items.map(i => i.row).join(", ") + ").", null, "cascade"); }
  catch (e) { banner("bad", "No se corrigió la cadena", e.message, null, "cascade"); }
  // si la cadena llega al tramo abierto de hoy, también se mueve su km inicial
  items.forEach(i => { if (day.row === i.row) { day.entry.kmIni = i.entry.kmIni; persist(); } });
  const last = chain[chain.length - 1];
  if (day.stage === "running" && day.row == null && last && num(day.entry.kmIni) === num(last.kmFin) && delta) { day.entry.kmIni = String(prev); persist(); }
  loadSheet();
}

// ---------- 3. FIN DE DÍA ----------
async function openFinish(homeStop) {
  if (day.stage !== "running") return;
  // primero se registran las paradas pendientes que no son el domicilio
  if (pendingStops().some(o => !isHomeStop(o.s))) await autoRegisterPending(true);
  if (!homeStop) { const h = pendingStops().find(o => isHomeStop(o.s)); if (h) homeStop = h.s; }
  const lastDone = day.done[day.done.length - 1];
  const past = pastDay();
  const endT = homeStop ? homeStop.start : past ? lastPointT() : 0;
  // versiones anteriores ya registraban la llegada a casa como parada: entonces se corrige esa fila
  const legacyHome = !homeStop && lastDone && !day.row && isHomeText(lastDone.a) && (tramoKm(endT) || 0) < 0.5;
  // no se cierra el día mientras haya paradas sin asunto: se abre la primera que falte
  const falta = day.done.filter(d => sinAsunto(d) && !(legacyHome && d === lastDone));
  if (falta.length) {
    const d = falta[0], t = trackInfo();
    const i = t.stops.findIndex(x => day.stopsDone[x.start] && day.stopsDone[x.start].row === d.row);
    banner("warn", falta.length === 1 ? "Falta el asunto de 1 parada" : "Faltan los asuntos de " + falta.length + " paradas", "Escríbelo para poder cerrar el día.", null, "asunto");
    if (falta.length > 1 && falta.some(q => !isTmp(q.row))) { openBatchAsuntos("hoy"); return; }
    if (i >= 0) { const st = day.stopsDone[t.stops[i].start]; openConfirm(t.stops[i], i, st.row, st.km); return; }
    const x = (sheet.rows || []).find(r => r.r === d.row); if (x) { editRow(x); return; }
  }
  const ini = legacyHome ? num(lastDone.entry.kmIni) : num(day.entry.kmIni);
  const gpsTramo = legacyHome ? (lastDone.gps ?? null) : tramoKm(endT);
  const est = ini !== null && gpsTramo !== null ? Math.round(ini + gpsTramo) : null;
  const kmStart = dayKmStart(), gpsTotal = gpsDay();
  const atHome = !!homeStop || legacyHome;
  openModal(sh => {
    sh.append(el("h2", "", past ? "Cerrar el " + fechaLarga(day.date) : "Fin de día"),
      el("p", "hint", past ? "Este día quedó abierto. Se llenó con lo grabado hasta las " + (endT ? hm(endT) : "—") + (homeStop ? " (llegada al domicilio)" : "") + ". Si no has movido el vehículo desde entonces, la foto del odómetro de ahora sirve; si ya lo usaste hoy, deja el km estimado." : homeStop ? "Llegaste al domicilio a las " + hm(homeStop.start) + ". Ya se llenó con el recorrido grabado; toma la foto del odómetro para confirmar el km real y cierra el día."
        : "Toma o sube la foto del odómetro al llegar. La app lee el km, lo compara con el recorrido grabado y llena el último registro."));
    const d = el("div"); d.id = "shot-fin"; sh.appendChild(d);
    const ik = kmField(sh, "Km final", day.photos.fin && day.photos.fin.km != null ? day.photos.fin.km : est, !(day.photos.fin && day.photos.fin.km != null) && est !== null);
    if (est !== null) sh.appendChild(el("div", "hint", "Estimado por GPS: " + fmt(est) + " km."));
    const c1 = el("div", "cmpbox"), c2 = el("div", "cmpbox"); sh.append(c1, c2);
    const recompute = () => {
      const km = num(ik.value);
      const w1 = compareBox(c1, "Último tramo · desde " + (legacyHome ? lastDone.entry.de : day.entry.de || "inicio"), km !== null && ini !== null ? km - ini : null, gpsTramo);
      compareBox(c2, "Todo el día", km !== null && kmStart !== null ? km - kmStart : null, gpsTotal);
      if (km !== null && ini !== null && km < ini) c1.appendChild(el("div", "err", "Es menor que el km inicial del tramo (" + fmt(ini) + ")."));
      else if (w1) c1.appendChild(el("div", "err", "La diferencia con el GPS es grande: revisa la lectura."));
    };
    bindInput(ik, recompute); recompute();
    const asu = asuntoField(sh, atHome ? "Regreso a domicilio" : "");
    placeBox(sh, "a", "Llega a", atHome && home() ? homeLabel() : "", atHome && home() ? homeCoords() : "");
    const err = errBox(sh);
    const ok = el("button", "primary big", "Cerrar día y guardar"); const no = el("button", "ghost", "Después"); no.onclick = closeModal;
    sh.append(ok, no);
    ok.onclick = async () => {
      const km = num(ik.value);
      if (!asuntoOk(asu, err)) return;
      if (km === null) { ik.classList.add("bad"); failMsg(err, "Falta el km final: toma la foto o escríbelo."); return; }
      if (ini !== null && km < ini) { ik.classList.add("bad"); failMsg(err, "El km final no puede ser menor al inicial del tramo (" + fmt(ini) + ")."); return; }
      const mm = mismatch(ini !== null ? km - ini : null, gpsTramo);
      if (mm && ok.dataset.sure !== String(km)) { ok.dataset.sure = String(km); ik.classList.add("bad"); failMsg(err, mm); return; }
      // cerrar lejos de casa pide confirmarlo con un segundo toque (evita cerrar el día por error)
      if (!atHome && !past && !isHomeText($("f_a").value) && ok.dataset.away !== "1") {
        ok.dataset.away = "1"; ok.classList.add("warnbtn");
        failMsg(err, "No estás en tu domicilio. Si de verdad terminaste la jornada aquí, toca otra vez «" + ok.textContent + "». Si solo es una parada, cancela y usa Agregar parada.");
        return;
      }
      ok.disabled = true; ok.textContent = "Cerrando el día…"; err.hidden = true;
      try {
        await finishDay(km, $("f_a").value.trim(), $("f_aC").value.trim(), asu.value.trim(), homeStop, legacyHome, endT);
        closeModal();
      } catch (e) { failMsg(err, e.message + ". El recorrido sigue grabando; vuelve a intentar con señal."); ok.disabled = false; ok.textContent = "Reintentar"; }
    };
  }, "fin");
  drawShot("fin");
  if (past && !atHome) { const t = trackInfo(); if (t.last) { const h = nearHome(t.last.lat, t.last.lon); setField("f_a", h ? homeLabel() : coordStr(t.last.lat, t.last.lon), true); setField("f_aC", h ? homeCoords() : coordStr(t.last.lat, t.last.lon), true); if (h) setField("f_asunto", "Regreso a domicilio", true); } }
  else if (!atHome) hereInto("a");
}

async function finishDay(km, a, aC, asunto, homeStop, legacyHome, endT) {
  const past = pastDay(), closedDate = day.date;
  let row;
  if (legacyHome) {
    const ld = day.done[day.done.length - 1];
    const entry = Object.assign({}, ld.entry, { kmFin: String(km), a: a || ld.entry.a, aC: aC || ld.entry.aC, asunto: asunto || ld.entry.asunto });
    const slots = slotsToSend([{ slot: "fin" }]);
    const r = await call("save", { row: ld.row, entry, photoSlots: slots }); if (!r.ok) throw new Error(r.error);
    markUploaded(slots); ld.entry = entry; ld.km = km - (num(entry.kmIni) ?? km); row = r.row;
  } else {
    if (!a && home() && homeStop) { a = homeLabel(); aC = homeCoords(); }
    day.entry = Object.assign({}, day.entry, { kmFin: String(km), a, aC, asunto: asunto || (isHomeText(a) ? "Regreso a domicilio" : "") });
    const r = await saveRow([{ slot: "fin" }]); row = r.row;
    const g = tramoKm(endT || 0); rowGps[day.entry.fTras + "|" + row] = g; save(RGKEY, rowGps);
    day.done.push({ row, de: day.entry.de, a: day.entry.a, km: km - (num(day.entry.kmIni) ?? km), gps: g, entry: Object.assign({}, day.entry), stop: homeStop ? homeStop.start : null, photo: !!(day.photos.fin && day.photos.fin.preview) });
    if (homeStop) day.stopsDone[homeStop.start] = { row, km, confirmed: !!(day.photos.fin && day.photos.fin.preview) };
  }
  rememberAsunto(asunto);
  // solo se detiene el GPS si está grabando este mismo día (el de hoy puede seguir grabando)
  if (trackInfo().active) { A.stopTracking(); trackDirty(); }
  A.setConfig(JSON.stringify({ lastKm: km }));
  const odoTot = km - (dayKmStart() ?? km);
  const k = await nat("exportTrack", day.date, true, String(odoTot));
  day.gpsKm = gpsDay(); day.kmEnd = km; day.endedAt = endT || Date.now(); day.stage = "closed"; day.kml = k; persist();
  banner("ok", "Día cerrado", day.done.length + (day.done.length === 1 ? " registro" : " registros") + (isTmp(row) ? " (algunos pendientes de subir)" : " (última fila " + row + ")") + " · " + fmt(odoTot) + " km por odómetro" + (day.gpsKm !== null ? " · " + fmt(day.gpsKm, 1) + " km por GPS" : "") + "." + (k.links && k.links.kml ? " Recorrido KML en Drive." : ""), null, "ok");
  const summary = daySummary();
  banner("ok", "Resumen del día listo", "Km, paradas y asuntos para mandarlo por WhatsApp.", [{ label: "Enviar por WhatsApp", cls: "primary", run: () => shareSummary(summary) }, { label: "Ahora no" }], "resumen");
  if (past) { day = freshDay(); persist(); banner("ok", "Se cerró el " + fechaLarga(closedDate), "Ya puedes iniciar el día de hoy.", null, "past"); }
  render(); loadSheet();
}

// ---------- resumen del día ----------
function daySummary() {
  const ini = dayKmStart(), fin = day.kmEnd ?? (day.done.length ? num(day.done[day.done.length - 1].entry.kmFin) : null);
  const odo = ini !== null && fin !== null ? fin - ini : null, gps = gpsDay();
  const stops = {}; (trackInfo().stops || []).forEach(s => { stops[s.start] = s; });
  const ms = monthStats(), lit = ms.rend && odo !== null ? odo / ms.rend : null, precio = ms.lit > 0 ? ms.imp / ms.lit : null;
  const L = ["*Bitácora Flotilla · " + fechaLarga(day.date) + "*", [cfg.name, cfg.plates].filter(Boolean).join(" · ")];
  L.push("Km: " + (ini !== null ? fmt(ini) : "—") + " → " + (fin !== null ? fmt(fin) : "—") + (odo !== null ? " = *" + fmt(odo) + " km*" : "") + (gps !== null ? " (GPS " + fmt(gps, 1) + ")" : ""));
  L.push("Registros: " + day.done.length);
  day.done.forEach((d, i) => {
    const s = d.stop && stops[d.stop];
    L.push((i + 1) + ". " + (s ? hm(s.start) + " " : "") + (d.entry.asunto || "Sin asunto") + " — " + (d.a || d.entry.a || "—").replace(/^Domicilio particular.*/, "Domicilio") + " (" + fmt(d.km || 0) + " km)");
  });
  if (lit !== null) L.push("Litros estimados: " + fmt(lit, 1) + (precio ? " · Gasto estimado: $" + fmt(lit * precio, 0) : "") + " (rendimiento del mes " + fmt(ms.rend, 1) + " km/L)");
  return L.join("\n");
}
function shareSummary(text) { A.openUrl("https://wa.me/?text=" + encodeURIComponent(text || daySummary())); }
$("actShare").onclick = () => shareSummary();
// estados anteriores del día (respaldo del teléfono): por si el día quedó atorado o con datos equivocados
$("btnStateHist").onclick = () => {
  let h = []; try { h = JSON.parse(A.stateHistory ? A.stateHistory(DKEY) : "[]"); } catch (e) {}
  const label = { idle: "sin iniciar", running: "en curso", closed: "cerrado", rest: "descanso" };
  openModal(sh => {
    sh.append(el("h2", "", "Estados anteriores del día"), el("p", "hint", "El teléfono guarda las últimas 30 versiones del estado del día. Elegir una no cambia la hoja: solo regresa la app a ese momento (después revisa con Revisar bitácora)."));
    const list = h.map(o => { try { return { t: o.t, d: JSON.parse(o.json) }; } catch (e) { return null; } }).filter(o => o && o.d && o.d.stage);
    if (!list.length) sh.appendChild(el("p", "hint", "Todavía no hay versiones guardadas."));
    list.forEach(o => {
      const b = el("button", "rec"); const t = el("span", "t");
      t.append(el("b", "", new Date(o.t).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " · " + (label[o.d.stage] || o.d.stage)),
        el("span", "", fechaCorta(o.d.date) + " · " + (o.d.done || []).length + " registros" + (o.d.row ? " · tramo abierto en fila " + o.d.row : "")));
      b.appendChild(t);
      b.onclick = () => { day = o.d; day.stopsDone = day.stopsDone || {}; day.done = day.done || []; day.photos = day.photos || {}; persist(); closeModal(); render(); loadSheet(); banner("ok", "Se recuperó el estado de las " + hm(o.t), "Día " + (label[day.stage] || day.stage) + ".", null, "hist"); };
      sh.appendChild(b);
    });
    const no = el("button", "ghost", "Cerrar"); no.onclick = closeModal; sh.appendChild(no);
  }, "hist");
};
$("btnReport").onclick = () => openReport();

// ---------- reabrir el día ----------
// Si el día se cerró (o se marcó como descanso) por error, se puede reabrir el mismo día.
const canReopen = () => (day.stage === "closed" || day.stage === "rest") && day.date === today();
function openReopen() {
  if (!canReopen()) return;
  if (day.stage === "rest") {
    openModal(sh => {
      sh.append(el("h2", "", "Quitar el día de descanso"), el("p", "hint", "Se borra la fila de “DÍA DE DESCANSO” de hoy" + (day.row ? " (fila " + day.row + ")" : "") + " y podrás iniciar el día normalmente."));
      const err = el("div", "err"); err.hidden = true;
      const yes = el("button", "warnbtn", "Sí, quitar el descanso"), no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
      yes.onclick = async () => {
        yes.disabled = true; yes.textContent = "Quitando…";
        if (day.row && !isTmp(day.row)) { const r = await call("delete", { row: day.row }); if (!r.ok) { failMsg(err, r.error); yes.disabled = false; yes.textContent = "Reintentar"; return; } }
        closeModal(); day = freshDay(); persist(); render(); loadSheet();
        banner("ok", "Se quitó el día de descanso", "Ya puedes iniciar el día con Inicio de día.", null, "reopen");
      };
      const r = el("div", "actions"); r.append(yes, no); sh.append(err, r);
    }, "reopen");
    return;
  }
  const ld = day.done[day.done.length - 1];
  const kmEnd = day.kmEnd ?? (ld ? num(ld.entry.kmFin) : null);
  openModal(sh => {
    sh.append(el("h2", "", "Reabrir el día"), el("p", "hint", "El día se cerró a las " + (day.endedAt ? hm(day.endedAt) : "—") + (kmEnd !== null ? " con km " + fmt(kmEnd) : "") + ". Elige cómo seguir; el recorrido vuelve a grabarse."));
    const err = el("div", "err"); err.hidden = true;
    const busy = b => { [o1, o2].forEach(x => { if (x) x.disabled = true; }); b.textContent = "Reabriendo…"; };
    let o1 = null;
    if (ld && !isTmp(ld.row)) {
      o1 = el("button", "primary big", "Deshacer el cierre");
      sh.append(o1, el("p", "hint", "El último registro (fila " + ld.row + ": " + (ld.de || "—") + " → " + (ld.a || "—") + ") vuelve a quedar abierto: se borran su km final, su destino y su asunto, y sigues ese mismo tramo. Úsalo si cerraste antes de llegar."));
      o1.onclick = async () => {
        busy(o1);
        const e = Object.assign({}, ld.entry, { kmFin: "", a: "", aC: "", asunto: /regreso a domicilio/i.test(ld.entry.asunto || "") ? "" : (ld.entry.asunto || "") });
        const r = await call("save", { row: ld.row, entry: e });
        if (!r.ok) { failMsg(err, r.error); o1.disabled = o2.disabled = false; o1.textContent = "Reintentar"; return; }
        day.done.pop();
        Object.keys(day.stopsDone).forEach(k => { if (day.stopsDone[k].row === ld.row) { day.stopsDone[k] = { row: null, reopened: true }; day.homeAsked = +k; } });
        day.entry = e; day.row = ld.row;
        reopened();
      };
    }
    const o2 = el("button", o1 ? "ghost big" : "primary big", "Seguir con un tramo nuevo");
    sh.append(o2, el("p", "hint", "Los registros se quedan como están y empieza un tramo nuevo desde " + (ld ? (ld.a || "el último destino") : "el último registro") + (kmEnd !== null ? " (km " + fmt(kmEnd) + ")" : "") + ". Úsalo si sí llegaste ahí y vas a salir otra vez."));
    o2.onclick = () => {
      busy(o2);
      day.row = null; day.tramoStart = Date.now();
      day.entry = { fTras: day.date, kmIni: kmEnd !== null ? String(kmEnd) : "", de: ld ? ld.a : "", deC: ld ? (ld.entry.aC || "") : "", asunto: "" };
      reopened(ld && /regreso a domicilio/i.test(ld.entry.asunto || "") && !isTmp(ld.row) ? ld : null);
    };
    const no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
    const r = el("div", "actions"); r.appendChild(no); sh.append(err, r);
  }, "reopen");
}
async function reopened(fixLast) {
  day.stage = "running"; day.kmEnd = null; day.endedAt = null; day.kml = null;
  persist(); closeModal(); render();
  await startTracking();
  banner("ok", "Día reabierto", "El recorrido se está grabando otra vez" + (day.row ? " y el tramo de la fila " + day.row + " quedó abierto." : ". El tramo nuevo sale de " + (day.entry.de || "tu último destino") + ".") + " Ciérralo con Fin de día al llegar a casa.",
    fixLast ? [{ label: "Cambiar el asunto “Regreso a domicilio” de la fila " + fixLast.row, cls: "primary", run: () => { const x = (sheet.rows || []).find(y => y.r === fixLast.row); if (x) editRow(x); } }] : null, "reopen");
  loadSheet();
}
$("actReopen").onclick = () => openReopen();

// ---------- pantalla Hoy ----------
async function shareKml(scope) {
  const r = await nat("shareKml", scope);
  if (!r.ok) banner("bad", "No se pudo exportar el KML", r.error);
  else if (r.local) banner("ok", "KML listo", "También quedó en " + r.local + ".", null, "kml");
}
async function startTracking() { const t = await nat("startTracking"); if (!t.ok) banner("bad", "No se pudo reanudar", t.error || ""); renderToday(); }
function monthStats() {
  let km = 0, lit = 0, imp = 0;
  (sheet.rows || []).forEach(x => {
    if (x.kmIni !== "" && x.kmFin !== "" && x.kmFin >= x.kmIni) km += x.kmFin - x.kmIni;
    if (x.litros !== "") lit += +x.litros || 0;
    if (x.importe !== "") imp += +x.importe || 0;
  });
  return { km, lit, imp, rend: lit > 0 ? km / lit : null };
}
// ---------- mini mapa y tarjetas ----------
let map = null, routeLine = null, marks = null, lastSig = "", userMoved = false, fitting = false;
function initMap() {
  if (map || !window.L) { if (!window.L) $("mapBadge").textContent = "Mapa no disponible"; return; }
  map = L.map("map", { zoomControl: false, attributionControl: true, preferCanvas: true, tap: true }).setView([19.83, -99.21], 13);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "darktiles", attribution: "© OpenStreetMap" }).addTo(map);
  routeLine = L.polyline([], { color: routeColor(), weight: 4, opacity: .95, lineJoin: "round" }).addTo(map);
  marks = L.layerGroup().addTo(map);
  map.on("movestart", () => { if (!fitting) userMoved = true; });
  map.on("move zoom resize", placeRadar);
}
// ---------- radar ----------
let radarAt = null;
function placeRadar() {
  const r = $("radar");
  if (!map || !radarAt) { r.hidden = true; return; }
  const sz = map.getSize(), c = map.latLngToContainerPoint(radarAt);
  const d = Math.round(Math.min(sz.x, sz.y) * 0.92);
  Object.assign(r.style, { left: c.x + "px", top: c.y + "px", width: d + "px", height: d + "px" });
  r.hidden = false;
  // distancia real del radio del radar, para las marcas de alcance
  try {
    const m = map.distance(map.containerPointToLatLng(c), map.containerPointToLatLng([c.x + d / 2, c.y]));
    const f = v => v >= 1000 ? fmt(v / 1000, v >= 10000 ? 0 : 1) + " km" : Math.round(v) + " m";
    r.querySelector(".r1").textContent = f(m * 0.75); r.querySelector(".r2").textContent = f(m);
  } catch (e) {}
}
function fitMap(pts, stops) {
  if (!map) return;
  fitting = true;
  let all = pts.concat(stops.map(s => [s.lat, s.lon]));
  // grabando: el mapa sigue tu ubicación al centro (donde está el radar) y alcanza a mostrar todo el recorrido
  if (day.stage === "running" && pts.length > 1) { const c = pts[pts.length - 1]; all = all.concat(all.map(q => [2 * c[0] - q[0], 2 * c[1] - q[1]])); }
  if (all.length > 1) map.fitBounds(L.latLngBounds(all), { padding: [26, 26], maxZoom: 16, animate: false });
  else if (all.length === 1) map.setView(all[0], 15, { animate: false });
  else if (home()) map.setView([home().lat, home().lon], 14, { animate: false });
  setTimeout(() => { fitting = false; }, 300);
}
function renderMap(t) {
  initMap(); if (!map) return;
  const active = day.stage === "running" || day.stage === "closed";
  let pts = [];
  if (active) pts = routePts();
  const stops = active ? t.stops : [];
  routeLine.setLatLngs(pts);
  marks.clearLayers();
  if (home()) L.marker([home().lat, home().lon], { icon: L.divIcon({ className: "pinhome", html: "⌂", iconSize: [20, 20] }), keyboard: false }).bindTooltip("Domicilio").addTo(marks);
  if (pts.length) L.circleMarker(pts[0], { radius: 6, color: "#0b0f12", weight: 2, fillColor: "#3ddc84", fillOpacity: 1 }).bindTooltip("Salida").addTo(marks);
  stops.forEach((s, i) => {
    const st = day.stopsDone[s.start];
    const m = L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "pinnum " + (st && st.row ? "done" : "pend"), html: String(i + 1), iconSize: [22, 22] }) });
    const dn = st && st.row ? day.done.find(d => d.row === st.row) : null;
    m.bindTooltip((s.address || coordStr(s.lat, s.lon)) + (dn && dn.entry.asunto ? " · " + dn.entry.asunto : ""));
    m.on("click", () => { if (st && st.row) openConfirm(s, i, st.row, st.km); else if (isHomeStop(s)) openFinish(s); else autoRegisterPending(); });
    m.addTo(marks);
  });
  if (day.stage === "running" && pts.length) L.circleMarker(pts[pts.length - 1], { radius: 7, color: "#fff", weight: 2, fillColor: "#4aa3ff", fillOpacity: 1, className: "pulse" }).bindTooltip("Ubicación actual").addTo(marks);
  const run = day.stage === "running";
  radarAt = run && pts.length ? pts[pts.length - 1] : (run || (day.stage === "idle" && cfg.armed)) && home() ? [home().lat, home().lon] : null;
  $("radar").classList.toggle("idle", !run);
  const sig = day.stage + "|" + pts.length + "|" + stops.length;
  if (sig !== lastSig && !userMoved) fitMap(pts, stops);
  lastSig = sig;
  placeRadar();
  const badge = $("mapBadge");
  badge.textContent = pastDay() ? "Día anterior abierto · " + fmt(t.km || 0, 1) + " km" : day.stage === "running" ? "● Grabando · " + fmt(t.km || 0, 1) + " km" : day.stage === "closed" ? "Recorrido del día · " + fmt(t.km || 0, 1) + " km" : day.stage === "rest" ? "Día de descanso" : cfg.armed ? "Esperando la salida de casa" : "Sin recorrido hoy";
}
$("mapCenter").onclick = () => { userMoved = false; lastSig = ""; renderCluster(); };
$("mapSize").onclick = () => { $("mapWrap").classList.toggle("tall"); setTimeout(() => { if (map) { map.invalidateSize(); userMoved = false; lastSig = ""; renderCluster(); } }, 280); };

function renderCluster() {
  const t = trackInfo();
  renderMap(t);
  const active = day.stage === "running" || day.stage === "closed";
  const kmGps = active ? (t.km || 0) : 0;
  const ini = num(day.entry.kmIni), start = dayKmStart();
  let kmOdo = null;
  if (day.stage === "running" && ini !== null && start !== null) kmOdo = Math.max(0, ini + (tramoKm() || 0) - start);
  else if (day.stage === "closed" && day.kmEnd != null && start !== null) kmOdo = day.kmEnd - start;
  const ms = monthStats();
  const precio = ms.lit > 0 ? ms.imp / ms.lit : null;
  const kmUse = kmOdo ?? kmGps;
  $("tKm").textContent = fmt(kmUse, kmOdo !== null ? 0 : 1);
  $("tKmS").textContent = kmOdo !== null ? "GPS " + fmt(kmGps, 1) : "por GPS";
  $("tRend").textContent = ms.rend !== null ? fmt(ms.rend, 1) : "—";
  $("tRendS").textContent = ms.rend !== null ? "del mes" : "sin cargas";
  const lit = ms.rend ? kmUse / ms.rend : null;
  $("tLit").textContent = lit !== null && active ? "≈ " + fmt(lit, 1) + " L" : "litros —";
  const nStops = day.done.length ? day.done.length - (day.stage === "closed" ? 1 : 0) : (t.stops || []).length;
  const nSin = day.done.filter(sinAsunto).length;
  $("tStops").textContent = String(Math.max(0, nStops));
  $("tStopsS").textContent = nSin ? nSin + " sin asunto" : active ? "registradas" : "";
  $("tStopsS").style.color = nSin ? "var(--bad)" : "";
  $("tLitS").textContent = ms.rend ? "estimado" : "sin datos";
  $("tGas").textContent = lit !== null && precio && active ? "$" + fmt(lit * precio, lit * precio >= 100 ? 0 : 2) : "—";
  $("tGasS").textContent = precio ? money(precio) + "/L" : "estimado";
  const st = $("gStatus"); st.className = "status"; st.textContent = "";
  if (pastDay()) { st.className = "status warn"; st.append("El " + fechaLarga(day.date) + " sigue abierto" + (t.last ? " · último punto " + hm(t.last.t) : "") + " "); const b = el("button", "statusbtn", "Cerrarlo"); b.onclick = () => openFinish(); st.appendChild(b); }
  else if (day.stage === "running") {
    if (!t.active) { st.className = "status warn"; st.append("La grabación del GPS está detenida "); const b = el("button", "statusbtn", "Reanudar"); b.onclick = startTracking; st.appendChild(b); }
    else if (t.last && Date.now() - t.last.t > 5 * 60000) { st.className = "status warn"; st.textContent = "Sin señal de GPS desde las " + hm(t.last.t); }
    else { st.append("Odómetro ≈ "); st.appendChild(el("b", "", ini !== null ? fmt(Math.round(ini + (tramoKm() || 0))) + " km" : "—")); if (t.last) st.append(" · último punto " + hm(t.last.t)); }
  } else if (day.stage === "idle" && cfg.armed) { st.append("Esperando la salida del domicilio para grabar "); const b = el("button", "statusbtn", "Cancelar"); b.onclick = () => { A.disarm(); setTimeout(() => { cfg = JSON.parse(A.config()); render(); }, 300); }; st.appendChild(b); }
  else if (day.stage === "idle") st.textContent = "Último km registrado: " + (lastKnownKm() !== null ? fmt(lastKnownKm()) : "—");
  else if (day.stage === "closed") st.textContent = "Día cerrado" + (day.endedAt ? " a las " + hm(day.endedAt) : "") + (day.kmEnd != null ? " · km " + fmt(day.kmEnd) : "");
  else if (day.stage === "rest") st.textContent = "Día de descanso";
}
function renderActions() {
  const stg = day.stage, run = stg === "running";
  const past = pastDay();
  const homePend = run && (past || pendingStops().some(o => isHomeStop(o.s)));
  $("actStart").disabled = stg !== "idle"; $("actStop").disabled = !run || past; $("actEnd").disabled = !run;
  $("actStartS").textContent = stg === "idle" ? (cfg.armed ? "Se iniciará solo al salir de casa" : "Foto del odómetro y empieza a grabar") : stg === "rest" ? "Hoy es día de descanso" : "Iniciado a las " + (day.startedAt ? hm(day.startedAt) : "—") + (dayKmStart() !== null ? " · km " + fmt(dayKmStart()) : "");
  $("actStopS").textContent = run ? "Tramo " + (day.done.length + 1) + " · foto del odómetro y asunto" : stg === "closed" ? (day.done.length - 1 === 1 ? "1 parada registrada" : day.done.length - 1 > 1 ? day.done.length - 1 + " paradas registradas" : "Sin paradas") : "Disponible al iniciar el día";
  $("actEndS").textContent = past ? "Cierra primero el " + fechaLarga(day.date) : homePend ? "Llegaste al domicilio: cierra el día" : run ? "Foto del odómetro al llegar" : stg === "closed" ? "Cerrado" + (day.endedAt ? " a las " + hm(day.endedAt) : "") + (day.kmEnd != null ? " · km " + fmt(day.kmEnd) : "") : "Disponible al iniciar el día";
  $("actStart").classList.toggle("next", stg === "idle");
  $("actReopen").hidden = !canReopen();
  $("actShare").hidden = stg !== "closed";
  $("actReopen").textContent = stg === "rest" ? "Quitar el día de descanso (si fue por error)" : "Reabrir el día (si se cerró por error)";
  $("actStop").classList.toggle("next", run && !homePend);
  $("actEnd").classList.toggle("next", homePend);
  // indicación de lo que sigue, debajo de los botones
  const nx = stg === "idle" ? ["Inicio de día", $("actStartS").textContent] : past || homePend ? ["Fin de día", $("actEndS").textContent] : run ? ["Agregar parada", $("actStopS").textContent] : stg === "closed" ? ["Día cerrado", $("actEndS").textContent.replace(/^Cerrado ?/, "")] : ["Descanso", "Hoy no se registra recorrido"];
  const h = $("actHint"); h.textContent = ""; h.appendChild(el("b", "", nx[0])); h.append(" · " + nx[1]);
}
function renderTimeline() {
  const box = $("today"); box.textContent = "";
  if (day.stage !== "running" && day.stage !== "closed") { box.hidden = true; return; }
  box.hidden = false;
  const t = trackInfo();
  const head = el("div", "row2"); head.append(el("h3", "", "Recorrido de hoy"), el("span", "hint", fmt(t.km || 0, 1) + " km GPS · " + t.stops.length + (t.stops.length === 1 ? " parada" : " paradas"))); box.appendChild(head);
  const legs = el("div", "legs"); box.appendChild(legs);
  const leg = (cls, n, title, sub, right, onClick) => {
    const r = el("div", "leg " + cls); const a = el("div", "a");
    a.appendChild(el("div", "ttl", title)); (Array.isArray(sub) ? sub : [sub]).filter(Boolean).forEach(x => a.appendChild(typeof x === "string" ? el("div", "hint", x) : x));
    r.append(el("span", "n", n), a, el("span", "m", right || "")); if (onClick) r.onclick = onClick; else r.style.cursor = "default";
    legs.appendChild(r);
  };
  const first = day.done[0] ? day.done[0].entry : day.entry;
  leg("start", "S", "Salida · " + (first.de || "inicio"), "km " + (dayKmStart() !== null ? fmt(dayKmStart()) : "—") + (day.iniConfirmed === false ? " · confirma con foto" : ""), day.startedAt ? hm(day.startedAt) : "", day.stage === "running" && !day.done.length ? () => openStart("confirm") : null);
  t.stops.forEach((s, i) => {
    const st = day.stopsDone[s.start];
    if (st && st.row && day.done.length && day.done[day.done.length - 1].row === st.row && day.stage === "closed" && isHomeStop(s)) return;  // se muestra como llegada
    const dn = st && st.row ? day.done.find(d => d.row === st.row) : null;
    const asu = dn && dn.entry ? dn.entry.asunto : "";
    const sub = [];
    if (st && st.ignored) sub.push("No fue parada");
    else if (st && st.row) {
      const info = el("div", "hint"); info.append("Fila " + st.row + " · "); info.appendChild(el("span", "km", "km " + fmt(st.km)));
      info.appendChild(el("span", "tag" + (st.confirmed ? " ok" : ""), st.confirmed ? "foto ✓" : "estimado GPS")); sub.push(info);
      sub.push(asu ? "Asunto: " + asu : "Toca para agregar el asunto");
    } else sub.push(isHomeStop(s) ? "Llegada al domicilio · toca para cerrar el día" : registering ? "Guardando registro…" : "Toca para registrarla");
    const click = st && st.row ? () => openConfirm(s, i, st.row, st.km) : st && st.ignored ? null : isHomeStop(s) ? () => openFinish(s) : () => autoRegisterPending();
    leg(st && st.row ? "done" : "", String(i + 1), s.address || coordStr(s.lat, s.lon), sub, hm(s.start) + (s.open ? "\nahora" : "–" + hm(s.end)), click);
  });
  if (day.stage === "running") {
    const ini = num(day.entry.kmIni), tk = tramoKm();
    leg("", "›", "En camino", "Desde " + (day.entry.de || "la salida"), (tk !== null ? fmt(tk, 1) + " km" : "") + (ini !== null && tk !== null ? "\n≈ " + fmt(Math.round(ini + tk)) : ""), null);
  } else {
    const ld = day.done[day.done.length - 1];
    if (ld) leg("end", "F", "Llegada · " + (ld.entry.a || "fin"), "km " + fmt(day.kmEnd ?? num(ld.entry.kmFin)) + " · " + fmt((day.kmEnd ?? 0) - (dayKmStart() ?? 0)) + " km por odómetro" + (day.gpsKm != null ? " / " + fmt(day.gpsKm, 1) + " GPS" : ""), day.endedAt ? hm(day.endedAt) : "", null);
  }
  const foot = el("div", "foot");
  const e1 = el("button", "", "Ver en Google Earth"); e1.onclick = () => A.openEarth(day.date);
  const e2 = el("button", "", "Exportar KML"); e2.onclick = () => shareKml(day.date);
  foot.append(e1, e2); box.appendChild(foot);
}
// Vista compacta: mientras se graba y no hay nada que atender (paradas por registrar, asuntos faltantes,
// día anterior abierto o registros en cola) solo se ven el mapa con radar y los tres botones. El menú de abajo no cambia.
let showDetails = false;
function needsAttention() {
  return pendingStops().length > 0 || day.done.some(sinAsunto) || pastDay() || (typeof queue !== "undefined" && queue.length > 0);
}
function applyFocus() {
  const run = day.stage === "running", att = run && needsAttention();
  if (att) showDetails = false;
  const focus = run && !att && !showDetails;
  const was = document.body.classList.contains("focus");
  document.body.classList.toggle("focus", focus);
  const b = $("detToggle"); b.hidden = !run || att;
  b.textContent = focus ? "Ver el recorrido del día" : "Ocultar el recorrido";
  if (was !== focus && map) setTimeout(() => { map.invalidateSize(); placeRadar(); }, 60);
}
$("detToggle").onclick = () => { showDetails = !showDetails; applyFocus(); };
// los botones de abajo solo ocupan lugar cuando hay alguno disponible
function dockSpace() {
  const any = ["actStart", "actStop", "actEnd"].some(id => !$(id).disabled);
  const show = any && !document.body.classList.contains("tab-other") && !document.body.classList.contains("unreg");
  document.querySelector(".dock").hidden = !show;
  document.body.style.setProperty("--dock", show ? "78px" : "0px");
}
function renderToday() { renderCluster(); renderActions(); renderTimeline(); applyFocus(); dockSpace(); }
$("actStart").onclick = () => openStart();
$("actStop").onclick = () => openStop();
$("actEnd").onclick = () => openFinish();

// ---------- carga de combustible ----------
// Fotos: ticket de bomba, voucher de cobro, odómetro y una adicional. Del ticket se leen folio, fecha y hora,
// importe y litros. Se guarda en la fila del traslado que corresponde y en la pestaña de Evidencia que le toca.
// recuadros de la pestaña de Evidencia: voucher → TICKET CAR, ticket → TICKET BOMBA, odómetro → ODÓMETRO, adicional → RESPALDO
const CARGA_SLOTS = [{ slot: "ticket", box: "ticketBomba" }, { slot: "ticketCar", box: "ticketCar" }, { slot: "odoCarga", box: "odometro" }, { slot: "extra", box: "respaldo" }];
const CKEY = "bitacora-carga";
const CF = ["c_folio", "c_fecha", "c_hora", "c_importe", "c_litros", "c_factura", "c_km"];
function updatePump() {
  if (!$("c_importe")) return;
  const imp = num($("c_importe").value), lit = num($("c_litros").value);
  $("c_pImp").textContent = (imp || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $("c_pLit").textContent = (lit || 0).toLocaleString("es-MX", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  $("c_pPre").textContent = imp && lit ? (imp / lit).toFixed(2) : "—";
}
function saveCargaForm() { const o = {}; CF.forEach(k => { if ($(k)) o[k] = $(k).value; }); if ($("c_row")) o.c_row = $("c_row").value; save(CKEY, o); updatePump(); }
// Fila sugerida para una carga de cualquier día: la parada en la gasolinería de ese día, si no la primera
// fila de recorrido sin carga. Una carga de un día pasado se guarda en una fila de ese día, nunca al final.
function cargaSuggest(date) {
  const rs = (sheet.rows || []).filter(x => x.fTras === date && !isNoMoveRow(x) && !(+x.importe > 0)).sort((a, b) => a.r - b.r);
  return rs.find(x => /gasolin/i.test((x.asunto || "") + " " + (x.a || ""))) || rs.find(x => num(x.kmFin) !== null && num(x.kmFin) > num(x.kmIni)) || rs[0] || null;
}
function cargaRowOptions(date) {
  const opts = [];
  const isToday = date === day.date && day.stage === "running";
  const sug = cargaSuggest(date);
  if (sug && !(isToday && sug.r === day.row)) opts.push({ v: String(sug.r), t: "Fila " + sug.r + " · " + (sug.de || "—") + " → " + (sug.a || "abierto") + " (sugerida)" });
  if (isToday) opts.push({ v: "cur", t: "Tramo en curso" + (day.row ? " (fila " + day.row + ")" : "") + " · desde " + (day.entry.de || "inicio") });
  (sheet.rows || []).filter(x => x.fTras === date && !isNoMoveRow(x) && (!isToday || x.r !== day.row) && (!sug || x.r !== sug.r)).slice().reverse()
    .forEach(x => opts.push({ v: String(x.r), t: "Fila " + x.r + " · " + (x.de || "—") + " → " + (x.a || "abierto") + (+x.importe > 0 ? " · ya tiene carga" : "") }));
  if (date >= today()) opts.push({ v: "new", t: "Fila nueva solo para la carga" });
  return opts;
}
// cargas registradas con fecha posterior: su evidencia se recorre una pestaña (servicio v12)
const laterCargas = date => (sheet.rows || []).filter(x => +x.importe > 0 && (x.fCarga || x.fTras) > date);
function openCarga() {
  const saved = load(CKEY, {});
  openModal(sh => {
    sh.append(el("h2", "", "Carga de combustible"), el("p", "hint", "Toma o sube la foto del ticket de bomba: la app lee folio, fecha y hora, importe y litros. Las fotos van a la pestaña de Evidencia que le toca a esta carga."));
    const pump = el("div", "pump");
    [["Importe $", "c_pImp", ""], ["Litros", "c_pLit", ""], ["Precio / L", "c_pPre", " s"]].forEach(([k, id, c]) => { const r = el("div", "r"); const v = el("span", "v" + c, "0"); v.id = id; r.append(el("span", "k", k), v); pump.appendChild(r); });
    sh.appendChild(pump);
    ["ticket", "ticketCar", "odoCarga", "extra"].forEach(k => { const d = el("div"); d.id = "shot-" + k; sh.appendChild(d); });
    const mk = (id, label, type, cls, ph) => { const l = el("label", "", label); const i = el("input", cls || ""); i.id = id; i.type = type || "text"; if (ph) i.placeholder = ph; if (type === "number") i.step = "any"; i.value = saved[id] ?? ""; bindInput(i, () => { saveCargaForm(); if (id === "c_fecha") fillRows(); }); l.appendChild(i); return l; };
    const g1 = el("div", "grid"); g1.append(mk("c_folio", "Folio / # ticket"), mk("c_fecha", "Fecha", "date"), mk("c_hora", "Hora", "time"));
    const g2 = el("div", "grid"); g2.append(mk("c_importe", "Importe ($)", "number", "num"), mk("c_litros", "Litros", "number", "num"));
    const g3 = el("div", "grid"); g3.append(mk("c_km", "Odómetro (km)", "number", "num"), mk("c_factura", "No. factura (opcional)"));
    const lr = el("label", "", "Guardar en el registro del día de la carga"); const sel = el("select"); sel.id = "c_row"; sel.onchange = saveCargaForm; lr.appendChild(sel);
    const dayNote = el("div", "note fuel"); dayNote.hidden = true;
    const err = el("div", "err"); err.hidden = true;
    const ok = el("button", "primary big", "Guardar carga y evidencias"); const no = el("button", "ghost", "Cerrar"); no.onclick = closeModal;
    const clear = el("button", "ghost", "Limpiar"); clear.onclick = () => { save(CKEY, {}); ["ticket", "ticketCar", "odoCarga", "extra"].forEach(k => { delete day.photos[k]; A.clearPhoto(k); }); persist(); openCarga(); };
    sh.append(g1, g2, g3, lr, dayNote, err, ok);
    const act = el("div", "actions"); act.append(clear, no); sh.appendChild(act);
    function fillRows() {
      const d = $("c_fecha").value || today(); const prev = sel.value || saved.c_row;
      sel.textContent = ""; const opts = cargaRowOptions(d);
      opts.forEach(o => { const op = el("option", "", o.t); op.value = o.v; sel.appendChild(op); });
      // una parada recién guardada que la hoja todavía no muestra (solo si no es una fila conocida de otro día)
      if (prev && /^\d+$/.test(prev) && !opts.some(o => o.v === prev) && !(sheet.rows || []).some(x => String(x.r) === prev)) { const op = el("option", "", "Fila " + prev + " · parada recién guardada"); op.value = prev; sel.insertBefore(op, sel.firstChild); }
      if (opts.some(o => o.v === prev) || [...sel.options].some(o => o.value === prev)) sel.value = prev;
      if (!prev || !opts.some(o => o.v === prev)) sel.selectedIndex = 0;
      // un día pasado sin recorrido en la bitácora: primero se captura ese día
      dayNote.textContent = ""; dayNote.hidden = opts.length > 0;
      lr.hidden = !opts.length; ok.disabled = !opts.length;
      if (!opts.length) {
        dayNote.appendChild(el("div", "", "El " + fechaLarga(d) + " no tiene recorrido en la bitácora. Una carga va en el registro del día en que ocurrió: captura primero el recorrido de ese día."));
        const b = el("button", "primary small", "Capturar el recorrido del " + fechaCorta(d)); b.onclick = () => { saveCargaForm(); closeModal(); openDayEditor(d); }; dayNote.appendChild(b);
      } else if (laterCargas(d).length) {
        dayNote.hidden = false; dayNote.appendChild(el("div", "", "Hay " + laterCargas(d).length + (laterCargas(d).length === 1 ? " carga posterior" : " cargas posteriores") + " ya registradas: sus pestañas de evidencia se recorren una para que esta quede en su lugar por fecha."));
      }
    }
    if (!$("c_fecha").value) $("c_fecha").value = today();
    fillRows();
    ok.onclick = async () => {
      const v = id => $(id).value.trim();
      const miss = [];
      if (!v("c_fecha")) miss.push(["c_fecha", "fecha"]);
      if (!(num(v("c_importe")) > 0)) miss.push(["c_importe", "importe"]);
      if (!(num(v("c_litros")) > 0)) miss.push(["c_litros", "litros"]);
      miss.forEach(([id]) => $(id).classList.add("bad"));
      if (miss.length) { err.textContent = "Falta: " + miss.map(m => m[1]).join(", ") + "."; err.hidden = false; return; }
      if (!day.photos.ticket || !day.photos.ticket.preview) { if (!ok.dataset.armed) { ok.dataset.armed = "1"; ok.textContent = "Guardar sin foto del ticket"; err.textContent = "Falta la foto del ticket de bomba para la evidencia."; err.hidden = false; return; } }
      ok.disabled = true; ok.textContent = "Subiendo fotos y guardando…"; err.hidden = true;
      try {
        let row = null; const choice = sel.value;
        if (choice === "cur") { if (!day.row) await saveRow([]); row = day.row; }
        else if (choice !== "new") row = Number(choice);
        const carga = { folio: v("c_folio"), fCarga: v("c_fecha"), hora: v("c_hora"), importe: v("c_importe"), litros: v("c_litros"), factura: v("c_factura"), km: v("c_km") };
        const slots = slotsToSend(CARGA_SLOTS);
        // carga anterior a otras ya registradas: el servicio debe ser v12 para recorrer las pestañas de evidencia;
        // con uno anterior se guarda la carga en su fila de la bitácora sin tocar la evidencia de las demás
        if (row && laterCargas(carga.fCarga).length && !(+x0(row).importe > 0)) {
          const pv = await rawCall("ping", {});
          if (!(pv.ok && pv.version >= 12)) {
            const x = x0(row);
            const r0 = await call("save", { row, entry: Object.assign(rowEntry(x), { factura: carga.factura, fCarga: carga.fCarga, importe: carga.importe, litros: carga.litros, ticket: carga.folio }), keepCarga: true });
            if (!r0.ok) throw new Error(r0.error);
            save(CKEY, {}); closeModal(); loadSheet();
            banner("alert", "Carga guardada en la fila " + row + " de la bitácora", "Sus fotos no se pasaron a una pestaña de Evidencia para no encimarse con la evidencia de las cargas posteriores; eso lo hace el servicio de Google versión 12.", null, "ok");
            return;
          }
        }
        const r = await call("carga", { row, date: v("c_fecha"), carga, photoSlots: slots });
        if (!r.ok) throw new Error(r.error || "Error al guardar la carga");
        markUploaded(slots);
        CARGA_SLOTS.forEach(x => { delete day.photos[x.slot]; A.clearPhoto(x.slot); });
        save(CKEY, {}); persist(); closeModal(); loadSheet();
        if (r.queued) { banner("alert", "Carga guardada en el teléfono, todavía no en la hoja", "Se sube sola al volver la señal (verás \"registros por subir\"). Si falla, queda en el aviso para reintentarla.", null, "ok"); return; }
        banner("ok", "Carga guardada " + enFila(r.row), money(num(carga.importe)) + " · " + fmt(num(carga.litros), 3) + " L · folio " + (carga.folio || "—") + (r.evidenceTab ? ". Fotos y datos en la pestaña " + r.evidenceTab + "." : "."), null, "ok");
      } catch (e) { err.textContent = e.message; err.hidden = false; ok.disabled = false; ok.textContent = "Reintentar"; }
    };
  });
  ["ticket", "ticketCar", "odoCarga", "extra"].forEach(drawShot);
  updatePump();
}
const x0 = r => (sheet.rows || []).find(x => x.r === r) || {};
$("btnCargaReg").onclick = () => { if (!cfg.scriptUrl) { banner("bad", "Primero conecta tu hoja", ""); return; } openCarga(); };

// ---------- hoja ----------
async function loadSheet() {
  if (!cfg.scriptUrl || !cfg.registered) return;
  const r = await call("read");
  if (!r.ok) {
    if (r.net) { $("gStatus") && renderQueue(); return; }   // sin señal: se queda con lo último que leyó
    banner("bad", "No se pudo leer la hoja", r.error, [{ label: "Reintentar", cls: "primary", run: loadSheet }], "readfail"); return;
  }
  sheet = r; sheet.loaded = true;
  if (typeof r.owner === "boolean" && r.owner !== load("bitacora-owner", false)) { save("bitacora-owner", r.owner); renderTabs(); }
  const h = r.header || {};
  $("vMes").value = h.mes || ""; $("vUser").value = h.usuario || ""; $("vPlacas").value = h.placas || ""; $("vTag").value = h.tag || "";
  if (h.placas && h.placas !== cfg.plates) { A.setConfig(JSON.stringify({ plates: h.placas })); cfg.plates = h.placas; }
  if (r.lastKm !== null && r.lastKm !== undefined) A.setConfig(JSON.stringify({ lastKm: r.lastKm }));
  $("plate").hidden = !h.placas; $("plate").textContent = h.placas || "";
  $("who").textContent = [h.mes, h.usuario].filter(Boolean).join(" · ") || cfg.name;
  syncDayFromSheet();
  renderList(); renderToday(); renderExport(); renderPendientes();
  // revisión automática (diaria y semanal) una vez por sesión, después de leer la hoja
  if (!window.__iaRan && cfg.registered) { window.__iaRan = true; setTimeout(() => { if (!flow && !registering) iaAuto().then(() => serviceAutoUpdate()); else window.__iaRan = false; }, 3000); }
  remindFactura();
}

// ---------- la hoja manda ----------
// Si el teléfono perdió el estado del día (reinstalación, cambio de teléfono o de usuario) se retoma
// con lo que ya está en la hoja de hoy, en vez de empezar otro día encima.
const rowEntry = x => ({ fTras: x.fTras, kmIni: x.kmIni === "" ? "" : String(x.kmIni), kmFin: x.kmFin === "" ? "" : String(x.kmFin), asunto: x.asunto, de: x.de, deC: x.deC, a: x.a, aC: x.aC });
function syncDayFromSheet() {
  if (queue.length || registering || flow) return;
  const rows = (sheet.rows || []).filter(x => x.fTras === day.date);
  if (!rows.length) return;
  const st = sheet.state && sheet.state.date === day.date ? sheet.state : null;   // estado guardado en Google (v10)
  if (day.stage === "idle") {
    const rest = rows.find(x => /DESCANSO/i.test(x.asunto));
    if (rest) { day.stage = "rest"; day.row = rest.r; persist(); render(); return; }
    const trips = rows.filter(x => !/^AJUSTE/i.test(x.asunto));
    if (!trips.length) return;
    const last = trips[trips.length - 1];
    day.done = trips.filter(x => x.kmFin !== "").map(x => ({ row: x.r, de: x.de, a: x.a, km: x.kmFin - x.kmIni, gps: rowGps[x.fTras + "|" + x.r] ?? null, photo: true, entry: rowEntry(x) }));
    day.kmStart = num(trips[0].kmIni); day.startedAt = Date.now(); day.tramoStart = Date.now();
    if (last.kmFin === "") { day.stage = "running"; day.row = last.r; day.entry = { fTras: day.date, kmIni: String(last.kmIni), de: last.de, deC: last.deC, asunto: last.asunto }; }
    else if ((isHomeText(last.a) || /regreso a domicilio/i.test(last.asunto) || (st && st.stage === "closed")) && !(st && st.stage === "running")) { day.stage = "closed"; day.kmEnd = last.kmFin; day.endedAt = Date.now(); }
    else { day.stage = "running"; day.row = null; day.entry = { fTras: day.date, kmIni: String(last.kmFin), de: last.a, deC: last.aC, asunto: "" }; }
    persist(); render();
    banner("alert", "Se retomó el día desde la hoja", day.stage === "running" ? "Ya había " + trips.length + (trips.length === 1 ? " registro" : " registros") + " de hoy. Sigue desde el km " + fmt(num(day.entry.kmIni)) + "." : "El día ya estaba cerrado en la hoja.",
      day.stage === "running" && !trackInfo().active ? [{ label: "Reanudar GPS", cls: "primary", run: startTracking }] : null, "resync");
    return;
  }
  // día en curso o cerrado: se toma lo que diga la hoja (correcciones hechas allí o con Revisar bitácora)
  const byRow = {}; rows.forEach(x => { byRow[x.r] = x; });
  let changed = false;
  day.done.forEach(d => {
    const x = byRow[d.row]; if (!x) return;
    const e = rowEntry(x);
    if (["kmIni", "kmFin", "asunto", "de", "a"].some(k => String(e[k]) !== String(d.entry[k] ?? ""))) { d.entry = Object.assign({}, d.entry, e); d.a = x.a; d.km = x.kmFin !== "" ? x.kmFin - x.kmIni : 0; changed = true; }
  });
  const n = day.done.length; day.done = day.done.filter(d => isTmp(d.row) || byRow[d.row] || d.entry.fTras !== day.date);
  if (day.done.length !== n) changed = true;
  if (changed) {
    const ld = day.done[day.done.length - 1];
    if (day.stage === "running" && !day.row && ld && ld.entry.kmFin !== "") day.entry.kmIni = String(ld.entry.kmFin);
    persist(); render();
  }
}

// ---------- revisar bitácora ----------
// Busca lo que descuadra el cálculo y ofrece la corrección; nada se cambia sin tocar el botón.
const rowFull = x => Object.assign(rowEntry(x), { fCarga: x.fCarga || "", importe: x.importe === "" ? "" : String(x.importe), litros: x.litros === "" ? "" : String(x.litros), ticket: x.ticket || "", factura: x.factura || "" });
// carga con importe, sin No. de factura y con más de 3 días
const FACT_DIAS = 3;
const facturaPendiente = x => x.importe !== "" && +x.importe > 0 && x.fCarga && !String(x.factura || "").trim().replace(/^0$/, "") && Date.now() - new Date(x.fCarga + "T12:00").getTime() > FACT_DIAS * 864e5;
function remindFactura() {
  const n = (sheet.rows || []).filter(facturaPendiente).length, k = "bitacora-fact-aviso";
  if (!n || load(k, "") === today()) return;
  save(k, today());
  banner("alert", n === 1 ? "1 carga sin No. de factura" : n + " cargas sin No. de factura", "Tienen más de " + FACT_DIAS + " días. Pide la factura en la gasolinera y anótala.", [{ label: "Ver cargas", cls: "primary", run: () => { showTab("reg"); onlyMissing = false; renderList(); setTimeout(() => { const a = $("audit"); if (a) a.scrollIntoView({ behavior: "smooth" }); }, 200); } }, { label: "Después" }], "factura");
}

// ---------- reporte del mes ----------
// Km por día, rendimiento real de cada carga (km recorridos desde la carga anterior entre litros) y días sin registro.
function monthReport() {
  const rows = (sheet.rows || []).slice().sort((a, b) => a.r - b.r);
  const days = {};
  rows.forEach(x => { if (!x.fTras) return; const d = days[x.fTras] || (days[x.fTras] = { km: 0, n: 0, rest: false }); if (/DESCANSO/i.test(x.asunto)) d.rest = true; else if (x.kmIni !== "" && x.kmFin !== "" && x.kmFin >= x.kmIni) { d.km += x.kmFin - x.kmIni; d.n++; } });
  const cargas = []; let kmSince = 0, prevCarga = null;
  rows.forEach(x => {
    const isC = x.importe !== "" && +x.litros > 0;
    if (isC) { cargas.push({ x, km: prevCarga ? kmSince : null, rend: prevCarga && +x.litros ? kmSince / +x.litros : null }); kmSince = 0; prevCarga = x; }
    if (x.kmIni !== "" && x.kmFin !== "" && x.kmFin >= x.kmIni) kmSince += x.kmFin - x.kmIni;
  });
  const mes = (rows.find(x => x.fTras) || {}).fTras || today();
  const [y, m] = mes.split("-").map(Number), last = mes.slice(0, 7) === today().slice(0, 7) ? new Date().getDate() : new Date(y, m, 0).getDate();
  const sin = [];
  for (let d = 1; d <= last; d++) {
    const iso = y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
    const work = !!((cfg.workDays >> new Date(y, m - 1, d).getDay()) & 1);
    if (!days[iso] && (work || !cfg.workDays)) sin.push(iso);
  }
  return { days, cargas, sin, stats: monthStats() };
}
function openReport() {
  const R = monthReport();
  openModal(sh => {
    sh.append(el("h2", "", "Reporte del mes"), el("p", "hint", fmt(R.stats.km) + " km · " + fmt(R.stats.lit, 2) + " L · $" + fmt(R.stats.imp, 2) + (R.stats.rend ? " · " + fmt(R.stats.rend, 1) + " km/L promedio" : "")));
    sh.appendChild(el("h3", "", "Km por día"));
    const t = el("div", "rtable");
    Object.keys(R.days).sort().forEach(d => { const o = R.days[d]; t.appendChild(el("div", "rr", fechaCorta(d) + "  " + (o.rest ? "Descanso" : fmt(o.km) + " km · " + o.n + (o.n === 1 ? " registro" : " registros")))); });
    sh.appendChild(t);
    sh.appendChild(el("h3", "", "Rendimiento por carga"));
    const c = el("div", "rtable");
    if (!R.cargas.length) c.appendChild(el("div", "rr", "Sin cargas este mes."));
    R.cargas.forEach(o => c.appendChild(el("div", "rr" + (o.rend !== null && (o.rend < 6 || o.rend > 25) ? " bad" : ""), fechaCorta(o.x.fCarga || o.x.fTras) + "  " + fmt(+o.x.litros, 2) + " L · $" + fmt(+o.x.importe, 2) + (o.rend !== null ? " · " + fmt(o.km) + " km → " + fmt(o.rend, 1) + " km/L" : " · primera del mes"))));
    sh.appendChild(c);
    sh.appendChild(el("h3", "", "Días sin registro"));
    sh.appendChild(el("p", R.sin.length ? "hint bad" : "hint", R.sin.length ? R.sin.map(fechaCorta).join(", ") + ". Si fueron descanso, márcalos; si hubo recorrido, captúralo." : "Todos los días laborales tienen registro."));
    const share = el("button", "primary", "Enviar por WhatsApp"), no = el("button", "ghost", "Cerrar"); no.onclick = closeModal;
    share.onclick = () => {
      const L = ["*Reporte de bitácora · " + (sheet.header && sheet.header.mes || "") + "*", [cfg.name, cfg.plates].filter(Boolean).join(" · "),
        "Km: " + fmt(R.stats.km) + " · Litros: " + fmt(R.stats.lit, 2) + " · Importe: $" + fmt(R.stats.imp, 2) + (R.stats.rend ? " · " + fmt(R.stats.rend, 1) + " km/L" : ""), "", "_Km por día_"];
      Object.keys(R.days).sort().forEach(d => L.push(fechaCorta(d) + ": " + (R.days[d].rest ? "descanso" : fmt(R.days[d].km) + " km")));
      if (R.cargas.length) { L.push("", "_Cargas_"); R.cargas.forEach(o => L.push(fechaCorta(o.x.fCarga || o.x.fTras) + ": " + fmt(+o.x.litros, 2) + " L $" + fmt(+o.x.importe, 2) + (o.rend !== null ? " → " + fmt(o.rend, 1) + " km/L" : ""))); }
      if (R.sin.length) L.push("", "Días sin registro: " + R.sin.map(fechaCorta).join(", "));
      shareSummary(L.join("\n"));
    };
    const r = el("div", "actions"); r.append(share, no); sh.appendChild(r);
  }, "report");
}

function audit(rows) {
  const out = []; let prev = null;   // prev: último registro con km final (uno abierto no corta la cadena)
  rows.forEach((x, i) => {
    const next = rows[i + 1];
    const ini = x.kmIni === "" ? null : +x.kmIni, fin = x.kmFin === "" ? null : +x.kmFin;
    const current = day.stage === "running" && day.row === x.r;
    const neg = ini !== null && fin !== null && fin < ini;
    if (neg) {
      const fixes = [];
      if (prev && prev.kmFin !== "" && +prev.kmFin <= fin) fixes.push({ label: "Empezar en " + fmt(+prev.kmFin), run: () => fixRow(x, { kmIni: String(prev.kmFin) }) });
      fixes.push({ label: "Corregir a mano", run: () => editRow(x) });
      out.push({ x, kind: "bad", title: "Km negativo", text: fmt(ini) + " → " + fmt(fin) + " (" + fmt(fin - ini) + " km).", fixes });
    } else if (ini !== null && fin === null && !current) {
      const fixes = [];
      if (next && next.kmIni !== "" && +next.kmIni >= ini) fixes.push({ label: "Cerrar con km " + fmt(+next.kmIni), run: () => fixRow(x, { kmFin: String(next.kmIni), a: x.a || next.de, aC: x.aC || next.deC }) });
      fixes.push({ label: "Quitar fila", danger: true, run: () => removeRow(x) });
      out.push({ x, kind: "bad", title: "Registro sin km final", text: "Quedó abierto desde " + (x.de || "—") + ".", fixes });
    }
    if (prev && prev.kmFin !== "" && ini !== null && +prev.kmFin !== ini && !neg) {
      const pf = +prev.kmFin, d = ini - pf;
      if (d > 0) out.push({ x, kind: "warn", title: "Faltan " + fmt(d) + " km sin registrar", text: "La fila " + prev.r + " termina en " + fmt(pf) + " y esta empieza en " + fmt(ini) + ".", fixes: [
        { label: "Capturar ese recorrido (" + fechaCorta(prev.fTras) + ")", run: () => openDayEditor(prev.fTras) },
        { label: "Empezar en " + fmt(pf), run: () => fixRow(x, { kmIni: String(pf), de: x.de || prev.a, deC: x.deC || prev.aC }) }] });
      else out.push({ x, kind: "bad", title: "El km retrocede " + fmt(-d) + " km", text: "La fila " + prev.r + " termina en " + fmt(pf) + " y esta empieza en " + fmt(ini) + ". Suele ser un día registrado dos veces o una lectura equivocada.", fixes:
        (fin === null || fin >= pf ? [{ label: "Empezar en " + fmt(pf), run: () => fixRow(x, { kmIni: String(pf) }) }] : []).concat([
        { label: "Quitar fila", danger: true, run: () => removeRow(x) }, { label: "Corregir a mano", run: () => editRow(x) }]) });
    }
    // filas de 0 km del domicilio al domicilio: sobran si ese día hubo recorrido; si es lo único del día, falta decir qué fue
    if (isHomeText(x.de) && isHomeText(x.a) && num(x.kmIni) !== null && num(x.kmIni) === num(x.kmFin) && !isNoMoveRow(x) && !/AJUSTE/i.test(x.asunto || "")) {
      const mismoDia = rows.filter(y => y.fTras === x.fTras && y !== x);
      if (mismoDia.some(y => num(y.kmFin) !== null && num(y.kmIni) !== null && num(y.kmFin) > num(y.kmIni)))
        out.push({ x, kind: "warn", title: "Fila sin recorrido", text: fechaCorta(x.fTras) + ": va del domicilio al domicilio con 0 km y ese día sí hubo recorrido.", fixes: [{ label: "Quitar la fila", danger: true, run: () => removeRow(x) }] });
      else if (!mismoDia.length)
        out.push({ x, kind: "warn", title: "Día sin vehículo sin tipo", text: fechaCorta(x.fTras) + ": 0 km y dice “" + (x.asunto || "sin asunto") + "”. ¿Fue descanso o apoyo en oficina?", fixes: [
          { label: "Apoyo en oficina", cls: "primary", run: () => fixRow(x, { asunto: "Apoyo en oficina" }) },
          { label: "Descanso", run: () => fixRow(x, { asunto: "DÍA DE DESCANSO", de: "", deC: "", a: "", aC: "" }) }] });
    }
    // la bitácora no debe decir "ajuste de odómetro": 0 km se quita; con km se describe el recorrido real
    if (/AJUSTE/i.test(x.asunto || "")) {
      const d = num(x.kmFin) !== null && num(x.kmIni) !== null ? num(x.kmFin) - num(x.kmIni) : 0;
      out.push({ x, kind: "bad", title: "Fila de ajuste de odómetro", text: fechaCorta(x.fTras) + ": la bitácora no debe decir “ajuste de odómetro”" + (d ? ". Tiene " + fmt(d) + " km: escribe a dónde fue ese recorrido." : " y esta fila no tiene km."),
        fixes: d ? [{ label: "Escribir el recorrido", cls: "primary", run: () => editRow(x) }] : [{ label: "Quitar la fila", danger: true, run: () => removeRow(x) }] });
    }
    if (isHomeText(x.de) && isHomeText(x.a) && prev && isHomeText(prev.a) && prev.fTras === x.fTras && !/DESCANSO/i.test(x.asunto))
      out.push({ x, kind: "warn", title: "Cierre repetido", text: "Va del domicilio al domicilio después de haber llegado.", fixes: [{ label: "Quitar fila", danger: true, run: () => removeRow(x) }, { label: "Corregir a mano", run: () => editRow(x) }] });
    if (noMoveErr(x.asunto, x.kmIni, x.kmFin)) {
      const d = num(x.kmFin) - num(x.kmIni);
      const pv = rows.filter(y => y.r < x.r && y.fTras === x.fTras && num(y.kmFin) === num(x.kmIni)).sort((a, b) => b.r - a.r)[0];
      out.push({ x, kind: "bad", title: "Km en " + (/DESCANSO/i.test(x.asunto) ? "descanso" : "apoyo en oficina"), text: fechaCorta(x.fTras) + ": la fila marca " + fmt(d) + " km (" + fmt(num(x.kmIni)) + " → " + fmt(num(x.kmFin)) + "), pero en descanso u oficina el vehículo no se mueve.",
        fixes: (pv ? [{ label: "Pasar los " + fmt(d) + " km al tramo anterior (fila " + pv.r + ")", run: async () => {
          try { await saveRows([{ row: pv.r, entry: Object.assign(rowEntry(pv), { kmFin: String(num(x.kmFin)) }) }, { row: x.r, entry: Object.assign(rowEntry(x), { kmIni: String(num(x.kmFin)) }) }]); banner("ok", "Km corregidos", "La fila " + x.r + " quedó sin movimiento y la " + pv.r + " lleva esos " + fmt(d) + " km.", null, "nm"); }
          catch (e) { banner("bad", "No se corrigió", e.message, null, "nm"); }
          loadSheet(); } }] : []).concat([{ label: "Editar la fila", run: () => editRow(x) }]) });
    }
    if (facturaPendiente(x))
      out.push({ x, kind: "warn", title: "Carga sin No. de factura", text: "Carga del " + fechaCorta(x.fCarga) + " por $" + fmt(+x.importe || 0, 2) + " (" + Math.floor((Date.now() - new Date(x.fCarga + "T12:00").getTime()) / 864e5) + " días). Pide la factura y anótala.", fixes: [{ label: "Anotar factura", run: () => editRow(x) }] });
    if ((x.kmIni !== "" || x.kmFin !== "") && !current && !String(x.asunto || "").trim())
      out.push({ x, kind: "warn", title: "Sin asunto", text: (x.de || "—") + " → " + (x.a || "—") + ". Cada parada debe llevar su asunto.", fixes: [{ label: "Escribir asunto", run: () => editRow(x) }] });
    if (x.kmFin !== "") prev = x;
  });
  return out;
}
async function fixRow(x, changes) {
  const entry = Object.assign(rowFull(x), changes);
  const r = await call("save", { row: x.r, entry, photoSlots: [], keepCarga: true });
  if (!r.ok) { banner("bad", "No se corrigió la fila " + x.r, r.error, null, "fix"); return; }
  const d = day.done.find(z => z.row === x.r); if (d) { d.entry = Object.assign({}, d.entry, rowEntry(Object.assign({}, x, changes))); }
  if (day.row === x.r && changes.kmIni) day.entry.kmIni = changes.kmIni;
  persist(); await loadSheet();
  banner("ok", "Fila " + x.r + " corregida", r.warn || "", null, "fix");
}
async function removeRow(x) {
  const r = await call("delete", { row: x.r });
  if (!r.ok) { banner("bad", "No se quitó la fila " + x.r, r.error, null, "fix"); return; }
  if (r.shifted) shiftRows(x.r, -1); else mapRows(z => z === x.r ? null : z);
  await loadSheet();
  banner("ok", "Fila " + x.r + " quitada", "Las filas de abajo subieron un lugar.", null, "fix");
}
async function insertAdjust(x, a, b, prev) {
  const r = await call("insert", { before: x.r, entry: { fTras: x.fTras, kmIni: String(a), kmFin: String(b), asunto: ADJ, de: prev.a, deC: prev.aC, a: x.de, aC: x.deC } });
  if (!r.ok) { banner("bad", "No se agregó el ajuste", r.error, null, "fix"); return; }
  shiftRows(x.r, +1);
  await loadSheet();
  banner("ok", "Ajuste agregado en la fila " + x.r, fmt(a) + " → " + fmt(b) + " km.", null, "fix");
}
function renderAudit() {
  const box = $("audit"); if (!box) return;
  const issues = sheet.loaded ? audit(sheet.rows || []) : [];
  box.textContent = "";
  const head = el("div", "row2"); head.append(el("h3", "", "Revisar bitácora"), el("span", "hint", sheet.loaded ? (issues.length ? issues.length + (issues.length === 1 ? " detalle" : " detalles") : "todo cuadra ✓") : ""));
  box.appendChild(head);
  if (!sheet.loaded) { box.appendChild(el("div", "hint", "Se revisa al leer la hoja.")); return; }
  if (!issues.length) { box.appendChild(el("div", "hint", "Cada registro empieza donde terminó el anterior y no hay km negativos ni registros abiertos.")); return; }
  issues.forEach(it => {
    const c = el("div", "issue " + it.kind);
    const t = el("div", "it"); t.append(el("b", "", "Fila " + it.x.r + " · " + (it.x.fTras ? it.x.fTras.slice(8, 10) + "/" + it.x.fTras.slice(5, 7) : "") + " · " + it.title), el("div", "hint", it.text));
    const acts = el("div", "actions");
    it.fixes.forEach(f => {
      const b = el("button", "small " + (f.danger ? "danger" : "ghost"), f.label);
      b.onclick = async () => {
        if (f.danger && !b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Toca otra vez para confirmar"; return; }
        box.querySelectorAll("button").forEach(z => { z.disabled = true; }); b.textContent = "Corrigiendo…";
        try { await f.run(); } finally { renderAudit(); }
      };
      acts.appendChild(b);
    });
    c.append(t, acts); box.appendChild(c);
  });
}

// ---------- equipo (solo el coordinador) ----------
function renderTabs() {
  const owner = !!load("bitacora-owner", false) && !!cfg.registered;
  $("t-eq").hidden = !owner;
  $("tabsNav").style.gridTemplateColumns = "repeat(" + (owner ? 5 : 4) + ",1fr)";
}
async function loadTeam() {
  const box = $("teamList"); box.textContent = ""; box.appendChild(el("div", "empty", "Leyendo las bitácoras del equipo…"));
  const r = await call("team");
  box.textContent = "";
  if (!r.ok) { box.appendChild(el("div", "empty", r.error || "No se pudo leer el equipo.")); return; }
  $("teamAt").textContent = "actualizado " + hm(Date.parse(r.at));
  const tot = { km: 0, lit: 0, imp: 0, iss: 0 };
  r.team.forEach(u => { tot.km += u.km || 0; tot.lit += u.litros || 0; tot.imp += u.importe || 0; tot.iss += u.issues || 0; });
  $("tmKm").textContent = fmt(tot.km); $("tmLit").textContent = fmt(tot.lit, 2); $("tmImp").textContent = fmt(tot.imp, 2); $("tmRend").textContent = tot.lit ? fmt(tot.km / tot.lit, 2) : "—";
  if (!r.team.length) { box.appendChild(el("div", "empty", "Aún no hay técnicos registrados.")); return; }
  r.team.forEach(u => {
    const c = el("div", "tech");
    const top = el("div", "row2"); const n = el("div"); n.append(el("b", "", u.nombre || "—"), el("div", "hint", "No. " + u.empleado + (u.placas ? " · " + u.placas : "") + (u.actividad ? " · activo " + new Date(u.actividad).toLocaleDateString("es-MX", { day: "numeric", month: "short" }) + " " + hm(Date.parse(u.actividad)) : "")));
    const tag = el("span", "tag" + (u.issues ? "" : " ok"), u.error ? "error" : u.issues ? u.issues + " por revisar" : "cuadra");
    top.append(n, tag); c.appendChild(top);
    if (u.error) c.appendChild(el("div", "err", u.error));
    else {
      const g = el("div", "tstats");
      [["Km mes", fmt(u.km)], ["Litros", fmt(u.litros, 1)], ["Km/L", u.rend ? fmt(u.rend, 1) : "—"], ["Registros", String(u.registros)]].forEach(([k, v]) => { const d = el("div"); d.append(el("div", "k", k), el("div", "v", v)); g.appendChild(d); });
      c.appendChild(g);
      const o = el("button", "ghost small", "Abrir su bitácora"); o.onclick = () => A.openUrl(u.sheetUrl); c.appendChild(o);
    }
    box.appendChild(c);
  });
}

// ---------- exportar (mes actual o meses anteriores) ----------
function renderExport() {
  const sel = $("xMonth"); if (!sel) return;
  const prev = sel.value; sel.textContent = "";
  const o = el("option", "", "Mes actual" + (sheet.header && sheet.header.mes ? " (" + sheet.header.mes + ")" : "")); o.value = ""; sel.appendChild(o);
  (sheet.archives || []).forEach(m => { const x = el("option", "", MESES[+m.slice(5, 7) - 1].replace(/^./, c => c.toUpperCase()) + " " + m.slice(0, 4)); x.value = m; sel.appendChild(x); });
  sel.value = [...sel.options].some(x => x.value === prev) ? prev : "";
  $("xMonthBox").hidden = !(sheet.archives || []).length;
}
// Campos que debe llevar cada registro. Recorrido: todo lo de traslado. Descanso: fecha y asunto.
// Si la fila tiene algún dato de carga, también se piden los datos de la carga (la factura no: suele llegar después).
const FLD = { fTras: "Fecha traslado", kmIni: "Km inicial", kmFin: "Km final", asunto: "Asunto", de: "De", deC: "Coordenadas de", a: "A", aC: "Coordenadas a",
  fCarga: "Fecha carga", importe: "Importe", litros: "Litros", ticket: "Ticket o folio" };
const rowOpen = x => day.stage === "running" && day.row === x.r;
function missingFields(x) {
  const v = k => String(x[k] ?? "").trim() !== "";
  const rest = /DESCANSO/i.test(x.asunto || ""), adj = /^AJUSTE/i.test(x.asunto || "");
  const carga = ["fCarga", "importe", "litros", "ticket"].some(v);
  const viaje = !rest && (["fTras", "kmIni", "kmFin", "de", "a", "asunto"].some(v) || !carga);
  let need = [];
  if (rest) need = ["fTras", "asunto"];
  else if (viaje) need = adj ? ["fTras", "kmIni", "kmFin", "asunto"] : ["fTras", "kmIni", "kmFin", "asunto", "de", "deC", "a", "aC"];
  if (carga) need = need.concat(["fCarga", "importe", "litros", "ticket"]);
  if (rowOpen(x)) need = need.filter(k => !["kmFin", "a", "aC"].includes(k)); // el tramo en curso todavía no tiene llegada
  return need.filter(k => !v(k));
}
let onlyMissing = false;

// ---------- calendario del mes ----------
// Cuadrícula Lun–Dom: cada día muestra sus km y un color según su estado. Al tocar un día con registros
// se abre ese día en la agenda de abajo; un día sin registro abre el editor de día completo.
function renderCalendar() {
  const box = $("cal"); if (!box) return;
  const rows = sheet.rows || [];
  const month = ((rows.find(x => x.fTras) || {}).fTras || today()).slice(0, 7);
  const [y, m] = month.split("-").map(Number), nDays = new Date(y, m, 0).getDate();
  const pend = {}; backlog().forEach(o => { pend[o.date] = o.kind; });
  box.textContent = "";
  const hd = el("div", "sechead"); hd.append(el("h3", "", MESES[m - 1] + " " + y), el("span", "hint", "toca un día")); box.appendChild(hd);
  const g = el("div", "calgrid");
  ["L", "M", "M", "J", "V", "S", "D"].forEach(d => g.appendChild(el("span", "cdow", d)));
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  for (let i = 0; i < lead; i++) g.appendChild(el("span", "cblank"));
  for (let d = 1; d <= nDays; d++) {
    const iso = month + "-" + String(d).padStart(2, "0");
    const rs = rows.filter(x => x.fTras === iso);
    const km = rs.reduce((s, x) => s + (num(x.kmIni) !== null && num(x.kmFin) !== null && num(x.kmFin) >= num(x.kmIni) ? num(x.kmFin) - num(x.kmIni) : 0), 0);
    let st = "";
    const nmk = noMoveKind(rs);
    if (nmk) st = nmk === "oficina" ? "rest ofi" : "rest";
    else if (pend[iso] === "open") st = "open";
    else if (rs.length) st = rs.some(x => missingFields(x).length) ? "miss" : "done";
    else if (pend[iso] === "missing") st = "none";
    else if (iso > today()) st = "future";
    const c = el("button", "cday " + st + (iso === today() ? " hoy" : ""));
    c.append(el("b", "", String(d)), el("span", "ckm", st === "rest" ? "desc." : st === "rest ofi" ? "ofic." : km ? fmt(km) : st === "none" ? "falta" : ""));
    if (rs.some(x => +x.importe > 0)) c.appendChild(el("i", "cfuel", "⛽"));
    c.onclick = () => {
      if (iso > today()) return;
      if (!rs.length) { openDayEditor(iso); return; }
      const grp = $("dg-" + iso); if (!grp) { onlyMissing = false; renderList(); }
      const g2 = $("dg-" + iso); if (g2) { g2.classList.add("open"); openDays.add(iso); g2.scrollIntoView({ behavior: "smooth", block: "start" }); g2.classList.add("flash"); setTimeout(() => g2.classList.remove("flash"), 1200); }
    };
    g.appendChild(c);
  }
  box.appendChild(g);
  const lg = el("div", "clegend");
  [["done", "completo"], ["miss", "incompleto"], ["open", "abierto"], ["none", "sin registro"], ["rest", "descanso u oficina"]].forEach(([k, t]) => { const s = el("span"); s.append(el("i", "dot " + k), t); lg.appendChild(s); });
  box.appendChild(lg);
}
const openDays = new Set();
// el día de hoy en curso se edita desde la pantalla Hoy, no con el editor de día
const rowsOpenToday = dt => dt === day.date && day.stage === "running";
function renderList() {
  renderAudit(); renderCalendar();
  const rows = sheet.rows || [];
  $("capacity").textContent = rows.length + " registros";
  const ms = monthStats();
  $("mKm").textContent = fmt(ms.km); $("mLit").textContent = fmt(ms.lit, 2); $("mImp").textContent = fmt(ms.imp, 2); $("mRend").textContent = ms.rend !== null ? fmt(ms.rend, 2) : "—";
  const list = $("list"); list.textContent = "";
  if (!rows.length) list.appendChild(el("div", "empty", "Todavía no hay registros este mes."));
  const nMiss = rows.filter(x => missingFields(x).length).length;
  if (!nMiss) onlyMissing = false;
  if (rows.length) {
    const bar = el("div", "missbar" + (nMiss ? " has" : ""));
    bar.appendChild(el("span", "", nMiss ? nMiss + (nMiss === 1 ? " registro incompleto" : " registros incompletos") + " · toca uno para completarlo" : "✓ Todos los registros están completos"));
    if (nMiss) { const f = el("button", "ghost small", onlyMissing ? "Ver todos" : "Ver solo incompletos"); f.onclick = () => { onlyMissing = !onlyMissing; renderList(); }; bar.appendChild(f); }
    const nAsu = rows.filter(x => x.kmFin !== "" && !String(x.asunto || "").trim()).length;
    if (nAsu) { const f = el("button", "primary small", "Completar " + nAsu + (nAsu === 1 ? " asunto" : " asuntos")); f.onclick = () => openBatchAsuntos("mes"); bar.appendChild(f); }
    list.appendChild(bar);
  }
  // agrupada por día: encabezado con km y avisos; se abren los días con algo pendiente y el más reciente
  const byDay = {}; rows.forEach(x => { const k = x.fTras || "sin-fecha"; (byDay[k] = byDay[k] || []).push(x); });
  const dates = Object.keys(byDay).sort().reverse();
  dates.forEach((dt, di) => {
    const rs = byDay[dt].slice().sort((a, b) => a.r - b.r);
    const misses = rs.filter(x => missingFields(x).length).length;
    if (onlyMissing && !misses) return;
    const km = rs.reduce((s, x) => s + (num(x.kmIni) !== null && num(x.kmFin) !== null && num(x.kmFin) >= num(x.kmIni) ? num(x.kmFin) - num(x.kmIni) : 0), 0);
    const nmk = noMoveKind(rs), rest = !!nmk, carga = rs.some(x => x.importe !== "" && +x.importe > 0), open = rs.some(x => num(x.kmIni) !== null && num(x.kmFin) === null && !isRestRow(x));
    const g = el("div", "dgroup" + (misses ? " miss" : "") + (rest ? " restday" : "")); g.id = "dg-" + dt;
    const h = el("button", "dayhead");
    // bloque de fecha estilo agenda: número grande, día de la semana y mes
    const db = el("span", "datebox" + (dt === today() ? " hoy" : ""));
    if (dt !== "sin-fecha") { const [yy, mm, dd] = dt.split("-").map(Number); db.append(el("small", "", DOW[new Date(yy, mm - 1, dd).getDay()]), el("b", "", String(dd)), el("small", "", MESES[mm - 1].slice(0, 3))); }
    const first = rs.find(x => x.a && !isHomeText(x.a));
    const l = el("span", "dl"); l.append(el("b", "", rest ? (nmk === "oficina" ? "Apoyo en oficina" : "Día de descanso") : dt === "sin-fecha" ? "Sin fecha" : (first ? first.a : "Recorrido")), el("span", "hint", rest ? "Sin movimiento" : rs.length + (rs.length === 1 ? " registro" : " registros") + (carga ? " · ⛽ carga" : "") + (open ? " · abierto" : "")));
    h.appendChild(db);
    const r = el("span", "dr"); r.append(el("b", "", rest ? "—" : fmt(km) + " km"));
    if (misses) r.appendChild(el("span", "badge bad", misses + " incompleto" + (misses === 1 ? "" : "s")));
    h.append(l, r, el("span", "chev", "›"));
    const body = el("div", "dbody");
    const exp = onlyMissing || misses > 0 || open || di === 0 || openDays.has(dt);
    g.classList.toggle("open", exp);
    h.onclick = () => { const o = !g.classList.contains("open"); g.classList.toggle("open", o); o ? openDays.add(dt) : openDays.delete(dt); };
    rs.forEach(x => {
      const adj = /^AJUSTE/i.test(x.asunto), restR = isRestRow(x);
      const miss = missingFields(x);
      if (onlyMissing && !miss.length) return;
      const b = el("button", "rec" + (restR ? " restday" : "") + (adj ? " adj" : "") + (miss.length ? " miss" : ""));
      const t = el("span", "t"); t.append(el("b", "", x.asunto || "Sin asunto"), el("span", "", restR ? "Sin movimiento" : (x.a || "—")));
      if (miss.length) t.appendChild(el("span", "falta", "Falta: " + miss.map(k => FLD[k]).join(", ")));
      else if (rowOpen(x)) t.appendChild(el("span", "encurso", "En curso"));
      const kmT = num(x.kmIni) !== null && num(x.kmFin) !== null ? fmt(num(x.kmFin) - num(x.kmIni)) + " km" : "abierto";
      const m = el("span", "m"); m.append(el("b", "", kmT), el("span", "hint", (num(x.kmFin) ?? num(x.kmIni) ?? "—") + ""));
      if (x.importe) m.appendChild(el("span", "fuelchip", money(x.importe) + " · " + fmt(x.litros, 1) + " L"));
      const d = el("span", "d", "f" + x.r);
      b.append(d, t, m);
      b.onclick = () => editRow(x);
      body.appendChild(b);
    });
    if (dt !== "sin-fecha") {
      const tools = el("div", "dtools");
      if (!carga && !rowsOpenToday(dt)) { const e = el("button", "ghost small", "✎ Editar el día completo"); e.onclick = () => openDayEditor(dt); tools.appendChild(e); }
      body.appendChild(tools);
    }
    g.append(h, body); list.appendChild(g);
  });
  renderDays();
}
function renderDays() {
  const month = (day.date || today()).slice(0, 7);
  $("kmlMonth").textContent = MESES[+month.slice(5, 7) - 1] + " " + month.slice(0, 4);
  let days = []; try { days = JSON.parse(A.monthDays(month)); } catch (e) {}
  const box = $("dayList"); box.textContent = "";
  if (!days.length) { box.appendChild(el("div", "empty", "Aún no hay recorridos grabados este mes.")); return; }
  days.slice().reverse().forEach(d => {
    const r = el("div", "daykml");
    const t = el("div"); t.append(el("div", "", fechaLarga(d.date)), el("div", "m", fmt(d.km, 1) + " km · " + d.stops + " paradas"));
    const e = el("button", "ghost small", "Earth"); e.onclick = () => A.earthScope(d.date);
    const k = el("button", "ghost small", "KML"); k.onclick = () => shareKml(d.date);
    r.append(t, e, k); box.appendChild(r);
  });
}
$("btnReload").onclick = loadSheet;
$("btnTeam").onclick = loadTeam;
$("btnMonthKml").onclick = () => shareKml((day.date || today()).slice(0, 7));
$("btnMonthEarth").onclick = () => A.earthScope((day.date || today()).slice(0, 7));

// Corrección de una fila existente
function editRow(x) {
  openModal(sh => {
    sh.appendChild(el("h2", "", "Fila " + x.r));
    const f = {};
    const mk = (k, label, type, cls) => { const l = el("label", "", label); const i = el("input", cls || ""); i.type = type || "text"; i.value = x[k] ?? ""; i.id = "e_" + k; f[k] = i; l.appendChild(i); return l; };
    const g1 = el("div", "grid"); g1.append(mk("fTras", "Fecha traslado", "date"), mk("kmIni", "Km inicial", "number", "num"), mk("kmFin", "Km final", "number", "num"));
    const g2 = el("div", "grid"); g2.append(mk("de", "De"), mk("deC", "Coordenadas de", "text", "num"));
    const g3 = el("div", "grid"); g3.append(mk("a", "A"), mk("aC", "Coordenadas a", "text", "num"));
    const g4 = el("div", "grid"); g4.append(mk("fCarga", "Fecha carga", "date"), mk("importe", "Importe", "number", "num"), mk("litros", "Litros", "number", "num"));
    const g5 = el("div", "grid"); g5.append(mk("ticket", "# Ticket o folio"), mk("factura", "No. factura"));
    sh.append(g1, mk("asunto", "Asunto (obligatorio)"), g2, g3, el("h3", "", "Carga"), g4, g5);
    const miss = missingFields(x);
    if (miss.length) {
      sh.insertBefore(el("div", "note bad", "Faltan " + miss.length + (miss.length === 1 ? " dato: " : " datos: ") + miss.map(k => FLD[k]).join(", ") + ". Están marcados en rojo."), g1);
      miss.forEach(k => { if (f[k]) { f[k].classList.add("bad"); f[k].parentNode.classList.add("lbad"); } });
      const here = el("button", "ghost small", "📍 Poner mi ubicación actual en lo que falte de coordenadas");
      if (miss.includes("deC") || miss.includes("aC")) {
        here.onclick = async () => { here.disabled = true; here.textContent = "Buscando GPS…";
          const g = await nat("location"); here.disabled = false; here.textContent = "📍 Poner mi ubicación actual en lo que falte de coordenadas";
          if (!g || !g.ok) { err.textContent = (g && g.error) || "Sin GPS"; err.hidden = false; return; }
          const c = coordStr(+g.lat, +g.lon);
          ["deC", "aC"].forEach(k => { if (miss.includes(k) && !f[k].value.trim()) { f[k].value = c; f[k].dispatchEvent(new Event("input")); } });
          if (g.address) ["de", "a"].forEach(k => { if (miss.includes(k) && !f[k].value.trim()) { f[k].value = g.address; f[k].dispatchEvent(new Event("input")); } }); };
        sh.insertBefore(here, g4.previousSibling);
      }
    }
    Object.values(f).forEach(i => i.addEventListener("input", () => { if (i.value.trim()) { i.classList.remove("bad"); i.parentNode.classList.remove("lbad"); } }));
    const err = el("div", "err"); err.hidden = true; sh.appendChild(err);
    const act = el("div", "actions");
    const ok = el("button", "primary", "Guardar cambios"), del = el("button", "danger", "Borrar fila"), cancel = el("button", "ghost", "Cancelar");
    cancel.onclick = closeModal;
    ok.onclick = async () => {
      const entry = {}; ROWF.forEach(k => entry[k] = f[k].value.trim());
      if (num(entry.kmFin) !== null && num(entry.kmIni) !== null && num(entry.kmFin) < num(entry.kmIni)) { err.textContent = "El km final no puede ser menor que el inicial."; err.hidden = false; return; }
      const nmE = noMoveErr(entry.asunto, entry.kmIni, entry.kmFin);
      if (nmE) { f.kmFin.classList.add("bad"); err.textContent = nmE; err.hidden = false; return; }
      if ((entry.kmIni || entry.kmFin) && entry.asunto.length < 3) { f.asunto.classList.add("bad"); err.textContent = "Escribe el asunto: es obligatorio en cada registro de recorrido."; err.hidden = false; f.asunto.focus(); return; }
      ok.disabled = true; ok.textContent = "Guardando…";
      const r = await call("save", { row: x.r, entry, photoSlots: [], keepCarga: true });
      if (!r.ok) { err.textContent = r.error; err.hidden = false; ok.disabled = false; ok.textContent = "Guardar cambios"; return; }
      closeModal();
      const oldFin = num(x.kmFin), newFin = num(entry.kmFin);
      const chain = oldFin !== null && newFin !== null && oldFin !== newFin ? kmChain(x, oldFin) : [];
      banner("ok", "Fila " + x.r + " actualizada", chain.length ? "La fila " + chain[0].r + " empezaba con el km anterior (" + fmt(oldFin) + "). ¿Corrijo la cadena?" : "",
        chain.length ? [
          { label: "Solo el km inicial de la fila " + chain[0].r, cls: "primary", run: () => cascadeKm(chain.slice(0, 1), newFin, 0) },
          { label: "Recorrer " + chain.length + (chain.length === 1 ? " fila" : " filas") + " (" + (newFin - oldFin > 0 ? "+" : "") + fmt(newFin - oldFin) + " km)", run: () => cascadeKm(chain, newFin, newFin - oldFin) },
          { label: "No", run: loadSheet }] : null, "ok");
      if (!chain.length) loadSheet();
    };
    let armed = false;
    del.onclick = async () => {
      if (!armed) { armed = true; del.textContent = "Toca otra vez para borrar"; return; }
      del.disabled = true;
      const r = await call("delete", { row: x.r });
      closeModal();
      if (!r.ok) banner("bad", "No se borró", r.error);
      else { banner("ok", "Fila " + x.r + " borrada", "Las filas de abajo subieron un lugar.", null, "ok"); if (r.shifted) shiftRows(x.r, -1); else mapRows(z => z === x.r ? null : z); render(); loadSheet(); }
    };
    act.append(ok, del, cancel); sh.appendChild(act);
  });
}

let flow = null;   // hoja abierta: start, stop, fin, carga…
function openModal(build, kind) { flow = kind || "other"; const s = $("sheet"); s.textContent = ""; build(s); $("modal").hidden = false; s.scrollTop = 0; }
function closeModal() { $("modal").hidden = true; $("sheet").textContent = ""; flow = null; setTimeout(() => autoRegisterPending(), 400); }
$("modal").addEventListener("click", e => { if (e.target === $("modal")) closeModal(); });

// ---------- ajustes ----------
const DAYN = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const toTime = m => pad(Math.floor(m / 60)) + ":" + pad(m % 60);
const fromTime = s => { const [h, m] = String(s || "0:0").split(":").map(Number); return h * 60 + m; };
function renderHome() {
  const h = home();
  $("homeState").className = "homebox" + (h ? "" : " none");
  $("homeTitle").textContent = h ? (h.address || "Domicilio guardado") : "Sin definir";
  $("homeText").textContent = h ? coordStr(h.lat, h.lon) + " · radio " + (cfg.stopRadius || 150) + " m" : "Cada día el primer tramo sale del domicilio y el último llega a él.";
  $("btnHome").textContent = h ? "Actualizar con mi ubicación" : "Usar mi ubicación actual";
  $("homeHint").hidden = !!h || day.stage !== "idle" || !cfg.scriptUrl;
}
function renderSettings() {
  $("sStart").value = toTime(cfg.startAt); $("sEnd").value = toTime(cfg.endAt); $("sStop").value = cfg.stopMinutes; $("sRadius").value = cfg.stopRadius;
  $("sName").value = cfg.name; $("sUrl").value = cfg.scriptUrl;
  const d = $("sDays"); d.textContent = "";
  DAYN.forEach((n, i) => { const l = el("label"); const c = el("input"); c.type = "checkbox"; c.id = "day" + i; c.checked = !!((cfg.workDays >> i) & 1); l.append(c, document.createTextNode(n)); d.appendChild(l); });
  renderPerms(); renderHome();
}
async function setHomeHere(btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Ubicando…";
  const r = await nat("setHomeHere");
  btn.disabled = false; btn.textContent = old;
  if (!r.ok) { banner("bad", "No se guardó el domicilio", r.error); return; }
  cfg = JSON.parse(A.config()); renderHome();
  if (day.stage === "idle" && (!has(day.entry.de) || isHomeText(day.entry.de))) { day.entry.de = homeLabel(); day.entry.deC = homeCoords(); persist(); }
  banner("ok", "Domicilio guardado", (r.address || "") + " · " + coordStr(r.lat, r.lon), null, "ok");
  render();
}
$("btnHome").onclick = () => setHomeHere($("btnHome"));
$("btnHomeHere").onclick = () => setHomeHere($("btnHomeHere"));
$("btnHomeEdit").onclick = () => {
  openModal(sh => {
    sh.append(el("h2", "", "Domicilio particular"), el("p", "hint", "Pega las coordenadas (por ejemplo desde Google Maps, manteniendo presionado sobre tu casa)."));
    const lc = el("label", "", "Coordenadas"); const ic = el("input", "num"); ic.placeholder = "19.829600, -99.207200"; ic.value = homeCoords(); lc.appendChild(ic);
    const la = el("label", "", "Dirección (opcional)"); const ia = el("input"); ia.value = home() ? home().address || "" : ""; la.appendChild(ia);
    const err = el("div", "err"); err.hidden = true;
    const act = el("div", "actions"); const ok = el("button", "primary", "Guardar"); const no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
    ok.onclick = async () => {
      const c = parseCoords(ic.value); if (!c) { ic.classList.add("bad"); err.textContent = "Escribe latitud y longitud separadas por coma."; err.hidden = false; return; }
      let addr = ia.value.trim();
      if (!addr) { ok.disabled = true; ok.textContent = "Buscando dirección…"; const g = await nat("geocode", c.lat, c.lon); addr = g.address || ""; }
      A.setConfig(JSON.stringify({ home: { lat: c.lat, lon: c.lon, address: addr } })); cfg = JSON.parse(A.config());
      closeModal(); renderHome(); render();
      banner("ok", "Domicilio guardado", addr || coordStr(c.lat, c.lon), null, "ok");
    };
    act.append(ok, no); sh.append(lc, la, err, act);
  });
};
function renderPerms() {
  const p = cfg.perms || JSON.parse(A.config()).perms;
  const box = $("perms"); box.textContent = "";
  const row = (label, ok, fix, fixLabel) => {
    const r = el("div", "perm"); r.appendChild(el("span", "", label));
    if (ok) r.appendChild(el("span", "s y", "Listo"));
    else { const b = el("button", "small primary", fixLabel || "Activar"); b.onclick = fix; r.appendChild(b); }
    box.appendChild(r);
  };
  row("Ubicación precisa", p.location, () => nat("permissions").then(x => { cfg.perms = x; renderPerms(); }));
  row("Ubicación todo el tiempo (salida automática)", p.background, () => A.backgroundLocation(), "Permitir");
  row("Notificaciones y alertas", p.notifications, () => nat("permissions").then(x => { cfg.perms = x; renderPerms(); }));
  row("Funcionar con pantalla apagada (batería sin restricción)", p.battery, () => A.battery());
  row("Alarmas a la hora exacta", p.exactAlarm, () => A.exactAlarms());
  if (!p.location || !p.notifications || !p.background) row("Si negaste un permiso", false, () => A.appSettings(), "Abrir ajustes");
}
$("btnXlsx").onclick = async () => {
  if (!cfg.scriptUrl) { banner("bad", "Primero conecta tu hoja", ""); return; }
  const b = $("btnXlsx"); b.disabled = true; b.textContent = "Generando el archivo…";
  const r = await nat("exportXlsx", $("xMonth") ? $("xMonth").value : "");
  b.disabled = false; b.textContent = "Exportar XLSX y compartir";
  if (!r.ok) {
    const perm = /permis|authoriz|autoriz|UrlFetch|external/i.test(r.error || "");
    const lock = /candado|lock/i.test(r.error || "");
    banner("bad", "No se generó el XLSX", perm ? "Falta autorizar la exportación en Apps Script: ejecuta la función “autorizar” una vez y vuelve a implementar."
      : lock ? "El servicio de Google todavía es la versión anterior. Actualiza el Code.gs a la versión 9 (Implementar → Administrar implementaciones → Nueva versión) y vuelve a intentar." : r.error);
    return;
  }
  banner("ok", "XLSX listo", r.name + " (" + Math.max(1, Math.round(r.size / 1024)) + " KB)" + (r.local ? " · también en " + r.local : "") + ".", null, "xlsx");
};
$("btnTest").onclick = () => A.testAlert();
$("btnSaveSettings").onclick = async () => {
  let wd = 0; DAYN.forEach((n, i) => { if ($("day" + i).checked) wd |= 1 << i; });
  const c = { startAt: fromTime($("sStart").value), endAt: fromTime($("sEnd").value), stopMinutes: Math.max(2, Math.min(30, +$("sStop").value || 7)),
    stopRadius: Math.max(50, Math.min(500, +$("sRadius").value || 150)), autoStart: false,
    workDays: wd, name: $("sName").value.trim() || "Asbai Jimenez", scriptUrl: $("sUrl").value.trim(), plates: $("vPlacas").value.trim() };
  A.setConfig(JSON.stringify(c)); cfg = JSON.parse(A.config());
  const h = { mes: $("vMes").value.trim(), usuario: $("vUser").value.trim(), placas: $("vPlacas").value.trim(), tag: $("vTag").value.trim() };
  const b = $("btnSaveSettings"); b.disabled = true; b.textContent = "Guardando…";
  const r = cfg.scriptUrl ? await call("header", h) : { ok: true };
  b.disabled = false; b.textContent = "Guardar ajustes";
  renderConn(); renderHome();
  if (r.ok) { banner("ok", "Ajustes guardados", "Paradas de " + cfg.stopMinutes + " min dentro de " + cfg.stopRadius + " m. Alertas a las " + toTime(cfg.startAt) + " y " + toTime(cfg.endAt) + ". Los cambios de paradas aplican al siguiente arranque.", null, "ok"); render(); loadSheet(); }
  else banner("bad", "Los ajustes se guardaron en el teléfono, pero no en la hoja", r.error);
};

// Primera vez
$("cfgSave").onclick = async () => {
  const u = $("cfgUrl").value.trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(u)) { banner("bad", "Dirección no válida", "Debe empezar con https://script.google.com/ y terminar en /exec."); return; }
  A.setConfig(JSON.stringify({ scriptUrl: u })); cfg = JSON.parse(A.config());
  const b = $("cfgSave"); b.disabled = true; b.textContent = "Probando…";
  const r = await call("ping");
  b.disabled = false; b.textContent = "Probar y guardar";
  if (!r.ok) { banner("bad", "No hubo respuesta correcta del servicio", r.error); return; }
  banner("ok", "Conectado a tu hoja", home() ? "Listo para arrancar." : "Ahora guarda la ubicación de tu domicilio.", null, "ok");
  $("sUrl").value = cfg.scriptUrl; renderConn(); render(); showTab("hoy"); loadSheet(); nat("permissions").then(x => { cfg.perms = x; renderPerms(); });
};

// ---------- registro: cada usuario con su propia bitácora ----------
$("rGo").onclick = async () => {
  const v = id => $(id).value.trim();
  const err = $("rErr"); err.hidden = true;
  const miss = [];
  if (v("rNombre").split(/\s+/).length < 2) miss.push(["rNombre", "tu nombre completo"]);
  if (!/^\d{3,}$/.test(v("rEmp"))) miss.push(["rEmp", "tu número de empleado"]);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v("rCorreo"))) miss.push(["rCorreo", "un correo válido"]);
  if (!v("rPlacas")) miss.push(["rPlacas", "las placas"]);
  miss.forEach(([id]) => $(id).classList.add("bad"));
  if (miss.length) { err.textContent = "Falta " + miss.map(m => m[1]).join(", ") + "."; err.hidden = false; return; }
  const b = $("rGo"); b.disabled = true; b.textContent = "Creando tu bitácora…";
  const r = await call("register", { nombre: v("rNombre"), empleado: v("rEmp"), correo: v("rCorreo").toLowerCase(), placas: v("rPlacas").toUpperCase(), tag: v("rTag"), mes: MESES[new Date().getMonth()].replace(/^./, c => c.toUpperCase()) });
  b.disabled = false; b.textContent = "Crear mi bitácora";
  if (!r.ok) { err.textContent = r.error || "No se pudo crear la bitácora."; err.hidden = false; return; }
  A.setConfig(JSON.stringify({ userKey: r.key, sheetUrl: r.sheetUrl || "", name: r.nombre || v("rNombre"), employee: v("rEmp"), email: v("rCorreo").toLowerCase(), plates: v("rPlacas").toUpperCase() }));
  cfg = JSON.parse(A.config());
  renderSettings(); render(); loadSheet();
  nat("permissions").then(x => { cfg.perms = x; renderPerms(); });
  banner("ok", r.nuevo ? "Tu bitácora está lista" : "Recuperaste tu bitácora", (r.nuevo ? (r.shared === false ? "Se creó tu hoja, pero no se pudo compartir a tu correo; pídeselo al coordinador." : "Se compartió a " + v("rCorreo").toLowerCase() + ": la verás en Google Sheets.") : "Se volvió a vincular tu misma hoja.") + (home() ? "" : " Ahora guarda la ubicación de tu domicilio."), null, "reg");
};
["rNombre", "rEmp", "rCorreo", "rPlacas"].forEach(id => $(id).addEventListener("input", () => { $(id).classList.remove("bad"); $("rErr").hidden = true; }));
$("btnMySheet").onclick = () => { if (cfg.sheetUrl) A.openUrl(cfg.sheetUrl); };
$("btnLogout").onclick = () => {
  const b = $("btnLogout");
  if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Toca otra vez: se desvincula este teléfono (la hoja no se borra)"; return; }
  A.disarm(); if (day.stage === "running") { A.stopTracking(); trackDirty(); }
  A.setConfig(JSON.stringify({ userKey: "", sheetUrl: "", employee: "", email: "" }));
  ["bitacora-dia-v1", "bitacora-carga", "bitacora-gps-filas", "bitacora-salida-atendida"].forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
  location.reload();
};

// ---------- diseño 5.0: tablero moderno oscuro ----------
const routeColor = () => "#4f8cff";
document.body.classList.remove("term");

// ---------- pendientes: días atrasados, asuntos y revisión ----------
// Junta en una pestaña todo lo que falta: días sin registro o que quedaron abiertos, asuntos vacíos,
// cargas sin factura y los detalles de la revisión. Cada día atrasado se captura con el editor de día.
const DOW = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const fechaDia = iso => { const [y, m, d] = iso.split("-").map(Number); return DOW[new Date(y, m - 1, d).getDay()] + " " + d + " " + MESES[m - 1].slice(0, 3).toLowerCase(); };
const isWorkday = iso => { const [y, m, d] = iso.split("-").map(Number); return !cfg.workDays || !!((cfg.workDays >> new Date(y, m - 1, d).getDay()) & 1); };
const isRestRow = x => /DESCANSO/i.test(x.asunto || "");
// Días sin vehículo: en descanso y en apoyo en oficina el vehículo no se mueve y el odómetro no cambia.
const NOMOVE_RE = /DESCANSO|APOYO EN OFICINA/i;
const isNoMoveRow = x => NOMOVE_RE.test(x.asunto || "");
const noMoveKind = rs => rs.length && rs.every(x => num(x.kmIni) === num(x.kmFin) && (isNoMoveRow(x) || /regreso a domicilio/i.test(x.asunto || ""))) && rs.some(isNoMoveRow)
  ? (rs.some(x => /APOYO EN OFICINA/i.test(x.asunto || "")) ? "oficina" : "rest") : null;
// km recorridos en una fila de descanso u oficina: no debería haber
const noMoveErr = (asunto, ki, kf) => NOMOVE_RE.test(asunto || "") && num(ki) !== null && num(kf) !== null && num(kf) !== num(ki)
  ? "En " + (/DESCANSO/i.test(asunto) ? "descanso" : "apoyo en oficina") + " el vehículo no se mueve: el km final debe ser igual al inicial (" + fmt(num(ki)) + ")." : "";

// km disponibles para un día: donde terminó el día anterior y donde empieza el siguiente
function dayBounds(date) {
  const rows = (sheet.rows || []).filter(x => x.fTras).slice().sort((a, b) => a.fTras < b.fTras ? -1 : a.fTras > b.fTras ? 1 : a.r - b.r);
  let prevEnd = null, nextStart = null;
  rows.forEach(x => { if (x.fTras < date && num(x.kmFin) !== null) prevEnd = num(x.kmFin); });
  const nx = rows.find(x => x.fTras > date && num(x.kmIni) !== null); if (nx) nextStart = num(nx.kmIni);
  if (prevEnd === null) { const first = rows.find(x => x.fTras === date && num(x.kmIni) !== null); if (first) prevEnd = num(first.kmIni); }
  return { prevEnd, nextStart, gap: prevEnd !== null && nextStart !== null ? nextStart - prevEnd : null };
}
// ---------- Cronología de Google Maps ----------
// Se importa el archivo exportado (Timeline.json) y se guardan solo las visitas y traslados de los últimos meses.
// Con eso se arman los días atrasados con los lugares y distancias reales por donde anduviste.
const TLKEY = "bitacora-cronologia";
const dloc = ms => { const d = new Date(ms); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
let _tl = null;
const tlSegs = () => _tl || (_tl = load(TLKEY, { segs: [] }).segs.map(x => Object.assign({}, x, { S: Date.parse(x.s), E: Date.parse(x.e) })).filter(x => !isNaN(x.S)).sort((a, b) => a.S - b.S));
const isHomeVisit = v => /HOME/i.test(v.sem || "") || (home() && metersBetween(home(), v) <= 300);
function tlDay(date) {
  const segs = tlSegs(); if (!segs.length) return null;
  const vis = segs.filter(x => x.t === "v" && (dloc(x.S) === date || dloc(x.E) === date) && (x.E - x.S >= 5 * 60000 || /HOME|WORK/i.test(x.sem || "")));
  const acts = segs.filter(x => x.t === "a" && dloc(x.S) === date);
  if (!vis.length && !acts.length) return null;
  const merged = [];   // visitas seguidas en el mismo lugar cuentan como una
  vis.forEach(v => { const p = merged[merged.length - 1]; if (p && metersBetween(p, v) <= 150) p.E = Math.max(p.E, v.E); else merged.push(Object.assign({}, v)); });
  const H = home(); let prev = merged.length && isHomeVisit(merged[0]) ? merged.shift() : (H ? { lat: H.lat, lon: H.lon, E: acts.length ? acts[0].S : 0 } : null);
  const legs = []; let total = 0;
  const dist = (a, b) => { const m = acts.filter(x => x.S >= (a.E || 0) - 120000 && x.E <= (b.S || Infinity) + 120000).reduce((s, x) => s + (+x.m || 0), 0); return m > 0 ? m : (a && b ? metersBetween(a, b) * 1.25 : 0); };
  merged.forEach(v => { const m = prev ? dist(prev, v) : 0; total += m; legs.push(Object.assign({}, v, { distM: m, home: isHomeVisit(v) })); prev = v; });
  if (H && prev && !isHomeVisit(prev)) { const hv = { lat: H.lat, lon: H.lon, S: Infinity }; const m = dist(prev, hv); total += m; legs.push({ lat: H.lat, lon: H.lon, S: null, distM: m, home: true }); }
  legs.forEach((l, i) => { if (l.home && i < legs.length - 1) l.home = false; });
  return { legs, km: total / 1000, stops: legs.filter(l => !l.home).length };
}
function tlSummary(date) { const d = tlDay(date); return d && (d.km > 0.5 || d.stops) ? { km: d.km, stops: d.stops } : null; }
async function importTimeline() {
  const r = await nat("pickTimeline");
  if (r.cancelled) return;
  if (!r.ok) { banner("bad", "No se importó la Cronología", r.error, null, "tl"); return; }
  const segs = (r.segments || []).filter(x => x.t === "v" || x.t === "a");
  if (!segs.length) { banner("alert", "El archivo no trae recorridos recientes", "Revisa que sea el archivo exportado de la Cronología (Timeline.json) y que tenga los últimos meses.", null, "tl"); return; }
  save(TLKEY, { at: Date.now(), segs }); _tl = null;
  const days = new Set(segs.map(x => dloc(Date.parse(x.s))));
  banner("ok", "Cronología importada", days.size + " días con lugares y traslados. Los días atrasados ya se pueden armar con ella.", null, "tl");
  renderPendientes(); renderList();
}

function gpsDays(month) { try { return JSON.parse(A.monthDays(month)).filter(d => d.km > 0.5 || d.stops > 0); } catch (e) { return []; } }
function backlog() {
  if (!sheet.loaded) return [];
  const rows = sheet.rows || [];
  const month = (rows.find(x => x.fTras) || {}).fTras ? rows.find(x => x.fTras).fTras.slice(0, 7) : today().slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const isCur = month === today().slice(0, 7), last = isCur ? new Date().getDate() - 1 : new Date(y, m, 0).getDate();
  const gps = {}; gpsDays(month).forEach(d => { gps[d.date] = d; });
  const out = [];
  for (let d = 1; d <= last; d++) {
    const iso = month + "-" + String(d).padStart(2, "0");
    const mine = rows.filter(x => x.fTras === iso);
    const open = mine.filter(x => num(x.kmIni) !== null && num(x.kmFin) === null && !isRestRow(x));
    if (mine.length && !open.length) continue;
    const tl = gps[iso] ? null : tlSummary(iso);
    // la bitácora lleva todos los días del mes: los de descanso también (la revisión los marca sola si el odómetro no cambió)
    out.push(Object.assign({ date: iso, kind: mine.length ? "open" : "missing", rows: mine, gps: gps[iso] || null, tl }, dayBounds(iso)));
  }
  // el día que la app tiene abierto de una fecha pasada también es pendiente
  if (pastDay() && !out.some(o => o.date === day.date)) out.push(Object.assign({ date: day.date, kind: "open", rows: rows.filter(x => x.fTras === day.date), gps: null }, dayBounds(day.date)));
  return out.sort((a, b) => a.date < b.date ? -1 : 1);
}

function renderPendientes() {
  const box = $("backlog"); if (!box) return;
  renderIA();
  const items = backlog();
  const nAsu = (sheet.rows || []).filter(x => x.kmFin !== "" && !String(x.asunto || "").trim()).length;
  const issues = sheet.loaded ? audit(sheet.rows || []) : [];
  const total = items.length + (nAsu ? 1 : 0) + issues.filter(i => i.kind === "bad").length;
  const tb = $("t-pen"); tb.classList.toggle("alertdot", total > 0); tb.dataset.n = total > 9 ? "9+" : total || "";
  $("penCount").textContent = sheet.loaded ? (total ? total + (total === 1 ? " pendiente" : " pendientes") : "Todo al día ✓") : "";
  box.textContent = "";
  const tlc = el("div", "note tlcard"), meta = load(TLKEY, null);
  tlc.append(el("b", "", "Cronología de Google Maps"), el("div", "hint", meta && meta.segs ? "Importada el " + new Date(meta.at).toLocaleDateString("es-MX", { day: "numeric", month: "short" }) + " · " + new Set(meta.segs.map(x => dloc(Date.parse(x.s)))).size + " días. Vuelve a importarla para traer días nuevos." : "Arma los días atrasados con los lugares y km reales de tu Cronología. En el teléfono: Ajustes → Ubicación → Servicios de ubicación → Cronología → Exportar datos de Cronología, y aquí elige el archivo Timeline.json."));
  const tb2 = el("button", meta && meta.segs ? "ghost small" : "primary small", meta && meta.segs ? "Importar de nuevo" : "Importar Cronología"); tb2.onclick = () => importTimeline(); tlc.appendChild(tb2);
  box.appendChild(tlc);
  const h = el("div", "sechead"); h.append(el("h3", "", "Días atrasados"), el("span", "hint", items.length ? items.length + (items.length === 1 ? " día" : " días") : "ninguno"));
  box.appendChild(h);
  if (!sheet.loaded) { box.appendChild(el("div", "hint", "Se revisa al leer la hoja.")); }
  else if (!items.length) box.appendChild(el("div", "okline", "Todos los días hasta ayer tienen registro."));
  // varios días seguidos sin movimiento de odómetro: se marcan todos como descanso de una vez
  const quiet = items.filter(o => o.kind === "missing" && o.gap === 0 && !o.gps && !(o.tl && o.tl.km > 1));
  if (quiet.length > 1) {
    const q = el("div", "note"); q.appendChild(el("div", "", quiet.length + " días no tienen km entre el anterior y el siguiente: " + quiet.map(o => fechaDia(o.date)).join(", ") + "."));
    const b = el("button", "primary small", "Marcar los " + quiet.length + " como descanso");
    b.onclick = async () => {
      b.disabled = true;
      for (let i = 0; i < quiet.length; i++) {
        b.textContent = "Guardando " + (i + 1) + " de " + quiet.length + "…";
        const o = quiet[i], km = String(o.prevEnd);
        const r = await saveDayCompat({ date: o.date, replace: false, entries: [{ kmIni: km, kmFin: km, asunto: "DÍA DE DESCANSO", de: "", deC: "", a: "", aC: "" }] });
        if (!r.ok) { banner("bad", "Se detuvo en " + fechaDia(o.date), saveDayErr(r.error), null, "pend"); break; }
      }
      banner("ok", "Días marcados como descanso", quiet.map(o => fechaDia(o.date)).join(", "), null, "pend");
      afterDaySaved(null);
    };
    q.appendChild(b); box.appendChild(q);
  }
  items.forEach(o => {
    const c = el("div", "dayitem " + o.kind);
    const top = el("div", "dt"); top.append(el("b", "", fechaDia(o.date)), el("span", "badge " + (o.kind === "open" ? "warn" : "bad"), o.kind === "open" ? "Quedó abierto" : "Sin registro"));
    c.appendChild(top);
    let info = "";
    if (o.kind === "open") info = "Empezó en km " + (o.rows[0] ? fmt(num(o.rows[0].kmIni)) : "—") + " y no se cerró.";
    else if (o.gap === 0) info = "Del día anterior al siguiente no cambió el odómetro (km " + fmt(o.prevEnd) + "): parece día sin recorrido.";
    else if (o.gap > 0) info = "Hay " + fmt(o.gap) + " km sin registrar entre km " + fmt(o.prevEnd) + " y " + fmt(o.nextStart) + ".";
    else if (o.gap < 0) info = "El día siguiente empieza " + fmt(-o.gap) + " km antes de donde terminó el anterior: revisa esos km.";
    else info = "Último km conocido: " + (o.prevEnd !== null ? fmt(o.prevEnd) : "—") + ".";
    if (o.gps) info += " El teléfono grabó " + fmt(o.gps.km, 1) + " km y " + o.gps.stops + (o.gps.stops === 1 ? " parada" : " paradas") + " ese día.";
    else if (o.tl) info += " La Cronología de Google Maps tiene " + fmt(o.tl.km, 1) + " km y " + o.tl.stops + (o.tl.stops === 1 ? " lugar" : " lugares") + " ese día.";
    c.appendChild(el("div", "hint", info));
    const acts = el("div", "actions");
    const cap = el("button", "primary small", o.gps ? "Armar con el GPS" : o.tl ? "Armar con la Cronología" : o.kind === "open" ? "Completar el día" : "Capturar recorrido");
    cap.onclick = () => openDayEditor(o.date);
    acts.appendChild(cap);
    if (o.kind === "missing" && (o.gap === 0 || o.gap === null) && !o.gps && !(o.tl && o.tl.km > 1)) {
      const r = el("button", "ghost small", "Fue descanso"); r.onclick = () => saveRestDay(o, r); acts.appendChild(r);
      const f = el("button", "ghost small", "Apoyo en oficina"); f.onclick = () => saveRestDay(o, f, "oficina"); acts.appendChild(f);
    }
    c.appendChild(acts); box.appendChild(c);
  });
  // asuntos vacíos
  const ab = $("pendAsu"); ab.textContent = ""; ab.hidden = !nAsu;
  if (nAsu) {
    ab.append(el("div", "sechead"), el("div", "hint", nAsu + (nAsu === 1 ? " registro de recorrido no tiene asunto." : " registros de recorrido no tienen asunto.")));
    ab.firstChild.append(el("h3", "", "Asuntos sin llenar"), el("span", "badge bad", String(nAsu)));
    const b = el("button", "primary small", "Completar asuntos"); b.onclick = () => openBatchAsuntos("mes"); ab.appendChild(b);
  }
}

// Día sin vehículo: una sola fila con el mismo km al inicio y al final (descanso, o apoyo en oficina desde casa)
const noMoveEntry = (kind, km) => kind === "oficina"
  ? { kmIni: km, kmFin: km, asunto: "Apoyo en oficina", de: homeLabel(), deC: homeCoords(), a: homeLabel(), aC: homeCoords() }
  : { kmIni: km, kmFin: km, asunto: "DÍA DE DESCANSO", de: "", deC: "", a: "", aC: "" };
async function saveRestDay(o, btn, kind) {
  const label = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Guardando…"; }
  const km = o.prevEnd !== null ? String(o.prevEnd) : "";
  const r = await saveDayCompat({ date: o.date, replace: o.rows.length > 0, entries: [noMoveEntry(kind, km)] });
  if (!r.ok) { banner("bad", "No se guardó el día", saveDayErr(r.error), null, "pend"); if (btn) { btn.disabled = false; btn.textContent = label; } return; }
  banner("ok", fechaDia(o.date) + " quedó como " + (kind === "oficina" ? "apoyo en oficina" : "descanso"), "Km " + (km || "—") + " sin movimiento del vehículo.", null, "pend");
  afterDaySaved(o.date);
}
// Guarda un día completo. Con el servicio v11 es una sola llamada (saveDay). Con un servicio anterior se hace
// con las acciones que ya existen: borrar las filas de ese día e insertar las nuevas antes del primer día posterior
// (o al final si no hay días posteriores). Así no hace falta actualizar el Code.gs.
async function saveDayCompat(p) {
  const entries = (p.entries || []).map(e => Object.assign({}, e, { fTras: p.date }));
  const r = await rawCall("saveDay", Object.assign({}, p, { entries }));
  if (r.ok || !/versi[oó]n anterior|desconocida/i.test(r.error || "")) return r;
  await loadSheet();
  if (p.replace) {
    const mine = (sheet.rows || []).filter(x => x.fTras === p.date).sort((a, b) => b.r - a.r);
    if (mine.some(x => +x.importe > 0 || +x.litros > 0)) return { ok: false, error: "Ese día tiene una carga de combustible: corrígelo fila por fila desde la bitácora." };
    for (const x of mine) { const d = await call("delete", { row: x.r }); if (!d.ok) return d; }
    if (mine.length) await loadSheet();
  }
  const next = (sheet.rows || []).filter(x => x.fTras && x.fTras > p.date).sort((a, b) => a.r - b.r)[0];
  const rows = [];
  if (!next) {
    try { rows.push(...await saveRows(entries.map(e => ({ row: null, entry: e })))); } catch (e) { return { ok: false, error: e.message }; }
    return { ok: true, rows, shifted: false };
  }
  for (let k = 0; k < entries.length; k++) {
    const ins = await call("insert", { before: next.r + k, entry: entries[k] });
    if (!ins.ok) return Object.assign(ins, { error: (ins.error || "") + (k ? " (se guardaron " + k + " de " + entries.length + " filas)" : "") });
    rows.push(ins.row);
  }
  return { ok: true, rows, shifted: true };
}
const saveDayErr = e => e;
function afterDaySaved(date) {
  // si la app seguía con ese día abierto (pasado), se suelta para empezar el de hoy
  if (day.date === date && date !== today()) { if (trackInfo().active) { A.stopTracking(); trackDirty(); } day = freshDay(); persist(); }
  loadSheet().then(() => { render(); renderPendientes(); });
}

// ---------- editor de un día completo ----------
// Sirve para días atrasados y para rehacer un día desde la bitácora. Arma las paradas con el GPS del teléfono
// (si grabó ese día) o con lo que ya hay en la hoja; tú corriges lugares, asuntos y km. Se guarda el día
// completo en su lugar (servicio v11), reemplazando las filas que tuviera ese día.
function dayLegs(date, b) {
  const rows = (sheet.rows || []).filter(x => x.fTras === date && !isRestRow(x)).sort((a, c) => a.r - c.r);
  const H = home(), hc = H ? homeCoords() : "";
  const stub = rows.length === 1 && num(rows[0].kmFin) === null;   // solo quedó el tramo abierto de la salida
  if (rows.length && !stub) {
    const legs = rows.map(x => ({ a: x.a || "", aC: x.aC || "", asunto: x.asunto || "", km: num(x.kmFin), home: isHomeText(x.a) || /regreso a domicilio/i.test(x.asunto || "") }));
    legs.forEach((l, i) => { if (l.home && i < legs.length - 1) l.home = false; });   // solo la última es el regreso
    if (!legs[legs.length - 1].home) legs.push({ a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.nextStart, home: true, est: b.nextStart !== null });
    return { src: "hoja", legs, kmIni: num(rows[0].kmIni) ?? b.prevEnd, de: rows[0].de || homeLabel(), deC: rows[0].deC || hc };
  }
  let t = null; try { t = JSON.parse(A.track(date)); } catch (e) {}
  if (stub && t && (t.stops || []).length) b = Object.assign({}, b, { prevEnd: num(rows[0].kmIni) ?? b.prevEnd });
  const legs = [];
  if (t && (t.stops || []).length) {
    const base = b.prevEnd ?? 0; let lastHome = false;
    t.stops.forEach(s => {
      const atHome = H && metersBetween(H, s) <= (cfg.stopRadius || 150) * 1.5;
      const g = A.trackKm(date, 0, s.start);
      const kp = knownPlace({ lat: s.lat, lon: s.lon });
      legs.push({ a: atHome ? homeLabel() : placeName(s, s.address || coordStr(s.lat, s.lon)), aC: atHome ? hc : coordStr(s.lat, s.lon), asunto: atHome ? "Regreso a domicilio" : (iaAsunto({ lat: s.lat, lon: s.lon }) || {}).sure ? iaAsunto({ lat: s.lat, lon: s.lon }).asunto : kp ? kp.asunto : "", km: b.prevEnd !== null ? Math.round(base + g) : null, est: true, time: s.start, home: atHome });
      lastHome = atHome;
    });
    if (!lastHome) legs.push({ a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.prevEnd !== null ? Math.round(base + (t.km || 0)) : null, est: true, home: true });
    return { src: "gps", legs, kmIni: b.prevEnd, de: homeLabel(), deC: hc, gpsKm: t.km };
  }
  const td = tlDay(date);
  if (td && td.legs.length) {
    const k0 = stub ? num(rows[0].kmIni) ?? b.prevEnd : b.prevEnd;
    const tot = td.km, gap = b.nextStart !== null && k0 !== null ? b.nextStart - k0 : null;
    const f = gap > 0 && tot > 0 ? gap / tot : 1;   // el odómetro manda: las distancias de la Cronología se ajustan a los km reales
    let acc = 0;
    const legs = td.legs.map(l => {
      acc += l.distM / 1000;
      const kp = knownPlace({ lat: l.lat, lon: l.lon });
      const nm = l.name || l.addr || (kp && kp.a && !/^-?\d/.test(kp.a) ? kp.a : "");
      return { a: l.home ? homeLabel() : nm, aC: l.home ? hc : coordStr(l.lat, l.lon), lat: l.lat, lon: l.lon, asunto: l.home ? "Regreso a domicilio" : (iaAsunto(l) || {}).sure ? iaAsunto(l).asunto : kp ? kp.asunto : "", km: k0 !== null ? Math.round(k0 + acc * f) : null, est: true, time: l.S && isFinite(l.S) ? l.S : null, home: l.home, geo: !l.home && !nm };
    });
    if (gap > 0 && legs.length) legs[legs.length - 1].km = b.nextStart;
    return { src: "cronologia", legs, kmIni: k0, de: stub ? rows[0].de : homeLabel(), deC: stub ? rows[0].deC : hc, tlKm: tot };
  }
  if (stub) return { src: "hoja", legs: [{ a: "", aC: "", asunto: "", km: null }, { a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.nextStart, home: true, est: b.nextStart !== null }], kmIni: num(rows[0].kmIni), de: rows[0].de || homeLabel(), deC: rows[0].deC || hc };
  return { src: "nuevo", legs: [{ a: "", aC: "", asunto: "", km: null }, { a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.nextStart, home: true }], kmIni: b.prevEnd, de: homeLabel(), deC: hc };
}

function openDayEditor(date) {
  const b = dayBounds(date), plan = dayLegs(date, b);
  const hasCarga = (sheet.rows || []).some(x => x.fTras === date && (+x.importe > 0 || +x.litros > 0));
  if (hasCarga) { banner("alert", "Ese día tiene una carga de combustible", "Para no tocar la carga, corrige ese día fila por fila desde la Bitácora.", [{ label: "Ir a la Bitácora", cls: "primary", run: () => showTab("reg") }], "pend"); return; }
  const legs = plan.legs.map(l => Object.assign({}, l));
  openModal(sh => {
    sh.append(el("h2", "", fechaDia(date)),
      el("p", "hint", plan.src === "cronologia" ? "Armado con tu Cronología de Google Maps: " + legs.filter(l => !l.home).length + " lugares, " + fmt(plan.tlKm || 0, 1) + " km. Los km se ajustan al odómetro; escribe los asuntos." : plan.src === "gps" ? "Armado con el GPS del teléfono: " + legs.length + " paradas, " + fmt(plan.gpsKm || 0, 1) + " km. Revisa lugares, asuntos y km." : plan.src === "hoja" ? "Lo que ya hay en la hoja para ese día. Corrige y completa." : "Agrega cada parada con su asunto y el km al llegar."));
    const kmRow = el("div", "grid");
    const lIni = el("label", "", "Km al salir"); const iIni = el("input"); iIni.className = "num"; iIni.inputMode = "numeric"; iIni.value = plan.kmIni ?? ""; lIni.appendChild(iIni);
    const lFin = el("label", "", "Km al regresar"); const iFin = el("input"); iFin.className = "num"; iFin.inputMode = "numeric"; lFin.appendChild(iFin);
    kmRow.append(lIni, lFin); sh.appendChild(kmRow);
    const tip = el("div", "hint"); sh.appendChild(tip);
    if (b.prevEnd !== null || b.nextStart !== null) tip.textContent = "El día anterior terminó en km " + (b.prevEnd !== null ? fmt(b.prevEnd) : "—") + (b.nextStart !== null ? " y el siguiente empieza en " + fmt(b.nextStart) : "") + ".";
    const list = el("div", "legedit"); sh.appendChild(list);
    const add = el("button", "ghost small", "+ Agregar parada"); sh.appendChild(add);
    const spread = el("button", "ghost small", "Repartir los km que falten"); sh.appendChild(spread);
    const err = errBox(sh);
    const ok = el("button", "primary big", "Guardar el día"), no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
    sh.append(ok, no);
    const sync = () => { const lh = legs[legs.length - 1]; iFin.value = lh && lh.km !== null && lh.km !== undefined ? lh.km : ""; };
    const draw = () => {
      list.textContent = "";
      legs.forEach((l, i) => {
        const c = el("div", "legcard" + (l.home ? " home" : ""));
        const hd = el("div", "lh"); hd.append(el("span", "ln", l.home ? "⌂" : String(i + 1)), el("b", "", l.home ? "Regreso a domicilio" : "Parada " + (i + 1)), el("span", "hint", l.time ? hm(l.time) : ""));
        if (!l.home && legs.length > 2) { const x = el("button", "x", "Quitar"); x.onclick = () => { legs.splice(i, 1); draw(); }; hd.appendChild(x); }
        c.appendChild(hd);
        if (!l.home) {
          const ia = el("input"); ia.placeholder = "Lugar (colonia, calle o nombre)"; ia.value = l.a; ia.oninput = () => { l.a = ia.value; };
          c.appendChild(ia);
          const iu = el("input"); iu.placeholder = "Asunto (obligatorio)"; iu.value = l.asunto; if (l.est && l.asunto) iu.classList.add("auto"); iu.oninput = () => { l.asunto = iu.value; iu.classList.remove("bad"); };
          c.append(iu, asuntoChips(iu, (knownPlace(parseC(l.aC)) || {}).asunto || "", 5));
          iu.addEventListener("input", () => { l.asunto = iu.value; });
        }
        const lk = el("label", "kmin", "Km al llegar"); const ik = el("input"); ik.className = "num" + (l.est ? " auto" : ""); ik.inputMode = "numeric"; ik.value = l.km ?? ""; lk.appendChild(ik);
        ik.oninput = () => { l.km = num(ik.value); l.est = false; ik.classList.remove("auto", "bad"); if (i === legs.length - 1) sync(); };
        c.appendChild(lk);
        list.appendChild(c);
      });
      sync();
    };
    iFin.oninput = () => { const lh = legs[legs.length - 1]; lh.km = num(iFin.value); lh.est = false; draw(); };
    add.onclick = () => { legs.splice(legs.length - 1, 0, { a: "", aC: "", asunto: "", km: null }); draw(); };
    // reparte los km entre las paradas sin km, en proporción a la distancia en línea recta entre lugares (o parejo)
    spread.onclick = () => {
      const k0 = num(iIni.value), kN = legs[legs.length - 1].km;
      if (k0 === null || kN === null) { failMsg(err, "Pon el km al salir y el km al regresar para repartir."); return; }
      const pts = [parseC(plan.deC)].concat(legs.map(l => parseC(l.aC)));
      const allC = pts.every(Boolean);
      let i = 0;
      while (i < legs.length - 1) {
        if (legs[i].km !== null && legs[i].km !== undefined && !legs[i].est) { i++; continue; }
        let j = i; while (j < legs.length - 1 && (legs[j].km === null || legs[j].km === undefined || legs[j].est)) j++;
        const from = i === 0 ? k0 : legs[i - 1].km, to = legs[j].km;
        const seg = []; for (let k = i; k <= j; k++) seg.push(allC ? Math.max(0.1, iaKm(pts[k], pts[k + 1]) || 0.1) : 1);
        const tot = seg.reduce((s, v) => s + v, 0); let acc = 0;
        for (let k = i; k < j; k++) { acc += seg[k - i]; legs[k].km = Math.round(from + (to - from) * acc / tot); legs[k].est = true; }
        i = j + 1;
      }
      draw(); banner("ok", "Km repartidos", allC ? "Según los km que sueles recorrer entre esos lugares. Revísalos." : "En partes iguales. Corrígelos si sabes los km reales.", null, "spread");
    };
    draw();
    // lugares de la Cronología sin nombre: se busca la dirección y se pone en el campo
    (async () => {
      for (const l of legs) {
        if (!l.geo || l.a) continue;
        const g = await nat("geocode", l.lat, l.lon);
        if (g && g.address && !l.a) { l.a = g.address; l.geo = false; draw(); }
      }
    })();
    ok.onclick = async () => {
      err.hidden = true;
      const k0 = num(iIni.value);
      if (k0 === null) { iIni.classList.add("bad"); failMsg(err, "Falta el km al salir."); return; }
      let prev = k0;
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i], c = list.children[i];
        if (!l.home && String(l.asunto || "").trim().length < 3) { c.querySelectorAll("input")[1].classList.add("bad"); failMsg(err, "Falta el asunto de la parada " + (i + 1) + "."); c.scrollIntoView({ block: "center" }); return; }
        if (!l.home && !String(l.a || "").trim()) { c.querySelector("input").classList.add("bad"); failMsg(err, "Falta el lugar de la parada " + (i + 1) + "."); return; }
        const nm = !l.home && noMoveErr(l.asunto, prev, l.km);
        if (nm) { c.querySelector(".kmin input").classList.add("bad"); failMsg(err, "Parada " + (i + 1) + ": " + nm); return; }
        if (l.km === null || l.km === undefined || l.km < prev) { c.querySelector(".kmin input").classList.add("bad"); failMsg(err, l.km === null || l.km === undefined ? "Falta el km de " + (l.home ? "regreso" : "la parada " + (i + 1)) + " (o usa Repartir)." : "El km de " + (l.home ? "regreso" : "la parada " + (i + 1)) + " es menor que el anterior."); return; }
        prev = l.km;
      }
      const warns = [];
      if (b.prevEnd !== null && k0 !== b.prevEnd) warns.push("el día anterior terminó en km " + fmt(b.prevEnd));
      if (b.nextStart !== null && prev !== b.nextStart) warns.push("el día siguiente empieza en km " + fmt(b.nextStart));
      if (warns.length && ok.dataset.sure !== "1") { ok.dataset.sure = "1"; failMsg(err, "No cuadra: " + warns.join(" y ") + ". Si estás seguro, toca otra vez Guardar."); return; }
      const entries = []; let de = plan.de || homeLabel(), deC = plan.deC || ""; prev = k0;
      legs.forEach(l => { entries.push({ kmIni: String(prev), kmFin: String(l.km), asunto: l.home ? "Regreso a domicilio" : l.asunto.trim(), de, deC, a: l.home ? homeLabel() : l.a.trim(), aC: l.aC || "" }); prev = l.km; de = entries[entries.length - 1].a; deC = l.aC || ""; });
      ok.disabled = true; ok.textContent = "Guardando " + entries.length + " filas…";
      const r = await saveDayCompat({ date, entries, replace: (sheet.rows || []).some(x => x.fTras === date) });
      if (!r.ok) { failMsg(err, saveDayErr(r.error)); ok.disabled = false; ok.textContent = "Reintentar"; return; }
      entries.forEach(e => { rememberAsunto(e.asunto); learnPlace(e.aC, e.a, e.asunto); });
      closeModal();
      banner("ok", fechaDia(date) + " guardado", entries.length + " filas · " + fmt(prev - k0) + " km" + (r.shifted ? " · se acomodó en su lugar por fecha" : "") + ".", null, "pend");
      afterDaySaved(date);
    };
  }, "dayedit");
}
// ---------- inteligencia: aprende de tu bitácora y la revisa sola ----------
// Aprende de los registros que ya confirmaste:
//  · qué asunto usas en cada lugar (y con qué seguridad),
//  · cuántos km hay por carretera entre tus lugares (y la relación km reales / línea recta),
//  · qué tipo de día haces cada día de la semana (trabajo, oficina o descanso).
// Con eso escribe las paradas, propone km al capturar a mano y hace una revisión diaria y otra semanal:
// corrige sola lo que es seguro (asuntos que siempre usas en ese lugar, coordenadas, días sin movimiento
// claros, días que el GPS grabó completos) y deja en Pendientes lo que necesita tu decisión.
const iaOn = () => localStorage.getItem("bitacora-ia-auto") !== "false";   // correcciones automáticas encendidas (por defecto sí)
const IAKEY = "bitacora-ia", IALOG = "bitacora-ia-log", IAREV = "bitacora-ia-revision";
const grid = c => c ? (Math.round(c.lat / 0.003) + ":" + Math.round(c.lon / 0.003)) : "";
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

let _model = null, _modelFor = null;
function iaModel() {
  if (_modelFor === sheet.rows && _model) return _model;
  const rows = (sheet.rows || []).filter(x => x.fTras).slice().sort((a, b) => a.fTras < b.fTras ? -1 : a.fTras > b.fTras ? 1 : a.r - b.r);
  const pairs = {}, ratios = [], week = {};
  const H = home();
  rows.forEach(x => {
    const ki = num(x.kmIni), kf = num(x.kmFin), de = parseC(x.deC) || (isHomeText(x.de) && H ? H : null), a = parseC(x.aC) || (isHomeText(x.a) && H ? H : null);
    if (ki === null || kf === null || kf < ki || !de || !a || /AJUSTE/i.test(x.asunto || "")) return;
    const km = kf - ki, k = grid(de) + ">" + grid(a);
    if (km > 0) { (pairs[k] = pairs[k] || []).push(km); const m = metersBetween(de, a) / 1000; if (m > 0.8 && km < 200) ratios.push(km / m); }
  });
  // tipo de día por día de la semana
  const byDay = {}; rows.forEach(x => { (byDay[x.fTras] = byDay[x.fTras] || []).push(x); });
  Object.keys(byDay).forEach(d => {
    const [y, m, dd] = d.split("-").map(Number), w = new Date(y, m - 1, dd).getDay();
    const k = noMoveKind(byDay[d]) || "trabajo";
    week[w] = week[w] || {}; week[w][k] = (week[w][k] || 0) + 1;
  });
  // lo aprendido en otros meses se guarda en el teléfono y se suma
  const saved = load(IAKEY, { pairs: {}, week: {} });
  Object.keys(saved.pairs || {}).forEach(k => { pairs[k] = (pairs[k] || []).concat(saved.pairs[k]).slice(-12); });
  Object.keys(saved.week || {}).forEach(w => { Object.keys(saved.week[w]).forEach(t => { week[w] = week[w] || {}; week[w][t] = Math.max(week[w][t] || 0, saved.week[w][t]); }); });
  save(IAKEY, { pairs: Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, v.slice(-12)])), week, at: Date.now() });
  _model = { pairs, ratio: median(ratios) || 1.3, week }; _modelFor = sheet.rows;
  return _model;
}
// km por carretera entre dos puntos: lo aprendido para ese par de lugares, o línea recta × la relación aprendida
function iaKm(a, b) {
  if (!a || !b) return null;
  const M = iaModel(), k = M.pairs[grid(a) + ">" + grid(b)] || M.pairs[grid(b) + ">" + grid(a)];
  return k && k.length ? median(k) : Math.round(metersBetween(a, b) / 1000 * M.ratio * 10) / 10;
}
// asunto de un lugar con su seguridad (veces y proporción)
function iaAsunto(c) {
  if (!c) return null;
  const r = cfg.stopRadius || 150, cnt = {};
  (sheet.rows || []).forEach(x => {
    const p = parseC(x.aC), t = String(x.asunto || "").trim();
    if (!p || !t || /^(AJUSTE|DÍA DE DESCANSO|Regreso a domicilio)/i.test(t) || metersBetween(p, c) > r) return;
    cnt[t] = (cnt[t] || 0) + 1;
  });
  const kp = load(PKEY, []).find(p => metersBetween(p, c) <= r);
  if (kp && kp.asunto) cnt[kp.asunto] = (cnt[kp.asunto] || 0) + (kp.n || 1);
  const tot = Object.values(cnt).reduce((s, v) => s + v, 0); if (!tot) return null;
  const best = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  return { asunto: best, n: cnt[best], share: cnt[best] / tot, sure: cnt[best] >= 2 && cnt[best] / tot >= 0.6 };
}
// tipo de día sin vehículo que sueles tener ese día de la semana
function iaWeekday(iso) {
  const [y, m, d] = iso.split("-").map(Number), w = iaModel().week[new Date(y, m - 1, d).getDay()] || {};
  const tot = Object.values(w).reduce((s, v) => s + v, 0), best = Object.keys(w).sort((a, b) => w[b] - w[a])[0];
  return best && tot ? { kind: best, n: w[best], share: w[best] / tot, sure: w[best] >= 3 && w[best] / tot >= 0.7 } : null;
}

window.__iaKm = (a, b) => iaKm(a, b);   // para las pruebas automáticas

// ---------- registro de lo que la app corrigió sola ----------
function iaLog(text, date) { const l = load(IALOG, []); l.unshift({ t: Date.now(), date, text }); save(IALOG, l.slice(0, 60)); }

// ---------- revisión (diaria y semanal) ----------
// Recorre los días desde `from` hasta ayer. Lo seguro lo hace sola; el resto queda como pendiente.
let reviewing = false;
async function iaReview(kind, from, opts) {
  if (reviewing || !sheet.loaded || !cfg.scriptUrl || queue.length) return null;
  if (!iaOn() && !(opts && opts.manual)) return null;
  reviewing = true;
  const done = [], pend = [];
  try {
    // cargas y registros que están en el teléfono y no han llegado a la hoja
    unsent().forEach(u => pend.push((u.action === "carga" ? "Carga de gasolina" + (u.carga ? " del " + (u.carga.fCarga || "").split("-").reverse().join("/") + " (" + money(num(u.carga.importe)) + ", " + fmt(num(u.carga.litros), 2) + " L)" : "") : "Registro" + (u.date ? " del " + String(u.date).split("-").reverse().join("/") : "")) + (u.kind === "cola" ? ": está en el teléfono esperando señal para subir" : ": no se guardó en la hoja (" + u.error + "); reintenta desde el aviso de registros")));
    try { const c = load(CKEY, {}); if (c.c_importe || c.c_litros || c.c_folio) pend.push("Carga de gasolina capturada a medias en el teléfono (sin enviar)" + (c.c_fecha ? " del " + c.c_fecha.split("-").reverse().join("/") : "") + ": ábrela en Carga y toca Guardar"); } catch (e) {}
    // 0) revisión y cuadre en la hoja misma (servicio v14): lo editado a mano también se cuadra
    const sv = await rawCall("review", { apply: true });
    if (sv.ok) {
      (sv.fixes || []).forEach(x => { done.push(x); iaLog(x, ""); });
      (sv.issues || []).filter(x => !/sin asunto|faltan .* km sin registrar|sin registro \(ni/i.test(x)).forEach(x => pend.push(x));
      if ((sv.fixes || []).length) await loadSheet();
    }
    const yday = dloc(Date.now() - 864e5);
    const items = backlog().filter(o => o.date >= from && o.date <= yday);
    for (const o of items) {
      // 1) día con recorrido grabado por el teléfono o en la Cronología: se arma solo si todos los asuntos son seguros
      if (o.kind === "missing" && (o.gps || o.tl)) {
        const plan = dayLegs(o.date, o);
        const legs = plan.legs; let ok = legs.length > 0 && plan.kmIni !== null;
        for (const l of legs) if (!l.home && !l.a && l.lat !== undefined) { const g = await nat("geocode", l.lat, l.lon); if (g && g.address) l.a = g.address; }
        legs.forEach(l => { if (!l.home) { const s = iaAsunto(parseC(l.aC)); if (s && s.sure) l.asunto = s.asunto; else ok = false; if (!l.a) ok = false; } });
        if (ok && legs.every(l => l.km !== null && l.km !== undefined)) {
          let prev = plan.kmIni, de = plan.de, deC = plan.deC; const entries = [];
          legs.forEach(l => { entries.push({ kmIni: String(prev), kmFin: String(l.km), asunto: l.home ? "Regreso a domicilio" : l.asunto, de, deC, a: l.home ? homeLabel() : l.a, aC: l.aC }); prev = l.km; de = entries[entries.length - 1].a; deC = l.aC; });
          if (entries.every((e, i) => num(e.kmFin) >= num(e.kmIni))) {
            const r = await saveDayCompat({ date: o.date, replace: false, entries });
            if (r.ok) { done.push(fechaDia(o.date) + ": recorrido armado con " + (o.gps ? "el GPS" : "la Cronología") + " (" + entries.length + " filas, " + fmt(prev - plan.kmIni) + " km)"); iaLog("Recorrido armado automáticamente (" + entries.length + " filas)", o.date); continue; }
          }
        }
        pend.push(fechaDia(o.date) + ": recorrido listo para revisar (faltan asuntos)"); continue;
      }
      // 2) día sin movimiento claro (el odómetro no cambió y nada se grabó): descanso u oficina
      if (o.kind === "missing" && o.gap === 0) {
        const wd = iaWeekday(o.date), kind = !isWorkday(o.date) ? "rest" : wd && wd.sure && wd.kind !== "trabajo" ? wd.kind : null;
        if (kind) {
          const r = await saveDayCompat({ date: o.date, replace: false, entries: [noMoveEntry(kind === "oficina" ? "oficina" : "rest", String(o.prevEnd))] });
          if (r.ok) { done.push(fechaDia(o.date) + ": " + (kind === "oficina" ? "apoyo en oficina" : "descanso") + " (el vehículo no se movió)"); iaLog(kind === "oficina" ? "Marcado como apoyo en oficina" : "Marcado como descanso", o.date); continue; }
        }
        pend.push(fechaDia(o.date) + ": sin movimiento, ¿descanso u oficina?"); continue;
      }
      pend.push(fechaDia(o.date) + ": " + (o.kind === "open" ? "quedó abierto" : "sin registro") + (o.gap > 0 ? " · " + fmt(o.gap) + " km por capturar" : ""));
    }
    if (done.length) await loadSheet();
    // 3) asuntos vacíos en lugares donde siempre usas el mismo asunto
    const fill = [];
    (sheet.rows || []).filter(x => x.fTras >= from && x.fTras <= yday && x.kmFin !== "" && !String(x.asunto || "").trim()).forEach(x => {
      const s = iaAsunto(parseC(x.aC)); if (s && s.sure) fill.push({ x, asunto: s.asunto });
    });
    // 4) coordenadas faltantes del domicilio o de lugares conocidos
    const H = home();
    (sheet.rows || []).filter(x => x.fTras >= from && x.fTras <= yday && !isRestRow(x)).forEach(x => {
      const ch = {};
      if (!x.deC && x.de && (isHomeText(x.de) && H)) ch.deC = homeCoords();
      if (!x.aC && x.a && (isHomeText(x.a) && H)) ch.aC = homeCoords();
      if (Object.keys(ch).length) { const f = fill.find(y => y.x === x); if (f) Object.assign(f, ch); else fill.push(Object.assign({ x }, ch)); }
    });
    if (fill.length) {
      try {
        await saveRows(fill.map(f => ({ row: f.x.r, entry: Object.assign(rowEntry(f.x), f.asunto ? { asunto: f.asunto } : {}, f.deC ? { deC: f.deC } : {}, f.aC ? { aC: f.aC } : {}) })));
        const nA = fill.filter(f => f.asunto).length, nC = fill.length - nA;
        if (nA) done.push(nA + (nA === 1 ? " asunto completado" : " asuntos completados") + " con el que siempre usas en ese lugar");
        if (nC) done.push(nC + (nC === 1 ? " fila con coordenadas completadas" : " filas con coordenadas completadas"));
        fill.forEach(f => iaLog(f.asunto ? "Asunto “" + f.asunto + "” en la fila " + f.x.r : "Coordenadas del domicilio en la fila " + f.x.r, f.x.fTras));
        await loadSheet();
      } catch (e) { pend.push("No se pudieron completar asuntos: " + e.message); }
    }
    // 5) lo que la revisión de la bitácora sigue marcando como error
    audit(sheet.rows || []).filter(i => i.kind === "bad" && i.x.fTras >= from).forEach(i => pend.push(fechaCorta(i.x.fTras) + ": " + i.title));
  } finally { reviewing = false; }
  const res = { kind, from, at: Date.now(), done, pend };
  const st = load(IAREV, {}); st[kind] = res; save(IAREV, st);
  renderPendientes();
  return res;
}
function reviewBanner(res, title) {
  if (!res || (!res.done.length && !res.pend.length)) return;
  banner(res.pend.length ? "alert" : "ok", title, (res.done.length ? "La app corrigió: " + res.done.join("; ") + ". " : "") + (res.pend.length ? "Falta tu decisión en " + res.pend.length + (res.pend.length === 1 ? " punto." : " puntos.") : "Todo cuadra."),
    res.pend.length ? [{ label: "Ver pendientes", cls: "primary", run: () => showTab("pen") }, { label: "Después" }] : null, "ia-" + res.kind);
}
// semana anterior: lunes a domingo
const mondayOf = iso => { const [y, m, d] = iso.split("-").map(Number), dt = new Date(y, m - 1, d); dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7)); return dloc(dt.getTime()); };
function weekSummary(from, to) {
  const rows = (sheet.rows || []).filter(x => x.fTras >= from && x.fTras <= to);
  const days = {}; rows.forEach(x => { (days[x.fTras] = days[x.fTras] || []).push(x); });
  let km = 0, trab = 0, ofi = 0, desc = 0, lit = 0, imp = 0;
  Object.values(days).forEach(rs => { const k = noMoveKind(rs); if (k === "oficina") ofi++; else if (k) desc++; else trab++; });
  rows.forEach(x => { const a = num(x.kmIni), b = num(x.kmFin); if (a !== null && b !== null && b >= a) km += b - a; if (+x.litros > 0) { lit += +x.litros; imp += +x.importe || 0; } });
  return { km, trab, ofi, desc, lit, imp, rend: lit ? km / lit : null };
}
// se lanza al leer la hoja: diaria una vez al día (desde el último día revisado), semanal el primer día de la semana
async function iaAuto() {
  const st = load(IAREV, {}), t = today();
  if (!st.diaria || dloc(st.diaria.at) !== t) {
    const from = st.diaria ? dloc(st.diaria.at - 864e5) : dloc(Date.now() - 7 * 864e5);
    reviewBanner(await iaReview("diaria", from), "Revisión diaria de la bitácora");
  }
  const mon = mondayOf(t), prevMon = dloc(new Date(mon + "T12:00").getTime() - 7 * 864e5);
  if (!st.semanal || st.semanal.from !== prevMon) {
    const res = await iaReview("semanal", prevMon);
    if (res) {
      const s = weekSummary(prevMon, dloc(new Date(mon + "T12:00").getTime() - 864e5));
      res.resumen = s; const st2 = load(IAREV, {}); st2.semanal = res; save(IAREV, st2);
      banner(res.pend.length ? "alert" : "ok", "Revisión semanal (" + fechaCorta(prevMon) + " al " + fechaCorta(dloc(new Date(mon + "T12:00").getTime() - 864e5)) + ")",
        fmt(s.km) + " km · " + s.trab + " días de recorrido · " + s.ofi + " de oficina · " + s.desc + " de descanso" + (s.lit ? " · " + fmt(s.lit, 1) + " L, " + money(s.imp) : "") + ". " +
        (res.done.length ? "Corregido: " + res.done.join("; ") + ". " : "") + (res.pend.length ? "Pendiente: " + res.pend.length + "." : "Todo cuadra."),
        [{ label: "Ver pendientes", cls: "primary", run: () => showTab("pen") }, { label: "Enviar por WhatsApp", run: () => shareSummary("*Bitácora · semana del " + fechaCorta(prevMon) + "*\n" + fmt(s.km) + " km · " + s.trab + " días de recorrido · " + s.ofi + " oficina · " + s.desc + " descanso" + (s.lit ? "\nCombustible: " + fmt(s.lit, 1) + " L · " + money(s.imp) + (s.rend ? " · " + fmt(s.rend, 1) + " km/L" : "") : "")) }], "ia-semanal");
    }
  }
}

// tarjeta en Pendientes: estado de las revisiones, lo que la app corrigió y botones manuales
function renderIA() {
  const box = $("iaCard"); if (!box) return;
  const st = load(IAREV, {}), log = load(IALOG, []), auto = iaOn();
  box.textContent = "";
  const h = el("div", "sechead"); h.append(el("h3", "", "Revisión automática"), el("span", "badge " + (auto ? "ok" : ""), auto ? "activa" : "apagada")); box.appendChild(h);
  const line = (k, t) => { const r = st[k]; box.appendChild(el("div", "hint", t + ": " + (r ? new Date(r.at).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " · " + r.done.length + " corregido" + (r.done.length === 1 ? "" : "s") + ", " + r.pend.length + " pendiente" + (r.pend.length === 1 ? "" : "s") : "todavía no"))); };
  line("diaria", "Diaria"); line("semanal", "Semanal");
  if (st.semanal && st.semanal.resumen) { const s = st.semanal.resumen; box.appendChild(el("div", "hint", "Semana pasada: " + fmt(s.km) + " km · " + s.trab + " recorrido · " + s.ofi + " oficina · " + s.desc + " descanso" + (s.rend ? " · " + fmt(s.rend, 1) + " km/L" : ""))); }
  if (log.length) {
    const d = el("details"); d.appendChild(el("summary", "", "Lo que la app corrigió sola (" + log.length + ")"));
    log.slice(0, 20).forEach(x => d.appendChild(el("div", "hint", fechaCorta(x.date || dloc(x.t)) + " · " + x.text)));
    box.appendChild(d);
  }
  const a = el("div", "actions");
  const b1 = el("button", "primary small", "Revisar ahora"); b1.onclick = async () => { b1.disabled = true; b1.textContent = "Revisando…"; const r = await iaReview("diaria", dloc(Date.now() - 31 * 864e5), { manual: true }); b1.disabled = false; b1.textContent = "Revisar ahora"; reviewBanner(r || { done: [], pend: [] }, "Revisión de la bitácora"); if (r && !r.done.length && !r.pend.length) banner("ok", "Revisión de la bitácora", "Todo cuadra.", null, "ia-diaria"); renderIA(); };
  const b2 = el("button", "ghost small", auto ? "Apagar correcciones automáticas" : "Encender correcciones automáticas"); b2.onclick = () => { localStorage.setItem("bitacora-ia-auto", auto ? "false" : "true"); renderIA(); };
  a.append(b1, b2); box.appendChild(a);
  const sv = load(SVKEY, {});
  box.appendChild(el("div", "hint", "Servicio de Google: " + (sv.version ? "versión " + sv.version : "—") + (sv.error ? " · " + sv.error : " · se actualiza solo")));
  const b3 = el("button", "ghost small", "Buscar actualización del servicio"); b3.onclick = async () => { b3.disabled = true; b3.textContent = "Buscando…"; await serviceAutoUpdate(true); };
  box.appendChild(b3);
}

// ---------- autoactualización del servicio de Google ----------
// Una vez al día, en el teléfono del coordinador, se le pide al servicio que se actualice solo desde el código
// publicado de la app (servicio v13 en adelante). Si el servicio todavía no tiene esa función, se avisa una vez.
const SVKEY = "bitacora-servicio";
async function serviceAutoUpdate(manual) {
  if (!cfg.registered || !cfg.scriptUrl) return null;
  const st = load(SVKEY, {});
  if (!manual && st.day === today()) return null;
  const ping = await rawCall("ping", {});
  if (!ping.ok) return null;
  st.day = today(); st.version = ping.version || st.version; save(SVKEY, st);
  // respaldo de la exportación nocturna a Google Earth (v15): una vez al día, el recorrido de ayer a Drive
  if ((ping.version || 0) >= 15) { const y = new Date(Date.now() - 864e5), p = n => ("0" + n).slice(-2); rawCall("earth", { date: y.getFullYear() + "-" + p(y.getMonth() + 1) + "-" + p(y.getDate()) }).catch(() => {}); }
  if (!ping.owner) return null;
  const dep = (cfg.scriptUrl.match(/\/s\/([\w-]+)\/exec/) || [])[1];
  const u = await rawCall("selfUpdate", { deploymentId: dep });
  if (u.ok) {
    st.version = u.version; st.error = ""; save(SVKEY, st);
    if (u.updated) banner("ok", "Servicio de Google actualizado", "Pasó de la versión " + u.from + " a la " + u.version + " solo. No tienes que hacer nada.", null, "svc");
    else if (manual) banner("ok", "El servicio de Google está al día", "Versión " + u.version + ".", null, "svc");
  } else {
    const old = /versi[oó]n anterior|desconocida/i.test(u.error || "");
    st.error = old ? "Tu servicio es la versión " + (ping.version || "anterior") + ": instala una vez la 13 para que se actualice solo." : (u.error || "").replace(/^(API_OFF|PERMISO): /, "");
    save(SVKEY, st);
    if (manual || !st.warned || st.warned !== st.error) { st.warned = st.error; save(SVKEY, st); banner("alert", "La autoactualización del servicio necesita un paso", st.error, null, "svc"); }
  }
  renderIA();
  return u;
}
// ---------- recordatorios dentro de la app ----------
function checkReminders() {
  if (!cfg.registered) return;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  // un día anterior quedó abierto: se ofrece cerrarlo ahora o armarlo completo en Pendientes
  if (pastDay()) { if (!flow && !$("banners").querySelector('[data-id="pastday"]')) banner("alert", "El " + fechaLarga(day.date) + " quedó abierto", "Ciérralo con el km de llegada o ármalo completo (paradas y asuntos) en Pendientes.", [{ label: "Completar en Pendientes", cls: "primary", run: () => { showTab("pen"); openDayEditor(day.date); } }, { label: "Cerrar ahora", run: () => openFinish() }], "pastday"); return; }
  const work = !!((cfg.workDays >> now.getDay()) & 1);
  if (!work || day.stage === "rest") return;
  if (day.stage === "idle" && !cfg.armed && mins >= cfg.startAt) showAlert("start", "Aún no registras el inicio de día", "Toca Inicio de día y toma la foto del odómetro, o marca el día como descanso.");
  if (day.stage === "running" && mins >= cfg.endAt) showAlert("end", "Ya es hora de cerrar el día", "Toca Fin de día y toma la foto del odómetro.");
}

// ---------- pintar ----------
function render() {
  $("setup").hidden = !!cfg.scriptUrl;
  const reg = !!cfg.registered;
  document.body.classList.toggle("unreg", !!cfg.scriptUrl && !reg);
  $("register").hidden = !cfg.scriptUrl || reg;
  if (!reg && cfg.scriptUrl) { if (!$("rNombre").value && cfg.name) $("rNombre").value = cfg.name; if (!$("rPlacas").value && cfg.plates) $("rPlacas").value = cfg.plates; if (!$("rCorreo").value && cfg.email) $("rCorreo").value = cfg.email; if (!$("rEmp").value && cfg.employee) $("rEmp").value = cfg.employee; showTab("hoy"); }
  $("meName").textContent = cfg.name || "—";
  $("meInfo").textContent = [cfg.employee ? "No. " + cfg.employee : "", cfg.email].filter(Boolean).join(" · ") || "Sin registrar";
  $("btnMySheet").disabled = !cfg.sheetUrl;
  if (day.stage === "idle" && home() && !has(day.entry.de)) { day.entry.de = homeLabel(); day.entry.deC = homeCoords(); }
  const armed = day.stage === "idle" && cfg.armed;
  const P = armed ? ["armed", "Esperando salida"] : { idle: ["idle", "Sin iniciar"], running: ["run", "En ruta"], closed: ["closed", "Día cerrado"], rest: ["rest", day.noMove === "oficina" ? "Oficina" : "Descanso"] }[day.stage];
  $("dayPill").className = "pill " + P[0]; $("dayPill").textContent = P[1];
  { const [y, m, d] = (day.date || today()).split("-").map(Number); $("hdDate").textContent = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"][new Date(y, m - 1, d).getDay()] + " " + d + " " + MESES[m - 1].slice(0, 3).toLowerCase(); }
  renderHome(); renderToday();
}

// ---------- pestañas ----------
function showTab(t) {
  if (t === "eq" && $("t-eq").hidden) t = "hoy";
  ["hoy", "reg", "pen", "eq", "aj"].forEach(k => { $("tab-" + k).hidden = k !== t; $("t-" + k).setAttribute("aria-selected", String(k === t)); });
  document.body.classList.toggle("tab-other", t !== "hoy"); dockSpace();
  if (t === "pen") renderPendientes();
  if (t === "eq") loadTeam();
  save("bitacora-tab", t); window.scrollTo(0, 0);
  if (t === "reg") renderList();
  if (t === "hoy" && map) setTimeout(() => { map.invalidateSize(); renderCluster(); }, 50);
}
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
function renderConn() {
  $("connState").textContent = cfg.scriptUrl ? "Conectada. La app escribe en tu hoja “Bitácora Flotilla”." : "Sin conectar. Pega la dirección que termina en /exec.";
}
$("btnPing").onclick = async () => {
  const u = $("sUrl").value.trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(u)) { banner("bad", "Dirección no válida", "Debe empezar con https://script.google.com/ y terminar en /exec."); return; }
  A.setConfig(JSON.stringify({ scriptUrl: u })); cfg = JSON.parse(A.config());
  const b = $("btnPing"); b.disabled = true; b.textContent = "Probando…";
  const r = await call("ping");
  b.disabled = false; b.textContent = "Probar conexión";
  if (r.ok) { banner("ok", "Conexión correcta", "", null, "ok"); render(); loadSheet(); } else banner("bad", "La conexión falló", r.error);
  renderConn();
};

// ---------- arranque ----------
$("who").textContent = cfg.name;
renderSettings();
persist();
render();
renderConn();
showTab(load("bitacora-tab", "hoy") || "hoy");
if (cfg.scriptUrl && cfg.registered) { setTimeout(() => autoRegisterPending(), 1500); loadSheet().then(checkDeparture); nat("permissions").then(x => { cfg.perms = x; renderPerms(); }); }
setTimeout(checkReminders, 800);
setInterval(renderToday, 30000);
setInterval(() => flushQueue(), 60000);
renderTabs(); renderQueue();
if (cfg.registered && queue.length) setTimeout(flushQueue, 2000);
})();
