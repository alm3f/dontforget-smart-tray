#!/usr/bin/env python3
"""
Don't Forget: Smart Daily Essentials Checker — Gateway (Raspberry Pi or macOS)
Chulalongkorn Embedded System (2110356)

Subscribes to retained 4-slot MQTT state payloads from the ESP8266 node,
tracks present/missing item states with Asia/Bangkok timestamps, and forwards
live state + event history to Firebase Realtime Database (plus optional
Telegram alerts when items newly go missing).

Supports both paho-mqtt 1.x and 2.x.
"""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import platform
import sys

import paho.mqtt.client as mqtt
import requests

BANGKOK_TZ = timezone(timedelta(hours=7))
CONFIG_PATH = Path(__file__).resolve().parent / "gateway_config.json"

DEFAULT_TRACKED_ITEMS = {
    "room_key": "Room key",
    "keychain": "Room keychain",
    "wallet": "Wallet",
    "phone": "Phone",
}


def now_bkk() -> str:
    """Return current Asia/Bangkok timestamp formatted for Firebase and logs."""
    return datetime.now(BANGKOK_TZ).strftime("%Y-%m-%d %H:%M:%S +07:00")


def load_config() -> dict:
    """Load gateway_config.json from the repository directory."""
    if not CONFIG_PATH.exists():
        print(f"[ERROR] Missing {CONFIG_PATH}")
        print("        Copy gateway_config.example.json -> gateway_config.json")
        print("        and paste your Firebase Realtime Database URL.")
        sys.exit(1)
    with CONFIG_PATH.open("r", encoding="utf-8") as f:
        cfg = json.load(f)
    if "YOUR-PROJECT-ID" in cfg.get("firebase_db_url", ""):
        print("[ERROR] Please set your real 'firebase_db_url' in gateway_config.json")
        sys.exit(1)
    return cfg


