# Test Plan & Performance Evaluation: Don't Forget – Smart Daily Essentials Checker

- **Group:** Attack on Arduino
- **Test Lead:** Kattiyanee Setabutr
- **System Under Test (SUT):**
  - **Sensor Node:** NodeMCU ESP8266 + RC522 RFID Reader + IR Obstacle Sensor
  - **Gateway:** Raspberry Pi + Load Cell (HX711) + HC-SR04 Ultrasonic + Reed Switch + SG90 Servo Motor + Buzzer + OLED
  - **Communication & Cloud:** MQTT (HiveMQ) → Gateway (`gateway.py` + AI Model) → Firebase Realtime Database → Web Dashboard & Telegram Bot API
- **Test Environment:** Mobile Hotspot (2.4 GHz), Indoor Room Entryway Setup

---

## 1. Functional, Edge Case & Failure Test Plan

> **Status Legend:** `PASS` = ทำงานตรงตามที่คาดหวัง | `FAIL` = พบปัญหา (ระบุในหมายเหตุ) | `PENDING` = รอทดสอบจริง

### 1.1 Normal Use Cases

| Test ID | Test Case | Preconditions | Test Steps | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **TC-01** | หยิบของครบตามโหมด *University Day* | ระบบออนไลน์, เลือกโหมด `University Day` (ต้องพก Keys, Wallet, Student Card) | 1. วางของทั้ง 3 ชิ้นบนถาด<br>2. หยิบของทั้ง 3 ชิ้นออกจากถาด<br>3. เดินเข้าใกล้ Ultrasonic (< 80 cm) และเปิดประตู (Reed Switch) | 1. RFID/IR อัปเดตสถานะเป็น `Picked up`<br>2. AI ทำนาย `Ready`<br>3. Servo อยู่ที่ 0° (ไม่ยกธง), Buzzer เงียบ<br>4. Dashboard แสดงสีเขียว `Ready` | `[ระบุผลจริง]` | PENDING |
| **TC-02** | ลืมหยิบของบางชิ้น (*Not Ready* Alert) | ระบบออนไลน์, เลือกโหมด `University Day` | 1. หยิบเฉพาะ Keys และ Wallet (ทิ้ง Student Card ไว้บนถาด)<br>2. เดินเข้าใกล้ Ultrasonic (< 80 cm) | 1. AI ทำนาย `Not Ready`<br>2. Servo ยกธงเตือน (90°) และหยุดตามมุม/Timeout<br>3. Buzzer ดัง, OLED แสดง `Missing: Student Card`<br>4. Telegram ส่งแจ้งเตือนของที่ขาดเข้ามือถือ<br>5. Dashboard อัปเดตสถานะเป็นสีแดง | `[ระบุผลจริง]` | PENDING |
| **TC-03** | เปลี่ยนโหมดกิจกรรมบน Dashboard | ระบบออนไลน์, มี Wallet วางอยู่บนถาด | 1. เปลี่ยนโหมดเป็น `Exercise Day` (ต้องพก Keys, Earbuds)<br>2. หยิบ Keys และ Earbuds ออก (ปล่อย Wallet ไว้)<br>3. เดินเข้าใกล้ Ultrasonic | ระบบใช้เงื่อนไขโหมดใหม่ทันที, AI ทำนาย `Ready` แม้ Wallet ยังวางอยู่บนถาด, ไม่ยกธงเตือน | `[ระบุผลจริง]` | PENDING |
| **TC-04** | รองรับหลาย Sensor Nodes (Scalability) | Node 01 (Physical) + Node 02, 03 (Simulated) ทำงานพร้อมกัน | 1. รันสคริปต์ส่งข้อมูลจาก Simulated Nodes พร้อมกับแตะแท็กบน Node 01<br>2. ตรวจสอบ Log บน Gateway และหน้า Dashboard | Gateway แยก `device_id` ได้ถูกต้องทุก Node และ Dashboard แสดงสถานะแยกตาม Node ได้โดยข้อมูลไม่ปนกัน | `[ระบุผลจริง]` | PENDING |

### 1.2 Edge Cases

