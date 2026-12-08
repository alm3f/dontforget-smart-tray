"""Read-only gateway contract probe. Imports/transports are replaced before execution.

Never loads gateway_config.json, opens a socket, contacts Firebase/Telegram or runs main.
"""
import json
from pathlib import Path
import sys
import types
import unittest

ROOT = Path(__file__).resolve().parents[2]


def forbidden(*args, **kwargs):
    raise AssertionError("network/config/alert operation forbidden in contract tests")


# Even accidental transport use fails locally. Do not import installed network packages.
paho = types.ModuleType("paho")
paho.__path__ = []
paho_mqtt = types.ModuleType("paho.mqtt")
paho_mqtt.__path__ = []
client = types.ModuleType("paho.mqtt.client")
client.Client = forbidden
requests = types.ModuleType("requests")
requests.put = requests.post = forbidden
requests.RequestException = RuntimeError
sys.modules.update({"paho": paho, "paho.mqtt": paho_mqtt,
                    "paho.mqtt.client": client, "requests": requests})
namespace = {"__name__": "gateway_contract_fixture", "__file__": str(ROOT / "observed/gateway.py")}
exec(compile((ROOT / "observed/gateway.py").read_text(), namespace["__file__"], "exec"), namespace)
namespace["load_config"] = forbidden


class CapturingGateway(namespace["TrayGateway"]):
    def __init__(self):
        # Synthetic in-memory config only, no external config read.
        super().__init__({"firebase_db_url": "https://invalid.example", "gateway_name": "fixture"})
        self.writes = []
        self.alert_requests = 0

    def push_to_firebase(self, state, events=None):
        self.writes.append(json.loads(json.dumps({"state": state, "events": events})))

    def maybe_send_telegram(self, state):
        # Record that the gateway WOULD request an alert; never send one.
        self.alert_requests += 1


def snapshot(present=False):
    return {"type": "state", "device_id": "fixture", "heartbeat": False, "slots": {
        f"slot{i}": {"item": item, "present": present, "uid": "00000001" if present else ""}
        for i, item in enumerate(("room_key", "keychain", "wallet", "phone"), 1)}}


class GatewayContractTest(unittest.TestCase):
    def setUp(self):
        self.gateway = CapturingGateway()

    def deliver(self, payload):
        self.gateway.handle_state_message(json.dumps(payload))

    def test_real_core_boot_payload_has_four_booleans_but_unknown_is_lost(self):
        payload = json.loads((ROOT / "firmware/build/boot_state.json").read_text())
        self.assertEqual(set(payload["slots"]), {"slot1", "slot2", "slot3", "slot4"})
        self.assertEqual([v["item"] for v in payload["slots"].values()],
                         ["room_key", "keychain", "wallet", "phone"])
        self.assertTrue(all(type(v["present"]) is bool for v in payload["slots"].values()))
        self.assertTrue(all(v["known"] is False for v in payload["slots"].values()))
        self.deliver(payload)
        state = self.gateway.writes[-1]["state"]
        self.assertTrue(all(v["status"] == "missing" for v in state["items"].values()))
        self.assertNotIn("ir", state)
        self.assertNotIn("known", state["items"]["room_key"])
        self.assertEqual(self.gateway.alert_requests, 0) # First state suppresses alerts.

    def test_present_then_unknown_would_request_missing_alert(self):
        self.deliver(snapshot(True))
        data = snapshot(False)
        for value in data["slots"].values():
            value.update(known=False, state="unknown", reason="reader_fault")
        self.deliver(data)
        self.assertEqual(self.gateway.alert_requests, 1)
        self.assertEqual(len(self.gateway.writes[-1]["events"]), 4)

    def test_heartbeat_resyncs_changed_state_but_suppresses_events_and_alerts(self):
        self.deliver(snapshot(True))
        data = snapshot(False)
        data["heartbeat"] = True
        self.deliver(data)
        self.assertFalse(self.gateway.writes[-1]["state"]["all_present"])
        self.assertIsNone(self.gateway.writes[-1]["events"])
        self.assertEqual(self.gateway.alert_requests, 0)

    def test_partial_state_leaves_old_item_values_so_every_publish_must_be_full(self):
        self.deliver(snapshot(True))
        data = snapshot(False)
        data["slots"] = {"slot1": data["slots"]["slot1"]}
        self.deliver(data)
        state = self.gateway.writes[-1]["state"]
        self.assertEqual(state["items"]["phone"]["status"], "present")
        self.assertEqual(state["items"]["room_key"]["status"], "missing")

    def test_legacy_and_non_boolean_records_are_ignored(self):
        self.deliver({"item": "phone", "uid": "00000001"})
        self.assertEqual(self.gateway.writes, [])
        data = snapshot(False)
        data["slots"]["slot1"]["present"] = "true"
        self.deliver(data)
        self.assertEqual(self.gateway.items["room_key"]["last_seen"], "Never")


if __name__ == "__main__":
    unittest.main(verbosity=2)
