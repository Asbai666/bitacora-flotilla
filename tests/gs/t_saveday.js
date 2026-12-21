const { load } = require('./harness');
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const row = (f, ki, kf, asu) => { const r = Array(15).fill(''); r[5] = D(f); r[6] = ki; r[7] = kf; r[9] = asu; r[11] = 'x'; return r; };
const show = (sh, api) => { const t = api.totalsRow_(sh); return sh.d.slice(8, t - 1).filter(r => r[5] !== '').map(r => api.isoAny_(r[5]).slice(8) + ':' + r[6] + '-' + r[7] + ' ' + r[9]); };
let fails = 0; const ok = (n, c, info) => { console.log((c ? '  ok   ' : '  FALLA ') + n + (c ? '' : '  → ' + JSON.stringify(info))); if (!c) fails++; };
const CODE = process.argv[2];
const base = () => [row('2026-12-03', 100, 120, 'A'), row('2026-12-03', 120, 130, 'Regreso'), row('2026-12-05', 130, 140, 'B'), row('2026-12-18', 140, '', ''), ...Array.from({ length: 5 }, () => Array(15).fill(''))];
const E = (ki, kf, asu) => ({ kmIni: ki, kmFin: kf, asunto: asu, de: 'd', deC: '', a: 'a', aC: '' });
{ // insertar en medio
  const { sh, api } = load(base()); const tot0 = api.totalsRow_(sh);
  const r = api.saveDay_({ date: '2026-12-04', entries: [E(130, 130, 'DÍA DE DESCANSO')] });
  ok('día 4 entre el 3 y el 5', JSON.stringify(show(sh, api)) === JSON.stringify(['03:100-120 A', '03:120-130 Regreso', '04:130-130 DÍA DE DESCANSO', '05:130-140 B', '18:140- ']), show(sh, api));
  ok('fila devuelta = 11', r.rows[0] === 11, r); ok('la hoja no crece', api.totalsRow_(sh) === tot0, [api.totalsRow_(sh), tot0]);
}
{ // agregar al final
  const { sh, api } = load(base());
  api.saveDay_({ date: '2026-12-19', entries: [E(150, 160, 'C'), E(160, 170, 'Regreso')] });
  ok('día 19 al final', show(sh, api).slice(-2).join('|') === '19:150-160 C|19:160-170 Regreso', show(sh, api));
}
{ // reemplazar el 18 (abierto) por el día completo
  const { sh, api } = load(base()); const tot0 = api.totalsRow_(sh);
  api.saveDay_({ date: '2026-12-18', replace: true, entries: [E(140, 150, 'Arranque'), E(150, 155, 'Aud'), E(155, 170, 'Regreso')] });
  ok('día 18 reemplazado', show(sh, api).slice(-3).join('|') === '18:140-150 Arranque|18:150-155 Aud|18:155-170 Regreso' && show(sh, api).length === 6, show(sh, api));
  ok('totales en su lugar', api.totalsRow_(sh) === tot0, [api.totalsRow_(sh), tot0]);
}
{ // varios días en medio, en orden
  const { sh, api } = load(base());
  api.saveDay_({ date: '2026-12-16', entries: [E(140, 140, 'DÍA DE DESCANSO')] });
  api.saveDay_({ date: '2026-12-17', entries: [E(140, 140, 'DÍA DE DESCANSO')] });
  api.saveDay_({ date: '2026-12-04', entries: [E(130, 130, 'DÍA DE DESCANSO')] });
  ok('4, 16 y 17 en orden', show(sh, api).map(x => x.slice(0, 2)).join(',') === '03,03,04,05,16,17,18', show(sh, api));
}
{ // otro mes y carga protegida
  const { sh, api } = load(base());
  let e = ''; try { api.saveDay_({ date: '2026-11-30', entries: [E(1, 2, 'x')] }); } catch (x) { e = x.message; }
  ok('rechaza otro mes', /otro mes/.test(e), e);
  sh.d[10][2] = 500; e = '';
  try { api.saveDay_({ date: '2026-12-05', replace: true, entries: [E(130, 140, 'x')] }); } catch (x) { e = x.message; }
  ok('no reemplaza un día con carga', /carga/.test(e), e);
}
console.log(fails ? fails + ' FALLAS' : 'TODO BIEN'); process.exit(fails ? 1 : 0);
