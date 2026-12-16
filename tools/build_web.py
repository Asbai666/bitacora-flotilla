#!/usr/bin/env python3
"""Une las partes de app/src/web/*.js (en orden por nombre) en app/src/main/assets/app.js.

La app carga un solo archivo; el código se edita por partes para que sea más fácil de mantener.
  python3 tools/build_web.py          → genera app.js
  python3 tools/build_web.py --check  → falla si app.js no coincide con las partes (lo usa GitHub Actions)
"""
import sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
parts = sorted((root / "app/src/web").glob("*.js"))
out = root / "app/src/main/assets/app.js"
text = "".join(p.read_text(encoding="utf-8") for p in parts)
if "--check" in sys.argv:
    if out.read_text(encoding="utf-8") != text:
        sys.exit("app.js no coincide con app/src/web/*.js: corre  python3 tools/build_web.py  y vuelve a subir.")
    print(f"app.js al día ({len(parts)} partes)")
else:
    out.write_text(text, encoding="utf-8"); print(f"app.js generado desde {len(parts)} partes")
