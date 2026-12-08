#include "Core.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#define CHECK(x) do { if (!(x)) { std::fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #x); std::exit(1); } } while (0)

int main() {
  char uid[21];
  CHECK(df::normalizeUid("aa:bb:cc:dd", uid));
  CHECK(std::strcmp(uid, "AABBCCDD") == 0);
  CHECK(!df::normalizeUid("AA:BBCC:DD", uid));
  CHECK(!df::normalizeUid("AABBCCD", uid));
  CHECK(!df::normalizeUid("AABBCCGG", uid));
  std::puts("PASS UID normalization and malformed input rejection");

  // Synthetic UID test vectors only, unrelated to deployed tags.
  df::Allowlist lists[4] = {};
  lists[0].uids[0] = "aa:bb:cc:dd";
  lists[0].count = 1;
  lists[1].uids[0] = "01020304";
  lists[1].count = 1;
  df::Core core(lists);
  CHECK(!core.slot(0).known && !core.slot(0).present);
  CHECK(core.slot(0).reason == df::Reason::Boot);
  core.observe(0, df::Observation::Tag, "AABBCCDD", 100);
  CHECK(!core.slot(0).known);
  core.observe(0, df::Observation::Tag, "AA-BB-CC-DD", 500);
  CHECK(core.slot(0).known && core.slot(0).present);
  core.observe(1, df::Observation::Tag, "AABBCCDD", 100);
  core.observe(1, df::Observation::Tag, "AABBCCDD", 500);
  CHECK(core.slot(1).known && !core.slot(1).present);
  CHECK(core.slot(1).reason == df::Reason::WrongTag);
  CHECK(core.slot(1).uid[0] == '\0');
  CHECK(!core.slot(2).known); // An unconfigured reader must never infer absence.
  std::puts("PASS first boot, stable presence and strict per-reader identity");

  core.observe(0, df::Observation::Tag, "AABBCCDD", 900);
  CHECK(core.slot(0).present); // Repeated stationary observation stays present.
  core.observe(0, df::Observation::NoTag, nullptr, 1300);
  CHECK(!core.slot(0).known); // Pending absence is not confirmed missing.
  core.observe(0, df::Observation::NoTag, nullptr, 1700);
  CHECK(!core.slot(0).known);
  core.observe(0, df::Observation::NoTag, nullptr, 2500);
  CHECK(core.slot(0).known && !core.slot(0).present);
  CHECK(core.slot(0).reason == df::Reason::NoTag);
  core.observe(0, df::Observation::Fault, nullptr, 2600);
  CHECK(!core.slot(0).known && core.slot(0).reason == df::Reason::ReaderFault);
  core.observe(0, df::Observation::Tag, "AABBCCDD", 2700);
  CHECK(!core.slot(0).known);
  core.observe(0, df::Observation::Tag, "AABBCCDD", 3100);
  CHECK(core.slot(0).present);
  core.tick(5600);
  CHECK(!core.slot(0).known && !core.slot(0).present);
  CHECK(core.slot(0).reason == df::Reason::Stale);
  core.observe(0, df::Observation::Tag, "AABBCCDD", 5700);
  CHECK(!core.slot(0).known); // Fresh confirmation required after a sampling gap.
  df::Core wrap(lists);
  wrap.observe(0, df::Observation::NoTag, nullptr, 0xFFFFFF00u);
  wrap.observe(0, df::Observation::NoTag, nullptr, 0x00000100u);
  wrap.observe(0, df::Observation::NoTag, nullptr, 0x000003B0u);
  CHECK(wrap.slot(0).known && wrap.slot(0).reason == df::Reason::NoTag);
  std::puts("PASS stationary presence, debounced removal, reader loss, recovery, stale and wrap");

  df::Sensor unverified(false, false), ir(true, true);
  for (uint32_t t = 0; t <= 100; t += 10) {
    unverified.sample(false, t);
    ir.sample(true, t);
  }
  CHECK(!unverified.state().known);
  CHECK(ir.state().known && ir.state().active);
  CHECK(!core.slot(0).known); // IR never authenticates any slot.
  ir.sample(false, 110);
  CHECK(!ir.state().known);
  ir.sample(true, 120);
  ir.sample(false, 130);
  ir.sample(false, 170);
  CHECK(!ir.state().known);
  ir.sample(false, 210);
  CHECK(ir.state().known && !ir.state().active);
  ir.tick(460);
  CHECK(!ir.state().known);
  df::Sensor wrapIr(true, false);
  wrapIr.sample(false, 0xFFFFFFF0u);
  wrapIr.sample(false, 0x20u);
  wrapIr.sample(false, 0x40u);
  CHECK(wrapIr.state().known && wrapIr.state().active);
  std::puts("PASS IR unknown until verified and stable, bounce, stale and wrap");

  df::Retry retry(5000, 30000);
  CHECK(retry.due(0));
  retry.attempted(0xFFFFFF00u);
  CHECK(!retry.due(0x100u));
  CHECK(retry.due(0x1288u));
  retry.attempted(4744);
  CHECK(!retry.due(14743));
  CHECK(retry.due(14744));
  retry.reset();
  CHECK(retry.due(14744));
  df::Publisher pub;
  CHECK(!pub.due(0, 1));
  pub.connection(true);
  CHECK(pub.due(0, 1) && !pub.heartbeat(1));
  pub.result(0, 1, false);
  CHECK(!pub.due(999, 1) && pub.due(1000, 1));
  pub.result(1000, 1, true);
  CHECK(!pub.due(30999, 1));
  CHECK(pub.due(31000, 1) && pub.heartbeat(1));
  CHECK(pub.due(31000, 2) && !pub.heartbeat(2));
  pub.connection(false);
  CHECK(!pub.due(31000, 2));
  pub.connection(true);
  CHECK(pub.due(31000, 1) && !pub.heartbeat(1));
  pub.result(0xFFFFFF00u, 1, true);
  CHECK(!pub.due(0x100u, 2));
  CHECK(pub.due(0x2E8u, 2));
  std::puts("PASS reconnect backoff, full resync, failed-publish retry, rate limit, heartbeat and wrap");

  df::Core snapshot(lists);
  char payload[2048];
  df::SensorState unknown;
  CHECK(df::encodeState(snapshot, unknown, "bench-node", 123, -50, false, payload, sizeof(payload)));
  CHECK(std::strstr(payload, "\"slot1\":{\"item\":\"room_key\",\"present\":false,\"known\":false"));
  CHECK(std::strstr(payload, "\"slot4\":{\"item\":\"phone\""));
  CHECK(std::strstr(payload, "\"ir\":{\"state\":\"unknown\",\"active\":null}"));
  CHECK(!df::encodeState(snapshot, unknown, "bad\"id", 0, 0, false, payload, sizeof(payload)));
  CHECK(payload[0] == '\0');
  CHECK(!df::encodeState(snapshot, unknown, "bench-node", 0, 0, false, payload, 20));
  CHECK(payload[0] == '\0');
  CHECK(df::packetFits("bench/state", 100, 118));
  CHECK(!df::packetFits("bench/state", 100, 117));
  CHECK(!df::packetFits("bench/+", 100, 2048));
  CHECK(df::encodeState(snapshot, unknown, "bench-node", 123, -50, false, payload, sizeof(payload)));
  std::FILE* output = std::fopen("build/boot_state.json", "w");
  CHECK(output); std::fputs(payload, output); std::fclose(output);
  std::puts("PASS complete four-slot JSON, unknown sensor, invalid metadata and overflow rejection");

  CHECK(!df::validAllowlists(lists)); // Incomplete setup cannot enable hardware.
  df::Allowlist full[4] = {};
  const char* fake[4] = {"00000001", "00000002", "00000003", "00000004"};
  for (unsigned i = 0; i < 4; ++i) { full[i].count = 1; full[i].uids[0] = fake[i]; }
  CHECK(df::validAllowlists(full));
  full[3].uids[0] = "00:00:00:01";
  CHECK(!df::validAllowlists(full)); // Same tag cannot stand for two items.
  full[3].uids[0] = nullptr;
  CHECK(!df::validAllowlists(full));
  full[3].uids[0] = "00000004"; full[3].count = 5;
  CHECK(!df::validAllowlists(full));
  df::Core invalid(full);
  invalid.observe(3, df::Observation::Tag, "00000004", 100);
  invalid.observe(3, df::Observation::NoTag, nullptr, 5000);
  CHECK(!invalid.slot(3).known && invalid.slot(3).reason == df::Reason::Config);
  core.observe(0, df::Observation::Tag, "garbage", 6000);
  CHECK(!core.slot(0).known && core.slot(0).reason == df::Reason::ReaderFault);
  CHECK(df::normalizeUid("00 11 22 33 44 55 66", uid));
  CHECK(std::strcmp(uid, "00112233445566") == 0);
  CHECK(df::normalizeUid("00112233445566778899", uid));
  CHECK(!df::normalizeUid("00112233445566778899AA", uid));
  std::puts("PASS incomplete, duplicate, malformed and oversized operator allowlist rejection");

  // Keep observing across an entire millis() cycle. Continuous presence must not
  // briefly become unknown when the original confirmation timestamp wraps.
  df::Core longRun(full); // slot0 is configured; slot3 intentionally invalid.
  longRun.observe(0, df::Observation::Tag, "00000001", 100);
  longRun.observe(0, df::Observation::Tag, "00000001", 500);
  for (uint64_t t = 2500; t < 0x100000000ull; t += 2000)
    longRun.observe(0, df::Observation::Tag, "00000001", static_cast<uint32_t>(t));
  longRun.observe(0, df::Observation::Tag, "00000001", 100);
  CHECK(longRun.slot(0).known && longRun.slot(0).present);
  df::Retry flapping(5000, 30000);
  flapping.attempted(100);
  flapping.succeeded();
  CHECK(!flapping.due(101));
  CHECK(flapping.due(5100));
  std::puts("PASS continuous presence over 49 days and successful-then-dropped connection throttle");

  df::Sensor longIr(true, true);
  longIr.sample(true, 100);
  longIr.sample(true, 140);
  longIr.sample(true, 180);
  for (uint64_t t = 380; t < 0x100000000ull; t += 200)
    longIr.sample(true, static_cast<uint32_t>(t));
  longIr.sample(true, 100);
  CHECK(longIr.state().known && longIr.state().active);
  longIr.sample(false, 110);
  CHECK(!longIr.state().known);
  longIr.sample(false, 111); // A burst at the same instant cannot satisfy debounce.
  longIr.sample(false, 112);
  CHECK(!longIr.state().known);
  // All maximum-length UID records fit with maximum-length device ID and uptime.
  df::Allowlist maximum[4] = {};
  const char* maxUid[4] = {"00112233445566778899", "10112233445566778899",
                          "20112233445566778899", "30112233445566778899"};
  for (unsigned i = 0; i < 4; ++i) { maximum[i].count = 1; maximum[i].uids[0] = maxUid[i]; }
  df::Core maxCore(maximum);
  for (unsigned i = 0; i < 4; ++i) {
    maxCore.observe(i, df::Observation::Tag, maxUid[i], 0);
    maxCore.observe(i, df::Observation::Tag, maxUid[i], 400);
  }
  CHECK(df::encodeState(maxCore, longIr.state(), "12345678901234567890123456789012",
                        0xFFFFFFFFu, -100, true, payload, 1536));
  const size_t length = std::strlen(payload);
  CHECK(df::encodeState(maxCore, longIr.state(), "12345678901234567890123456789012",
                        0xFFFFFFFFu, -100, true, payload, length + 1));
  CHECK(!df::encodeState(maxCore, longIr.state(), "12345678901234567890123456789012",
                         0xFFFFFFFFu, -100, true, payload, length));
  CHECK(payload[0] == '\0');
  CHECK(!df::encodeState(maxCore, longIr.state(), "node", 0, 0, false, nullptr, 0));
  std::printf("PASS IR over 49 days, burst rejection and exact serialization boundary (%zu bytes)\n", length);

  const df::Mapping swap = {{1, 0, 3, 2}};
  const df::Mapping duplicate = {{0, 0, 2, 3}}, outside = {{0, 1, 2, 255}};
  CHECK(df::validMapping(swap));
  CHECK(!df::validMapping(duplicate) && !df::validMapping(outside));
  CHECK(df::encodeMappedState(maxCore, longIr.state(), swap, "node", 0, -50, false, payload, sizeof(payload)));
  CHECK(std::strstr(payload, "\"slot1\":{\"item\":\"room_key\",\"present\":true,\"known\":true,\"state\":\"present\",\"reason\":\"allowed\",\"uid\":\"10112233445566778899\"}"));
  CHECK(!df::encodeMappedState(maxCore, longIr.state(), duplicate, "node", 0, -50, false, payload, sizeof(payload)));
  CHECK(payload[0] == '\0');
  std::puts("PASS operator target permutation preserves physical allowlists and rejects invalid mapping");
}
