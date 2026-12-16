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

