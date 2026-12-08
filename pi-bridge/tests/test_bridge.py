import json
import http.client
import io
import socket
from socket import create_connection as stdlib_create_connection
import ssl
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from dataclasses import replace
from datetime import datetime, timezone
from contextlib import ExitStack, redirect_stderr, redirect_stdout

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bridge import (Config, ConfigError, FirebaseUpstream, InvalidUpstream,
                    UpstreamResponse, main, make_handler, make_server)


PUBLIC_URL = "https://fixture-default-rtdb.asia-southeast1.firebasedatabase.app/tray_state.json"


def setUpModule():
    # A future test must not accidentally resolve or connect to any real host.
    for name in ("socket.socket", "socket.create_connection", "socket.getaddrinfo", "socket.getfqdn"):
        guard = patch(name, side_effect=AssertionError("Real network I/O disabled in tests"))
        guard.start()
        unittest.addModuleCleanup(guard.stop)


class ConfigTests(unittest.TestCase):
    def config(self, **overrides):
        values = dict(release_dir=Path("/fixture"), upstream_url=PUBLIC_URL,
                      assets=("index-A1.js",))
        values.update(overrides)
        return Config(**values)

    def test_operator_config_defaults_and_fixed_public_endpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "operator.json"
            path.write_text(json.dumps({
                "release_dir": "release",
                "upstream_url": PUBLIC_URL,
                "assets": ["index-A1.js", "index-B2.css"],
            }), encoding="utf-8")
            config = Config.load(path)
            self.assertEqual(config.host, "127.0.0.1")
            self.assertEqual(config.port, 8766)
            self.assertEqual(config.timeout_seconds, 3)
            self.assertEqual(config.release_dir, Path(directory) / "release")
            self.assertEqual(config.upstream_url, PUBLIC_URL)

    def test_only_literal_loopback_and_bounded_settings_are_accepted(self):
        for host in ("127.0.0.1", "127.0.0.2", "::1"):
            self.assertEqual(self.config(host=host).host, host)
        for values in ({"host": "0.0.0.0"}, {"host": "localhost"},
                       {"host": "::"}, {"host": "192.0.2.1"},
                       {"port": -1}, {"port": 65536}, {"port": True},
                       {"timeout_seconds": 0}, {"timeout_seconds": float("nan")},
                       {"timeout_seconds": float("inf")}, {"timeout_seconds": True},
                       {"timeout_seconds": 31}):
            with self.subTest(values=values), self.assertRaises(ConfigError):
                self.config(**values)

    def test_upstream_address_family_is_optional_auto_or_ipv4(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "operator.json"
            values = {"release_dir": "release", "upstream_url": PUBLIC_URL, "assets": []}
            path.write_text(json.dumps(values), encoding="utf-8")
            self.assertEqual(Config.load(path).upstream_address_family, "auto")
            for family in ("auto", "ipv4"):
                with self.subTest(family=family):
                    values["upstream_address_family"] = family
                    path.write_text(json.dumps(values), encoding="utf-8")
                    self.assertEqual(Config.load(path).upstream_address_family, family)
            for family in ("ipv6", "IPv4", "", None, True, 4, [], {}):
                with self.subTest(family=family), self.assertRaises(ConfigError) as error:
                    self.config(upstream_address_family=family)
                self.assertEqual(str(error.exception), "Invalid operator configuration")

    def test_url_is_exact_uncredentialed_firebase_tray_path(self):
        for url in (PUBLIC_URL, "https://fixture.firebaseio.com/tray_state.json"):
            self.assertEqual(self.config(upstream_url=url).upstream_url, url)
        for url in ("http://fixture.firebaseio.com/tray_state.json",
                    "https://fixture.firebaseio.com/other.json",
                    "https://fixture.firebaseio.com/tray_history.json",
                    "https://fixture.firebaseio.com/events.json?orderBy=%22%24key%22&limitToLast=35",
                    "https://fixture.firebaseio.com/tray_state.json/",
                    "https://fixture.firebaseio.com/tray_state.json?",
                    "https://fixture.firebaseio.com/tray_state.json#",
                    "https://fixture.firebaseio.com:443/tray_state.json",
                    "https://user@fixture.firebaseio.com/tray_state.json",
                    "https://fixture.example/tray_state.json",
                    "https://firebaseio.com/tray_state.json",
                    "https://fixture.firebasedatabase.app/tray_state.json",
                    "https://a.b.firebaseio.com/tray_state.json",
                    "https://a.b.c.firebasedatabase.app/tray_state.json",
                    " https://fixture.firebaseio.com/tray_state.json",
                    "https://fixture.firebaseio.com/tray_state.json\n"):
            with self.subTest(url=url), self.assertRaises(ConfigError):
                self.config(upstream_url=url)

    def test_history_cannot_add_operator_config_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "operator.json"
            base = {"release_dir": "release", "upstream_url": PUBLIC_URL, "assets": []}
            for name, value in (("history_upstream_url", PUBLIC_URL), ("history_limit", 1),
                                ("history_endpoint", "/events.json")):
                with self.subTest(name=name), self.assertRaises(ConfigError):
                    path.write_text(json.dumps(dict(base, **{name: value})), encoding="utf-8")
                    Config.load(path)

    def test_asset_allowlist_contains_only_supported_build_basenames(self):
        for assets in (("nested/app.js",), ("app.js.map",), (".hidden.js",),
                       ("index.html",), ("config.json",), ("app.js", "app.js"),
                       "app.js", (42,)):
            with self.subTest(assets=assets), self.assertRaises(ConfigError):
                self.config(assets=assets)

    def test_bad_config_never_echoes_file_contents(self):
        bad_values = ('{"private_marker":"keep-private"}',
                      '{"upstream_url":"keep-private",}',
                      '{"host":"a","host":"keep-private"}', "[]")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "operator.json"
            for value in bad_values:
                path.write_text(value, encoding="utf-8")
                with self.subTest(value=value), self.assertRaises(ConfigError) as error:
                    Config.load(path)
                self.assertNotIn("keep-private", str(error.exception))


class HTTPTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.release = Path(directory.name) / "release"
        (self.release / "assets").mkdir(parents=True)
        self.html = (b'<!doctype html><div id="root"></div>'
                     b'<link rel="stylesheet" href="/assets/index-A1.css">'
                     b'<script type="module" src="/assets/index-A1.js"></script>')
        (self.release / "pi.html").write_bytes(self.html)
        self.module = b'import {createRoot} from "./vendor-B2.mjs"; createRoot(document.getElementById("root"));'
        self.files = {"index-A1.js": self.module, "index-A1.css": b"body { color: #123; }",
                      "vendor-B2.mjs": b"export const createRoot = () => {};",
                      "hero-C3.png": b"fixture-image"}
        for name, body in self.files.items():
            (self.release / "assets" / name).write_bytes(body)
        self.config = Config(release_dir=self.release, upstream_url=PUBLIC_URL,
                             assets=tuple(self.files))

    def start(self, **kwargs):
        kwargs.setdefault("upstream", ScriptedUpstream())
        self.handler = make_handler(self.config, **kwargs)
        self.server = SimpleNamespace(server_address=(self.config.host, self.config.port))

    def request(self, path="/", method="GET", headers=None, body=None):
        fields = {"Host": "127.0.0.1:8766"}
        fields.update(headers or {})
        request = f"{method} {path} HTTP/1.1\r\n"
        request += "".join(f"{key}: {value}\r\n" for key, value in fields.items())
        return self.raw_request(request.encode("ascii") + b"\r\n" + (body or b""), method)

    def raw_request(self, raw, method="GET"):
        connection = MemoryConnection(raw)
        self.handler(connection, ("127.0.0.1", 50000), self.server)
        response = http.client.HTTPResponse(MemoryConnection(connection.sent.getvalue()), method=method)
        response.begin()
        return response.status, dict(response.getheaders()), response.read()

    def test_exact_pages_public_config_and_module_assets(self):
        self.start()
        for path in ("/", "/pi.html"):
            status, headers, body = self.request(path)
            self.assertEqual((status, body), (200, self.html))
            self.assertEqual(headers["Content-Type"], "text/html; charset=utf-8")
        status, headers, body = self.request("/pi-config.json")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"endpoint": "/tray_state.json"})
        self.assertNotIn(PUBLIC_URL.encode(), body)
        for name, expected in self.files.items():
            status, headers, body = self.request("/assets/" + name)
            self.assertEqual((status, body), (200, expected))
            if name.endswith((".js", ".mjs")):
                self.assertEqual(headers["Content-Type"], "text/javascript; charset=utf-8")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertIn("script-src 'self'", headers["Content-Security-Policy"])
            self.assertIn("connect-src 'self'", headers["Content-Security-Policy"])
            self.assertNotIn("unsafe-", headers["Content-Security-Policy"])
            self.assertNotIn("Access-Control-Allow-Origin", headers)
        status, headers, body = self.request("/assets/index-A1.js", method="HEAD")
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(int(headers["Content-Length"]), len(self.module))

    def test_routes_are_exact_and_unlisted_disk_files_stay_private(self):
        (self.release / "assets" / "unlisted.js").write_text("private_marker")
        (self.release / "pi-config.json").write_text('{"private_marker":true}')
        self.start()
        for path in ("/missing", "/assets", "/assets/", "/assets/unlisted.js",
                     "/assets/nested/index-A1.js", "/assets/index-A1.js.map",
                     "/pi.html/", "/pi.html?unused=1", "/?unused=1",
                     "/tray_state.json?unused=1", "/%70i.html", "//pi.html",
                     "/pi-config.json#extra"):
            with self.subTest(path=path):
                status, headers, body = self.request(path)
                self.assertEqual(status, 404)
                self.assertEqual(json.loads(body), {"error": "not_found"})

    def test_write_and_other_methods_fail_closed(self):
        self.start()
        for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT", "OTHER"):
            with self.subTest(method=method):
                status, headers, body = self.request("/tray_state.json", method,
                                                      {"Content-Length": "7"}, b"fixture")
                self.assertEqual(status, 405)
                self.assertEqual(headers["Allow"], "GET, HEAD")
                self.assertEqual(json.loads(body), {"error": "method_not_allowed"})

    def test_requests_must_use_local_authority_and_same_origin(self):
        self.start()
        for headers, expected in (({"Host": "fixture.example"}, 403),
                                  ({"Origin": "https://fixture.example"}, 403),
                                  ({"Origin": "null"}, 403),
                                  ({"Sec-Fetch-Site": "cross-site"}, 403),
                                  ({"Sec-Fetch-Site": "same-site"}, 403),
                                  ({"Content-Length": "1"}, 400),
                                  ({"Transfer-Encoding": "chunked"}, 400),
                                  ({"Expect": "100-continue"}, 417)):
            with self.subTest(headers=headers):
                status, _, body = self.request(headers=headers)
                self.assertEqual(status, expected)
                self.assertNotIn(b"fixture.example", body)
        for headers in ({"Origin": "http://127.0.0.1:8766"},
                        {"Sec-Fetch-Site": "same-origin"}, {"Sec-Fetch-Site": "none"}):
            self.assertEqual(self.request(headers=headers)[0], 200)
        for raw in (b"GET / HTTP/1.1\r\n\r\n",
                    b"GET / HTTP/1.1\r\nHost: 127.0.0.1:8766\r\nHost: fixture.example\r\n\r\n"):
            self.assertEqual(self.raw_request(raw)[0], 400)

    def test_release_symlinks_and_nonregular_files_fail_at_startup(self):
        outside = self.release.parent / "outside"
        outside.mkdir()
        (outside / "index-A1.js").write_text("private_marker")
        (outside / "pi.html").write_text("private_marker")
        for target, link in ((self.release / "pi.html", outside / "pi.html"),
                             (self.release / "assets" / "index-A1.js", outside / "index-A1.js")):
            original = target.read_bytes()
            target.unlink()
            target.symlink_to(link)
            with self.subTest(target=target.name), self.assertRaises(ConfigError):
                self.start()
            target.unlink()
            target.write_bytes(original)
        (self.release / "assets").rename(self.release / "original-assets")
        (self.release / "assets").symlink_to(outside, target_is_directory=True)
        with self.assertRaises(ConfigError):
            self.start()
        (self.release / "assets").unlink()
        (self.release / "original-assets").rename(self.release / "assets")
        root_link = self.release.parent / "linked-release"
        root_link.symlink_to(self.release, target_is_directory=True)
        with self.assertRaises(ConfigError):
            make_handler(replace(self.config, release_dir=root_link))
        (self.release / "pi.html").unlink()
        (self.release / "pi.html").mkdir()
        with self.assertRaises(ConfigError):
            self.start()

    def test_running_release_is_an_immutable_snapshot(self):
        self.start()
        (self.release / "pi.html").write_text("replacement")
        (self.release / "assets" / "index-A1.js").unlink()
        self.assertEqual(self.request("/")[2], self.html)
        self.assertEqual(self.request("/assets/index-A1.js")[2], self.module)

    def test_fetch_time_is_separate_from_unverified_source_freshness(self):
        source = b'{ "slots": {"keys": {"present": true}}, "sent_ms": 1, "updated_at": "old" }'
        upstream = ScriptedUpstream(UpstreamResponse(200, {"Content-Type": "application/json"}, source),
                                    UpstreamResponse(200, {"Content-Type": "application/json"}, b"null"))
        self.start(upstream=upstream, clock=lambda: datetime(2026, 12, 8, tzinfo=timezone.utc))
        status, headers, body = self.request("/tray_state.json", headers={
            "Authorization": "fixture-private", "Cookie": "fixture-private",
            "If-None-Match": "fixture-private", "Range": "bytes=0-5"})
        self.assertEqual((status, body), (200, source))
        self.assertEqual(headers["X-Pi-Bridge-Fetched-At"], "2026-12-08T00:00:00Z")
        self.assertEqual(headers["X-Pi-Bridge-Source-Freshness"], "unknown")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(self.request("/tray_state.json")[2], b"null")
        self.assertEqual(upstream.calls, 2)

    def test_upstream_failures_are_explicit_sanitized_and_never_serve_last_good(self):
        upstream = ScriptedUpstream(
            UpstreamResponse(200, {"Content-Type": "application/json"}, b'{"sent_ms":1}'),
            TimeoutError(PUBLIC_URL + " fixture-private"),
            OSError(PUBLIC_URL + " fixture-private"),
            RuntimeError(PUBLIC_URL + " fixture-private"))
        self.start(upstream=upstream)
        self.assertEqual(self.request("/tray_state.json")[0], 200)
        for status, code in ((504, "upstream_timeout"), (502, "upstream_unavailable"),
                             (502, "upstream_unavailable")):
            actual, headers, body = self.request("/tray_state.json")
            self.assertEqual((actual, json.loads(body)), (status, {"error": code}))
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertNotIn("X-Pi-Bridge-Fetched-At", headers)
            self.assertNotIn(b"fixture-private", body)
            self.assertNotIn(PUBLIC_URL.encode(), body)

    def test_upstream_status_content_type_encoding_size_and_json_are_validated(self):
        responses = [UpstreamResponse(code, {"Content-Type": "application/json"}, b"{}")
                     for code in (204, 206, 301, 302, 304, 307, 308, 401, 403, 404, 429, 500)]
        responses += [UpstreamResponse(200, headers, body) for headers, body in (
            ({}, b"{}"), ({"Content-Type": "text/html"}, b"{}"),
            ({"Content-Type": "application/json; charset=latin-1"}, b"{}"),
            ({"Content-Type": "application/json", "Content-Encoding": "gzip"}, b"{}"),
            ({"Content-Type": "application/json", "Content-Length": "3"}, b"{}"),
            ({"Content-Type": "application/json", "Content-Length": "invalid"}, b"{}"),
            ({"Content-Type": "application/json"}, b" " * (256 * 1024 + 1)),
        )]
        responses += [UpstreamResponse(200, {"Content-Type": "application/json"}, body)
                      for body in (b"", b"broken", b"[]", b"1", b'"string"', b"true", b"\xff",
                                   b'{"value":NaN}', b'{"value":Infinity}', b'{"value":1e999}',
                                   b'{"value":1,"value":2}', b"{" * 2000)]
        self.start(upstream=ScriptedUpstream(*responses))
        for index in range(len(responses)):
            with self.subTest(response=index):
                status, _, body = self.request("/tray_state.json")
                self.assertEqual(status, 502)
                self.assertEqual(json.loads(body), {"error": "invalid_upstream"})

    def test_valid_utf8_json_limit_and_head(self):
        body = b'{"label":"' + "ถาด".encode() + b'","slots":{}}'
        padded = b"{}" + b" " * (256 * 1024 - 2)
        upstream = ScriptedUpstream(*[
            UpstreamResponse(200, {"content-type": "application/json; charset=UTF-8"}, data)
            for data in (body, padded, body)])
        self.start(upstream=upstream)
        self.assertEqual(self.request("/tray_state.json")[2], body)
        self.assertEqual(self.request("/tray_state.json")[2], padded)
        status, headers, response = self.request("/tray_state.json", "HEAD")
        self.assertEqual((status, response), (200, b""))
        self.assertEqual(int(headers["Content-Length"]), len(body))

    def test_listener_binds_only_configured_literal_and_times_out_clients(self):
        for host, family in (("127.0.0.1", socket.AF_INET), ("::1", socket.AF_INET6)):
            listener = ListenerSocket()
            with self.subTest(host=host), patch("socket.socket", return_value=listener) as factory:
                with make_server(replace(self.config, host=host), upstream=ScriptedUpstream()) as server:
                    self.assertEqual(listener.address, (host, 8766))
                    self.assertEqual(factory.call_args.args[0], family)
                    connection, _ = server.get_request()
                    self.assertEqual(connection.timeout, 5)
            self.assertTrue(listener.closed)

    def test_rejections_do_not_fetch_and_errors_do_not_log_request_or_exception_data(self):
        upstream = ScriptedUpstream(OSError(PUBLIC_URL + " fixture-private"))
        output = io.StringIO()
        with redirect_stderr(output), redirect_stdout(output):
            self.start(upstream=upstream)
            self.request("/fixture-private")
            self.request("/tray_state.json", "POST")
            self.request("/tray_state.json", headers={"Origin": "https://fixture.example"})
            for version, expected_status in ((b"HTTP/9.9", 505), (b"HTTP/fixture-private", 400)):
                with self.subTest(version=version):
                    status, headers, body = self.raw_request(b"GET /tray_state.json " + version + b"\r\n\r\n")
                    self.assertEqual(status, expected_status)
                    self.assertEqual(body, b'{"error":"bad_request"}')
                    self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
                    self.assertEqual(int(headers["Content-Length"]), len(body))
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertEqual(headers["Connection"], "close")
            self.assertEqual(upstream.calls, 0)
            self.assertEqual(self.request("/tray_state.json")[0], 502)
        self.assertEqual(output.getvalue(), "")

    def test_handler_and_real_transport_fit_without_network(self):
        connection = HTTPSConnectionFixture(HTTPSResponseFixture(parts=[b"{}"], headers={
            "Content-Type": "application/json", "Content-Length": "2"}))
        self.start(upstream=FirebaseUpstream(self.config, connection_factory=lambda *a, **k: connection))
        self.assertEqual(self.request("/tray_state.json")[::2], (200, b"{}"))
        self.assertTrue(connection.closed)

    def test_history_uses_fixed_same_host_tls_get_and_only_public_fields(self):
        source = json.dumps({
            "z-older": {"device_id": "private-device", "item": "wallet", "label": "private-label",
                        "status": "missing", "timestamp": "2026-12-08 08:00:00 +07:00",
                        "uid": "private-user", "extra": {"private": True}},
            "A-newer_1": {"device_id": "private-device", "item": "room_key", "label": "private-label",
                          "status": "present", "timestamp": "2026-12-08 09:00:00 +07:00",
                          "uid": "private-user"},
        }).encode()
        expected = {"events": [
            {"id": "A-newer_1", "item": "room_key", "status": "present",
             "timestamp": "2026-12-08 09:00:00 +07:00"},
            {"id": "z-older", "item": "wallet", "status": "missing",
             "timestamp": "2026-12-08 08:00:00 +07:00"},
        ]}
        for url in (PUBLIC_URL, "https://fixture.firebaseio.com/tray_state.json"):
            for family in ("auto", "ipv4"):
                with self.subTest(url=url, family=family), SocketTransportFixture() as network:
                    network.on_connect = lambda sock: None
                    network.response_body = source
                    config = replace(self.config, upstream_url=url, upstream_address_family=family)
                    self.start(upstream=FirebaseUpstream(config, monotonic=lambda: network.now))
                    status, headers, body = self.request("/tray_history.json", headers={
                        "Origin": "http://127.0.0.1:8766", "Sec-Fetch-Site": "same-origin",
                        "Authorization": "private-header", "Cookie": "private-cookie"})
                    self.assertEqual((status, json.loads(body)), (200, expected))
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
                    self.assertNotIn("Access-Control-Allow-Origin", headers)
                    host = url.split("/")[2]
                    self.assertEqual(network.lookups, [(host, 443,
                        socket.AF_INET if family == "ipv4" else socket.AF_UNSPEC, socket.SOCK_STREAM)])
                    self.assertEqual(network.tls, [(host, True, ssl.CERT_REQUIRED)])
                    self.assertEqual(bytes(network.sockets[0].sent), (
                        "GET /events.json?orderBy=%22%24key%22&limitToLast=35 HTTP/1.1\r\n"
                        f"Host: {host}\r\nAccept: application/json\r\nAccept-Encoding: identity\r\n"
                        "Cache-Control: no-cache\r\nConnection: close\r\n\r\n").encode())
                    self.assertTrue(all(sock.closed for sock in network.sockets))
                    tray = b'{ "slots": {}, "uid": "tray-bytes-stay-unchanged" }\n'
                    network.response_body = tray
                    self.assertEqual(self.request("/tray_state.json")[::2], (200, tray))
                    self.assertTrue(bytes(network.sockets[1].sent).startswith(
                        b"GET /tray_state.json HTTP/1.1\r\n"))

    def test_history_null_and_empty_object_are_empty_and_head_has_no_body(self):
        with SocketTransportFixture() as network:
            network.on_connect = lambda sock: None
            self.start(upstream=FirebaseUpstream(self.config, monotonic=lambda: network.now))
            for source in (b"null", b"{}"):
                network.response_body = source
                with self.subTest(source=source):
                    status, _, body = self.request("/tray_history.json")
                    self.assertEqual((status, json.loads(body)), (200, {"events": []}))
                    status, headers, head = self.request("/tray_history.json", "HEAD")
                    self.assertEqual((status, head), (200, b""))
                    self.assertEqual(int(headers["Content-Length"]), len(body))
            self.assertEqual(len(network.sockets), 4)
            self.assertTrue(all(bytes(sock.sent).startswith(
                b"GET /events.json?orderBy=%22%24key%22&limitToLast=35 HTTP/1.1\r\n")
                for sock in network.sockets))

    def test_history_is_bounded_to_35_newest_with_stable_id_ties_and_all_items(self):
        items = ("room_key", "keychain", "wallet", "phone")
        source = {f"event-{index:02}": {
            "item": items[index % 4], "status": "present" if index % 2 == 0 else "missing",
            "timestamp": "2026-12-08 09:00:00 +07:00"} for index in range(38)}
        with SocketTransportFixture() as network:
            network.on_connect = lambda sock: None
            network.response_body = json.dumps(source).encode()
            self.start(upstream=FirebaseUpstream(self.config, monotonic=lambda: network.now))
            status, _, body = self.request("/tray_history.json")
            self.assertEqual(status, 200)
            events = json.loads(body)["events"]
            self.assertEqual(len(events), 35)
            self.assertEqual(events[0], {"id": "event-37", "item": "keychain", "status": "missing",
                                        "timestamp": "2026-12-08 09:00:00 +07:00"})
            self.assertEqual(events[-1], {"id": "event-03", "item": "phone", "status": "missing",
                                         "timestamp": "2026-12-08 09:00:00 +07:00"})
            self.assertEqual({event["item"] for event in events}, set(items))
            source["event-00"]["item"] = "private-invalid"
            network.response_body = json.dumps(source).encode()
            self.assertEqual(self.request("/tray_history.json")[::2],
                             (502, b'{"error":"invalid_upstream"}'))

    def test_history_malformed_rows_fail_closed_without_leaks_or_partial_results(self):
        valid = {"item": "phone", "status": "present", "timestamp": "2024-02-29 23:59:59 +07:00"}
        invalid = [{"private-invalid": value} for value in (None, [], "private-value", 1, True)]
        invalid += [{key: valid} for key in (
            "", "a.b", "a/b", "a#b", "a$b", "a[b", "a]b", "a b", "a+b", "%22",
            "ถาด", "a\n", "a\x00", "<private>", "a" * 129, "\ud800")]
        for field, values in (
            ("item", ("keys", "Room_key", "phone ", "private-item", None, True, 1, [], {})),
            ("status", ("Present", "MISSING", "present ", "ready", "private-status", None, True, 1, [], {})),
            ("timestamp", (None, True, 1, [], {}, "", "private-time",
                "2026-02-29 09:00:00 +07:00", "2026-02-30 09:00:00 +07:00",
                "2026-13-01 09:00:00 +07:00", "0000-12-08 09:00:00 +07:00",
                "2026-12-08 24:00:00 +07:00", "2026-12-08 09:60:00 +07:00",
                "2026-12-08 09:00:60 +07:00", "2026-12-8 09:00:00 +07:00",
                "2026-12-08T09:00:00+07:00", "2026-12-08 09:00:00 +00:00",
                "2026-12-08 09:00:00 -07:00", "2026-12-08 09:00:00 +0700",
                "2026-12-08 09:00:00 +07:00\n", "2026-12-08 09:00:00.001 +07:00",
                "２０２６-12-08 09:00:00 +07:00")),
        ):
            invalid += [{"private-invalid": dict(valid, **{field: value})} for value in values]
            invalid.append({"private-invalid": {key: value for key, value in valid.items() if key != field}})
        output = io.StringIO()
        with SocketTransportFixture() as network, redirect_stderr(output), redirect_stdout(output):
            network.on_connect = lambda sock: None
            self.start(upstream=FirebaseUpstream(self.config, monotonic=lambda: network.now))
            # Accept the complete push-safe alphabet at the documented 128-character bound.
            safe_id = "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz" * 2
            network.response_body = json.dumps({safe_id: valid}).encode()
            status, _, body = self.request("/tray_history.json")
            self.assertEqual((status, json.loads(body)), (200, {"events": [dict(valid, id=safe_id)]}))
            for index, value in enumerate(invalid):
                with self.subTest(case=index):
                    network.response_body = json.dumps(dict(value, valid=valid)).encode()
                    status, headers, body = self.request("/tray_history.json")
                    self.assertEqual((status, body), (502, b'{"error":"invalid_upstream"}'))
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertNotIn("X-Pi-Bridge-Fetched-At", headers)
        self.assertEqual(output.getvalue(), "")

    def test_history_rejected_paths_methods_and_origins_never_reach_transport(self):
        with SocketTransportFixture() as network:
            self.start(upstream=FirebaseUpstream(self.config, monotonic=lambda: network.now))
            for path in ("/events.json", "/events.json?orderBy=%22%24key%22&limitToLast=35",
                         "/tray_history.json?", "/tray_history.json?limitToLast=1",
                         "/tray_history.json?url=https://private.example/", "/tray_history.json/",
                         "/tray_history.json#private", "/%74ray_history.json", "//tray_history.json",
                         "/nested/../tray_history.json", "http://127.0.0.1:8766/tray_history.json"):
                with self.subTest(path=path):
                    self.assertEqual(self.request(path)[::2], (404, b'{"error":"not_found"}'))
            for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT", "OTHER", "get"):
                with self.subTest(method=method):
                    status, headers, body = self.request("/tray_history.json", method,
                        {"Content-Length": "7"}, b"private")
                    self.assertEqual((status, body), (405, b'{"error":"method_not_allowed"}'))
                    self.assertEqual(headers["Allow"], "GET, HEAD")
            for headers, expected in (({"Host": "private.example"}, 403),
                                      ({"Origin": "https://private.example"}, 403),
                                      ({"Origin": "null"}, 403),
                                      ({"Sec-Fetch-Site": "cross-site"}, 403),
                                      ({"Sec-Fetch-Site": "same-site"}, 403),
                                      ({"Content-Length": "1"}, 400),
                                      ({"Transfer-Encoding": "chunked"}, 400),
                                      ({"Expect": "100-continue"}, 417)):
                with self.subTest(headers=headers):
                    self.assertEqual(self.request("/tray_history.json", headers=headers)[0], expected)
            for header in (b"Host", b"Origin", b"Sec-Fetch-Site", b"Content-Length"):
                with self.subTest(duplicate=header):
                    raw = (b"GET /tray_history.json HTTP/1.1\r\nHost: 127.0.0.1:8766\r\n"
                           + header + b": private\r\n" + header + b": private\r\n\r\n")
                    self.assertEqual(self.raw_request(raw)[0], 400)
            self.assertEqual(network.lookups, [])
            self.assertEqual(network.sockets, [])
            self.assertEqual(network.tls, [])

    def test_history_denials_bad_metadata_and_bad_json_are_errors_never_empty(self):
        responses = [HTTPSResponseFixture(status=code, parts=[b'{"error":"private-denial"}'])
                     for code in (204, 206, 301, 302, 303, 304, 307, 308, 401, 403, 404, 429, 500)]
        responses += [HTTPSResponseFixture(headers=headers, parts=[b"null"]) for headers in (
            {}, {"Content-Type": "text/html"},
            {"Content-Type": "application/json; charset=latin-1"},
            {"Content-Type": "application/json", "Content-Encoding": "gzip"},
            {"Content-Type": "application/json", "Content-Length": "262145"},
            {"Content-Type": "application/json", "Content-Length": "5"},
            {"Content-Type": "application/json", "Content-Length": "private"},
            {"Content-Type": "application/json", "Transfer-Encoding": "gzip"},
            {"Content-Type": "application/json", "Transfer-Encoding": "chunked", "Content-Length": "4"},
            [("Content-Type", "application/json"), ("content-type", "text/html")],
            [("Content-Type", "application/json"), ("Content-Length", "4"), ("content-length", "4")])]
        responses += [HTTPSResponseFixture(parts=[body]) for body in (
            b"", b"private-invalid", b"[]", b"1", b'"private"', b"true", b"\xff",
            b'{"error":"Permission denied"}', b'{"error":{"message":"private-denial"}}',
            b'{"event":NaN}', b'{"event":Infinity}', b'{"event":1e999}',
            b'{"event":1,"event":2}', b"{" * 2000, b" " * (256 * 1024 + 1))]
        output = io.StringIO()
        with redirect_stderr(output), redirect_stdout(output):
            for index, response in enumerate(responses):
                with self.subTest(case=index):
                    connection = HTTPSConnectionFixture(response)
                    self.start(upstream=FirebaseUpstream(self.config,
                        connection_factory=lambda *a, **k: connection))
                    status, headers, body = self.request("/tray_history.json")
                    self.assertEqual((status, body), (502, b'{"error":"invalid_upstream"}'))
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertNotIn("X-Pi-Bridge-Fetched-At", headers)
                    self.assertTrue(connection.closed)
                    self.assertTrue(response.closed)
                    self.assertLessEqual(response.bytes_read, 256 * 1024 + 1)
        self.assertEqual(output.getvalue(), "")

    def test_history_transport_errors_are_sanitized_and_never_serve_last_good(self):
        for failure, expected in ((TimeoutError("private-timeout"), (504, b'{"error":"upstream_timeout"}')),
                                  (OSError("private-error"), (502, b'{"error":"upstream_unavailable"}')),
                                  (ssl.SSLCertVerificationError("private-tls"),
                                   (502, b'{"error":"upstream_unavailable"}'))):
            with self.subTest(failure=type(failure)), SocketTransportFixture() as network:
                network.on_connect = lambda sock: None
                network.response_body = (b'{"event":{"item":"phone","status":"present",'
                                         b'"timestamp":"2026-12-08 09:00:00 +07:00"}}')
                config = replace(self.config, upstream_address_family="ipv4")
                self.start(upstream=FirebaseUpstream(config, monotonic=lambda: network.now))
                self.assertEqual(self.request("/tray_history.json")[0], 200)
                output = io.StringIO()
                with redirect_stderr(output), redirect_stdout(output):
                    # Exercise the actual HTTPSConnection TLS failure boundary too.
                    with patch("ssl.SSLContext.wrap_socket", side_effect=failure):
                        status, headers, body = self.request("/tray_history.json")
                self.assertEqual((status, body), expected)
                self.assertEqual(output.getvalue(), "")
                self.assertNotIn("X-Pi-Bridge-Fetched-At", headers)
                self.assertTrue(all(sock.closed for sock in network.sockets))
                self.assertFalse(network.sockets[-1].sent)

    def test_history_read_deadline_and_size_boundary_use_existing_transport_limits(self):
        for deadline_exceeded in (False, True):
            with self.subTest(deadline_exceeded=deadline_exceeded):
                now = [0.0]
                source = b"null" + b" " * (256 * 1024 - 4)
                response = HTTPSResponseFixture(parts=[source],
                    on_read=lambda: now.__setitem__(0, 4.0 if deadline_exceeded else 0.1))
                connection = HTTPSConnectionFixture(response)
                self.start(upstream=FirebaseUpstream(self.config,
                    connection_factory=lambda *a, **k: connection, monotonic=lambda: now[0]))
                status, _, body = self.request("/tray_history.json")
                expected = (504, b'{"error":"upstream_timeout"}') if deadline_exceeded else (200, b'{"events":[]}')
                self.assertEqual((status, body), expected)
                self.assertTrue(connection.closed)
                self.assertTrue(response.closed)
                self.assertTrue(all(0 < value <= 3 for value in connection.sock.timeouts))

    def test_history_ipv4_stall_shares_deadline_and_never_falls_back_to_ipv6(self):
        for addresses in ((), ("192.0.2.10", "192.0.2.11")):
            with self.subTest(addresses=addresses), SocketTransportFixture() as network:
                network.ipv4_addresses = addresses

                def stall(sock):
                    network.now += self.config.timeout_seconds
                    raise TimeoutError("private-stall")

                network.on_connect = stall
                config = replace(self.config, upstream_address_family="ipv4")
                self.start(upstream=FirebaseUpstream(config, monotonic=lambda: network.now))
                status, _, body = self.request("/tray_history.json")
                expected = (504, b'{"error":"upstream_timeout"}') if addresses else (
                    502, b'{"error":"upstream_unavailable"}')
                self.assertEqual((status, body), expected)
                self.assertEqual(network.lookups[0][2], socket.AF_INET)
                self.assertEqual(network.attempts, [("192.0.2.10", 443)] if addresses else [])
                self.assertEqual(network.tls, [])
                self.assertTrue(all(sock.closed and not sock.sent for sock in network.sockets))


