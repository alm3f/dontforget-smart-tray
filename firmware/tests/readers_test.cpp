#include "Readers.h"
#include "OfflineConfig.h"
#include <cstdio>
#include <cstdlib>
#define CHECK(x) do { if (!(x)) { std::fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #x); std::exit(1); } } while (0)

namespace fake {
uint32_t now = 0;
byte version[4] = {};
int versionAfterScan[4] = {-1, -1, -1, -1};
unsigned scans[4] = {};
}
FakeSPI SPI;

namespace {
const df::Allowlist Lists[4] = {
  {{"00000001", nullptr, nullptr, nullptr}, 1},
  {{"00000002", nullptr, nullptr, nullptr}, 1},
  {{"00000003", nullptr, nullptr, nullptr}, 1},
  {{"00000004", nullptr, nullptr, nullptr}, 1},
};
const df::ReaderVersions Bench = {{0x82, 0x82, 0x82, 0x82}};

void reset(const df::ReaderVersions& observed) {
  fake::now = 0;
  for (unsigned i = 0; i < 4; ++i) {
    fake::version[i] = observed.expected[i];
    fake::versionAfterScan[i] = -1;
    fake::scans[i] = 0;
  }
}
void cycle(Readers& readers, df::Core& core) {
  for (unsigned i = 0; i < 4; ++i) {
    fake::now += 100;
    readers.poll(core, fake::now);
  }
}
void checkState(const df::Core& core, unsigned i, bool accepted) {
  const auto& slot = core.slot(i);
  if (slot.known != accepted || slot.present != accepted)
    std::fprintf(stderr, "reader %u: expected known/present=%d; actual known=%d present=%d reason=%d\n",
                 i, accepted, slot.known, slot.present, static_cast<int>(slot.reason));
  CHECK(slot.known == accepted);
  CHECK(slot.present == accepted);
  CHECK(slot.reason == (accepted ? df::Reason::Allowed : df::Reason::ReaderFault));
}
void checkVersions(const df::ReaderVersions& expected, const df::ReaderVersions& observed,
                   unsigned acceptedMask) {
  reset(observed);
  df::Core core(Lists);
  Readers readers(expected);
  readers.begin();
  cycle(readers, core);
  cycle(readers, core);
  for (unsigned i = 0; i < 4; ++i) {
    const bool accepted = (acceptedMask & (1u << i)) != 0;
    checkState(core, i, accepted);
    CHECK(accepted ? fake::scans[i] == 2 : fake::scans[i] == 0);
  }
}
}

int main() {
  static_assert(!config::enableHardware && !config::enableNetwork,
                "Default host/build fixture must remain offline with hardware disabled");
  CHECK(!df::validReaderVersions(config::readerVersions));
  checkVersions(config::readerVersions, Bench, 0);
  CHECK(!df::readerVersionMatches(Bench, 4, 0x82));
  CHECK(!df::readerVersionMatches(Bench, static_cast<unsigned>(-1), 0x82));
  std::puts("PASS default versions remain unset and invalid reader indices fail closed");
  // Recorded Dec 5 bench: all four actual boards read tags with VersionReg 0x82.
  checkVersions(Bench, Bench, 15);
  std::puts("PASS explicitly configured/matching 0x82 reads on all four physical reader indices");

  const df::ReaderVersions mixed = {{0x82, 0x91, 0x92, 0x82}};
  checkVersions(mixed, mixed, 15);
  checkVersions(mixed, {{0x91, 0x92, 0x82, 0x82}}, 8);
  checkVersions(Bench, {{0x91, 0x92, 0x91, 0x92}}, 0);
  checkVersions({{0x91, 0x92, 0x91, 0x92}}, Bench, 0);
  std::puts("PASS exact per-reader versions; other recognized versions cannot substitute");

  checkVersions(Bench, {{0x00, 0xFF, 0x12, 0x90}}, 0);
  checkVersions({{0x00, 0x00, 0x00, 0x00}}, {{0x00, 0x00, 0x00, 0x00}}, 0);
  checkVersions({{0xFF, 0xFF, 0xFF, 0xFF}}, {{0xFF, 0xFF, 0xFF, 0xFF}}, 0);
  checkVersions({{0x12, 0x12, 0x12, 0x12}}, {{0x12, 0x12, 0x12, 0x12}}, 0);
  // Any invalid entry invalidates the whole policy, including otherwise matching readers.
  checkVersions({{0x82, 0x82, 0x82, 0x00}}, Bench, 0);
  checkVersions({{0x82, 0x82, 0x82, 0xFF}}, Bench, 0);
  checkVersions({{0x82, 0x82, 0x82, 0x12}}, Bench, 0);
  std::puts("PASS 0x00/0xFF, unexplained observed/configured versions and incomplete config fail closed");

  reset(Bench);
  df::Core core(Lists);
  Readers readers(Bench);
  readers.begin();
  cycle(readers, core);
  cycle(readers, core);
  for (unsigned i = 0; i < 4; ++i) checkState(core, i, true);
  // A register mismatch before scanning invalidates previously confirmed presence.
  fake::version[0] = 0x91;
  cycle(readers, core);
  checkState(core, 0, false);
  CHECK(fake::scans[0] == 2);
  // It must also be checked after scanning, before reporting a successful tag.
  fake::versionAfterScan[1] = 0xFF;
  cycle(readers, core);
  checkState(core, 1, false);
  for (unsigned i = 2; i < 4; ++i) checkState(core, i, true);
  // After recovery there must be fresh confirmation, never immediate trusted presence.
  fake::version[0] = 0x82;
  fake::version[1] = 0x82;
  fake::versionAfterScan[1] = -1;
  fake::now += 5000;
  cycle(readers, core);
  checkState(core, 0, false);
  checkState(core, 1, false);
  cycle(readers, core);
  CHECK(!core.slot(0).known && !core.slot(1).known);
  cycle(readers, core);
  for (unsigned i = 0; i < 4; ++i) checkState(core, i, true);
  std::puts("PASS pre/post-scan mismatch faults and recovery requires fresh confirmation");
}
