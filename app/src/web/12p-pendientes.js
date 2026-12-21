// ---------- pendientes: días atrasados, asuntos y revisión ----------
// Junta en una pestaña todo lo que falta: días sin registro o que quedaron abiertos, asuntos vacíos,
// cargas sin factura y los detalles de la revisión. Cada día atrasado se captura con el editor de día.
const DOW = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const fechaDia = iso => { const [y, m, d] = iso.split("-").map(Number); return DOW[new Date(y, m - 1, d).getDay()] + " " + d + " " + MESES[m - 1].slice(0, 3).toLowerCase(); };
const isWorkday = iso => { const [y, m, d] = iso.split("-").map(Number); return !cfg.workDays || !!((cfg.workDays >> new Date(y, m - 1, d).getDay()) & 1); };
const isRestRow = x => /DESCANSO/i.test(x.asunto || "");

// km disponibles para un día: donde terminó el día anterior y donde empieza el siguiente
function dayBounds(date) {
  const rows = (sheet.rows || []).filter(x => x.fTras).slice().sort((a, b) => a.fTras < b.fTras ? -1 : a.fTras > b.fTras ? 1 : a.r - b.r);
  let prevEnd = null, nextStart = null;
  rows.forEach(x => { if (x.fTras < date && num(x.kmFin) !== null) prevEnd = num(x.kmFin); });
  const nx = rows.find(x => x.fTras > date && num(x.kmIni) !== null); if (nx) nextStart = num(nx.kmIni);
  if (prevEnd === null) { const first = rows.find(x => x.fTras === date && num(x.kmIni) !== null); if (first) prevEnd = num(first.kmIni); }
  return { prevEnd, nextStart, gap: prevEnd !== null && nextStart !== null ? nextStart - prevEnd : null };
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
    if (!mine.length && !isWorkday(iso) && !gps[iso]) continue;
    out.push(Object.assign({ date: iso, kind: mine.length ? "open" : "missing", rows: mine, gps: gps[iso] || null }, dayBounds(iso)));
  }
  // el día que la app tiene abierto de una fecha pasada también es pendiente
  if (pastDay() && !out.some(o => o.date === day.date)) out.push(Object.assign({ date: day.date, kind: "open", rows: rows.filter(x => x.fTras === day.date), gps: null }, dayBounds(day.date)));
  return out.sort((a, b) => a.date < b.date ? -1 : 1);
}

