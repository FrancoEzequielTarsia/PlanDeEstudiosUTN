/* Prueba sync.js contra un server.py real, simulando dos dispositivos.
 *   node test-sync.js
 */
'use strict';
var fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
var cp = require('child_process');

var puerto = 18000 + Math.floor(Math.random() * 1000);
var URL_BASE = 'http://127.0.0.1:' + puerto + '/';
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plank23-'));
var server = cp.spawn('python3', [path.join(__dirname, 'server.py'), '--port', String(puerto),
  '--db', path.join(dir, 'e.db')], { stdio: 'ignore' });
var codigo = fs.readFileSync(path.join(__dirname, 'sync.js'), 'utf8');
var fallas = 0;

function ok(cond, msg) { console.log((cond ? '  ok   ' : '  FALLA ') + msg); if (!cond) fallas++; }
function espera(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var VACIO = { materias: {} };

function dispositivo(eleccion) {
  var guardado = {}, d = { datos: VACIO, preguntas: 0, respaldos: 0, eleccion: eleccion, red: true };
  var ventana = { addEventListener: function () {} };
  vm.runInNewContext(codigo, {
    window: ventana,
    localStorage: {
      getItem: function (k) { return k in guardado ? guardado[k] : null; },
      setItem: function (k, v) { guardado[k] = String(v); }
    },
    fetch: function (u, o) {
      return d.red ? fetch(URL_BASE + u, o) : Promise.reject(new TypeError('sin red'));
    },
    setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval
  });
  d.arrancar = function () {
    ventana.Sync.iniciar({
      leer: function () { return JSON.stringify(d.datos, null, 2); },
      aplicar: function (x) { d.datos = x; },
      vacio: function () { return !Object.keys(d.datos.materias).length; },
      preguntar: function () { d.preguntas++; return Promise.resolve(d.eleccion); },
      respaldar: function () { d.respaldos++; }
    });
    return espera(300);
  };
  d.marcar = function (m) {
    d.datos = JSON.parse(JSON.stringify(d.datos));
    d.datos.materias[m] = { estado: 'aprobada' };
  };
  d.sync = function () { return ventana.Sync.sincronizar(); };
  d.tiene = function () { return Object.keys(d.datos.materias).sort().join(','); };
  return d;
}

function version() { return fetch(URL_BASE + 'api/estado').then(function (r) { return r.json(); }); }

(async function () {
  for (var i = 0; i < 50; i++) { try { await version(); break; } catch (e) { await espera(100); } }

  var pc = dispositivo('servidor'), cel = dispositivo('servidor');
  pc.marcar('A'); await pc.arrancar();
  ok((await version()).version === 1, 'la PC con datos los sube al servidor vacio');
  await cel.arrancar();
  ok(cel.tiene() === 'A' && (await version()).version === 1, 'un celular vacio baja y no pisa nada');

  cel.marcar('B'); await cel.sync(); await pc.sync();
  ok(pc.tiene() === 'A,B', 'lo marcado en el celular aparece en la PC');
  ok(pc.preguntas + cel.preguntas === 0, 'sin preguntas cuando no hay conflicto');

  pc.marcar('C'); cel.marcar('D'); await pc.sync(); await cel.sync();
  ok(cel.preguntas === 1 && cel.tiene() === 'A,B,C', 'conflicto: pregunta y usa el servidor');
  ok(cel.respaldos === 1, 'descarga una copia antes de descartar lo local');

  var otro = dispositivo(''); otro.marcar('Z'); await otro.arrancar();
  var antes = (await version()).version;
  await otro.sync();
  ok((await version()).version === antes && otro.tiene() === 'Z' && otro.preguntas === 1,
     'cerrar la pregunta no pisa nada ni vuelve a preguntar');

  otro.eleccion = 'local'; otro.marcar('Y'); pc.marcar('E'); await pc.sync(); await otro.sync();
  await pc.sync();
  ok(pc.tiene() === 'Y,Z', 'conflicto: elegir este dispositivo sube lo local');

  var sinRed = dispositivo('servidor'); sinRed.red = false; await sinRed.arrancar();
  sinRed.red = true; await sinRed.sync();
  ok(sinRed.tiene() === 'Y,Z', 'si falla el primer pedido, reintenta');

  var r = await fetch(URL_BASE + 'api/estado', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base: 0, datos: VACIO }) });
  ok(r.status === 409, 'el servidor rechaza subir sobre una version vieja');

  r = await fetch(URL_BASE + 'api/estado', { method: 'PUT', body: '{}',
    headers: { 'Content-Type': 'text/plain' } });
  ok(r.status === 415, 'rechaza escrituras que no son JSON');
  r = await fetch(URL_BASE + 'server.py');
  ok(r.status === 404, 'no sirve archivos fuera de la app');

  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fallas ? '\n' + fallas + ' fallas' : '\nTodo en orden');
  process.exit(fallas ? 1 : 0);
})().catch(function (e) { server.kill(); console.error(e); process.exit(1); });
