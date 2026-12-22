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
    box.appendChild(el("div", "", "El último registro termina en " + fmt(g.last) + " km: hay " + fmt(g.diff) + " km sin registrar."));
    const l = el("label", "check"); const c = el("input"); c.type = "checkbox"; c.checked = !day.gapOff;
    c.onchange = () => { day.gapOff = !c.checked; persist(); };
    l.append(c, el("span", "", "Agregar un registro de ajuste (" + fmt(g.last) + " → " + fmt(g.ini) + " km) para que el cálculo cuadre."));
    box.appendChild(l);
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
  if (g && g.diff > 0 && !day.gapOff) gapRow = await saveGapRow(g);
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
    if (needGap && num(day.entry.kmIni) !== km) {
      const adj = { fTras: day.entry.fTras, kmIni: String(prev), kmFin: String(km), asunto: ADJ, de: "Último registro", deC: "", a: day.entry.de, aC: day.entry.deC };
      const r1 = await call("save", { row: day.row, entry: adj, photoSlots: [] }); if (!r1.ok) throw new Error(r1.error);
      day.row = null;
    }
    day.entry.kmIni = String(km); await saveRow([{ slot: "ini" }]);
    A.setConfig(JSON.stringify({ lastKm: km }));
  } else {
    if (needGap && num(first.entry.kmIni) !== km) await saveGapRow({ last: prev, ini: km });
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

