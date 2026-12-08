#include "Core.h"
#include <cstring>
#include <cstdio>
#include <cstdarg>

namespace df {
bool validReaderVersions(const ReaderVersions& versions) {
  for (auto expected : versions.expected)
    if (expected != 0x82 && expected != 0x91 && expected != 0x92) return false;
  return true;
}

bool readerVersionMatches(const ReaderVersions& versions, unsigned reader, uint8_t observed) {
  return reader < SlotCount && validReaderVersions(versions) &&
    observed == versions.expected[reader];
}

bool normalizeUid(const char* input, char (&out)[21]) {
  out[0] = '\0';
  if (!input) return false;
  // Accept contiguous hex or uniformly separated two-digit bytes. No trimming.
  char tmp[21] = {};
  unsigned n = 0, group = 0;
  char separator = 0;
  for (const char* p = input; *p; ++p) {
    char c = *p;
    if (c == ':' || c == '-' || c == ' ') {
      if (group != 2 || (separator && separator != c) || !p[1]) return false;
      separator = c;
      group = 0;
      continue;
    }
    if (c >= 'a' && c <= 'f') c = static_cast<char>(c - 'a' + 'A');
    if (!((c >= '0' && c <= '9') || (c >= 'A' && c <= 'F')) || n == 20) return false;
    tmp[n++] = c;
    ++group;
    if (separator && group > 2) return false;
  }
  if ((separator && group != 2) || !(n == 8 || n == 14 || n == 20)) return false;
  std::memcpy(out, tmp, sizeof(tmp));
  return true;
}

Core::Core(const Allowlist (&lists)[SlotCount]) {
  for (unsigned i = 0; i < SlotCount; ++i) {
    auto& t = tracks_[i];
    t.count = lists[i].count;
    t.configured = t.count > 0 && t.count <= MaxAllowed;
    for (unsigned j = 0; t.configured && j < t.count; ++j) {
      t.configured = normalizeUid(lists[i].uids[j], t.allowed[j]);
      for (unsigned k = 0; t.configured && k < j; ++k)
        if (!std::strcmp(t.allowed[k], t.allowed[j])) t.configured = false;
    }
    if (!t.configured) set(i, false, false, Reason::Config);
  }
}

bool validAllowlists(const Allowlist (&lists)[SlotCount]) {
  char normalized[SlotCount * MaxAllowed][21] = {};
  unsigned n = 0;
  for (unsigned i = 0; i < SlotCount; ++i) {
    if (lists[i].count == 0 || lists[i].count > MaxAllowed) return false;
    for (unsigned j = 0; j < lists[i].count; ++j) {
      if (!normalizeUid(lists[i].uids[j], normalized[n])) return false;
      for (unsigned k = 0; k < n; ++k)
        if (!std::strcmp(normalized[k], normalized[n])) return false;
      ++n;
    }
  }
  return true;
}

void Core::set(unsigned i, bool known, bool present, Reason reason, const char* uid) {
  auto& s = slots_[i];
  if (s.known == known && s.present == present && s.reason == reason && !std::strcmp(s.uid, uid)) return;
  s.known = known; s.present = present; s.reason = reason;
  std::strcpy(s.uid, uid);
  ++revision_;
}

void Core::observe(unsigned i, Observation observation, const char* rawUid, uint32_t now) {
  if (i >= SlotCount) return;
  auto& t = tracks_[i];
  if (!t.configured) return;
  if (t.sampled && elapsed(now, t.last) >= StaleMs) t.hits = 0;
  t.sampled = true; t.last = now;
  char uid[21] = {};
  if (observation == Observation::Fault ||
      (observation == Observation::Tag && !normalizeUid(rawUid, uid))) {
    t.hits = 0;
    set(i, false, false, Reason::ReaderFault);
    return;
  }
  Reason candidate = observation == Observation::NoTag ? Reason::NoTag : Reason::WrongTag;
  if (observation == Observation::Tag) {
    for (unsigned j = 0; j < t.count; ++j)
      if (!std::strcmp(t.allowed[j], uid)) candidate = Reason::Allowed;
  }
  // Only an allowed identity is retained. Unknown/wrong UIDs never leave this call.
  if (candidate != Reason::Allowed) uid[0] = '\0';
  if (!t.hits || candidate != t.candidate || std::strcmp(uid, t.candidateUid)) {
    t.candidate = candidate; t.since = now; t.hits = 1;
    t.confirmed = false;
    std::strcpy(t.candidateUid, uid);
  } else if (t.hits < 3) ++t.hits;
  const bool absent = candidate == Reason::NoTag;
  if (t.confirmed || (t.hits >= (absent ? 3u : 2u) && elapsed(now, t.since) >= (absent ? 1200u : 200u))) {
    t.confirmed = true;
    set(i, true, candidate == Reason::Allowed, candidate, uid);
  } else
    set(i, false, false, Reason::Confirming);
}

void Core::tick(uint32_t now) {
  for (unsigned i = 0; i < SlotCount; ++i) {
    auto& t = tracks_[i];
    if (t.configured && t.sampled && elapsed(now, t.last) >= StaleMs) {
      t.hits = 0;
      set(i, false, false, Reason::Stale);
    }
  }
}

void Sensor::set(bool known, bool active) {
  if (state_.known != known || state_.active != active) {
    state_.known = known; state_.active = active; ++revision_;
  }
}
void Sensor::sample(bool high, uint32_t now) {
  if (!verified_) return;
  if (sampled_ && elapsed(now, last_) < 10) return;
  if (sampled_ && elapsed(now, last_) >= 250) hits_ = 0;
  sampled_ = true; last_ = now;
  if (!hits_ || high != candidate_) {
    candidate_ = high; since_ = now; hits_ = 1;
    confirmed_ = false;
  } else if (hits_ < 3) ++hits_;
  if (confirmed_ || (hits_ >= 3 && elapsed(now, since_) >= 80)) {
    confirmed_ = true;
    set(true, high == activeHigh_);
  }
  else set(false, false);
}
void Sensor::tick(uint32_t now) {
  if (sampled_ && elapsed(now, last_) >= 250) {
    hits_ = 0;
    set(false, false);
  }
}

namespace {
bool safeText(const char* text, size_t maximum, bool topic) {
  if (!text || !*text) return false;
  size_t n = 0;
  for (; *text; ++text) {
    const char c = *text;
    if (++n > maximum || !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') || c == '_' || c == '-' || (topic && c == '/'))) return false;
  }
  return true;
}
struct Writer {
  char* out;
  size_t capacity, used = 0;
  bool ok = true;
  Writer(char* buffer, size_t size) : out(buffer), capacity(size) {}
  void add(const char* format, ...) {
    if (!ok) return;
    va_list args;
    va_start(args, format);
    const int n = std::vsnprintf(out + used, capacity - used, format, args);
    va_end(args);
    if (n < 0 || static_cast<size_t>(n) >= capacity - used) ok = false;
    else used += static_cast<size_t>(n);
  }
};
const char* reasonText(Reason reason) {
  switch (reason) {
    case Reason::Boot: return "boot";
    case Reason::Confirming: return "confirming";
    case Reason::Allowed: return "allowed";
    case Reason::NoTag: return "no_tag";
    case Reason::WrongTag: return "wrong_tag";
    case Reason::ReaderFault: return "reader_fault";
    case Reason::Stale: return "stale";
    case Reason::Config: return "config";
  }
  return "unknown";
}
}

bool validMapping(const Mapping& mapping) {
  unsigned mask = 0;
  for (auto reader : mapping.readerForSlot) {
    if (reader >= SlotCount || (mask & (1u << reader))) return false;
    mask |= 1u << reader;
  }
  return true;
}

bool encodeState(const Core& core, const SensorState& ir, const char* deviceId,
                 uint32_t uptime, int rssi, bool heartbeat, char* out, size_t capacity) {
  const Mapping identity = {{0, 1, 2, 3}}; // Host fixture helper only; device passes operator mapping.
  return encodeMappedState(core, ir, identity, deviceId, uptime, rssi, heartbeat, out, capacity);
}

bool encodeMappedState(const Core& core, const SensorState& ir, const Mapping& mapping,
                       const char* deviceId, uint32_t uptime, int rssi, bool heartbeat,
                       char* out, size_t capacity) {
  if (!out || !capacity) return false;
  out[0] = '\0';
  if (!safeText(deviceId, 32, false) || !validMapping(mapping)) return false;
  Writer w(out, capacity);
  w.add("{\"type\":\"state\",\"schema\":1,\"device_id\":\"%s\",\"uptime_ms\":%lu,\"heartbeat\":%s,\"rssi\":%d,\"slots\":{",
        deviceId, static_cast<unsigned long>(uptime), heartbeat ? "true" : "false", rssi);
  const char* items[4] = {"room_key", "keychain", "wallet", "phone"};
  for (unsigned i = 0; i < SlotCount; ++i) {
    const auto& s = core.slot(mapping.readerForSlot[i]);
    w.add("%s\"slot%u\":{\"item\":\"%s\",\"present\":%s,\"known\":%s,\"state\":\"%s\",\"reason\":\"%s\",\"uid\":\"%s\"}",
          i ? "," : "", i + 1, items[i], s.present ? "true" : "false", s.known ? "true" : "false",
          !s.known ? "unknown" : s.present ? "present" : "missing", reasonText(s.reason), s.uid);
  }
  w.add("},\"ir\":{\"state\":\"%s\",\"active\":%s}}",
        !ir.known ? "unknown" : ir.active ? "obstacle" : "clear",
        !ir.known ? "null" : ir.active ? "true" : "false");
  if (!w.ok) out[0] = '\0';
  return w.ok;
}

bool packetFits(const char* topic, size_t payloadLength, size_t packetCapacity) {
  if (!safeText(topic, 96, true)) return false;
  // PubSubClient 2.8 requires max header (5), topic length field (2), topic and payload.
  const size_t overhead = 7 + std::strlen(topic);
  return overhead <= packetCapacity && payloadLength <= packetCapacity - overhead;
}
}
