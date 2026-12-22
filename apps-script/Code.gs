/**
 * Bitácora Flotilla — servicio para la app Android (multiusuario).
 * Se pega en: Hoja "Bitácora Flotilla" del coordinador → Extensiones → Apps Script.
 * Implementar → Nueva implementación → Aplicación web
 *   Ejecutar como: Yo   ·   Quién tiene acceso: Cualquier usuario
 *
 * Cada técnico se registra desde la app (nombre, No. de empleado, correo, placas): el servicio le crea
 * su propia bitácora copiando una plantilla limpia, en la carpeta "Bitácoras por usuario" del Drive del
 * coordinador, y se la comparte a su correo. Cada petición trae la clave del usuario y solo toca su hoja.
 * La hoja "Bitácora Flotilla – Usuarios" (misma carpeta raíz) lista a todos con sus enlaces.
 */

const CONFIG = {
  TOKEN: 'hjS36zxuCyNVX7H2pNeZKx2Z',                       // mismo valor que en la app
  SHEET_ID: '11VXRMhswSoNfCqnZiAGv_KgrWUqGpeRfmNSDLqEk4v0',
  FOLDER_ID: '1mgISCQa_doMf-vZWSCGjhrqIhX0m-qvx',          // "Bitácora Flotilla - Evidencias"
  OWNER: '65071932',         // No. de empleado del coordinador: al registrarse usa la bitácora original (SHEET_ID)
  TAB: 'Bitácora',
  EVIDENCE_TABS: ['1a Evidencia', '2a Evidencia', '3a Evidencia'],
  FIRST_ROW: 9,              // primera fila de captura; la última se calcula (fila anterior a TOTAL)
  REST_LABEL: 'DÍA DE DESCANSO'
};

// Recuadros de las pestañas de Evidencia (fila, columna, filas, columnas)
const BOXES = {
  ticketCar:   { row: 3,  col: 1, rows: 10, cols: 3 },   // TICKET CAR (voucher de cobro)  A3:C12
  odometro:    { row: 3,  col: 4, rows: 10, cols: 3 },   // ODOMETRO     D3:F12
  ticketBomba: { row: 14, col: 1, rows: 10, cols: 3 },   // TICKET BOMBA A14:C23
  respaldo:    { row: 14, col: 4, rows: 10, cols: 3 }    // RESPALDO     D14:F23
};

function doGet() {
  return json_({ ok: true, service: 'bitacora-flotilla' });
}

