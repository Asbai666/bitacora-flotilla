// ---------- 3. FIN DE DÍA ----------
async function openFinish(homeStop) {
  if (day.stage !== "running") return;
  // primero se registran las paradas pendientes que no son el domicilio
  if (pendingStops().some(o => !isHomeStop(o.s))) await autoRegisterPending(true);
  if (!homeStop) { const h = pendingStops().find(o => isHomeStop(o.s)); if (h) homeStop = h.s; }
  const lastDone = day.done[day.done.length - 1];
  const past = pastDay();
  const endT = homeStop ? homeStop.start : past ? lastPointT() : 0;
  // versiones anteriores ya registraban la llegada a casa como parada: entonces se corrige esa fila
  const legacyHome = !homeStop && lastDone && !day.row && isHomeText(lastDone.a) && (tramoKm(endT) || 0) < 0.5;
  // no se cierra el día mientras haya paradas sin asunto: se abre la primera que falte
  const falta = day.done.filter(d => sinAsunto(d) && !(legacyHome && d === lastDone));
  if (falta.length) {
    const d = falta[0], t = trackInfo();
    const i = t.stops.findIndex(x => day.stopsDone[x.start] && day.stopsDone[x.start].row === d.row);
    banner("warn", falta.length === 1 ? "Falta el asunto de 1 parada" : "Faltan los asuntos de " + falta.length + " paradas", "Escríbelo para poder cerrar el día.", null, "asunto");
    if (falta.length > 1 && falta.some(q => !isTmp(q.row))) { openBatchAsuntos("hoy"); return; }
    if (i >= 0) { const st = day.stopsDone[t.stops[i].start]; openConfirm(t.stops[i], i, st.row, st.km); return; }
    const x = (sheet.rows || []).find(r => r.r === d.row); if (x) { editRow(x); return; }
  }
  const ini = legacyHome ? num(lastDone.entry.kmIni) : num(day.entry.kmIni);
  const gpsTramo = legacyHome ? (lastDone.gps ?? null) : tramoKm(endT);
  const est = ini !== null && gpsTramo !== null ? Math.round(ini + gpsTramo) : null;
  const kmStart = dayKmStart(), gpsTotal = gpsDay();
  const atHome = !!homeStop || legacyHome;
  openModal(sh => {
    sh.append(el("h2", "", past ? "Cerrar el " + fechaLarga(day.date) : "Fin de día"),
      el("p", "hint", past ? "Este día quedó abierto. Se llenó con lo grabado hasta las " + (endT ? hm(endT) : "—") + (homeStop ? " (llegada al domicilio)" : "") + ". Si no has movido el vehículo desde entonces, la foto del odómetro de ahora sirve; si ya lo usaste hoy, deja el km estimado." : homeStop ? "Llegaste al domicilio a las " + hm(homeStop.start) + ". Ya se llenó con el recorrido grabado; toma la foto del odómetro para confirmar el km real y cierra el día."
        : "Toma o sube la foto del odómetro al llegar. La app lee el km, lo compara con el recorrido grabado y llena el último registro."));
    const d = el("div"); d.id = "shot-fin"; sh.appendChild(d);
    const ik = kmField(sh, "Km final", day.photos.fin && day.photos.fin.km != null ? day.photos.fin.km : est, !(day.photos.fin && day.photos.fin.km != null) && est !== null);
    if (est !== null) sh.appendChild(el("div", "hint", "Estimado por GPS: " + fmt(est) + " km."));
    const c1 = el("div", "cmpbox"), c2 = el("div", "cmpbox"); sh.append(c1, c2);
    const recompute = () => {
      const km = num(ik.value);
      const w1 = compareBox(c1, "Último tramo · desde " + (legacyHome ? lastDone.entry.de : day.entry.de || "inicio"), km !== null && ini !== null ? km - ini : null, gpsTramo);
      compareBox(c2, "Todo el día", km !== null && kmStart !== null ? km - kmStart : null, gpsTotal);
      if (km !== null && ini !== null && km < ini) c1.appendChild(el("div", "err", "Es menor que el km inicial del tramo (" + fmt(ini) + ")."));
      else if (w1) c1.appendChild(el("div", "err", "La diferencia con el GPS es grande: revisa la lectura."));
    };
    bindInput(ik, recompute); recompute();
    const asu = asuntoField(sh, atHome ? "Regreso a domicilio" : "");
    placeBox(sh, "a", "Llega a", atHome && home() ? homeLabel() : "", atHome && home() ? homeCoords() : "");
    const err = errBox(sh);
    const ok = el("button", "primary big", "Cerrar día y guardar"); const no = el("button", "ghost", "Después"); no.onclick = closeModal;
    sh.append(ok, no);
    ok.onclick = async () => {
      const km = num(ik.value);
      if (!asuntoOk(asu, err)) return;
      if (km === null) { ik.classList.add("bad"); failMsg(err, "Falta el km final: toma la foto o escríbelo."); return; }
      if (ini !== null && km < ini) { ik.classList.add("bad"); failMsg(err, "El km final no puede ser menor al inicial del tramo (" + fmt(ini) + ")."); return; }
      const mm = mismatch(ini !== null ? km - ini : null, gpsTramo);
      if (mm && ok.dataset.sure !== String(km)) { ok.dataset.sure = String(km); ik.classList.add("bad"); failMsg(err, mm); return; }
      // cerrar lejos de casa pide confirmarlo con un segundo toque (evita cerrar el día por error)
      if (!atHome && !past && !isHomeText($("f_a").value) && ok.dataset.away !== "1") {
        ok.dataset.away = "1"; ok.classList.add("warnbtn");
        failMsg(err, "No estás en tu domicilio. Si de verdad terminaste la jornada aquí, toca otra vez «" + ok.textContent + "». Si solo es una parada, cancela y usa Agregar parada.");
        return;
      }
      ok.disabled = true; ok.textContent = "Cerrando el día…"; err.hidden = true;
      try {
        await finishDay(km, $("f_a").value.trim(), $("f_aC").value.trim(), asu.value.trim(), homeStop, legacyHome, endT);
        closeModal();
      } catch (e) { failMsg(err, e.message + ". El recorrido sigue grabando; vuelve a intentar con señal."); ok.disabled = false; ok.textContent = "Reintentar"; }
    };
  }, "fin");
  drawShot("fin");
  if (past && !atHome) { const t = trackInfo(); if (t.last) { const h = nearHome(t.last.lat, t.last.lon); setField("f_a", h ? homeLabel() : coordStr(t.last.lat, t.last.lon), true); setField("f_aC", h ? homeCoords() : coordStr(t.last.lat, t.last.lon), true); if (h) setField("f_asunto", "Regreso a domicilio", true); } }
  else if (!atHome) hereInto("a");
}

