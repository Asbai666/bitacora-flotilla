#!/usr/bin/env python3
"""Pruebas de la app en un navegador con un teléfono y una hoja simulados (tests/mock.js).

Cubren lo fundamental: que el llenado de la bitácora encadene bien los km y no duplique filas.
Las corre GitHub Actions antes de generar la APK; si una falla, no se publica la versión.
  pip install playwright && python -m playwright install chromium
  python3 tests/test_app.py
"""
import datetime, json, pathlib, shutil, sys, tempfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
T = datetime.date.today().isoformat()
D = lambda n: (datetime.date.today() - datetime.timedelta(days=n)).isoformat()
DKEY = "bitacora-dia-v1"

def make_sim():
    d = pathlib.Path(tempfile.mkdtemp(prefix="bitacora-sim-"))
    for f in (ROOT / "app/src/main/assets").iterdir():
        (shutil.copytree if f.is_dir() else shutil.copy)(f, d / f.name)
    shutil.copy(ROOT / "tests/mock.js", d / "mock.js")
    html = (d / "index.html").read_text(encoding="utf-8")
    assert '<script src="app.js"></script>' in html
    (d / "index.html").write_text(html.replace('<script src="app.js"></script>', '<script src="mock.js"></script><script src="app.js"></script>', 1), encoding="utf-8")
    return d

SIM = make_sim()
FAILS = []

def check(name, cond, info=""):
    print(("  ok   " if cond else "  FALLA ") + name + ("" if cond else "  →  " + str(info)))
    if not cond: FAILS.append(name)

