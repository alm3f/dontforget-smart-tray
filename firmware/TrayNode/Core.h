#pragma once
#include <cstddef>
#include <cstdint>

namespace df {
constexpr unsigned SlotCount = 4;
constexpr unsigned MaxAllowed = 4;
constexpr uint32_t StaleMs = 2500;
struct ReaderVersions { uint8_t expected[SlotCount]; };
bool validReaderVersions(const ReaderVersions& versions);
bool readerVersionMatches(const ReaderVersions& versions, unsigned reader, uint8_t observed);
bool normalizeUid(const char* input, char (&out)[21]);
inline uint32_t elapsed(uint32_t now, uint32_t then) { return now - then; }
struct Allowlist { const char* uids[MaxAllowed]; unsigned count; };
bool validAllowlists(const Allowlist (&lists)[SlotCount]);
enum class Observation { Tag, NoTag, Fault };
enum class Reason { Boot, Confirming, Allowed, NoTag, WrongTag, ReaderFault, Stale, Config };
struct Slot { bool known = false; bool present = false; Reason reason = Reason::Boot; char uid[21] = {}; };
class Core {
 public:
  explicit Core(const Allowlist (&lists)[SlotCount]);
  void observe(unsigned reader, Observation observation, const char* uid, uint32_t now);
  void tick(uint32_t now);
  const Slot& slot(unsigned reader) const { return slots_[reader]; } // reader must be 0..3
  uint32_t revision() const { return revision_; }
 private:
  struct Track {
    char allowed[MaxAllowed][21] = {};
    unsigned count = 0;
    bool configured = false;
    bool sampled = false;
    uint32_t last = 0, since = 0;
    unsigned hits = 0;
    bool confirmed = false;
    Reason candidate = Reason::Boot;
    char candidateUid[21] = {};
  } tracks_[SlotCount];
  Slot slots_[SlotCount];
  uint32_t revision_ = 0;
  void set(unsigned i, bool known, bool present, Reason reason, const char* uid = "");
};
struct SensorState { bool known = false; bool active = false; };
class Sensor {
 public:
  Sensor(bool polarityVerified, bool activeHigh) : verified_(polarityVerified), activeHigh_(activeHigh) {}
  void sample(bool high, uint32_t now);
  void tick(uint32_t now);
  const SensorState& state() const { return state_; }
  uint32_t revision() const { return revision_; }
 private:
  bool verified_, activeHigh_, sampled_ = false, candidate_ = false;
  bool confirmed_ = false;
  unsigned hits_ = 0;
  uint32_t since_ = 0, last_ = 0, revision_ = 0;
  SensorState state_;
  void set(bool known, bool active);
};
class Retry {
 public:
  Retry(uint32_t base, uint32_t maximum) : base_(base), max_(maximum), interval_(base) {}
  bool due(uint32_t now) const { return !tried_ || elapsed(now, last_) >= wait_; }
  void attempted(uint32_t now) {
    tried_ = true; last_ = now; wait_ = interval_;
    interval_ = interval_ >= max_ / 2 ? max_ : interval_ * 2;
  }
  void reset() { tried_ = false; interval_ = base_; }
  void succeeded() { interval_ = base_; wait_ = base_; } // Preserve last attempt throttle.
 private:
  uint32_t base_, max_, interval_, last_ = 0, wait_ = 0;
  bool tried_ = false;
};
class Publisher {
 public:
  void connection(bool up) { if (up && !up_) force_ = true; up_ = up; }
  bool due(uint32_t now, uint32_t revision) const {
    return up_ && (!attempted_ || elapsed(now, lastAttempt_) >= 1000) &&
      (force_ || revision != sent_ || elapsed(now, lastSuccess_) >= 30000);
  }
  bool heartbeat(uint32_t revision) const { return !force_ && revision == sent_; }
  void result(uint32_t now, uint32_t revision, bool success) {
    attempted_ = true; lastAttempt_ = now;
    if (success) { sent_ = revision; lastSuccess_ = now; force_ = false; }
  }
 private:
  bool up_ = false, force_ = true, attempted_ = false;
  uint32_t lastAttempt_ = 0, lastSuccess_ = 0, sent_ = 0;
};
bool encodeState(const Core& core, const SensorState& ir, const char* deviceId,
                 uint32_t uptime, int rssi, bool heartbeat, char* out, size_t capacity);
bool packetFits(const char* topic, size_t payloadLength, size_t packetCapacity);
struct Mapping { uint8_t readerForSlot[SlotCount]; };
bool validMapping(const Mapping& mapping);
bool encodeMappedState(const Core& core, const SensorState& ir, const Mapping& mapping,
                       const char* deviceId, uint32_t uptime, int rssi, bool heartbeat,
                       char* out, size_t capacity);
}
