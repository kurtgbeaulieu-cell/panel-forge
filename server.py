#!/usr/bin/env python3
"""Panel Forge laptop server.

Runs on your laptop/PC and lets your phone use the laptop's own AI:
  - Stable Diffusion (Forge or AUTOMATIC1111, started with --api) for art
  - Ollama for the story AI
Your phone opens http://<laptop-ip>:8800 on the same Wi-Fi.

Only needs Python 3.8+ (no extra packages):  python server.py
Options: --port 8800  --sd http://127.0.0.1:7860  --ollama http://127.0.0.1:11434
"""
import argparse, json, mimetypes, os, socket, subprocess, sys, urllib.error, urllib.request, webbrowser
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = {'', 'index.html', 'app.js', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable.png'}
ARGS = None
POLL = {'/poll-img/': 'https://image.pollinations.ai/', '/poll-text/': 'https://text.pollinations.ai/', '/poll-gen/': 'https://gen.pollinations.ai/'}


def reachable(url, path):
    try:
        with urllib.request.urlopen(url.rstrip('/') + path, timeout=2) as r:
            return r.status < 500
    except Exception:
        return False


def tailscale_ip():
    """Tailscale address (100.x.y.z) if Tailscale is installed - lets the phone connect from anywhere."""
    try:
        out = subprocess.run(['tailscale', 'ip', '-4'], capture_output=True, text=True, timeout=3).stdout.split()
        return out[0] if out else ''
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]; a, b = (int(x) for x in ip.split('.')[:2])
            if a == 100 and 64 <= b <= 127:
                return ip
    except Exception:
        pass
    return ''


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        return s.getsockname()[0]
    except Exception:
        return '127.0.0.1'
    finally:
        s.close()


class Handler(BaseHTTPRequestHandler):
    server_version = 'PanelForge'

    def log_message(self, fmt, *a):
        if ARGS.verbose:
            sys.stderr.write('%s %s\n' % (self.address_string(), fmt % a))

    def send(self, code, body=b'', ctype='text/plain; charset=utf-8', extra=None):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-cache')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def target(self):
        p = self.path
        # CPU-only laptops can take 10+ minutes per picture, so wait up to an hour.
        if p.startswith('/sd/'):
            return ARGS.sd.rstrip('/') + p[3:], 3600
        if p.startswith('/ollama/'):
            return ARGS.ollama.rstrip('/') + p[7:], 3600
        for pre, base in POLL.items():
            if p.startswith(pre):
                return base + p[len(pre):], 180
        return None, 0

    def proxy(self, url, timeout):
        n = int(self.headers.get('Content-Length') or 0)
        data = self.rfile.read(n) if n else None
        hdrs = {k: v for k, v in self.headers.items() if k.lower() in ('content-type', 'authorization', 'accept')}
        hdrs['User-Agent'] = 'PanelForge'
        req = urllib.request.Request(url, data=data, headers=hdrs, method=self.command)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                self.send(r.status, r.read(), r.headers.get('Content-Type', 'application/octet-stream'))
        except urllib.error.HTTPError as e:
            self.send(e.code, e.read(), e.headers.get('Content-Type', 'text/plain'))
        except Exception as e:
            self.send(502, ('Laptop could not reach %s: %s' % (url.split('/')[2], e)).encode())

    def handle_any(self):
        path = self.path.split('?')[0]
        if path == '/status':
            body = json.dumps({'server': True, 'sd': reachable(ARGS.sd, '/sdapi/v1/options'),
                               'ollama': reachable(ARGS.ollama, '/api/tags')}).encode()
            return self.send(200, body, 'application/json')
        url, timeout = self.target()
        if url:
            return self.proxy(url, timeout)
        if self.command not in ('GET', 'HEAD'):
            return self.send(405, b'Method not allowed')
        name = path.lstrip('/')
        if name not in STATIC:
            return self.send(404, b'Not found')
        f = os.path.join(ROOT, name or 'index.html')
        with open(f, 'rb') as fh:
            body = fh.read()
        self.send(200, body, mimetypes.guess_type(f)[0] or 'application/octet-stream')

    do_GET = do_POST = do_HEAD = handle_any


def main():
    global ARGS
    ap = argparse.ArgumentParser(description='Panel Forge laptop server')
    ap.add_argument('--port', type=int, default=8800)
    ap.add_argument('--host', default='0.0.0.0', help='0.0.0.0 = reachable from your phone on the same Wi-Fi')
    ap.add_argument('--sd', default='http://127.0.0.1:7860', help='Stable Diffusion (Forge/AUTOMATIC1111) address')
    ap.add_argument('--ollama', default='http://127.0.0.1:11434', help='Ollama address')
    ap.add_argument('-v', '--verbose', action='store_true')
    ap.add_argument('--no-browser', action='store_true', help='do not open the app on this computer')
    ARGS = ap.parse_args()
    mimetypes.add_type('application/manifest+json', '.webmanifest')
    mimetypes.add_type('text/javascript', '.js')
    srv = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    ip = lan_ip()
    print('Panel Forge laptop server is running.\n')
    print('  On your phone (same Wi-Fi), open:  http://%s:%d' % (ip, ARGS.port))
    ts = tailscale_ip()
    if ts:
        print('  Away from home (Tailscale):        http://%s:%d' % (ts, ARGS.port))
    print('  On this computer:                  http://localhost:%d\n' % ARGS.port)
    print('  Stable Diffusion: %s  (%s)' % (ARGS.sd, 'found' if reachable(ARGS.sd, '/sdapi/v1/options') else 'not running yet - start it with --api'))
    print('  Ollama:           %s  (%s)' % (ARGS.ollama, 'found' if reachable(ARGS.ollama, '/api/tags') else 'not running yet'))
    print('\nKeep this window open while you use the app. Press Ctrl+C to stop.')
    if not ARGS.no_browser:
        try:
            webbrowser.open('http://localhost:%d' % ARGS.port)
        except Exception:
            pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')


if __name__ == '__main__':
    main()
