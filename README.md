# Don't Forget – Smart Daily Essentials Checker

**Course:** Embedded System (CEDT) – Final Project 2026, Chulalongkorn University  
**Group:** Attack on Arduino

ถาดวางของอัจฉริยะหน้าประตูห้อง (Smart Entryway Tray) ที่ช่วยตรวจสอบความพร้อมของสิ่งของจำเป็นก่อนออกจากที่พักแบบเรียลไทม์ โดยผสานการทำงานของเซนเซอร์ 5 ชนิด, โมเดล AI ตัดสินใจความพร้อมตามกิจกรรมประจำวัน, การเตือนทางกายภาพด้วย Servo Motor และแจ้งเตือนผ่าน Telegram พร้อม Web Dashboard

---

## System Architecture

```text
[Sensor Node: NodeMCU ESP8266]
  ├─ RC522 RFID Reader (ระบุตัวตนสิ่งของ)
  └─ IR Obstacle Sensor (ตรวจจับวัตถุในช่อง)
          │
          │ Wi-Fi / MQTT (HiveMQ)
          ▼
[Gateway: Raspberry Pi]
  ├─ Load Cell + HX711 (วัดน้ำหนักรวมบนถาด)
  ├─ HC-SR04 Ultrasonic (ตรวจจับผู้ใช้เข้าใกล้ประตู)
  ├─ Reed Switch (ตรวจจับการเปิด-ปิดประตู)
  ├─ Edge AI Model (Decision Tree / Random Forest → Ready / Not Ready)
  └─ Actuators & Indicators: SG90 Servo Motor (ยกธงเตือน), Active Buzzer, SSD1306 OLED
          │
          │ HTTPS / MQTT over TLS
          ▼
[Cloud & Application]
  ├─ Firebase Realtime Database (เก็บ Raw Sensor Data & สถานะล่าสุด)
  ├─ Web Dashboard (แสดงสถานะสด, รองรับหลาย Node, เปลี่ยนโหมดกิจกรรม)
  └─ Telegram Bot API (แจ้งเตือนรายการของที่ลืมเข้ามือถือ)