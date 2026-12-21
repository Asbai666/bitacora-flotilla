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

