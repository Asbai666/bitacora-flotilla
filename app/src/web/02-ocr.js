// ---------- lectura de fotos (texto reconocido en el teléfono) ----------
// El reconocimiento se hace en varias versiones de la foto (v): original, alto contraste, invertida y centro ampliado.
// En pantallas de 7 segmentos se confunden letras con dígitos: O→0, I/l→1, S→5, B→8, Z→2, G/b→6, g/q→9.
const CONF = { O: "0", o: "0", Q: "0", D: "0", U: "0", I: "1", l: "1", "|": "1", "!": "1", i: "1", S: "5", s: "5", B: "8", Z: "2", z: "2", G: "6", b: "6", g: "9", q: "9", T: "7" };
function fixDigits(tok) {
  const t = tok.replace(/[^0-9A-Za-z|!]/g, "");
  if (t.length < 3 || t.length > 8) return tok;
  const real = (t.match(/\d/g) || []).length, conf = t.split("").filter(c => CONF[c]).length;
  if (real + conf < t.length || real < Math.ceil(t.length / 3)) return tok;
  return t.split("").map(c => CONF[c] || c).join("");
}
function rowsOf(lines) {
  // une piezas de texto a la misma altura (el odómetro a veces sale partido: "56" "565")
  const byV = {};
  lines.forEach(l => (byV[l.v || 0] = byV[l.v || 0] || []).push(l));
  const out = [];
  Object.keys(byV).forEach(v => {
    const L = byV[v].slice().sort((a, b) => a.y - b.y);
    const used = new Set();
    L.forEach((l, i) => {
      if (used.has(i)) return;
      const row = [l]; used.add(i);
      L.forEach((m, j) => { if (!used.has(j) && Math.abs((m.y + m.h / 2) - (l.y + l.h / 2)) < Math.max(l.h, m.h) * 0.5) { row.push(m); used.add(j); } });
      row.sort((a, b) => a.x - b.x);
      out.push({ v: +v, h: Math.max(...row.map(r => r.h || 0)), parts: row.map(r => r.text), text: row.map(r => r.text).join(" ") });
    });
  });
  return out;
}
function odoCands(lines, ref, regionBonus) {
  const R = ref && typeof ref === "object" ? ref : { min: ref ?? null, exp: null };
  const map = {};
  const add = (val, score, v) => { const k = String(val); const c = map[k] || (map[k] = { v: val, score: 0, seen: new Set() }); c.score = Math.max(c.score, score); c.seen.add(v); };
  const consider = (text, h, v, joined) => {
    const up = text.toUpperCase();
    if (/TRIP|ODO\s*B|RPM|°|\d:\d\d|KM\/H|MPH|AVG|PROM|L\/100|KM\/L/.test(up) && !/\bODO\b(?!\s*B)/.test(up)) return;
    const t = text.split(/\s+/).map(fixDigits).join(" ");
    (t.match(/\d[\d ,.]{1,9}\d/g) || []).forEach(raw => {
      if (/[.,]\d$/.test(raw.trim())) return;                 // 1234.5 suele ser el parcial
      const digits = raw.replace(/[^\d]/g, "");
      if (digits.length < 3 || digits.length > 7) return;
      const val = parseInt(digits, 10);
      if (val < 100) return;
      let sc = Math.min(120, h || 10) * 0.6 + (/KM/.test(up) ? 25 : 0) + (/ODO/.test(up) ? 30 : 0);
      sc += digits.length >= 5 ? 40 : digits.length === 4 ? 12 : -25;
      if (joined) sc -= 6;
      if (R.min !== null && val < R.min - 1) sc -= 60;
      if (R.exp !== null) { const dd = Math.abs(val - R.exp); sc += dd <= 15 ? 90 : dd <= 100 ? 60 : dd <= 1000 ? 15 : -30; }
      else if (R.min !== null && val >= R.min && val <= R.min + 3000) sc += 80 - Math.min(40, (val - R.min) / 50);
      add(val, sc + (regionBonus || 0), v);
    });
  };
  lines.forEach(l => consider(l.text, l.h, l.v || 0, false));
  rowsOf(lines).forEach(r => { if (r.parts.length > 1) consider(r.parts.join(""), r.h, r.v, true); });
  return Object.values(map).map(c => ({ v: c.v, score: c.score + (c.seen.size - 1) * 15 })).sort((a, b) => b.score - a.score).slice(0, 5);
}
function readOdometer(lines, ref) { const c = odoCands(lines, ref); return c.length ? c[0].v : null; }

