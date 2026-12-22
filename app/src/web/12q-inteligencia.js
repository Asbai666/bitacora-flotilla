// ---------- inteligencia: aprende de tu bitácora y la revisa sola ----------
// Aprende de los registros que ya confirmaste:
//  · qué asunto usas en cada lugar (y con qué seguridad),
//  · cuántos km hay por carretera entre tus lugares (y la relación km reales / línea recta),
//  · qué tipo de día haces cada día de la semana (trabajo, oficina o descanso).
// Con eso escribe las paradas, propone km al capturar a mano y hace una revisión diaria y otra semanal:
// corrige sola lo que es seguro (asuntos que siempre usas en ese lugar, coordenadas, días sin movimiento
// claros, días que el GPS grabó completos) y deja en Pendientes lo que necesita tu decisión.
const iaOn = () => localStorage.getItem("bitacora-ia-auto") !== "false";   // correcciones automáticas encendidas (por defecto sí)
const IAKEY = "bitacora-ia", IALOG = "bitacora-ia-log", IAREV = "bitacora-ia-revision";
const grid = c => c ? (Math.round(c.lat / 0.003) + ":" + Math.round(c.lon / 0.003)) : "";
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

let _model = null, _modelFor = null;
function iaModel() {
  if (_modelFor === sheet.rows && _model) return _model;
  const rows = (sheet.rows || []).filter(x => x.fTras).slice().sort((a, b) => a.fTras < b.fTras ? -1 : a.fTras > b.fTras ? 1 : a.r - b.r);
  const pairs = {}, ratios = [], week = {};
  const H = home();
  rows.forEach(x => {
    const ki = num(x.kmIni), kf = num(x.kmFin), de = parseC(x.deC) || (isHomeText(x.de) && H ? H : null), a = parseC(x.aC) || (isHomeText(x.a) && H ? H : null);
    if (ki === null || kf === null || kf < ki || !de || !a || /AJUSTE/i.test(x.asunto || "")) return;
    const km = kf - ki, k = grid(de) + ">" + grid(a);
    if (km > 0) { (pairs[k] = pairs[k] || []).push(km); const m = metersBetween(de, a) / 1000; if (m > 0.8 && km < 200) ratios.push(km / m); }
  });
  // tipo de día por día de la semana
  const byDay = {}; rows.forEach(x => { (byDay[x.fTras] = byDay[x.fTras] || []).push(x); });
  Object.keys(byDay).forEach(d => {
    const [y, m, dd] = d.split("-").map(Number), w = new Date(y, m - 1, dd).getDay();
    const k = noMoveKind(byDay[d]) || "trabajo";
    week[w] = week[w] || {}; week[w][k] = (week[w][k] || 0) + 1;
  });
  // lo aprendido en otros meses se guarda en el teléfono y se suma
  const saved = load(IAKEY, { pairs: {}, week: {} });
  Object.keys(saved.pairs || {}).forEach(k => { pairs[k] = (pairs[k] || []).concat(saved.pairs[k]).slice(-12); });
  Object.keys(saved.week || {}).forEach(w => { Object.keys(saved.week[w]).forEach(t => { week[w] = week[w] || {}; week[w][t] = Math.max(week[w][t] || 0, saved.week[w][t]); }); });
  save(IAKEY, { pairs: Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, v.slice(-12)])), week, at: Date.now() });
  _model = { pairs, ratio: median(ratios) || 1.3, week }; _modelFor = sheet.rows;
  return _model;
}
// km por carretera entre dos puntos: lo aprendido para ese par de lugares, o línea recta × la relación aprendida
function iaKm(a, b) {
  if (!a || !b) return null;
  const M = iaModel(), k = M.pairs[grid(a) + ">" + grid(b)] || M.pairs[grid(b) + ">" + grid(a)];
  return k && k.length ? median(k) : Math.round(metersBetween(a, b) / 1000 * M.ratio * 10) / 10;
}
// asunto de un lugar con su seguridad (veces y proporción)
function iaAsunto(c) {
  if (!c) return null;
  const r = cfg.stopRadius || 150, cnt = {};
  (sheet.rows || []).forEach(x => {
    const p = parseC(x.aC), t = String(x.asunto || "").trim();
    if (!p || !t || /^(AJUSTE|DÍA DE DESCANSO|Regreso a domicilio)/i.test(t) || metersBetween(p, c) > r) return;
    cnt[t] = (cnt[t] || 0) + 1;
  });
  const kp = load(PKEY, []).find(p => metersBetween(p, c) <= r);
  if (kp && kp.asunto) cnt[kp.asunto] = (cnt[kp.asunto] || 0) + (kp.n || 1);
  const tot = Object.values(cnt).reduce((s, v) => s + v, 0); if (!tot) return null;
  const best = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  return { asunto: best, n: cnt[best], share: cnt[best] / tot, sure: cnt[best] >= 2 && cnt[best] / tot >= 0.6 };
}
// tipo de día sin vehículo que sueles tener ese día de la semana
function iaWeekday(iso) {
  const [y, m, d] = iso.split("-").map(Number), w = iaModel().week[new Date(y, m - 1, d).getDay()] || {};
  const tot = Object.values(w).reduce((s, v) => s + v, 0), best = Object.keys(w).sort((a, b) => w[b] - w[a])[0];
  return best && tot ? { kind: best, n: w[best], share: w[best] / tot, sure: w[best] >= 3 && w[best] / tot >= 0.7 } : null;
}

