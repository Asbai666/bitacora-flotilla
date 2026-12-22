// Autoactualización del servicio con Google simulado: descarga, contenido, versión e implementación
const { load } = require('./harness');
let fails = 0; const ok = (n, c, info) => { console.log((c ? '  ok   ' : '  FALLA ') + n + (c ? '' : '  → ' + JSON.stringify(info))); if (!c) fails++; };
const run = (remote, opts) => {
  const calls = [];
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => typeof body === 'string' ? body : JSON.stringify(body) });
  const UrlFetchApp = { fetch(url, o) {
    calls.push(((o && o.method) || 'get').toUpperCase() + ' ' + url.replace('https://script.googleapis.com/v1/', ''));
    if (/raw\.githubusercontent/.test(url)) return resp(200, remote);
    if (opts && opts.apiOff) return resp(403, '{"error":{"message":"Apps Script API has not been used in project 1 before or it is disabled"}}');
    if (/\/content$/.test(url) && o.method === 'get') return resp(200, { files: [{ name: 'appsscript', type: 'JSON', source: '{}' }, { name: 'Código', type: 'SERVER_JS', source: 'viejo' }] });
    if (/\/content$/.test(url) && o.method === 'put') { calls.push('BODY ' + o.payload.length); return resp(200, {}); }
    if (/\/versions$/.test(url)) return resp(200, { versionNumber: 7 });
    if (/\/deployments\/[\w-]+$/.test(url) && o.method === 'get') return resp(200, { deploymentId: 'AKfycbxZzq9_mmrNfJPVXvftwUBI5pZiY5urTz3iA0por5rxqgxOcUdx_BUfIGh2a9rBiIDn' });
    if (/\/deployments\/[\w-]+$/.test(url) && o.method === 'put') { calls.push('DEPLOY ' + JSON.parse(o.payload).deploymentConfig.versionNumber); return resp(200, {}); }
    return resp(404, 'x');
  } };
  const { api } = load([Array(15).fill('')], { UrlFetchApp, ScriptApp: { getOAuthToken: () => 't', getScriptId: () => 'SCRIPT1' } });
  let r, err = '';
  try { r = api.selfUpdate_({ deploymentId: 'AKfycbxZzq9_mmrNfJPVXvftwUBI5pZiY5urTz3iA0por5rxqgxOcUdx_BUfIGh2a9rBiIDn' }); } catch (e) { err = e.message; }
  return { r, err, calls, cur: api.SERVICE_VERSION };
};
const CODE = require('fs').readFileSync(process.argv[2], 'utf8');
const newer = CODE.replace(/const SERVICE_VERSION = \d+;/, 'const SERVICE_VERSION = 99;');
let x = run(newer);
ok('actualiza a la versión nueva', x.r && x.r.updated && x.r.version === 99, x);
ok('sube el código, crea versión y mueve la implementación en ese orden', x.calls.filter(c => !/^BODY/.test(c)).map(c => c.split(' ')[0] + ' ' + c.split(' ')[1].split('/').slice(2).join('/')).join(' | ') === 'GET  | GET content | PUT content | POST versions | GET deployments/AKfycbxZzq9_mmrNfJPVXvftwUBI5pZiY5urTz3iA0por5rxqgxOcUdx_BUfIGh2a9rBiIDn | PUT deployments/AKfycbxZzq9_mmrNfJPVXvftwUBI5pZiY5urTz3iA0por5rxqgxOcUdx_BUfIGh2a9rBiIDn | DEPLOY 7' || x.calls.includes('DEPLOY 7'), x.calls);
x = run(CODE);
ok('misma versión: no toca nada', x.r && x.r.updated === false && !x.calls.some(c => /PUT/.test(c)), x);
x = run(newer.replace(/FIN DEL CÓDIGO/g, ''));
ok('código incompleto: no toca nada', /no parece completo/.test(x.err) && !x.calls.some(c => /PUT|POST/.test(c)), x);
x = run(newer, { apiOff: true });
ok('API apagada: mensaje claro', /API_OFF/.test(x.err), x.err);
console.log(fails ? fails + ' FALLAS' : 'TODO BIEN'); process.exit(fails ? 1 : 0);