// Tickets de bomba y vouchers: cada etiqueta (IMPORTE, LITROS, FOLIO…) se empareja con el valor que está
// en la misma línea, a su derecha (otra columna) o justo debajo; luego se comprueba importe = litros × precio.
const MES3 = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
function money_(s) {
  const t = String(s).toUpperCase().replace(/[OQ](?=\d)|(?<=\d)[OQ]/g, "0").replace(/(?<=\d)[Il]|[Il](?=\d)/g, "1").replace(/\$\s+/g, "$");
  const m = t.match(/\$?\s*(\d{1,3}(?:[,\s]\d{3})+|\d+)\s*[.,]\s*(\d{2,3})(?!\d)/);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/[,\s]/g, "") + "." + m[2]);
  return isNaN(v) ? null : v;
}
function readTicketOne(lines) {
  const items = lines.map(l => ({ t: String(l.text || "").toUpperCase(), x: l.x || 0, y: l.y || 0, h: Math.max(8, l.h || 20), w: l.w || 300 }))
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const cy = it => it.y + it.h / 2;
  // valor de una etiqueta: resto de su línea → misma altura a la derecha → la línea de abajo
  const near = (res, fn, bad) => {
    for (const re of res) for (const it of items) {
      if (!re.test(it.t) || (bad && bad.test(it.t))) continue;
      const rest = fn(it.t.replace(re, " "));
      if (rest !== null && rest !== undefined) return rest;
      const right = items.filter(o => o !== it && o.x > it.x && Math.abs(cy(o) - cy(it)) < Math.max(o.h, it.h) * .65).sort((a, b) => a.x - b.x);
      for (const o of right) { const v = fn(o.t); if (v !== null && v !== undefined) return v; }
      const below = items.filter(o => o.y > it.y + it.h * .4 && o.y < it.y + it.h * 2.6 && o.x < it.x + it.w * 1.6 && o.x + o.w > it.x - it.w * .6);
      for (const o of below) { const v = fn(o.t); if (v !== null && v !== undefined) return v; }
    }
    return null;
  };
  const out = {};
  out.importe = near([/\bTOTAL\s*(A\s*PAGAR|M\.?N\.?)?\b/, /\bIMPORTE\b/, /\bMONTO\b/, /\bVENTA\b|\bPAGAR\b|\bCARGO\b/], money_, /SUB\s*TOTAL|\bIVA\b|IEPS|PRECIO/);
  out.litros = near([/\bLITROS?\b/, /\bLTS?\.?\b/, /\bVOLUMEN\b|\bVOL\.?\b/, /\bCANTIDAD\b|\bCANT\.?\b/], s => { const v = money_(s); return v !== null && v > 0 && v < 400 ? v : null; });
  if (out.litros === null) for (const it of items) { const m = it.t.match(/(\d{1,3}[.,]\d{2,3})\s*(L|LT|LTS|LITROS)\b/); if (m) { out.litros = parseFloat(m[1].replace(",", ".")); break; } }
  out.precio = near([/\bPRECIO\b|P\.?\s*UNIT|\$\s*\/\s*L(T|TS)?\b|\bP\/L\b/], s => { const v = money_(s); return v !== null && v > 10 && v < 60 ? v : null; });
  if (out.importe === null) { let best = null; items.forEach(it => { if (/\$/.test(it.t) && !/SUB\s*TOTAL|\bIVA\b|IEPS|PRECIO|\/\s*L/.test(it.t)) { const v = money_(it.t); if (v !== null && v < 20000 && (best === null || v > best)) best = v; } }); out.importe = best; }
  if (out.litros === null) for (const it of items) { const m = it.t.match(/(?<![\d$.,])(\d{1,3}[.,]\d{3})(?![\d])/); if (m && !/\$/.test(it.t)) { const v = parseFloat(m[1].replace(",", ".")); if (v > 0 && v < 400) { out.litros = v; break; } } }
  // coherencia: importe ≈ litros × precio (gana el dato que cuadra; se calcula el que falta)
  const { importe: I, litros: Lt, precio: P } = out;
  if (I && Lt && P && Math.abs(I - Lt * P) > Math.max(2, I * .03)) {
    if (Math.abs(I / P - Lt) > Lt * .2) out.litros = Math.round(I / P * 1000) / 1000;
  }
  if (out.litros === null && out.importe && out.precio) out.litros = Math.round(out.importe / out.precio * 1000) / 1000;
  if (out.importe === null && out.litros && out.precio) out.importe = Math.round(out.litros * out.precio * 100) / 100;
  // fecha y hora
  const allT = items.map(i => i.t);
  for (const s of allT) {
    let m = s.match(/(20\d\d)[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) { out.fecha = m[1] + "-" + pad(m[2]) + "-" + pad(m[3]); break; }
    m = s.match(/(?<!\d)(\d{1,2})\s*[\/\-.]\s*(\d{1,2}|[A-Z]{3})\s*[\/\-.]\s*(\d{2,4})(?!\d)/);
    if (m) {
      let y = +m[3]; if (y < 100) y += 2000;
      const mo = /^\d+$/.test(m[2]) ? +m[2] : MES3.indexOf(m[2]) + 1, d = +m[1];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2020 && y <= 2099) { out.fecha = y + "-" + pad(mo) + "-" + pad(d); break; }
    }
  }
  for (const s of allT) {
    const m = s.match(/(?<![\d.,$])([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*[0-5]\d)?\s*(A\.?\s?M\.?|P\.?\s?M\.?)?(?![\d.,])/);
    if (m && !/\$|LITRO|TOTAL|IMPORTE|PRECIO/.test(s)) { let h = +m[1]; const pm = m[3] && /P/.test(m[3]); if (pm && h < 12) h += 12; if (m[3] && !pm && h === 12) h = 0; out.hora = pad(h) + ":" + m[2]; break; }
  }
  // folio / número de ticket o transacción (al menos 4 dígitos)
  const code = s => { const m = String(s).replace(/[:#.]/g, " ").match(/\b([A-Z]{0,3}-?\d[\dA-Z\-]{3,})\b/); return m && (m[1].match(/\d/g) || []).length >= 4 ? m[1] : null; };
  out.folio = near([/\bFOLIO\b/, /\bNO\.?\s*(DE\s*)?TICKET\b|\bTICKET\b|\bTKT\b/, /TRANSACCI[OÓ]N|\bTRANS\b|\bTRX\b/, /OPERACI[OÓ]N|\bOPER\b|\bNO\.?\s*OP\b/, /\bREF(ERENCIA)?\b|\bAUT(ORIZACI[OÓ]N)?\b|\bNO\.?\s*AUT\b/], code);
  out.factura = near([/\bFACTURA\b/], code);
  return out;
}
function readTicket(lines) {
  const byV = {}; lines.forEach(l => (byV[l.v || 0] = byV[l.v || 0] || []).push(l));
  const res = Object.keys(byV).sort().map(v => readTicketOne(byV[v]));
  const out = {};
  // por campo, el valor que más versiones de la foto coinciden en leer
  ["importe", "litros", "precio", "fecha", "hora", "folio", "factura"].forEach(k => {
    const votes = {}; res.forEach(r => { if (r[k] !== null && r[k] !== undefined) votes[r[k]] = (votes[r[k]] || 0) + 1; });
    const best = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
    out[k] = best === undefined ? null : (typeof res.find(r => String(r[k]) === best)[k] === "number" ? +best : best);
  });
  return out;
}

