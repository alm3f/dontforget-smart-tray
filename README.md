# Don't Forget — Smart Entryway Tray

**2110356 Embedded System · Group 46 (Attack on Arduino)**

**Final Pi build (8 Dec 2026):** See [START-HERE.md](START-HERE.md) for the deployed gateway/dashboard sources, how to build and test them, and which firmware is only a candidate. The architecture and bench notes below describe the earlier design; they are not evidence of final sensor/actuator acceptance.

ถาดวางของอัจฉริยะบริเวณประตูห้องสำหรับนิสิต ตรวจจับสิ่งของที่จำเป็นต้องพกก่อนออกจากห้องผ่านแท็ก RFID 4 ช่อง แสดงสถานะความพร้อมแบบเรียลไทม์บน Web Dashboard และส่งแจ้งเตือนเมื่อมีของที่ยังไม่ได้หยิบ

---

## 1. สมาชิกและบทบาท

| สมาชิก | บทบาทและความรับผิดชอบ |
|---|---|
| **Polrapat Roemraksachaikul (PolrapatCom)** | System Architect & Integration, Embedded Developer (Sensor Node), Report |
| **Athiphat Saramas (Temicide)** | Hardware Assembly & Wiring (RFID ×4, Raspberry Pi Gateway, Enclosure, Bench Testing) |
| **Kattiyanee Setabutr (alm3f)** | Project Manager & Test Lead, UI/UX & Web Dashboard Developer (React + TS, Telegram, Test Plan) |

---

## 2. สถาปัตยกรรมระบบ (System Architecture)

```text
[RC522 ×4 ใต้ฝาถาด] ──SPI──► [NodeMCU ESP8266]
[HW-201 IR (แผน)] ───────────►       │
                                     │ Wi-Fi / MQTT (HiveMQ)
                                     ▼
[PIR + Ultrasonic (แผน)] ───► [Raspberry Pi 4 · Python Gateway]
[Sound + STOP (Bench)] ─────►        ├──► Firebase RTDB (tray_state / events) ──► Web Dashboard (React + TS)
                                     ├──► Telegram Bot Alert
                                     └──PWM──► [SG90 Reminder Flag (แผน)]
```

* **Data Path:** NodeMCU อ่านค่า RFID 4 ช่องแล้วส่งผ่าน Wi-Fi/MQTT ไปยัง Raspberry Pi 4 (`dontforget-gateway`) เพื่ออัปเดต Firebase Realtime Database (`tray_state`, `events`) และแจ้งเตือนผ่าน Telegram
* **Power Path:** สาย Pi USB-A → NodeMCU micro-USB ใช้สำหรับจ่ายไฟให้ Sensor Node (ไม่ได้ใช้ส่งข้อมูล Serial ในระบบหลัก)

---

## 3. สถานะฮาร์ดแวร์และเกณฑ์ระบบ (อ้างอิงหลักฐาน ณ 7 ธ.ค. 2026)

| ส่วนประกอบ | รายละเอียด / ขาที่ต่อ | สถานะปัจจุบัน |
|---|---|---|
| **RFID Readers (RC522 ×4)** | NodeMCU ESP8266 · SPI ร่วม (`SCK D5`, `MISO D6`, `MOSI D7`, `RST D1`) · SS แยก `D2/D3/D4/D8` · ไฟ `3.3V` | **Partial** — บัดกรีและเทสต์ที่ bench ทั้ง 4 ตัวแล้ว และอ่านผ่านฝาได้บางส่วน (รอยืนยันครบ 4 ช่องหลังปิดฝาและ cold boot) |
| **Raspberry Pi 4 Gateway** | รันบริการ Python `dontforget-gateway` รับ MQTT (`slots`, `present`, `uid`) ส่งต่อ Firebase และ Telegram | **Tested (Checkpoint / Bench)** — เคยรัน end-to-end ผ่านแล้ว รอเก็บผลและคลิปทดสอบรอบ Final |
| **STOP Button (M7)** | Pi `GPIO22` (Pin 15) · `3.3V` / `GND` | **Partial (Input Only)** — อ่านรอบกด–ปล่อยได้ 3 รอบ (idle HIGH / press LOW) ยังไม่ยืนยันการหยุด Servo จริง |
| **Sound Sensor (DO)** | Pi `GPIO27` (Pin 13) · `3.3V` | **Bench / Needs Tuning** — รับสัญญาณได้แต่ยังแกว่งสูง (31,797 edges) ต้องปรับความไวและตรวจ `DO/OUT` ใหม่ |
| **HW-201 IR Sensor** | แผน: ย้าย RC522 `RST D1 → D0` แล้วต่อ IR `OUT → D1` | **Draft / Planned** — ยังไม่ต่อ OUT จนกว่าเฟิร์มแวร์จะย้ายขา RST เรียบร้อย |
| **PIR (HC-SR501)** | แผน: Pi `GPIO17` (Pin 11) · `5V` | **Draft / Planned** — ยังไม่มีผลทดสอบรวม |
| **Ultrasonic (HC-SR04+)** | แผน: `TRIG GPIO23` (Pin 16), `ECHO GPIO24` (Pin 18) ผ่าน Voltage Divider | **Draft / Planned** — ห้ามต่อ ECHO 5V ตรงเข้า Pi; ยังไม่มีผลทดสอบรวม |
| **SG90 Servo Flag (M2)** | แผน: Pi `GPIO18` PWM (Pin 12) · `5V` + Capacitor `1000 µF` | **Draft / Planned** — ยังไม่มีผลทดสอบการยกธงและหยุดด้วยปุ่ม STOP |
| **Breadboard Power Rail** | รางจ่ายไฟเสริมฝั่ง Pi | **Blocked** — Pi ไม่บูตเมื่อเสียบสายไฟและ GND เข้าชุด breadboard อยู่ระหว่างแยกตรวจสาย |