const NO_LOCK = ['xlsx', 'team'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const req = JSON.parse(e.postData.contents || '{}');
    if (req.token !== CONFIG.TOKEN) return json_({ ok: false, error: 'Clave de acceso incorrecta' });
    // Solo las acciones que escriben en la hoja esperan el candado. Exportar a Excel y consultar el equipo
    // no lo usan: así una exportación lenta no frena a nadie y nadie la frena a ella.
    if (NO_LOCK.indexOf(req.action) < 0 && !lock.tryLock(90000))
      return json_({ ok: false, busy: true, error: 'La bitácora está ocupada guardando otro registro. Intenta de nuevo en unos segundos.' });
    if (req.action === 'register') return json_(register_(req));
    CTX = req.key ? user_(req.key) : null;      // sin clave: apps anteriores del coordinador → bitácora original
    if (CTX && ['save', 'saveMany', 'saveDay', 'carga', 'rest'].indexOf(req.action) >= 0) touch_();
    switch (req.action) {
      case 'ping':   fixTotals_(sh_()); return json_({ ok: true, version: SERVICE_VERSION, owner: isOwner_(), user: CTX ? { nombre: CTX.nombre, empleado: CTX.emp, sheetUrl: sheetUrl_() } : null });
      case 'insert': return json_(insert_(req));
      case 'team':   return json_(team_());
      case 'xlsx':   return json_(xlsx_(req));
      case 'carga':  return json_(carga_(req));
      case 'read':   { const fx = maybeFixEvidence_(); const r = read_(); if (fx && fx.moved) r.evidenceFixed = fx; r.state = state_({}).state; return json_(r); }
      case 'saveMany': return json_(saveMany_(req));
      case 'saveDay': return json_(saveDay_(req));
      case 'state':  return json_(state_(req));
      case 'selfUpdate': return json_(selfUpdate_(req));
      case 'earth': return json_(Object.assign({ ok: true }, earthExport_(req.date || '')));
      case 'review': return json_(Object.assign({ ok: true }, cuadrar_(sh_(), { apply: req.apply !== false, tz: ss_().getSpreadsheetTimeZone() })));
      case 'save':   return json_(save_(req));
      case 'rest':   return json_(rest_(req));
      case 'delete': return json_(del_(req));
      case 'header': return json_(header_(req));
      case 'track':  return json_(track_(req));
      default:       return json_({ ok: false, error: 'Acción desconocida: ' + req.action });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// ---------- usuario de la petición ----------
let CTX = null, SS = null;
const PROPS = PropertiesService.getScriptProperties();
function sheetId_() { return CTX ? CTX.sheet : CONFIG.SHEET_ID; }
function isOwner_() { return !CTX || CTX.emp === CONFIG.OWNER; }
function sheetUrl_() { return 'https://docs.google.com/spreadsheets/d/' + sheetId_() + '/edit'; }
function rootFolder_() { return DriveApp.getFolderById(CTX ? CTX.folder : CONFIG.FOLDER_ID); }
function user_(key) {
  const s = PROPS.getProperty('k:' + key);
  if (!s) throw new Error('USUARIO_NO_REGISTRADO: tu registro ya no existe; vuelve a registrarte en la app.');
  return JSON.parse(s);
}

// ---------- utilidades ----------
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function ss_() { if (!SS) SS = SpreadsheetApp.openById(sheetId_()); return SS; }
function sh_() { return ss_().getSheetByName(CONFIG.TAB); }
function blank_(v) { return v === '' || v === null || v === undefined; }
function num_(v) {
  if (blank_(v)) return '';
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? '' : n;
}
function date_(iso) {                       // "2026-10-30" → fecha real (mediodía evita saltos de zona)
  if (!iso) return '';
  const p = String(iso).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
}
function iso_(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  return '';
}
// Fila de totales ("TOTAL" en la columna B) y última fila de captura
function totalsRow_(sh) {
  const col = sh.getRange(CONFIG.FIRST_ROW, 2, sh.getMaxRows() - CONFIG.FIRST_ROW + 1, 1).getValues();
  for (let i = 0; i < col.length; i++) if (String(col[i][0]).trim().toUpperCase() === 'TOTAL') return CONFIG.FIRST_ROW + i;
  return rebuildTotals_(sh);
}
// Si alguien borró la fila de TOTAL, se vuelve a crear después del último registro (mínimo 28 filas de captura)
function rebuildTotals_(sh) {
  const f = CONFIG.FIRST_ROW, n = sh.getMaxRows() - f + 1;
  const data = sh.getRange(f, 1, n, 15).getValues();
  let last = f - 1;
  data.forEach((r, i) => { if (rowFilled_(r)) last = f + i; });
  const tot = Math.max(last + 1, f + 28);
  if (tot + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), tot + 1 - sh.getMaxRows());
  sh.getRange(tot, 2).setValue('TOTAL');
  sh.getRange(tot, 6).setValue('KILOMETROS RECORRIDOS:');
  sh.getRange(tot, 10).setValue('RENDIMIENTO (Km/Lt) =');
  sh.getRange(tot + 1, 7).setValue('KILOMETRAJE FINAL - (MENOS) KILOMETRAJE INICIAL');
  sh.getRange(tot + 1, 10).setValue('KILOMETROS RECORRIDOS / (ENTRE) LITROS');
  sh.getRange(tot, 3).setFormula('=SUM(C' + f + ':C' + (tot - 1) + ')');
  sh.getRange(tot, 4).setFormula('=SUM(D' + f + ':D' + (tot - 1) + ')');
  sh.getRange(tot, 9).setFormula('=SUM(I' + f + ':I' + (tot - 1) + ')');
  sh.getRange(tot, 13).setFormula('=IFERROR(I' + tot + '/D' + tot + ',0)');
  return tot;
}
function lastRow_(sh) { return totalsRow_(sh) - 1; }

// Agrega filas antes de TOTAL con el mismo formato y actualiza las sumas
function addRows_(sh, howMany) {
  const tot = totalsRow_(sh);
  sh.insertRowsBefore(tot, howMany);
  const model = sh.getRange(tot - 1, 1, 1, 15);
  for (let i = 0; i < howMany; i++) {
    const r = tot + i;
    model.copyTo(sh.getRange(r, 1, 1, 15), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    try { sh.getRange(r, 10, 1, 2).merge(); } catch (e) {}
    sh.setRowHeight(r, sh.getRowHeight(tot - 1));
  }
  fixTotals_(sh);
}
function fixTotals_(sh) {
  const tot = totalsRow_(sh), last = tot - 1, f = CONFIG.FIRST_ROW;
  sh.getRange(tot, 3).setFormula('=SUM(C' + f + ':C' + last + ')');
  sh.getRange(tot, 4).setFormula('=SUM(D' + f + ':D' + last + ')');
  sh.getRange(tot, 9).setFormula('=SUM(I' + f + ':I' + last + ')');
  sh.getRange(tot, 13).setFormula('=IFERROR(I' + tot + '/D' + tot + ',0)');
  sh.getRange(f, 2, last - f + 1, 1).setNumberFormat('dd/mm/yyyy');
  sh.getRange(f, 6, last - f + 1, 1).setNumberFormat('dd/mm/yyyy');
}

function rowFilled_(r) { return [0, 1, 2, 3, 4, 5, 6, 7, 9, 11, 12, 13, 14].some(i => !blank_(r[i])); }

// ---------- lectura ----------
function read_() {
  const sh = sh_();
  const head = sh.getRange('A5:O5').getValues()[0];
  const last = lastRow_(sh);
  const data = sh.getRange(CONFIG.FIRST_ROW, 1, last - CONFIG.FIRST_ROW + 1, 15).getValues();
  const rows = [];
  let firstFree = null, lastKm = null;
  data.forEach((r, i) => {
    const row = CONFIG.FIRST_ROW + i;
    const filled = rowFilled_(r);
    if (!filled) { if (firstFree === null) firstFree = row; return; }
    const o = {
      r: row, factura: String(r[0]), fCarga: iso_(r[1]), importe: num_(r[2]), litros: num_(r[3]),
      ticket: String(r[4]), fTras: iso_(r[5]), kmIni: num_(r[6]), kmFin: num_(r[7]),
      asunto: String(r[9]), de: String(r[11]), deC: String(r[12]), a: String(r[13]), aC: String(r[14])
    };
    if (o.kmFin !== '') lastKm = o.kmFin; else if (o.kmIni !== '') lastKm = o.kmIni;
    rows.push(o);
  });
  const arch = archives_();
  if (lastKm === null && arch.lastKm !== undefined) lastKm = arch.lastKm;
  return {
    ok: true, owner: isOwner_(),
    header: { mes: String(head[1]), usuario: String(head[6]), placas: String(head[11]), tag: String(head[14]) },
    rows: rows, firstFree: firstFree, lastKm: lastKm, capacity: last - CONFIG.FIRST_ROW + 1,
    archives: Object.keys(arch.months || {}).sort().reverse()
  };
}

function pickRow_(sh, requested) {
  const last = lastRow_(sh);
  if (requested) {
    const r = Number(requested);
    if (r < CONFIG.FIRST_ROW || r > last) throw new Error('Fila fuera del rango de captura (' + CONFIG.FIRST_ROW + '–' + last + ')');
    return r;
  }
  const data = sh.getRange(CONFIG.FIRST_ROW, 1, last - CONFIG.FIRST_ROW + 1, 15).getValues();
  let lastFilled = -1;
  data.forEach((r, i) => { if (rowFilled_(r)) lastFilled = i; });
  if (lastFilled + 1 < data.length) return CONFIG.FIRST_ROW + lastFilled + 1;
  // sin filas libres: se agrega una fila nueva antes de TOTAL con el mismo formato
  addRows_(sh, 1);
  return last + 1;
}

// Escribe la fila exactamente con las columnas de la hoja (A–O).
// Si el registro no trae datos de carga (A–E), se respetan los que ya tenga la fila.
function writeRow_(sh, r, e) {
  const hasCarga = ['factura', 'fCarga', 'importe', 'litros', 'ticket'].some(k => Object.prototype.hasOwnProperty.call(e, k));
  if (hasCarga) sh.getRange(r, 1, 1, 5).setValues([[
    e.factura || '',                 // A  NO. FACTURA
    date_(e.fCarga),                 // B  FECHA DE CARGA
    num_(e.importe),                 // C  IMPORTE (PESOS $)
    num_(e.litros),                  // D  CANTIDAD (LITROS)
    e.ticket || ''                   // E  # DE TICKET O FOLIO
  ]]);
  sh.getRange(r, 6, 1, 3).setValues([[
    date_(e.fTras),                  // F  FECHA TRASLADO
    num_(e.kmIni),                   // G  KILOMETRAJE INICIAL
    num_(e.kmFin)                    // H  KILOMETRAJE FINAL
  ]]);
  sh.getRange(r, 2).setNumberFormat('dd/mm/yyyy');
  sh.getRange(r, 6).setNumberFormat('dd/mm/yyyy');
  sh.getRange(r, 9).setFormula('=IF(OR(G' + r + '="",H' + r + '=""),"",H' + r + '-G' + r + ')'); // I KM RECORRIDO
  sh.getRange(r, 10).setValue(e.asunto || '');   // J  ASUNTO (J:K combinadas)
  sh.getRange(r, 12, 1, 4).setValues([[e.de || '', e.deC || '', e.a || '', e.aC || '']]); // L–O TRASLADO
}

// ---------- guardar registro ----------
// Nunca se guarda un tramo con km final menor que el inicial
function validate_(e) {
  const a = num_(e.kmIni), b = num_(e.kmFin);
  if (a !== '' && b !== '' && b < a) throw new Error('El km final (' + b + ') es menor que el inicial (' + a + '). Revisa la lectura del odómetro.');
}
// Aviso si el km inicial no es el km final de la fila anterior
function continuity_(sh, r) {
  if (r <= CONFIG.FIRST_ROW) return null;
  const rows = sh.getRange(CONFIG.FIRST_ROW, 1, r - CONFIG.FIRST_ROW + 1, 15).getValues();
  const cur = rows[rows.length - 1];
  for (let i = rows.length - 2; i >= 0; i--) {
    if (!rowFilled_(rows[i])) continue;
    const prevFin = num_(rows[i][7]), ini = num_(cur[6]);
    if (prevFin === '' || ini === '' || prevFin === ini) return null;
    return 'El km inicial (' + ini + ') no coincide con el final de la fila ' + (CONFIG.FIRST_ROW + i) + ' (' + prevFin + ').';
  }
  return null;
}

// Varias filas de un solo envío (v10): paradas detectadas juntas, asuntos completados en lote y km corregidos en cadena.
// Cada elemento es { row, entry }; sin row se escribe en la siguiente fila libre, en orden. Sin fotos.
function saveMany_(req) {
  const sh = sh_();
  const items = req.items || [];
  items.forEach(it => validate_(it.entry || {}));
  let archived = null;
  const rows = [];
  items.forEach(it => {
    const e = it.entry || {};
    if (!it.row && !archived) archived = ensureMonth_(sh, e.fTras || e.fCarga) || true;
    const r = pickRow_(sh, it.row);
    writeRow_(sh, r, e);
    rows.push(r);
  });
  SpreadsheetApp.flush();
  const warn = rows.length ? continuity_(sh, rows[rows.length - 1]) : null;
  return { ok: true, rows: rows, warn: warn, archived: archived && archived !== true ? archived : null };
}

// Día completo en su lugar (v11): para días atrasados. Las filas se escriben en orden de fecha, aunque ya
// haya días posteriores capturados: se insertan después del último registro con fecha anterior o igual.
// Con replace:true primero se quitan las filas que ya tenga ese día (si alguna trae una carga, no se toca nada).
function isoAny_(v) {
  if (v instanceof Date && !isNaN(v)) return iso_(v);
  const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : String(v || '').slice(0, 10);
}
function saveDay_(req) {
  const sh = sh_(), date = String(req.date || ''), entries = req.entries || [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Fecha no válida');
  const mes = sheetMonth_(sh);
  if (mes && mes !== date.slice(0, 7)) throw new Error('El ' + date + ' es de otro mes; esta hoja es de ' + mes + '.');
  entries.forEach(e => { e.fTras = date; validate_(e); });
  const F = CONFIG.FIRST_ROW;
  const read = () => sh.getRange(F, 1, lastRow_(sh) - F + 1, 15).getValues();
  let data = read();
  // 1) quitar las filas que ya tenga ese día
  if (req.replace) {
    const mine = [];
    data.forEach((r, i) => { if (rowFilled_(r) && isoAny_(r[5]) === date) mine.push(i); });
    if (mine.some(i => [0, 1, 2, 3, 4].some(c => !blank_(data[i][c])))) throw new Error('Ese día tiene una carga de combustible: corrígelo fila por fila desde la bitácora.');
    mine.reverse().forEach(i => del_({ row: F + i }));
    data = read();
  }
  if (!entries.length) { fixTotals_(sh); return { ok: true, rows: [] }; }
  // 2) lugar: después del último registro con fecha <= date
  let after = -1, lastFilled = -1;
  data.forEach((r, i) => { if (!rowFilled_(r)) return; lastFilled = i; const d = isoAny_(r[5] || r[1]); if (d && d <= date) after = i; });
  const n = entries.length, rows = [];
  if (after === lastFilled) {
    for (let k = 0; k < n; k++) { const r = pickRow_(sh, null); writeRow_(sh, r, entries[k]); rows.push(r); }
  } else {
    const at = F + after + 1;                     // primera fila nueva
    sh.insertRowsBefore(at, n);
    const model = sh.getRange(at + n, 1, 1, 15);
    for (let k = 0; k < n; k++) {
      model.copyTo(sh.getRange(at + k, 1, 1, 15), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      try { sh.getRange(at + k, 10, 1, 2).merge(); } catch (x) {}
      writeRow_(sh, at + k, entries[k]); rows.push(at + k);
    }
    // se quitan filas vacías antes de TOTAL para que la hoja no crezca sin necesidad
    let tot = totalsRow_(sh), quitar = n;
    while (quitar > 0 && tot - 1 > F + lastFilled + n) {
      const rr = sh.getRange(tot - 1, 1, 1, 15).getValues()[0];
      if (rowFilled_(rr)) break;
      sh.deleteRow(tot - 1); tot--; quitar--;
    }
  }
  fixTotals_(sh);
  SpreadsheetApp.flush();
  return { ok: true, rows: rows, shifted: after !== lastFilled };
}

// Estado del día guardado en Google (v10): si el teléfono pierde sus datos o se reabre un día, la app sabe
// si el día está en curso, cerrado o en descanso sin tener que adivinarlo por la última fila.
function state_(req) {
  const k = 'st:' + sheetId_();
  if (req.state) { PROPS.setProperty(k, JSON.stringify(Object.assign({}, req.state, { at: new Date().toISOString() }))); return { ok: true }; }
  const s = PROPS.getProperty(k);
  return { ok: true, state: s ? JSON.parse(s) : null };
}

function save_(req) {
  const sh = sh_();
  const e = req.entry || {};
  validate_(e);
  const archived = req.row ? null : ensureMonth_(sh, e.fTras || e.fCarga);
  const r = pickRow_(sh, req.row);
  writeRow_(sh, r, e);
  SpreadsheetApp.flush();
  const warn = continuity_(sh, r);

  // fotos a Drive
  const folder = monthFolder_(e.fTras || e.fCarga);
  const links = {};
  const boxes = [];
  (req.photos || []).forEach(p => {
    if (!p || !p.b64) return;
    const blob = Utilities.newBlob(Utilities.base64Decode(p.b64), 'image/jpeg', p.name || (p.slot + '.jpg'));
    const f = folder.createFile(blob);
    links[p.slot] = f.getUrl();
    if (p.box && p.small) boxes.push({ box: p.box, b64: p.small, name: p.name });
  });

  // pestaña de evidencia cuando hay carga
  let evidenceTab = null;
  if (boxes.length && num_(e.importe) !== '' && num_(e.importe) > 0) {
    const data = sh.getRange(CONFIG.FIRST_ROW, 3, lastRow_(sh) - CONFIG.FIRST_ROW + 1, 1).getValues();
    const cargas = [];
    data.forEach((v, i) => { if (num_(v[0]) !== '' && num_(v[0]) > 0) cargas.push(CONFIG.FIRST_ROW + i); });
    const idx = cargas.indexOf(r);
    if (idx >= 0 && idx < CONFIG.EVIDENCE_TABS.length) {
      const ev = ss_().getSheetByName(CONFIG.EVIDENCE_TABS[idx]);
      if (ev) {
        ev.getRange('I4').setValue(num_(e.litros));     // Litros
        ev.getRange('J4').setValue(num_(e.importe));    // Montos
        ev.getRange('I5').setValue(date_(e.fCarga));    // Fecha
        boxes.forEach(b => placeImage_(ev, BOXES[b.box], b.b64, b.name));
        evidenceTab = ev.getName();
      }
    }
  }
  return { ok: true, row: r, links: links, evidenceTab: evidenceTab, warn: warn, archived: archived };
}

// La foto va DENTRO de la celda del recuadro (celdas combinadas): así se ve igual en la app de Sheets del
// celular y en la computadora. Si Google no acepta la imagen en celda, se usa una imagen flotante.
const inBox_ = (box, c) => c.getRow() >= box.row && c.getRow() < box.row + box.rows && c.getColumn() >= box.col && c.getColumn() < box.col + box.cols;
function placeImage_(sheet, box, b64, name) {
  if (!box) return;
  sheet.getImages().forEach(img => { if (inBox_(box, img.getAnchorCell())) img.remove(); });   // flotantes anteriores
  if (setCellImage_(sheet, box, b64, name)) return;
  floatImage_(sheet, box, Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', name || 'evidencia.jpg'));
}
// Imagen flotante que ocupa todo el recuadro (sin deformarla) y centrada en él
function floatImage_(sheet, box, blob) {
  let w = 0, h = 0;
  for (let c = 0; c < box.cols; c++) w += sheet.getColumnWidth(box.col + c);
  for (let r = 0; r < box.rows; r++) h += sheet.getRowHeight(box.row + r);
  const img = sheet.insertImage(blob, box.col, box.row);
  const iw = img.getWidth(), ih = img.getHeight();
  const s = Math.min((w - 4) / iw, (h - 4) / ih);
  const nw = Math.round(iw * s), nh = Math.round(ih * s);
  img.setWidth(nw).setHeight(nh).setAnchorCellXOffset(Math.max(2, Math.round((w - nw) / 2))).setAnchorCellYOffset(Math.max(2, Math.round((h - nh) / 2)));
}
// Copia temporal para exportar: las fotos en celda pasan a flotantes del tamaño de su recuadro
function exportCopy_(srcId) {
  SpreadsheetApp.flush();
  const copy = DriveApp.getFileById(srcId).makeCopy('_exportar_' + Date.now(), rootFolder_());
  const ss = SpreadsheetApp.openById(copy.getId());
  const tok = ScriptApp.getOAuthToken();
  ss.getSheets().forEach(ev => {
    if (!/^\d+a Evidencia$/.test(ev.getName())) return;
    const f = ev.getRange('I5').getValue();
    const iso = f instanceof Date && !isNaN(f) ? Utilities.formatDate(f, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd') : '';
    Object.keys(BOXES).forEach(k => {
      const box = BOXES[k], cell = ev.getRange(box.row, box.col), v = cell.getValue();
      if (!v || typeof v !== 'object' || typeof v.getContentUrl !== 'function') return;   // no es foto en celda
      let blob = null;
      try {
        const r = UrlFetchApp.fetch(v.getContentUrl(), { headers: { Authorization: 'Bearer ' + tok }, muteHttpExceptions: true });
        if (r.getResponseCode() === 200) blob = r.getBlob();
      } catch (e) {}
      if (!blob && iso) { const file = findPhoto_(iso, BOX_PHOTO[k]); if (file) { const b64 = photoB64_(file); if (b64) blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', file.getName()); } }
      if (!blob) return;
      cell.clearContent();
      floatImage_(ev, box, blob);
    });
  });
  SpreadsheetApp.flush();
  return copy.getId();
}
function setCellImage_(sheet, box, b64, name) {
  try {
    const img = SpreadsheetApp.newCellImage().setSourceUrl('data:image/jpeg;base64,' + b64)
      .setAltTextTitle(name || 'Evidencia').setAltTextDescription(name || 'Evidencia').build();
    sheet.getRange(box.row, box.col).setValue(img).setHorizontalAlignment('center').setVerticalAlignment('middle');
    return true;
  } catch (e) { return false; }
}
// Deja vacía una pestaña de Evidencia: fotos (en celda y flotantes), litros, montos, fecha y comentarios
function clearEvidence_(ev) {
  ev.getImages().forEach(i => i.remove());
  Object.keys(BOXES).forEach(k => ev.getRange(BOXES[k].row, BOXES[k].col).clearContent());
  ['I4', 'J4', 'I5'].forEach(a => ev.getRange(a).clearContent());
  const cr = commentsRow_(ev); if (cr) ev.getRange(cr, 2).clearContent();
}

// ---------- pasar a su recuadro las fotos que quedaron flotando (versiones anteriores) ----------
// Se hace una sola vez por bitácora, al leerla: busca cada foto en Drive (se guardó con su nombre)
// y la pone dentro de su recuadro; la flotante se quita.
const BOX_PHOTO = { ticketCar: ['Voucher de cobro', 'Ticket Car'], ticketBomba: ['Ticket de bomba'], odometro: ['Odómetro en la carga', 'Odómetro'], respaldo: ['Evidencia adicional'] };
function fixEvidence_() {
  const ss = ss_(); let moved = 0, missing = 0;
  ss.getSheets().forEach(ev => {
    if (!/^\d+a Evidencia$/.test(ev.getName())) return;
    const imgs = ev.getImages(); if (!imgs.length) return;
    const f = ev.getRange('I5').getValue();
    const iso = f instanceof Date && !isNaN(f) ? Utilities.formatDate(f, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd') : '';
    imgs.forEach(img => {
      const key = Object.keys(BOXES).find(k => inBox_(BOXES[k], img.getAnchorCell()));
      if (!key) return;
      const file = iso ? findPhoto_(iso, BOX_PHOTO[key]) : null;
      const b64 = file ? photoB64_(file) : null;
      if (b64 && setCellImage_(ev, BOXES[key], b64, file.getName())) { img.remove(); moved++; } else missing++;
    });
  });
  return { moved: moved, missing: missing };
}
function findPhoto_(iso, labels) {
  const it = rootFolder_().getFoldersByName(iso.slice(0, 7));
  if (!it.hasNext()) return null;
  const folder = it.next();
  for (const label of labels) {
    let best = null;
    const files = folder.searchFiles('title contains "' + iso + ' ' + label + '" and trashed = false');
    while (files.hasNext()) { const f = files.next(); if (!best || f.getDateCreated() > best.getDateCreated()) best = f; }
    if (best) return best;
  }
  return null;
}
// Versión reducida (≈1000 px) de la foto de Drive para que quepa en la celda
function photoB64_(file) {
  try {
    const tok = ScriptApp.getOAuthToken();
    const meta = JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + file.getId() + '?fields=thumbnailLink', { headers: { Authorization: 'Bearer ' + tok } }).getContentText());
    if (meta.thumbnailLink) {
      const r = UrlFetchApp.fetch(meta.thumbnailLink.replace(/=s\d+$/, '=s1000'), { headers: { Authorization: 'Bearer ' + tok }, muteHttpExceptions: true });
      if (r.getResponseCode() === 200) return Utilities.base64Encode(r.getBlob().getBytes());
    }
  } catch (e) {}
  const blob = file.getBlob();
  return blob.getBytes().length < 1500000 ? Utilities.base64Encode(blob.getBytes()) : null;
}
function maybeFixEvidence_() {
  const k = 'fx:' + sheetId_();
  if (PROPS.getProperty(k)) return null;
  const r = fixEvidence_();
  PROPS.setProperty(k, JSON.stringify(r));
  return r;
}

function monthFolder_(iso) {
  const root = rootFolder_();
  const name = (iso || Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd')).slice(0, 7);
  const it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

// ---------- carga de combustible ----------
// Escribe A–E en la fila que corresponde (sin tocar el traslado) y llena la pestaña de Evidencia
// que le toca por orden de carga en el mes: 1a, 2a, 3a… (si no existe se crea copiando la 1a).
function carga_(req) {
  const sh = sh_();
  const c = req.carga || {};
  let r = req.row ? Number(req.row) : null;
  if (r) {
    if (r < CONFIG.FIRST_ROW || r > lastRow_(sh)) throw new Error('Fila fuera del rango de captura');
  } else {
    ensureMonth_(sh, req.date || c.fCarga);
    r = pickRow_(sh, null);
    sh.getRange(r, 6).setValue(date_(req.date || c.fCarga));
    if (!blank_(c.km)) sh.getRange(r, 7, 1, 2).setValues([[num_(c.km), num_(c.km)]]);
    sh.getRange(r, 10).setValue('CARGA DE COMBUSTIBLE');
  }
  const hadCarga = num_(sh.getRange(r, 3).getValue()) !== '' && num_(sh.getRange(r, 3).getValue()) > 0;
  sh.getRange(r, 1, 1, 5).setValues([[c.factura || '', date_(c.fCarga), num_(c.importe), num_(c.litros), c.folio || '']]);
  SpreadsheetApp.flush();

  // fotos a Drive
  const folder = monthFolder_(c.fCarga || req.date);
  const links = {}, boxes = [];
  (req.photos || []).forEach(p => {
    if (!p || !p.b64) return;
    const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.b64), 'image/jpeg', p.name || (p.slot + '.jpg')));
    links[p.slot] = f.getUrl();
    if (p.box && p.small) boxes.push({ box: p.box, b64: p.small, name: p.name });
  });

  // pestaña de evidencia según el orden de la carga en el mes
  const data = sh.getRange(CONFIG.FIRST_ROW, 3, lastRow_(sh) - CONFIG.FIRST_ROW + 1, 1).getValues();
  const cargas = [];
  data.forEach((v, i) => { if (num_(v[0]) !== '' && num_(v[0]) > 0) cargas.push(CONFIG.FIRST_ROW + i); });
  const n = Math.max(1, cargas.indexOf(r) + 1);
  // carga capturada después de otras más recientes (v12): las pestañas de las cargas posteriores se recorren una
  // para que cada carga conserve su evidencia, y la de esta carga queda limpia para sus fotos
  if (!hadCarga && n < cargas.length) {
    for (let k = cargas.length; k > n; k--) {
      const src = evidenceTab_(k - 1), dst = evidenceTab_(k);
      clearEvidence_(dst);
      src.getRange(1, 1, src.getMaxRows(), src.getMaxColumns()).copyTo(dst.getRange(1, 1));
      dst.getRange('H2').setValue('CARGA ' + k);
    }
    clearEvidence_(evidenceTab_(n)); evidenceTab_(n).getRange('H2').setValue('CARGA ' + n);
  }
  const ev = evidenceTab_(n);
  ev.getRange('I4').setValue(num_(c.litros)).setNumberFormat('#,##0.000');
  ev.getRange('J4').setValue(num_(c.importe)).setNumberFormat('$#,##0.00');
  const when = dateTime_(c.fCarga, c.hora);
  ev.getRange('I5').setValue(when).setNumberFormat(c.hora ? 'dd/mm/yyyy hh:mm' : 'dd/mm/yyyy');
  const note = ['Folio: ' + (c.folio || '—'),
    'Fecha y hora: ' + Utilities.formatDate(when || new Date(), ss_().getSpreadsheetTimeZone(), c.hora ? 'dd/MM/yyyy HH:mm' : 'dd/MM/yyyy'),
    'Importe: $' + (num_(c.importe) === '' ? '—' : Number(num_(c.importe)).toFixed(2)),
    'Litros: ' + (num_(c.litros) === '' ? '—' : num_(c.litros)),
    c.km ? 'Odómetro: ' + c.km + ' km' : '',
    c.factura ? 'Factura: ' + c.factura : '',
    'Fila ' + r + ' de la Bitácora'].filter(Boolean).join(' · ');
  const cr = commentsRow_(ev);
  if (cr) ev.getRange(cr, 2).setValue(note);
  boxes.forEach(b => placeImage_(ev, BOXES[b.box], b.b64, b.name));
  return { ok: true, row: r, links: links, evidenceTab: ev.getName(), carga: n };
}

function evidenceTab_(n) {
  const name = n + 'a Evidencia';
  const ss = ss_();
  let ev = ss.getSheetByName(name);
  if (ev) return ev;
  const tpl = ss.getSheetByName(CONFIG.EVIDENCE_TABS[0]);
  ev = tpl.copyTo(ss).setName(name);
  clearEvidence_(ev);
  ev.getRange('H2').setValue('CARGA ' + n);
  ss.setActiveSheet(ev); ss.moveActiveSheet(ss.getNumSheets());
  return ev;
}

function commentsRow_(ev) {
  const col = ev.getRange(20, 1, 12, 1).getValues();
  for (let i = 0; i < col.length; i++) if (/COMENTARIOS/i.test(String(col[i][0]))) return 20 + i;
  return null;
}

function dateTime_(iso, hora) {
  if (!iso) return '';
  const p = String(iso).split('-').map(Number);
  const h = String(hora || '').match(/(\d{1,2}):(\d{2})/);
  return h ? new Date(p[0], p[1] - 1, p[2], Number(h[1]), Number(h[2]), 0) : new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
}

// ---------- copia en Excel (XLSX) para compartir ----------
// Exporta todo el libro (Bitácora y pestañas de Evidencia con sus fotos) tal como está en Google Sheets.
function xlsx_(req) {
  SpreadsheetApp.flush();
  const month = req && req.month ? String(req.month) : '';
  const arch = month ? (archives_().months || {})[month] : null;
  if (month && !arch) throw new Error('No hay copia guardada de ese mes');
  // Excel no muestra bien las fotos que van dentro de la celda (salen en miniatura): se exporta una copia
  // temporal donde cada foto se vuelve imagen flotante del tamaño de su recuadro; la copia se borra al terminar.
  const tmp = exportCopy_(arch || sheetId_());
  let res;
  try {
    const url = 'https://docs.google.com/spreadsheets/d/' + tmp + '/export?format=xlsx';
    res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  } finally { try { DriveApp.getFileById(tmp).setTrashed(true); } catch (e) {} }
  if (res.getResponseCode() !== 200) throw new Error('Google no generó el archivo XLSX (código ' + res.getResponseCode() + ')');
  const sh = arch ? SpreadsheetApp.openById(arch).getSheetByName(CONFIG.TAB) : sh_();
  const mes = String(sh.getRange('B5').getValue() || '').trim() || Utilities.formatDate(new Date(), 'America/Mexico_City', 'MM-yyyy');
  const placas = String(sh.getRange('L5').getValue() || '').trim();
  const name = 'Bitacora Flotilla ' + mes + (placas ? ' ' + placas : '') + '.xlsx';
  const bytes = res.getBlob().getBytes();
  return { ok: true, name: name, size: bytes.length, b64: Utilities.base64Encode(bytes) };
}

// Ejecuta esta función una vez desde el editor (botón ▶ Ejecutar) para dar los permisos
// (exportar a Excel y crear/compartir las bitácoras de los usuarios). También deja lista la plantilla.
// ---------- revisión y cuadre desde la hoja (v14) ----------
// Sirve para lo que se edita directamente en la hoja. Reglas:
//  · el km del odómetro al llegar (KM FINAL) es la lectura real; cada tramo empieza donde terminó el anterior
//    del mismo día, en km y en lugar. Entre días distintos solo se corrige si el km retrocede; si el odómetro
//    avanzó sin registro, se avisa (esos km se capturan como recorrido en la app).
//  · las fechas van en orden (si mover filas no cambia el orden de las cargas de combustible).
//  · KM RECORRIDO siempre es la fórmula; el domicilio se escribe igual siempre, con sus coordenadas.
//  · se avisa: km negativos, asuntos vacíos, km en descanso u oficina, "ajuste de odómetro".
// Se usa desde el menú "Bitácora Flotilla" de la hoja, al editar (solo marca en rojo) y desde la revisión de la app.
function isoTz_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : '';
}
function llc_(t) { const m = String(t || '').match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/); return m ? [+m[1], +m[2]] : null; }
function distKm_(p1, p2) { const r = x => x * Math.PI / 180, a = Math.sin(r(p2[0] - p1[0]) / 2) ** 2 + Math.cos(r(p1[0])) * Math.cos(r(p2[0])) * Math.sin(r(p2[1] - p1[1]) / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(a)); }
const HOME_RE = /^domicilio( particular)?\b|arrayanes\s*11/i;
function cuadrar_(sh, opts) {
  opts = opts || {}; const tz = opts.tz || Session.getScriptTimeZone();
  const F = CONFIG.FIRST_ROW, last = lastRow_(sh), n = last - F + 1;
  if (n < 1) return { fixes: [], issues: [] };
  let v = sh.getRange(F, 1, n, 15).getValues();
  const fixes = [], issues = [], set = (i, c, val, why) => { if (v[i][c] === val) return; v[i][c] = val; if (opts.apply) sh.getRange(F + i, c + 1).setValue(val); if (why) fixes.push('Fila ' + (F + i) + ': ' + why); };
  const fd = i => isoTz_(v[i][5], tz);
  // 1) orden por fecha
  const idx = v.map((r, i) => i).filter(i => rowFilled_(v[i]));
  const sorted = idx.slice().sort((a, b) => (fd(a) || '9') < (fd(b) || '9') ? -1 : (fd(a) || '9') > (fd(b) || '9') ? 1 : a - b);
  if (sorted.some((x, k) => x !== idx[k])) {
    const cargas = l => l.filter(i => num_(v[i][2]) !== '' && num_(v[i][2]) > 0).join(',');
    if (cargas(sorted) === cargas(idx) && opts.apply) {
      const rows = sorted.map(i => v[i].slice());
      idx.forEach((pos, k) => { rows[k][8] = ''; sh.getRange(F + pos, 1, 1, 8).setValues([rows[k].slice(0, 8)]); sh.getRange(F + pos, 10).setValue(rows[k][9]); sh.getRange(F + pos, 12, 1, 4).setValues([rows[k].slice(11, 15)]); });
      fixes.push('Filas ordenadas por fecha');
      v = sh.getRange(F, 1, n, 15).getValues();
    } else issues.push('Hay fechas fuera de orden' + (opts.apply ? ' (no se movieron para no cambiar el orden de las cargas)' : ''));
  }
  // 2) fórmula de KM RECORRIDO y formato de fechas
  const fr = sh.getRange(F, 9, n, 1).getFormulas();
  v.forEach((r, i) => { if (rowFilled_(r) && !fr[i][0] && opts.apply) { sh.getRange(F + i, 9).setFormula('=IF(OR(G' + (F + i) + '="",H' + (F + i) + '=""),"",H' + (F + i) + '-G' + (F + i) + ')'); fixes.push('Fila ' + (F + i) + ': fórmula de km recorrido'); } });
  // 3) domicilio escrito siempre igual, con coordenadas
  let homeTxt = '', homeC = '';
  v.forEach(r => { [[11, 12], [13, 14]].forEach(([t, c]) => { if (!homeTxt && /^Domicilio particular · /.test(r[t]) && r[c]) { homeTxt = r[t]; homeC = r[c]; } }); });
  if (homeTxt) v.forEach((r, i) => { if (!rowFilled_(r) || /DESCANSO/i.test(r[9])) return; [[11, 12], [13, 14]].forEach(([t, c]) => {
    if (HOME_RE.test(String(r[t] || '').trim()) && (r[t] !== homeTxt || !r[c])) { set(i, t, homeTxt); set(i, c, homeC, 'domicilio con su nombre y coordenadas'); }
  }); });
  // 4) cadena de km y de lugares
  let p = -1;
  v.forEach((r, i) => {
    if (!rowFilled_(r) || /DESCANSO/i.test(r[9]) && num_(r[6]) === '') return;
    const ki = num_(r[6]), kf = num_(r[7]);
    if (p >= 0) {
      const pf = num_(v[p][7]), same = fd(p) && fd(p) === fd(i);
      if (pf !== '' && ki !== '' && ki !== pf) {
        if ((same || ki < pf) && (kf === '' || kf >= pf)) set(i, 6, pf, 'km inicial ' + ki + ' → ' + pf + ' (empieza donde terminó el tramo anterior)');
        else if (ki > pf) issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): faltan ' + (ki - pf) + ' km sin registrar desde la fila ' + (F + p));
        else issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): el km retrocede (' + pf + ' → ' + ki + ')');
      }
      if (same && v[p][13] && r[11] !== v[p][13] && !/DESCANSO/i.test(r[9])) {
        // solo si los km del tramo alcanzan para ir de donde llegó el anterior a donde llega este; si no, se avisa
        const pa = llc_(v[p][14]), ca = llc_(r[14]), km = num_(r[7]) - num_(v[i][6]);
        if (!pa || !ca || isNaN(km) || km >= distKm_(pa, ca) * 0.9) { set(i, 11, v[p][13]); set(i, 12, v[p][14], 'sale de donde llegó el tramo anterior (' + String(v[p][13]).slice(0, 40) + ')'); }
        else issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): sale de "' + String(r[11]).slice(0, 30) + '" pero el tramo anterior llegó a "' + String(v[p][13]).slice(0, 30) + '"; revisa cuál de los dos lugares es el correcto');
      }
    }
    const ki2 = num_(v[i][6]);
    if (ki2 !== '' && kf !== '' && kf < ki2) issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): km final menor que el inicial');
    if ((ki2 !== '' || kf !== '') && !String(r[9] || '').trim()) issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): sin asunto');
    if (/DESCANSO|APOYO EN OFICINA/i.test(r[9]) && ki2 !== '' && kf !== '' && kf !== ki2) issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): ' + (kf - ki2) + ' km en descanso u oficina');
    if (/AJUSTE/i.test(r[9])) issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): dice "ajuste de odómetro"');
    if (kf !== '' || ki2 !== '') p = i;
  });
  // km contra la distancia entre los lugares: no se puede recorrer menos que la línea recta
  const ll = llc_, dist = distKm_;
  v.forEach((r, i) => { const a = ll(r[12]), b = ll(r[14]), ki = num_(r[6]), kf = num_(r[7]); if (!a || !b || ki === '' || kf === '') return; const dd = dist(a, b), km = kf - ki;
    if (dd >= 2 && km < dd * 0.9) issues.push('Fila ' + (F + i) + ' (' + fd(i) + '): de "' + String(r[11]).slice(0, 30) + '" a "' + String(r[13]).slice(0, 30) + '" hay ' + dd.toFixed(1) + ' km en línea recta y la fila tiene ' + km + ' km'); });
  // 5) fechas: fuera del mes, días del mes sin registro, un mismo día partido en dos bloques
  const seen = {}, order = [];
  v.forEach((r, i) => { const d = fd(i); if (!rowFilled_(r) || !d) return; if (seen[d] != null && order[order.length - 1] !== d) issues.push('Fecha ' + d.split('-').reverse().join('/') + ': sus filas están separadas (fila ' + (F + seen[d]) + ' y fila ' + (F + i) + ')'); if (seen[d] == null) { seen[d] = i; order.push(d); } else if (order[order.length - 1] !== d) order.push(d); });
  const days = Object.keys(seen).sort();
  if (days.length) {
    const mo = days[Math.floor(days.length / 2)].slice(0, 7);
    days.filter(d => d.slice(0, 7) !== mo).forEach(d => issues.push('Fecha ' + d.split('-').reverse().join('/') + ': no es del mes de la bitácora'));
    const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), [yy, mm] = mo.split('-').map(Number), nd = new Date(yy, mm, 0).getDate();
    for (let k = 1; k <= nd; k++) { const d = mo + '-' + ('0' + k).slice(-2); if (d > today) break; if (seen[d] == null) issues.push('Día ' + ('0' + k).slice(-2) + '/' + ('0' + mm).slice(-2) + ': sin registro (ni recorrido, ni descanso, ni oficina)'); }
  }
  // 6) odómetro total: del primer km inicial al último km final contra la suma de km recorridos
  let first = '', lastKm = '', sum = 0;
  v.forEach(r => { if (!rowFilled_(r)) return; const a = num_(r[6]), b = num_(r[7]); if (a !== '' && first === '') first = a; if (b !== '') lastKm = b; if (a !== '' && b !== '') sum += b - a; });
  if (first !== '' && lastKm !== '' && lastKm - first !== sum) issues.push('Odómetro: del ' + first + ' al ' + lastKm + ' son ' + (lastKm - first) + ' km, pero los tramos suman ' + sum + ' km (' + Math.abs(lastKm - first - sum) + ' km ' + (lastKm - first > sum ? 'sin registrar' : 'de más') + ')');
  // 7) cargas de combustible contra sus pestañas de Evidencia: número, fecha, litros, importe, odómetro
  const cg = []; v.forEach((r, i) => { if (num_(r[2]) !== '' && num_(r[2]) > 0) cg.push(i); });
  cg.forEach((i, k) => { if (String(v[i][0]).trim() && String(v[i][0]).trim() !== String(k + 1)) issues.push('Fila ' + (F + i) + ': la carga es la ' + (k + 1) + 'ª del mes pero dice No. ' + v[i][0]); });
  try {
    const ss = sh.getParent(), evs = ss.getSheets().map(t => t.getName()).filter(n => /^\d+a Evidencia$/.test(n)).sort((a, b) => parseInt(a) - parseInt(b));
    evs.forEach(n => {
      const k = parseInt(n), t = ss.getSheetByName(n), ev = t.getRange(1, 1, 30, 10).getValues();
      const lit = num_(ev[3][8]), imp = num_(ev[3][9]), cm = String((ev.find(x => /^COMENTARIOS/i.test(x[0])) || [])[1] || ''), fe = String(ev[4][8] || '');
      const filled = lit !== '' || imp !== '' || cm;
      const i = cg[k - 1];
      if (!filled && i == null) return;
      if (filled && i == null) { issues.push(n + ': tiene una carga (' + (fe || cm.slice(0, 60)) + ') que no está en la Bitácora'); return; }
      if (!filled) { issues.push('Fila ' + (F + i) + ': la carga ' + k + ' no tiene su evidencia en "' + n + '"'); return; }
      const r = v[i], fr = isoTz_(r[1], tz) || fd(i), fev = isoTz_(fe.split(' ')[0], tz);
      if (fev && fr && fev !== fr) issues.push('Carga ' + k + ' (fila ' + (F + i) + '): la fecha de la carga es ' + fr.split('-').reverse().join('/') + ' y el ticket dice ' + fe);
      if (lit !== '' && num_(r[3]) !== '' && Math.abs(lit - num_(r[3])) > 0.01) issues.push('Carga ' + k + ': litros ' + r[3] + ' en la Bitácora y ' + lit + ' en la evidencia');
      if (imp !== '' && Math.abs(imp - num_(r[2])) > 0.01) issues.push('Carga ' + k + ': importe ' + r[2] + ' en la Bitácora y ' + imp + ' en la evidencia');
      const od = +(cm.match(/Od[oó]metro:\s*(\d+)/) || [])[1];
      if (od && num_(r[7]) !== '' && od !== num_(r[7]) && od !== num_(r[6])) issues.push('Carga ' + k + ' (fila ' + (F + i) + '): el odómetro de la carga es ' + od + ' km y la fila va de ' + r[6] + ' a ' + r[7]);
    });
    if (cg.length > evs.length) issues.push('Hay ' + cg.length + ' cargas y solo ' + evs.length + ' pestañas de Evidencia');
  } catch (x) { }
  // rendimiento entre cargas fuera de lo normal (menos de 8 o más de 25 km por litro)
  for (let k = 1; k < cg.length; k++) { const a = num_(v[cg[k - 1]][7]), b = num_(v[cg[k]][7]), l = num_(v[cg[k - 1]][3]); if (a !== '' && b !== '' && l > 0) { const kml = (b - a) / l; if (kml > 25 || kml < 8) issues.push('Entre la carga ' + k + ' y la ' + (k + 1) + ' se recorrieron ' + (b - a) + ' km con ' + l + ' L (' + kml.toFixed(1) + ' km/L): revisa km o litros'); } }
  if (opts.apply) { fixTotals_(sh); SpreadsheetApp.flush(); }
  return { fixes, issues };
}
// informe en la pestaña "Revisión" de la hoja
function reportRevision_(ss, r, titulo) {
  let t = ss.getSheetByName('Revisión'); if (!t) t = ss.insertSheet('Revisión');
  t.clear();
  const rows = [[titulo + ' · ' + Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm')], [''], ['Cuadres hechos (' + r.fixes.length + ')']]
    .concat(r.fixes.length ? r.fixes.map(x => ['· ' + x]) : [['· Ninguno: todo estaba en orden']])
    .concat([[''], ['Pendientes para revisar (' + r.issues.length + ')']]).concat(r.issues.length ? r.issues.map(x => ['· ' + x]) : [['· Ninguno']]);
  t.getRange(1, 1, rows.length, 1).setValues(rows);
  t.getRange(1, 1).setFontWeight('bold').setFontSize(13); t.setColumnWidth(1, 760);
}
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Bitácora Flotilla')
    .addItem('Revisar y cuadrar la bitácora', 'menuCuadrar')
    .addItem('Solo revisar (sin cambiar nada)', 'menuRevisar')
    .addSeparator()
    .addItem('Exportar el mes a Google Earth (KMZ)', 'menuEarth')
    .addItem('Exportar a Google Earth cada noche', 'activarEarthDiario')
    .addToUi();
}
function menuCuadrar() { menuRun_(true); }
function menuRevisar() { menuRun_(false); }
function menuRun_(apply) {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(CONFIG.TAB);
  const r = cuadrar_(sh, { apply, tz: ss.getSpreadsheetTimeZone() });
  markRows_(sh, CONFIG.FIRST_ROW, lastRow_(sh), ss.getSpreadsheetTimeZone());
  reportRevision_(ss, r, apply ? 'Revisión y cuadre' : 'Revisión (sin cambios)');
  SpreadsheetApp.getUi().alert((apply ? 'Cuadres hechos: ' + r.fixes.length + '\n' : '') + 'Pendientes: ' + r.issues.length + '\n\nEl detalle está en la pestaña "Revisión".');
}
// al editar la hoja: solo marca en rojo lo que no cuadra en las filas tocadas (no cambia valores)
function markRows_(sh, a, b, tz) {
  const F = CONFIG.FIRST_ROW, last = lastRow_(sh);
  a = Math.max(F, a); b = Math.min(last, b); if (b < a) return;
  const from = Math.max(F, a - 1), v = sh.getRange(from, 1, b - from + 1, 15).getValues();
  for (let i = a - from; i < v.length; i++) {
    const r = v[i], pr = i > 0 ? v[i - 1] : null, ki = num_(r[6]), kf = num_(r[7]);
    const badIni = pr && num_(pr[7]) !== '' && ki !== '' && ki !== num_(pr[7]) && isoTz_(pr[5], tz) === isoTz_(r[5], tz);
    const badFin = ki !== '' && kf !== '' && (kf < ki || (/DESCANSO|APOYO EN OFICINA/i.test(r[9]) && kf !== ki));
    const badAsu = (ki !== '' || kf !== '') && !String(r[9] || '').trim() || /AJUSTE/i.test(r[9]);
    const row = from + i;
    sh.getRange(row, 7).setFontColor(badIni ? '#d93025' : null).setFontWeight(badIni ? 'bold' : null);
    sh.getRange(row, 8).setFontColor(badFin ? '#d93025' : null).setFontWeight(badFin ? 'bold' : null);
    sh.getRange(row, 10).setFontColor(badAsu ? '#d93025' : null).setFontWeight(badAsu ? 'bold' : null);
  }
}
function onEdit(e) {
  try {
    const sh = e.range.getSheet(); if (sh.getName() !== CONFIG.TAB) return;
    const a = e.range.getRow(), b = e.range.getLastRow(); if (b < CONFIG.FIRST_ROW || b - a > 60) return;
    if (e.range.getColumn() <= 9 && e.range.getLastColumn() >= 9) {   // si se escribió encima de KM RECORRIDO, vuelve la fórmula
      for (let r = Math.max(a, CONFIG.FIRST_ROW); r <= b; r++) if (!sh.getRange(r, 9).getFormula() && String(sh.getRange(r, 2).getValue()).toUpperCase() !== 'TOTAL') sh.getRange(r, 9).setFormula('=IF(OR(G' + r + '="",H' + r + '=""),"",H' + r + '-G' + r + ')');
    }
    markRows_(sh, a, b + 1, e.source.getSpreadsheetTimeZone());
  } catch (x) { }
}

// ---------- recorridos para Google Earth (v15) ----------
// Cada noche (y desde el menú o la app) se guarda en Drive, carpeta "Bitácora Flotilla - Google Earth":
//   · "Bitácora AAAA-MM-DD.kmz": el día, con sus tramos, paradas, km y el trazo GPS del teléfono si lo hay;
//   · "Bitácora AAAA-MM (mes).kmz": todo el mes, una carpeta por día (con fecha para la barra de tiempo de Earth).
// Se abren en Google Earth (web: Proyectos → Nuevo → Importar archivo KML desde Drive; o Earth Pro).
const EARTH_FOLDER = 'Bitácora Flotilla - Google Earth';
const xml_ = t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function earthFolder_() {
  const it = DriveApp.getFoldersByName(EARTH_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(EARTH_FOLDER);
}
// trazo GPS del día que subió la app ("Recorrido AAAA-MM-DD.kml"), solo puntos de ese día y de este usuario
function gpsTrack_(iso, nombre, tz) {
  const pts = [], seen = {};
  for (let k = 0; k <= 3; k++) {   // un día que quedó abierto guarda los siguientes en el archivo del día en que se abrió
    const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - k);
    const f = 'Recorrido ' + Utilities.formatDate(d, tz, 'yyyy-MM-dd') + '.kml';
    const it = DriveApp.searchFiles('title = "' + f + '" and trashed = false');
    let best = null;
    while (it.hasNext()) { const x = it.next(); if (seen[x.getId()]) continue; seen[x.getId()] = 1; if (!best || x.getSize() > best.getSize()) { const t = x.getBlob().getDataAsString(); if (!nombre || t.indexOf(nombre) >= 0) best = { x, t }; } }
    if (!best) continue;
    const w = best.t.match(/<when>[^<]+<\/when>/g) || [], c = best.t.match(/<gx:coord>[^<]+<\/gx:coord>/g) || [];
    let last = null;
    for (let i = 0; i < Math.min(w.length, c.length); i++) {
      const when = new Date(w[i].slice(6, -7)); if (Utilities.formatDate(when, tz, 'yyyy-MM-dd') !== iso) continue;
      const q = c[i].slice(10, -11).trim().split(/\s+/).map(Number);
      if (last && distKm_([last[1], last[0]], [q[1], q[0]]) < 0.03) continue;   // un punto cada 30 m basta
      pts.push(q[0] + ',' + q[1] + ',0'); last = q;
    }
    if (pts.length) break;
  }
  return pts;
}
// KML de los días [desde, hasta] con lo que dice la Bitácora
function earthKml_(desde, hasta, titulo) {
  const ss = ss_(), sh = sh_(), tz = ss.getSpreadsheetTimeZone(), F = CONFIG.FIRST_ROW, last = lastRow_(sh);
  const v = last >= F ? sh.getRange(F, 1, last - F + 1, 15).getValues() : [];
  const nombre = String(sh.getRange('G5').getValue() || '').replace(/^\d+\s*/, '').trim();
  const dias = {};
  v.forEach(r => { const d = isoTz_(r[5], tz); if (!d || d < desde || d > hasta || !rowFilled_(r)) return; (dias[d] = dias[d] || []).push(r); });
  const pin = (n, c, desc, st) => { const p = llc_(c); return p ? '<Placemark><name>' + xml_(n) + '</name><description>' + xml_(desc) + '</description><styleUrl>#' + st + '</styleUrl><Point><coordinates>' + p[1] + ',' + p[0] + ',0</coordinates></Point></Placemark>' : ''; };
  let out = '', totalKm = 0;
  Object.keys(dias).sort().forEach(d => {
    const rows = dias[d], dd = d.split('-').reverse().join('/');
    let km = 0; rows.forEach(r => { const a = num_(r[6]), b = num_(r[7]); if (a !== '' && b !== '') km += b - a; });
    totalKm += km;
    const sinMov = rows.every(r => /DESCANSO|OFICINA|CONTINGENCIA/i.test(r[9]) && num_(r[7]) === num_(r[6]));
    let f = '<Folder><name>' + dd + ' · ' + km + ' km' + (sinMov ? ' · ' + xml_(rows[0][9]) : '') + '</name><TimeSpan><begin>' + d + 'T00:00:00</begin><end>' + d + 'T23:59:59</end></TimeSpan>';
    const gps = sinMov ? [] : gpsTrack_(d, nombre, tz);
    if (gps.length > 1) f += '<Placemark><name>Trazo GPS ' + dd + '</name><styleUrl>#gps</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + gps.join(' ') + '</coordinates></LineString></Placemark>';
    rows.forEach((r, k) => {
      const a = llc_(r[12]), b = llc_(r[14]), kmr = (num_(r[7]) !== '' && num_(r[6]) !== '') ? num_(r[7]) - num_(r[6]) : '';
      const desc = dd + ' · ' + r[9] + '\nDe: ' + r[11] + '\nA: ' + r[13] + '\nOdómetro: ' + r[6] + ' → ' + r[7] + ' (' + kmr + ' km)' + (num_(r[2]) > 0 ? '\nCarga: $' + r[2] + ' · ' + r[3] + ' L' : '');
      if (a && b && (a[0] !== b[0] || a[1] !== b[1])) f += '<Placemark><name>' + xml_((k + 1) + '. ' + r[9] + ' · ' + kmr + ' km') + '</name><description>' + xml_(desc) + '</description><styleUrl>#' + (gps.length > 1 ? 'tramoGps' : 'tramo') + '</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + a[1] + ',' + a[0] + ',0 ' + b[1] + ',' + b[0] + ',0</coordinates></LineString></Placemark>';
      if (k === 0) f += pin('Salida · ' + String(r[11]).split(',')[0], r[12], desc, 'inicio');
      f += pin((k + 1) + '. ' + String(r[13]).split(',')[0], r[14], desc, num_(r[2]) > 0 ? 'carga' : /domicilio/i.test(r[13]) ? 'casa' : 'parada');
    });
    out += f + '</Folder>';
  });
  const st = (id, icon, color, scale) => '<Style id="' + id + '"><IconStyle><color>' + color + '</color><scale>' + scale + '</scale><Icon><href>http://maps.google.com/mapfiles/kml/' + icon + '</href></Icon></IconStyle></Style>';
  const kml = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + xml_(titulo + (nombre ? ' · ' + nombre : '')) + '</name>' +
    '<description>' + xml_('Bitácora Flotilla · ' + totalKm + ' km según el odómetro. Línea roja: trazo GPS del teléfono; línea amarilla: tramo de la bitácora (en línea recta).') + '</description>' +
    '<Style id="gps"><LineStyle><color>ff3c3cf0</color><width>4</width></LineStyle></Style><Style id="tramo"><LineStyle><color>ff00d7ff</color><width>3</width></LineStyle></Style><Style id="tramoGps"><LineStyle><color>6600d7ff</color><width>2</width></LineStyle></Style>' +
    st('inicio', 'paddle/grn-circle.png', 'ffffffff', 1.1) + st('parada', 'paddle/red-circle.png', 'ffffffff', 1) + st('casa', 'paddle/blu-circle.png', 'ffffffff', 1) + st('carga', 'shapes/gas_stations.png', 'ff00d7ff', 1.2) +
    out + '</Document></kml>';
  return { kml, km: totalKm, dias: Object.keys(dias).length };
}
function guardaKmz_(carpeta, nombre, kml) {
  const blob = Utilities.zip([Utilities.newBlob(kml, 'application/vnd.google-earth.kml+xml', 'doc.kml')], nombre).setContentType('application/vnd.google-earth.kmz');
  const it = carpeta.getFilesByName(nombre); while (it.hasNext()) it.next().setTrashed(true);   // se reemplaza el de antes
  return carpeta.createFile(blob);
}
// date: 'AAAA-MM-DD' (por omisión hoy). Guarda el KMZ de ese día y el del mes completo.
function earthExport_(date) {
  const tz = ss_().getSpreadsheetTimeZone(), d = date || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), mes = d.slice(0, 7);
  const c = earthFolder_(), quien = String(sh_().getRange('G5').getValue() || '').trim(), suf = quien ? ' · ' + quien : '';
  const dia = earthKml_(d, d, 'Recorrido ' + d.split('-').reverse().join('/'));
  const fd = dia.dias ? guardaKmz_(c, 'Bitácora ' + d + suf + '.kmz', dia.kml) : null;
  const m = earthKml_(mes + '-01', mes + '-31', 'Bitácora ' + mes);
  const fm = guardaKmz_(c, 'Bitácora ' + mes + ' (mes)' + suf + '.kmz', m.kml);
  return { day: fd ? fd.getUrl() : '', month: fm.getUrl(), folder: c.getUrl(), km: m.km, days: m.dias };
}
function menuEarth() {
  const r = earthExport_('');
  SpreadsheetApp.getUi().alert('Listo: ' + r.days + ' días, ' + r.km + ' km.\n\nEn tu Drive, carpeta "' + EARTH_FOLDER + '". Ábrelos en Google Earth (Proyectos → Nuevo proyecto → Importar archivo KML → desde Drive).');
}
// Exporta cada noche a las 23:00 (y la madrugada siguiente repasa el día anterior por si se capturó tarde)
function activarEarthDiario() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'earthDiario').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('earthDiario').timeBased().everyDays(1).atHour(23).create();
  ScriptApp.newTrigger('earthDiario').timeBased().everyDays(1).atHour(6).create();
  try { SpreadsheetApp.getUi().alert('Listo: cada noche se guarda el recorrido del día en Drive para Google Earth.'); } catch (e) { Logger.log('Exportación diaria a Google Earth activada'); }
}
function earthDiario() {
  const tz = ss_().getSpreadsheetTimeZone(), now = new Date(), h = +Utilities.formatDate(now, tz, 'H');
  const d = new Date(now.getTime() - (h < 12 ? 864e5 : 0));   // la de la madrugada es para el día anterior
  earthExport_(Utilities.formatDate(d, tz, 'yyyy-MM-dd'));
}

