// ---------- carga de combustible ----------
// Fotos: ticket de bomba, voucher de cobro, odómetro y una adicional. Del ticket se leen folio, fecha y hora,
// importe y litros. Se guarda en la fila del traslado que corresponde y en la pestaña de Evidencia que le toca.
// recuadros de la pestaña de Evidencia: voucher → TICKET CAR, ticket → TICKET BOMBA, odómetro → ODÓMETRO, adicional → RESPALDO
const CARGA_SLOTS = [{ slot: "ticket", box: "ticketBomba" }, { slot: "ticketCar", box: "ticketCar" }, { slot: "odoCarga", box: "odometro" }, { slot: "extra", box: "respaldo" }];
const CKEY = "bitacora-carga";
const CF = ["c_folio", "c_fecha", "c_hora", "c_importe", "c_litros", "c_factura", "c_km"];
function updatePump() {
  if (!$("c_importe")) return;
  const imp = num($("c_importe").value), lit = num($("c_litros").value);
  $("c_pImp").textContent = (imp || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $("c_pLit").textContent = (lit || 0).toLocaleString("es-MX", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  $("c_pPre").textContent = imp && lit ? (imp / lit).toFixed(2) : "—";
}
function saveCargaForm() { const o = {}; CF.forEach(k => { if ($(k)) o[k] = $(k).value; }); if ($("c_row")) o.c_row = $("c_row").value; save(CKEY, o); updatePump(); }
// Fila sugerida para una carga de cualquier día: la parada en la gasolinería de ese día, si no la primera
// fila de recorrido sin carga. Una carga de un día pasado se guarda en una fila de ese día, nunca al final.
function cargaSuggest(date) {
  const rs = (sheet.rows || []).filter(x => x.fTras === date && !isNoMoveRow(x) && !(+x.importe > 0)).sort((a, b) => a.r - b.r);
  return rs.find(x => /gasolin/i.test((x.asunto || "") + " " + (x.a || ""))) || rs.find(x => num(x.kmFin) !== null && num(x.kmFin) > num(x.kmIni)) || rs[0] || null;
}
function cargaRowOptions(date) {
  const opts = [];
  const isToday = date === day.date && day.stage === "running";
  const sug = cargaSuggest(date);
  if (sug && !(isToday && sug.r === day.row)) opts.push({ v: String(sug.r), t: "Fila " + sug.r + " · " + (sug.de || "—") + " → " + (sug.a || "abierto") + " (sugerida)" });
  if (isToday) opts.push({ v: "cur", t: "Tramo en curso" + (day.row ? " (fila " + day.row + ")" : "") + " · desde " + (day.entry.de || "inicio") });
  (sheet.rows || []).filter(x => x.fTras === date && !isNoMoveRow(x) && (!isToday || x.r !== day.row) && (!sug || x.r !== sug.r)).slice().reverse()
    .forEach(x => opts.push({ v: String(x.r), t: "Fila " + x.r + " · " + (x.de || "—") + " → " + (x.a || "abierto") + (+x.importe > 0 ? " · ya tiene carga" : "") }));
  if (date >= today()) opts.push({ v: "new", t: "Fila nueva solo para la carga" });
  return opts;
}
// cargas registradas con fecha posterior: su evidencia se recorre una pestaña (servicio v12)
const laterCargas = date => (sheet.rows || []).filter(x => +x.importe > 0 && (x.fCarga || x.fTras) > date);
function openCarga() {
  const saved = load(CKEY, {});
  openModal(sh => {
    sh.append(el("h2", "", "Carga de combustible"), el("p", "hint", "Toma o sube la foto del ticket de bomba: la app lee folio, fecha y hora, importe y litros. Las fotos van a la pestaña de Evidencia que le toca a esta carga."));
    const pump = el("div", "pump");
    [["Importe $", "c_pImp", ""], ["Litros", "c_pLit", ""], ["Precio / L", "c_pPre", " s"]].forEach(([k, id, c]) => { const r = el("div", "r"); const v = el("span", "v" + c, "0"); v.id = id; r.append(el("span", "k", k), v); pump.appendChild(r); });
    sh.appendChild(pump);
    ["ticket", "ticketCar", "odoCarga", "extra"].forEach(k => { const d = el("div"); d.id = "shot-" + k; sh.appendChild(d); });
    const mk = (id, label, type, cls, ph) => { const l = el("label", "", label); const i = el("input", cls || ""); i.id = id; i.type = type || "text"; if (ph) i.placeholder = ph; if (type === "number") i.step = "any"; i.value = saved[id] ?? ""; bindInput(i, () => { saveCargaForm(); if (id === "c_fecha") fillRows(); }); l.appendChild(i); return l; };
    const g1 = el("div", "grid"); g1.append(mk("c_folio", "Folio / # ticket"), mk("c_fecha", "Fecha", "date"), mk("c_hora", "Hora", "time"));
    const g2 = el("div", "grid"); g2.append(mk("c_importe", "Importe ($)", "number", "num"), mk("c_litros", "Litros", "number", "num"));
    const g3 = el("div", "grid"); g3.append(mk("c_km", "Odómetro (km)", "number", "num"), mk("c_factura", "No. factura (opcional)"));
    const lr = el("label", "", "Guardar en el registro del día de la carga"); const sel = el("select"); sel.id = "c_row"; sel.onchange = saveCargaForm; lr.appendChild(sel);
    const dayNote = el("div", "note fuel"); dayNote.hidden = true;
    const err = el("div", "err"); err.hidden = true;
    const ok = el("button", "primary big", "Guardar carga y evidencias"); const no = el("button", "ghost", "Cerrar"); no.onclick = closeModal;
    const clear = el("button", "ghost", "Limpiar"); clear.onclick = () => { save(CKEY, {}); ["ticket", "ticketCar", "odoCarga", "extra"].forEach(k => { delete day.photos[k]; A.clearPhoto(k); }); persist(); openCarga(); };
    sh.append(g1, g2, g3, lr, dayNote, err, ok);
    const act = el("div", "actions"); act.append(clear, no); sh.appendChild(act);
    function fillRows() {
      const d = $("c_fecha").value || today(); const prev = sel.value || saved.c_row;
      sel.textContent = ""; const opts = cargaRowOptions(d);
      opts.forEach(o => { const op = el("option", "", o.t); op.value = o.v; sel.appendChild(op); });
      // una parada recién guardada que la hoja todavía no muestra (solo si no es una fila conocida de otro día)
      if (prev && /^\d+$/.test(prev) && !opts.some(o => o.v === prev) && !(sheet.rows || []).some(x => String(x.r) === prev)) { const op = el("option", "", "Fila " + prev + " · parada recién guardada"); op.value = prev; sel.insertBefore(op, sel.firstChild); }
      if (opts.some(o => o.v === prev) || [...sel.options].some(o => o.value === prev)) sel.value = prev;
      if (!prev || !opts.some(o => o.v === prev)) sel.selectedIndex = 0;
      // un día pasado sin recorrido en la bitácora: primero se captura ese día
      dayNote.textContent = ""; dayNote.hidden = opts.length > 0;
      lr.hidden = !opts.length; ok.disabled = !opts.length;
      if (!opts.length) {
        dayNote.appendChild(el("div", "", "El " + fechaLarga(d) + " no tiene recorrido en la bitácora. Una carga va en el registro del día en que ocurrió: captura primero el recorrido de ese día."));
        const b = el("button", "primary small", "Capturar el recorrido del " + fechaCorta(d)); b.onclick = () => { saveCargaForm(); closeModal(); openDayEditor(d); }; dayNote.appendChild(b);
      } else if (laterCargas(d).length) {
        dayNote.hidden = false; dayNote.appendChild(el("div", "", "Hay " + laterCargas(d).length + (laterCargas(d).length === 1 ? " carga posterior" : " cargas posteriores") + " ya registradas: sus pestañas de evidencia se recorren una para que esta quede en su lugar por fecha."));
      }
    }
    if (!$("c_fecha").value) $("c_fecha").value = today();
    fillRows();
    ok.onclick = async () => {
      const v = id => $(id).value.trim();
      const miss = [];
      if (!v("c_fecha")) miss.push(["c_fecha", "fecha"]);
      if (!(num(v("c_importe")) > 0)) miss.push(["c_importe", "importe"]);
      if (!(num(v("c_litros")) > 0)) miss.push(["c_litros", "litros"]);
      miss.forEach(([id]) => $(id).classList.add("bad"));
      if (miss.length) { err.textContent = "Falta: " + miss.map(m => m[1]).join(", ") + "."; err.hidden = false; return; }
      if (!day.photos.ticket || !day.photos.ticket.preview) { if (!ok.dataset.armed) { ok.dataset.armed = "1"; ok.textContent = "Guardar sin foto del ticket"; err.textContent = "Falta la foto del ticket de bomba para la evidencia."; err.hidden = false; return; } }
      ok.disabled = true; ok.textContent = "Subiendo fotos y guardando…"; err.hidden = true;
      try {
        let row = null; const choice = sel.value;
        if (choice === "cur") { if (!day.row) await saveRow([]); row = day.row; }
        else if (choice !== "new") row = Number(choice);
        const carga = { folio: v("c_folio"), fCarga: v("c_fecha"), hora: v("c_hora"), importe: v("c_importe"), litros: v("c_litros"), factura: v("c_factura"), km: v("c_km") };
        const slots = slotsToSend(CARGA_SLOTS);
        // carga anterior a otras ya registradas: el servicio debe ser v12 para recorrer las pestañas de evidencia;
        // con uno anterior se guarda la carga en su fila de la bitácora sin tocar la evidencia de las demás
        if (row && laterCargas(carga.fCarga).length && !(+x0(row).importe > 0)) {
          const pv = await rawCall("ping", {});
          if (!(pv.ok && pv.version >= 12)) {
            const x = x0(row);
            const r0 = await call("save", { row, entry: Object.assign(rowEntry(x), { factura: carga.factura, fCarga: carga.fCarga, importe: carga.importe, litros: carga.litros, ticket: carga.folio }), keepCarga: true });
            if (!r0.ok) throw new Error(r0.error);
            save(CKEY, {}); closeModal(); loadSheet();
            banner("alert", "Carga guardada en la fila " + row + " de la bitácora", "Sus fotos no se pasaron a una pestaña de Evidencia para no encimarse con la evidencia de las cargas posteriores; eso lo hace el servicio de Google versión 12.", null, "ok");
            return;
          }
        }
        const r = await call("carga", { row, date: v("c_fecha"), carga, photoSlots: slots });
        if (!r.ok) throw new Error(r.error || "Error al guardar la carga");
        markUploaded(slots);
        CARGA_SLOTS.forEach(x => { delete day.photos[x.slot]; A.clearPhoto(x.slot); });
        save(CKEY, {}); persist(); closeModal(); loadSheet();
        if (r.queued) { banner("alert", "Carga guardada en el teléfono, todavía no en la hoja", "Se sube sola al volver la señal (verás \"registros por subir\"). Si falla, queda en el aviso para reintentarla.", null, "ok"); return; }
        banner("ok", "Carga guardada " + enFila(r.row), money(num(carga.importe)) + " · " + fmt(num(carga.litros), 3) + " L · folio " + (carga.folio || "—") + (r.evidenceTab ? ". Fotos y datos en la pestaña " + r.evidenceTab + "." : "."), null, "ok");
      } catch (e) { err.textContent = e.message; err.hidden = false; ok.disabled = false; ok.textContent = "Reintentar"; }
    };
  });
  ["ticket", "ticketCar", "odoCarga", "extra"].forEach(drawShot);
  updatePump();
}
const x0 = r => (sheet.rows || []).find(x => x.r === r) || {};
$("btnCargaReg").onclick = () => { if (!cfg.scriptUrl) { banner("bad", "Primero conecta tu hoja", ""); return; } openCarga(); };

