#include "Readers.h"

namespace {
const uint8_t Cs[4] = {D2, D3, D4, D8};
constexpr uint32_t PollMs = 100; // Round robin: nominal 400ms per reader.
constexpr uint32_t RecoveryMs = 5000;
constexpr uint32_t FieldSettleMs = 5; // Candidate value; must be established by HIL.
}

bool Readers::versionOk(unsigned i) {
  const byte v = readers_[i].PCD_ReadRegister(MFRC522::VersionReg);
  // Exact operator-validated version for this physical reader; no clone wildcard.
  return df::readerVersionMatches(versions_, i, v);
}

void Readers::initialize(unsigned i) {
  lastRecovery_[i] = millis();
  readers_[i].PCD_Init(); // CS-addressed soft reset only; shared RST untouched.
  readers_[i].PCD_AntennaOff();
  fault_[i] = !versionOk(i);
}

void Readers::begin() {
  for (auto pin : Cs) { digitalWrite(pin, HIGH); pinMode(pin, OUTPUT); }
  SPI.begin(); // Fixed HSPI D5/D6/D7, no pin reassignment or overlap mode.
  SPI.setHwCs(false); // D8 remains software CS.
  digitalWrite(D1, LOW); pinMode(D1, OUTPUT);
  delayMicroseconds(2);
  digitalWrite(D1, HIGH);
  delay(50);
  for (unsigned i = 0; i < 4; ++i) initialize(i);
  lastPoll_ = millis();
}

void Readers::poll(df::Core& core, uint32_t now) {
  if (df::elapsed(now, lastPoll_) < PollMs) return;
  lastPoll_ = now; // No catch-up bursts after a stall.
  const unsigned i = next_;
  next_ = (next_ + 1) % 4;
  auto& reader = readers_[i];
  if (fault_[i]) {
    if (df::elapsed(now, lastRecovery_[i]) >= RecoveryMs) initialize(i);
    core.observe(i, df::Observation::Fault, nullptr, millis());
    return; // Always require fresh observations after recovery.
  }
  if (!versionOk(i)) {
    fault_[i] = true;
    lastRecovery_[i] = now;
    core.observe(i, df::Observation::Fault, nullptr, millis());
    return;
  }

  df::Observation observation = df::Observation::Fault;
  char uid[21] = {};
  reader.PCD_AntennaOn(); // Other readers' fields are off between scans.
  delay(FieldSettleMs);
  byte atqa[2], size = sizeof(atqa);
  const auto wake = reader.PICC_WakeupA(atqa, &size); // Includes halted stationary tags.
  if (wake == MFRC522::STATUS_TIMEOUT) {
    observation = df::Observation::NoTag; // RF ambiguity remains a bench limitation.
  } else if (wake == MFRC522::STATUS_OK) {
    reader.uid.size = 0;
    const auto selected = reader.PICC_Select(&reader.uid);
    if (selected == MFRC522::STATUS_OK) {
      const unsigned length = reader.uid.size;
      if (length == 4 || length == 7 || length == 10) {
        const char hex[] = "0123456789ABCDEF";
        for (unsigned j = 0; j < length; ++j) {
          uid[j * 2] = hex[reader.uid.uidByte[j] >> 4];
          uid[j * 2 + 1] = hex[reader.uid.uidByte[j] & 15];
        }
        if (reader.PICC_HaltA() == MFRC522::STATUS_OK) observation = df::Observation::Tag;
      }
    }
  }
  // Collision, malformed response, select failure and halt failure are unknown.
  reader.PCD_StopCrypto1();
  reader.PCD_AntennaOff();
  if (!versionOk(i)) observation = df::Observation::Fault;
  if (observation == df::Observation::Fault) {
    fault_[i] = true;
    lastRecovery_[i] = millis();
  }
  core.observe(i, observation, uid, millis());
}