// ---------- autoactualización (v13) ----------
// La app del coordinador pide actualizar cuando hay una versión nueva del servicio. El código se descarga del
// repositorio de la app (siempre el mismo, nunca uno que mande la app), se sube a este proyecto, se crea una
// versión y la implementación /exec que usa la app pasa a esa versión. Si algo falla antes del último paso,
// la app sigue usando la versión actual.
// Una sola vez: API de Apps Script activada (script.google.com/home/usersettings), manifiesto appsscript.json con
// los permisos script.projects y script.deployments, y ejecutar "autorizar".
const SERVICE_VERSION = 15;
const UPDATE_SOURCE = 'https://raw.githubusercontent.com/Asbai666/bitacora-flotilla/main/apps-script/Code.gs';
function api_(method, path, body) {
  const r = UrlFetchApp.fetch('https://script.googleapis.com/v1/' + path, {
    method: method, contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, payload: body ? JSON.stringify(body) : undefined
  });
  const code = r.getResponseCode(), txt = r.getContentText();
  if (code >= 300) {
    if (/has not been used|is disabled|SERVICE_DISABLED|User has not enabled/i.test(txt)) throw new Error('API_OFF: Activa la API de Google Apps Script en script.google.com/home/usersettings');
    if (code === 403 || /insufficient|scope/i.test(txt)) throw new Error('PERMISO: Falta el permiso para actualizar el proyecto: revisa appsscript.json y ejecuta "autorizar" una vez');
    throw new Error('Apps Script API ' + code + ': ' + txt.slice(0, 200));
  }
  return txt ? JSON.parse(txt) : {};
}
function selfUpdate_(req) {
  if (!isOwner_()) throw new Error('Solo el coordinador puede actualizar el servicio');
  const dep = String(req.deploymentId || '');
  if (!/^[\w-]{20,}$/.test(dep)) throw new Error('Implementación no válida');
  const src = UrlFetchApp.fetch(UPDATE_SOURCE, { muteHttpExceptions: true });
  if (src.getResponseCode() !== 200) throw new Error('No se pudo descargar el código nuevo (' + src.getResponseCode() + ')');
  const code = src.getContentText();
  const m = code.match(/const SERVICE_VERSION = (\d+);/);
  const nueva = m ? Number(m[1]) : 0;
  if (!nueva || code.indexOf('FIN DEL CÓDIGO') < 0 || code.indexOf('function doPost') < 0) throw new Error('El código descargado no parece completo; no se tocó nada');
  if (nueva <= SERVICE_VERSION && !req.force) return { ok: true, updated: false, version: SERVICE_VERSION };
  const id = ScriptApp.getScriptId();
  const content = api_('get', 'projects/' + id + '/content');
  const files = content.files || [];
  const main = files.find(f => f.type === 'SERVER_JS' && /^C(ó|o)digo$|^Code$/i.test(f.name)) || files.find(f => f.type === 'SERVER_JS');
  if (!main) throw new Error('No se encontró el archivo de código del proyecto');
  main.source = code;
  api_('put', 'projects/' + id + '/content', { files: files.map(f => ({ name: f.name, type: f.type, source: f.source })) });
  const ver = api_('post', 'projects/' + id + '/versions', { description: 'Bitácora Flotilla servicio v' + nueva + ' (autoactualización)' });
  const d = api_('get', 'projects/' + id + '/deployments/' + dep);
  if (!d || !d.deploymentId) throw new Error('No se encontró la implementación de la app');
  api_('put', 'projects/' + id + '/deployments/' + dep, { deploymentConfig: { scriptId: id, versionNumber: ver.versionNumber, manifestFileName: 'appsscript', description: 'Bitácora Flotilla v' + nueva } });
  return { ok: true, updated: true, from: SERVICE_VERSION, version: nueva, versionNumber: ver.versionNumber };
}

