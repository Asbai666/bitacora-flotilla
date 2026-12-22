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

