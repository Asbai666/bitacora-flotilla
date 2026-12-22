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