function autorizar() {
  ScriptApp.getOAuthToken(); UrlFetchApp.fetch(UPDATE_SOURCE, { muteHttpExceptions: true });
  try { api_('get', 'projects/' + ScriptApp.getScriptId()); Logger.log('Autoactualización lista'); } catch (e) { Logger.log('Autoactualización: ' + e.message); }
  try { activarEarthDiario(); } catch (e) { Logger.log('Google Earth diario: ' + e.message); }
  const r = xlsx_();
  const t = template_();
  registry_();
  Logger.log('Listo: ' + r.name + ' (' + Math.round(r.size / 1024) + ' KB) · plantilla ' + t);
}

// Ejecuta esta función desde el editor si quieres volver a acomodar las fotos de tu bitácora en sus recuadros.
function acomodarEvidencias() {
  PROPS.deleteProperty('fx:' + CONFIG.SHEET_ID);
  Logger.log(JSON.stringify(fixEvidence_()));
}

// ---------- usuarios ----------
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
function mesActual_() { return MESES[Number(Utilities.formatDate(new Date(), 'America/Mexico_City', 'M')) - 1]; }

function register_(req) {
  const emp = String(req.empleado || '').replace(/\D/g, '');
  const nombre = String(req.nombre || '').replace(/\s+/g, ' ').trim();
  const correo = String(req.correo || '').trim().toLowerCase();
  if (!emp || nombre.length < 5) throw new Error('Escribe tu nombre completo y tu número de empleado.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) throw new Error('Escribe un correo válido (de preferencia Gmail) para compartirte tu hoja.');

  // ya registrado (reinstaló la app o cambió de teléfono): se le devuelve su misma bitácora
  const prev = PROPS.getProperty('e:' + emp);
  if (prev && PROPS.getProperty('k:' + prev)) {
    const u = JSON.parse(PROPS.getProperty('k:' + prev));
    if (u.correo && u.correo !== correo) throw new Error('El empleado ' + emp + ' ya está registrado con otro correo. Pide al coordinador que lo revise.');
    CTX = u;
    return { ok: true, key: prev, nuevo: false, nombre: u.nombre, sheetUrl: sheetUrl_() };
  }

  let sheetId, folderId, shared = true;
  if (emp === CONFIG.OWNER) { sheetId = CONFIG.SHEET_ID; folderId = CONFIG.FOLDER_ID; }
  else {
    const folder = usersFolder_().createFolder(emp + ' ' + nombre);
    const file = DriveApp.getFileById(template_()).makeCopy('Bitácora Flotilla TPLAY_' + emp + ' ' + nombre, folder);
    sheetId = file.getId(); folderId = folder.getId();
    const sh = SpreadsheetApp.openById(sheetId).getSheetByName(CONFIG.TAB);
    sh.getRange('B5').setValue(req.mes || mesActual_());
    sh.getRange('G5').setValue(emp + ' ' + nombre);
    sh.getRange('L5').setValue(String(req.placas || '').toUpperCase());
    sh.getRange('O5').setValue(req.tag || '');
    try { file.addEditor(correo); folder.addViewer(correo); } catch (e) { shared = false; }
  }
  const reg = registry_().getSheets()[0];
  reg.appendRow([new Date(), emp, nombre, correo, String(req.placas || '').toUpperCase(), req.tag || '', '', '', new Date()]);
  const row = reg.getLastRow();
  reg.getRange(row, 7).setFormula('=HYPERLINK("https://docs.google.com/spreadsheets/d/' + sheetId + '/edit","Abrir bitácora")');
  reg.getRange(row, 8).setFormula('=HYPERLINK("https://drive.google.com/drive/folders/' + folderId + '","Fotos y recorridos")');
  const key = Utilities.getUuid().replace(/-/g, '');
  CTX = { emp: emp, nombre: nombre, correo: correo, sheet: sheetId, folder: folderId, row: row };
  PROPS.setProperty('k:' + key, JSON.stringify(CTX));
  PROPS.setProperty('e:' + emp, key);
  return { ok: true, key: key, nuevo: true, shared: shared, nombre: nombre, sheetUrl: sheetUrl_() };
}

// Última actividad en la hoja de usuarios (como mucho una vez cada 10 minutos por usuario)
function touch_() {
  try {
    const c = CacheService.getScriptCache(), k = 't:' + CTX.emp;
    if (c.get(k) || !CTX.row) return;
    registry_().getSheets()[0].getRange(CTX.row, 9).setValue(new Date());
    c.put(k, '1', 600);
  } catch (e) {}
}

function usersFolder_() {
  const root = DriveApp.getFolderById(CONFIG.FOLDER_ID);
  const it = root.getFoldersByName('Bitácoras por usuario');
  return it.hasNext() ? it.next() : root.createFolder('Bitácoras por usuario');
}

// Hoja índice para el coordinador: quién está registrado y el enlace a su bitácora
function registry_() {
  const id = PROPS.getProperty('registry');
  if (id) try { const f = DriveApp.getFileById(id); if (!f.isTrashed()) return SpreadsheetApp.openById(id); } catch (e) {}
  const ss = SpreadsheetApp.create('Bitácora Flotilla – Usuarios');
  const sh = ss.getSheets()[0].setName('Usuarios');
  sh.getRange(1, 1, 1, 9).setValues([['Alta', 'No. empleado', 'Nombre', 'Correo', 'Placas', 'TAG / Tarjeta', 'Bitácora', 'Carpeta', 'Última actividad']])
    .setFontWeight('bold').setBackground('#11181d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm'); sh.getRange('I:I').setNumberFormat('dd/mm/yyyy hh:mm');
  DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(CONFIG.FOLDER_ID));
  PROPS.setProperty('registry', ss.getId());
  return ss;
}