window.__iaKm = (a, b) => iaKm(a, b);   // para las pruebas automáticas

// ---------- registro de lo que la app corrigió sola ----------
function iaLog(text, date) { const l = load(IALOG, []); l.unshift({ t: Date.now(), date, text }); save(IALOG, l.slice(0, 60)); }

// ---------- revisión (diaria y semanal) ----------
// Recorre los días desde `from` hasta ayer. Lo seguro lo hace sola; el resto queda como pendiente.
let reviewing = false;
async function iaReview(kind, from, opts) {
  if (reviewing || !sheet.loaded || !cfg.scriptUrl || queue.length) return null;
  if (!iaOn() && !(opts && opts.manual)) return null;
  reviewing = true;
  const done = [], pend = [];
  try {
    // cargas y registros que están en el teléfono y no han llegado a la hoja
    unsent().forEach(u => pend.push((u.action === "carga" ? "Carga de gasolina" + (u.carga ? " del " + (u.carga.fCarga || "").split("-").reverse().join("/") + " (" + money(num(u.carga.importe)) + ", " + fmt(num(u.carga.litros), 2) + " L)" : "") : "Registro" + (u.date ? " del " + String(u.date).split("-").reverse().join("/") : "")) + (u.kind === "cola" ? ": está en el teléfono esperando señal para subir" : ": no se guardó en la hoja (" + u.error + "); reintenta desde el aviso de registros")));
    try { const c = load(CKEY, {}); if (c.c_importe || c.c_litros || c.c_folio) pend.push("Carga de gasolina capturada a medias en el teléfono (sin enviar)" + (c.c_fecha ? " del " + c.c_fecha.split("-").reverse().join("/") : "") + ": ábrela en Carga y toca Guardar"); } catch (e) {}
    // 0) revisión y cuadre en la hoja misma (servicio v14): lo editado a mano también se cuadra
    const sv = await rawCall("review", { apply: true });
    if (sv.ok) {
      (sv.fixes || []).forEach(x => { done.push(x); iaLog(x, ""); });
      (sv.issues || []).filter(x => !/sin asunto|faltan .* km sin registrar|sin registro \(ni/i.test(x)).forEach(x => pend.push(x));
      if ((sv.fixes || []).length) await loadSheet();
    }
    const yday = dloc(Date.now() - 864e5);
    const items = backlog().filter(o => o.date >= from && o.date <= yday);
    for (const o of items) {
      // 1) día con recorrido grabado por el teléfono o en la Cronología: se arma solo si todos los asuntos son seguros
      if (o.kind === "missing" && (o.gps || o.tl)) {
        const plan = dayLegs(o.date, o);
        const legs = plan.legs; let ok = legs.length > 0 && plan.kmIni !== null;
        for (const l of legs) if (!l.home && !l.a && l.lat !== undefined) { const g = await nat("geocode", l.lat, l.lon); if (g && g.address) l.a = g.address; }
        legs.forEach(l => { if (!l.home) { const s = iaAsunto(parseC(l.aC)); if (s && s.sure) l.asunto = s.asunto; else ok = false; if (!l.a) ok = false; } });
        if (ok && legs.every(l => l.km !== null && l.km !== undefined)) {
          let prev = plan.kmIni, de = plan.de, deC = plan.deC; const entries = [];
          legs.forEach(l => { entries.push({ kmIni: String(prev), kmFin: String(l.km), asunto: l.home ? "Regreso a domicilio" : l.asunto, de, deC, a: l.home ? homeLabel() : l.a, aC: l.aC }); prev = l.km; de = entries[entries.length - 1].a; deC = l.aC; });
          if (entries.every((e, i) => num(e.kmFin) >= num(e.kmIni))) {
            const r = await saveDayCompat({ date: o.date, replace: false, entries });
            if (r.ok) { done.push(fechaDia(o.date) + ": recorrido armado con " + (o.gps ? "el GPS" : "la Cronología") + " (" + entries.length + " filas, " + fmt(prev - plan.kmIni) + " km)"); iaLog("Recorrido armado automáticamente (" + entries.length + " filas)", o.date); continue; }
          }
        }
        pend.push(fechaDia(o.date) + ": recorrido listo para revisar (faltan asuntos)"); continue;
      }
      // 2) día sin movimiento claro (el odómetro no cambió y nada se grabó): descanso u oficina
      if (o.kind === "missing" && o.gap === 0) {
        const wd = iaWeekday(o.date), kind = !isWorkday(o.date) ? "rest" : wd && wd.sure && wd.kind !== "trabajo" ? wd.kind : null;
        if (kind) {
          const r = await saveDayCompat({ date: o.date, replace: false, entries: [noMoveEntry(kind === "oficina" ? "oficina" : "rest", String(o.prevEnd))] });
          if (r.ok) { done.push(fechaDia(o.date) + ": " + (kind === "oficina" ? "apoyo en oficina" : "descanso") + " (el vehículo no se movió)"); iaLog(kind === "oficina" ? "Marcado como apoyo en oficina" : "Marcado como descanso", o.date); continue; }
        }
        pend.push(fechaDia(o.date) + ": sin movimiento, ¿descanso u oficina?"); continue;
      }
      pend.push(fechaDia(o.date) + ": " + (o.kind === "open" ? "quedó abierto" : "sin registro") + (o.gap > 0 ? " · " + fmt(o.gap) + " km por capturar" : ""));
    }
    if (done.length) await loadSheet();
    // 3) asuntos vacíos en lugares donde siempre usas el mismo asunto
    const fill = [];
    (sheet.rows || []).filter(x => x.fTras >= from && x.fTras <= yday && x.kmFin !== "" && !String(x.asunto || "").trim()).forEach(x => {
      const s = iaAsunto(parseC(x.aC)); if (s && s.sure) fill.push({ x, asunto: s.asunto });
    });
    // 4) coordenadas faltantes del domicilio o de lugares conocidos
    const H = home();
    (sheet.rows || []).filter(x => x.fTras >= from && x.fTras <= yday && !isRestRow(x)).forEach(x => {
      const ch = {};
      if (!x.deC && x.de && (isHomeText(x.de) && H)) ch.deC = homeCoords();
      if (!x.aC && x.a && (isHomeText(x.a) && H)) ch.aC = homeCoords();
      if (Object.keys(ch).length) { const f = fill.find(y => y.x === x); if (f) Object.assign(f, ch); else fill.push(Object.assign({ x }, ch)); }
    });
    if (fill.length) {
      try {
        await saveRows(fill.map(f => ({ row: f.x.r, entry: Object.assign(rowEntry(f.x), f.asunto ? { asunto: f.asunto } : {}, f.deC ? { deC: f.deC } : {}, f.aC ? { aC: f.aC } : {}) })));
        const nA = fill.filter(f => f.asunto).length, nC = fill.length - nA;
        if (nA) done.push(nA + (nA === 1 ? " asunto completado" : " asuntos completados") + " con el que siempre usas en ese lugar");
        if (nC) done.push(nC + (nC === 1 ? " fila con coordenadas completadas" : " filas con coordenadas completadas"));
        fill.forEach(f => iaLog(f.asunto ? "Asunto “" + f.asunto + "” en la fila " + f.x.r : "Coordenadas del domicilio en la fila " + f.x.r, f.x.fTras));
        await loadSheet();
      } catch (e) { pend.push("No se pudieron completar asuntos: " + e.message); }
    }
    // 5) lo que la revisión de la bitácora sigue marcando como error
    audit(sheet.rows || []).filter(i => i.kind === "bad" && i.x.fTras >= from).forEach(i => pend.push(fechaCorta(i.x.fTras) + ": " + i.title));
  } finally { reviewing = false; }
  const res = { kind, from, at: Date.now(), done, pend };
  const st = load(IAREV, {}); st[kind] = res; save(IAREV, st);
  renderPendientes();
  return res;
}
function reviewBanner(res, title) {
  if (!res || (!res.done.length && !res.pend.length)) return;
  banner(res.pend.length ? "alert" : "ok", title, (res.done.length ? "La app corrigió: " + res.done.join("; ") + ". " : "") + (res.pend.length ? "Falta tu decisión en " + res.pend.length + (res.pend.length === 1 ? " punto." : " puntos.") : "Todo cuadra."),
    res.pend.length ? [{ label: "Ver pendientes", cls: "primary", run: () => showTab("pen") }, { label: "Después" }] : null, "ia-" + res.kind);
}
// semana anterior: lunes a domingo
const mondayOf = iso => { const [y, m, d] = iso.split("-").map(Number), dt = new Date(y, m - 1, d); dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7)); return dloc(dt.getTime()); };
function weekSummary(from, to) {
  const rows = (sheet.rows || []).filter(x => x.fTras >= from && x.fTras <= to);
  const days = {}; rows.forEach(x => { (days[x.fTras] = days[x.fTras] || []).push(x); });
  let km = 0, trab = 0, ofi = 0, desc = 0, lit = 0, imp = 0;
  Object.values(days).forEach(rs => { const k = noMoveKind(rs); if (k === "oficina") ofi++; else if (k) desc++; else trab++; });
  rows.forEach(x => { const a = num(x.kmIni), b = num(x.kmFin); if (a !== null && b !== null && b >= a) km += b - a; if (+x.litros > 0) { lit += +x.litros; imp += +x.importe || 0; } });
  return { km, trab, ofi, desc, lit, imp, rend: lit ? km / lit : null };
}
// se lanza al leer la hoja: diaria una vez al día (desde el último día revisado), semanal el primer día de la semana
async function iaAuto() {
  const st = load(IAREV, {}), t = today();
  if (!st.diaria || dloc(st.diaria.at) !== t) {
    const from = st.diaria ? dloc(st.diaria.at - 864e5) : dloc(Date.now() - 7 * 864e5);
    reviewBanner(await iaReview("diaria", from), "Revisión diaria de la bitácora");
  }
  const mon = mondayOf(t), prevMon = dloc(new Date(mon + "T12:00").getTime() - 7 * 864e5);
  if (!st.semanal || st.semanal.from !== prevMon) {
    const res = await iaReview("semanal", prevMon);
    if (res) {
      const s = weekSummary(prevMon, dloc(new Date(mon + "T12:00").getTime() - 864e5));
      res.resumen = s; const st2 = load(IAREV, {}); st2.semanal = res; save(IAREV, st2);
      banner(res.pend.length ? "alert" : "ok", "Revisión semanal (" + fechaCorta(prevMon) + " al " + fechaCorta(dloc(new Date(mon + "T12:00").getTime() - 864e5)) + ")",
        fmt(s.km) + " km · " + s.trab + " días de recorrido · " + s.ofi + " de oficina · " + s.desc + " de descanso" + (s.lit ? " · " + fmt(s.lit, 1) + " L, " + money(s.imp) : "") + ". " +
        (res.done.length ? "Corregido: " + res.done.join("; ") + ". " : "") + (res.pend.length ? "Pendiente: " + res.pend.length + "." : "Todo cuadra."),
        [{ label: "Ver pendientes", cls: "primary", run: () => showTab("pen") }, { label: "Enviar por WhatsApp", run: () => shareSummary("*Bitácora · semana del " + fechaCorta(prevMon) + "*\n" + fmt(s.km) + " km · " + s.trab + " días de recorrido · " + s.ofi + " oficina · " + s.desc + " descanso" + (s.lit ? "\nCombustible: " + fmt(s.lit, 1) + " L · " + money(s.imp) + (s.rend ? " · " + fmt(s.rend, 1) + " km/L" : "") : "")) }], "ia-semanal");
    }
  }
}