| Test ID | Test Case | Preconditions | Test Steps | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **TC-05** | แตะ RFID Tag เดิมซ้ำติดกันเร็ว ๆ (Debounce & Cooldown) | ระบบออนไลน์ในโหมด `University Day` | แตะ/ยก RFID Tag เดิมซ้ำ 3 ครั้งติดกันภายใน 2 วินาที และกระตุ้นแจ้งเตือนซ้ำภายใน 15 วินาที | ระบบไม่ค้าง, Dashboard ไม่กระพริบผิดปกติ, Telegram ใช้ Cooldown (15 วินาที) ไม่ส่งข้อความแจ้งเตือนรัวซ้ำซ้อน | `[ระบุผลจริง]` | PENDING |
| **TC-06** | วางวัตถุที่ไม่มี RFID Tag ในช่องวางของ | ระบบออนไลน์, ช่องวางว่างอยู่ | นำวัตถุทั่วไปที่ไม่ได้ติด Tag (เช่น แก้วน้ำ หรือปากกา) วางลงในช่องที่มี IR Sensor | IR ตรวจพบวัตถุ (`true`) แต่ RFID อ่านได้ `null` → ระบบไม่ Crash และแจ้งเตือนบน Dashboard/Log ว่าเป็นวัตถุไม่รู้จัก (`Unknown Object`) | `[ระบุผลจริง]` | PENDING |
| **TC-07** | เปลี่ยนแปลงน้ำหนักเล็กน้อยหรือวางของไม่เต็มช่อง | Load Cell ทำการ Tare (Zero) เรียบร้อยแล้ว | วางและหยิบของที่มีน้ำหนักเบา (เช่น บัตรนักศึกษา / กุญแจ) ทีละชิ้น | Load Cell + HX711 อ่านค่าน้ำหนักเปลี่ยนแปลงได้สอดคล้องกับสถานะจาก RFID/IR | `[ระบุผลจริง]` | PENDING |

### 1.3 Failure Conditions & Recovery

| Test ID | Test Case | Preconditions | Test Steps | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **TC-08** | สัญญาณ Wi-Fi / Mobile Hotspot ขาดหาย | ระบบทำงานปกติและส่งข้อมูลต่อเนื่อง | 1. ปิด Mobile Hotspot นาน 30 วินาที<br>2. แตะ/หยิบแท็กระหว่างเน็ตหลุด<br>3. เปิด Mobile Hotspot กลับคืน | 1. ESP8266 และ Raspberry Pi ไม่ค้าง<br>2. Node/Gateway เชื่อมต่อ Wi-Fi และ HiveMQ กลับมาเองอัตโนมัติ (Auto-reconnect)<br>3. ข้อมูลที่ค้างใน Buffer ถูกส่งย้อนหลัง (Store-and-forward) | `[ระบุผลจริง]` | PENDING |
| **TC-09** | ถอดสายเซนเซอร์ขณะทำงาน (Sensor Disconnected) | ระบบกำลังรันปกติ | ถอดสายสัญญาณของ IR Sensor หรือ HC-SR04 ออกขณะเครื่องเปิดอยู่ แล้วสังเกต Serial/Terminal Log | ระบบไม่ Crash หรือค้างในลูป, เซนเซอร์อื่นยังทำงานต่อได้ปกติ และมีการแจ้งสถานะ Error/Timeout ใน Log | `[ระบุผลจริง]` | PENDING |
| **TC-10** | ไฟดับและจ่ายไฟกลับคืน (Power Loss Recovery) | ระบบทำงานปกติ | 1. ถอดสายไฟเลี้ยง ESP8266 และ/หรือ Raspberry Pi<br>2. เสียบไฟเลี้ยงกลับคืนโดยไม่กดปุ่ม Reset หรือพิมพ์คำสั่งเพิ่ม | บอร์ดบูตใหม่ เชื่อมต่อ Wi-Fi, HiveMQ และ Firebase กลับมาทำงานตามปกติได้เอง | `[ระบุผลจริง]` | PENDING |

---

## 2. Quantitative Performance Metrics