// Plantilla limpia: copia de las pestañas de la bitácora del coordinador sin sus datos ni fotos (y sin este código)
function template_() {
  const id = PROPS.getProperty('template');
  if (id) try { if (!DriveApp.getFileById(id).isTrashed()) return id; } catch (e) {}
  const src = SpreadsheetApp.openById(CONFIG.SHEET_ID);
  const t = SpreadsheetApp.create('Bitácora Flotilla – PLANTILLA (no editar)');
  const blank = t.getSheets()[0];
  src.getSheets().forEach(s => {
    const n = s.getName();
    if (/Evidencia/i.test(n) && CONFIG.EVIDENCE_TABS.indexOf(n) < 0) return;   // 4a, 5a… no van en la plantilla
    s.copyTo(t).setName(n);
  });
  t.deleteSheet(blank);
  t.setSpreadsheetTimeZone(src.getSpreadsheetTimeZone());
  t.setSpreadsheetLocale('es_MX');
  const b = t.getSheetByName(CONFIG.TAB);
  let tot = totalsRow_(b);
  if (tot - CONFIG.FIRST_ROW > 28) { b.deleteRows(CONFIG.FIRST_ROW + 28, tot - CONFIG.FIRST_ROW - 28); tot = totalsRow_(b); }
  b.getRange(CONFIG.FIRST_ROW, 1, tot - CONFIG.FIRST_ROW, 15).clearContent();
  ['B5', 'G5', 'L5', 'O5'].forEach(a => b.getRange(a).clearContent());
  fixTotals_(b);
  CONFIG.EVIDENCE_TABS.forEach(n => {
    const ev = t.getSheetByName(n); if (!ev) return;
    clearEvidence_(ev);
  });
  t.setActiveSheet(b); t.moveActiveSheet(1);
  DriveApp.getFileById(t.getId()).moveTo(DriveApp.getFolderById(CONFIG.FOLDER_ID));
  PROPS.setProperty('template', t.getId());
  return t.getId();
}

