"""Loopback-only, read-only Don’t Forget release, tray-state and history bridge."""

from dataclasses import dataclass
from datetime import datetime, timezone
import argparse
from http.client import HTTPSConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import socket
from socketserver import TCPServer
import stat
import sys
import time
from urllib.parse import urlsplit


MIME_TYPES = {
    ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
    ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
    ".otf": "font/otf",
}
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
UPSTREAM_URL = re.compile(
    rf"https://(?:{LABEL}\.firebaseio\.com|"
    rf"{LABEL}\.{LABEL}\.firebasedatabase\.app)/tray_state\.json", re.ASCII
)


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def _strict_json(body):
    value = json.loads(body.decode("utf-8"), object_pairs_hook=_unique_object)
    # Reject NaN/Infinity and overflowing JSON numbers, including nested values.
    json.dumps(value, allow_nan=False)
    return value


class ConfigError(ValueError):
    """Invalid operator configuration (messages contain no supplied values)."""


MAX_UPSTREAM_BYTES = 256 * 1024


@dataclass(frozen=True)
class UpstreamResponse:
    status: int
    headers: dict
    body: bytes


class InvalidUpstream(ValueError):
    """The upstream did not return an acceptable response."""


def _checked_headers(status, raw_headers):
    try:
        headers = {}
        for name, value in raw_headers:
            name = name.lower()
            if name in ("content-type", "content-length", "content-encoding", "transfer-encoding"):
                if name in headers:
                    raise ValueError
                headers[name] = value
        if status != 200:
            raise ValueError
        content_type = headers.get("content-type", "").strip()
        if not re.fullmatch(r'application/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?',
                            content_type, re.IGNORECASE):
            raise ValueError
        if headers.get("content-encoding", "identity").lower() != "identity":
            raise ValueError
        length = headers.get("content-length")
        if length is not None and (not re.fullmatch(r"[0-9]+", length)
                                   or int(length) > MAX_UPSTREAM_BYTES):
            raise ValueError
        transfer = headers.get("transfer-encoding")
        if transfer is not None and (transfer.lower() != "chunked" or length is not None):
            raise ValueError
        return headers
    except (ValueError, TypeError, AttributeError):
        raise InvalidUpstream from None


def _validated_body(response):
    try:
        headers = _checked_headers(response.status, response.headers.items())
        body = response.body
        if not isinstance(body, bytes) or len(body) > MAX_UPSTREAM_BYTES:
            raise ValueError
        length = headers.get("content-length")
        if length is not None and (not re.fullmatch(r"[0-9]+", length) or int(length) != len(body)):
            raise ValueError
        value = _strict_json(body)
        if value is not None and not isinstance(value, dict):
            raise ValueError
        return body
    except (ValueError, TypeError, AttributeError, RecursionError):
        raise InvalidUpstream from None


def _history_body(response):
    """Project validated event rows; a malformed row invalidates the response."""
    values = _strict_json(_validated_body(response))
    if values is None:
        values = {}
    events = []
    for key, value in values.items():
        if not re.fullmatch(r"[-A-Za-z0-9_]{1,128}", key) or not isinstance(value, dict):
            raise InvalidUpstream
        item, status, timestamp = value.get("item"), value.get("status"), value.get("timestamp")
        if (item not in ("room_key", "keychain", "wallet", "phone")
                or status not in ("present", "missing")
                or not isinstance(timestamp, str)
                or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} \+07:00",
                                    timestamp)):
            raise InvalidUpstream
        try:
            datetime.strptime(timestamp, "%Y-%m-%d %H:%M:%S %z")
        except ValueError:
            raise InvalidUpstream from None
        events.append({"id": key, "item": item, "status": status, "timestamp": timestamp})
    events.sort(key=lambda event: (event["timestamp"], event["id"]), reverse=True)
    return json.dumps({"events": events[:35]}, separators=(",", ":")).encode("utf-8")