เก็บข้อมูลจากการวัดจริงอย่างน้อย 3 ตัวชี้วัด โดยวัดซ้ำหลายครั้งเพื่อรายงานค่าเฉลี่ย (**Mean**) และช่วงความแปรปรวน (**Min / Max**) พร้อมเก็บไฟล์ข้อมูลดิบไว้ในโฟลเดอร์ `tests/results/`

### 2.1 Measurement Methods

1. **End-to-End Latency (ms)**
   - **ขอบเขต:** ระยะเวลาตั้งแต่ NodeMCU ESP8266 อ่าน RFID Tag → ส่งผ่าน HiveMQ → Raspberry Pi ประมวลผล → อัปเดต Firebase / Web Dashboard (และ/หรือสั่ง Servo)
   - **วิธีวัด:** บันทึก Timestamp ฝั่งส่ง (`t_send`) และฝั่งรับ/Dashboard (`t_recv`) ผ่านเวลาที่ซิงก์ด้วย NTP แล้วคำนวณ `Latency = t_recv - t_send` ทำซ้ำ **20 ครั้ง** บน Mobile Hotspot
   - **ไฟล์ผลลัพธ์:** `tests/results/latency_log.csv`

2. **Packet Delivery Rate — PDR (%)**
   - **ขอบเขต:** อัตราการรับข้อมูลสำเร็จระหว่าง Sensor Node (ESP8266) ไปยัง Gateway (Raspberry Pi) ผ่าน MQTT
   - **วิธีวัด:** ส่งแพ็กเก็ต JSON ที่มีหมายเลขลำดับ `"seq": 1..100` ทุก 1 วินาที จำนวน **100 แพ็กเก็ต/รอบ** ทำซ้ำ **5 รอบ** (รวม 500 แพ็กเก็ต) แล้วนับจำนวน `seq` ที่ Gateway ได้รับไม่ซ้ำกัน:
     $$\text{PDR (\%)} = \frac{\text{Unique Packets Received}}{\text{Total Packets Sent}} \times 100$$
   - **ไฟล์ผลลัพธ์:** `tests/results/pdr_log.csv`

3. **AI Model Performance (Accuracy / Precision / Recall)**
   - **ขอบเขต:** ประสิทธิภาพโมเดล Decision Tree / Random Forest ในการจำแนกสถานะ `Ready` และ `Not Ready`
   - **วิธีวัด:** ทดสอบกับชุดข้อมูล Test Set จำนวน **30 เหตุการณ์** (คละกิจกรรมและสถานะของ) และประเมินด้วย **5-Fold Cross-Validation** เพื่อหาค่า Mean, Min, Max ของ Accuracy พร้อมสรุป Precision และ Recall
   - **ไฟล์ผลลัพธ์:** `tests/results/ai_eval.csv`

4. *(Optional — สำหรับ E3)* **Power Consumption & Estimated Battery Life**
   - **วิธีวัด:** ใช้มัลติมิเตอร์วัดกระแสไฟฟ้า (mA / µA) ของ Sensor Node ในแต่ละสถานะ (Deep Sleep, Sensing, Wi-Fi TX) ซ้ำสถานะละ 5 ครั้ง แล้วคำนวณกระแสเฉลี่ยตาม Duty Cycle และประเมินอายุแบตเตอรี่ (คิดประสิทธิภาพ 70% ของความจุแบต)
   - **ไฟล์ผลลัพธ์:** `tests/results/power_log.csv`

### 2.2 Summary of Measured Results

| Metric | Measurement Method | Sample Size ($N$) | Mean | Min | Max | Target | Result | Evidence File |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **End-to-End Latency** | Timestamp diff (RFID Read → Dashboard Update) | 20 trials | `[xxx ms]` | `[xxx ms]` | `[xxx ms]` | $< 1,000\text{ ms}$ | `[PASS/FAIL]` | `results/latency_log.csv` |
| **Packet Delivery Rate** | MQTT sequence counter (`seq` 1–100) | 5 runs (500 pkts) | `[xx.x %]` | `[xx.x %]` | `[xx.x %]` | $\ge 95\%$ | `[PASS/FAIL]` | `results/pdr_log.csv` |
| **AI Model Accuracy** | 5-Fold CV on test scenarios (30 cases) | 5 folds | `[xx.x %]` | `[xx.x %]` | `[xx.x %]` | $\ge 85\%$ | `[PASS/FAIL]` | `results/ai_eval.csv` |
| **AI Precision / Recall** | Confusion Matrix on `Not Ready` class | 30 cases | `P: [xx%] / R: [xx%]` | - | - | $\ge 85\%$ | `[PASS/FAIL]` | `results/ai_eval.csv` |

