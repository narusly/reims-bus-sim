"""Serveur local du jeu (sans cache, pour toujours charger la derniere version des fichiers).

Usage : python tools/serve.py [port] [--quiet]
"""
import functools
import http.server
import os
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "--quiet" in sys.argv and "/__" not in self.path:
            return
        super().log_message(fmt, *args)


if __name__ == "__main__":
    port = next((int(a) for a in sys.argv[1:] if a.isdigit()), 8765)
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "game")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=root))
    print(f"Reims Bus Simulator : http://localhost:{port}", flush=True)
    server.serve_forever()