class CLITests(unittest.TestCase):
    def test_invalid_cli_and_config_have_fixed_quiet_errors(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "operator.json"
            config.write_text('{"private_marker":"fixture-private"}')
            for arguments, expected in ((["--config", str(config)], "invalid configuration or release"),
                                        (["--unknown", "fixture-private"], "invalid arguments")):
                output = io.StringIO()
                with redirect_stderr(output), redirect_stdout(output):
                    status = main(arguments)
                self.assertEqual(status, 2)
                self.assertEqual(output.getvalue(), "pi-bridge: " + expected + "\n")

    def test_startup_shutdown_and_listener_failure_are_sanitized(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "operator.json"
            config.write_text(json.dumps({"release_dir": "release", "upstream_url": PUBLIC_URL, "assets": []}))
            captured = []

            class ServerFixture:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    captured.append("closed")

                def serve_forever(self):
                    raise KeyboardInterrupt

            def factory(settings):
                captured.append(settings.host)
                return ServerFixture()

            output = io.StringIO()
            with redirect_stderr(output), redirect_stdout(output):
                result = main(["--config", str(config)], server_factory=factory)
            self.assertEqual(result, 0)
            self.assertEqual(captured, ["127.0.0.1", "closed"])
            self.assertEqual(output.getvalue(), "pi-bridge: started on configured loopback\npi-bridge: stopped\n")

            def unavailable(settings):
                raise OSError("fixture-private " + PUBLIC_URL)

            output = io.StringIO()
            with redirect_stderr(output), redirect_stdout(output):
                result = main(["--config", str(config)], server_factory=unavailable)
            self.assertEqual(result, 1)
            self.assertEqual(output.getvalue(), "pi-bridge: unable to run service\n")


class TransportTests(unittest.TestCase):
    def config(self):
        return Config(Path("/fixture"), PUBLIC_URL, (), timeout_seconds=1.25)

    def test_ipv4_avoids_ipv6_stall_without_changing_default(self):
        host = "fixture-default-rtdb.asia-southeast1.firebasedatabase.app"
        for timeout in (3, 8, 12):
            for family in (None, "auto", "ipv4"):
                with self.subTest(timeout=timeout, family=family), SocketTransportFixture() as network:
                    config = replace(self.config(), timeout_seconds=timeout)
                    if family is not None:
                        config = replace(config, upstream_address_family=family)
                    upstream = FirebaseUpstream(config, monotonic=lambda: network.now)
                    if family == "ipv4":
                        result = upstream.fetch()
                        self.assertEqual((result.status, result.body), (200, b"{}"))
                        self.assertEqual(network.lookups, [(host, 443, socket.AF_INET, socket.SOCK_STREAM)])
                        self.assertEqual([sock.family for sock in network.sockets], [socket.AF_INET])
                        wire = network.sockets[0]
                        self.assertEqual(wire.address, ("192.0.2.10", 443))
                        self.assertTrue(bytes(wire.sent).startswith(b"GET /tray_state.json HTTP/1.1\r\n"))
                        self.assertIn(b"\r\nHost: " + host.encode() + b"\r\n", wire.sent)
                        self.assertLessEqual(network.tls_timeouts[0], timeout - 0.186)
                    else:
                        with self.assertRaises(TimeoutError):
                            upstream.fetch()
                        self.assertEqual(network.lookups, [(host, 443, 0, socket.SOCK_STREAM)])
                        self.assertEqual([sock.family for sock in network.sockets],
                                         [socket.AF_INET6, socket.AF_INET])
                        self.assertTrue(all(not sock.sent for sock in network.sockets))
                    self.assertEqual(network.tls, [(host, True, ssl.CERT_REQUIRED)])
                    self.assertTrue(all(sock.closed for sock in network.sockets))
                    self.assertTrue(all(0 < value <= timeout
                                        for sock in network.sockets for value in sock.timeouts))

    def test_default_and_auto_still_connect_to_working_ipv6(self):
        for config in (self.config(), replace(self.config(), upstream_address_family="auto")):
            with self.subTest(config=config), SocketTransportFixture() as network:
                network.on_connect = lambda sock: setattr(network, "now", network.now + 0.1)
                result = FirebaseUpstream(config, monotonic=lambda: network.now).fetch()
                self.assertEqual((result.status, result.body), (200, b"{}"))
                self.assertEqual(network.lookups[0][2], socket.AF_UNSPEC)
                self.assertEqual([sock.family for sock in network.sockets], [socket.AF_INET6])
                self.assertTrue(all(sock.closed for sock in network.sockets))

    def test_ipv4_attempts_share_deadline_and_close_failed_sockets(self):
        config = replace(self.config(), upstream_address_family="ipv4")
        for exhausted in (False, True):
            with self.subTest(exhausted=exhausted), SocketTransportFixture() as network:
                network.ipv4_addresses = ("192.0.2.10", "192.0.2.11")

                def connect(sock):
                    if sock.address[0] == "192.0.2.10":
                        network.now += config.timeout_seconds if exhausted else 0.4
                        raise TimeoutError
                    network.now += 0.186

                network.on_connect = connect
                upstream = FirebaseUpstream(config, monotonic=lambda: network.now)
                if exhausted:
                    with self.assertRaises(TimeoutError):
                        upstream.fetch()
                    self.assertEqual(network.attempts, [("192.0.2.10", 443)])
                    self.assertEqual(network.tls, [])
                else:
                    self.assertEqual(upstream.fetch().body, b"{}")
                    self.assertEqual(network.attempts, [("192.0.2.10", 443), ("192.0.2.11", 443)])
                    self.assertAlmostEqual(network.sockets[1].timeouts[0], 0.85)
                    self.assertAlmostEqual(network.tls_timeouts[0], 0.664)
                self.assertTrue(all(sock.closed for sock in network.sockets))
                self.assertTrue(all(0 < value <= 1.25
                                    for sock in network.sockets for value in sock.timeouts))

    def test_ipv4_without_a_records_does_not_fall_back_to_ipv6(self):
        with SocketTransportFixture() as network:
            network.ipv4_addresses = ()
            config = replace(self.config(), upstream_address_family="ipv4")
            with self.assertRaises(OSError):
                FirebaseUpstream(config, monotonic=lambda: network.now).fetch()
            self.assertEqual(network.lookups[0][2], socket.AF_INET)
            self.assertEqual(network.sockets, [])
            self.assertEqual(network.tls, [])

    def test_ipv4_certificate_failure_is_not_retried_or_relaxed(self):
        with SocketTransportFixture() as network:
            network.ipv4_addresses = ("192.0.2.10", "192.0.2.11")
            config = replace(self.config(), upstream_address_family="ipv4")
            with patch("ssl.SSLContext.wrap_socket", side_effect=ssl.SSLCertVerificationError):
                with self.assertRaises(ssl.SSLCertVerificationError):
                    FirebaseUpstream(config, monotonic=lambda: network.now).fetch()
            self.assertEqual(network.attempts, [("192.0.2.10", 443)])
            self.assertTrue(all(sock.closed and not sock.sent for sock in network.sockets))

    def test_transport_sends_only_fixed_https_get_with_explicit_timeout(self):
        for family in ("auto", "ipv4"):
            with self.subTest(family=family):
                response = HTTPSResponseFixture(parts=[b'{"slots":{}}'])
                connection = HTTPSConnectionFixture(response)
                calls = []

                def factory(*args, **kwargs):
                    calls.append((args, kwargs))
                    return connection

                config = replace(self.config(), upstream_address_family=family)
                result = FirebaseUpstream(config, connection_factory=factory).fetch()
                self.assertEqual(result.body, b'{"slots":{}}')
                self.assertEqual(calls, [(("fixture-default-rtdb.asia-southeast1.firebasedatabase.app",),
                                         {"timeout": 1.25})])
                self.assertEqual(connection.request_args, (("GET", "/tray_state.json"), {
                    "headers": {"Accept": "application/json", "Accept-Encoding": "identity",
                                "Cache-Control": "no-cache", "Connection": "close"}}))
                self.assertTrue(connection.closed)
                self.assertTrue(response.closed)
                self.assertTrue(all(0 < value <= 1.25 for value in connection.sock.timeouts))

    def test_redirects_and_bad_metadata_are_rejected_before_reading(self):
        responses = [HTTPSResponseFixture(status=code, headers={"Location": "https://fixture.example/"})
                     for code in (301, 302, 303, 307, 308, 404, 500)]
        responses += [HTTPSResponseFixture(headers=headers) for headers in (
            {"Content-Type": "text/html"},
            {"Content-Type": "application/json", "Content-Length": "262145"},
            {"Content-Type": "application/json", "Content-Encoding": "gzip"},
            {"Content-Type": "application/json", "Transfer-Encoding": "chunked", "Content-Length": "2"},
            [("Content-Type", "application/json"), ("content-type", "text/html")])]
        for response in responses:
            connection = HTTPSConnectionFixture(response)
            with self.subTest(status=response.status, headers=response.headers), self.assertRaises(InvalidUpstream):
                FirebaseUpstream(self.config(), connection_factory=lambda *a, **k: connection).fetch()
            self.assertEqual(response.reads, 0)
            self.assertTrue(connection.closed)

    def test_read_is_bounded_without_content_length(self):
        response = HTTPSResponseFixture(parts=[b" " * 300000])
        connection = HTTPSConnectionFixture(response)
        with self.assertRaises(InvalidUpstream):
            FirebaseUpstream(self.config(), connection_factory=lambda *a, **k: connection).fetch()
        self.assertEqual(response.bytes_read, 262145)
        self.assertTrue(connection.closed)

    def test_socket_timeout_and_total_read_deadline_close_upstream(self):
        response = HTTPSResponseFixture(parts=[TimeoutError("fixture-private")])
        connection = HTTPSConnectionFixture(response)
        with self.assertRaises(TimeoutError):
            FirebaseUpstream(self.config(), connection_factory=lambda *a, **k: connection).fetch()
        self.assertTrue(connection.closed)
        now = [0.0]
        response = HTTPSResponseFixture(parts=[b"{}"], on_read=lambda: now.__setitem__(0, 2.0))
        connection = HTTPSConnectionFixture(response)
        with self.assertRaises(TimeoutError):
            FirebaseUpstream(self.config(), connection_factory=lambda *a, **k: connection,
                             monotonic=lambda: now[0]).fetch()
        self.assertEqual(response.reads, 1)
        self.assertTrue(connection.closed)

    def test_stdlib_response_can_close_socket_on_last_content_length_byte(self):
        # HTTPResponse closes its file when Content-Length is consumed. Model
        # the socket becoming unavailable then, using the real stdlib parser.
        class ClosingBody(io.BytesIO):
            def close(self):
                wire.closed = True
                super().close()

        class Wire:
            closed = False

            def makefile(self, *args):
                return ClosingBody(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                                   b"Content-Length: 2\r\nConnection: close\r\n\r\n{}")

            def settimeout(self, value):
                if self.closed:
                    raise OSError("Socket already closed")

        wire = Wire()
        response = http.client.HTTPResponse(wire)
        response.begin()
        connection = HTTPSConnectionFixture(response)
        connection.sock = wire
        result = FirebaseUpstream(self.config(), connection_factory=lambda *a, **k: connection).fetch()
        self.assertEqual(result.body, b"{}")
        self.assertTrue(wire.closed)


class SocketTransportFixture:
    """Real HTTPSConnection/parser over fixture DNS, TCP and TLS boundaries."""
    def __init__(self):
        self.now = 0.0
        self.lookups, self.sockets, self.tls, self.tls_timeouts = [], [], [], []
        self.attempts = []
        self.ipv4_addresses = ("192.0.2.10",)
        self.on_connect = None
        self.response_body = b"{}"

    def __enter__(self):
        self.patches = ExitStack()
        self.patches.enter_context(patch("socket.create_connection", stdlib_create_connection))
        self.patches.enter_context(patch("socket.getaddrinfo", self.resolve))
        self.patches.enter_context(patch("socket.socket", self.socket))
        network = self

        def wrap_socket(context, sock, *, server_hostname):
            network.tls.append((server_hostname, context.check_hostname, context.verify_mode))
            network.tls_timeouts.append(sock.timeouts[-1])
            return sock

        self.patches.enter_context(patch("ssl.SSLContext.wrap_socket", wrap_socket))
        return self

    def __exit__(self, *args):
        return self.patches.__exit__(*args)

    def resolve(self, host, port, family=0, type=0):
        self.lookups.append((host, port, family, type))
        addresses = [(socket.AF_INET6, socket.SOCK_STREAM, socket.IPPROTO_TCP, "",
                      ("2001:db8::10", port, 0, 0))]
        addresses += [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (ip, port))
                      for ip in self.ipv4_addresses]
        return [address for address in addresses if family in (0, address[0])]

    def socket(self, family, type, proto=0, **kwargs):
        sock = UpstreamSocketFixture(self, family)
        self.sockets.append(sock)
        return sock


class UpstreamSocketFixture:
    def __init__(self, network, family):
        self.network, self.family = network, family
        self.timeouts, self.sent = [], bytearray()
        self.closed = False

    def settimeout(self, value):
        self.timeouts.append(value)

    def connect(self, address):
        self.address = address
        self.network.attempts.append(address)
        if self.network.on_connect is not None:
            self.network.on_connect(self)
            return
        if self.family == socket.AF_INET6:
            self.network.now += self.timeouts[-1]
            raise TimeoutError
        self.network.now += 0.186

    def setsockopt(self, *args):
        pass

    def sendall(self, data):
        self.sent.extend(data)

    def makefile(self, *args, **kwargs):
        return io.BytesIO(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                          + f"Content-Length: {len(self.network.response_body)}\r\n".encode()
                          + b"Connection: close\r\n\r\n" + self.network.response_body)

    def close(self):
        self.closed = True


class HTTPSResponseFixture:
    def __init__(self, status=200, headers=None, parts=(), on_read=lambda: None):
        self.status = status
        self.headers = {"Content-Type": "application/json"} if headers is None else headers
        self.parts = list(parts)
        self.on_read = on_read
        self.reads = self.bytes_read = 0
        self.closed = False

    def getheaders(self):
        return list(self.headers.items()) if isinstance(self.headers, dict) else self.headers

    def read1(self, limit):
        self.reads += 1
        self.on_read()
        part = self.parts.pop(0) if self.parts else b""
        if isinstance(part, Exception):
            raise part
        if len(part) > limit:
            self.parts.insert(0, part[limit:])
            part = part[:limit]
        self.bytes_read += len(part)
        return part

    def close(self):
        self.closed = True

    def isclosed(self):
        return self.closed


class HTTPSConnectionFixture:
    # An injected factory only needs the existing public transport interface.
    __slots__ = ("response", "closed", "sock", "request_args")

    def __init__(self, response):
        self.response = response
        self.closed = False
        self.sock = SimpleNamespace(timeouts=[])
        self.sock.settimeout = self.sock.timeouts.append

    def connect(self):
        pass

    def request(self, *args, **kwargs):
        self.request_args = args, kwargs

    def getresponse(self):
        return self.response

    def close(self):
        self.closed = True


class ListenerSocket:
    def __init__(self):
        self.closed = False

    def setsockopt(self, *args):
        pass

    def bind(self, address):
        self.address = address

    def getsockname(self):
        return self.address

    def listen(self, *args):
        pass

    def accept(self):
        return MemoryConnection(b""), ("127.0.0.1", 50000)

    def close(self):
        self.closed = True


class ScriptedUpstream:
    def __init__(self, *responses):
        self.responses = iter(responses)
        self.calls = 0

    def fetch(self):
        self.calls += 1
        response = next(self.responses)
        if isinstance(response, Exception):
            raise response
        return response


class MemoryConnection:
    """Socket boundary fixture: no sockets, DNS, external traffic or binds."""
    def __init__(self, incoming):
        self.incoming = io.BytesIO(incoming)
        self.sent = io.BytesIO()

    def makefile(self, *args, **kwargs):
        return self.incoming

    def sendall(self, data):
        self.sent.write(data)

    def settimeout(self, value):
        self.timeout = value


if __name__ == "__main__":
    unittest.main()
