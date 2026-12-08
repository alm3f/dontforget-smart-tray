#pragma once
struct FakeSPI {
  void begin() {}
  void setHwCs(bool) {}
};
extern FakeSPI SPI;
