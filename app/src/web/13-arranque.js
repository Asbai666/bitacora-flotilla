// ---------- recordatorios dentro de la app ----------
function checkReminders() {
  if (!cfg.registered) return;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  if (pastDay()) { if (!flow) openFinish(); return; }   // un día anterior quedó abierto: se cierra primero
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
  const P = armed ? ["armed", "Esperando salida"] : { idle: ["idle", "Sin iniciar"], running: ["run", "Grabando"], closed: ["closed", "Día cerrado"], rest: ["rest", "Descanso"] }[day.stage];
  $("dayPill").className = "pill " + P[0]; $("dayPill").textContent = P[1];
  renderHome(); renderToday();
}

// ---------- pestañas ----------
function showTab(t) {
  if (t === "eq" && $("t-eq").hidden) t = "hoy";
  ["hoy", "reg", "eq", "aj"].forEach(k => { $("tab-" + k).hidden = k !== t; $("t-" + k).setAttribute("aria-selected", String(k === t)); });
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
