// Hoja simulada mínima para probar Code.gs en Node
const fs = require('fs');
function Sheet(rows) { this.d = rows; }
const blankRow = () => Array(15).fill('');
Sheet.prototype = {
  getMaxRows() { return this.d.length; },
  getRange(a, b, nr, nc) {
    if (typeof a === 'string') { const m = a.match(/^([A-Z])(\d+)/); return this.getRange(+m[2], m[1].charCodeAt(0) - 64, 1, 1); }
    const sh = this; nr = nr || 1; nc = nc || 1;
    const ensure = () => { while (sh.d.length < a + nr - 1) sh.d.push(blankRow()); };
    return {
      getValues() { ensure(); return Array.from({ length: nr }, (_, i) => sh.d[a - 1 + i].slice(b - 1, b - 1 + nc)); },
      setValues(v) { ensure(); v.forEach((row, i) => row.forEach((x, j) => sh.d[a - 1 + i][b - 1 + j] = x)); return this; },
      setValue(x) { ensure(); sh.d[a - 1][b - 1] = x; return this; },
      setFormula(f) { ensure(); sh.d[a - 1][b - 1] = f; return this; },
      clearContent() { ensure(); for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.d[a - 1 + i][b - 1 + j] = ''; return this; },
      getFormulas() { ensure(); return Array.from({ length: nr }, (_, i) => sh.d[a - 1 + i].slice(b - 1, b - 1 + nc).map(x => typeof x === 'string' && x[0] === '=' ? x : '')); },
      getFormula() { const x = sh.d[a - 1][b - 1]; return typeof x === 'string' && x[0] === '=' ? x : ''; },
      getValue() { ensure(); return sh.d[a - 1][b - 1]; },
      setFontColor() { return this; }, setFontWeight() { return this; },
      copyTo() {}, merge() {}, setNumberFormat() { return this; }, setNumberFormats() { return this; }
    };
  },
  insertRowsBefore(r, n) { for (let i = 0; i < n; i++) this.d.splice(r - 1, 0, blankRow()); },
  insertRowBefore(r) { this.insertRowsBefore(r, 1); },
  insertRowsAfter(r, n) { this.insertRowsBefore(r + 1, n); },
  deleteRow(r) { this.d.splice(r - 1, 1); },
  getRowHeight() { return 21; }, setRowHeight() {}, getName() { return 'Bitácora'; }, getParent() { return this.ss; }
};
function load(rows, extra) {
  const d = Array.from({ length: 8 }, blankRow);
  rows.forEach(r => d.push(r));
  const tot = blankRow(); tot[1] = 'TOTAL'; d.push(tot); d.push(blankRow());
  const sh = new Sheet(d);
  const ctx = { console, Date, Math, JSON, String, Number, Array, Object, RegExp, Error, isNaN, parseFloat,
    SpreadsheetApp: { CopyPasteType: { PASTE_FORMAT: 1 }, flush() {}, getActiveSpreadsheet() { return ss; }, openById() { return ss; } },
    Utilities: { formatDate: (dt, tz, f) => { const p = n => ('0' + n).slice(-2); return f === 'yyyy-MM' ? dt.getFullYear() + '-' + p(dt.getMonth() + 1) : dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) },
    Session: { getScriptTimeZone: () => 'America/Mexico_City' },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { createTextOutput: t => ({ setMimeType() { return t; } }), MimeType: { JSON: 1 } }
  };
  Object.assign(ctx, extra || {}); delete ctx.__ev;
  const evs = Object.entries((extra || {}).__ev || {}).map(([n, rows]) => { const t = new Sheet(rows.map(r => r.concat(Array(15).fill('')).slice(0, 15))); t.getName = () => n; return t; });
  const ss = { getSheets: () => [sh].concat(evs), getSheetByName: n => evs.find(t => t.getName() === n) || sh, getSpreadsheetTimeZone: () => 'America/Mexico_City', getId: () => 'x' };
  sh.ss = ss; evs.forEach(t => t.ss = ss);
  const code = fs.readFileSync(process.argv[2], 'utf8');
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { saveDay_, saveMany_, read_, sh_, lastRow_, totalsRow_, CONFIG, isoAny_, selfUpdate_, SERVICE_VERSION, cuadrar_, earthExport_ };');
  const api = fn(...Object.values(ctx));
  return { sh, api };
}
module.exports = { load };
