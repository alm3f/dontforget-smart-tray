#pragma once
#include "Core.h"
// Deliberately inert compile fixture. No credentials, deployed identity or real UIDs.
namespace config {
constexpr bool enableHardware = false;
constexpr bool enableNetwork = false;
const df::ReaderVersions readerVersions = {{0, 0, 0, 0}}; // Unset: hardware cannot start.
constexpr bool mappingVerified = false;
constexpr bool irPolarityVerified = false;
constexpr bool irActiveHigh = false; // UNVERIFIED; ignored until verified above.
constexpr char deviceId[] = "offline-staged";
constexpr char wifiSsid[] = "";
constexpr char wifiPassword[] = "";
constexpr uint8_t brokerIp[4] = {0, 0, 0, 0};
constexpr uint16_t brokerPort = 1883;
constexpr char mqttTopic[] = "offline-dontforget/state";
constexpr char mqttUser[] = "";
constexpr char mqttPassword[] = "";
const df::Allowlist allowlists[4] = {};
const df::Mapping mapping = {{0, 1, 2, 3}}; // Fake fixture, never verified or enabled.
}