// ---------- cambio de mes ----------
// Cuando se registra el primer tramo de un mes nuevo, se guarda una copia del mes anterior en
// "Meses anteriores" (misma carpeta del usuario) y la hoja se limpia para empezar el mes.
function archives_() { try { return JSON.parse(PROPS.getProperty('a:' + sheetId_()) || '{}'); } catch (e) { return {}; } }
function sheetMonth_(sh) {
  const last = lastRow_(sh);
  const data = sh.getRange(CONFIG.FIRST_ROW, 1, last - CONFIG.FIRST_ROW + 1, 6).getValues();
  for (const r of data) {
    const d = r[5] instanceof Date ? r[5] : (r[1] instanceof Date ? r[1] : null);
    if (d && !isNaN(d)) return Utilities.formatDate(d, ss_().getSpreadsheetTimeZone(), 'yyyy-MM');
  }
  return null;
}
function ensureMonth_(sh, iso) {
  if (!iso) return null;
  const m = String(iso).slice(0, 7);
  const cur = sheetMonth_(sh);
  const label = mm => MESES[Number(mm.slice(5, 7)) - 1];
  if (!cur || m <= cur) {                       // mismo mes: el encabezado MES dice el mes de la hoja
    const want = label(cur || m);
    if (String(sh.getRange('B5').getValue()).trim() !== want) sh.getRange('B5').setValue(want);
    return null;
  }
  SpreadsheetApp.flush();
  const ss = ss_();
  const root = rootFolder_();
  const it = root.getFoldersByName('Meses anteriores');
  const folder = it.hasNext() ? it.next() : root.createFolder('Meses anteriores');
  const name = ss.getName() + ' – ' + label(cur) + ' ' + cur.slice(0, 4);
  const copy = DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  // último km del mes que cierra (para encadenar el primer tramo del mes nuevo)
  const prev = read_();
  const meta = archives_(); meta.months = meta.months || {}; meta.months[cur] = copy.getId(); meta.lastKm = prev.lastKm;
  PROPS.setProperty('a:' + sheetId_(), JSON.stringify(meta));
  // limpiar la hoja: filas de captura, cargas y evidencias
  let tot = totalsRow_(sh);
  if (tot - CONFIG.FIRST_ROW > 28) { sh.deleteRows(CONFIG.FIRST_ROW + 28, tot - CONFIG.FIRST_ROW - 28); tot = totalsRow_(sh); }
  sh.getRange(CONFIG.FIRST_ROW, 1, tot - CONFIG.FIRST_ROW, 15).clearContent();
  ss.getSheets().forEach(ev => {
    const n = ev.getName(), k = (n.match(/^(\d+)a Evidencia$/) || [])[1];
    if (!k) return;
    if (Number(k) > CONFIG.EVIDENCE_TABS.length) { ss.deleteSheet(ev); return; }
    clearEvidence_(ev);
  });
  sh.getRange('B5').setValue(label(m));
  fixTotals_(sh);
  return { month: cur, label: label(cur) + ' ' + cur.slice(0, 4), url: copy.getUrl() };
}

