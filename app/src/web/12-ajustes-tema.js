// ---------- ajustes ----------
const DAYN = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const toTime = m => pad(Math.floor(m / 60)) + ":" + pad(m % 60);
const fromTime = s => { const [h, m] = String(s || "0:0").split(":").map(Number); return h * 60 + m; };
function renderHome() {
  const h = home();
  $("homeState").className = "homebox" + (h ? "" : " none");
  $("homeTitle").textContent = h ? (h.address || "Domicilio guardado") : "Sin definir";
  $("homeText").textContent = h ? coordStr(h.lat, h.lon) + " · radio " + (cfg.stopRadius || 150) + " m" : "Cada día el primer tramo sale del domicilio y el último llega a él.";
  $("btnHome").textContent = h ? "Actualizar con mi ubicación" : "Usar mi ubicación actual";
  $("homeHint").hidden = !!h || day.stage !== "idle" || !cfg.scriptUrl;
}
function renderSettings() {
  $("sStart").value = toTime(cfg.startAt); $("sEnd").value = toTime(cfg.endAt); $("sStop").value = cfg.stopMinutes; $("sRadius").value = cfg.stopRadius;
  $("sName").value = cfg.name; $("sUrl").value = cfg.scriptUrl;
  const d = $("sDays"); d.textContent = "";
  DAYN.forEach((n, i) => { const l = el("label"); const c = el("input"); c.type = "checkbox"; c.id = "day" + i; c.checked = !!((cfg.workDays >> i) & 1); l.append(c, document.createTextNode(n)); d.appendChild(l); });
  renderPerms(); renderHome();
}
async function setHomeHere(btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Ubicando…";
  const r = await nat("setHomeHere");
  btn.disabled = false; btn.textContent = old;
  if (!r.ok) { banner("bad", "No se guardó el domicilio", r.error); return; }
  cfg = JSON.parse(A.config()); renderHome();
  if (day.stage === "idle" && (!has(day.entry.de) || isHomeText(day.entry.de))) { day.entry.de = homeLabel(); day.entry.deC = homeCoords(); persist(); }
  banner("ok", "Domicilio guardado", (r.address || "") + " · " + coordStr(r.lat, r.lon), null, "ok");
  render();
}
$("btnHome").onclick = () => setHomeHere($("btnHome"));
$("btnHomeHere").onclick = () => setHomeHere($("btnHomeHere"));
$("btnHomeEdit").onclick = () => {
  openModal(sh => {
    sh.append(el("h2", "", "Domicilio particular"), el("p", "hint", "Pega las coordenadas (por ejemplo desde Google Maps, manteniendo presionado sobre tu casa)."));
    const lc = el("label", "", "Coordenadas"); const ic = el("input", "num"); ic.placeholder = "19.829600, -99.207200"; ic.value = homeCoords(); lc.appendChild(ic);
    const la = el("label", "", "Dirección (opcional)"); const ia = el("input"); ia.value = home() ? home().address || "" : ""; la.appendChild(ia);
    const err = el("div", "err"); err.hidden = true;
    const act = el("div", "actions"); const ok = el("button", "primary", "Guardar"); const no = el("button", "ghost", "Cancelar"); no.onclick = closeModal;
    ok.onclick = async () => {
      const c = parseCoords(ic.value); if (!c) { ic.classList.add("bad"); err.textContent = "Escribe latitud y longitud separadas por coma."; err.hidden = false; return; }
      let addr = ia.value.trim();
      if (!addr) { ok.disabled = true; ok.textContent = "Buscando dirección…"; const g = await nat("geocode", c.lat, c.lon); addr = g.address || ""; }
      A.setConfig(JSON.stringify({ home: { lat: c.lat, lon: c.lon, address: addr } })); cfg = JSON.parse(A.config());
      closeModal(); renderHome(); render();
      banner("ok", "Domicilio guardado", addr || coordStr(c.lat, c.lon), null, "ok");
    };
    act.append(ok, no); sh.append(lc, la, err, act);
  });
};
function renderPerms() {
  const p = cfg.perms || JSON.parse(A.config()).perms;
  const box = $("perms"); box.textContent = "";
  const row = (label, ok, fix, fixLabel) => {
    const r = el("div", "perm"); r.appendChild(el("span", "", label));
    if (ok) r.appendChild(el("span", "s y", "Listo"));
    else { const b = el("button", "small primary", fixLabel || "Activar"); b.onclick = fix; r.appendChild(b); }
    box.appendChild(r);
  };
  row("Ubicación precisa", p.location, () => nat("permissions").then(x => { cfg.perms = x; renderPerms(); }));
  row("Ubicación todo el tiempo (salida automática)", p.background, () => A.backgroundLocation(), "Permitir");
  row("Notificaciones y alertas", p.notifications, () => nat("permissions").then(x => { cfg.perms = x; renderPerms(); }));
  row("Funcionar con pantalla apagada (batería sin restricción)", p.battery, () => A.battery());
  row("Alarmas a la hora exacta", p.exactAlarm, () => A.exactAlarms());
  if (!p.location || !p.notifications || !p.background) row("Si negaste un permiso", false, () => A.appSettings(), "Abrir ajustes");
}
$("btnXlsx").onclick = async () => {
  if (!cfg.scriptUrl) { banner("bad", "Primero conecta tu hoja", ""); return; }
  const b = $("btnXlsx"); b.disabled = true; b.textContent = "Generando el archivo…";
  const r = await nat("exportXlsx", $("xMonth") ? $("xMonth").value : "");
  b.disabled = false; b.textContent = "Exportar XLSX y compartir";
  if (!r.ok) {
    const perm = /permis|authoriz|autoriz|UrlFetch|external/i.test(r.error || "");
    const lock = /candado|lock/i.test(r.error || "");
    banner("bad", "No se generó el XLSX", perm ? "Falta autorizar la exportación en Apps Script: ejecuta la función “autorizar” una vez y vuelve a implementar."
      : lock ? "El servicio de Google todavía es la versión anterior. Actualiza el Code.gs a la versión 9 (Implementar → Administrar implementaciones → Nueva versión) y vuelve a intentar." : r.error);
    return;
  }
  banner("ok", "XLSX listo", r.name + " (" + Math.max(1, Math.round(r.size / 1024)) + " KB)" + (r.local ? " · también en " + r.local : "") + ".", null, "xlsx");
};
$("btnTest").onclick = () => A.testAlert();
$("btnSaveSettings").onclick = async () => {
  let wd = 0; DAYN.forEach((n, i) => { if ($("day" + i).checked) wd |= 1 << i; });
  const c = { startAt: fromTime($("sStart").value), endAt: fromTime($("sEnd").value), stopMinutes: Math.max(2, Math.min(30, +$("sStop").value || 7)),
    stopRadius: Math.max(50, Math.min(500, +$("sRadius").value || 150)), autoStart: false,
    workDays: wd, name: $("sName").value.trim() || "Asbai Jimenez", scriptUrl: $("sUrl").value.trim(), plates: $("vPlacas").value.trim() };
  A.setConfig(JSON.stringify(c)); cfg = JSON.parse(A.config());
  const h = { mes: $("vMes").value.trim(), usuario: $("vUser").value.trim(), placas: $("vPlacas").value.trim(), tag: $("vTag").value.trim() };
  const b = $("btnSaveSettings"); b.disabled = true; b.textContent = "Guardando…";
  const r = cfg.scriptUrl ? await call("header", h) : { ok: true };
  b.disabled = false; b.textContent = "Guardar ajustes";
  renderConn(); renderHome();
  if (r.ok) { banner("ok", "Ajustes guardados", "Paradas de " + cfg.stopMinutes + " min dentro de " + cfg.stopRadius + " m. Alertas a las " + toTime(cfg.startAt) + " y " + toTime(cfg.endAt) + ". Los cambios de paradas aplican al siguiente arranque.", null, "ok"); render(); loadSheet(); }
  else banner("bad", "Los ajustes se guardaron en el teléfono, pero no en la hoja", r.error);
};

