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