class FirebaseUpstream:
    """Fixed TLS GETs; no redirects, proxies or downstream request context."""
    def __init__(self, config, *, connection_factory=None, monotonic=time.monotonic):
        self.host = urlsplit(config.upstream_url).hostname
        self.timeout = config.timeout_seconds
        self.address_family = config.upstream_address_family
        self.connection_factory = connection_factory
        self.monotonic = monotonic

    def fetch(self):
        return self._fetch("/tray_state.json")

    def fetch_history(self):
        return self._fetch("/events.json?orderBy=%22%24key%22&limitToLast=35")

    def _fetch(self, path):
        deadline = self.monotonic() + self.timeout

        def remaining():
            value = deadline - self.monotonic()
            if value <= 0:
                raise TimeoutError
            return value

        def connect_ipv4(address, timeout, source_address):
            error = OSError("No IPv4 upstream addresses")
            for family, socktype, proto, _, target in socket.getaddrinfo(
                    address[0], address[1], socket.AF_INET, socket.SOCK_STREAM):
                if family != socket.AF_INET:
                    continue
                sock = None
                try:
                    sock = socket.socket(family, socktype, proto)
                    sock.settimeout(remaining())
                    if source_address:
                        sock.bind(source_address)
                    sock.connect(target)
                    sock.settimeout(remaining())  # TLS shares the same deadline.
                    return sock
                except OSError as exc:
                    if sock is not None:
                        sock.close()
                    error = exc
            raise error

        factory = HTTPSConnection if self.connection_factory is None else self.connection_factory
        connection = factory(self.host, timeout=self.timeout)
        response = None
        try:
            if self.connection_factory is None and self.address_family == "ipv4":
                # Change only this connection's TCP dialer; stdlib TLS still
                # verifies the original hostname and sends it as SNI.
                connection._create_connection = connect_ipv4
            connection.connect()  # HTTPSConnection verifies certificates by default.
            sock = connection.sock
            sock.settimeout(remaining())
            connection.request("GET", path, headers={
                "Accept": "application/json", "Accept-Encoding": "identity",
                "Cache-Control": "no-cache", "Connection": "close"})
            sock.settimeout(remaining())
            response = connection.getresponse()
            headers = _checked_headers(response.status, response.getheaders())
            body = bytearray()
            while not response.isclosed():
                sock.settimeout(remaining())
                part = response.read1(min(65536, MAX_UPSTREAM_BYTES + 1 - len(body)))
                if not part:
                    break
                body.extend(part)
                if len(body) > MAX_UPSTREAM_BYTES:
                    raise InvalidUpstream
            remaining()
            return UpstreamResponse(response.status, headers, bytes(body))
        finally:
            if response is not None:
                response.close()
            connection.close()


@dataclass(frozen=True)
class Config:
    release_dir: Path
    upstream_url: str
    assets: tuple
    host: str = "127.0.0.1"
    port: int = 8766
    timeout_seconds: float = 3
    upstream_address_family: str = "auto"

    def __post_init__(self):
        try:
            address = ipaddress.ip_address(self.host)
            if not address.is_loopback or str(address) != self.host:
                raise ValueError
            if type(self.port) is not int or not 0 <= self.port <= 65535:
                raise ValueError
            if (type(self.timeout_seconds) not in (float, int)
                    or not math.isfinite(self.timeout_seconds)
                    or not 0 < self.timeout_seconds <= 30):
                raise ValueError
            if self.upstream_address_family not in ("auto", "ipv4"):
                raise ValueError
            if not isinstance(self.upstream_url, str) or not UPSTREAM_URL.fullmatch(self.upstream_url):
                raise ValueError
            if not isinstance(self.assets, (tuple, list)):
                raise ValueError
            for name in self.assets:
                if (not isinstance(name, str)
                        or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,199}", name)
                        or Path(name).suffix not in MIME_TYPES):
                    raise ValueError
            if len(set(self.assets)) != len(self.assets):
                raise ValueError
            if not isinstance(self.release_dir, (str, Path)) or "\0" in str(self.release_dir):
                raise ValueError
            object.__setattr__(self, "release_dir", Path(self.release_dir).absolute())
            object.__setattr__(self, "assets", tuple(self.assets))
        except (ValueError, TypeError):
            raise ConfigError("Invalid operator configuration") from None

    @classmethod
    def load(cls, path):
        try:
            path = Path(path).absolute()
            with path.open("rb") as source:
                body = source.read(65537)
            if len(body) > 65536:
                raise ValueError
            values = _strict_json(body)
            values["release_dir"] = path.parent / values["release_dir"]
            return cls(**values)
        except (OSError, ValueError, TypeError, KeyError, RecursionError):
            raise ConfigError("Invalid operator configuration") from None


CSP = ("default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; "
       "img-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; "
       "frame-ancestors 'none'; form-action 'none'")


def _release_pages(config):
    def read_file(directory, name):
        descriptor = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        with os.fdopen(descriptor, "rb") as source:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                raise ValueError
            body = source.read(16 * 1024 * 1024 + 1)
            if len(body) > 16 * 1024 * 1024:
                raise ValueError
            return body

    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    try:
        root = os.open(config.release_dir, flags)
        try:
            pages = {"/pi.html": ("text/html; charset=utf-8", read_file(root, "pi.html"))}
            if config.assets:
                assets = os.open("assets", flags, dir_fd=root)
                try:
                    for name in config.assets:
                        pages["/assets/" + name] = (MIME_TYPES[Path(name).suffix], read_file(assets, name))
                finally:
                    os.close(assets)
        finally:
            os.close(root)
    except (OSError, ValueError):
        raise ConfigError("Invalid release files") from None
    pages["/"] = pages["/pi.html"]
    pages["/pi-config.json"] = ("application/json; charset=utf-8",
                                 b'{"endpoint":"/tray_state.json"}')
    return pages


