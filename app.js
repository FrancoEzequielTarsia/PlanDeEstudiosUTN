/* Plan K23 — interfaz.
 *
 * Este archivo dibuja y edita. La aritmetica oficial vive en calculo.js, que no
 * toca el DOM y se prueba aparte con: node test-calculo.js
 */
(function () {
  'use strict';

  var C = window.Calculo;
  var ETIQUETA = C.ETIQUETA;
  var CICLO = C.cicloLectivo(new Date());

  var CLAVE = 'plank23.v3';
  var CLAVE_VIEJA = 'plank23.v2';
  var CLAVE_TEMA = 'plank23.tema.v2';

  var datos = { materias: {}, electivas: [], ajustes: C.ajustesVacios(), horarios: normalizarHorarios() };
  var persistencia = true;

  var seccion = 'plan';
  var abierta = null;      // materia expandida en la lista
  var enMapa = null;       // materia seleccionada en el mapa
  var soloPuedo = false;
  var seleccionSim = {};   // materias marcadas en el simulador
  var verTodas = false;    // el simulador muestra también las no habilitadas
  var simInicializado = false;
  var pila = [];           // estados anteriores, para deshacer
  var deshaciendo = false;
  var ultimoGuardado = null;

  // --------------------------------------------------------------- datos

  function todas() { return PLAN_K23.concat(datos.electivas); }

  // Lo que de verdad cuenta para tu carrera: el plan menos lo que está marcado
  // `noCuenta` (Seminario Integrador y PPS), más las electivas que cargaste.
  // Las `noCuenta` se ven en la grilla por nivel para saber que existen, pero no
  // participan de ningún cálculo: ni del total, ni del peso, ni del camino
  // crítico. La única excepción es el título intermedio, que sí pide el
  // Seminario Integrador y trabaja sobre PLAN_K23 completo.
  function activas() {
    return obligatoriasActivas().concat(datos.electivas);
  }
  function obligatoriasActivas() {
    return PLAN_K23.filter(function (m) { return !m.noCuenta; });
  }

  var indice = {};
  function reindexar() {
    indice = {};
    todas().forEach(function (m) { indice[m.codigo] = m; });
  }

  function estadoDe(id) { return C.estadoDe(datos.materias[id]); }
  function puedeCursar(m) { return C.puedeCursar(m, estadoDe); }
  function faltantes(m) { return C.faltantes(m, estadoDe); }

  function adoptar(d) {
    datos = {
      materias: d.materias,
      electivas: d.electivas || [],
      ajustes: Object.assign(C.ajustesVacios(), d.ajustes || {}),
      horarios: normalizarHorarios(d.horarios)
    };
    // `finalesAdeudados` ya no se carga a mano: se deriva de las regularizadas.
    delete datos.ajustes.finalesAdeudados;
  }

  function cargar() {
    var crudo = null, viejo = null;
    try {
      crudo = localStorage.getItem(CLAVE);
      if (!crudo) viejo = localStorage.getItem(CLAVE_VIEJA);
    } catch (e) {
      persistencia = false;
      avisar('Este navegador no permite guardar datos en esta página, así que lo que cargues se ' +
             'pierde al cerrarla. Usá Exportar para guardar un respaldo.');
    }

    if (crudo) {
      try {
        var d = JSON.parse(crudo);
        if (!d || !d.materias) throw new Error('formato');
        adoptar(d);
      } catch (e) {
        if (window.Sync) window.Sync.olvidar();
        avisar('El estado guardado estaba dañado y no se pudo leer, así que la app arranca vacía. ' +
               'Si tenés un respaldo, usá Importar.');
      }
      return;
    }
    if (window.Sync) window.Sync.olvidar();

    // Migración desde la versión anterior, donde "Regularizada" significaba
    // materia aprobada. Ahora significa cursada aprobada con final adeudado, así
    // que lo guardado entonces corresponde a "Aprobada".
    if (!viejo) return;
    try {
      var v = JSON.parse(viejo);
      if (!v || !v.materias) return;
      var convertidas = 0;
      Object.keys(v.materias).forEach(function (k) {
        if (v.materias[k] && v.materias[k].estado === 'regularizada') {
          v.materias[k].estado = 'aprobada';
          convertidas++;
        }
      });
      adoptar(v);
      guardar();
      if (convertidas) {
        avisar('«Regularizada» cambió de significado: ahora quiere decir que aprobaste la cursada ' +
               'y todavía debés el final. Las ' + convertidas + ' materias que tenías marcadas así ' +
               'pasaron a «Aprobada», que es lo que significaban antes. Si de alguna te falta ' +
               'rendir el final, marcala como Regularizada.');
      }
    } catch (e) { /* si no se puede migrar, arranca vacía */ }
  }

  function botonDeshacer() {
    var b = document.getElementById('btn-deshacer');
    if (b) b.hidden = pila.length === 0;
  }

  function deshacer() {
    if (!pila.length) return;
    var anterior = pila.pop();
    deshaciendo = true;
    try {
      adoptar(JSON.parse(anterior));
      guardar();
    } finally { deshaciendo = false; }
    botonDeshacer();
    abierta = null;
    pintarAjustes();
    pintarTodo();
  }

  function guardar() {
    var texto = JSON.stringify(datos, null, 2);

    // La pila guarda el estado ANTERIOR a este cambio. Al apilarlo acá y no en
    // cada punto de edición, no hay forma de olvidarse en una rama nueva.
    if (!deshaciendo && ultimoGuardado !== null && ultimoGuardado !== texto) {
      pila.push(ultimoGuardado);
      if (pila.length > 30) pila.shift();
      botonDeshacer();
    }
    ultimoGuardado = texto;

    if (persistencia) {
      try {
        localStorage.setItem(CLAVE, texto);
      } catch (e) {
        persistencia = false;
        avisar('No se pudo guardar el cambio. Exportá el JSON para no perder lo que cargaste.');
      }
    }
    // Copia adicional en el archivo del disco, si está configurada.
    if (window.Disco) window.Disco.escribir(texto);
    if (window.Sync) window.Sync.cambio();
  }

  // ------------------------------------------------------- sincronizacion

  // Estado que llega de otro dispositivo. Se vacía el deshacer para que un
  // "atrás" no revierta cambios hechos en otro lado.
  function aplicarRemoto(d) {
    if (!d || !d.materias) return;
    adoptar(d);
    pila = [];
    ultimoGuardado = JSON.stringify(datos, null, 2);
    if (persistencia) {
      try { localStorage.setItem(CLAVE, ultimoGuardado); } catch (e) { persistencia = false; }
    }
    if (window.Disco) window.Disco.escribir(ultimoGuardado);
    botonDeshacer();
    abierta = null; enMapa = null;
    pintarAjustes();
    pintarTodo();
    if (HERRAMIENTAS[seccion]) irA(seccion);
  }

  // Devuelve 'servidor', 'local' o '' (Esc o "Decidir después").
  function preguntarConflicto() {
    return new Promise(function (res) {
      var d = document.getElementById('modal-conflicto');
      d.returnValue = '';   // Esc conserva el valor del cierre anterior
      d.addEventListener('close', function () { res(d.returnValue); }, { once: true });
      d.showModal();
    });
  }

  function avisar(texto) {
    var el = document.getElementById('aviso');
    el.textContent = texto;
    el.hidden = false;
  }

  // ---------------------------------------------------------------- tema

  function aplicarTema(t) {
    document.documentElement.setAttribute('data-tema', t);
    Array.prototype.forEach.call(document.querySelectorAll('#seg-tema .seg__btn'), function (b) {
      b.setAttribute('aria-checked', String(b.dataset.tema === t));
    });
    try { localStorage.setItem(CLAVE_TEMA, t); } catch (e) { /* sin persistencia */ }
  }

  // -------------------------------------------------------------- helpers

  function el(tag, clase, texto) {
    var n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined && texto !== null) n.textContent = texto;
    return n;
  }

  function esElectiva(id) { return datos.electivas.some(function (e) { return e.codigo === id; }); }

  // Horas semanales de cursada. Las electivas no declaran carga horaria en el
  // listado del plan, así que se les asume `HORAS_ELECTIVA`.
  var HS_ELECTIVA = (typeof HORAS_ELECTIVA === 'number') ? HORAS_ELECTIVA : 4;
  function horasDe(m) {
    return (m && typeof m.horas === 'number') ? m.horas : HS_ELECTIVA;
  }
  function sumaHoras(ms) {
    return ms.reduce(function (a, m) { return a + horasDe(m); }, 0);
  }
  function hs(n) { return n + ' hs semanales'; }

  // El color de una materia sale de su situación, que no es lo mismo que su
  // estado: una sin cursar puede estar habilitada o bloqueada.
  function situacionDe(m) {
    var estado = estadoDe(m.codigo);
    if (m.noCuenta) return estado === 'sin-cursar' ? 'suelta' : estado;
    if (puedeCursar(m)) return 'puede';
    return estado === 'sin-cursar' ? 'bloqueada' : estado;
  }

  function textoSituacion(m) {
    var sit = situacionDe(m);
    var estado = estadoDe(m.codigo);
    if (sit === 'puede') return 'Podés cursarla';
    if (sit === 'bloqueada') {
      var n = faltantes(m).length;
      return n === 1 ? 'Te falta 1' : 'Te faltan ' + n;
    }
    var texto = ETIQUETA[estado];
    if (m.noCuenta) return texto + ' · no suma al total';
    if (estado === 'regularizada') return texto + ' · debés el final';
    return texto;
  }

  function marcaSituacion(sit) {
    if (sit === 'aprobada' || sit === 'promocionada') {
      var t = el('span', 'marca', '✓');
      t.setAttribute('aria-hidden', 'true');
      return t;
    }
    if (sit !== 'bloqueada') return null;
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 12 14');
    svg.setAttribute('class', 'marca marca--candado');
    svg.setAttribute('aria-hidden', 'true');
    var arco = document.createElementNS(ns, 'path');
    arco.setAttribute('d', 'M3 6V4.5a3 3 0 0 1 6 0V6');
    arco.setAttribute('fill', 'none');
    arco.setAttribute('stroke', 'currentColor');
    arco.setAttribute('stroke-width', '1.6');
    var cuerpo = document.createElementNS(ns, 'rect');
    cuerpo.setAttribute('x', '1'); cuerpo.setAttribute('y', '6');
    cuerpo.setAttribute('width', '10'); cuerpo.setAttribute('height', '7');
    cuerpo.setAttribute('rx', '1.5');
    cuerpo.setAttribute('fill', 'currentColor');
    svg.appendChild(arco);
    svg.appendChild(cuerpo);
    return svg;
  }

  function ariaMateria(m) {
    var r = datos.materias[m.codigo];
    var sit = situacionDe(m);
    return m.nombre + '. ' + ETIQUETA[estadoDe(m.codigo)] +
      (sit === 'puede' ? ', podés cursarla' : '') +
      (sit === 'bloqueada' ? ', bloqueada, ' + textoSituacion(m).toLowerCase() + ' de sus correlativas' : '') +
      (m.noCuenta ? ', no cuenta como una materia más' : '') +
      (r && typeof r.nota === 'number' ? ', nota ' + r.nota : '');
  }

  function chip(m) {
    var sit = situacionDe(m);
    var c = el('span', 'chip');
    c.dataset.sit = sit;
    var marca = marcaSituacion(sit);
    if (marca) c.appendChild(marca);
    c.appendChild(document.createTextNode(textoSituacion(m)));
    return c;
  }

  // ------------------------------------------------------------ resumen

  function pintarResumen() {
    var m = C.metricas(activas(), datos, datos.ajustes, new Date());
    var g = function (id) { return document.getElementById(id); };
    var n = function (v) { return v === null || v === undefined ? '—' : String(v); };

    g('peso-viejo').textContent = m.hayDatos ? String(m.pesoViejo) : '—';
    g('peso-nuevo').textContent = m.hayDatos ? String(m.pesoNuevo) : '—';
    g('promedio').textContent = m.promedio === null ? '—' : m.promedio.toFixed(2);
    g('promedio-pond').textContent = m.promedioPonderado === null ? '—' : m.promedioPonderado.toFixed(2);
    // El total va sobre las 43 de la carrera, electivas incluidas: `mApTotal` ya
    // las cuenta. Abajo, la misma cuenta sin electivas, que es lo que se ve en la
    // grilla por nivel.
    var apElectivas = datos.electivas.filter(function (e) {
      return C.APROBADAS[estadoDe(e.codigo)];
    }).length;
    g('aprobadas').textContent = m.mApTotal + ' / ' + totalCarrera();
    g('aprobadas-pie').textContent = (m.mApTotal - apElectivas) + ' / ' +
      obligatoriasActivas().length + ' sin electivas';
    g('habilitadas').textContent = n(activas().filter(puedeCursar).length);

    g('formulas').textContent = m.hayDatos
      ? 'Hasta CL2026: 11×' + m.mApTotal + ' − 5×' + m.aniosCarrera + ' − 3×' + m.finalesDesaprobados +
        '.  Desde CL2027: 11×' + m.mApTotal + ' − 7×' + m.fAdTotal + ' − 19×' + m.fAuCiclo +
        ' − 17×' + m.mAbCiclo + ' + 5×' + m.mRCiclo + '.  Último ciclo lectivo: ' + m.cicloActual + '.'
      : 'Marcá tu primera materia y acá aparece el cálculo con cada término desarmado.';

    g('aj-ciclo-label').textContent = 'en ' + CICLO;
  }

  // ------------------------------------------------------------ materias

  function editor(m) {
    var r = datos.materias[m.codigo] || C.registroVacio();
    var caja = el('div', 'edit');

    // Las que no cuentan se cargan igual que cualquier otra —para que quede
    // anotado— pero se avisa arriba de todo que no mueven ningún número.
    if (m.noCuenta) {
      var expl = el('p', 'edit__nota');
      expl.appendChild(el('b', null, 'No cuenta como una materia más. '));
      expl.appendChild(document.createTextNode(
        (m.motivoNoCuenta ? m.motivoNoCuenta + ' ' : '') +
        'Podés cargarle el estado para tenerlo anotado, pero no entra en el total de la carrera, ' +
        'ni en el peso académico, ni en el camino crítico, y no aparece en el mapa ni en las ' +
        'herramientas.'));
      caja.appendChild(expl);
    }

    caja.appendChild(el('span', 'edit__lab', 'Estado'));
    var ops = el('div', 'edit__estados');
    ops.setAttribute('role', 'radiogroup');
    ops.setAttribute('aria-label', 'Estado de ' + m.nombre);
    C.ESTADOS.forEach(function (e) {
      var o = el('button', 'opt');
      o.type = 'button';
      o.setAttribute('role', 'radio');
      o.setAttribute('aria-checked', String(r.estado === e.id));
      o.dataset.sit = e.id;
      var pt = el('i', 'chip__pt');
      pt.setAttribute('aria-hidden', 'true');
      pt.style.background = colorDe(e.id);
      o.appendChild(pt);
      o.appendChild(document.createTextNode(e.etiqueta));
      o.addEventListener('click', function () {
        var yaEstabaAprobada = !!C.APROBADAS[r.estado];
        datos.materias[m.codigo] = r;
        r.estado = e.id;
        if (e.id === 'sin-cursar') { r.nota = null; r.anio = null; }
        else if (!r.anio) r.anio = CICLO;
        guardar();
        pintarTodo();
        if (!yaEstabaAprobada && C.APROBADAS[e.id]) festejar();
      });
      ops.appendChild(o);
    });
    caja.appendChild(ops);

    if (r.estado !== 'sin-cursar') {
      var campos = el('div', 'edit__campos');
      campos.style.marginTop = '14px';

      var cNota = el('label', 'campito');
      cNota.appendChild(el('span', null, 'Nota'));
      var iNota = el('input', 'campo num');
      iNota.type = 'number'; iNota.min = '1'; iNota.max = '10'; iNota.step = '1';
      iNota.placeholder = '1 a 10';
      iNota.value = typeof r.nota === 'number' ? String(r.nota) : '';
      // La nota es la del final (o la de promoción). Una materia regularizada
      // todavía no tiene nota de final.
      iNota.disabled = !C.APROBADAS[r.estado];
      if (iNota.disabled) {
        iNota.placeholder = r.estado === 'regularizada' ? 'Falta rendir el final' : 'Sin nota todavía';
      }
      cNota.appendChild(iNota);
      campos.appendChild(cNota);

      var cAnio = el('label', 'campito');
      cAnio.appendChild(el('span', null, 'Año'));
      var iAnio = el('input', 'campo num');
      iAnio.type = 'number'; iAnio.min = '1990'; iAnio.max = String(CICLO + 1); iAnio.step = '1';
      iAnio.placeholder = String(CICLO);
      iAnio.value = r.anio ? String(r.anio) : '';
      cAnio.appendChild(iAnio);
      campos.appendChild(cAnio);

      caja.appendChild(campos);

      var err = el('p', 'edit__err');
      err.hidden = true;
      caja.appendChild(err);

      iNota.addEventListener('change', function () {
        var v = iNota.value === '' ? null : parseInt(iNota.value, 10);
        if (v !== null && (isNaN(v) || v < 1 || v > 10)) {
          err.textContent = 'La nota tiene que ser un número entero del 1 al 10.';
          err.hidden = false;
          return;
        }
        err.hidden = true;
        r.nota = v;
        guardar();
        pintarResumen();
        pintarGrilla();   // sólo la grilla: el editor no se rearma y no se pierde el foco
      });

      iAnio.addEventListener('change', function () {
        var v = iAnio.value === '' ? null : parseInt(iAnio.value, 10);
        if (v !== null && (isNaN(v) || v < 1990 || v > CICLO + 1)) {
          err.textContent = 'El año tiene que estar entre 1990 y ' + (CICLO + 1) + '.';
          err.hidden = false;
          return;
        }
        err.hidden = true;
        r.anio = v;
        guardar();
        pintarResumen();
      });
    }

    // Que le falta / que destraba, en una linea.
    var falta = faltantes(m);
    var nota = el('p', 'edit__nota');
    if (!(m.correlativas || []).length) {
      nota.textContent = 'No tiene correlativas.';
    } else if (falta.length === 0) {
      nota.textContent = 'Cumplís sus ' + m.correlativas.length + ' correlativas.';
    } else {
      nota.appendChild(document.createTextNode(
        (falta.length === 1 ? 'Te falta: ' : 'Te faltan: ')));
      nota.appendChild(el('b', null, falta.map(function (f) {
        return indice[f.de] ? indice[f.de].nombre : f.de;
      }).join(', ') + '.'));
    }
    caja.appendChild(nota);

    if ((m.correlativas || []).length || C.dependientes(m.codigo, todas()).length) {
      var ir = el('button', 'edit__ir', 'Ver en el mapa de correlativas ›');
      ir.type = 'button';
      ir.addEventListener('click', function () {
        enMapa = m.codigo;
        irA('correlativas');
      });
      caja.appendChild(ir);
    }

    if (esElectiva(m.codigo)) {
      var quitar = el('button', 'edit__ir', 'Quitar esta electiva');
      quitar.type = 'button';
      quitar.style.color = 'var(--rojo)';
      quitar.style.display = 'block';
      quitar.addEventListener('click', function () {
        datos.electivas = datos.electivas.filter(function (e) { return e.codigo !== m.codigo; });
        delete datos.materias[m.codigo];
        datos.horarios.forEach(function (alt) { quitarDeAlternativa(alt, m.codigo); });
        if (abierta === m.codigo) abierta = null;
        reindexar();
        guardar();
        pintarTodo();
      });
      caja.appendChild(quitar);
    }

    return caja;
  }

  function colorDe(estado) {
    if (estado === 'cursando') return 'var(--violeta)';
    if (estado === 'regularizada') return 'var(--amarillo)';
    if (estado === 'aprobada') return 'var(--verde)';
    if (estado === 'promocionada') return 'var(--verde)';
    if (estado === 'abandonada') return 'var(--rojo)';
    return 'var(--gris)';
  }

  // Celda de la grilla: pintada entera según la situación, con ella escrita.
  function celda(m) {
    var r = datos.materias[m.codigo];
    var sit = situacionDe(m);

    var b = el('button', 'celda');
    b.type = 'button';
    b.dataset.id = m.codigo;
    b.dataset.sit = sit;
    b.title = m.nombre;
    if (abierta === m.codigo) b.classList.add('is-abierta');

    b.appendChild(el('span', 'celda__nom', m.nombre));

    var pie = el('span', 'celda__pie');
    var marca = marcaSituacion(sit);
    if (marca) pie.appendChild(marca);
    pie.appendChild(el('span', null, textoSituacion(m)));
    if (r && typeof r.nota === 'number') pie.appendChild(el('span', 'celda__nota', String(r.nota)));
    b.appendChild(pie);

    b.setAttribute('aria-label', ariaMateria(m));
    b.setAttribute('aria-expanded', String(abierta === m.codigo));
    return b;
  }

  function pintarNiveles() {
    pintarGrilla();
    pintarEditor();
  }

  function pintarGrilla() {
    var cont = document.getElementById('niveles');
    cont.textContent = '';

    for (var n = 1; n <= 5; n++) {
      var delNivel = obligatoriasActivas().filter(function (m) { return m.nivel === n; });
      if (soloPuedo) delNivel = delNivel.filter(puedeCursar);

      var col = el('div', 'nivel');
      col.appendChild(el('h3', 'nivel__cab', 'Nivel ' + n));
      var card = el('div', 'card');
      if (!delNivel.length) {
        card.appendChild(el('p', 'vacio', 'Nada por acá.'));
      } else {
        delNivel.forEach(function (m) { card.appendChild(celda(m)); });
      }
      col.appendChild(card);
      cont.appendChild(col);
    }
    cont.appendChild(columnaElectivas());
  }

  // Sexta columna: las que ya elegiste y un casillero por cada una que falta.
  function columnaElectivas() {
    var col = el('div', 'nivel');
    col.appendChild(el('h3', 'nivel__cab', 'Electivas'));
    var card = el('div', 'card');

    var elegidas = soloPuedo ? datos.electivas.filter(puedeCursar) : datos.electivas;
    elegidas.forEach(function (m) { card.appendChild(celda(m)); });

    for (var i = datos.electivas.length; i < CUPO_ELECTIVAS; i++) {
      var elegir = el('button', 'celda celda--elegir');
      elegir.type = 'button';
      elegir.appendChild(el('span', 'celda__nom', '+ Elegir electiva'));
      elegir.appendChild(el('span', 'celda__pie', 'De 3.º o 4.º nivel'));
      elegir.addEventListener('click', abrirElectiva);
      card.appendChild(elegir);
    }

    for (var j = 0; !soloPuedo && j < ELECTIVAS_NIVEL5; j++) {
      var hueco = el('div', 'celda celda--hueco');
      hueco.dataset.sit = 'bloqueada';
      hueco.appendChild(el('span', 'celda__nom', 'Electiva de 5.º'));
      var pie = el('span', 'celda__pie');
      pie.appendChild(marcaSituacion('bloqueada'));
      pie.appendChild(el('span', null, 'Todavía no disponible'));
      hueco.appendChild(pie);
      card.appendChild(hueco);
    }

    if (!card.firstChild) card.appendChild(el('p', 'vacio', 'Nada por acá.'));
    col.appendChild(card);
    return col;
  }

  // El editor vive debajo de la grilla, siempre en el mismo lugar.
  function pintarEditor() {
    var cont = document.getElementById('editor-materia');
    if (!cont) return;
    cont.textContent = '';
    if (!abierta || !indice[abierta]) return;

    var m = indice[abierta];
    var card = el('div', 'card edcard');

    var cab = el('div', 'edcard__cab');
    var izq = el('div');
    izq.appendChild(el('h3', 'edcard__tit', m.nombre));
    izq.appendChild(el('p', 'edcard__sub', m.nivel ? 'Nivel ' + m.nivel : 'Electiva'));
    cab.appendChild(izq);

    var x = el('button', 'edcard__x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Cerrar el editor');
    x.addEventListener('click', function () {
      abierta = null;
      pintarNiveles();
    });
    cab.appendChild(x);
    card.appendChild(cab);

    card.appendChild(editor(m));
    cont.appendChild(card);
  }

  // ---------------------------------------------------------------- mapa

  var COL_W = 252, COL_GAP = 46, NODO_H = 54, NODO_GAP = 12, TOP = 34;

  function pintarMapa() {
    var svg = document.getElementById('mapa');
    svg.textContent = '';

    var porNivel = [1, 2, 3, 4, 5].map(function (n) {
      return PLAN_K23.filter(function (m) { return m.nivel === n && !m.noCuenta; });
    });
    // Las electivas van en su propia columna: no tienen correlativas, pero son
    // parte del plan y tienen que verse en el mapa.
    if (datos.electivas.length) porNivel.push(datos.electivas);

    var cols = porNivel.length;
    var maxFilas = Math.max.apply(null, porNivel.map(function (c) { return c.length; }));
    var ancho = cols * COL_W + (cols - 1) * COL_GAP;
    var alto = TOP + maxFilas * (NODO_H + NODO_GAP);
    svg.setAttribute('viewBox', '0 0 ' + ancho + ' ' + alto);
    svg.style.minWidth = ancho + 'px';

    var pos = {};
    porNivel.forEach(function (col, ci) {
      var x = ci * (COL_W + COL_GAP);
      var t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', x); t.setAttribute('y', 12);
      t.setAttribute('class', 'colhead');
      t.textContent = (ci < 5) ? 'NIVEL ' + (ci + 1) : 'ELECTIVAS';
      svg.appendChild(t);

      col.forEach(function (m, fi) {
        var y = TOP + fi * (NODO_H + NODO_GAP);
        pos[m.codigo] = { x: x, y: y, w: COL_W, h: NODO_H };
      });
    });

    // Aristas primero, para que queden por debajo de los nodos.
    var capaAristas = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svg.appendChild(capaAristas);

    var cadena = null;
    if (enMapa) {
      cadena = {};
      cadena[enMapa] = 1;
      (indice[enMapa].correlativas || []).forEach(function (r) { cadena[r.de] = 1; });
      C.dependientes(enMapa, PLAN_K23).forEach(function (d) { cadena[d.codigo] = 1; });
    }

    PLAN_K23.forEach(function (m) {
      (m.correlativas || []).forEach(function (r) {
        var a = pos[r.de], b = pos[m.codigo];
        if (!a || !b) return;
        var x1 = a.x + a.w, y1 = a.y + a.h / 2;
        var x2 = b.x, y2 = b.y + b.h / 2;
        var dx = Math.max(20, (x2 - x1) * 0.5);
        var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 +
                            ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2);
        var cls = 'arista arista--' + r.tipo;
        if (enMapa) {
          cls += (r.de === enMapa || m.codigo === enMapa) ? ' is-viva' : ' is-apagada';
        }
        p.setAttribute('class', cls);
        capaAristas.appendChild(p);
      });
    });

    var enElMapa = porNivel.reduce(function (a, c) { return a.concat(c); }, []);
    enElMapa.forEach(function (m) {
      var p = pos[m.codigo];
      if (!p) return;
      var estado = estadoDe(m.codigo);
      var puede = puedeCursar(m);

      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      var cls = 'nodo';
      if (enMapa === m.codigo) cls += ' is-sel';
      else if (cadena && !cadena[m.codigo]) cls += ' is-apagado';
      g.setAttribute('class', cls);
      g.setAttribute('data-sit', situacionDe(m));
      g.setAttribute('tabindex', '0');
      g.setAttribute('role', 'button');
      g.setAttribute('aria-label', m.nombre + '. ' + ETIQUETA[estado] + (puede ? ', podés cursarla' : ''));
      g.dataset.id = m.codigo;

      var caja = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      caja.setAttribute('x', p.x); caja.setAttribute('y', p.y);
      caja.setAttribute('width', p.w); caja.setAttribute('height', p.h);
      caja.setAttribute('rx', 7);
      caja.setAttribute('class', 'nodo__caja');
      g.appendChild(caja);

      var t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('class', 'nodo__txt');
      var lineas = cortar(m.nombre, 24);
      var y0 = p.y + p.h / 2 - (lineas.length - 1) * 7 + 4.5;
      lineas.forEach(function (linea, i) {
        var ts = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        ts.setAttribute('x', p.x + 16);
        ts.setAttribute('y', y0 + i * 14);
        ts.textContent = linea;
        t.appendChild(ts);
      });
      g.appendChild(t);

      g.addEventListener('click', function () { elegirEnMapa(m.codigo); });
      g.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); elegirEnMapa(m.codigo); }
      });
      svg.appendChild(g);
    });
  }

  function cortar(texto, max) {
    var palabras = texto.split(' ');
    var lineas = [], actual = '';
    palabras.forEach(function (p) {
      if ((actual + ' ' + p).trim().length > max && actual) { lineas.push(actual); actual = p; }
      else actual = (actual + ' ' + p).trim();
    });
    if (actual) lineas.push(actual);
    return lineas.slice(0, 2);
  }

  function elegirEnMapa(id) {
    enMapa = (enMapa === id) ? null : id;
    pintarMapa();
    pintarDetalle();
  }

  function pintarDetalle() {
    var cont = document.getElementById('detalle');
    cont.textContent = '';

    if (!enMapa || !indice[enMapa]) {
      var c0 = el('div', 'card');
      c0.appendChild(el('p', 'det__vacio', 'Elegí una materia del mapa para ver qué necesita antes y qué destraba después.'));
      cont.appendChild(c0);
      return;
    }

    var m = indice[enMapa];
    var estado = estadoDe(m.codigo);
    var puede = puedeCursar(m);
    var falta = faltantes(m);

    var cab = el('div', 'card');
    cab.appendChild(el('h3', 'det__titulo', m.nombre));
    var meta = el('p', 'det__meta');
    meta.appendChild(document.createTextNode(
      (m.nivel ? 'Nivel ' + m.nivel : 'Electiva') + ' · ' + ETIQUETA[estado] + ' · '));
    if (puede) meta.appendChild(el('b', null, 'Podés cursarla'));
    else if (falta.length) meta.appendChild(el('b', null, 'Te ' + (falta.length === 1 ? 'falta 1 correlativa' : 'faltan ' + falta.length + ' correlativas')));
    else meta.appendChild(el('b', null, 'Ya la tenés'));
    cab.appendChild(meta);
    cont.appendChild(cab);

    var previas = m.correlativas || [];
    cont.appendChild(el('h3', 'ghead', 'Necesitás antes'));
    var c1 = el('div', 'card');
    if (!previas.length) {
      c1.appendChild(el('p', 'vacio', 'No tiene correlativas: la podés cursar sin nada previo.'));
    } else {
      previas.forEach(function (r) {
        c1.appendChild(filaRelacion(indice[r.de], r.tipo));
      });
    }
    cont.appendChild(c1);

    var luego = C.dependientes(m.codigo, todas()).filter(function (h) { return !h.noCuenta; });
    cont.appendChild(el('h3', 'ghead', 'Destraba'));
    var c2 = el('div', 'card');
    if (!luego.length) {
      c2.appendChild(el('p', 'vacio', 'Ninguna materia la tiene como correlativa.'));
    } else {
      luego.forEach(function (h) {
        var r = h.correlativas.filter(function (x) { return x.de === m.codigo; })[0];
        c2.appendChild(filaRelacion(h, r.tipo));
      });
    }
    cont.appendChild(c2);

    var cadena = C.cadenaPrevia(m, indice);
    if (cadena.length > previas.length) {
      cont.appendChild(el('h3', 'ghead', 'Toda la cadena hacia atrás'));
      var c3 = el('div', 'card');
      cadena.sort(function (a, b) { return (a.nivel || 9) - (b.nivel || 9); })
        .forEach(function (p) { c3.appendChild(filaRelacion(p, null)); });
      cont.appendChild(c3);
    }
  }

  function filaRelacion(m, tipo) {
    if (!m) return el('div', 'row');
    var w = el('div', 'fila-wrap');
    var b = el('button', 'mat');
    b.type = 'button';
    b.dataset.saltar = m.codigo;

    var id = el('span', 'mat__id');
    id.appendChild(el('span', 'mat__nombre', m.nombre));
    if (tipo) {
      id.appendChild(el('span', 'mat__cod',
        'Hay que ' + (tipo === 'REGULARIZAR' ? 'regularizarla' : 'aprobarla')));
    }
    b.appendChild(id);

    var der = el('span', 'mat__der');
    der.appendChild(chip(m));
    b.appendChild(der);

    b.addEventListener('click', function () { elegirEnMapa(m.codigo); });
    w.appendChild(b);
    return w;
  }

  // ------------------------------------------------------------ secciones

  var VISTAS = ['plan', 'correlativas', 'ajustes', 'horarios', 'simulador', 'critico', 'impacto',
                'evolucion', 'proyeccion', 'progreso', 'planificador'];
  // Las herramientas no son pestañas: son pantallas a las que se entra desde
  // Plan y de las que se vuelve, como una vista empujada.
  var HERRAMIENTAS = {
    horarios: 'Planificar mi cursada',
    progreso: 'Progreso de la carrera',
    simulador: 'Simulador de inscripción',
    critico: 'Camino crítico',
    impacto: 'Ordenar por impacto',
    evolucion: 'Evolución del peso académico',
    proyeccion: 'Proyección de egreso',
    planificador: 'Planificador de cursada'
  };

  function irA(cual) {
    seccion = cual;
    VISTAS.forEach(function (s) {
      document.getElementById('vista-' + s).hidden = (s !== cual);
    });
    ['plan', 'correlativas', 'ajustes'].forEach(function (s) {
      document.getElementById('tab-' + s).setAttribute('aria-selected', String(s === cual));
    });

    var esHerramienta = !!HERRAMIENTAS[cual];
    document.getElementById('seg').hidden = esHerramienta;
    document.getElementById('btn-volver').hidden = !esHerramienta;
    document.getElementById('topbar-title').textContent =
      esHerramienta ? HERRAMIENTAS[cual] : 'Plan K23';

    if (cual === 'correlativas') { pintarMapa(); pintarDetalle(); }
    else if (cual === 'horarios') pintarHorarios();
    else if (cual === 'simulador') pintarSimulador();
    else if (cual === 'critico') pintarCritico();
    else if (cual === 'impacto') pintarImpacto();
    else if (cual === 'evolucion') pintarEvolucion();
    else if (cual === 'proyeccion') pintarProyeccion();
    else if (cual === 'progreso') pintarProgreso();
    else if (cual === 'planificador') pintarPlanificador();

    window.scrollTo(0, 0);
  }

  function pintarTodo() {
    reindexar();
    pintarResumen();
    pintarNiveles();
    if (seccion === 'correlativas') { pintarMapa(); pintarDetalle(); }
    if (seccion === 'horarios') pintarHorarios();
  }

  // -------------------------------------------------------------- archivo

  function exportar() {
    var blob = new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'plan-k23-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function importar(archivo) {
    var lector = new FileReader();
    lector.onload = function () {
      try {
        var d = JSON.parse(lector.result);
        if (!d || typeof d !== 'object' || !d.materias) throw new Error('formato');
        datos = {
          materias: d.materias,
          electivas: d.electivas || [],
          ajustes: Object.assign(C.ajustesVacios(), d.ajustes || {}),
          horarios: normalizarHorarios(d.horarios)
        };
        abierta = null; enMapa = null;
        guardar();
        pintarAjustes();
        pintarTodo();
        irA('plan');
      } catch (e) {
        avisar('Ese archivo no es un respaldo válido de Plan K23. Elegí el JSON que generó Exportar.');
        irA('plan');
      }
    };
    lector.onerror = function () { avisar('No se pudo leer el archivo.'); irA('plan'); };
    lector.readAsText(archivo);
  }

  // ------------------------------------------------------- copia en disco

  var TEXTO_DISCO = {
    'sin-soporte':     { valor: 'No disponible', sub: 'Este navegador no permite escribir archivos desde una página local. Usá Exportar.' },
    'sin-configurar':  { valor: 'Configurar',    sub: 'Elegí dónde y la app lo reescribe sola en cada cambio' },
    'activa':          { valor: 'Activa',        sub: 'Se reescribe sola cada vez que cambiás algo' },
    'necesita-permiso':{ valor: 'Reactivar',     sub: 'El navegador pide permiso de nuevo al reabrir la página' },
    'error':           { valor: 'Reintentar',    sub: 'No se pudo escribir el archivo' }
  };

  function pintarDisco(estado, nombre, detalle) {
    var t = TEXTO_DISCO[estado] || TEXTO_DISCO['sin-configurar'];
    document.getElementById('disco-estado').textContent = t.valor;
    document.getElementById('disco-sub').textContent =
      (estado === 'activa' && nombre) ? nombre + ' · ' + t.sub
      : (estado === 'error' && detalle) ? t.sub + ' (' + detalle + ')'
      : t.sub;
    document.getElementById('btn-disco').disabled = (estado === 'sin-soporte');
    document.getElementById('btn-disco-off').hidden =
      (estado === 'sin-configurar' || estado === 'sin-soporte');
  }

  function tocarDisco() {
    var e = window.Disco.estado();
    if (e === 'necesita-permiso') {
      window.Disco.reactivar().then(function (ok) {
        if (ok) guardar();   // deja el archivo al día apenas se reactiva
      });
    } else if (e !== 'sin-soporte') {
      window.Disco.configurar().then(function (ok) {
        if (ok) guardar();
      });
    }
  }

  function pintarAjustes() {
    var a = datos.ajustes;
    document.getElementById('aj-anio').value = a.anioInicio || '';
    document.getElementById('aj-desaprobados').value = a.finalesDesaprobados || 0;
    document.getElementById('aj-ausentes').value = a.ausentesCiclo || 0;
  }

  // =================================================== HERRAMIENTAS =========
  // Tres pantallas de decisión. Son de sólo lectura: calculan sobre los datos
  // pero nunca los escriben.

  function punto(color) {
    var p = el('i', 'chip__pt');
    p.setAttribute('aria-hidden', 'true');
    p.style.background = color;
    return p;
  }

  // ---------------------------------------------------------- simulador

  function filaSim(m) {
    var fila = el('label', 'row sim__fila');
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!seleccionSim[m.codigo];
    cb.addEventListener('change', function () {
      if (cb.checked) seleccionSim[m.codigo] = 1; else delete seleccionSim[m.codigo];
      pintarResultadoSim();
    });
    fila.appendChild(cb);

    var estado = estadoDe(m.codigo);
    var id = el('span', 'row__label');
    id.appendChild(el('span', 'sim__nom', m.nombre));
    var meta = el('span', 'sim__meta');
    meta.appendChild(punto(puedeCursar(m) ? 'var(--accent)' : colorDe(estado)));
    // Una regularizada no se vuelve a cursar: no ocupa horas, sólo hay que
    // rendirle el final. Anunciarle una carga horaria sería mentir.
    var esFinal = estado === 'regularizada';
    meta.appendChild(el('span', null,
      (m.nivel ? 'Nivel ' + m.nivel : 'Electiva') +
      (m.duracion ? ' · ' + (m.duracion === 'anual' ? 'anual' : 'cuatrimestral') : '') +
      (esFinal ? ' · sólo rendir el final, no ocupa horas'
               : ' · ' + horasDe(m) + ' hs · ' +
                 (puedeCursar(m) ? 'podés cursarla' : ETIQUETA[estado].toLowerCase()))));
    id.appendChild(meta);
    fila.appendChild(id);
    return fila;
  }

  function pintarSimulador() {
    var lista = document.getElementById('sim-lista');
    lista.textContent = '';

    var enCurso = activas().filter(function (m) { return estadoDe(m.codigo) === 'cursando'; });
    // Las regularizadas van aparte: no te podés anotar a algo que ya cursaste.
    // Lo que se simula ahí es aprobar el final, que es otra cosa.
    var adeudadas = activas().filter(function (m) { return estadoDe(m.codigo) === 'regularizada'; });
    var libres = activas().filter(function (m) {
      var e = estadoDe(m.codigo);
      if (C.APROBADAS[e] || e === 'cursando' || e === 'regularizada') return false;
      return verTodas ? true : puedeCursar(m);
    });

    // Lo que ya estás cursando termina este ciclo, así que entra marcado: la
    // simulación tiene que mostrar cómo cerrás el cuatrimestre, no sólo lo que
    // sumás si te anotás a algo más.
    if (!simInicializado) {
      enCurso.forEach(function (m) { seleccionSim[m.codigo] = 1; });
      simInicializado = true;
    }

    document.getElementById('sim-ayuda').textContent = verTodas
      ? 'Todo lo que todavía no aprobaste, puedas cursarlo o no. Cada fila dice en qué estado está.'
      : 'Lo que estás cursando ya viene marcado. Sumá las que pensás anotarte.';

    var ordenar = function (a, b) { return (a.nivel || 9) - (b.nivel || 9); };

    if (enCurso.length) {
      lista.appendChild(el('p', 'sim__grupo', 'Ya las estás cursando'));
      enCurso.sort(ordenar).forEach(function (m) { lista.appendChild(filaSim(m)); });
    }

    if (adeudadas.length) {
      lista.appendChild(el('p', 'sim__grupo', 'Ya las cursaste: sólo te falta el final'));
      adeudadas.sort(ordenar).forEach(function (m) { lista.appendChild(filaSim(m)); });
    }

    if (libres.length) {
      lista.appendChild(el('p', 'sim__grupo',
        verTodas ? 'El resto del plan' : (enCurso.length ? 'Te podés anotar a' : 'Podés anotarte a')));
      libres.sort(ordenar).forEach(function (m) { lista.appendChild(filaSim(m)); });
    }

    if (!enCurso.length && !adeudadas.length && !libres.length) {
      lista.appendChild(el('p', 'vacio', verTodas
        ? 'Ya aprobaste todo el plan.'
        : 'No hay ninguna materia habilitada con tu estado actual.'));
    }

    // Las electivas suman igual que cualquier materia, pero sólo aparecen acá
    // si ya las agregaste en Plan.
    var cupo = (typeof CUPO_ELECTIVAS === 'number') ? CUPO_ELECTIVAS : 3;
    var faltan = cupo - datos.electivas.length;
    var pie = document.getElementById('sim-electivas');
    if (faltan > 0) {
      pie.hidden = false;
      pie.textContent = 'Te ' + (faltan === 1 ? 'falta elegir 1 electiva' : 'faltan elegir ' + faltan + ' electivas') +
        '. Las electivas suman al peso académico igual que el resto, pero para simularlas ' +
        'primero tenés que agregarlas en Plan.';
    } else {
      pie.hidden = true;
    }

    pintarResultadoSim();
  }

  function pintarResultadoSim() {
    var caja = document.getElementById('sim-resultado');
    caja.textContent = '';

    var elegidas = Object.keys(seleccionSim).filter(function (id) { return !!indice[id]; });
    if (!elegidas.length) {
      caja.appendChild(el('p', 'vacio', 'Marcá al menos una materia para ver cómo quedarías.'));
      return;
    }

    var s = C.simular(activas(), datos, datos.ajustes, elegidas, new Date());

    // Rendir un final no ocupa horas de cursada: la materia ya la cursaste.
    var elegidasM = elegidas.map(function (id) { return indice[id]; });
    var finales = elegidasM.filter(function (m) { return estadoDe(m.codigo) === 'regularizada'; });
    var horas = sumaHoras(elegidasM.filter(function (m) {
      return estadoDe(m.codigo) !== 'regularizada';
    }));

    var v = el('div', 'veredicto');
    v.dataset.ok = s.viable ? '1' : '0';
    v.appendChild(el('b', null, s.viable ? '✓ Combinación viable' : '⚠ Esta combinación no cierra'));
    v.appendChild(el('span', null, ' · ' + elegidas.length +
      (elegidas.length === 1 ? ' materia' : ' materias') + ' · ' + hs(horas)));
    caja.appendChild(v);

    caja.appendChild(lecturaCarga(horas));

    if (finales.length) {
      caja.appendChild(el('p', 'sim__alerta', finales.length === 1
        ? 'Una de las marcadas es un final que ya cursaste (' + finales[0].nombre +
          '): no suma horas de cursada, sólo hay que rendirlo.'
        : finales.length + ' de las marcadas son finales que ya cursaste: no suman horas de ' +
          'cursada, sólo hay que rendirlos.'));
    }

    if (s.noHabilitadas.length) {
      var a1 = el('p', 'sim__alerta');
      a1.appendChild(el('b', null, 'Todavía no podés cursar: '));
      a1.appendChild(document.createTextNode(
        s.noHabilitadas.map(function (m) { return m.nombre; }).join(', ') + '.'));
      caja.appendChild(a1);
    }
    if (s.conflictos.length) {
      var a2 = el('p', 'sim__alerta');
      a2.appendChild(el('b', null, 'No se pueden cursar juntas: '));
      a2.appendChild(document.createTextNode(s.conflictos.map(function (c) {
        return c.materia.nombre + ' necesita ' + c.requiere.nombre + ' aprobada antes';
      }).join('; ') + '.'));
      caja.appendChild(a2);
    }

    var t = el('table', 'comp');
    var thead = el('thead'), trh = el('tr');
    trh.appendChild(el('th', null, ''));
    trh.appendChild(el('th', 'comp__num', 'Hoy'));
    trh.appendChild(el('th', 'comp__num', 'Si aprobás'));
    trh.appendChild(el('th', 'comp__num', ''));
    thead.appendChild(trh);
    t.appendChild(thead);

    var tb = el('tbody');
    [
      ['Peso académico (hasta CL2026)', s.base.pesoViejo, s.despues.pesoViejo],
      ['Peso académico (desde CL2027)', s.base.pesoNuevo, s.despues.pesoNuevo],
      ['Materias aprobadas', s.base.mApTotal, s.despues.mApTotal]
    ].forEach(function (f) {
      var tr = el('tr');
      tr.appendChild(el('th', null, f[0]));
      tr.appendChild(el('td', 'comp__num', String(f[1])));
      tr.appendChild(el('td', 'comp__num comp__fuerte', String(f[2])));
      var d = f[2] - f[1];
      var td = el('td', 'comp__num comp__delta', (d > 0 ? '+' : '') + d);
      td.dataset.signo = d > 0 ? 'mas' : (d < 0 ? 'menos' : 'igual');
      tr.appendChild(td);
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    caja.appendChild(t);

    var h = el('p', 'sim__sub');
    if (!s.destrabadas.length) {
      h.textContent = 'No destraba ninguna materia nueva de forma inmediata.';
      caja.appendChild(h);
    } else {
      h.textContent = 'Destraba ' + s.destrabadas.length +
        (s.destrabadas.length === 1 ? ' materia nueva:' : ' materias nuevas:');
      caja.appendChild(h);
      var ul = el('ul', 'destraba');
      s.destrabadas.sort(function (a, b) { return (a.nivel || 9) - (b.nivel || 9); })
        .forEach(function (m) {
          var li = el('li');
          li.appendChild(punto('var(--accent)'));
          li.appendChild(el('span', null, m.nombre));
          li.appendChild(el('span', 'destraba__niv', m.nivel ? 'Nivel ' + m.nivel : 'Electiva'));
          ul.appendChild(li);
        });
      caja.appendChild(ul);
    }

    caja.appendChild(el('p', 'sim__nota',
      'La simulación supone que aprobás todo lo marcado en el ciclo ' + s.base.cicloActual +
      '. No modifica tus datos.'));
  }

  // ----------------------------------------------------- camino critico

  function pintarCritico() {
    var r = C.caminoCritico(obligatoriasActivas(), estadoDe);

    document.getElementById('crit-n').textContent = r.cuatri || '0';
    document.getElementById('crit-u').textContent =
      r.cuatri === 1 ? 'cuatrimestre como mínimo' : 'cuatrimestres como mínimo';
    document.getElementById('crit-exp').textContent = r.largo === 0
      ? 'Ya aprobaste todas las materias del plan.'
      : 'Esta cadena de ' + r.largo + (r.largo === 1 ? ' materia' : ' materias') +
        ' es la más larga que te queda: cada una necesita la anterior aprobada, así que no hay ' +
        'forma de acortarla cursando en paralelo. Sólo se cuentan los cuatrimestres que te falta ' +
        'cursar — las anuales valen dos, y las que ya cursaste no suman aunque debas el final.';

    var cont = document.getElementById('crit-cadena');
    cont.textContent = '';
    if (!r.camino.length) {
      cont.appendChild(el('p', 'vacio', 'No queda ninguna cadena pendiente.'));
    } else {
      r.camino.forEach(function (m, i) {
        var fila = el('div', 'row crit__paso');
        fila.appendChild(el('span', 'crit__i num', String(i + 1)));
        var id = el('span', 'row__label');
        id.appendChild(el('span', 'sim__nom', m.nombre));
        var meta = el('span', 'sim__meta');
        meta.appendChild(punto(puedeCursar(m) ? 'var(--accent)' : colorDe(estadoDe(m.codigo))));
        var e = estadoDe(m.codigo);
        var cuesta = (e === 'regularizada' || e === 'cursando') ? 0 : (m.duracion === 'anual' ? 2 : 1);
        var comoSuma = cuesta === 0
          ? (e === 'regularizada' ? 'ya la cursaste, sólo debés el final' : 'ya la estás cursando')
          : '+' + cuesta + (cuesta === 1 ? ' cuatrimestre' : ' cuatrimestres');
        meta.appendChild(el('span', null, 'Nivel ' + m.nivel + ' · ' +
          (m.duracion === 'anual' ? 'anual' : 'cuatrimestral') + ' · ' + comoSuma));
        id.appendChild(meta);
        fila.appendChild(id);
        cont.appendChild(fila);
      });
    }

    var urg = document.getElementById('crit-urgente');
    urg.textContent = '';
    var primera = r.camino[0];
    if (!primera) {
      urg.appendChild(el('p', 'vacio', 'Nada urgente: no te queda cadena por delante.'));
      return;
    }
    var estado = estadoDe(primera.codigo);
    var texto;
    if (estado === 'cursando') {
      texto = '. Es el primer eslabón de la cadena y ya la estás cursando: aprobarla este ' +
              'cuatrimestre es lo que más te acorta la carrera.';
    } else if (estado === 'regularizada') {
      // Una regularizada no es "cursable" (ya la cursaste), pero sigue trabando
      // la cadena: lo que falta es el final, y rendirlo no cuesta cuatrimestres.
      texto = '. Es el primer eslabón de la cadena y ya la cursaste: lo que traba es el final. ' +
              'Rendirlo no te cuesta un cuatrimestre de cursada, pero hasta que no lo apruebes ' +
              'no arranca nada de lo que viene atrás.';
    } else if (puedeCursar(primera)) {
      texto = '. Es el primer eslabón de la cadena y ya la podés cursar. Cada cuatrimestre que ' +
              'la postergues es un cuatrimestre más de carrera, por más materias que apruebes ' +
              'en paralelo.';
    } else {
      texto = '. Es el primer eslabón de la cadena y todavía no la podés cursar. Mirá qué le ' +
              'falta en la sección Correlativas.';
    }
    var p = el('p', 'crit__urg');
    p.appendChild(el('b', null, primera.nombre));
    p.appendChild(document.createTextNode(texto));
    urg.appendChild(p);
  }

  // ------------------------------------------------------------ impacto

  function pintarImpacto() {
    var cont = document.getElementById('imp-lista');
    cont.textContent = '';

    var cursables = activas().filter(puedeCursar);
    if (!cursables.length) {
      cont.appendChild(el('p', 'vacio', 'No hay ninguna materia habilitada con tu estado actual.'));
      document.getElementById('imp-pie').textContent = '';
      pintarFinales();
      return;
    }

    var filas = cursables.map(function (m) {
      var i = C.impacto(m, activas(), estadoDe);
      return { m: m, ya: i.destrabaYa.length, total: i.total.length, lista: i.destrabaYa };
    });
    filas.sort(function (a, b) {
      return (b.ya - a.ya) || (b.total - a.total) || (a.m.nivel || 9) - (b.m.nivel || 9);
    });

    filas.forEach(function (f) {
      var env = el('div', 'fila-wrap');
      var fila = el('button', 'row imp__fila imp__fila--btn');
      fila.type = 'button';
      fila.setAttribute('aria-expanded', String(abiertaCursar === f.m.codigo));

      var id = el('span', 'row__label');
      id.appendChild(el('span', 'sim__nom', f.m.nombre));
      var meta = el('span', 'sim__meta');
      meta.appendChild(punto('var(--accent)'));
      meta.appendChild(el('span', null, f.m.nivel ? 'Nivel ' + f.m.nivel : 'Electiva'));
      id.appendChild(meta);
      fila.appendChild(id);

      var nums = el('span', 'imp__nums');
      nums.appendChild(botonNumero(f.ya, 'ahora', f.ya > 0));
      nums.appendChild(botonNumero(f.total, 'en total', false));
      fila.appendChild(nums);

      var fl = el('span', 'mat__flecha', '›');
      fl.setAttribute('aria-hidden', 'true');
      fila.appendChild(fl);

      fila.addEventListener('click', function () {
        abiertaCursar = (abiertaCursar === f.m.codigo) ? null : f.m.codigo;
        pintarImpacto();
      });
      env.appendChild(fila);

      if (abiertaCursar === f.m.codigo) {
        var i = C.impacto(f.m, activas(), estadoDe);
        var d = el('div', 'desp');
        d.appendChild(detalleMaterias('Se habilitan apenas la apruebes', i.destrabaYa));
        d.appendChild(detalleMaterias('Dependen de esta materia en algún punto', i.total));
        env.appendChild(d);
      }
      cont.appendChild(env);
    });

    var conImpacto = filas.filter(function (f) { return f.ya > 0; }).length;
    pintarFinales();

    document.getElementById('imp-pie').textContent = conImpacto
      ? 'De las ' + filas.length + ' que podés cursar, ' + conImpacto +
        (conImpacto === 1 ? ' destraba' : ' destraban') + ' algo de inmediato. ' +
        'Las de arriba son las que más te mueven el plan.'
      : 'Ninguna de las que podés cursar destraba otra materia por sí sola: todas las que siguen ' +
        'necesitan más de una correlativa. Mirá la columna «en total» para ver cuál pesa más a futuro.';
  }


  // ---------------------------------------------------------- evolucion

  function pintarEvolucion() {
    var serie = C.historialPeso(activas(), datos, datos.ajustes, new Date());
    var cont = document.getElementById('evo-grafico');
    var tabla = document.getElementById('evo-tabla');
    cont.textContent = '';
    tabla.textContent = '';

    if (serie.length < 2) {
      cont.appendChild(el('p', 'vacio', serie.length
        ? 'Con un solo ciclo cargado todavía no hay curva. Cargá el año de cada materia para ver la evolución.'
        : 'Cargá materias con su año y acá aparece cómo se movió tu peso académico.'));
      return;
    }

    var vals = [];
    serie.forEach(function (p) { vals.push(p.pesoViejo, p.pesoNuevo); });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (min === max) { min -= 1; max += 1; }

    var NS = 'http://www.w3.org/2000/svg';
    var W = 640, H = 230, PL = 46, PR = 14, PT = 16, PB = 30;
    var x = function (i) { return PL + i * (W - PL - PR) / Math.max(1, serie.length - 1); };
    var y = function (v) { return PT + (max - v) * (H - PT - PB) / (max - min); };

    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'evo');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Evolución del peso académico entre ' + serie[0].ciclo +
      ' y ' + serie[serie.length - 1].ciclo);

    // La línea del cero separa lo que suma de lo que resta.
    if (min < 0 && max > 0) {
      var cero = document.createElementNS(NS, 'line');
      cero.setAttribute('x1', PL); cero.setAttribute('x2', W - PR);
      cero.setAttribute('y1', y(0)); cero.setAttribute('y2', y(0));
      cero.setAttribute('class', 'evo__cero');
      svg.appendChild(cero);
    }

    [['pesoViejo', 'viejo'], ['pesoNuevo', 'nuevo']].forEach(function (par) {
      var d = serie.map(function (p, i) {
        return (i ? 'L' : 'M') + x(i) + ',' + y(p[par[0]]);
      }).join(' ');
      var path = document.createElementNS(NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'evo__linea evo__linea--' + par[1]);
      svg.appendChild(path);
      serie.forEach(function (p, i) {
        var c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', x(i)); c.setAttribute('cy', y(p[par[0]]));
        c.setAttribute('r', 3.5);
        c.setAttribute('class', 'evo__punto evo__punto--' + par[1]);
        svg.appendChild(c);
      });
    });

    [max, min].forEach(function (v) {
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('x', PL - 8); t.setAttribute('y', y(v) + 4);
      t.setAttribute('class', 'evo__eje evo__eje--y');
      t.textContent = String(v);
      svg.appendChild(t);
    });
    serie.forEach(function (p, i) {
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('x', x(i)); t.setAttribute('y', H - 10);
      t.setAttribute('class', 'evo__eje');
      t.textContent = String(p.ciclo);
      svg.appendChild(t);
    });
    cont.appendChild(svg);

    var leyenda = el('p', 'evo__leyenda');
    [['viejo', 'Hasta CL2026'], ['nuevo', 'Desde CL2027']].forEach(function (l) {
      var sp = el('span', 'evo__clave');
      var i = el('i', 'evo__swatch evo__swatch--' + l[0]);
      i.setAttribute('aria-hidden', 'true');
      sp.appendChild(i);
      sp.appendChild(document.createTextNode(l[1]));
      leyenda.appendChild(sp);
    });
    cont.appendChild(leyenda);

    var ultimo = null;
    serie.forEach(function (p) {
      var fila = el('div', 'row');
      var lab = el('span', 'row__label');
      lab.appendChild(el('b', null, String(p.ciclo)));
      lab.appendChild(el('span', 'row__sub', '  ' + p.aprobadas +
        (p.aprobadas === 1 ? ' materia aprobada' : ' materias aprobadas')));
      fila.appendChild(lab);
      var v = el('span', 'row__value num');
      v.appendChild(el('b', null, String(p.pesoViejo)));
      if (ultimo !== null) {
        var d = p.pesoViejo - ultimo;
        var sp2 = el('span', 'evo__delta', ' ' + (d > 0 ? '+' : '') + d);
        sp2.dataset.signo = d > 0 ? 'mas' : (d < 0 ? 'menos' : 'igual');
        v.appendChild(sp2);
      }
      fila.appendChild(v);
      tabla.appendChild(fila);
      ultimo = p.pesoViejo;
    });
  }

  // --------------------------------------------------------- proyeccion

  function pintarProyeccion() {
    var ritmo = parseInt(document.getElementById('proy-ritmo').value, 10) || 4;
    document.getElementById('proy-ritmo-n').textContent = String(ritmo);

    var p = C.proyeccion(obligatoriasActivas(), estadoDe, ritmo, new Date());
    var caja = document.getElementById('proy-resultado');
    caja.textContent = '';

    if (p.cuatrimestres === 0) {
      caja.appendChild(el('p', 'vacio', 'Ya aprobaste todas las materias del plan.'));
      return;
    }

    var cifra = el('div', 'crit__cifra');
    cifra.appendChild(el('span', 'crit__n num', String(p.cuatrimestres)));
    cifra.appendChild(el('span', 'crit__u', p.cuatrimestres === 1 ? 'cuatrimestre' : 'cuatrimestres'));
    caja.appendChild(cifra);

    var res = el('p', 'crit__exp');
    res.appendChild(document.createTextNode('Cursando ' + ritmo +
      (ritmo === 1 ? ' materia' : ' materias') + ' por cuatrimestre, terminarías alrededor de '));
    res.appendChild(el('b', null, String(p.anioEgreso)));
    res.appendChild(document.createTextNode('.'));
    caja.appendChild(res);

    var det = el('p', 'crit__exp');
    det.textContent = p.loLimita === 'ritmo'
      ? 'Te faltan ' + p.faltaCursar + ' materias por cursar, que son ' + p.cuatriMateria +
        ' cuatrimestres de cursada contando que las anuales ocupan dos. A ese ritmo son ' +
        p.porRitmo + ' cuatrimestres, y las correlativas te obligan a ' + p.critico +
        ', así que lo que manda es el ritmo: cursando más por vez, terminás antes.'
      : 'Te faltan ' + p.faltaCursar + ' materias por cursar. A ese ritmo las cubrirías en ' +
        p.porRitmo + ' cuatrimestres, pero la cadena de correlativas te obliga a ' + p.critico +
        '. Lo que manda son las correlativas: cursar más materias por vez ya no te acorta la carrera.';
    caja.appendChild(det);

    if (p.pendientes > p.faltaCursar) {
      caja.appendChild(el('p', 'sim__nota', 'Las ' + (p.pendientes - p.faltaCursar) +
        ' materias que ya cursaste y te deben final no suman cuatrimestres: sólo hay que rendirlas.'));
    }
  }

  // ------------------------------------------------------- planificador

  // Cuánto pesa un año del plan cursado al día, medido de las dos maneras. Sale
  // de los datos, no de números inventados: una anual ocupa los dos
  // cuatrimestres del año, y las cuatrimestrales del nivel se reparten entre los
  // dos. Es contra esto que se lee si un cuatrimestre está liviano o cargado.
  var AL_DIA = (function () {
    var horas = 0, materias = 0;
    [1, 2, 3, 4, 5].forEach(function (n) {
      var d = PLAN_K23.filter(function (m) { return m.nivel === n && !m.noCuenta; });
      var anuales = d.filter(function (m) { return m.duracion === 'anual'; });
      var cuatri = d.filter(function (m) { return m.duracion !== 'anual'; });
      horas += sumaHoras(anuales) + sumaHoras(cuatri) / 2;
      materias += anuales.length + cuatri.length / 2;
    });
    return { horas: Math.round(horas / 5), materias: Math.round(materias / 5) };
  })();

  function lecturaCarga(horas) {
    var p = el('p', 'sim__alerta');
    var ref = AL_DIA.horas, t;
    if (!horas) t = 'Sin carga horaria.';
    else if (horas <= ref * 0.6) t = 'Es un cuatrimestre liviano: vas por debajo del ritmo del plan.';
    else if (horas <= ref) t = 'Es la carga de un cuatrimestre al día con el plan.';
    else if (horas <= ref * 1.3) t = 'Es un cuatrimestre cargado: estás por encima del ritmo del plan.';
    else t = 'Es una carga muy alta: bastante más que un año del plan al día.';
    p.appendChild(el('b', null, t + ' '));
    p.appendChild(document.createTextNode(
      'De referencia, un año del plan cursado al día son unas ' + ref + ' hs semanales.'));
    return p;
  }

  // Las electivas que todavía no elegiste son materias reales de la carrera:
  // ocupan un cuatrimestre y horas igual que el resto. Entran como marcadores
  // sin correlativas, así que el planificador las usa de relleno.
  function materiasParaPlan() {
    var base = activas();
    var faltan = totalCarrera() - base.length;
    for (var i = 0; i < faltan; i++) {
      base.push({ codigo: 'PLAN:EL' + i, nombre: 'Electiva a elegir', nivel: null,
                  duracion: 'cuatri', correlativas: [], porElegir: true });
    }
    return base;
  }

  function nombreCuatri(c) {
    return (c.cuatri === 1 ? '1.º' : '2.º') + ' cuatrimestre de ' + c.anio;
  }

  // `marca` distingue las tres procedencias de una fila: 'sigue' (anual que
  // viene del cuatrimestre anterior), 'cursando' (ya la estás cursando, no la
  // eligió el planificador) y null (la puso el plan).
  function filaPlan(m, marca) {
    var fila = el('div', 'row');
    var id = el('span', 'row__label');
    id.appendChild(el('span', 'sim__nom', m.nombre));
    var meta = el('span', 'sim__meta');
    meta.appendChild(punto(
      marca === 'cursando' ? 'var(--violeta)'
        : (marca === 'sigue' || m.porElegir) ? 'var(--label-3)' : 'var(--accent)'));
    meta.appendChild(el('span', null,
      (m.nivel ? 'Nivel ' + m.nivel : 'Electiva') + ' · ' +
      (m.duracion === 'anual' ? 'anual' : 'cuatrimestral') + ' · ' + horasDe(m) + ' hs' +
      (marca === 'sigue' ? ' · sigue del cuatrimestre anterior' : '') +
      (marca === 'cursando' ? ' · ya la estás cursando' : '')));
    id.appendChild(meta);
    fila.appendChild(id);
    return fila;
  }

  // El cupo del cuatrimestre se puede medir en horas o en materias. Cada modo
  // recuerda su propio valor, así que cambiar de uno a otro y volver no te
  // pisa lo que habías elegido.
  var planModo = 'horas';
  var PLAN_ESCALA = {
    horas:    { min: 6, max: 36, paso: 2, valor: 24, campo: 'Horas semanales que puedo cursar' },
    materias: { min: 1, max: 8,  paso: 1, valor: 5,  campo: 'Materias por cuatrimestre' }
  };

  function cupo(n) { return n + (n === 1 ? ' materia' : ' materias'); }

  function pintarPlanificador() {
    var esc = PLAN_ESCALA[planModo];
    var slider = document.getElementById('plan-tope');
    var tope = parseInt(slider.value, 10) || esc.valor;
    esc.valor = tope;
    document.getElementById('plan-tope-n').textContent = String(tope);
    document.getElementById('plan-tope-lab').textContent = esc.campo;

    document.getElementById('plan-referencia').textContent = planModo === 'horas'
      ? 'Un año del plan cursado al día son unas ' + AL_DIA.horas + ' hs semanales. ' +
        'El planificador nunca pone más de ' + tope + ' hs en un cuatrimestre.'
      : 'Un año del plan cursado al día son unas ' + AL_DIA.materias + ' materias por ' +
        'cuatrimestre. Una anual ocupa un lugar en los dos cuatrimestres del año, así que ' +
        'sigue contando mientras dura.';

    var opciones = { horasElectiva: HS_ELECTIVA };
    if (planModo === 'horas') opciones.topeHoras = tope; else opciones.topeMaterias = tope;

    var materias = materiasParaPlan();
    var p = C.planificar(materias, estadoDe, opciones, new Date());

    var caja = document.getElementById('plan-resultado');
    var cont = document.getElementById('plan-cuatris');
    caja.textContent = '';
    cont.textContent = '';

    if (!p.largo) {
      caja.appendChild(el('p', 'vacio', 'Ya aprobaste todas las materias de la carrera.'));
      document.getElementById('plan-supuestos').textContent = '';
      return;
    }

    // Si algo no entró, no hay plan: no se puede prometer una fecha de egreso
    // sobre un recorrido al que le faltan materias.
    if (p.sinUbicar.length) {
      var a = el('p', 'sim__alerta');
      if (planModo === 'horas') {
        // Distinguir las dos causas: unas no entran porque solas ya se pasan del
        // tope; el resto queda trabado detrás de ellas por correlativa.
        var noEntran = p.sinUbicar.filter(function (m) { return horasDe(m) > tope; });
        var trabadas = p.sinUbicar.length - noEntran.length;
        var minimo = materias.reduce(function (a2, m) { return Math.max(a2, horasDe(m)); }, 0);
        a.appendChild(el('b', null, 'Con ' + tope + ' hs por cuatrimestre no hay plan posible. '));
        a.appendChild(document.createTextNode(
          (noEntran.length === 1 ? 'Esta materia sola ya se pasa' : 'Estas ' + noEntran.length + ' materias solas ya se pasan') +
          ' del tope: ' +
          noEntran.map(function (m) { return m.nombre + ' (' + horasDe(m) + ' hs)'; }).join(', ') + '.' +
          (trabadas ? ' Y eso deja trabadas otras ' + trabadas + ' que las necesitan aprobadas.' : '') +
          ' Para que la carrera cierre necesitás al menos ' + minimo + ' hs semanales.'));
      } else {
        a.appendChild(el('b', null, 'Con ' + cupo(tope) + ' por cuatrimestre no hay plan posible. '));
        a.appendChild(document.createTextNode(p.sinUbicar.length +
          ' materias quedaron sin ubicar. Subí el cupo.'));
      }
      caja.appendChild(a);
      document.getElementById('plan-supuestos').textContent = '';
      return;
    }

    var cifra = el('div', 'crit__cifra');
    cifra.appendChild(el('span', 'crit__n num', String(p.largo)));
    cifra.appendChild(el('span', 'crit__u', p.largo === 1 ? 'cuatrimestre' : 'cuatrimestres'));
    caja.appendChild(cifra);

    var e = el('p', 'crit__exp');
    e.appendChild(document.createTextNode('Cursando hasta ' +
      (planModo === 'horas' ? tope + ' hs semanales' : cupo(tope) + ' por cuatrimestre') +
      ', terminás la carrera en el '));
    e.appendChild(el('b', null, nombreCuatri(p.egreso)));
    e.appendChild(document.createTextNode('. El cuatrimestre más cargado te queda en ' +
      cupo(p.materiasPico) + ' y ' + p.horasPico + ' hs.'));
    caja.appendChild(e);

    p.cuatrimestres.forEach(function (c) {
      var card = el('div', 'card plan__cuatri');

      var cab = el('div', 'plan__cab');
      cab.appendChild(el('span', 'plan__cab-t', nombreCuatri(c)));
      cab.appendChild(el('span', 'plan__cab-h',
        c.materias ? cupo(c.materias) + ' · ' + c.horas + ' hs' : 'sin cursada'));
      card.appendChild(cab);

      var barra = el('div', 'plan__barra');
      var relleno = el('i');
      relleno.style.width = Math.min(100, Math.round(
        (planModo === 'horas' ? c.horas / tope : c.materias / tope) * 100)) + '%';
      barra.appendChild(relleno);
      card.appendChild(barra);

      if (!c.nuevas.length && !c.sigue.length && !c.cursando.length) {
        card.appendChild(el('p', 'plan__vacio',
          'No podés arrancar nada nuevo: lo que queda son materias anuales, y una anual sólo ' +
          'puede empezar en el primer cuatrimestre del año.'));
      }
      c.cursando.forEach(function (m) { card.appendChild(filaPlan(m, 'cursando')); });
      c.sigue.forEach(function (m) { card.appendChild(filaPlan(m, 'sigue')); });
      c.nuevas.forEach(function (m) { card.appendChild(filaPlan(m, null)); });

      cont.appendChild(card);
    });

    document.getElementById('plan-supuestos').textContent =
      'Supone que aprobás todo lo que cursás, en el mismo cuatrimestre en que lo cursás. Lo que ' +
      'ya estás cursando ocupa el primer cuatrimestre con sus horas, y no habilita nada hasta ' +
      'que ese cuatrimestre termina. Los finales que debés se rinden en las mesas del primer ' +
      'cuatrimestre: hasta entonces esas materias siguen regularizadas, así que habilitan las ' +
      'correlativas que piden regularizarlas pero no las que piden aprobarlas. Una materia anual ' +
      'gasta sus horas en los dos cuatrimestres del año, ocupa un lugar en los dos, y sólo puede ' +
      'empezar en el primero. Las electivas que todavía no elegiste entran como «Electiva a ' +
      'elegir», estimadas en ' + HS_ELECTIVA + ' hs cada una. El orden lo decide cuánta carrera ' +
      'cuelga detrás de cada materia, así que primero va lo que más te traba. Como el resto de ' +
      'las herramientas, es de sólo lectura.';
  }


  // ------------------------------------------------------------ progreso
  // La única pantalla con permiso para jugar: barra de casilleros, caminante,
  // confetti y un modo «¿y si apruebo N más?». Sigue siendo de sólo lectura.

  var progPendientes = [];   // ticks aún no aprobados de la tira grande, en orden
  var progJuegoRes = null;   // párrafo con el resultado del sueño
  var progUltimoPct = 0;     // para festejar sólo al CRUZAR el 100 soñado
  var progFestejado = false; // un solo festejo automático por sesión

  function sinAnimaciones() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // 36 obligatorias + 3 electivas de 3.º/4.º + 4 de 5.º = 43. Las electivas que
  // faltan cargar entran igual al denominador: son parte de la carrera. El
  // Seminario Integrador y la PPS no: están en el plan, pero no son una materia
  // más (ver `noCuenta` en plan.js).
  function totalCarrera() {
    return obligatoriasActivas().length + CUPO_ELECTIVAS + ELECTIVAS_NIVEL5;
  }

  function fraseProgreso(pct) {
    if (pct >= 100) return '¡Plan completo! No queda casillero sin pintar.';
    if (pct >= 75)  return 'Recta final: ya se ve el birrete.';
    if (pct >= 50)  return 'Pasaste la mitad: de acá en adelante es cuesta abajo.';
    if (pct >= 25)  return 'Agarraste ritmo: hay más camino pintado del que parece.';
    if (pct > 0)    return 'Arrancaste: cada casillero pintado ya es tuyo.';
    return 'Todo por pintar. La primera materia arranca la historia.';
  }

  // La tira ordena por cercanía al título: primero lo aprobado, después lo que
  // está a un final, lo que está en curso, y recién al final lo que ni empezó.
  var ORDEN_TICK = { aprobada: 0, promocionada: 0, regularizada: 1, cursando: 2,
                     abandonada: 3, 'sin-cursar': 4 };

  function itemsDeTira(materias) {
    return materias.map(function (m) {
      return { nombre: m.nombre, estado: estadoDe(m.codigo) };
    }).sort(function (a, b) { return ORDEN_TICK[a.estado] - ORDEN_TICK[b.estado]; });
  }

  function tiraTicks(items, mini) {
    var tira = el('div', 'prog__tira' + (mini ? ' prog__tira--mini' : ''));
    tira.setAttribute('aria-hidden', 'true');
    var ticks = items.map(function (it, i) {
      var t = el('i', 'prog__tick');
      t.title = it.nombre + ' · ' + (it.placeholder ? 'sin cargar' : ETIQUETA[it.estado]);
      tira.appendChild(t);
      // El color entra un instante después y en cascada: la barra se pinta sola.
      setTimeout(function () { t.dataset.e = it.estado; }, 80 + i * 22);
      return t;
    });
    return { tira: tira, ticks: ticks };
  }

  function animarNumero(nodo, hasta, decimales) {
    if (sinAnimaciones()) { nodo.textContent = hasta.toFixed(decimales); return; }
    var arranque = null, DURACION = 900;
    function paso(ts) {
      if (!arranque) arranque = ts;
      var f = Math.min(1, (ts - arranque) / DURACION);
      var suave = 1 - Math.pow(1 - f, 3);
      nodo.textContent = (hasta * suave).toFixed(decimales);
      if (f < 1) requestAnimationFrame(paso);
    }
    requestAnimationFrame(paso);
  }

  function festejar() {
    if (sinAnimaciones()) return;
    var cont = el('div', 'confeti-cont');
    var colores = ['var(--verde)', 'var(--st-reg-bg)', 'var(--violeta)',
                   'var(--accent)', 'var(--amarillo)', 'var(--rojo)'];
    for (var i = 0; i < 90; i++) {
      var papel = el('i', 'confeti');
      papel.style.left = (Math.random() * 100) + 'vw';
      papel.style.background = colores[i % colores.length];
      papel.style.animationDuration = (1.7 + Math.random() * 1.6) + 's';
      papel.style.animationDelay = (Math.random() * 0.5) + 's';
      papel.style.transform = 'rotate(' + Math.floor(Math.random() * 360) + 'deg)';
      var escala = 0.7 + Math.random() * 0.9;
      papel.style.width = Math.round(7 * escala) + 'px';
      papel.style.height = Math.round(12 * escala) + 'px';
      cont.appendChild(papel);
    }
    document.body.appendChild(cont);
    setTimeout(function () {
      if (cont.parentNode) cont.parentNode.removeChild(cont);
    }, 3900);
  }

  function pintarProgreso() {
    progUltimoPct = 0;
    var p = C.progresoCarrera(activas(), estadoDe, totalCarrera());
    var t = C.tituloIntermedio(PLAN_K23, estadoDe);
    pintarProgresoCarrera(p);
    pintarProgresoAnalista(t);
    pintarProgresoJuego(p);
    // Si ya hay motivo real de festejo, el confetti cae solo (una vez por sesión).
    if (!progFestejado && (p.porcentaje >= 100 || t.logrado)) {
      progFestejado = true;
      setTimeout(festejar, 700);
    }
  }

  function pintarProgresoCarrera(p) {
    var caja = document.getElementById('prog-carrera');
    caja.textContent = '';

    var cab = el('div', 'prog__cab');
    var decimales = p.porcentaje % 1 ? 1 : 0;
    var pct = el('span', 'prog__pct num', (0).toFixed(decimales));
    cab.appendChild(pct);
    cab.appendChild(el('span', 'prog__signo', '%'));
    cab.appendChild(el('span', 'prog__de',
      p.aprobadas + ' de ' + p.total + ' materias aprobadas'));
    caja.appendChild(cab);
    animarNumero(pct, p.porcentaje, decimales);

    caja.appendChild(el('p', 'prog__frase', fraseProgreso(p.porcentaje)));

    // Los casilleros que sobran son las electivas que todavía no elegiste: las
    // que falten del cupo de 3.º/4.º más las 4 de 5.º, que no están cargadas.
    var items = itemsDeTira(activas());
    while (items.length < p.total) {
      items.push({ nombre: 'Electiva', estado: 'sin-cursar', placeholder: true });
    }
    var armado = tiraTicks(items, false);

    var cami = el('span', 'prog__cami', p.porcentaje >= 100 ? '🕺' : '🚶');
    cami.setAttribute('aria-hidden', 'true');
    cami.style.left = '0%';

    var camino = el('div', 'prog__camino');
    camino.appendChild(cami);
    camino.appendChild(armado.tira);

    var gorro = el('button', 'prog__gorro', '🎓');
    gorro.type = 'button';
    gorro.setAttribute('aria-label', 'Tirar confetti');
    gorro.title = 'Festejá un poco';
    gorro.addEventListener('click', festejar);

    var fila = el('div', 'prog__fila');
    fila.appendChild(camino);
    fila.appendChild(gorro);
    caja.appendChild(fila);

    // El caminante arranca en cero y camina hasta donde va la carrera.
    setTimeout(function () { cami.style.left = p.porcentaje + '%'; }, 120);

    progPendientes = armado.ticks.filter(function (tk, i) {
      return !C.APROBADAS[items[i].estado];
    });

    var meta = el('p', 'prog__meta');
    var parte = function (color, texto) {
      var s = el('span', 'prog__meta-it');
      s.appendChild(punto(color));
      s.appendChild(el('span', null, texto));
      meta.appendChild(s);
    };
    if (p.enCurso) parte('var(--violeta)', p.enCurso + ' en curso');
    if (p.regularizadas) parte('var(--amarillo)',
      p.regularizadas + ' a un final de sumar');
    var sinEmpezar = p.pendientes - p.enCurso - p.regularizadas;
    if (sinEmpezar > 0) parte('var(--gris)', sinEmpezar + ' sin empezar');
    caja.appendChild(meta);

    // La tira es decorativa; esto es lo que lee el lector de pantalla.
    var srt = el('p', 'sr-only',
      'Progreso de la carrera: ' + p.aprobadas + ' de ' + p.total +
      ' materias aprobadas, ' + p.porcentaje + ' por ciento.');
    caja.appendChild(srt);
  }

  function pintarProgresoAnalista(t) {
    var caja = document.getElementById('prog-analista');
    caja.textContent = '';
    caja.appendChild(el('p', 'sim__pregunta',
      '🎯 Título intermedio: Analista Universitario en Sistemas'));

    if (t.logrado) {
      caja.appendChild(el('p', 'prog__grande', '¡Ya lo tenés! 🎉'));
      caja.appendChild(el('p', 'sim__ayuda',
        'Aprobaste las ' + t.requeridas.length + ' materias de 1.º a 3.º nivel, ' +
        'Seminario Integrador incluido. Andá pidiendo el título.'));
      return;
    }

    var n = t.faltan.length;
    caja.appendChild(el('p', 'prog__grande',
      'Estás a ' + n + (n === 1 ? ' materia' : ' materias')));
    caja.appendChild(el('p', 'sim__ayuda',
      'Pide aprobadas las ' + t.requeridas.length + ' materias de 1.º a 3.º nivel, incluido ' +
      'el Seminario Integrador: es el único lugar donde cuenta, porque para este título sí ' +
      'hace falta. Llevás ' + t.aprobadas + ' de ' + t.requeridas.length + '.'));

    caja.appendChild(tiraTicks(itemsDeTira(t.requeridas), true).tira);
    caja.appendChild(detalleMaterias('Todavía te falta aprobar', t.faltan));
  }

  function pintarProgresoJuego(p) {
    var caja = document.getElementById('prog-juego');
    caja.textContent = '';
    caja.appendChild(el('p', 'sim__pregunta', '🎮 ¿Y si apruebo unas cuantas más?'));

    if (p.pendientes <= 0) {
      caja.appendChild(el('p', 'sim__ayuda', 'Nada que soñar: ya aprobaste todo.'));
    } else {
      caja.appendChild(el('p', 'sim__ayuda',
        'Deslizá y mirá hasta dónde llega la barra. Es un sueño: no cambia nada de lo que cargaste.'));

      var fila = el('div', 'prog__juego');
      var rango = document.createElement('input');
      rango.type = 'range';
      rango.min = '0'; rango.max = String(p.pendientes); rango.step = '1'; rango.value = '0';
      rango.className = 'prog__rango';
      rango.setAttribute('aria-label', 'Cuántas materias más aprobás en el sueño');
      fila.appendChild(rango);
      var nro = el('b', 'num prog__juego-n', '+0');
      fila.appendChild(nro);
      caja.appendChild(fila);

      progJuegoRes = el('p', 'prog__juego-res', 'La barra sueña con vos.');
      caja.appendChild(progJuegoRes);

      rango.addEventListener('input', function () {
        var n = parseInt(rango.value, 10) || 0;
        nro.textContent = '+' + n;
        jugarProgreso(p, n);
      });
    }

    var fest = el('button', 'bt prog__festejo', '🎉 Festejar igual');
    fest.type = 'button';
    fest.addEventListener('click', festejar);
    caja.appendChild(fest);
  }

  function jugarProgreso(p, n) {
    progPendientes.forEach(function (tk, i) {
      tk.classList.toggle('is-fantasma', i < n);
    });
    var aprobadas = p.aprobadas + n;
    var pct = Math.round(aprobadas / p.total * 1000) / 10;
    progJuegoRes.textContent = n === 0
      ? 'La barra sueña con vos.'
      : 'Con ' + n + ' más estarías en el ' + pct + '% (' + aprobadas + ' de ' +
        p.total + '). ' + fraseProgreso(pct);
    // Llegar al 100 aunque sea soñado también se festeja.
    if (pct >= 100 && progUltimoPct < 100) festejar();
    progUltimoPct = pct;
  }

  // ----------------------------------------------------------- buscador

  var busSel = 0;

  function normalizar(t) {
    return t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function abrirBuscador() {
    document.getElementById('buscador').hidden = false;
    var inp = document.getElementById('buscador-inp');
    inp.value = '';
    inp.focus();
    busSel = 0;
    pintarBuscador();
  }

  function cerrarBuscador() {
    document.getElementById('buscador').hidden = true;
  }

  function resultadosBuscador() {
    var q = normalizar(document.getElementById('buscador-inp').value.trim());
    var lista = todas();
    if (!q) return lista.slice(0, 8);
    return lista.filter(function (m) {
      return normalizar(m.nombre).indexOf(q) >= 0 ||
             (m.sigla && normalizar(m.sigla).indexOf(q) >= 0);
    }).slice(0, 8);
  }

  function pintarBuscador() {
    var cont = document.getElementById('buscador-res');
    cont.textContent = '';
    var res = resultadosBuscador();
    if (!res.length) {
      cont.appendChild(el('p', 'vacio', 'Ninguna materia coincide.'));
      return;
    }
    if (busSel >= res.length) busSel = res.length - 1;
    res.forEach(function (m, i) {
      var b = el('button', 'buscador__item' + (i === busSel ? ' is-sel' : ''));
      b.type = 'button';
      var izq = el('span', 'row__label');
      izq.appendChild(el('span', 'sim__nom', m.nombre));
      var meta = el('span', 'sim__meta');
      meta.appendChild(punto(puedeCursar(m) ? 'var(--accent)' : colorDe(estadoDe(m.codigo))));
      meta.appendChild(el('span', null,
        (m.nivel ? 'Nivel ' + m.nivel : 'Electiva') + ' · ' +
        (puedeCursar(m) ? 'podés cursarla' : ETIQUETA[estadoDe(m.codigo)].toLowerCase())));
      izq.appendChild(meta);
      b.appendChild(izq);
      b.addEventListener('click', function () { elegirDelBuscador(m); });
      cont.appendChild(b);
    });
  }

  function elegirDelBuscador(m) {
    cerrarBuscador();
    abierta = m.codigo;
    irA('plan');
    pintarNiveles();
    var celdaSel = document.querySelector('.celda[data-id="' + m.codigo + '"]') ||
                   document.querySelector('.edcard');
    if (celdaSel && celdaSel.scrollIntoView) celdaSel.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }


  // ------------------------------------------------- prioridad de finales


  var ETIQ_PRIO = { alta: 'Alta', media: 'Media', baja: 'Baja' };
  var abiertaFinal = null;   // fila desplegada en la lista de finales
  var abiertaCursar = null;  // fila desplegada en la lista de cursada

  // Lista desplegable con los nombres detras de un numero.
  function detalleMaterias(titulo, lista) {
    var caja = el('div', 'desp__grupo');
    caja.appendChild(el('p', 'desp__tit', titulo));
    if (!lista.length) {
      caja.appendChild(el('p', 'desp__vacio', 'Ninguna.'));
      return caja;
    }
    var ul = el('ul', 'desp__lista');
    lista.slice().sort(function (a, b) { return (a.nivel || 9) - (b.nivel || 9); })
      .forEach(function (m) {
        var li = el('li');
        li.appendChild(punto(puedeCursar(m) ? 'var(--accent)' : colorDe(estadoDe(m.codigo))));
        li.appendChild(el('span', null, m.nombre));
        li.appendChild(el('span', 'destraba__niv', m.nivel ? 'Nivel ' + m.nivel : 'Electiva'));
        ul.appendChild(li);
      });
    caja.appendChild(ul);
    return caja;
  }

  function botonNumero(valor, rotulo, destaca) {
    var b = el('span', 'imp__n');
    b.appendChild(el('b', 'num', String(valor)));
    b.appendChild(el('small', null, rotulo));
    if (destaca) b.dataset.destaca = '1';
    return b;
  }

  function pintarFinales() {
    var cont = document.getElementById('fin-lista');
    var pie = document.getElementById('fin-pie');
    cont.textContent = '';

    var adeudados = activas().filter(function (m) {
      return estadoDe(m.codigo) === 'regularizada';
    });

    if (!adeudados.length) {
      cont.appendChild(el('p', 'vacio', 'No debés ningún final: todas las materias que cursaste ya están aprobadas.'));
      pie.textContent = '';
      return;
    }

    var filas = adeudados.map(function (m) {
      return { m: m, p: C.prioridadFinal(m, activas(), estadoDe) };
    });
    filas.sort(function (a, b) { return b.p.puntaje - a.p.puntaje; });

    filas.forEach(function (f) {
      var env = el('div', 'fila-wrap');
      var fila = el('button', 'row imp__fila imp__fila--btn');
      fila.type = 'button';
      fila.setAttribute('aria-expanded', String(abiertaFinal === f.m.codigo));

      var id = el('span', 'row__label');
      id.appendChild(el('span', 'sim__nom', f.m.nombre));
      var meta = el('span', 'sim__meta');
      meta.appendChild(punto('var(--amarillo)'));
      meta.appendChild(el('span', null, (f.m.nivel ? 'Nivel ' + f.m.nivel : 'Electiva') +
        ' · +' + C.GANANCIA_PESO_FINAL + ' al peso'));
      meta.appendChild(el('span', 'imp__quienes', f.p.motivo + '.'));
      id.appendChild(meta);
      fila.appendChild(id);

      var et = el('span', 'prio', ETIQ_PRIO[f.p.nivel]);
      et.dataset.p = f.p.nivel;
      fila.appendChild(et);

      var nums = el('span', 'imp__nums');
      nums.appendChild(botonNumero(f.p.impacto.desbloqueaYa.length, 'destraba', f.p.impacto.desbloqueaYa.length > 0));
      nums.appendChild(botonNumero(f.p.impacto.total.length, 'en total', false));
      nums.appendChild(botonNumero(f.p.detras, 'cuatri. atrás', f.p.detras >= 4));
      fila.appendChild(nums);

      var fl = el('span', 'mat__flecha', '›');
      fl.setAttribute('aria-hidden', 'true');
      fila.appendChild(fl);

      fila.addEventListener('click', function () {
        abiertaFinal = (abiertaFinal === f.m.codigo) ? null : f.m.codigo;
        pintarFinales();
      });
      env.appendChild(fila);

      if (abiertaFinal === f.m.codigo) {
        var d = el('div', 'desp');
        d.appendChild(detalleMaterias('Se habilitan apenas lo apruebes', f.p.impacto.desbloqueaYa));
        d.appendChild(detalleMaterias('Lo piden aprobado', f.p.impacto.trabadas));
        d.appendChild(detalleMaterias('Dependen de esta materia en algún punto', f.p.impacto.total));
        env.appendChild(d);
      }
      cont.appendChild(env);
    });

    var altas = filas.filter(function (f) { return f.p.nivel === 'alta'; }).length;
    pie.textContent = 'Debés ' + filas.length + (filas.length === 1 ? ' final' : ' finales') +
      '. Cada uno suma ' + C.GANANCIA_PESO_FINAL + ' puntos al peso nuevo (+11 por aprobada y ' +
      '+7 por dejar de adeudarlo) y no te consume ningún cuatrimestre. La prioridad la calcula la ' +
      'app: pesa primero lo que se habilita de inmediato, después cuántos cuatrimestres de carrera ' +
      'quedan colgando atrás. ' +
      (altas ? 'Tenés ' + altas + (altas === 1 ? ' final de prioridad alta.' : ' finales de prioridad alta.')
             : 'Ninguno es urgente por correlativas.');
  }

  // ------------------------------------------------------------ horarios
  //
  // Tres alternativas de cursada que se pintan a mano, con la grilla de la
  // preinscripción: seis días y los bloques de cada turno. Cada alternativa es un
  // mapa "día-turno-bloque" -> código de materia, así que dos materias no pueden
  // ocupar el mismo bloque.

  var DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var TURNOS = [
    { id: 'M', nombre: 'Mañana', bloques: 7 },
    { id: 'T', nombre: 'Tarde', bloques: 7 },
    { id: 'N', nombre: 'Noche', bloques: 6 }
  ];
  var COLORES_HORARIO = 12;
  var altActiva = 0;
  var pincel = null;        // materia que se está pintando
  var trazo = null;         // arrastre en curso: { borrar, ultimo }
  var clickDeMouse = false;

  function normalizarHorarios(h) {
    return [0, 1, 2].map(function (i) {
      var origen = (h && h[i]) || {};
      var limpio = {};
      Object.keys(origen).forEach(function (k) {
        if (/^[0-5]-[MTN]-[0-6]$/.test(k) && typeof origen[k] === 'string') limpio[k] = origen[k];
      });
      return limpio;
    });
  }

  function quitarDeAlternativa(alt, codigo) {
    Object.keys(alt).forEach(function (k) { if (alt[k] === codigo) delete alt[k]; });
  }

  function bloquesDe(alt, codigo) {
    return Object.keys(alt).filter(function (k) { return alt[k] === codigo; }).length;
  }

  function siglaDe(m) {
    if (m.sigla) return m.sigla;
    return m.nombre.split(/\s+/).filter(function (p) { return p.length > 2; })
      .map(function (p) { return p.charAt(0).toUpperCase(); }).join('').slice(0, 5);
  }

  // Lo que podés cursar, lo que estás cursando (una anual sigue ocupando
  // horario) y lo que quedó pintado aunque ya no entre en esos dos grupos.
  function gruposHorario() {
    var puede = activas().filter(puedeCursar);
    var cursando = activas().filter(function (m) { return estadoDe(m.codigo) === 'cursando'; });
    var ya = {};
    puede.concat(cursando).forEach(function (m) { ya[m.codigo] = 1; });
    var otras = activas().filter(function (m) {
      return !ya[m.codigo] && datos.horarios.some(function (alt) { return bloquesDe(alt, m.codigo); });
    });
    return [
      { titulo: 'Podés cursar', materias: puede },
      { titulo: 'Estás cursando', materias: cursando },
      { titulo: 'Anotadas antes', materias: otras }
    ];
  }

  function pintarHorarios() {
    var grupos = gruposHorario();
    var candidatas = grupos.reduce(function (a, g) { return a.concat(g.materias); }, []);
    var color = {};
    candidatas.forEach(function (m, i) { color[m.codigo] = String(i % COLORES_HORARIO); });
    if (!color.hasOwnProperty(pincel)) pincel = candidatas.length ? candidatas[0].codigo : null;

    pintarAlternativas();
    pintarMaterias(grupos, color);
    pintarSemana(color);
    pintarPieHorario();
    pintarCursos();
  }

  function pintarAlternativas() {
    var cont = document.getElementById('hor-alts');
    cont.textContent = '';
    datos.horarios.forEach(function (alt, i) {
      var n = Object.keys(alt).reduce(function (a, k) { a[alt[k]] = 1; return a; }, {});
      var cuantas = Object.keys(n).length;
      var b = el('button', 'hor__alt');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(i === altActiva));
      b.appendChild(el('b', null, 'Alternativa ' + (i + 1)));
      b.appendChild(el('span', null, cuantas === 0 ? 'Vacía'
        : cuantas + (cuantas === 1 ? ' materia' : ' materias') + ' · ' + Object.keys(alt).length + (Object.keys(alt).length === 1 ? ' bloque' : ' bloques')));
      b.addEventListener('click', function () {
        altActiva = i;
        avisarHorario('');
        pintarHorarios();
      });
      cont.appendChild(b);
    });
  }

  function pintarMaterias(grupos, color) {
    var cont = document.getElementById('hor-materias');
    cont.textContent = '';
    var alt = datos.horarios[altActiva];

    grupos.forEach(function (g) {
      if (!g.materias.length) return;
      cont.appendChild(el('p', 'hor__grupo', g.titulo));
      g.materias.forEach(function (m) {
        var n = bloquesDe(alt, m.codigo);
        var b = el('button', 'hor__mat');
        b.type = 'button';
        b.dataset.id = m.codigo;
        b.setAttribute('aria-pressed', String(pincel === m.codigo));
        var muestra = el('i', 'hor__muestra');
        muestra.dataset.c = color[m.codigo];
        muestra.setAttribute('aria-hidden', 'true');
        b.appendChild(muestra);
        var txt = el('span', 'hor__txt');
        txt.appendChild(el('span', 'hor__nom', m.nombre));
        var detalle = siglaDe(m);
        if (typeof m.horas === 'number') {
          var meta = (m.duracion === 'anual' && n === 2 * m.horas) ? n : m.horas;
          detalle += ' · ' + n + ' de ' + meta + ' bloques' + (n === meta ? ' ✓' : '');
        } else {
          detalle += ' · ' + n + (n === 1 ? ' bloque' : ' bloques');
        }
        txt.appendChild(el('span', 'hor__det', detalle));
        b.appendChild(txt);
        b.addEventListener('click', function () {
          pincel = m.codigo;
          avisarHorario('');
          pintarHorarios();
          var nuevo = document.querySelector('.hor__mat[data-id="' + m.codigo + '"]');
          if (nuevo) nuevo.focus();
        });
        cont.appendChild(b);
      });
    });

    if (!cont.firstChild) cont.appendChild(el('p', 'vacio', 'No hay materias para anotar con tu estado actual.'));
    if (datos.electivas.length < CUPO_ELECTIVAS) {
      var mas = el('button', 'edit__ir hor__mas', '+ Agregar una electiva');
      mas.type = 'button';
      mas.addEventListener('click', abrirElectiva);
      cont.appendChild(mas);
    }
  }

  function vestirBloque(b, color) {
    var codigo = datos.horarios[altActiva][b.dataset.k];
    var m = codigo && indice[codigo];
    b.textContent = m ? siglaDe(m) : '';
    if (m) b.dataset.c = color[codigo] || '0';
    else delete b.dataset.c;
    b.title = m ? m.nombre : '';
    b.setAttribute('aria-label', b.dataset.lugar + ': ' + (m ? m.nombre : 'libre'));
  }

  // Pinta o borra un bloque según el trazo. Nunca pisa otra materia.
  function aplicarBloque(b, borrar, color) {
    var alt = datos.horarios[altActiva];
    var k = b.dataset.k;
    var ocupa = alt[k];
    if (ocupa && ocupa !== pincel) {
      avisarHorario('Ese bloque ya es de ' + (indice[ocupa] ? indice[ocupa].nombre : ocupa) +
        '. Para liberarlo, elegí esa materia y hacé clic en el bloque.');
      return;
    }
    avisarHorario('');
    if (borrar) delete alt[k];
    else if (pincel) alt[k] = pincel;
    vestirBloque(b, color);
  }

  function cerrarTrazo() {
    guardar();
    pintarHorarios();
  }

  function pintarSemana(color) {
    var tabla = document.getElementById('hor-semana');
    tabla.textContent = '';

    var thead = el('thead');
    var f1 = el('tr');
    f1.appendChild(el('td'));
    var f2 = el('tr');
    f2.appendChild(el('td'));
    TURNOS.forEach(function (t) {
      var th = el('th', 'hor__turno', t.nombre);
      th.colSpan = t.bloques;
      th.scope = 'colgroup';
      f1.appendChild(th);
      for (var i = 0; i < t.bloques; i++) {
        f2.appendChild(el('th', 'hor__num' + (i === 0 ? ' hor__corte' : ''), String(i)));
      }
    });
    thead.appendChild(f1);
    thead.appendChild(f2);
    tabla.appendChild(thead);

    var tbody = el('tbody');
    DIAS.forEach(function (dia, d) {
      var tr = el('tr');
      var th = el('th', 'hor__dia', dia);
      th.scope = 'row';
      tr.appendChild(th);
      TURNOS.forEach(function (t) {
        for (var i = 0; i < t.bloques; i++) {
          var td = el('td', i === 0 ? 'hor__corte' : '');
          var b = el('button', 'hor__bloque');
          b.type = 'button';
          b.dataset.k = d + '-' + t.id + '-' + i;
          b.dataset.lugar = dia + ', ' + t.nombre.toLowerCase() + ', bloque ' + i;
          vestirBloque(b, color);
          engancharBloque(b, color);
          td.appendChild(b);
          tr.appendChild(td);
        }
      });
      tbody.appendChild(tr);
    });
    tabla.appendChild(tbody);
  }

  function engancharBloque(b, color) {
    // Con mouse se puede arrastrar. En pantalla táctil sólo vale el toque, para
    // que deslizar la grilla no la pinte sin querer.
    b.addEventListener('pointerdown', function (ev) {
      clickDeMouse = ev.pointerType === 'mouse';
      if (!clickDeMouse || ev.button !== 0) return;
      ev.preventDefault();
      trazo = { borrar: datos.horarios[altActiva][b.dataset.k] === pincel, ultimo: b };
      aplicarBloque(b, trazo.borrar, color);
    });
    b.addEventListener('pointerenter', function () {
      if (!trazo) return;
      // Un arrastre rápido saltea celdas: si sigue en la misma fila, se
      // completa el tramo desde la última.
      var fila = Array.prototype.slice.call(b.closest('tr').querySelectorAll('.hor__bloque'));
      var desde = fila.indexOf(trazo.ultimo), hasta = fila.indexOf(b);
      if (desde < 0) desde = hasta;
      var paso = hasta >= desde ? 1 : -1;
      for (var i = desde; i !== hasta + paso; i += paso) aplicarBloque(fila[i], trazo.borrar, color);
      trazo.ultimo = b;
    });
    b.addEventListener('click', function (ev) {
      if (clickDeMouse && ev.detail) return;
      var k = b.dataset.k;
      aplicarBloque(b, datos.horarios[altActiva][k] === pincel, color);
      cerrarTrazo();
      var nuevo = document.querySelector('.hor__bloque[data-k="' + k + '"]');
      if (nuevo) nuevo.focus({ preventScroll: true });
    });
  }

  function avisarHorario(texto) {
    document.getElementById('hor-aviso').textContent = texto;
  }

  function pintarPieHorario() {
    var alt = datos.horarios[altActiva];
    var m = pincel && indice[pincel];
    var quitar = document.getElementById('hor-quitar');
    quitar.hidden = !(m && bloquesDe(alt, pincel));
    quitar.textContent = m ? 'Quitar ' + m.nombre : '';
    document.getElementById('hor-vaciar').hidden = !Object.keys(alt).length;
  }

  function iniciarHorarios() {
    var semana = document.getElementById('hor-semana');
    var scroll = semana.parentNode;
    window.addEventListener('pointerup', function () {
      if (!trazo) return;
      trazo = null;
      var x = scroll.scrollLeft;
      cerrarTrazo();
      scroll.scrollLeft = x;
    });
    document.getElementById('hor-quitar').addEventListener('click', function () {
      quitarDeAlternativa(datos.horarios[altActiva], pincel);
      cerrarTrazo();
    });
    document.getElementById('hor-vaciar').addEventListener('click', function () {
      if (!window.confirm('¿Vaciar la Alternativa ' + (altActiva + 1) + '?')) return;
      datos.horarios[altActiva] = {};
      cerrarTrazo();
    });
  }

  // ------------------------------------------------- cursos del Helper
  //
  // `cursos.js` es opcional y local (no va al repo): una foto de los cursos que
  // muestra el UTN.BA Helper. Si no está, los bloques se pintan a mano.

  var CURSOS = window.CURSOS_SIU || null;
  var periodoElegido = '1C';
  var PERIODOS = { '1C': '1.º cuatr.', '2C': '2.º cuatr.', 'A': 'Anual' };
  // Minuto del día en que empieza cada bloque de 45 minutos.
  var INICIOS = {
    M: [465, 510, 555, 615, 660, 705, 750],
    T: [810, 855, 900, 960, 1005, 1050, 1095],
    N: [1095, 1140, 1185, 1245, 1290, 1335]
  };
  var DIAS_SIU = ['Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];

  function bloquesDeHorario(horario) {
    var claves = [];
    var re = /(\w+) \((Mañana|Tarde|Noche)\) (\d+):(\d+)hs a (\d+):(\d+)hs/g, x;
    while ((x = re.exec(horario))) {
      var dia = DIAS_SIU.indexOf(x[1]);
      var turno = x[2] === 'Mañana' ? 'M' : x[2].charAt(0);
      var desde = +x[3] * 60 + +x[4], hasta = +x[5] * 60 + +x[6];
      if (dia < 0) continue;
      INICIOS[turno].forEach(function (ini, i) {
        var medio = ini + 22;
        if (medio > desde && medio < hasta) claves.push(dia + '-' + turno + '-' + i);
      });
    }
    return claves;
  }

  function horarioCorto(horario) {
    return horario.replace(/ \((Mañana|Tarde|Noche)\)/g, '').replace(/Miercoles/g, 'Miércoles')
      .replace(/Sabado/g, 'Sábado').replace(/hs a /g, '–').replace(/hs/g, '').replace(/ y /g, ' · ');
  }

  // De cada período, sólo el año más nuevo.
  function cursosDe(codigo) {
    var todos = (CURSOS && CURSOS.materias[codigo]) || [];
    var ultimo = {};
    todos.forEach(function (c) { ultimo[c.periodo] = Math.max(ultimo[c.periodo] || 0, c.anio); });
    return todos.filter(function (c) { return c.anio === ultimo[c.periodo]; });
  }

  function usarCurso(claves) {
    var alt = datos.horarios[altActiva];
    var choque = claves.filter(function (k) { return alt[k] && alt[k] !== pincel; })[0];
    if (choque) {
      avisarHorario('No se puede: ese curso se superpone con ' +
        (indice[alt[choque]] ? indice[alt[choque]].nombre : alt[choque]) + '.');
      return;
    }
    quitarDeAlternativa(alt, pincel);
    claves.forEach(function (k) { alt[k] = pincel; });
    avisarHorario('');
    cerrarTrazo();
  }

  function pintarCursos() {
    var cont = document.getElementById('hor-cursos');
    cont.textContent = '';
    var m = pincel && indice[pincel];
    cont.hidden = !(CURSOS && m);
    if (cont.hidden) return;

    cont.appendChild(el('h3', 'hor__cursos-tit', 'Cursos de ' + m.nombre));
    var lista = cursosDe(m.codigo);
    if (!lista.length) {
      cont.appendChild(el('p', 'sim__ayuda', 'No tengo cursos de esta materia: pintá los bloques a mano.'));
      return;
    }

    var periodos = ['1C', '2C', 'A'].filter(function (p) {
      return lista.some(function (c) { return c.periodo === p; });
    });
    var periodo = periodos.indexOf(periodoElegido) >= 0 ? periodoElegido : periodos[0];
    var seg = el('div', 'seg seg--mini');
    periodos.forEach(function (p) {
      var anio = lista.filter(function (c) { return c.periodo === p; })[0].anio;
      var b = el('button', 'seg__btn', PERIODOS[p] + ' ' + anio);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p === periodo));
      b.addEventListener('click', function () { periodoElegido = p; pintarCursos(); });
      seg.appendChild(b);
    });
    cont.appendChild(seg);

    var alt = datos.horarios[altActiva];
    var propios = bloquesDe(alt, m.codigo);
    var filas = el('div', 'hor__cursos-lista');
    lista.filter(function (c) { return c.periodo === periodo; }).forEach(function (c) {
      var claves = bloquesDeHorario(c.horario);
      var elegido = propios === claves.length && claves.every(function (k) { return alt[k] === m.codigo; });
      var choca = claves.map(function (k) { return alt[k]; })
        .filter(function (x) { return x && x !== m.codigo; })[0];

      var b = el('button', 'hor__curso' + (choca ? ' is-choca' : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(elegido));
      b.appendChild(el('b', null, c.curso + (c.sede === 'Medrano' ? '' : ' · ' + c.sede)));
      b.appendChild(el('span', 'hor__curso-hs', horarioCorto(c.horario)));
      var quienes = el('span', 'hor__curso-prof');
      if (!c.profes.length) quienes.appendChild(el('span', null, 'Sin profesor informado'));
      c.profes.forEach(function (p) {
        quienes.appendChild(el('span', null, p.nombre +
          (p.puntaje === null ? ' · sin puntaje' : ' · ' + Math.round(p.puntaje) + ' pts')));
      });
      b.appendChild(quienes);
      var estado = elegido ? '✓ Coincide con tus bloques'
        : choca ? 'Choca con ' + (indice[choca] ? siglaDe(indice[choca]) : choca) : 'Usar';
      b.appendChild(el('span', 'hor__curso-est', estado));
      b.addEventListener('click', function () { usarCurso(claves); });
      filas.appendChild(b);
    });
    cont.appendChild(filas);
    cont.appendChild(el('p', 'sim__nota', 'Datos del UTN.BA Helper al ' +
      CURSOS.fecha.split('-').reverse().join('/') + '. No son oficiales, los puntajes salen de ' +
      'encuestas parciales y los cursos pueden cambiar el cuatrimestre que viene.'));
  }

  // ------------------------------------------------------------- arranque

  function iniciar() {
    cargar();
    ultimoGuardado = JSON.stringify(datos, null, 2);
    reindexar();

    var tema = 'claro';
    try { tema = localStorage.getItem(CLAVE_TEMA) || 'claro'; } catch (e) { /* sin persistencia */ }
    aplicarTema(tema);

    pintarAjustes();
    pintarTodo();
    iniciarHorarios();

    ['plan', 'correlativas', 'ajustes'].forEach(function (s) {
      document.getElementById('tab-' + s).addEventListener('click', function () { irA(s); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('#seg-tema .seg__btn'), function (b) {
      b.addEventListener('click', function () { aplicarTema(b.dataset.tema); });
    });

    document.getElementById('vista-plan').addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('.celda, .mat');
      if (!b || !b.dataset.id) return;
      var yaEstaba = abierta === b.dataset.id;
      abierta = yaEstaba ? null : b.dataset.id;
      pintarNiveles();
      if (!yaEstaba) {
        var ed = document.querySelector('.edcard');
        if (ed && ed.scrollIntoView) ed.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });

    document.getElementById('btn-filtro').addEventListener('click', function () {
      soloPuedo = !soloPuedo;
      this.setAttribute('aria-pressed', String(soloPuedo));
      pintarNiveles();
    });

    var campos = {
      'aj-anio': 'anioInicio',
      'aj-desaprobados': 'finalesDesaprobados', 'aj-ausentes': 'ausentesCiclo'
    };
    Object.keys(campos).forEach(function (id) {
      document.getElementById(id).addEventListener('change', function () {
        var v = this.value === '' ? null : parseInt(this.value, 10);
        if (v !== null && isNaN(v)) v = null;
        datos.ajustes[campos[id]] = (campos[id] === 'anioInicio') ? v : Math.max(0, v || 0);
        if (campos[id] !== 'anioInicio') this.value = datos.ajustes[campos[id]];
        guardar();
        pintarResumen();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-herr]'), function (b) {
      b.addEventListener('click', function () { irA(b.dataset.herr); });
    });
    document.getElementById('btn-volver').addEventListener('click', function () { irA('plan'); });
    document.getElementById('sim-todas').addEventListener('change', function () {
      verTodas = this.checked;
      pintarSimulador();
    });

    if (window.Sync) {
      window.Sync.iniciar({
        leer: function () { return JSON.stringify(datos, null, 2); },
        aplicar: aplicarRemoto,
        vacio: function () { return C.sinDatos(datos); },
        preguntar: preguntarConflicto,
        respaldar: exportar
      });
    }

    if (window.Disco) {
      window.Disco.iniciar(pintarDisco);
      document.getElementById('btn-disco').addEventListener('click', tocarDisco);
      document.getElementById('btn-disco-off').addEventListener('click', function () {
        if (!window.confirm('La app deja de escribir el archivo. El archivo que ya existe no se ' +
                            'borra, y tus datos siguen guardados en este navegador. ¿Desactivar?')) return;
        window.Disco.desactivar();
      });
    }

    document.getElementById('btn-deshacer').addEventListener('click', deshacer);
    document.getElementById('btn-imprimir').addEventListener('click', function () {
      // El navegador imprime lo que se ve, y el botón vive en Ajustes: sin esto
      // saldría impresa la pantalla de Ajustes en vez del plan.
      irA('plan');
      abierta = null;
      pintarNiveles();
      setTimeout(function () { window.print(); }, 60);
    });
    document.getElementById('proy-ritmo').addEventListener('input', pintarProyeccion);
    document.getElementById('plan-tope').addEventListener('input', pintarPlanificador);
    Array.prototype.forEach.call(
      document.querySelectorAll('#plan-modo .seg__btn'), function (b) {
        b.addEventListener('click', function () {
          planModo = b.dataset.modo;
          Array.prototype.forEach.call(
            document.querySelectorAll('#plan-modo .seg__btn'), function (o) {
              o.setAttribute('aria-checked', String(o.dataset.modo === planModo));
            });
          // El slider cambia de escala: cada modo tiene su rango y su valor.
          var esc = PLAN_ESCALA[planModo];
          var s = document.getElementById('plan-tope');
          s.min = esc.min; s.max = esc.max; s.step = esc.paso; s.value = esc.valor;
          pintarPlanificador();
        });
      });

    var bInp = document.getElementById('buscador-inp');
    bInp.addEventListener('input', function () { busSel = 0; pintarBuscador(); });
    bInp.addEventListener('keydown', function (ev) {
      var res = resultadosBuscador();
      if (ev.key === 'ArrowDown') { ev.preventDefault(); busSel = Math.min(busSel + 1, res.length - 1); pintarBuscador(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); busSel = Math.max(busSel - 1, 0); pintarBuscador(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); if (res[busSel]) elegirDelBuscador(res[busSel]); }
    });
    document.getElementById('buscador').addEventListener('click', function (ev) {
      if (ev.target === this) cerrarBuscador();
    });

    document.addEventListener('keydown', function (ev) {
      var enBuscador = !document.getElementById('buscador').hidden;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        if (enBuscador) cerrarBuscador(); else abrirBuscador();
      } else if (ev.key === 'Escape' && enBuscador) {
        cerrarBuscador();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !enBuscador) {
        var t = ev.target.tagName;
        if (t !== 'INPUT' && t !== 'TEXTAREA') { ev.preventDefault(); deshacer(); }
      }
    });

    document.getElementById('btn-exportar').addEventListener('click', exportar);
    document.getElementById('btn-importar').addEventListener('click', function () {
      document.getElementById('file-importar').click();
    });
    document.getElementById('file-importar').addEventListener('change', function () {
      if (this.files && this.files[0] &&
          (!window.Sync || !window.Sync.activa() || C.sinDatos(datos) ||
           window.confirm('Importar reemplaza tus datos, también en los otros dispositivos sincronizados. ¿Seguir?'))) {
        importar(this.files[0]);
      }
      this.value = '';
    });
    document.getElementById('btn-reiniciar').addEventListener('click', function () {
      var tambien = window.Sync && window.Sync.activa() ?
        ' También se borra en los otros dispositivos sincronizados.' : '';
      if (!window.confirm('Esto borra todas las materias, electivas y ajustes que cargaste.' + tambien + ' ¿Seguro?')) return;
      datos = { materias: {}, electivas: [], ajustes: C.ajustesVacios(), horarios: normalizarHorarios() };
      abierta = null; enMapa = null;
      guardar();
      pintarAjustes();
      pintarTodo();
    });

    document.getElementById('modal-electiva').addEventListener('close', function () {
      if (this.returnValue === 'ok') agregarElectiva();
    });

    document.getElementById('detalle').addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-saltar]');
      if (b) window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    var t;
    window.addEventListener('resize', function () {
      clearTimeout(t);
      t = setTimeout(function () { if (seccion === 'correlativas') pintarMapa(); }, 150);
    });
  }

  function abrirElectiva() {
    var sel = document.getElementById('el-sel');
    sel.textContent = '';
    var tengo = {};
    datos.electivas.forEach(function (e) { tengo[e.nombre] = 1; });
    var v = document.createElement('option');
    v.value = ''; v.textContent = '— elegí una —';
    sel.appendChild(v);
    ELECTIVAS_K23.forEach(function (e) {
      if (tengo[e.nombre]) return;
      var o = document.createElement('option');
      o.value = e.nombre; o.textContent = e.nombre;
      sel.appendChild(o);
    });
    document.getElementById('el-otra').value = '';
    document.getElementById('modal-electiva').showModal();
  }

  function agregarElectiva() {
    var nombre = document.getElementById('el-otra').value.trim() ||
                 document.getElementById('el-sel').value;
    if (!nombre) return;
    var enPlan = ELECTIVAS_K23.filter(function (e) { return e.nombre === nombre; })[0];
    var codigo = (enPlan && enPlan.codigo) ||
                 ('EL:' + nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
    if (datos.electivas.some(function (e) { return e.codigo === codigo; })) return;
    datos.electivas.push({ codigo: codigo, nombre: nombre, nivel: null, correlativas: [] });
    guardar();
    pintarTodo();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