// ---------- equipo (solo el coordinador) ----------
// Resumen de cada bitácora: km del mes, litros, importe, rendimiento y filas con problemas.
// También se escribe en la hoja "Usuarios" (columnas J–N) para usarlo en otros tableros.
function team_() {
  if (!isOwner_()) throw new Error('Solo el coordinador puede ver el equipo');
  const cache = CacheService.getScriptCache();
  const hit = cache.get('team'); if (hit) return JSON.parse(hit);
  const reg = registry_().getSheets()[0];
  reg.getRange(1, 10, 1, 5).setValues([['Km del mes', 'Litros', 'Importe', 'Km/L', 'Filas con problemas']]).setFontWeight('bold').setBackground('#11181d').setFontColor('#ffffff');
  const users = PROPS.getKeys().filter(k => k.indexOf('k:') === 0).map(k => JSON.parse(PROPS.getProperty(k)));
  const out = [];
  const saveCtx = CTX, saveSS = SS;
  users.forEach(u => {
    try {
      CTX = u; SS = null;
      const r = read_();
      let km = 0, lit = 0, imp = 0, issues = 0, prev = null, lastDate = '';
      r.rows.forEach((x, i) => {
        if (x.kmIni !== '' && x.kmFin !== '') { if (x.kmFin < x.kmIni) issues++; else km += x.kmFin - x.kmIni; }
        if (x.kmIni !== '' && x.kmFin === '' && i < r.rows.length - 1) issues++;
        if (prev && prev.kmFin !== '' && x.kmIni !== '' && prev.kmFin !== x.kmIni) issues++;
        if (x.litros !== '') lit += Number(x.litros) || 0;
        if (x.importe !== '') imp += Number(x.importe) || 0;
        if (x.fTras) lastDate = x.fTras;
        prev = x;
      });
      const last = u.row ? reg.getRange(u.row, 9).getValue() : '';
      const rend = lit > 0 ? Math.round(km / lit * 100) / 100 : '';
      if (u.row) reg.getRange(u.row, 10, 1, 5).setValues([[km, Math.round(lit * 1000) / 1000, Math.round(imp * 100) / 100, rend, issues]]);
      out.push({ empleado: u.emp, nombre: u.nombre, placas: r.header.placas, mes: r.header.mes, km: km, litros: lit, importe: imp, rend: rend === '' ? null : rend,
        issues: issues, registros: r.rows.length, ultimaFecha: lastDate, actividad: last instanceof Date ? last.toISOString() : '', sheetUrl: sheetUrl_() });
    } catch (e) { out.push({ empleado: u.emp, nombre: u.nombre, error: String(e.message || e) }); }
  });
  CTX = saveCtx; SS = saveSS;
  out.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  const res = { ok: true, team: out, at: new Date().toISOString() };
  try { cache.put('team', JSON.stringify(res), 300); } catch (e) {}
  return res;
}

