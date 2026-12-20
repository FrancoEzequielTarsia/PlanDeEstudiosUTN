#!/usr/bin/env python3
"""Plan K23: sirve la app y guarda el avance para sincronizar entre dispositivos.

Sin dependencias. No tiene usuarios ni contraseña: pensado para escuchar sólo en
una red privada (Tailscale). No exponerlo a internet así como está.

    python3 server.py --bind 100.x.y.z --port 8081 --db ~/.local/share/plan-k23/estado.db
"""
import argparse
import json
import os
import socket
import sqlite3
import time
from contextlib import closing
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

CARPETA = os.path.dirname(os.path.abspath(__file__))
PUBLICOS = {'/', '/index.html', '/styles.css', '/plan.js', '/calculo.js',
            '/disco.js', '/sync.js', '/app.js', '/cursos.js'}
MAXIMO = 1024 * 1024      # bytes por pedido
HISTORIAL = 200           # versiones anteriores que se conservan


def abrir(ruta):
    db = sqlite3.connect(ruta, timeout=10, isolation_level=None)
    db.execute('CREATE TABLE IF NOT EXISTS estado '
               '(version INTEGER PRIMARY KEY, cuando REAL, datos TEXT)')
    return db


def ultimo(db):
    fila = db.execute('SELECT version, datos FROM estado ORDER BY version DESC LIMIT 1').fetchone()
    return (fila[0], json.loads(fila[1])) if fila else (0, None)


class Manejador(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=CARPETA, **kwargs)

    def host_valido(self):
        # Frena el "DNS rebinding": una web ajena apuntando su dominio a esta IP.
        host = self.headers.get('Host', '').rsplit(':', 1)[0].lower()
        return host in self.server.hosts or host.endswith('.ts.net')

    def responder(self, codigo, cuerpo):
        datos = json.dumps(cuerpo).encode()
        self.send_response(codigo)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(datos)))
        self.end_headers()
        self.wfile.write(datos)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_head(self):   # lo usan GET y HEAD para los archivos
        if not self.host_valido() or self.path.split('?')[0] not in PUBLICOS:
            self.send_error(404)
            return None
        return super().send_head()

    def do_GET(self):
        if self.path.split('?')[0] != '/api/estado':
            return super().do_GET()
        if not self.host_valido():
            return self.send_error(404)
        with closing(abrir(self.server.ruta_db)) as db:
            version, datos = ultimo(db)
        self.responder(200, {'version': version, 'datos': datos})

    def do_PUT(self):
        if self.path != '/api/estado' or not self.host_valido():
            return self.send_error(404)
        # Exigir JSON hace que el navegador bloquee escrituras desde otras webs.
        if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
            return self.send_error(415)
        try:
            largo = int(self.headers.get('Content-Length', ''))
            if not 0 < largo <= MAXIMO:
                return self.send_error(413)
            pedido = json.loads(self.rfile.read(largo))
            base, datos = pedido['base'], pedido['datos']
            if not isinstance(base, int) or not isinstance(datos['materias'], dict):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self.send_error(400)

        with closing(abrir(self.server.ruta_db)) as db:
            db.execute('BEGIN IMMEDIATE')
            version, _ = ultimo(db)
            if base != version:
                db.execute('ROLLBACK')
                return self.responder(409, {'version': version})
            version += 1
            db.execute('INSERT INTO estado VALUES (?, ?, ?)',
                       (version, time.time(), json.dumps(datos)))
            db.execute('DELETE FROM estado WHERE version <= ?', (version - HISTORIAL,))
            db.execute('COMMIT')
        self.responder(200, {'version': version})


def crear(bind, puerto, ruta_db):
    os.makedirs(os.path.dirname(os.path.abspath(ruta_db)), exist_ok=True)
    servidor = ThreadingHTTPServer((bind, puerto), Manejador)
    servidor.ruta_db = ruta_db
    servidor.hosts = {bind, 'localhost', '127.0.0.1', socket.gethostname().lower()}
    return servidor


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('--bind', default='127.0.0.1')
    p.add_argument('--port', type=int, default=8081)
    p.add_argument('--db', default=os.path.expanduser('~/.local/share/plan-k23/estado.db'))
    a = p.parse_args()
    crear(a.bind, a.port, a.db).serve_forever()
