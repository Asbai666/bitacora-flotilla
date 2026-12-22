// Exportación a Google Earth: KML del día y del mes con tramos, paradas, km y trazo GPS
const { load } = require('./harness');
let fails = 0; const ok = (n, c, info) => { console.log((c ? '  ok   ' : '  FALLA ') + n + (c ? '' : '  → ' + JSON.stringify(info).slice(0, 300))); if (!c) fails++; };
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const H = 'Domicilio particular · Casa', HC = '19.646910, -99.118062';
const row = (f, ki, kf, asu, de, deC, a, aC) => { const r = Array(15).fill(''); r[5] = D(f); r[6] = ki; r[7] = kf; r[8] = '=H-G'; r[9] = asu; r[11] = de; r[12] = deC; r[13] = a; r[14] = aC; return r; };
const gpsKml = '<kml><name>Recorrido 2026-12-16 · Asbai Jimenez</name><when>2026-12-16T14:00:00Z</when><gx:coord>-99.118 19.6469 0</gx:coord><when>2026-12-16T15:00:00Z</when><gx:coord>-99.2093 19.8315 0</gx:coord><when>2026-12-17T07:00:00Z</when><gx:coord>-99.0 19.0 0</gx:coord></kml>';
const files = [], mk = (name, blob) => { const f = { name, blob, trashed: false, getId: () => name, getSize: () => 1, getUrl: () => 'https://drive/' + name, setTrashed(x) { this.trashed = x; }, getBlob: () => ({ getDataAsString: () => blob }) }; return f; };
const iter = a => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
const folder = { getFilesByName: n => iter(files.filter(f => f.name === n && !f.trashed)), createFile: b => { const f = mk(b.name, b); files.push(f); return f; }, getUrl: () => 'https://drive/carpeta' };
const extra = {
  DriveApp: { getFoldersByName: () => iter([folder]), createFolder: () => folder, searchFiles: q => iter(/Recorrido 2026-12-16\.kml/.test(q) ? [mk('Recorrido 2026-12-16.kml', gpsKml)] : []) },
  Utilities: { formatDate: (dt, tz, f) => { const x = new Date(dt.getTime() - 6 * 3600e3), p = n => ('0' + n).slice(-2); const ymd = x.getUTCFullYear() + '-' + p(x.getUTCMonth() + 1) + '-' + p(x.getUTCDate()); return f === 'H' ? String(x.getUTCHours()) : f === 'yyyy-MM' ? ymd.slice(0, 7) : ymd; },
    newBlob: (t, m, n) => ({ t, n }), zip: (bs, n) => ({ name: n, inner: bs, setContentType() { return this; } }) }
};
const rows = [row('2026-12-16', 59412, 59452, 'Arranque de operaciones', H, HC, 'El Salitrillo, Huehuetoca', '19.831520, -99.209300'),
  row('2026-12-16', 59452, 59492, 'Regreso a domicilio', 'El Salitrillo, Huehuetoca', '19.831520, -99.209300', H, HC),
  row('2026-12-17', 59492, 59492, 'Apoyo en oficina', H, HC, H, HC), ...Array.from({ length: 3 }, () => Array(15).fill(''))];
const { sh, api } = load(rows, extra);
sh.d[4][6] = '65071932 Asbai Jimenez';
const r = api.earthExport_('2026-12-16');
const kmz = files.filter(f => !f.trashed), day = kmz.find(f => /2026-12-16/.test(f.name)), month = kmz.find(f => /\(mes\)/.test(f.name));
ok('se guardan el KMZ del día y el del mes', day && month && /Asbai Jimenez/.test(day.name), kmz.map(f => f.name));
const k = day.blob.inner[0].t;
ok('trae los dos tramos con sus km', /1\. Arranque de operaciones · 40 km/.test(k) && /2\. Regreso a domicilio · 40 km/.test(k), k.slice(0, 400));
ok('trazo GPS solo del día', /Trazo GPS 16\/12/.test(k) && /-99.2093,19.8315,0/.test(k) && !/-99,19,0/.test(k));
ok('carpeta del día con fecha para Earth', /<TimeSpan><begin>2026-12-16T00:00:00<\/begin>/.test(k) && /16\/12\/2026 · 80 km/.test(k));
const mk2 = month.blob.inner[0].t;
ok('el mes incluye el día de oficina sin movimiento', /17\/12\/2026 · 0 km · Apoyo en oficina/.test(mk2) && r.km === 80 && r.days === 2, r);
ok('KML bien formado (escapado)', !/&(?!amp;|lt;|gt;)/.test(mk2));
api.earthExport_('2026-12-16');
ok('al repetir reemplaza, no duplica', files.filter(f => !f.trashed).length === 2, files.map(f => f.name + f.trashed));
console.log(fails ? fails + ' FALLAS' : 'TODO BIEN'); process.exit(fails ? 1 : 0);
