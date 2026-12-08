#pragma once
#include "Core.h"
// Setup template only. Copy locally to OperatorConfig.h in a later authorized stage.
// Keep flags false until corresponding bench/release gates in firmware/README.md pass.
namespace config {
constexpr bool enableHardware = false;
constexpr bool enableNetwork = false;
// Physical reader order: D2/GPIO4, D3/GPIO0, D4/GPIO2, D8/GPIO15 (NOT logical slots).
// Operator must measure VersionReg AND confirm a successful tag read on EACH reader
// at the staged bench before replacing its 0. Dec 5 recorded 0x82 on all four;
// that evidence is not deployment validation. Only 0x82/0x91/0x92 are supported,
// and runtime requires an exact match. Any unset/unsupported entry blocks startup.
const df::ReaderVersions readerVersions = {{0, 0, 0, 0}};
constexpr bool mappingVerified = false;
constexpr bool irPolarityVerified = false;
constexpr bool irActiveHigh = false; // Replace only after measuring both conditions.
constexpr char deviceId[] = "SET_UNIQUE_NODE_ID";
constexpr char wifiSsid[] = "SET_LOCALLY";
constexpr char wifiPassword[] = "SET_LOCALLY";
constexpr uint8_t brokerIp[4] = {0, 0, 0, 0}; // Owner's broker IPv4; no DNS fallback.
constexpr uint16_t brokerPort = 1883;
constexpr char mqttTopic[] = "SET_EXACT_GATEWAY_TOPIC";
constexpr char mqttUser[] = ""; // Empty means explicit anonymous MQTT.
constexpr char mqttPassword[] = "";
// No UID defaults. Up to four permitted 4/7/10-byte UIDs per physical reader.
// Set each count to the actual entry count. Invalid/duplicate entries block startup.
const df::Allowlist allowlists[4] = {
  {{nullptr, nullptr, nullptr, nullptr}, 0}, // Physical reader 0: D2/GPIO4
  {{nullptr, nullptr, nullptr, nullptr}, 0}, // Physical reader 1: D3/GPIO0
  {{nullptr, nullptr, nullptr, nullptr}, 0}, // Physical reader 2: D4/GPIO2
  {{nullptr, nullptr, nullptr, nullptr}, 0}, // Physical reader 3: D8/GPIO15
};
// Physical reader index for logical slots: room_key, keychain, wallet, phone.
// Fill with a measured permutation of 0,1,2,3; never change CS wiring to match this.
const df::Mapping mapping = {{255, 255, 255, 255}};
}
