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

