#pragma once
#include <cstdint>
using byte = uint8_t;
constexpr uint8_t D0 = 16, D1 = 5, D2 = 4, D3 = 0, D4 = 2;
constexpr uint8_t D5 = 14, D6 = 12, D7 = 13, D8 = 15;
constexpr uint8_t HIGH = 1, LOW = 0, OUTPUT = 1;
namespace fake { extern uint32_t now; }
inline uint32_t millis() { return fake::now; }
inline void delay(uint32_t ms) { fake::now += ms; }
inline void delayMicroseconds(unsigned) {}
inline void digitalWrite(uint8_t, uint8_t) {}
inline void pinMode(uint8_t, uint8_t) {}