function renderPendientes() {
  const box = $("backlog"); if (!box) return;
  const items = backlog();
  const nAsu = (sheet.rows || []).filter(x => x.kmFin !== "" && !String(x.asunto || "").trim()).length;
  const issues = sheet.loaded ? audit(sheet.rows || []) : [];
  const total = items.length + (nAsu ? 1 : 0) + issues.filter(i => i.kind === "bad").length;
  const tb = $("t-pen"); tb.classList.toggle("alertdot", total > 0); tb.dataset.n = total > 9 ? "9+" : total || "";
  $("penCount").textContent = sheet.loaded ? (total ? total + (total === 1 ? " pendiente" : " pendientes") : "Todo al día ✓") : "";
  box.textContent = "";
  const h = el("div", "sechead"); h.append(el("h3", "", "Días atrasados"), el("span", "hint", items.length ? items.length + (items.length === 1 ? " día" : " días") : "ninguno"));
  box.appendChild(h);
  if (!sheet.loaded) { box.appendChild(el("div", "hint", "Se revisa al leer la hoja.")); }
  else if (!items.length) box.appendChild(el("div", "okline", "Todos los días hasta ayer tienen registro."));
  // varios días seguidos sin movimiento de odómetro: se marcan todos como descanso de una vez
  const quiet = items.filter(o => o.kind === "missing" && o.gap === 0 && !o.gps);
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
    c.appendChild(el("div", "hint", info));
    const acts = el("div", "actions");
    const cap = el("button", "primary small", o.gps ? "Armar con el GPS" : o.kind === "open" ? "Completar el día" : "Capturar recorrido");
    cap.onclick = () => openDayEditor(o.date);
    acts.appendChild(cap);
    if (o.kind === "missing" && (o.gap === 0 || o.gap === null) && !o.gps) { const r = el("button", "ghost small", "Fue descanso"); r.onclick = () => saveRestDay(o, r); acts.appendChild(r); }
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

async function saveRestDay(o, btn) {
  if (btn) { btn.disabled = true; btn.textContent = "Guardando…"; }
  const km = o.prevEnd !== null ? String(o.prevEnd) : "";
  const r = await saveDayCompat({ date: o.date, replace: o.rows.length > 0, entries: [{ kmIni: km, kmFin: km, asunto: "DÍA DE DESCANSO", de: "", deC: "", a: "", aC: "" }] });
  if (!r.ok) { banner("bad", "No se guardó el descanso", saveDayErr(r.error), null, "pend"); if (btn) { btn.disabled = false; btn.textContent = "Fue descanso"; } return; }
  banner("ok", fechaDia(o.date) + " quedó como descanso", "Km " + (km || "—") + " sin movimiento.", null, "pend");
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
  if (rows.length) {
    const legs = rows.map(x => ({ a: x.a || "", aC: x.aC || "", asunto: x.asunto || "", km: num(x.kmFin), home: isHomeText(x.a) || /regreso a domicilio/i.test(x.asunto || "") }));
    legs.forEach((l, i) => { if (l.home && i < legs.length - 1) l.home = false; });   // solo la última es el regreso
    if (!legs[legs.length - 1].home) legs.push({ a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.nextStart, home: true, est: b.nextStart !== null });
    return { src: "hoja", legs, kmIni: num(rows[0].kmIni) ?? b.prevEnd, de: rows[0].de || homeLabel(), deC: rows[0].deC || hc };
  }
  let t = null; try { t = JSON.parse(A.track(date)); } catch (e) {}
  const legs = [];
  if (t && (t.stops || []).length) {
    const base = b.prevEnd ?? 0; let lastHome = false;
    t.stops.forEach(s => {
      const atHome = H && metersBetween(H, s) <= (cfg.stopRadius || 150) * 1.5;
      const g = A.trackKm(date, 0, s.start);
      const kp = knownPlace({ lat: s.lat, lon: s.lon });
      legs.push({ a: atHome ? homeLabel() : placeName(s, s.address || coordStr(s.lat, s.lon)), aC: atHome ? hc : coordStr(s.lat, s.lon), asunto: atHome ? "Regreso a domicilio" : kp ? kp.asunto : "", km: b.prevEnd !== null ? Math.round(base + g) : null, est: true, time: s.start, home: atHome });
      lastHome = atHome;
    });
    if (!lastHome) legs.push({ a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.prevEnd !== null ? Math.round(base + (t.km || 0)) : null, est: true, home: true });
    return { src: "gps", legs, kmIni: b.prevEnd, de: homeLabel(), deC: hc, gpsKm: t.km };
  }
  return { src: "nuevo", legs: [{ a: "", aC: "", asunto: "", km: null }, { a: homeLabel(), aC: hc, asunto: "Regreso a domicilio", km: b.nextStart, home: true }], kmIni: b.prevEnd, de: homeLabel(), deC: hc };
}

function openDayEditor(date) {
  const b = dayBounds(date), plan = dayLegs(date, b);
  const hasCarga = (sheet.rows || []).some(x => x.fTras === date && (+x.importe > 0 || +x.litros > 0));
  if (hasCarga) { banner("alert", "Ese día tiene una carga de combustible", "Para no tocar la carga, corrige ese día fila por fila desde la Bitácora.", [{ label: "Ir a la Bitácora", cls: "primary", run: () => showTab("reg") }], "pend"); return; }
  const legs = plan.legs.map(l => Object.assign({}, l));
  openModal(sh => {
    sh.append(el("h2", "", fechaDia(date)),
      el("p", "hint", plan.src === "gps" ? "Armado con el GPS del teléfono: " + legs.length + " paradas, " + fmt(plan.gpsKm || 0, 1) + " km. Revisa lugares, asuntos y km." : plan.src === "hoja" ? "Lo que ya hay en la hoja para ese día. Corrige y completa." : "Agrega cada parada con su asunto y el km al llegar."));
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
        const seg = []; for (let k = i; k <= j; k++) seg.push(allC ? Math.max(1, metersBetween(pts[k], pts[k + 1])) : 1);
        const tot = seg.reduce((s, v) => s + v, 0); let acc = 0;
        for (let k = i; k < j; k++) { acc += seg[k - i]; legs[k].km = Math.round(from + (to - from) * acc / tot); legs[k].est = true; }
        i = j + 1;
      }
      draw(); banner("ok", "Km repartidos", allC ? "Según la distancia entre los lugares. Revísalos." : "En partes iguales. Corrígelos si sabes los km reales.", null, "spread");
    };
    draw();
    ok.onclick = async () => {
      err.hidden = true;
      const k0 = num(iIni.value);
      if (k0 === null) { iIni.classList.add("bad"); failMsg(err, "Falta el km al salir."); return; }
      let prev = k0;
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i], c = list.children[i];
        if (!l.home && String(l.asunto || "").trim().length < 3) { c.querySelectorAll("input")[1].classList.add("bad"); failMsg(err, "Falta el asunto de la parada " + (i + 1) + "."); c.scrollIntoView({ block: "center" }); return; }
        if (!l.home && !String(l.a || "").trim()) { c.querySelector("input").classList.add("bad"); failMsg(err, "Falta el lugar de la parada " + (i + 1) + "."); return; }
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
