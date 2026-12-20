/* Plan K23 — sincronizacion con server.py.
 *
 * localStorage sigue siendo la copia local. Si la pagina no la sirve server.py
 * (doble clic, hosting estatico) esto no hace nada.
 *
 * Se recuerda la ultima version del servidor que vio esta pestania y el texto
 * que tenia en ese momento. Con eso se sabe quien cambio: este dispositivo, el
 * servidor, los dos (se pregunta) o ninguno.
 */
(function () {
  'use strict';

  var API = 'api/estado';
  var CLAVE = 'plank23-sync';
  var CADA_MS = 30000;

  var app = null;          // { leer, aplicar, vacio, preguntar, respaldar }
  var meta = null;         // { version, texto }  (en memoria: cada pestania la suya)
  var enCurso = false;
  var repetir = false;
  var temporizador = null;
  var cartel = null;
  var timer = null;
  var pospuesto = null;    // version del conflicto que quedo sin resolver

  function leerMeta() {
    try { return JSON.parse(localStorage.getItem(CLAVE)); } catch (e) { return null; }
  }

  function anotar(version, texto) {
    meta = { version: version, texto: texto };
    pospuesto = null;
    try { localStorage.setItem(CLAVE, JSON.stringify(meta)); } catch (e) { /* sin persistencia */ }
  }

  function mostrar(texto) {
    if (typeof document === 'undefined' || !document.body) return;
    if (!cartel) {
      cartel = document.createElement('button');
      cartel.type = 'button';
      cartel.setAttribute('aria-live', 'polite');
      cartel.style.cssText = 'position:fixed;right:8px;bottom:8px;font-size:12px;opacity:.6;background:none;border:0;color:inherit';
      cartel.onclick = function () { pospuesto = null; sincronizar(); };
      document.body.appendChild(cartel);
    }
    cartel.textContent = texto;
  }

  // Sin esto un pedido colgado frena todas las sincronizaciones siguientes.
  function limite() {
    return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined;
  }

  function pedirEstado() {
    return fetch(API, { cache: 'no-store', signal: limite() }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    });
  }

  function subir(base, texto) {
    return fetch(API, {
      method: 'PUT',
      signal: limite(),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base: base, datos: JSON.parse(texto) })
    }).then(function (r) {
      if (r.status === 409) { repetir = true; return; }   // alguien subio antes
      if (!r.ok) throw new Error(r.status);
      return r.json().then(function (j) { anotar(j.version, texto); });
    });
  }

  function bajar(srv) {
    app.aplicar(srv.datos);
    anotar(srv.version, app.leer());
  }

  function resolver(srv) {
    var local = app.leer();
    var sucio = meta ? local !== meta.texto : !app.vacio();

    if (srv.version === 0) return app.vacio() && !meta ? null : subir(0, local);
    if (meta && meta.version === srv.version) return sucio ? subir(srv.version, local) : null;
    if (!sucio) return bajar(srv);
    if (local === JSON.stringify(srv.datos, null, 2)) return anotar(srv.version, local);

    if (pospuesto === srv.version) return;
    return app.preguntar().then(function (eleccion) {
      if (eleccion === 'local') return subir(srv.version, local);
      if (eleccion !== 'servidor') { pospuesto = srv.version; return; }
      app.respaldar();
      return bajar(srv);
    });
  }

  function sincronizar() {
    if (!app) return Promise.resolve();
    if (enCurso) { repetir = true; return Promise.resolve(); }
    enCurso = true;
    repetir = false;
    return pedirEstado()
      .then(resolver)
      .then(function () {
        mostrar(pospuesto === null ? 'Sincronizado' : 'Sin sincronizar: tocá acá para resolver');
      })
      .catch(function (e) {
        if (e.message === '404') return apagar();   // no hay server.py: hosting estatico
        mostrar('Sin conexión: se guarda en este dispositivo');
      })
      .then(function () {
        enCurso = false;
        if (repetir) return sincronizar();
      });
  }

  function cambio() {
    if (!app) return;
    clearTimeout(temporizador);
    temporizador = setTimeout(sincronizar, 600);
  }

  function apagar() {
    app = null;
    clearInterval(timer);
    if (cartel) cartel.remove();
  }

  function iniciar(puente) {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return;
    meta = leerMeta();
    app = puente;   // aunque ahora no haya conexion, se sigue reintentando
    window.addEventListener('focus', sincronizar);
    window.addEventListener('online', sincronizar);
    timer = setInterval(sincronizar, CADA_MS);
    if (timer && timer.unref) timer.unref();   // para las pruebas en node
    sincronizar();
  }

  function olvidar() {
    meta = null;
    try { localStorage.removeItem(CLAVE); } catch (e) { /* sin persistencia */ }
  }

  window.Sync = {
    iniciar: iniciar, cambio: cambio, sincronizar: sincronizar, olvidar: olvidar,
    activa: function () { return !!app && !!meta; }
  };
})();
