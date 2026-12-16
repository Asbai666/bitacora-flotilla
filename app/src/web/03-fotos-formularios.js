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
