import argparse
import csv
import json
import os
import ssl
import statistics
import time
from datetime import datetime
from pathlib import Path
from dotenv import load_dotenv
import paho.mqtt.client as mqtt

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / "gateway" / ".env")

MQTT_HOST = os.getenv("MQTT_HOST", "broker.hivemq.com")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_USER = os.getenv("MQTT_USER", "")
MQTT_PASS = os.getenv("MQTT_PASS", "")
MQTT_TOPIC = os.getenv("MQTT_TOPIC", "dontforget/node01/sensors")

RESULTS_DIR = BASE_DIR / "tests" / "results"
RESULTS_DIR.mkdir(parents=True, exist_ok=True)


def print_stats(label: str, values: list[float], unit: str):
    if not values:
        print(f"\n[{label}] ยังไม่มีข้อมูลสำหรับคำนวณ")
        return
    print(f"\n=== สรุปผล {label} (N={len(values)}) ===")
    print(f"Mean : {statistics.mean(values):.2f} {unit}")
    print(f"Min  : {min(values):.2f} {unit}")
    print(f"Max  : {max(values):.2f} {unit}")
    if len(values) > 1:
        print(f"SD   : {statistics.stdev(values):.2f} {unit}")


def run_measure(mode: str, target_count: int, run_id: int):
    latency_rows = []
    seen_seqs = set()
    device_id_seen = "entryway_node_01"

    def on_connect(client, userdata, flags, reason_code, properties=None):
        print(f"[MQTT] Connected to {MQTT_HOST}:{MQTT_PORT} | Topic: {MQTT_TOPIC}")
        client.subscribe(MQTT_TOPIC, qos=1)
        print(f"[MODE: {mode.upper()}] กำลังรอรับข้อมูลเป้าหมาย {target_count} รายการ... (กด Ctrl+C เพื่อหยุดและบันทึก)")

    def on_message(client, userdata, msg):
        nonlocal device_id_seen
        recv_ms = int(time.time() * 1000)

        try:
            data = json.loads(msg.payload.decode("utf-8"))
        except json.JSONDecodeError:
            print("[WARN] Payload ไม่ใช่ JSON:", msg.payload)
            return

        device_id_seen = data.get("device_id", device_id_seen)
        seq = data.get("seq")

        if mode == "latency":
            sent_ms = data.get("sent_ms")
            if sent_ms is None:
                print("[WARN] ไม่พบฟิลด์ 'sent_ms' ใน JSON (ข้ามแพ็กเก็ตนี้)")
                return

            latency_ms = recv_ms - int(sent_ms)
            trial = len(latency_rows) + 1
            latency_rows.append([trial, device_id_seen, seq, sent_ms, recv_ms, latency_ms])
            print(f"  Trial {trial:02d}/{target_count} | seq={seq} | Latency = {latency_ms} ms")

            if trial >= target_count:
                client.disconnect()

        elif mode == "pdr":
            if seq is None:
                print("[WARN] ไม่พบฟิลด์ 'seq' ใน JSON (ข้ามแพ็กเก็ตนี้)")
                return

            seen_seqs.add(int(seq))
            print(f"  Run {run_id} | รับแล้ว {len(seen_seqs)}/{target_count} unique packets (ล่าสุด seq={seq})")

            if int(seq) >= target_count or len(seen_seqs) >= target_count:
                client.disconnect()

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    if MQTT_USER and MQTT_PASS:
        client.username_pw_set(MQTT_USER, MQTT_PASS)
    if MQTT_PORT == 8883:
        client.tls_set(tls_version=ssl.PROTOCOL_TLS_CLIENT)

    client.on_connect = on_connect
    client.on_message = on_message
    client.connect(MQTT_HOST, MQTT_PORT, keepalive=60)

    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\n[INFO] หยุดการเก็บข้อมูลด้วยมือ กำลังบันทึกไฟล์...")
        client.disconnect()

    if mode == "latency":
        csv_path = RESULTS_DIR / "latency_log.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["trial", "device_id", "seq", "sent_ms", "recv_ms", "latency_ms"])
            writer.writerows(latency_rows)

        latencies = [row[5] for row in latency_rows]
        print(f"\n[SAVED] {csv_path}")
        print_stats("End-to-End Latency", latencies, "ms")

    elif mode == "pdr":
        csv_path = RESULTS_DIR / "pdr_log.csv"
        file_exists = csv_path.exists()
        received = len(seen_seqs)
        pdr_pct = (received / target_count) * 100 if target_count > 0 else 0.0

        with open(csv_path, "a", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            if not file_exists:
                writer.writerow(["run_id", "device_id", "packets_sent", "packets_received", "pdr_percent", "timestamp"])
            writer.writerow([
                run_id,
                device_id_seen,
                target_count,
                received,
                f"{pdr_pct:.2f}",
                datetime.now().isoformat(timespec="seconds"),
            ])

        all_pdrs = []
        with open(csv_path, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                all_pdrs.append(float(row["pdr_percent"]))

        print(f"\n[SAVED] {csv_path} (Run {run_id}: {received}/{target_count} = {pdr_pct:.2f}%)")
        print_stats("Packet Delivery Rate (ทุกรอบรวมกัน)", all_pdrs, "%")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Measure MQTT Latency and PDR for Don't Forget")
    parser.add_argument("--mode", choices=["latency", "pdr"], required=True, help="เลือกโหมดวัดค่า")
    parser.add_argument("--count", type=int, default=20, help="จำนวนรอบ/แพ็กเก็ตเป้าหมาย (Latency แนะนำ 20, PDR แนะนำ 100)")
    parser.add_argument("--run", type=int, default=1, help="หมายเลขรอบของ PDR (1-5)")
    args = parser.parse_args()

    run_measure(args.mode, args.count, args.run)