---

## 3. Analysis & Comparison

### 3.1 Comparison Against Project Objectives

| Objective | Target | Actual Measured | Analysis |
| :--- | :--- | :--- | :--- |
| แจ้งเตือนก่อนออกจากห้องได้ทันท่วงที | Latency $< 1\text{ s}$ | `[xxx ms]` | `[อธิบายว่าทันต่อการเดินออกจากประตูหรือไม่ และส่วนใดใช้เวลามากสุด เช่น MQTT/Firebase]` |
| การสื่อสารระหว่าง Node และ Gateway เสถียร | PDR $\ge 95\%$ | `[xx.x %]` | `[อธิบายสาเหตุหากมี packet loss และผลจากระบบ Retry/Buffer]` |
| AI ตัดสินใจความพร้อมได้แม่นยำตามบริบทกิจกรรม | Accuracy $\ge 85\%$ | `[xx.x %]` | `[วิเคราะห์เคสที่ทำนายผิดพลาด (False Positive / False Negative) และแนวทางปรับปรุง]` |

### 3.2 Comparison Against Existing Solutions

| Feature / Metric | Don't Forget (Our System) | Bluetooth Tracker (e.g., Apple AirTag / Tile) | Manual Checklist App (Mobile) |
| :--- | :--- | :--- | :--- |
| **Timing of Alert** | **Proactive:** เตือน *ก่อน* ก้าวออกจากห้อง (`[xxx ms]`) | **Reactive:** เตือนหลังเดินห่างออกไปแล้ว (มักช้า 1–3 นาที) | ต้องเปิดแอปเช็กเองทุกครั้ง |
| **Physical Feedback** | ยกธง Servo + เสียง Buzzer + จอ OLED หน้าประตู | แจ้งเตือนเฉพาะบนมือถือ | แจ้งเตือนเฉพาะบนมือถือ |
| **Context Awareness** | ปรับรายการของตามกิจกรรมประจำวันด้วย AI | เตือนคงที่ตามอุปกรณ์ที่ผูกไว้ ไม่แยกกิจกรรม | ต้องตั้งเงื่อนไขด้วยมือเอง |
| **Cost (Estimated)** | ~`[ระบุงบจริง]` บาท (DIY Prototype) | ~990–1,190 บาท / ชิ้น (5 ชิ้น ~5,000+ บาท) | ฟรี / รายเดือน |
| **Limitation** | ใช้งานได้เฉพาะจุดติดตั้งถาดหน้าประตู, ระยะอ่าน RFID สั้น | ติดตามตำแหน่งนอกบ้านได้ แต่ไม่กันลืมก่อนปิดประตู | ผู้ใช้มักลืมเปิดดูตอนเร่งรีบ |

---

## 4. Field Testing Log

บันทึกการทดลองใช้งานในสภาพแวดล้อมจริง / ทดสอบกับผู้ใช้งานจริง (สำหรับเกณฑ์ Field Testing):

- **Location:** `[เช่น หน้าประตูหอพัก / ห้องพักสมาชิก]`
- **Duration / Users:** `[เช่น ทดสอบต่อเนื่อง 24 ชม. หรือ ทดสอบกับเพื่อน/รูมเมท 3 คน]`
- **Observations & User Feedback:**
  1. `[บันทึกสิ่งที่พบตอนใช้งานจริง เช่น ระยะวางแท็กบนถาด, มุมมองการเห็นธง Servo]`
  2. `[บันทึกคำแนะนำจากผู้ใช้จริง และสิ่งที่ปรับปรุงเพิ่มเติม]`