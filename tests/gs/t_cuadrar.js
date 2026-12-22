// Revisión y cuadre de lo editado a mano en la hoja
const { load } = require('./harness');
let fails = 0; const ok = (n, c, info) => { console.log((c ? '  ok   ' : '  FALLA ') + n + (c ? '' : '  → ' + JSON.stringify(info))); if (!c) fails++; };
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const H = 'Domicilio particular · Bosques de Arrayanes 11, Bosques del Valle', HC = '19.646910, -99.118062';
const row = (f, ki, kf, asu, de, deC, a, aC) => { const r = Array(15).fill(''); r[5] = D(f); r[6] = ki; r[7] = kf; r[8] = '=H-G'; r[9] = asu; r[11] = de; r[12] = deC; r[13] = a; r[14] = aC; return r; };
const rows = [
  row('2026-12-10', 59181, 59185, 'Evento trimestral', H, HC, 'Calle Miramontes 5', '19.672176, -99.126558'),
  row('2026-12-10', 59184, 59194, 'Evento trimestral', 'Calle Miramontes 5', '19.672176, -99.126558', 'Avenida 2 de Marzo 80', '19.673821, -99.130290'),
  row('2026-12-10', 59195, 59195, 'Regreso a domicilio', 'Calle Miramontes 5', '19.672180, -99.126603', H, HC),
  row('2026-12-12', 59195, 59195, 'Apoyo en oficina', 'Domicilio', '', 'Arrayanes 11 Coacalco', ''),
  row('2026-12-11', 59195, 59195, 'DÍA DE DESCANSO', '', '', '', ''),
  row('2026-12-21', 59195, 59215, 'Auditorías a cuadrilla', H, HC, 'Bosques de Arrayanes 7', '19.646887, -99.117881'),
  row('2026-12-21', 59215, 59230, 'Regreso a domicilio', 'Calle Clemátides S/N', '19.644771, -99.108458', H, HC),
  row('2026-12-22', 59240, 59260, '', H, HC, 'Zumpango', '19.79, -99.09'),
  ...Array.from({ length: 4 }, () => Array(15).fill(''))];
const { sh, api } = load(rows);
const r = api.cuadrar_(sh, { apply: true, tz: 'America/Mexico_City' });
const t = api.totalsRow_(sh), out = sh.d.slice(8, t - 1).filter(x => x[5] !== '').map(x => [api.isoAny_(x[5]).slice(8), x[6], x[7], String(x[9]).slice(0, 12), String(x[11]).slice(0, 22), x[12]]);
ok('10/12: la cadena empieza donde termina el tramo anterior', JSON.stringify(out.slice(0, 3).map(x => [x[1], x[2]])) === JSON.stringify([[59181, 59185], [59185, 59194], [59194, 59195]]), out.slice(0, 3));
ok('11 y 12 quedan en orden por fecha', out[3][0] === '11' && out[4][0] === '12', out.map(x => x[0]));
ok('domicilio escrito igual y con coordenadas', out[4][4] === H.slice(0, 22) && out[4][5] === HC, out[4]);
ok('21/12: el regreso sale de donde llegó el tramo anterior', out[6][4] === 'Bosques de Arrayanes 7' && out[6][5] === '19.646887, -99.117881', out[6]);
ok('22/12: km sin registrar entre días se avisa, no se toca', out[7][1] === 59240 && r.issues.some(x => /faltan 10 km sin registrar/.test(x)), [out[7], r.issues]);
ok('asunto vacío se avisa', r.issues.some(x => /sin asunto/.test(x)), r.issues);
ok('lista de cuadres hechos', r.fixes.length >= 4, r.fixes);
const r2 = api.cuadrar_(sh, { apply: true, tz: 'America/Mexico_City' });
ok('segunda pasada sin cambios', r2.fixes.length === 0, r2.fixes);
// cargas contra evidencias, fechas del mes y distancia
{
  const c = (f, ki, kf, no, imp, lit) => { const r = row(f, ki, kf, 'Gasolinería', H, HC, H, HC); r[0] = no; r[1] = r[5]; r[2] = imp; r[3] = lit; return r; };
  const ev = (lit, imp, fe, od) => { const g = Array.from({ length: 30 }, () => []); if (lit) { g[3][8] = lit; g[3][9] = imp; g[4][8] = fe; } g[24] = ['COMENTARIOS:', od ? 'Folio: 1 · Odómetro: ' + od + ' km' : '']; return g; };
  const rows2 = [c('2026-12-01', 100, 100, '1', 500, 5), row('2026-12-01', 100, 400, 'Auditorías', H, HC, 'Tula', '20.05, -99.34'), Object.assign(c('2026-12-03', 400, 400, '3', 300, 10), { 11: 'Tula', 12: '20.05, -99.34', 13: 'Tula', 14: '20.05, -99.34' }), row('2026-12-03', 400, 401, 'Auditorías', 'Tula', '20.05, -99.34', H, HC), ...Array.from({ length: 3 }, () => Array(15).fill(''))];
  const { sh, api } = load(rows2, { __ev: { '1a Evidencia': ev(5, 500, '30/11/2026 22:10', 100), '2a Evidencia': ev(), '3a Evidencia': ev(15, 250, '05/12/2026 10:00', 0) } });
  const r = api.cuadrar_(sh, { apply: false, tz: 'America/Mexico_City' }), has = re => r.issues.some(x => re.test(x));
  ok('fecha de carga distinta al ticket', has(/Carga 1 .*ticket dice 30\/11/), r.issues);
  ok('número de carga salteado', has(/2ª del mes pero dice No. 3/), r.issues);
  ok('carga sin su evidencia', has(/la carga 2 no tiene su evidencia/), r.issues);
  ok('evidencia sin carga en la Bitácora', has(/3a Evidencia: tiene una carga/), r.issues);
  ok('día del mes sin registro', has(/Día 02\/12: sin registro/), r.issues);
  ok('km menos que la línea recta', has(/Fila 12 .*línea recta/), r.issues);
  ok('rendimiento fuera de lo normal', has(/km\/L/), r.issues);
}
console.log(fails ? fails + ' FALLAS' : 'TODO BIEN'); process.exit(fails ? 1 : 0);