async function finishDay(km, a, aC, asunto, homeStop, legacyHome, endT) {
  const past = pastDay(), closedDate = day.date;
  let row;
  if (legacyHome) {
    const ld = day.done[day.done.length - 1];
    const entry = Object.assign({}, ld.entry, { kmFin: String(km), a: a || ld.entry.a, aC: aC || ld.entry.aC, asunto: asunto || ld.entry.asunto });
    const slots = slotsToSend([{ slot: "fin" }]);
    const r = await call("save", { row: ld.row, entry, photoSlots: slots }); if (!r.ok) throw new Error(r.error);
    markUploaded(slots); ld.entry = entry; ld.km = km - (num(entry.kmIni) ?? km); row = r.row;
  } else {
    if (!a && home() && homeStop) { a = homeLabel(); aC = homeCoords(); }
    day.entry = Object.assign({}, day.entry, { kmFin: String(km), a, aC, asunto: asunto || (isHomeText(a) ? "Regreso a domicilio" : "") });
    const r = await saveRow([{ slot: "fin" }]); row = r.row;
    const g = tramoKm(endT || 0); rowGps[day.entry.fTras + "|" + row] = g; save(RGKEY, rowGps);
    day.done.push({ row, de: day.entry.de, a: day.entry.a, km: km - (num(day.entry.kmIni) ?? km), gps: g, entry: Object.assign({}, day.entry), stop: homeStop ? homeStop.start : null, photo: !!(day.photos.fin && day.photos.fin.preview) });
    if (homeStop) day.stopsDone[homeStop.start] = { row, km, confirmed: !!(day.photos.fin && day.photos.fin.preview) };
  }
  rememberAsunto(asunto);
  // solo se detiene el GPS si está grabando este mismo día (el de hoy puede seguir grabando)
  if (trackInfo().active) { A.stopTracking(); trackDirty(); }
  A.setConfig(JSON.stringify({ lastKm: km }));
  const odoTot = km - (dayKmStart() ?? km);
  const k = await nat("exportTrack", day.date, true, String(odoTot));
  day.gpsKm = gpsDay(); day.kmEnd = km; day.endedAt = endT || Date.now(); day.stage = "closed"; day.kml = k; persist();
  banner("ok", "Día cerrado", day.done.length + (day.done.length === 1 ? " registro" : " registros") + (isTmp(row) ? " (algunos pendientes de subir)" : " (última fila " + row + ")") + " · " + fmt(odoTot) + " km por odómetro" + (day.gpsKm !== null ? " · " + fmt(day.gpsKm, 1) + " km por GPS" : "") + "." + (k.links && k.links.kml ? " Recorrido KML en Drive." : ""), null, "ok");
  const summary = daySummary();
  banner("ok", "Resumen del día listo", "Km, paradas y asuntos para mandarlo por WhatsApp.", [{ label: "Enviar por WhatsApp", cls: "primary", run: () => shareSummary(summary) }, { label: "Ahora no" }], "resumen");
  if (past) { day = freshDay(); persist(); banner("ok", "Se cerró el " + fechaLarga(closedDate), "Ya puedes iniciar el día de hoy.", null, "past"); }
  render(); loadSheet();
}