---

## 4. โครงสร้างโฟลเดอร์ (Repository Structure)

```text
dontforget-smart-tray/
├── dashboard/                  # Web Dashboard (React + TypeScript + Vite + Tailwind CSS)
│   ├── index.html
│   └── src/
│       ├── App.tsx             # State หลัก, Firebase REST Polling, สลับมุมมอง User/Admin
│       ├── types.ts            # Data models (4 ช่อง RFID + Pi Gateway Telemetry) & Rule-based evaluator
│       ├── services/api.ts     # Firebase REST (GET/PATCH), Telegram Bot API, CSV Export
│       └── components/
│           ├── TrayIllustration.tsx  # ภาพเส้น Isometric ถาด 4 ช่อง
│           ├── UserView.tsx          # มุมมองผู้ใช้ (ภาษาไทย, อ่านสถานะใน 3 วินาที)
│           └── AdminView.tsx         # มุมมองทีม/กรรมการ (Multi-node, Telemetry, Config, Logs)
├── gateway/
│   ├── telegram_alert.py       # โมดูลส่งแจ้งเตือนผ่าน Telegram Bot API (พร้อม cooldown)
│   └── requirements.txt        # Python dependencies ฝั่ง gateway
│   # หมายเหตุ: โค้ด gateway หลัก (MQTT → Firebase / GPIO) รอเพิ่มจากสมาชิกที่รับผิดชอบ
├── tests/
│   ├── test_plan.md            # แผนการทดสอบและตารางผลประเมิน
│   ├── measure_metrics.py      # สคริปต์เก็บค่า Metrics จริง
│   └── results/                # ที่เก็บไฟล์ผลวัดจริง (.csv)
└── README.md
# หมายเหตุ: โฟลเดอร์ sensor-node/ (เฟิร์มแวร์ ESP8266/RC522) รอเพิ่มจากสมาชิกที่รับผิดชอบ
```

---

## 5. การติดตั้งและรัน Web Dashboard

```bash
cd dashboard
npm install
npm run dev
```

เปิดเบราว์เซอร์ที่ `http://localhost:5173/`

### ฟีเจอร์หลักของ Dashboard
* **มุมมองผู้ใช้ (เริ่มต้น):** แสดงแบนเนอร์สถานะขนาดใหญ่ (*พร้อมออกจากห้อง* / *ยังขาด: ...*), ภาพถาด 4 ช่อง (กุญแจห้อง, กระเป๋าสตางค์, คีย์การ์ด, โทรศัพท์), ปุ่มเลือกโหมดวัน (วันเรียน / ออกกำลังกาย / วันทั่วไป / กำหนดเอง) และประวัติล่าสุด 5 รายการ
* **มุมมอง Admin:** สลับผ่านปุ่มมุมบนขวา รองรับการดูหลาย Node (1 Physical + 2 Simulated ติดป้าย `Simulated` ชัดเจน), ดูค่า Telemetry ฝั่ง Raspberry Pi, ทดสอบส่งข้อความ Telegram, ตั้งค่า Firebase และ Export Event Log เป็น `.csv`
* **ความปลอดภัยของ Credentials:** ไม่ฝัง Firebase Auth Token หรือ Telegram Bot Token ในซอร์สโค้ด ค่าทั้งหมดถูกเก็บเฉพาะใน `localStorage` ของเบราว์เซอร์หรือ `.env` ฝั่ง Pi (ซึ่งถูกกันไว้ใน `.gitignore`)

---

## 6. โครงสร้างข้อมูล Firebase (`tray_state`)

> หมายเหตุ: ตัวอย่างโครงสร้างอ้างอิงที่ Dashboard รองรับ (ทีมต้องยืนยันฟิลด์จริงจากเฟิร์มแวร์ที่แฟลชล่าสุดก่อนนำลงรายงาน)

```json
{
  "mode": "university",
  "custom_required": ["keys", "wallet", "keycard"],
  "slots": {
    "keys": { "present": true, "uid": "04A1B2C3", "ir": true },
    "wallet": { "present": true, "uid": "04D4E5F6" },
    "keycard": { "present": false, "uid": null },
    "phone": { "present": false, "uid": null }
  },
  "gateway": {
    "pir_motion": false,
    "distance_cm": 120,
    "sound_detected": false,
    "stop_pressed": false,
    "servo_angle": 0
  },
  "sent_ms": 1765100000000,
  "updated_at": "2026-12-07T16:30:00Z"
}
```