// tarjeta en Pendientes: estado de las revisiones, lo que la app corrigió y botones manuales
function renderIA() {
  const box = $("iaCard"); if (!box) return;
  const st = load(IAREV, {}), log = load(IALOG, []), auto = iaOn();
  box.textContent = "";
  const h = el("div", "sechead"); h.append(el("h3", "", "Revisión automática"), el("span", "badge " + (auto ? "ok" : ""), auto ? "activa" : "apagada")); box.appendChild(h);
  const line = (k, t) => { const r = st[k]; box.appendChild(el("div", "hint", t + ": " + (r ? new Date(r.at).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " · " + r.done.length + " corregido" + (r.done.length === 1 ? "" : "s") + ", " + r.pend.length + " pendiente" + (r.pend.length === 1 ? "" : "s") : "todavía no"))); };
  line("diaria", "Diaria"); line("semanal", "Semanal");
  if (st.semanal && st.semanal.resumen) { const s = st.semanal.resumen; box.appendChild(el("div", "hint", "Semana pasada: " + fmt(s.km) + " km · " + s.trab + " recorrido · " + s.ofi + " oficina · " + s.desc + " descanso" + (s.rend ? " · " + fmt(s.rend, 1) + " km/L" : ""))); }
  if (log.length) {
    const d = el("details"); d.appendChild(el("summary", "", "Lo que la app corrigió sola (" + log.length + ")"));
    log.slice(0, 20).forEach(x => d.appendChild(el("div", "hint", fechaCorta(x.date || dloc(x.t)) + " · " + x.text)));
    box.appendChild(d);
  }
  const a = el("div", "actions");
  const b1 = el("button", "primary small", "Revisar ahora"); b1.onclick = async () => { b1.disabled = true; b1.textContent = "Revisando…"; const r = await iaReview("diaria", dloc(Date.now() - 31 * 864e5), { manual: true }); b1.disabled = false; b1.textContent = "Revisar ahora"; reviewBanner(r || { done: [], pend: [] }, "Revisión de la bitácora"); if (r && !r.done.length && !r.pend.length) banner("ok", "Revisión de la bitácora", "Todo cuadra.", null, "ia-diaria"); renderIA(); };
  const b2 = el("button", "ghost small", auto ? "Apagar correcciones automáticas" : "Encender correcciones automáticas"); b2.onclick = () => { localStorage.setItem("bitacora-ia-auto", auto ? "false" : "true"); renderIA(); };
  a.append(b1, b2); box.appendChild(a);
  const sv = load(SVKEY, {});
  box.appendChild(el("div", "hint", "Servicio de Google: " + (sv.version ? "versión " + sv.version : "—") + (sv.error ? " · " + sv.error : " · se actualiza solo")));
  const b3 = el("button", "ghost small", "Buscar actualización del servicio"); b3.onclick = async () => { b3.disabled = true; b3.textContent = "Buscando…"; await serviceAutoUpdate(true); };
  box.appendChild(b3);
}