class TrayGateway:
    """Maintains tray item presence state and syncs updates to Firebase and Telegram."""

    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.db_url = cfg["firebase_db_url"].rstrip("/")
        self.auth_token = cfg.get("firebase_auth_token", "").strip()
        self.gateway_name = cfg.get("gateway_name") or platform.node()

        tracked = cfg.get("tracked_items") or DEFAULT_TRACKED_ITEMS
        self.items = {
            key: {
                "label": label,
                "status": "missing",
                "uid": "",
                "last_seen": "Never",
            }
            for key, label in tracked.items()
        }
        self.last_event: dict | None = None
        self.node_rssi: int | float | None = None
        self._has_received_state: bool = False
        self._warned_legacy: bool = False

    def _redact(self, text: str) -> str:
        """Mask Firebase auth and Telegram bot tokens before printing errors."""
        redacted = text
        for secret in (
            self.auth_token,
            self.cfg.get("telegram_bot_token", "").strip(),
        ):
            if secret:
                redacted = redacted.replace(secret, "***")
        return redacted

    def _fb_url(self, path: str) -> str:
        url = f"{self.db_url}/{path.lstrip('/')}.json"
        if self.auth_token:
            url += f"?auth={self.auth_token}"
        return url

    def build_state(self, updated_at: str | None = None) -> dict:
        """Build the Firebase /tray_state payload matching the dashboard schema."""
        present = [k for k, v in self.items.items() if v["status"] == "present"]
        missing = [k for k, v in self.items.items() if v["status"] != "present"]
        missing_labels = [self.items[k]["label"] for k in missing]

        if not missing:
            summary = "All essentials on tray!"
        else:
            summary = "Missing: " + ", ".join(missing_labels)

        state = {
            "gateway": self.gateway_name,
            "updated_at": updated_at or now_bkk(),
            "all_present": len(missing) == 0,
            "present_items": present,
            "missing_items": missing,
            "summary": summary,
            "last_event": self.last_event,
            "items": self.items,
        }
        if self.node_rssi is not None:
            state["rssi"] = self.node_rssi
        return state

    def push_to_firebase(self, state: dict, events: list[dict] | None = None) -> None:
        """PUT current /tray_state and POST any changed slot events to /events."""
        try:
            r = requests.put(self._fb_url("tray_state"), json=state, timeout=6)
            r.raise_for_status()
            print(f"[CLOUD] Firebase PUT /tray_state.json -> {r.status_code} OK")

            for ev in events or []:
                r2 = requests.post(self._fb_url("events"), json=ev, timeout=6)
                r2.raise_for_status()
                print(f"[CLOUD] Firebase POST /events.json     -> {r2.status_code} OK")
        except requests.RequestException as exc:
            print(f"[CLOUD] ERROR pushing to Firebase: {self._redact(str(exc))}")

    def maybe_send_telegram(self, state: dict) -> None:
        """Send a Telegram alert when items are missing and credentials are configured."""
        token = self.cfg.get("telegram_bot_token", "").strip()
        chat_id = str(self.cfg.get("telegram_chat_id", "")).strip()
        if not token or not chat_id or state["all_present"]:
            return
        try:
            msg = f"Don't Forget Alert!\n{state['summary']}\nTime: {state['updated_at']}"
            r = requests.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={"chat_id": chat_id, "text": msg},
                timeout=5,
            )
            r.raise_for_status()
            print("[TELEGRAM] Alert sent!")
        except requests.RequestException as exc:
            print(f"[TELEGRAM] Failed (non-fatal): {self._redact(str(exc))}")

    def handle_state_message(self, raw_payload: str) -> None:
        """Process a retained 4-slot MQTT state payload from the ESP8266 node."""
        try:
            data = json.loads(raw_payload)
        except json.JSONDecodeError:
            print("[MQTT] Ignored invalid JSON payload")
            return

        if not isinstance(data, dict):
            print("[MQTT] Ignored invalid JSON payload")
            return

        if "slots" not in data and ("item" in data or "uid" in data):
            if not self._warned_legacy:
                self._warned_legacy = True
                print(
                    "[MQTT] Ignoring legacy single-item tap payload "
                    "(expected 4-slot 'state' format); further legacy messages will be suppressed."
                )
            return

        if "type" in data and data.get("type") != "state":
            print(f"[MQTT] Ignored unsupported message type: {data.get('type')!r}")
            return

        slots = data.get("slots")
        if not isinstance(slots, dict):
            print("[MQTT] Ignored message without valid 'slots' object")
            return

        device_id = str(data.get("device_id") or "tray-node-1")
        is_heartbeat = bool(data.get("heartbeat", False))
        rssi = data.get("rssi")
        if isinstance(rssi, (int, float)) and not isinstance(rssi, bool):
            self.node_rssi = rssi

        ts = now_bkk()
        is_first_snapshot = not self._has_received_state
        slot_parts: list[str] = []
        changed_events: list[dict] = []
        newly_missing: list[str] = []

        for slot_id in sorted(slots):
            slot_info = slots[slot_id]
            if not isinstance(slot_info, dict):
                continue
            present = slot_info.get("present")
            if not isinstance(present, bool):
                continue

            item_key = str(slot_info.get("item") or "").strip().lower()
            if not item_key:
                continue

            if item_key not in self.items:
                self.items[item_key] = {
                    "label": item_key.replace("_", " ").title(),
                    "status": "missing",
                    "uid": "",
                    "last_seen": "Never",
                }

            entry = self.items[item_key]
            old_status = entry["status"]
            old_uid = entry["uid"]

            new_status = "present" if present else "missing"
            new_uid = str(slot_info.get("uid") or "").strip().upper() if present else ""

            entry["status"] = new_status
            entry["uid"] = new_uid
            if present:
                entry["last_seen"] = ts

            slot_parts.append(f"{slot_id.upper()} {item_key}={new_status.upper()}")

            if not is_first_snapshot:
                if new_status != old_status or new_uid != old_uid:
                    changed_events.append(
                        {
                            "item": item_key,
                            "label": entry["label"],
                            "uid": new_uid,
                            "status": new_status,
                            "timestamp": ts,
                            "device_id": device_id,
                        }
                    )
                if old_status == "present" and new_status == "missing":
                    newly_missing.append(item_key)

        self._has_received_state = True
        summary_slots = " ".join(slot_parts) if slot_parts else "(no valid slots)"

        if is_first_snapshot:
            state = self.build_state(updated_at=ts)
            print(f"[STATE] {ts} [INIT] {summary_slots} | {state['summary']}")
            self.push_to_firebase(state, events=None)
            return

        if is_heartbeat:
            state = self.build_state(updated_at=ts)
            if changed_events:
                print(
                    f"[HEARTBEAT-SYNC] {ts} {summary_slots} | {state['summary']}"
                )
            else:
                print(
                    f"[HEARTBEAT] {ts} device={device_id} rssi={self.node_rssi} | {state['summary']}"
                )
            self.push_to_firebase(state, events=None)
            return

        if not changed_events:
            state = self.build_state(updated_at=ts)
            print(f"[STATE] {ts} [NO-CHANGE] {summary_slots} | {state['summary']}")
            self.push_to_firebase(state, events=None)
            return

        # Prefer any event that transitioned to missing for the dashboard's last_event banner.
        missing_events = [ev for ev in changed_events if ev["status"] == "missing"]
        self.last_event = missing_events[-1] if missing_events else changed_events[-1]

        state = self.build_state(updated_at=ts)
        print(f"[STATE] {ts} {summary_slots} | {state['summary']}")
        self.push_to_firebase(state, events=changed_events)
        if newly_missing:
            self.maybe_send_telegram(state)

    handle_rfid_message = handle_state_message


def main() -> None:
    cfg = load_config()
    gateway = TrayGateway(cfg)

    mqtt_host = cfg.get("mqtt_host", "broker.hivemq.com")
    mqtt_port = int(cfg.get("mqtt_port", 1883))
    mqtt_topic = cfg.get("mqtt_topic", "dontforget/rfid")

    # Compatible with both paho-mqtt 1.x and 2.x
    if hasattr(mqtt, "CallbackAPIVersion"):
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION1)
    else:
        client = mqtt.Client()

    if hasattr(client, "reconnect_delay_set"):
        client.reconnect_delay_set(min_delay=1, max_delay=30)

    def on_connect(cli, userdata, flags, rc):
        if rc == 0:
            print(f"[MQTT] Connected to {mqtt_host}:{mqtt_port}")
            cli.subscribe(mqtt_topic)
            print(f"[MQTT] Subscribed to topic '{mqtt_topic}'")
            print("[READY] Waiting for 4-slot state updates from ESP8266...\n")
        else:
            print(f"[MQTT] Connection failed (rc={rc})")

    def on_disconnect(cli, userdata, rc):
        if rc == 0:
            print("[MQTT] Disconnected cleanly (rc=0)")
        else:
            print(f"[MQTT] Unexpected disconnect (rc={rc}); will automatically reconnect...")

    def on_message(cli, userdata, msg):
        payload = msg.payload.decode("utf-8", errors="replace")
        gateway.handle_state_message(payload)

    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message

    print(f"=== Don't Forget Gateway ({gateway.gateway_name}) ===")
    client.connect(mqtt_host, mqtt_port, keepalive=60)
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\n[GATEWAY] Stopped cleanly.")


if __name__ == "__main__":
    main()
