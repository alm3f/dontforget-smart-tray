// STAGED compile-only candidate. Default OFFLINE configuration disables RF + radio.
#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <PubSubClient.h>
#include "Config.h"
#include "Readers.h"
#include "Core.h"

namespace {
constexpr uint16_t PacketCapacity = 2048;
df::Core core(config::allowlists);
df::Sensor ir(config::irPolarityVerified, config::irActiveHigh);
Readers readers(config::readerVersions);
WiFiClient tcp;
PubSubClient mqtt(tcp);
df::Retry wifiRetry(15000, 30000), mqttRetry(5000, 30000);
df::Publisher publisher;
char payload[1536];
bool hardwareReady = false, networkReady = false, wifiWasUp = false;
uint32_t lastIr = 0;
// Local diagnostic counters, no serial or alert transport.
struct Diagnostics { uint32_t configFault = 0, encodeFault = 0, publishFault = 0, mqttFault = 0; } diagnostics;

bool transportConfigValid() {
  // Exercise ID/topic validation without connecting anywhere.
  return config::wifiSsid[0] && config::brokerIp[0] && config::brokerPort &&
    df::packetFits(config::mqttTopic, sizeof(payload), PacketCapacity) &&
    df::encodeMappedState(core, ir.state(), config::mapping, config::deviceId, 0, 0, false, payload, sizeof(payload));
}

void transport(uint32_t now) {
  if (!networkReady) return;
  const bool wifiUp = WiFi.status() == WL_CONNECTED;
  if (!wifiUp) {
    if (wifiWasUp) { tcp.stop(); publisher.connection(false); }
    wifiWasUp = false;
    publisher.connection(false);
    if (wifiRetry.due(now)) {
      wifiRetry.attempted(now);
      WiFi.begin(config::wifiSsid, config::wifiPassword);
    }
    return;
  }
  if (!wifiWasUp) wifiRetry.succeeded();
  wifiWasUp = true;
  if (!mqtt.connected()) {
    publisher.connection(false);
    if (mqttRetry.due(now)) {
      mqttRetry.attempted(now);
      // Numeric IPv4 avoids DNS wait. PubSubClient connect still blocks; see README.
      const bool connected = config::mqttUser[0]
        ? mqtt.connect(config::deviceId, config::mqttUser, config::mqttPassword)
        : mqtt.connect(config::deviceId);
      if (!connected) ++diagnostics.mqttFault;
      else mqttRetry.succeeded();
    }
  }
  // Network calls may have stalled sampling. Invalidate stale state before publish.
  now = millis();
  core.tick(now); ir.tick(now);
  mqtt.loop();
  now = millis();
  core.tick(now); ir.tick(now);
  publisher.connection(mqtt.connected());
  const uint32_t revision = core.revision() + ir.revision();
  if (!publisher.due(now, revision)) return;
  const bool encoded = df::encodeMappedState(core, ir.state(), config::mapping, config::deviceId, now, WiFi.RSSI(),
                                      publisher.heartbeat(revision), payload, sizeof(payload));
  bool sent = false;
  if (!encoded || !df::packetFits(config::mqttTopic, strlen(payload), PacketCapacity)) {
    ++diagnostics.encodeFault;
  } else {
    // Explicit length overload, retained full snapshot, QoS 0. No truncated prefix.
    sent = mqtt.publish(config::mqttTopic, reinterpret_cast<const uint8_t*>(payload), strlen(payload), true);
    if (!sent) ++diagnostics.publishFault;
  }
  publisher.result(millis(), revision, sent);
}
}

void setup() {
  // Avoid storing credentials in flash and prevent SDK automatic reconnection.
  WiFi.persistent(false);
  WiFi.setAutoConnect(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_OFF);
  pinMode(D0, INPUT); // GPIO16: polled 3.3V digital input, no pull-up, ISR or output.
  hardwareReady = config::enableHardware && config::mappingVerified &&
    df::validMapping(config::mapping) && df::validAllowlists(config::allowlists) &&
    df::validReaderVersions(config::readerVersions);
  if (config::enableHardware && !hardwareReady) ++diagnostics.configFault;
  if (hardwareReady) readers.begin();
  networkReady = config::enableNetwork && hardwareReady && config::irPolarityVerified && transportConfigValid();
  if (networkReady) {
    networkReady = mqtt.setBufferSize(PacketCapacity);
    if (networkReady) {
      tcp.setTimeout(1000);
      mqtt.setSocketTimeout(1);
      mqtt.setKeepAlive(15);
      mqtt.setServer(IPAddress(config::brokerIp), config::brokerPort);
      WiFi.mode(WIFI_STA);
    }
  }
  if (config::enableNetwork && !networkReady) ++diagnostics.configFault;
}

void loop() {
  uint32_t now = millis();
  core.tick(now); ir.tick(now);
  if (df::elapsed(now, lastIr) >= 10) {
    lastIr = now;
    ir.sample(digitalRead(D0) == HIGH, now);
  }
  if (hardwareReady) readers.poll(core, now);
  now = millis();
  core.tick(now); ir.tick(now);
  transport(now);
  delay(1); // Yield to ESP8266 watchdog/stack, no wait-for-network loop.
}
