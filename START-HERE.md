# Don’tForget — Group 46 Attack on Arduino | 2110356

GitHub source: https://github.com/alm3f/dontforget-smart-tray (Pi additions extend the team baseline `621da60`). Private Wi-Fi, Firebase, Telegram, and tag configuration are not included.

## What was running on the Pi (verified 8 Dec 2026)
- `observed/gateway.py`: exact source of the active RFID MQTT → Firebase gateway. `observed/gateway_config.example.json` contains placeholders; live config is intentionally excluded. `gateway/telegram_alert.py` is the team repository reference, not the Pi service entry point.
- `dashboard/src/pi/` and `pi-bridge/bridge.py`: read-only Pi User/Admin dashboard and history bridge. The web source is here; compiled bundles are intentionally not committed. The actual Pi dashboard binds to loopback and is not a public website.
- Tray: back `[empty, empty, Phone]`, front `[Room key, Keychain, Wallet]`; Phone test used a separate RFID card proxy. No claim of full hardware, actuator, or safety acceptance.
- `firmware/`: compile/test candidate, **not the sketch flashed on the live NodeMCU**. The exact running sketch was not recovered. Do not flash this candidate; operator config and bench/rollback gates remain unresolved. Offline native tests use stubs and regenerate their own fixture in `firmware/build/`. Historical engineering log references in `firmware/README.md` are not included.

## View the dashboard
- Build the Pi dashboard with `cd dashboard && npm ci && npm run build:pi` (Node.js 26 used for verification).
- For live read-only access, follow [the bridge README](pi-bridge/README.md), point `release_dir` at the built `dashboard/dist-pi`, and list its actual JS/CSS filenames under `assets`. Supply the operator-approved Firebase URL locally; do not commit the resulting `pi-bridge/config.json` or any gateway credentials. Run the bridge bound to loopback only.
- The separate course submission ZIP includes a standalone, clearly labelled synthetic web demo. It is not evidence of live sensor behavior or a public dashboard URL.

## Reproduce source checks
- Dashboard (Node.js 26 / npm): `cd dashboard && npm ci && npm run build:pi && npm test`.
- Bridge (Python 3.10+): `python3 -B -m unittest discover -s pi-bridge/tests -q`.
- Offline candidate (C++ compiler plus Python): `sh firmware/tools/test.sh`. No GPIO, serial device, or network required.
- Original `README.md` describes the public baseline/design; use this file to tell baseline, Pi deployed sources, and unflashed firmware apart.
