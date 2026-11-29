"""Lightweight local web server for Argus frontend and login."""
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
TEMPLATES = ROOT / "templates"
STATIC = ROOT / "static"
FRONTEND = ROOT / "frontend"

VALID_USER = "KAREACM"
VALID_PASS = "Admin123"


class ArgusHandler(SimpleHTTPRequestHandler):
    def _send_redirect(self, location: str, cookie: str | None = None) -> None:
        self.send_response(303)
        self.send_header("Location", location)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()

    def _serve_file(self, path: Path) -> None:
        if not path.is_file():
            self.send_error(404, "File not found")
            return
        ctype = self.guess_type(str(path))
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path).path

        if parsed in ("/", "/login", "/login.html"):
            self._serve_file(TEMPLATES / "login.html")
            return

        if parsed in ("/attendance", "/attendance.html", "/dashboard.html"):
            self._serve_file(TEMPLATES / "attendance.html")
            return

        if parsed == "/logout":
            self._send_redirect("/", "argus_auth=; Path=/; Max-Age=0; SameSite=Strict")
            return

        if parsed.startswith("/static/"):
            rel = parsed.removeprefix("/static/")
            target = (STATIC / rel).resolve()
            if STATIC.resolve() in target.parents or target == STATIC.resolve():
                self._serve_file(target)
                return

        if parsed.startswith("/frontend/"):
            rel = parsed.removeprefix("/frontend/")
        else:
            rel = parsed.lstrip("/")

        target = (FRONTEND / rel).resolve()
        if FRONTEND.resolve() in target.parents:
            self._serve_file(target)
            return

        self.send_error(404, "Not found")

    def do_POST(self) -> None:
        parsed = urlparse(self.path).path

        if parsed == "/api/auth/login":
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length).decode("utf-8", errors="replace")
            fields = parse_qs(body)
            username = fields.get("username", [""])[0].strip()
            password = fields.get("password", [""])[0]

            if username == VALID_USER and password == VALID_PASS:
                self._send_redirect(
                    "/attendance",
                    "argus_auth=1; Path=/; SameSite=Strict",
                )
            else:
                self._send_redirect("/?error=1")
            return

        if parsed == "/api/auth/logout":
            self._send_redirect("/", "argus_auth=; Path=/; Max-Age=0; SameSite=Strict")
            return

        self.send_error(404, "Not found")


def main() -> None:
    host, port = "127.0.0.1", 8000
    server = HTTPServer((host, port), ArgusHandler)
    print(f"Argus server running at http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
