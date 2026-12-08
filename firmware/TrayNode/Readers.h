#pragma once
#include <Arduino.h>
#include <MFRC522.h>
#include <SPI.h>
#include "Core.h"
static_assert(D0 == 16 && D1 == 5 && D2 == 4 && D3 == 0 && D4 == 2 &&
              D5 == 14 && D6 == 12 && D7 == 13 && D8 == 15,
              "This candidate requires the specified NodeMCU pin mapping");

// Physical wiring stays fixed. Objects use UNUSED_PIN so per-reader initialization
// cannot pulse the shared D1 net. begin() owns its one coordinated hardware reset.
class Readers {
 public:
  explicit Readers(const df::ReaderVersions& versions) : versions_(versions) {}
  void begin();
  void poll(df::Core& core, uint32_t now);
 private:
  const df::ReaderVersions versions_;
  MFRC522 readers_[4] = {
    MFRC522(D2, MFRC522::UNUSED_PIN), MFRC522(D3, MFRC522::UNUSED_PIN),
    MFRC522(D4, MFRC522::UNUSED_PIN), MFRC522(D8, MFRC522::UNUSED_PIN)
  };
  bool fault_[4] = {true, true, true, true};
  uint32_t lastRecovery_[4] = {}, lastPoll_ = 0;
  unsigned next_ = 0;
  void initialize(unsigned i);
  bool versionOk(unsigned i);
};