def make_handler(config, *, upstream=None, clock=None):
    """Build the HTTP handler with an immutable release and injected I/O."""
    pages = _release_pages(config)
    upstream = upstream if upstream is not None else FirebaseUpstream(config)
    clock = clock or (lambda: datetime.now(timezone.utc))

    class Handler(BaseHTTPRequestHandler):
        server_version = "PiBridge"
        sys_version = ""

        def log_message(self, format, *args):
            pass

        def send_error(self, code, message=None, explain=None):
            # Base class errors can echo the request target/method; replace them.
            # Older Python retains HTTP/0.9 on parse errors, suppressing framing.
            if self.request_version == "HTTP/0.9":
                self.request_version = self.protocol_version
            self.reply(code, b'{"error":"bad_request"}')

        def parse_request(self):
            if not super().parse_request():
                return False
            # BaseHTTPRequestHandler normalizes leading //; retain exact target.
            self.path = self.requestline.split()[1]
            if self.command not in ("GET", "HEAD"):
                self.reply(405, b'{"error":"method_not_allowed"}', extra=(("Allow", "GET, HEAD"),))
                return False
            for name in ("Host", "Origin", "Sec-Fetch-Site", "Content-Length"):
                if len(self.headers.get_all(name, [])) > 1:
                    self.reply(400, b'{"error":"bad_request"}')
                    return False
            if "Host" not in self.headers:
                self.reply(400, b'{"error":"bad_request"}')
                return False
            host, port = self.server.server_address[:2]
            host = "[" + host + "]" if ":" in host else host
            authority = host if port == 80 else f"{host}:{port}"
            if (self.headers["Host"] != authority
                    or ("Origin" in self.headers and self.headers["Origin"] != "http://" + authority)
                    or ("Sec-Fetch-Site" in self.headers
                        and self.headers["Sec-Fetch-Site"] not in ("same-origin", "none"))):
                self.reply(403, b'{"error":"forbidden"}')
                return False
            if "Expect" in self.headers:
                self.reply(417, b'{"error":"expectation_failed"}')
                return False
            if ("Transfer-Encoding" in self.headers
                    or self.headers.get("Content-Length", "0") != "0"):
                self.reply(400, b'{"error":"bad_request"}')
                return False
            return True

        def reply(self, status, body, content_type="application/json; charset=utf-8", extra=()):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Connection", "close")
            for key, value in extra:
                self.send_header(key, value)
            self.end_headers()
            self.close_connection = True
            if self.command != "HEAD":
                self.wfile.write(body)

        def do_GET(self):
            if self.path == "/tray_state.json":
                try:
                    body = _validated_body(upstream.fetch())
                except InvalidUpstream:
                    self.reply(502, b'{"error":"invalid_upstream"}')
                except TimeoutError:
                    self.reply(504, b'{"error":"upstream_timeout"}')
                except Exception:
                    self.reply(502, b'{"error":"upstream_unavailable"}')
                else:
                    fetched_at = clock().astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                    self.reply(200, body, extra=(("X-Pi-Bridge-Fetched-At", fetched_at),
                                                 ("X-Pi-Bridge-Source-Freshness", "unknown")))
                return
            if self.path == "/tray_history.json":
                try:
                    body = _history_body(upstream.fetch_history())
                except InvalidUpstream:
                    self.reply(502, b'{"error":"invalid_upstream"}')
                except TimeoutError:
                    self.reply(504, b'{"error":"upstream_timeout"}')
                except Exception:
                    self.reply(502, b'{"error":"upstream_unavailable"}')
                else:
                    self.reply(200, body)
                return
            page = pages.get(self.path)
            if page is None:
                self.reply(404, b'{"error":"not_found"}')
            else:
                self.reply(200, page[1], page[0])

        do_HEAD = do_GET

    return Handler


def make_server(config, **kwargs):
    """Create a local listener without hostname resolution."""
    handler = make_handler(config, **kwargs)

    class LocalServer(HTTPServer):
        address_family = socket.AF_INET6 if ":" in config.host else socket.AF_INET

        def server_bind(self):
            TCPServer.server_bind(self)
            self.server_name = config.host
            self.server_port = self.server_address[1]

        def get_request(self):
            connection, address = super().get_request()
            connection.settimeout(5)
            return connection, address

        def handle_error(self, request, client_address):
            # Never log request content or exception text from a handler.
            pass

    return LocalServer((config.host, config.port), handler)


def main(argv=None, *, server_factory=make_server):
    class Parser(argparse.ArgumentParser):
        def error(self, message):
            self.exit(2, "pi-bridge: invalid arguments\n")

    parser = Parser(description="Serve an approved Don’t Forget release on loopback.",
                    allow_abbrev=False)
    parser.add_argument("--config", required=True, metavar="FILE", help="operator JSON configuration")
    try:
        arguments = parser.parse_args(argv)
    except SystemExit as result:
        return result.code
    try:
        config = Config.load(arguments.config)
        with server_factory(config) as server:
            print("pi-bridge: started on configured loopback", file=sys.stderr)
            server.serve_forever()
    except KeyboardInterrupt:
        print("pi-bridge: stopped", file=sys.stderr)
        return 0
    except ConfigError:
        print("pi-bridge: invalid configuration or release", file=sys.stderr)
        return 2
    except Exception:
        print("pi-bridge: unable to run service", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
