// ---------- recordatorios dentro de la app ----------
function checkReminders() {
  if (!cfg.registered) return;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  // un día anterior quedó abierto: se ofrece cerrarlo ahora o armarlo completo en Pendientes
  if (pastDay()) { if (!flow && !$("banners").querySelector('[data-id="pastday"]')) banner("alert", "El " + fechaLarga(day.date) + " quedó abierto", "Ciérralo con el km de llegada o ármalo completo (paradas y asuntos) en Pendientes.", [{ label: "Completar en Pendientes", cls: "primary", run: () => { showTab("pen"); openDayEditor(day.date); } }, { label: "Cerrar ahora", run: () => openFinish() }], "pastday"); return; }
  const work = !!((cfg.workDays >> now.getDay()) & 1);
  if (!work || day.stage === "rest") return;
  if (day.stage === "idle" && !cfg.armed && mins >= cfg.startAt) showAlert("start", "Aún no registras el inicio de día", "Toca Inicio de día y toma la foto del odómetro, o marca el día como descanso.");
  if (day.stage === "running" && mins >= cfg.endAt) showAlert("end", "Ya es hora de cerrar el día", "Toca Fin de día y toma la foto del odómetro.");
}

// ---------- pintar ----------
function render() {
  $("setup").hidden = !!cfg.scriptUrl;
  const reg = !!cfg.registered;
  document.body.classList.toggle("unreg", !!cfg.scriptUrl && !reg);
  $("register").hidden = !cfg.scriptUrl || reg;
  if (!reg && cfg.scriptUrl) { if (!$("rNombre").value && cfg.name) $("rNombre").value = cfg.name; if (!$("rPlacas").value && cfg.plates) $("rPlacas").value = cfg.plates; if (!$("rCorreo").value && cfg.email) $("rCorreo").value = cfg.email; if (!$("rEmp").value && cfg.employee) $("rEmp").value = cfg.employee; showTab("hoy"); }
  $("meName").textContent = cfg.name || "—";
  $("meInfo").textContent = [cfg.employee ? "No. " + cfg.employee : "", cfg.email].filter(Boolean).join(" · ") || "Sin registrar";
  $("btnMySheet").disabled = !cfg.sheetUrl;
  if (day.stage === "idle" && home() && !has(day.entry.de)) { day.entry.de = homeLabel(); day.entry.deC = homeCoords(); }
  const armed = day.stage === "idle" && cfg.armed;
  const P = armed ? ["armed", "Esperando salida"] : { idle: ["idle", "Sin iniciar"], running: ["run", "En ruta"], closed: ["closed", "Día cerrado"], rest: ["rest", day.noMove === "oficina" ? "Oficina" : "Descanso"] }[day.stage];
  $("dayPill").className = "pill " + P[0]; $("dayPill").textContent = P[1];
  { const [y, m, d] = (day.date || today()).split("-").map(Number); $("hdDate").textContent = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"][new Date(y, m - 1, d).getDay()] + " " + d + " " + MESES[m - 1].slice(0, 3).toLowerCase(); }
  renderHome(); renderToday();
}

// ---------- pestañas ----------
function showTab(t) {
  if (t === "eq" && $("t-eq").hidden) t = "hoy";
  ["hoy", "reg", "pen", "eq", "aj"].forEach(k => { $("tab-" + k).hidden = k !== t; $("t-" + k).setAttribute("aria-selected", String(k === t)); });
  document.body.classList.toggle("tab-other", t !== "hoy"); dockSpace();
  if (t === "pen") renderPendientes();
  if (t === "eq") loadTeam();
  save("bitacora-tab", t); window.scrollTo(0, 0);
  if (t === "reg") renderList();
  if (t === "hoy" && map) setTimeout(() => { map.invalidateSize(); renderCluster(); }, 50);
}
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
function renderConn() {
  $("connState").textContent = cfg.scriptUrl ? "Conectada. La app escribe en tu hoja “Bitácora Flotilla”." : "Sin conectar. Pega la dirección que termina en /exec.";
}
$("btnPing").onclick = async () => {
  const u = $("sUrl").value.trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(u)) { banner("bad", "Dirección no válida", "Debe empezar con https://script.google.com/ y terminar en /exec."); return; }
  A.setConfig(JSON.stringify({ scriptUrl: u })); cfg = JSON.parse(A.config());
  const b = $("btnPing"); b.disabled = true; b.textContent = "Probando…";
  const r = await call("ping");
  b.disabled = false; b.textContent = "Probar conexión";
  if (r.ok) { banner("ok", "Conexión correcta", "", null, "ok"); render(); loadSheet(); } else banner("bad", "La conexión falló", r.error);
  renderConn();
};

// ---------- arranque ----------
$("who").textContent = cfg.name;
renderSettings();
persist();
render();
renderConn();
showTab(load("bitacora-tab", "hoy") || "hoy");
if (cfg.scriptUrl && cfg.registered) { setTimeout(() => autoRegisterPending(), 1500); loadSheet().then(checkDeparture); nat("permissions").then(x => { cfg.perms = x; renderPerms(); }); }
setTimeout(checkReminders, 800);
setInterval(renderToday, 30000);
setInterval(() => flushQueue(), 60000);
renderTabs(); renderQueue();
if (cfg.registered && queue.length) setTimeout(flushQueue, 2000);
})();
