"""Loopback-only API and compiled UI for one local project."""
import json
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Condition
from urllib.parse import parse_qs, urlsplit

from .project import Problem, Project, ROLES, encode

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'frontend' / 'dist-backend'


class Server(ThreadingHTTPServer):
    def __init__(self, project, port=8765):
        super().__init__(('127.0.0.1', port), Handler)
        self.project = project
        self.changed = Condition()
        self.version = project.read()['version']


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(DIST))

    def reply(self, data, status=200):
        payload = encode(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        try:
            self.dispatch()
        except Problem as e:
            self.reply({'error': str(e)}, e.status)
        except (ValueError, RecursionError):
            self.reply({'error': '参数或数据格式错误'}, 400)
        except sqlite3.OperationalError:
            self.reply({'error': '存储暂不可用，请稍后重试'}, 503)
        except ConnectionError:
            pass

    do_POST = do_GET

    def dispatch(self):
        host = f'127.0.0.1:{self.server.server_port}'
        if self.headers.get('Host') != host or self.headers.get('Origin', 'http://' + host) != 'http://' + host:
            raise Problem(403, '只接受本机同源请求')
        url = urlsplit(self.path)
        project = self.server.project
        query = parse_qs(url.query, keep_blank_values=True)
        if self.command == 'GET':
            if url.path == '/api/state':
                self.reply(project.read(int(query['version'][0]) if 'version' in query else None))
            elif url.path == '/api/history':
                self.reply(project.history(int(query.get('after', ['-1'])[0])))
            elif url.path == '/api/events':
                self.events()
            elif url.path in ('/', '/index.html') or url.path.startswith('/assets/'):
                super().do_GET()
            else:
                raise Problem(404, '找不到资源')
            return

        roles = query.get('as', [])
        if len(roles) != 1 or roles[0] not in ROLES:
            raise Problem(403, '请指定一个有效角色')
        role = roles[0]
        size = int(self.headers.get('Content-Length', '-1'))
        if not 0 <= size <= (8 << 20 if url.path == '/api/inspect' else 65536):
            raise Problem(413, '缺少长度或请求过大')
        self.connection.settimeout(15)
        if url.path == '/api/inspect':
            if role != 'yi':
                raise Problem(403, '仅乙能识别数据')
            if self.headers.get_content_type() != 'application/octet-stream':
                raise Problem(415, '需要 CSV 字节流')
            data = self.rfile.read(size)
            self.reply(project.engine.inspect(data, project.read()['state']))
        elif url.path == '/api/action':
            if self.headers.get_content_type() != 'application/json':
                raise Problem(415, '需要 JSON')
            command = json.loads(self.rfile.read(size).decode())
            encode(command).encode()  # reject NaN, Infinity and isolated surrogates
            result = project.submit(role, command)
            with self.server.changed:
                self.server.version = max(self.server.version, result['version'])
                self.server.changed.notify_all()
            self.reply(result)
        else:
            raise Problem(404, '未知接口')

    def events(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        sent = -1
        while True:
            with self.server.changed:
                self.server.changed.wait_for(lambda: self.server.version > sent, timeout=10)
                version = self.server.version
            if version > sent:
                snapshot = self.server.project.read()
                sent = snapshot['version']
                self.wfile.write(f"data: {encode(snapshot)}\n\n".encode())
            else:
                self.wfile.write(b': keepalive\n\n')
            self.wfile.flush()


if __name__ == '__main__':
    import argparse
    from tempfile import TemporaryDirectory
    from .adapter import Demo

    parser = argparse.ArgumentParser()
    parser.add_argument('--temporary', action='store_true', help='isolated browser test on port 8766')
    options = parser.parse_args()
    if not (DIST / 'index.html').is_file():
        parser.error('请先在 frontend 运行 npm run build:backend')
    if options.temporary:
        with TemporaryDirectory() as folder:
            with Server(Project(Path(folder) / 'browser.sqlite3', Demo()), 8766) as server:
                server.serve_forever()
        raise SystemExit
    runtime = ROOT / '.run'
    runtime.mkdir(exist_ok=True)
    with Server(Project(runtime / 'project.sqlite3', Demo())) as server:
        print('http://127.0.0.1:8765/?as=jia', flush=True)
        server.serve_forever()
