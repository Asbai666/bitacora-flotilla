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

def open_app(p, rows, extra=None):
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 400, "height": 860})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/tile.openstreetmap.org/**", lambda r: r.abort())
    pg.goto(f"file://{SIM}/index.html"); pg.evaluate("localStorage.clear()")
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
        check(choice + ": grabando otra vez", pg.inner_text("#dayPill").upper() == "GRABANDO" and pg.evaluate("__S.tracking"))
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
    pg.locator(".rec").filter(has_text="Comida").first.click(); pg.wait_for_timeout(300)
    pg.fill("#e_kmFin", "56962"); pg.click("#sheet button:has-text('Guardar cambios')"); pg.wait_for_timeout(800)
    pg.locator("#banners .banner").first.locator("button").nth(1).click(); pg.wait_for_timeout(1200)
    got = [(x["r"], x["kmIni"], x["kmFin"]) for x in rows_of(pg)]
    check("cadena recorrida +2", got[1:] == [(10, 56950, 56962), (11, 56962, 57002), (12, 57002, 57012), (13, 57012, "")], got)
    check("tramo abierto actualizado", day_of(pg)["entry"]["kmIni"] == "57012")
    pg.click("#btnReport"); pg.wait_for_timeout(300)
    check("reporte del mes", "Km por día".upper() in pg.inner_text("#sheet").upper())
    check("sin errores", not errs, errs); b.close()

with sync_playwright() as p:
    t_reabrir(p); t_paradas_y_cierre(p); t_paradas_y_cierre(p, v9=True); t_km_en_cadena(p)
shutil.rmtree(SIM, ignore_errors=True)
print("\n" + ("TODAS LAS PRUEBAS PASARON" if not FAILS else f"{len(FAILS)} PRUEBA(S) FALLARON: " + ", ".join(FAILS)))
sys.exit(1 if FAILS else 0)