// ---------- resumen del día ----------
function daySummary() {
  const ini = dayKmStart(), fin = day.kmEnd ?? (day.done.length ? num(day.done[day.done.length - 1].entry.kmFin) : null);
  const odo = ini !== null && fin !== null ? fin - ini : null, gps = gpsDay();
  const stops = {}; (trackInfo().stops || []).forEach(s => { stops[s.start] = s; });
  const ms = monthStats(), lit = ms.rend && odo !== null ? odo / ms.rend : null, precio = ms.lit > 0 ? ms.imp / ms.lit : null;
  const L = ["*Bitácora Flotilla · " + fechaLarga(day.date) + "*", [cfg.name, cfg.plates].filter(Boolean).join(" · ")];
  L.push("Km: " + (ini !== null ? fmt(ini) : "—") + " → " + (fin !== null ? fmt(fin) : "—") + (odo !== null ? " = *" + fmt(odo) + " km*" : "") + (gps !== null ? " (GPS " + fmt(gps, 1) + ")" : ""));
  L.push("Registros: " + day.done.length);
  day.done.forEach((d, i) => {
    const s = d.stop && stops[d.stop];
    L.push((i + 1) + ". " + (s ? hm(s.start) + " " : "") + (d.entry.asunto || "Sin asunto") + " — " + (d.a || d.entry.a || "—").replace(/^Domicilio particular.*/, "Domicilio") + " (" + fmt(d.km || 0) + " km)");
  });
  if (lit !== null) L.push("Litros estimados: " + fmt(lit, 1) + (precio ? " · Gasto estimado: $" + fmt(lit * precio, 0) : "") + " (rendimiento del mes " + fmt(ms.rend, 1) + " km/L)");
  return L.join("\n");
}
function shareSummary(text) { A.openUrl("https://wa.me/?text=" + encodeURIComponent(text || daySummary())); }
$("actShare").onclick = () => shareSummary();
// estados anteriores del día (respaldo del teléfono): por si el día quedó atorado o con datos equivocados
$("btnStateHist").onclick = () => {
  let h = []; try { h = JSON.parse(A.stateHistory ? A.stateHistory(DKEY) : "[]"); } catch (e) {}
  const label = { idle: "sin iniciar", running: "en curso", closed: "cerrado", rest: "descanso" };
  openModal(sh => {
    sh.append(el("h2", "", "Estados anteriores del día"), el("p", "hint", "El teléfono guarda las últimas 30 versiones del estado del día. Elegir una no cambia la hoja: solo regresa la app a ese momento (después revisa con Revisar bitácora)."));
    const list = h.map(o => { try { return { t: o.t, d: JSON.parse(o.json) }; } catch (e) { return null; } }).filter(o => o && o.d && o.d.stage);
    if (!list.length) sh.appendChild(el("p", "hint", "Todavía no hay versiones guardadas."));
    list.forEach(o => {
      const b = el("button", "rec"); const t = el("span", "t");
      t.append(el("b", "", new Date(o.t).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " · " + (label[o.d.stage] || o.d.stage)),
        el("span", "", fechaCorta(o.d.date) + " · " + (o.d.done || []).length + " registros" + (o.d.row ? " · tramo abierto en fila " + o.d.row : "")));
      b.appendChild(t);
      b.onclick = () => { day = o.d; day.stopsDone = day.stopsDone || {}; day.done = day.done || []; day.photos = day.photos || {}; persist(); closeModal(); render(); loadSheet(); banner("ok", "Se recuperó el estado de las " + hm(o.t), "Día " + (label[day.stage] || day.stage) + ".", null, "hist"); };
      sh.appendChild(b);
    });
    const no = el("button", "ghost", "Cerrar"); no.onclick = closeModal; sh.appendChild(no);
  }, "hist");
};
$("btnReport").onclick = () => openReport();

