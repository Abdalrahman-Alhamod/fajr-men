"""Static server for browser tests. /__hold blocks (delaying the page load event,
so chromium --dump-dom waits for async tests) until /__done is requested."""
import sys, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

done = threading.Event()

class H(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/__hold'):
            done.wait(180)
            self.send_response(200); self.send_header('Content-Type', 'text/javascript'); self.end_headers()
        elif self.path.startswith('/__done'):
            done.set()
            self.send_response(200); self.end_headers()
        else:
            super().do_GET()
    def log_message(self, *a): pass

ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