// Primera vez
$("cfgSave").onclick = async () => {
  const u = $("cfgUrl").value.trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(u)) { banner("bad", "Dirección no válida", "Debe empezar con https://script.google.com/ y terminar en /exec."); return; }
  A.setConfig(JSON.stringify({ scriptUrl: u })); cfg = JSON.parse(A.config());
  const b = $("cfgSave"); b.disabled = true; b.textContent = "Probando…";
  const r = await call("ping");
  b.disabled = false; b.textContent = "Probar y guardar";
  if (!r.ok) { banner("bad", "No hubo respuesta correcta del servicio", r.error); return; }
  banner("ok", "Conectado a tu hoja", home() ? "Listo para arrancar." : "Ahora guarda la ubicación de tu domicilio.", null, "ok");
  $("sUrl").value = cfg.scriptUrl; renderConn(); render(); showTab("hoy"); loadSheet(); nat("permissions").then(x => { cfg.perms = x; renderPerms(); });
};

// ---------- registro: cada usuario con su propia bitácora ----------
$("rGo").onclick = async () => {
  const v = id => $(id).value.trim();
  const err = $("rErr"); err.hidden = true;
  const miss = [];
  if (v("rNombre").split(/\s+/).length < 2) miss.push(["rNombre", "tu nombre completo"]);
  if (!/^\d{3,}$/.test(v("rEmp"))) miss.push(["rEmp", "tu número de empleado"]);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v("rCorreo"))) miss.push(["rCorreo", "un correo válido"]);
  if (!v("rPlacas")) miss.push(["rPlacas", "las placas"]);
  miss.forEach(([id]) => $(id).classList.add("bad"));
  if (miss.length) { err.textContent = "Falta " + miss.map(m => m[1]).join(", ") + "."; err.hidden = false; return; }
  const b = $("rGo"); b.disabled = true; b.textContent = "Creando tu bitácora…";
  const r = await call("register", { nombre: v("rNombre"), empleado: v("rEmp"), correo: v("rCorreo").toLowerCase(), placas: v("rPlacas").toUpperCase(), tag: v("rTag"), mes: MESES[new Date().getMonth()].replace(/^./, c => c.toUpperCase()) });
  b.disabled = false; b.textContent = "Crear mi bitácora";
  if (!r.ok) { err.textContent = r.error || "No se pudo crear la bitácora."; err.hidden = false; return; }
  A.setConfig(JSON.stringify({ userKey: r.key, sheetUrl: r.sheetUrl || "", name: r.nombre || v("rNombre"), employee: v("rEmp"), email: v("rCorreo").toLowerCase(), plates: v("rPlacas").toUpperCase() }));
  cfg = JSON.parse(A.config());
  renderSettings(); render(); loadSheet();
  nat("permissions").then(x => { cfg.perms = x; renderPerms(); });
  banner("ok", r.nuevo ? "Tu bitácora está lista" : "Recuperaste tu bitácora", (r.nuevo ? (r.shared === false ? "Se creó tu hoja, pero no se pudo compartir a tu correo; pídeselo al coordinador." : "Se compartió a " + v("rCorreo").toLowerCase() + ": la verás en Google Sheets.") : "Se volvió a vincular tu misma hoja.") + (home() ? "" : " Ahora guarda la ubicación de tu domicilio."), null, "reg");
};
["rNombre", "rEmp", "rCorreo", "rPlacas"].forEach(id => $(id).addEventListener("input", () => { $(id).classList.remove("bad"); $("rErr").hidden = true; }));
$("btnMySheet").onclick = () => { if (cfg.sheetUrl) A.openUrl(cfg.sheetUrl); };
$("btnLogout").onclick = () => {
  const b = $("btnLogout");
  if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Toca otra vez: se desvincula este teléfono (la hoja no se borra)"; return; }
  A.disarm(); if (day.stage === "running") { A.stopTracking(); trackDirty(); }
  A.setConfig(JSON.stringify({ userKey: "", sheetUrl: "", employee: "", email: "" }));
  ["bitacora-dia-v1", "bitacora-carga", "bitacora-gps-filas", "bitacora-salida-atendida"].forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
  location.reload();
};

// ---------- tema: terminal (por defecto) o tablero ámbar ----------
const routeColor = () => document.body.classList.contains("term") ? "#3dd6ff" : "#ffb020";
function setTheme(t) {
  save("bitacora-tema", t);
  document.body.classList.toggle("term", t !== "dash");
  $("thTerm").setAttribute("aria-pressed", String(t !== "dash")); $("thDash").setAttribute("aria-pressed", String(t === "dash"));
  if (routeLine) routeLine.setStyle({ color: routeColor() });
}
$("thTerm").onclick = () => setTheme("term");
$("thDash").onclick = () => setTheme("dash");
setTheme(load("bitacora-tema", "term"));