// ---------- reabrir el día ----------
// Si el día se cerró (o se marcó como descanso) por error, se puede reabrir el mismo día.
const canReopen = () => (day.stage === "closed" || day.stage === "rest") && day.date === today();
function openReopen() {
  if (!canReopen()) return;
  if (day.stage === "rest") {
    openModal(sh => {
      sh.append(el("h2", "", "Quitar el día de descanso"), el("p", "hint", "Se borra la fila de “DÍA DE DESCANSO” de hoy" + (day.row ? " (fila " + day.row + ")" : "") + " y podrás iniciar el día normalmente."));
      const err = el("div", "err"); err.hidden = true;
      const yes = el("button", "warnbtn", "Sí, quitar el descanso"), no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
      yes.onclick = async () => {
        yes.disabled = true; yes.textContent = "Quitando…";
        if (day.row && !isTmp(day.row)) { const r = await call("delete", { row: day.row }); if (!r.ok) { failMsg(err, r.error); yes.disabled = false; yes.textContent = "Reintentar"; return; } }
        closeModal(); day = freshDay(); persist(); render(); loadSheet();
        banner("ok", "Se quitó el día de descanso", "Ya puedes iniciar el día con Inicio de día.", null, "reopen");
      };
      const r = el("div", "actions"); r.append(yes, no); sh.append(err, r);
    }, "reopen");
    return;
  }
  const ld = day.done[day.done.length - 1];
  const kmEnd = day.kmEnd ?? (ld ? num(ld.entry.kmFin) : null);
  openModal(sh => {
    sh.append(el("h2", "", "Reabrir el día"), el("p", "hint", "El día se cerró a las " + (day.endedAt ? hm(day.endedAt) : "—") + (kmEnd !== null ? " con km " + fmt(kmEnd) : "") + ". Elige cómo seguir; el recorrido vuelve a grabarse."));
    const err = el("div", "err"); err.hidden = true;
    const busy = b => { [o1, o2].forEach(x => { if (x) x.disabled = true; }); b.textContent = "Reabriendo…"; };
    let o1 = null;
    if (ld && !isTmp(ld.row)) {
      o1 = el("button", "primary big", "Deshacer el cierre");
      sh.append(o1, el("p", "hint", "El último registro (fila " + ld.row + ": " + (ld.de || "—") + " → " + (ld.a || "—") + ") vuelve a quedar abierto: se borran su km final, su destino y su asunto, y sigues ese mismo tramo. Úsalo si cerraste antes de llegar."));
      o1.onclick = async () => {
        busy(o1);
        const e = Object.assign({}, ld.entry, { kmFin: "", a: "", aC: "", asunto: /regreso a domicilio/i.test(ld.entry.asunto || "") ? "" : (ld.entry.asunto || "") });
        const r = await call("save", { row: ld.row, entry: e });
        if (!r.ok) { failMsg(err, r.error); o1.disabled = o2.disabled = false; o1.textContent = "Reintentar"; return; }
        day.done.pop();
        Object.keys(day.stopsDone).forEach(k => { if (day.stopsDone[k].row === ld.row) { day.stopsDone[k] = { row: null, reopened: true }; day.homeAsked = +k; } });
        day.entry = e; day.row = ld.row;
        reopened();
      };
    }
    const o2 = el("button", o1 ? "ghost big" : "primary big", "Seguir con un tramo nuevo");
    sh.append(o2, el("p", "hint", "Los registros se quedan como están y empieza un tramo nuevo desde " + (ld ? (ld.a || "el último destino") : "el último registro") + (kmEnd !== null ? " (km " + fmt(kmEnd) + ")" : "") + ". Úsalo si sí llegaste ahí y vas a salir otra vez."));
    o2.onclick = () => {
      busy(o2);
      day.row = null; day.tramoStart = Date.now();
      day.entry = { fTras: day.date, kmIni: kmEnd !== null ? String(kmEnd) : "", de: ld ? ld.a : "", deC: ld ? (ld.entry.aC || "") : "", asunto: "" };
      reopened(ld && /regreso a domicilio/i.test(ld.entry.asunto || "") && !isTmp(ld.row) ? ld : null);
    };
    const no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
    const r = el("div", "actions"); r.appendChild(no); sh.append(err, r);
  }, "reopen");
}
async function reopened(fixLast) {
  day.stage = "running"; day.kmEnd = null; day.endedAt = null; day.kml = null;
  persist(); closeModal(); render();
  await startTracking();
  banner("ok", "Día reabierto", "El recorrido se está grabando otra vez" + (day.row ? " y el tramo de la fila " + day.row + " quedó abierto." : ". El tramo nuevo sale de " + (day.entry.de || "tu último destino") + ".") + " Ciérralo con Fin de día al llegar a casa.",
    fixLast ? [{ label: "Cambiar el asunto “Regreso a domicilio” de la fila " + fixLast.row, cls: "primary", run: () => { const x = (sheet.rows || []).find(y => y.r === fixLast.row); if (x) editRow(x); } }] : null, "reopen");
  loadSheet();
}
$("actReopen").onclick = () => openReopen();

