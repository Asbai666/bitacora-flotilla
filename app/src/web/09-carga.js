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
function cargaRowOptions(date) {
  const opts = [];
  const isToday = date === day.date && day.stage === "running";
  if (isToday) opts.push({ v: "cur", t: "Tramo en curso" + (day.row ? " (fila " + day.row + ")" : "") + " · desde " + (day.entry.de || "inicio") });
  (sheet.rows || []).filter(x => x.fTras === date && !/DESCANSO/i.test(x.asunto) && (!isToday || x.r !== day.row)).slice().reverse()
    .forEach(x => opts.push({ v: String(x.r), t: "Fila " + x.r + " · " + (x.de || "—") + " → " + (x.a || "abierto") + (x.importe ? " · ya tiene carga" : "") }));
  opts.push({ v: "new", t: "Fila nueva solo para la carga" });
  return opts;
}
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
    const lr = el("label", "", "Guardar en el registro"); const sel = el("select"); sel.id = "c_row"; sel.onchange = saveCargaForm; lr.appendChild(sel);
    const err = el("div", "err"); err.hidden = true;
    const ok = el("button", "primary big", "Guardar carga y evidencias"); const no = el("button", "ghost", "Cerrar"); no.onclick = closeModal;
    const clear = el("button", "ghost", "Limpiar"); clear.onclick = () => { save(CKEY, {}); ["ticket", "ticketCar", "odoCarga", "extra"].forEach(k => { delete day.photos[k]; A.clearPhoto(k); }); persist(); openCarga(); };
    sh.append(g1, g2, g3, lr, err, ok);
    const act = el("div", "actions"); act.append(clear, no); sh.appendChild(act);
    function fillRows() {
      const d = $("c_fecha").value || today(); const prev = sel.value || saved.c_row;
      sel.textContent = ""; const opts = cargaRowOptions(d);
      opts.forEach(o => { const op = el("option", "", o.t); op.value = o.v; sel.appendChild(op); });
      if (prev && /^\d+$/.test(prev) && !opts.some(o => o.v === prev)) { const op = el("option", "", "Fila " + prev + " · parada recién guardada"); op.value = prev; sel.insertBefore(op, sel.firstChild); }
      if (opts.some(o => o.v === prev) || (prev && /^\d+$/.test(prev))) sel.value = prev;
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
        const r = await call("carga", { row, date: v("c_fecha"), carga, photoSlots: slots });
        if (!r.ok) throw new Error(r.error || "Error al guardar la carga");
        markUploaded(slots);
        CARGA_SLOTS.forEach(x => { delete day.photos[x.slot]; A.clearPhoto(x.slot); });
        save(CKEY, {}); persist(); closeModal(); loadSheet();
        banner("ok", "Carga guardada " + enFila(r.row), money(num(carga.importe)) + " · " + fmt(num(carga.litros), 3) + " L · folio " + (carga.folio || "—") + (r.evidenceTab ? ". Fotos y datos en la pestaña " + r.evidenceTab + "." : "."), null, "ok");
      } catch (e) { err.textContent = e.message; err.hidden = false; ok.disabled = false; ok.textContent = "Reintentar"; }
    };
  });
  ["ticket", "ticketCar", "odoCarga", "extra"].forEach(drawShot);
  updatePump();
}
$("btnCargaReg").onclick = () => { if (!cfg.scriptUrl) { banner("bad", "Primero conecta tu hoja", ""); return; } openCarga(); };

