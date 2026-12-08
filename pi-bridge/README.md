# Don’t Forget Pi bridge

Small, dependency-free Python 3.10+ HTTP service. Production deployment is a
separate operator action; nothing here installs a service or changes the Pi.

The operator supplies an immutable, trusted, read-only frontend release and a
JSON config file. The existing dashboard is not automatically converted into a
Pi frontend. Use a Pi build that reads the local config, makes only same-origin
GETs, and needs no credentials, writes, external fonts, or inline scripts.

```json
{
  "release_dir": "/absolute/path/to/approved-release",
  "upstream_url": "https://YOUR-DATABASE.firebaseio.com/tray_state.json",
  "assets": ["index-APPHASH.js", "index-STYLEHASH.css"],
  "host": "127.0.0.1",
  "port": 8766,
  "timeout_seconds": 3,
  "upstream_address_family": "auto"
}
```

Replace the example URL with the deployment’s exact approved **public** URL.
No URL is inferred from this repository and no authentication is supported.
Only HTTPS `/tray_state.json` on a single database label under `firebaseio.com`
or a database/region under `firebasedatabase.app` is accepted. Credentials,
ports, queries, fragments, alternate paths and redirects are rejected.
Unknown config keys fail closed. Relative release paths resolve beside config.

`upstream_address_family` is optional: `"auto"` (the default when omitted) keeps
the standard HTTPS resolver/address ordering; `"ipv4"` resolves only `AF_INET`
addresses and connects only to those IPv4 results. Other values are rejected.
For an affected Pi, set `"upstream_address_family": "ipv4"` in its operator
config. Each fetch still resolves the same approved hostname; the HTTP Host
header, TLS SNI and certificate hostname verification retain that hostname.
There is no IP pin, alternate host, TLS relaxation or global socket override.

Measured rationale (operator observations on the real Pi, same approved
Firebase hostname): direct IPv4 curl returned HTTP 200 in **0.186 seconds**,
while IPv6 TCP stalled at **3 seconds**. Python 3.13 `HTTPSConnection` tried
IPv6 first, spent the socket budget there, then connected over IPv4 with no
remaining request deadline. This reproduced with **3, 8 and 12 second**
deadlines. The explicit IPv4 option avoids that stalled path; increasing the
deadline alone did not resolve it. Offline socket fixtures reproduce these
three budgets and verify that omitted/`"auto"` behavior stays unchanged.

For a separately approved local run:

```sh
python3 pi-bridge/bridge.py --config /path/to/operator-config.json
```

Only explicit loopback IP literals bind (default `127.0.0.1:8766`; `::1` also
supported). There is no authentication, secret storage, CORS, proxy mode,
Firebase write, MQTT, alerting, installation or deployment action.

GET and HEAD routes:

- `/` and `/pi.html`: the release’s `pi.html`.
- `/pi-config.json`: generated public config, exactly
  `{"endpoint":"/tray_state.json"}` (the staged Pi frontend contract).
- `/assets/BASENAME`: only names in `assets`; include every imported JS/CSS,
  image and font basename. Module scripts receive JavaScript MIME types.
  Source maps, HTML, nested paths and unlisted files are excluded.
- `/tray_state.json`: one fixed upstream GET, with no downstream headers,
  cookies, credentials or request data forwarded. HEAD also performs this GET.
- `/tray_history.json`: one fixed GET of
  `/events.json?orderBy=%22%24key%22&limitToLast=35` on the **same vetted host**
  from `upstream_url`. This path and query are server-owned; there are no new
  config fields. HEAD also performs this GET. The upstream rules must independently
  permit this read; a denied request returns an error.

History returns `{"events":[{"id":"EVENT_ID","item":"phone","status":"present",
"timestamp":"2026-12-08 09:00:00 +07:00"}]}`. Each Firebase object entry must be
an event object with an ID of 1–128 ASCII characters from `A-Z`, `a-z`, `0-9`,
`-` and `_` (the Firebase push-key alphabet). Only `room_key`, `keychain`,
`wallet` and `phone` items and exact `present`/`missing` statuses are accepted.
Timestamps must be real calendar dates in the exact Bangkok gateway format
`YYYY-MM-DD HH:MM:SS +07:00`; their original strings are preserved. Events sort
by timestamp descending, then ID descending for ties, and at most 35 are returned.
Only `id`, `item`, `status` and `timestamp` leave the bridge: `uid`, `device_id`,
raw labels and other fields are discarded. `null` and `{}` yield `{"events":[]}`.
Malformed rows invalidate the whole response with 502, including rows beyond
the output limit; denied reads and upstream failures never become empty history
or a cached success.

Queries, encoded aliases, trailing slashes, directory listings, other routes
and other methods fail closed. Host/Origin/Fetch Metadata checks restrict the
local origin; browse using the configured literal IP and port. The release is
loaded once on startup through directory-relative, no-symlink file opens;
restart to load a new approved release. No request reads arbitrary disk paths.

All responses use `Cache-Control: no-store`, `nosniff` and a self-only CSP
(no inline scripts/styles or external resources). For `/tray_state.json`, upstream
JSON objects and `null` are passed through unchanged after strict UTF-8/JSON
validation. Both upstream reads have the same 256 KiB limit, metadata checks
and TLS/address-family/timeout protections. Invalid content/status returns 502;
upstream timeouts return 504. No last-good fallback is served. On tray-state
responses, `X-Pi-Bridge-Fetched-At` records bridge
fetch completion only; `X-Pi-Bridge-Source-Freshness: unknown` explicitly makes
no sensor freshness claim. Source timestamps are never added or rewritten.
Clients must treat old/missing source timestamps and failed polls as unknown
or stale, rather than ready/live.

The upstream has an explicit socket timeout and a bounded read deadline;
in `"ipv4"` mode, TCP attempts and TLS share the remaining deadline with
response I/O. System DNS resolution remains subject to the OS resolver.
Downstream sockets also time out. Responses/errors never include upstream
exception text or request data; request logging is disabled. Startup/shutdown
use fixed messages.

Run deterministic tests (temporary release fixtures, in-memory HTTP connections
and injected HTTPS/socket fixtures; no actual binds, DNS or external traffic):

```sh
python3 -B -W error -m unittest discover -s pi-bridge/tests -q
/opt/anaconda3/bin/python3 -m unittest discover -s pi-bridge/tests -v
```

This sandbox prohibits socket binding, so actual listening and a rendered Pi
frontend smoke test remain operator checks before a separately approved deploy.
