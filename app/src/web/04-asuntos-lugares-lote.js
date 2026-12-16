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

