Firmware compatibility correction, 2026-12-08. Compile/test only; not approved for deployment.

Evidence: `../observed/pi-runtime.md:6` records vault `Daily/2026-12-05.md`: all four
actual MFRC522-compatible readers passed SPI/tag reading with VersionReg `0x82`,
one after reseating/resoldering. The original `Readers.cpp` accepted only `0x91`
or `0x92`, rejecting the entire recorded reader set. The vault was not accessed
or the bench repeated during this task; the supplied observation is the evidence.

The policy now requires an exact expected version for each physical reader.
Supported expectations are `0x82`, `0x91`, `0x92`; any other value (including
unset `0x00` and bus-fault `0xFF`) invalidates the entire configuration. Startup
requires valid expectations in addition to the existing mapping/allowlist gates.
Initialization, recovery, and pre/post-scan checks all use the same policy.
A mismatch remains `unknown` / `reader_fault`, never a confirmed missing tag.

`OfflineConfig.h` and `OperatorConfig.example.h` keep hardware and network disabled
and all expected versions unset. There is no automatic adoption of a detected
version. Only the operator's later, separately validated configuration may supply
the expected bytes. Physical wiring and logical mapping values are unchanged.

| Physical reader index | CS / GPIO | Dec 5 evidence | Required before deployment |
| --- | --- | --- | --- |
| 0 | D2 / 4 | `0x82`, tag read passed | Operator re-measures version and confirms tag read |
| 1 | D3 / 0 | `0x82`, tag read passed | Operator re-measures version and confirms tag read |
| 2 | D4 / 2 | `0x82`, tag read passed | Operator re-measures version and confirms tag read |
| 3 | D8 / 15 | `0x82`, tag read passed | Operator re-measures version and confirms tag read |

Regression evidence is in `evidence/readers-red.log` and `evidence/tests.log`.
The RED run kept the original whitelist, adding only the expectation data/constructor
needed to supply the test policy. It compiled the real `Readers.cpp` and `Core.cpp`
with host-only Arduino/SPI/MFRC522 boundary substitutes. With all four expected
and observed versions `0x82`, `sh firmware/tools/test.sh` exited 1 because the first
slot was not known/present (reader fault). The same regression passes with the fix.
GREEN also covers mixed exact expectations, recognized-version mismatches,
`0x00`/`0xFF`, unexplained observed/configured versions, an invalid single config
entry, pre/post-scan mismatches, and fresh confirmation after recovery. The stubs
simulate responses; they cannot validate RF, SPI timing, electrical behavior or tags.
The pre-existing gateway tests replace transports/config loading and issue no
network requests. Build output is recorded in `evidence/build.log`.

Remaining gates, all unperformed here:

1. **Rollback before any later flash:** obtain and preserve the currently working
   deployed firmware image/source, board/toolchain/library versions and operator
   configuration locally; record their hashes and a reviewed restore procedure.
   Identify an authorized recovery method and verify that the saved image can
   restore all four readers on the unchanged wiring. No deployed image was read
   or rollback tested here. This checkout's base Git SHA is not a deployed-image
   backup. The old staged `0x91`/`0x92`-only build is not a usable fallback for the
   recorded `0x82` hardware.
2. **Every reader:** at a separately authorized staged bench, record index/CS,
   measured VersionReg, successful tag UID/read, operator, date and firmware hash
   for all four readers, including after cold boot. Only then replace each zero
   expectation with its own supported measured value. An unexplained version or
   failed read blocks deployment; do not broaden the accepted set to work around it.
3. **Placement and operation:** prove the physical-to-logical mapping using real
   placement/removal in each tray slot; configure actual per-reader allowlists.
   Check stationary tags, all readers together/crosstalk, lid-closed reads,
   cold boot, loss/recovery and stale-state behavior; establish the candidate 5 ms
   field-settle delay. No pin remapping is part of this correction. CS remains
   D2/D3/D4/D8, HSPI D5/D6/D7 and shared RST D1.
4. **Sensor/electrical gates:** verify actual IR wiring and both signal polarities
   before setting `irPolarityVerified`; this candidate reads IR on D0 and retains
   RST on D1, while the root README describes a different planned arrangement.
   Resolve that discrepancy before using hardware. The recorded power-rail issue,
   PIR/sound selectivity, ultrasonic no-ECHO trials, absent SG90 connection and
   STOP not tested against a real servo remain separate system release blockers;
   this version fix supplies no evidence for them.
5. **System release and rollback triggers:** keep network disabled until the
   existing gateway's loss of `known`/IR and unknown-to-missing alert behavior has
   an accepted staged contract, and reconnect/full-state/heartbeat behavior is
   validated with the real system. Stop deployment for any version/read failure,
   mapping error, false missing alert, boot/recovery failure or electrical/STOP
   failure; return to the verified saved working image/configuration or leave the
   candidate hardware/network disabled if no verified fallback is available.

Only `firmware/` is modified. No network, credentials, serial, upload, hardware,
exploit reproduction, commits or pushes are part of this task. The build script
forces `DF_USE_OPERATOR_CONFIG=0` and uses already installed packages. Run scripts
with `sh` (the supplied files are not executable); captured runs set `TMPDIR` to
`firmware/build/tmp` and `PYTHONDONTWRITEBYTECODE=1` to keep generated files here.
See `evidence/SHA256SUMS` for the offline binary and `evidence/source.sha256` for
the source/test/tool snapshot; `evidence/revision.txt` records the base Git SHA.