// ---------- autoactualización del servicio de Google ----------
// Una vez al día, en el teléfono del coordinador, se le pide al servicio que se actualice solo desde el código
// publicado de la app (servicio v13 en adelante). Si el servicio todavía no tiene esa función, se avisa una vez.
const SVKEY = "bitacora-servicio";
async function serviceAutoUpdate(manual) {
  if (!cfg.registered || !cfg.scriptUrl) return null;
  const st = load(SVKEY, {});
  if (!manual && st.day === today()) return null;
  const ping = await rawCall("ping", {});
  if (!ping.ok) return null;
  st.day = today(); st.version = ping.version || st.version; save(SVKEY, st);
  // respaldo de la exportación nocturna a Google Earth (v15): una vez al día, el recorrido de ayer a Drive
  if ((ping.version || 0) >= 15) { const y = new Date(Date.now() - 864e5), p = n => ("0" + n).slice(-2); rawCall("earth", { date: y.getFullYear() + "-" + p(y.getMonth() + 1) + "-" + p(y.getDate()) }).catch(() => {}); }
  if (!ping.owner) return null;
  const dep = (cfg.scriptUrl.match(/\/s\/([\w-]+)\/exec/) || [])[1];
  const u = await rawCall("selfUpdate", { deploymentId: dep });
  if (u.ok) {
    st.version = u.version; st.error = ""; save(SVKEY, st);
    if (u.updated) banner("ok", "Servicio de Google actualizado", "Pasó de la versión " + u.from + " a la " + u.version + " solo. No tienes que hacer nada.", null, "svc");
    else if (manual) banner("ok", "El servicio de Google está al día", "Versión " + u.version + ".", null, "svc");
  } else {
    const old = /versi[oó]n anterior|desconocida/i.test(u.error || "");
    st.error = old ? "Tu servicio es la versión " + (ping.version || "anterior") + ": instala una vez la 13 para que se actualice solo." : (u.error || "").replace(/^(API_OFF|PERMISO): /, "");
    save(SVKEY, st);
    if (manual || !st.warned || st.warned !== st.error) { st.warned = st.error; save(SVKEY, st); banner("alert", "La autoactualización del servicio necesita un paso", st.error, null, "svc"); }
  }
  renderIA();
  return u;
}