// ---------- día de descanso ----------
function rest_(req) {
  const sh = sh_();
  if (!req.row) ensureMonth_(sh, req.date);
  const r = pickRow_(sh, req.row);
  const km = num_(req.km);
  writeRow_(sh, r, { fTras: req.date, kmIni: km, kmFin: km, asunto: CONFIG.REST_LABEL });
  return { ok: true, row: r };
}

// ---------- borrar ----------
// Quita la fila y sube las de abajo (no quedan huecos); se repone una fila vacía antes de TOTAL
function del_(req) {
  const r = Number(req.row);
  const sh = sh_();
  if (!(r >= CONFIG.FIRST_ROW && r <= lastRow_(sh))) throw new Error('Fila no válida');
  if (lastRow_(sh) - CONFIG.FIRST_ROW < 1) { sh.getRange(r, 1, 1, 15).clearContent(); return { ok: true, row: r, shifted: false }; }
  sh.deleteRow(r);
  const tot = totalsRow_(sh);
  sh.insertRowBefore(tot);
  sh.getRange(tot - 1, 1, 1, 15).copyTo(sh.getRange(tot, 1, 1, 15), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  try { sh.getRange(tot, 10, 1, 2).merge(); } catch (e) {}
  sh.getRange(tot, 1, 1, 15).clearContent();
  fixTotals_(sh);
  return { ok: true, row: r, shifted: true };
}

// Inserta una fila (por ejemplo, un ajuste de odómetro) antes de la fila indicada; las de abajo bajan una
function insert_(req) {
  const sh = sh_();
  const r = Number(req.before);
  if (!(r >= CONFIG.FIRST_ROW && r <= lastRow_(sh))) throw new Error('Fila no válida');
  const e = req.entry || {};
  validate_(e);
  sh.insertRowBefore(r);
  sh.getRange(r + 1, 1, 1, 15).copyTo(sh.getRange(r, 1, 1, 15), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  try { sh.getRange(r, 10, 1, 2).merge(); } catch (x) {}
  writeRow_(sh, r, e);
  fixTotals_(sh);
  return { ok: true, row: r, shifted: true };
}

// ---------- encabezado ----------
function header_(req) {
  const sh = sh_();
  sh.getRange('B5').setValue(req.mes || '');
  sh.getRange('G5').setValue(req.usuario || '');
  sh.getRange('L5').setValue(req.placas || '');
  sh.getRange('O5').setValue(req.tag || '');
  return { ok: true };
}

// ---------- recorrido GPS (KML + paradas) ----------
function track_(req) {
  const root = rootFolder_();
  const it = root.getFoldersByName('Recorridos');
  const folder = it.hasNext() ? it.next() : root.createFolder('Recorridos');
  const out = {};
  [['kml', 'application/vnd.google-earth.kml+xml'], ['csv', 'text/csv']].forEach(([k, mime]) => {
    if (!req[k]) return;
    const name = 'Recorrido ' + req.date + (k === 'csv' ? ' - paradas.csv' : '.kml');
    const old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    out[k] = folder.createFile(Utilities.newBlob(req[k], mime, name)).getUrl();
  });
  return { ok: true, links: out };
}

// ===================== FIN DEL CÓDIGO · Bitácora Flotilla v15 =====================
// Si debajo de esta línea hay algo más, bórralo: es código viejo que quedó al pegar.
