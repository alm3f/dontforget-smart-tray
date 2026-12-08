#pragma once
#include "Arduino.h"

// Host-only boundary substitute: no bus, ports, radio or device access.
namespace fake {
extern byte version[4];
extern int versionAfterScan[4];
extern unsigned scans[4];
}
class MFRC522 {
 public:
  static constexpr byte UNUSED_PIN = 255;
  enum PCD_Register { VersionReg };
  enum StatusCode { STATUS_OK, STATUS_TIMEOUT };
  struct Uid { byte size = 0; byte uidByte[10] = {}; } uid;
  MFRC522(byte cs, byte) : index_(cs == D2 ? 0 : cs == D3 ? 1 : cs == D4 ? 2 : 3) {}
  byte PCD_ReadRegister(PCD_Register) { return fake::version[index_]; }
  void PCD_Init() {}
  void PCD_AntennaOff() {}
  void PCD_AntennaOn() {}
  StatusCode PICC_WakeupA(byte*, byte*) { ++fake::scans[index_]; return STATUS_OK; }
  StatusCode PICC_Select(Uid* selected) {
    selected->size = 4;
    selected->uidByte[3] = static_cast<byte>(index_ + 1); // Synthetic UID only.
    return STATUS_OK;
  }
  StatusCode PICC_HaltA() { return STATUS_OK; }
  void PCD_StopCrypto1() {
    if (fake::versionAfterScan[index_] >= 0)
      fake::version[index_] = static_cast<byte>(fake::versionAfterScan[index_]);
  }
 private:
  unsigned index_;
};
