import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { acceptTray, emptyTrayState, failTray, getTrayView } from '../src/pi/state.ts';

const raw = JSON.parse(readFileSync(new URL('./fixtures/gateway-mismatch.json', import.meta.url), 'utf8'));
const source = Date.UTC(2026, 11, 7, 21, 15, 41);
const clock = (age = 0) => ({ wallMs: source + age, monoMs: 10_000 + age });

test('startup has four unknown slots and cannot claim current data', () => {
  const view = getTrayView(emptyTrayState(), clock());
  assert.equal(view.freshness, 'waiting');
  assert.deepEqual(view.items.map((item) => item.status), ['unknown', 'unknown', 'unknown', 'unknown']);
  assert.equal(view.allPresent, null);
});

test('source heartbeat becomes explicitly stale after 90 seconds, including between polls', () => {
  const state = acceptTray(emptyTrayState(), raw, clock());
  assert.equal(getTrayView(state, clock(30_000)).freshness, 'fresh');
  assert.equal(getTrayView(state, clock(90_000)).freshness, 'fresh');
  const view = getTrayView(state, clock(90_001));
  assert.equal(view.freshness, 'stale');
  assert.equal(view.lastKnown, true);
  assert.equal(view.allPresent, null);
  assert.equal(view.items[1].status, 'missing');
});

test('successful re-fetch of unchanged old source data never resets heartbeat age', () => {
  let state = acceptTray(emptyTrayState(), raw, clock());
  state = acceptTray(state, raw, clock(90_001));
  assert.equal(getTrayView(state, clock(90_001)).freshness, 'stale');
});

test('failed fetch, malformed payload and invalid timestamp immediately mark cached values last known', () => {
  const good = acceptTray(emptyTrayState(), raw, clock());
  const states = [
    failTray(good, 'Fetch failed'),
    acceptTray(good, null, clock(1)),
    acceptTray(good, { ...raw, updated_at: 'invalid' }, clock(1)),
    acceptTray(good, { ...raw, items: {} }, clock(1)),
  ];
  for (const state of states) {
    const view = getTrayView(state, clock(1));
    assert.equal(view.freshness, 'stale');
    assert.equal(view.lastKnown, true);
    assert.equal(view.updatedAt, raw.updated_at);
    assert.equal(view.allPresent, null);
  }
  assert.equal(getTrayView(failTray(emptyTrayState(), 'Fetch failed'), clock()).freshness, 'stale');
});

test('future source, source regression and unsynchronized startup clock cannot establish freshness', () => {
  const future = acceptTray(emptyTrayState(), raw, { wallMs: source - 1, monoMs: 0 });
  assert.equal(getTrayView(future, clock()).freshness, 'stale');
  const epoch = acceptTray(emptyTrayState(), raw, { wallMs: 0, monoMs: 0 });
  assert.equal(getTrayView(epoch, clock()).freshness, 'stale');
  const good = acceptTray(emptyTrayState(), raw, clock());
  const regressed = acceptTray(good, { ...raw, updated_at: '2026-12-08 04:15:40 +07:00' }, clock(1));
  assert.equal(getTrayView(regressed, clock(1)).freshness, 'stale');
  assert.equal(getTrayView(regressed, clock(1)).updatedAt, raw.updated_at);
});

test('wall clock rollback and monotonic rollback cannot refresh cached source data', () => {
  const state = acceptTray(emptyTrayState(), raw, clock());
  assert.equal(getTrayView(state, { wallMs: source - 1, monoMs: 11_000 }).freshness, 'stale');
  assert.equal(getTrayView(state, { wallMs: source + 1, monoMs: 0 }).freshness, 'stale');
  // Even a wall clock that freezes cannot hide elapsed monotonic time.
  assert.equal(getTrayView(state, { wallMs: source, monoMs: 100_001 }).freshness, 'stale');
});

test('repeated cached responses cannot erase monotonic age when the display wall clock freezes', () => {
  let state = acceptTray(emptyTrayState(), raw, clock());
  for (const monoMs of [40_000, 70_000, 100_001]) {
    state = acceptTray(state, raw, { wallMs: source, monoMs });
  }
  assert.equal(getTrayView(state, { wallMs: source, monoMs: 100_001 }).freshness, 'stale');
});
