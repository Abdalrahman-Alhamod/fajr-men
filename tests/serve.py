"""Static server for browser tests. /__hold blocks (delaying the page load event,
so chromium --dump-dom waits for async tests) until /__done is requested.
/__parent/v1/parent/<pid> plays the sync server's public parent route for parent.html tests: PUT stores a body,
GET answers it (or 404 not_found)."""
import sys, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

done = threading.Event()
parents = {}

class H(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/__hold'):
            done.wait(180)
            self.send_response(200); self.send_header('Content-Type', 'text/javascript'); self.end_headers()
        elif self.path.startswith('/__parent/'):
            body = parents.get(self.path.split('?')[0])
            self.send_response(200 if body else 404)
            self.send_header('Content-Type', 'application/json'); self.send_header('Cache-Control', 'no-store'); self.end_headers()
            self.wfile.write(body or b'{"error":"not_found"}')
        elif self.path.startswith('/__done'):
            done.set()
            self.send_response(200); self.end_headers()
        else:
            super().do_GET()
    def do_PUT(self):
        if not self.path.startswith('/__parent/'):
            self.send_response(404); self.end_headers(); return
        parents[self.path.split('?')[0]] = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.send_response(204); self.end_headers()
    def log_message(self, *a): pass

ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