def open_app(p, rows, extra=None, now=None):
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 400, "height": 860})
    if now:   # fecha fija para que la prueba no dependa del día en que corre
        pg.add_init_script("(()=>{const off=%d-Date.now(),D=Date;class FD extends D{constructor(...a){a.length?super(...a):super(D.now()+off)}static now(){return D.now()+off}};window.Date=FD})()" % int(now.timestamp() * 1000))
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/tile.openstreetmap.org/**", lambda r: r.abort())
    pg.goto(f"file://{SIM}/index.html"); pg.evaluate("localStorage.clear(); localStorage.setItem('bitacora-ia-auto','false')")
    st = {"rows": rows, "stops": [], "km": 10, "route": [[19.64, -99.11], [19.83, -99.21]], "tracking": True}
    st.update(extra or {})
    pg.evaluate("s=>localStorage.setItem('__sim',JSON.stringify(s))", st)
    pg.reload(); pg.wait_for_timeout(1500)
    return b, pg, errs

rows_of = lambda pg: pg.evaluate("__S.rows")
day_of = lambda pg: json.loads(pg.evaluate(f"localStorage.getItem('{DKEY}')") or "{}")
R = lambda r, f, ki, kf, asu="", de="", a="", deC="", aC="": dict(r=r, fTras=f, kmIni=ki, kmFin=kf, asunto=asu, de=de, deC=deC, a=a, aC=aC)

CLOSED = [R(9, T, 57000, 57020, "Arranque de operaciones", "Domicilio particular · Casa", "Zumpango"),
          R(10, T, 57020, 57030, "Auditorías a cuadrilla", "Zumpango", "Nextlalpan", aC="19.74, -99.07"),
          R(11, T, 57030, 57035, "Regreso a domicilio", "Nextlalpan", "Jaltenco", aC="19.75, -99.09")]

def t_reabrir(p):
    print("Reabrir día cerrado por error")
    for choice in ("Deshacer el cierre", "Seguir con un tramo nuevo"):
        b, pg, errs = open_app(p, CLOSED, {"tracking": False})
        check("el día se ve cerrado", pg.inner_text("#dayPill").upper() == "DÍA CERRADO", pg.inner_text("#dayPill"))
        pg.click("#actReopen"); pg.wait_for_timeout(300); pg.click(f"#sheet button:has-text('{choice}')"); pg.wait_for_timeout(1200)
        rows = rows_of(pg); dd = day_of(pg)
        check(choice + ": grabando otra vez", pg.inner_text("#dayPill").upper() == "EN RUTA" and pg.evaluate("__S.tracking"))
        if choice.startswith("Deshacer"):
            check("la fila 11 quedó abierta", rows[-1]["kmFin"] == "" and dd.get("row") == 11 and dd["entry"]["kmIni"] == "57030", rows[-1])
        else:
            check("tramo nuevo desde km 57035", rows[-1]["kmFin"] == 57035 and dd.get("row") is None and dd["entry"]["kmIni"] == "57035", dd.get("entry"))
        check("sin errores", not errs, errs); b.close()
    b, pg, errs = open_app(p, [R(9, T, 57000, 57000, "DÍA DE DESCANSO")], {"tracking": False})
    pg.click("#actReopen"); pg.wait_for_timeout(300); pg.click("#sheet button:has-text('quitar el descanso')"); pg.wait_for_timeout(900)
    check("descanso quitado", rows_of(pg) == [] and pg.inner_text("#dayPill").upper() == "SIN INICIAR", rows_of(pg))
    b.close()

OPEN = [R(9, D(1), 56900, 56950, "Auditorías a cuadrilla", "Casa", "Salitrillo", aC="19.832000, -99.212000"),
        R(10, D(1), 56950, 56960, "", "Salitrillo", "Casa Nueva", aC="19.832100, -99.213500"),
        R(11, D(1), 56960, 57000, "Regreso a domicilio", "Casa Nueva", "Domicilio particular · Casa", aC="19.64691, -99.118062"),
        R(12, T, 57000, "", "", "Domicilio particular · Casa", "", deC="19.64691, -99.118062")]
STOPS = [dict(start=1765900000000 + i * 1800000, end=1765900000000 + i * 1800000 + 600000, lat=19.8321 + i * 0.02, lon=-99.2121, address="Calle %d" % i, open=False, minutes=10, manual=False) for i in range(3)]

def t_paradas_y_cierre(p, v9=False):
    print("Paradas juntas, asuntos en lote y cierre" + (" (servicio v9)" if v9 else ""))
    b, pg, errs = open_app(p, OPEN)
    if v9: pg.evaluate("const c=Android.call; Android.call=(id,a,j)=>{ if(a==='saveMany'||a==='state'){ __S.calls[a]=(__S.calls[a]||0)+1; setTimeout(()=>__cb(id,JSON.stringify({ok:false,error:'Acción desconocida: '+a})),20); return;} c(id,a,j); }")
    pg.evaluate("__S.calls={track:0,route:0}; onNative('track','{}')"); pg.wait_for_timeout(400)
    check("una lectura del GPS por actualización", pg.evaluate("__S.calls.track") <= 1, pg.evaluate("__S.calls"))
    pg.evaluate("s=>{__S.calls={}; __S.stops=s; onNative('track','{}')}", STOPS); pg.wait_for_timeout(2500)
    today = [x for x in rows_of(pg) if x["fTras"] == T]
    check("3 paradas → 3 filas encadenadas", [(x["kmIni"], x["kmFin"]) for x in today] == [(57000, 57010), (57010, 57020), (57020, 57030)], today)
    check("sin filas duplicadas", len({x["r"] for x in rows_of(pg)}) == len(rows_of(pg)))
    check("lugar conocido usado como destino", today[0]["a"] == "Salitrillo", today[0]["a"])
    calls = pg.evaluate("__S.calls")
    check("un solo envío" if not v9 else "respaldo uno por uno", (calls.get("saveMany") == 1) if not v9 else calls.get("save", 0) >= 3, calls)
    pg.click("#sheet button:has-text('Después')"); pg.wait_for_timeout(800)
    pg.click("#actEnd"); pg.wait_for_timeout(600)
    check("Fin de día pide asuntos en lote", pg.inner_text("#sheet h2") == "Completar asuntos" and pg.locator("#sheet .batch").count() == 3)
    for i in range(pg.locator("#sheet .batch").count()):
        box = pg.locator("#sheet .batch").nth(i)
        if not box.locator("input").input_value(): box.locator(".chip").first.click()
    pg.click("#sheet button:has-text('Guardar asuntos')"); pg.wait_for_timeout(1500)
    check("asuntos guardados", all(x["asunto"] for x in rows_of(pg) if x["fTras"] == T and x["kmFin"] != ""), rows_of(pg))
    pg.evaluate("window.__nextOdo='57300'; Android.location=id=>__cb(id,JSON.stringify({ok:true,lat:19.83,lon:-99.21,address:'Huehuetoca'}))")
    pg.click("#actEnd"); pg.wait_for_timeout(500)
    pg.fill("#f_km", "57040"); pg.fill("#f_asunto", "Visita a nodo")
    btn = pg.locator("#sheet .primary.big"); btn.click(); pg.wait_for_timeout(300)
    errs_txt = " ".join(pg.locator("#sheet .err:visible").all_inner_texts())
    if "GPS" in errs_txt and "domicilio" not in errs_txt: btn.click(); pg.wait_for_timeout(300)
    check("cerrar lejos de casa pide confirmar", pg.is_visible("#sheet") and "No estás en tu domicilio" in " ".join(pg.locator("#sheet .err:visible").all_inner_texts()))
    btn.click(); pg.wait_for_timeout(1200)
    check("día cerrado con segundo toque", pg.inner_text("#dayPill").upper() == "DÍA CERRADO")
    last = [x for x in rows_of(pg) if x["fTras"] == T][-1]
    check("última fila 57030 → 57040", (last["kmIni"], last["kmFin"]) == (57030, 57040), last)
    check("resumen para WhatsApp", pg.locator("#banners button:has-text('WhatsApp')").count() >= 1)
    check("sin errores", not errs, errs); b.close()

def t_km_en_cadena(p):
    print("Km en cadena desde Registros")
    rows = [R(9, D(1), 56900, 56950, "Auditorías a cuadrilla", "Casa", "Salitrillo"), R(10, D(1), 56950, 56960, "Comida", "Salitrillo", "Casa Nueva"),
            R(11, D(1), 56960, 57000, "Regreso a domicilio", "Casa Nueva", "Domicilio particular · Casa"),
            R(12, T, 57000, 57010, "Arranque de operaciones", "Domicilio particular · Casa", "Salitrillo"), R(13, T, 57010, "", "", "Salitrillo", "")]
    b, pg, errs = open_app(p, rows)
    pg.click("#t-reg"); pg.wait_for_timeout(300)
    g = pg.locator(".dgroup").filter(has_text="Comida").first
    if "open" not in (g.get_attribute("class") or ""): g.locator(".dayhead").click(); pg.wait_for_timeout(200)
    g.locator(".rec").filter(has_text="Comida").first.click(); pg.wait_for_timeout(300)
    pg.fill("#e_kmFin", "56962"); pg.click("#sheet button:has-text('Guardar cambios')"); pg.wait_for_timeout(800)
    pg.locator("#banners .banner").first.locator("button").nth(1).click(); pg.wait_for_timeout(1200)
    got = [(x["r"], x["kmIni"], x["kmFin"]) for x in rows_of(pg)]
    check("cadena recorrida +2", got[1:] == [(10, 56950, 56962), (11, 56962, 57002), (12, 57002, 57012), (13, 57012, "")], got)
    check("tramo abierto actualizado", day_of(pg)["entry"]["kmIni"] == "57012")
    pg.click("#btnReport"); pg.wait_for_timeout(300)
    check("reporte del mes", "Km por día".upper() in pg.inner_text("#sheet").upper())
    check("sin errores", not errs, errs); b.close()

def t_dias_atrasados(p, v10=False):
    print("Días atrasados (asistente)" + (" con el servicio v10" if v10 else ""))
    Z = lambda d: "2026-12-%02d" % d
    H = "Domicilio particular · Casa"
    rows = [R(9, Z(14), 59194, 59282, "Auditorías a cuadrilla", H, "Salitrillo", aC="19.832506, -99.212260"),
            R(10, Z(14), 59282, 59290, "Regreso a domicilio", "Salitrillo", H),
            R(11, Z(15), 59290, 59412, "Auditorías a cuadrilla", H, "Zumpango"), R(12, Z(15), 59412, 59412, "Regreso a domicilio", "Zumpango", H),
            R(13, Z(18), 59412, "", "", H, "")]
    t0 = datetime.datetime(2026, 12, 19, 9, 0).timestamp() * 1000
    days = {Z(19): {"km": 40, "stops": [dict(start=t0 + 3600e3, end=t0 + 4200e3, lat=19.8325, lon=-99.2122, address="Calle 5, Salitrillo", open=False, minutes=10),
                                         dict(start=t0 + 9000e3, end=t0 + 9600e3, lat=19.64691, lon=-99.118062, address="Casa", open=False, minutes=10)],
                    "kmAt": [[t0 + 3600e3, 30], [t0 + 9000e3, 40]]}}
    b, pg, errs = open_app(p, rows, {"tracking": False, "days": days}, now=datetime.datetime(2026, 12, 21, 9, 0))
    if v10: pg.evaluate("const c=Android.call; Android.call=(id,a,j)=>{ if(a==='saveDay'){ __S.calls[a]=(__S.calls[a]||0)+1; setTimeout(()=>__cb(id,JSON.stringify({ok:false,error:'Acción desconocida: '+a})),20); return;} c(id,a,j); }")
    pg.click("#t-pen"); pg.wait_for_timeout(500)
    items = pg.locator(".dayitem").all_inner_texts()
    check("16, 17 y 18 en pendientes", any("16 dic" in x for x in items) and any("17 dic" in x for x in items) and any("18 dic" in x and "abierto" in x for x in items), items)
    check("el 16 se ve como día sin recorrido", any("16 dic" in x and "sin recorrido" in x for x in items))
    pg.locator(".dayitem").filter(has_text="16 dic").locator("button:has-text('Fue descanso')").click(); pg.wait_for_timeout(1200)
    order = [(x["fTras"][8:], x["asunto"][:8]) for x in sorted(rows_of(pg), key=lambda y: y["r"])]
    check("descanso del 16 entre el 15 y el 18", [o[0] for o in order] == ["14", "14", "15", "15", "16", "18"], order)
    # completar el 18 (abierto)
    pg.locator(".dayitem").filter(has_text="18 dic").locator("button").first.click(); pg.wait_for_timeout(400)
    card = pg.locator(".legcard").first
    card.locator("input").nth(0).fill("Casa Nueva"); card.locator(".chip").first.click(); card.locator(".kmin input").fill("59450")
    pg.locator(".legcard.home .kmin input").fill("59490")
    pg.click("#sheet button:has-text('Guardar el día')"); pg.wait_for_timeout(1500)
    d18 = [(x["kmIni"], x["kmFin"], x["asunto"]) for x in rows_of(pg) if x["fTras"] == Z(18)]
    check("18 completo y encadenado", [(a, b) for a, b, _ in d18] == [(59412, 59450), (59450, 59490)] and d18[1][2] == "Regreso a domicilio", d18)
    # el 19 se arma con el GPS del teléfono
    it = pg.locator(".dayitem").filter(has_text="19 dic")
    check("el 19 ofrece armar con el GPS", it.locator("button:has-text('GPS')").count() == 1, it.all_inner_texts())
    it.locator("button:has-text('GPS')").click(); pg.wait_for_timeout(400)
    kms = [pg.locator(".legcard .kmin input").nth(i).input_value() for i in range(pg.locator(".legcard").count())]
    check("km del GPS desde 59490", kms == ["59520", "59530"], kms)
    if not pg.locator(".legcard").first.locator("input").nth(1).input_value(): pg.locator(".legcard").first.locator(".chip").first.click()
    pg.click("#sheet button:has-text('Guardar el día')"); pg.wait_for_timeout(1500)
    d19 = [(x["kmIni"], x["kmFin"], x["a"][:10]) for x in rows_of(pg) if x["fTras"] == Z(19)]
    check("19 guardado con el GPS", [(a, b) for a, b, _ in d19] == [(59490, 59520), (59520, 59530)], d19)
    # editar un día completo desde la bitácora (el 14)
    pg.click("#t-reg"); pg.wait_for_timeout(400)
    g = pg.locator("#dg-" + Z(14))
    if "open" not in (g.get_attribute("class") or ""): g.locator(".dayhead").click(); pg.wait_for_timeout(200)
    check("editar día disponible en la bitácora", g.locator("button:has-text('Editar el día')").count() == 1)
    cal = pg.locator("#cal .cday")
    check("calendario de 31 días", cal.count() == 31, cal.count())
    check("colores del calendario", "rest" in cal.nth(15).get_attribute("class") and "done" in cal.nth(18).get_attribute("class") and "none" in cal.nth(16).get_attribute("class"), [cal.nth(i).get_attribute("class") for i in (15, 16, 18)])
    cal.nth(16).click(); pg.wait_for_timeout(400)
    check("tocar un día sin registro abre el editor", pg.is_visible("#sheet") and "17 dic" in pg.inner_text("#sheet h2"))
    check("sin errores", not errs, errs); b.close()

def t_cronologia(p):
    print("Días atrasados con la Cronología de Google Maps")
    Z = lambda d: "2026-12-%02d" % d
    H = "Domicilio particular · Casa"
    rows = [R(9, Z(15), 59290, 59412, "Auditorías a cuadrilla", H, "Zumpango"), R(10, Z(15), 59412, 59412, "Regreso a domicilio", "Zumpango", H),
            R(11, Z(18), 59460, "", "", H, "")]
    t = lambda h, m: "2026-12-16T%02d:%02d:00.000-06:00" % (h, m)
    segs = [dict(t="v", s="2026-12-15T19:00:00.000-06:00", e=t(8, 0), lat=19.64691, lon=-99.118062, sem="HOME"),
            dict(t="a", s=t(8, 0), e=t(9, 0), m=30000), dict(t="v", s=t(9, 0), e=t(10, 0), lat=19.8325, lon=-99.2122, sem="UNKNOWN"),
            dict(t="a", s=t(10, 0), e=t(10, 15), m=5000), dict(t="v", s=t(10, 15), e=t(11, 0), lat=19.8313, lon=-99.2132, sem="UNKNOWN"),
            dict(t="a", s=t(11, 0), e=t(12, 0), m=33000), dict(t="v", s=t(12, 0), e=t(22, 0), lat=19.64691, lon=-99.118062, sem="HOME")]
    b, pg, errs = open_app(p, rows, {"tracking": False}, now=datetime.datetime(2026, 12, 21, 9, 0))
    pg.evaluate("s=>{window.__timeline={ok:true,segments:s}}", segs)
    pg.click("#t-pen"); pg.wait_for_timeout(400)
    pg.click("#backlog button:has-text('Importar Cronología')"); pg.wait_for_timeout(600)
    it = pg.locator(".dayitem").filter(has_text="16 dic")
    check("el 16 ofrece armar con la Cronología", it.locator("button:has-text('Cronología')").count() == 1, it.all_inner_texts())
    it.locator("button:has-text('Cronología')").click(); pg.wait_for_timeout(900)
    kms = [pg.locator(".legcard .kmin input").nth(i).input_value() for i in range(pg.locator(".legcard").count())]
    check("km de la Cronología ajustados al odómetro (48 km)", kms == ["59433", "59437", "59460"], kms)
    names = [pg.locator(".legcard").nth(i).locator("input").first.input_value() for i in range(2)]
    check("dirección buscada para los lugares", all(n.startswith("Calle") for n in names), names)
    for i in range(2): pg.locator(".legcard").nth(i).locator(".chip").first.click()
    pg.click("#sheet button:has-text('Guardar el día')"); pg.wait_for_timeout(1500)
    d16 = [(x["kmIni"], x["kmFin"]) for x in rows_of(pg) if x["fTras"] == Z(16)]
    check("16 guardado entre el 15 y el 18", d16 == [(59412, 59433), (59433, 59437), (59437, 59460)] and [x["fTras"][8:] for x in sorted(rows_of(pg), key=lambda y: y["r"])] == ["15", "15", "16", "16", "16", "18"], d16)
    check("sin errores", not errs, errs); b.close()

def t_inteligencia(p):
    print("Inteligencia: aprende de la bitácora y la revisa sola")
    Z = lambda d: "2026-12-%02d" % d
    H = "Domicilio particular · Casa"; S = "19.832500, -99.212200"
    rows = [R(9, Z(14), 59000, 59040, "Auditorías a cuadrilla", H, "Salitrillo", aC=S), R(10, Z(14), 59040, 59080, "Regreso a domicilio", "Salitrillo", H, deC=S),
            R(11, Z(15), 59080, 59120, "Auditorías a cuadrilla", H, "Salitrillo", aC=S), R(12, Z(15), 59120, 59160, "Regreso a domicilio", "Salitrillo", H, deC=S),
            R(13, Z(16), 59160, 59200, "", H, "Salitrillo", aC=S), R(14, Z(16), 59200, 59240, "Regreso a domicilio", "Salitrillo", H, deC=S),
            R(15, Z(21), 59320, 59360, "Arranque de operaciones", H, "Zumpango")]
    t0 = datetime.datetime(2026, 12, 18, 9, 0).timestamp() * 1000
    days = {Z(18): {"km": 80, "stops": [dict(start=t0 + 3600e3, end=t0 + 4800e3, lat=19.8325, lon=-99.2122, address="Calle 5", open=False, minutes=20),
                                         dict(start=t0 + 9000e3, end=t0 + 9600e3, lat=19.64691, lon=-99.118062, address="Casa", open=False, minutes=10)],
                    "kmAt": [[t0 + 3600e3, 40], [t0 + 9000e3, 80]]}}
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 400, "height": 860}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/tile.openstreetmap.org/**", lambda r: r.abort())
    now = datetime.datetime(2026, 12, 21, 9, 0)
    pg.add_init_script("(()=>{const off=%d-Date.now(),D=Date;class FD extends D{constructor(...a){a.length?super(...a):super(D.now()+off)}static now(){return D.now()+off}};window.Date=FD;window.__cfgPatch={workDays:62}})()" % int(now.timestamp() * 1000))
    pg.goto(f"file://{SIM}/index.html"); pg.evaluate("localStorage.clear()")
    pg.evaluate("s=>localStorage.setItem('__sim',JSON.stringify(s))", {"rows": rows, "stops": [], "km": 0, "route": [], "tracking": False, "days": days})
    pg.reload(); pg.wait_for_timeout(9000)
    got = {x["fTras"][8:]: [] for x in rows_of(pg)}
    for x in sorted(rows_of(pg), key=lambda y: y["r"]): got[x["fTras"][8:]].append((x["kmIni"], x["kmFin"], x["asunto"]))
    check("asunto vacío completado con el de siempre en Salitrillo", got["16"][0][2] == "Auditorías a cuadrilla", got.get("16"))
    check("el 18 se armó solo con el GPS y asuntos aprendidos", got.get("18") == [(59240, 59280, "Auditorías a cuadrilla"), (59280, 59320, "Regreso a domicilio")], got.get("18"))
    check("el 20 (domingo, sin movimiento) quedó como descanso", got.get("20") == [(59320, 59320, "DÍA DE DESCANSO")], got.get("20"))
    pg.click("#t-pen"); pg.wait_for_timeout(400)
    ia = pg.inner_text("#iaCard")
    check("Pendientes muestra la revisión y lo corregido", "Diaria" in ia and "corrigió sola" in ia, ia[:300])
    check("km aprendidos entre casa y Salitrillo", pg.evaluate("__iaKm({lat:19.64691,lon:-99.118062}, {lat:19.8325,lon:-99.2122})") == 40, pg.evaluate("__iaKm({lat:19.64691,lon:-99.118062}, {lat:19.8325,lon:-99.2122})"))
    # carga de un día pasado: va a la fila sugerida de ese día
    pg.click("#t-reg"); pg.wait_for_timeout(300); pg.click("#btnCargaReg"); pg.wait_for_timeout(400)
    pg.fill("#c_fecha", Z(15)); pg.dispatch_event("#c_fecha", "input"); pg.wait_for_timeout(200)
    check("fila sugerida del 15", "(sugerida)" in pg.locator("#c_row option").first.inner_text() and pg.input_value("#c_row") == "11", pg.locator("#c_row option").all_inner_texts())
    pg.fill("#c_fecha", Z(17)); pg.dispatch_event("#c_fecha", "input"); pg.wait_for_timeout(200)
    check("día sin recorrido pide capturarlo primero", pg.is_visible("#sheet button:has-text('Capturar el recorrido')") and pg.locator("#sheet .primary.big").is_disabled())
    pg.fill("#c_fecha", Z(15)); pg.dispatch_event("#c_fecha", "input"); pg.wait_for_timeout(200)
    pg.fill("#c_importe", "500"); pg.fill("#c_litros", "20.5"); pg.fill("#c_folio", "123")
    pg.click("#sheet .primary.big"); pg.wait_for_timeout(300)
    if pg.is_visible("#sheet"): pg.click("#sheet .primary.big"); pg.wait_for_timeout(1500)
    r11 = [x for x in rows_of(pg) if x["r"] == 11][0]
    check("carga guardada en la fila del 15", r11.get("importe") == 500 and r11.get("litros") == 20.5 and r11.get("fCarga") == Z(15), {k: r11.get(k) for k in ("importe", "litros", "fCarga")})
    check("sin errores", not errs, errs); b.close()

def t_sin_ajustes(p):
    print("La bitácora no lleva filas de ajuste de odómetro")
    Z = lambda d: "2026-12-%02d" % d
    H = "Domicilio particular · Casa"
    rows = [R(9, Z(15), 59290, 59412, "Auditorías a cuadrilla", H, "Zumpango"), R(10, Z(15), 59412, 59412, "Regreso a domicilio", "Zumpango", H),
            R(11, Z(16), 59412, 59412, "Regreso a domicilio", H, H),
            R(12, Z(18), 59412, 59412, "Regreso a domicilio", H, H), R(13, Z(18), 59412, 59450, "Auditorías a cuadrilla", H, "Zumpango"), R(14, Z(18), 59450, 59500, "Regreso a domicilio", "Zumpango", H),
            R(15, Z(21), 59500, 59500, "AJUSTE DE ODÓMETRO · recorrido sin registro", H, H), R(16, Z(21), 59500, 59520, "Arranque de operaciones", H, "Zumpango")]
    b, pg, errs = open_app(p, rows, {"tracking": False}, now=datetime.datetime(2026, 12, 22, 9, 0))
    pg.click("#t-pen"); pg.wait_for_timeout(400)
    aud = pg.locator("#audit").inner_text()
    check("detecta la fila de ajuste, la fila sin recorrido y el día sin tipo", "ajuste de odómetro" in aud.lower() and "Fila sin recorrido" in aud and "sin vehículo sin tipo" in aud, aud[:400])
    bt = pg.locator("#audit .issue").filter(has_text="ajuste de odómetro").locator("button").first; bt.click(); pg.wait_for_timeout(200); bt.click(); pg.wait_for_timeout(1200)
    pg.locator("#audit .issue").filter(has_text="sin vehículo sin tipo").locator("button:has-text('Apoyo en oficina')").click(); pg.wait_for_timeout(1200)
    bt = pg.locator("#audit .issue").filter(has_text="Fila sin recorrido").locator("button").first; bt.click(); pg.wait_for_timeout(200); bt.click(); pg.wait_for_timeout(1200)
    got = [(x["fTras"][8:], x["kmIni"], x["kmFin"], x["asunto"][:16]) for x in sorted(rows_of(pg), key=lambda y: y["r"])]
    check("sin ajustes ni filas vacías y el 16 como oficina", not any("AJUSTE" in g[3] for g in got) and ("16", 59412, 59412, "Apoyo en oficina") in got and len([g for g in got if g[0] == "18"]) == 2, got)
    check("sin errores", not errs, errs); b.close()

def t_sin_vehiculo(p):
    print("Descanso y apoyo en oficina: el vehículo no se mueve")
    Z = lambda d: "2026-12-%02d" % d
    H = "Domicilio particular · Casa"
    rows = [R(9, Z(15), 59290, 59412, "Auditorías a cuadrilla", H, "Zumpango"), R(10, Z(15), 59412, 59412, "Regreso a domicilio", "Zumpango", H),
            R(11, Z(18), 59412, 59587, "Auditorías a cuadrilla", H, "Arrayanes 7"), R(12, Z(18), 59587, 59589, "Apoyo en oficina vehículo propio", "Arrayanes 7", "Clemátides"),
            R(13, Z(18), 59589, 59601, "Regreso a domicilio", "Clemátides", H)]
    b, pg, errs = open_app(p, rows, {"tracking": False}, now=datetime.datetime(2026, 12, 21, 9, 0))
    pg.click("#t-pen"); pg.wait_for_timeout(400)
    it = pg.locator(".dayitem").filter(has_text="16 dic")
    it.locator("button:has-text('Apoyo en oficina')").click(); pg.wait_for_timeout(1200)
    d16 = [(x["kmIni"], x["kmFin"], x["asunto"]) for x in rows_of(pg) if x["fTras"] == Z(16)]
    check("16 como apoyo en oficina sin km", d16 == [(59412, 59412, "Apoyo en oficina")], d16)
    iss = pg.locator("#audit .issue").filter(has_text="apoyo en oficina")
    check("avisa km en apoyo en oficina", iss.count() == 1, pg.locator("#audit").inner_text()[:300])
    iss.locator("button").first.click(); pg.wait_for_timeout(1500)
    d18 = [(x["kmIni"], x["kmFin"]) for x in rows_of(pg) if x["fTras"] == Z(18)]
    check("los 2 km pasan al tramo anterior", d18 == [(59412, 59589), (59589, 59589), (59589, 59601)], d18)
    pg.click("#t-reg"); pg.wait_for_timeout(400)
    c16 = pg.locator("#cal .cday").nth(15)
    check("calendario muestra oficina", "ofi" in (c16.get_attribute("class") or "") and "ofic" in c16.inner_text(), c16.get_attribute("class"))
    check("sin errores", not errs, errs); b.close()
    # hoy sin vehículo desde Inicio de día
    b, pg, errs = open_app(p, rows[:2], {"tracking": False})
    pg.click("#actStart"); pg.wait_for_timeout(300); pg.click("#sheet button:has-text('Hoy no uso el vehículo')"); pg.wait_for_timeout(300)
    pg.click("#sheet button:has-text('Apoyo en oficina')"); pg.wait_for_timeout(1200)
    hoy = [(x["kmIni"], x["kmFin"], x["asunto"]) for x in rows_of(pg) if x["fTras"] == T]
    check("hoy apoyo en oficina con el mismo km", len(hoy) == 1 and hoy[0][0] == hoy[0][1] and hoy[0][2] == "Apoyo en oficina" and pg.inner_text("#dayPill").upper() == "OFICINA", (hoy, pg.inner_text("#dayPill")))
    check("sin errores", not errs, errs); b.close()

with sync_playwright() as p:
    t_inteligencia(p)
    t_sin_ajustes(p)
    t_sin_vehiculo(p)
    t_cronologia(p)
    t_dias_atrasados(p); t_dias_atrasados(p, v10=True)
    t_reabrir(p); t_paradas_y_cierre(p); t_paradas_y_cierre(p, v9=True); t_km_en_cadena(p)
shutil.rmtree(SIM, ignore_errors=True)
print("\n" + ("TODAS LAS PRUEBAS PASARON" if not FAILS else f"{len(FAILS)} PRUEBA(S) FALLARON: " + ", ".join(FAILS)))
sys.exit(1 if FAILS else 0)
