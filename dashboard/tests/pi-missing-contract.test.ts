import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readTrayState } from '../src/pi/tray.ts';
import { acceptTray, emptyTrayState, getTrayView, type TrayView } from '../src/pi/state.ts';
import { startPiMonitor } from '../src/pi/monitor.ts';

const raw = JSON.parse(readFileSync(new URL('./fixtures/gateway-empty-missing.json', import.meta.url), 'utf8'));
const clock = { wallMs: Date.UTC(2026, 11, 7, 21, 49, 28), monoMs: 1000 };
const ids = ['room_key', 'keychain', 'wallet', 'phone'] as const;

test('gateway empty UID and Never contract preserves four missing slots as a fresh observation', () => {
  const snapshot = readTrayState(raw);
  assert.deepEqual(snapshot.items.map((item) => item.status), ['missing', 'missing', 'missing', 'missing']);
  assert.equal(snapshot.valid, true);
  assert.equal(snapshot.allPresent, false);
  assert.equal(snapshot.sourceMs, clock.wallMs);
  const view = getTrayView(acceptTray(emptyTrayState(), raw, clock), clock);
  assert.equal(view.freshness, 'fresh');
  assert.equal(view.lastKnown, false);
  assert.equal(view.allPresent, false);
  assert.deepEqual(view.items.map((item) => item.status), ['missing', 'missing', 'missing', 'missing']);
});

test('the real config and polling path accepts the sanitized missing contract without becoming stale', async () => {
  const views: TrayView[] = [];
  const reads: string[] = [];
  const stop = startPiMonitor({
    pageUrl: 'http://offline.invalid/pi.html',
    clock: () => clock,
    schedule: () => () => {},
    fetcher: async (url, init) => {
      assert.equal(init?.method, 'GET');
      reads.push(String(url));
      if (String(url) === 'http://offline.invalid/pi-config.json') return Response.json({ endpoint: '/tray_state.json' });
      assert.equal(String(url), 'http://offline.invalid/tray_state.json');
      return Response.json(raw);
    },
    onChange: (view) => views.push(view),
  });
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(reads, ['http://offline.invalid/pi-config.json', 'http://offline.invalid/tray_state.json']);
    assert.equal(views.at(-1)?.freshness, 'fresh');
    assert.equal(views.at(-1)?.allPresent, false);
    assert.deepEqual(views.at(-1)?.items.map((item) => item.status), ['missing', 'missing', 'missing', 'missing']);
  } finally {
    stop();
  }
});

test('missing slots still accept canonical nulls and previously observed identities and times', () => {
  for (const id of ids) {
    for (const uid of [null, '', 'sanitized-known-uid']) {
      for (const last_seen of [null, 'Never', '2026-12-08T04:48:00+07:00']) {
        const input = structuredClone(raw);
        Object.assign(input.items[id], { uid, last_seen });
        const snapshot = readTrayState(input);
        assert.equal(snapshot.valid, true, `${id}: ${JSON.stringify({ uid, last_seen })}`);
        assert.equal(snapshot.items.find((item) => item.id === id)?.status, 'missing');
        assert.equal(snapshot.allPresent, false);
      }
    }
  }
});

test('present requires a nonempty UID and valid last_seen; missing aliases never prove presence', () => {
  const present = structuredClone(raw);
  present.all_present = true;
  for (const id of ids) {
    Object.assign(present.items[id], { status: 'present', uid: `sanitized-${id}`, last_seen: raw.updated_at });
  }
  assert.equal(readTrayState(present).valid, true);
  assert.equal(getTrayView(acceptTray(emptyTrayState(), present, clock), clock).allPresent, true);

  for (const id of ids) {
    for (const fields of [
      { uid: '' }, { uid: null }, { uid: ' ' }, { uid: false }, { uid: 'x'.repeat(257) },
      { last_seen: 'Never' }, { last_seen: null }, { last_seen: '' },
      { uid: '', last_seen: 'Never' },
    ]) {
      const input = structuredClone(present);
      Object.assign(input.items[id], fields);
      const snapshot = readTrayState(input);
      assert.equal(snapshot.valid, false, `${id}: ${JSON.stringify(fields)}`);
      assert.equal(snapshot.items.find((item) => item.id === id)?.status, 'unknown');
      assert.equal(snapshot.allPresent, null);
      const view = getTrayView(acceptTray(emptyTrayState(), input, clock), clock);
      assert.equal(view.freshness, 'stale');
      assert.equal(view.allPresent, null);
    }
  }
});

test('missing accepts only exact aliases and rejects invalid or future last_seen timestamps', () => {
  for (const id of ids) {
    for (const last_seen of [
      '', 'never', 'NEVER', ' Never ', 'null', 'invalid', 0, false, {}, [],
      '2026-12-08 04:48:00', '2026-02-30 04:48:00 +07:00',
      '2026-12-08 04:49:29 +07:00', '2026-12-07T21:49:28.001Z',
    ]) {
      const input = structuredClone(raw);
      input.items[id].last_seen = last_seen;
      const snapshot = readTrayState(input);
      assert.equal(snapshot.valid, false, `${id}: ${JSON.stringify(last_seen)}`);
      assert.equal(snapshot.items.find((item) => item.id === id)?.status, 'unknown');
      assert.equal(snapshot.allPresent, null);
    }
    for (const uid of [' ', '\t', false, 0, {}, [], 'x'.repeat(257)]) {
      const input = structuredClone(raw);
      input.items[id].uid = uid;
      assert.equal(readTrayState(input).valid, false, `${id}: ${JSON.stringify(uid)}`);
    }
  }
});

test('missing aliases cannot validate an invalid or future gateway heartbeat', () => {
  for (const updated_at of ['Never', 'invalid', '2026-02-30 04:49:28 +07:00', '2026-12-08 04:49:29 +07:00']) {
    const view = getTrayView(acceptTray(emptyTrayState(), { ...raw, updated_at }, clock), clock);
    assert.equal(view.freshness, 'stale', updated_at);
    assert.equal(view.allPresent, null);
  }
});

test('explicit per-slot unknown already fails closed at startup and invalidates cached observations', () => {
  const known = acceptTray(emptyTrayState(), raw, clock);
  for (const id of ids) {
    for (const all_present of [false, true]) {
      const input = structuredClone(raw);
      input.all_present = all_present;
      // Even otherwise complete producer fields cannot turn unknown into missing or present.
      Object.assign(input.items[id], { status: 'unknown', uid: `sanitized-${id}`, last_seen: raw.updated_at });
      const snapshot = readTrayState(input);
      assert.equal(snapshot.valid, false, id);
      assert.equal(snapshot.items.find((item) => item.id === id)?.status, 'unknown');
      assert.equal(snapshot.allPresent, null);
      for (const initial of [emptyTrayState(), known]) {
        const view = getTrayView(acceptTray(initial, input, clock), clock);
        assert.equal(view.freshness, 'stale');
        assert.equal(view.allPresent, null);
        assert.equal(view.lastKnown, initial === known);
        assert.deepEqual(view.items.map((item) => item.status), initial === known
          ? ['missing', 'missing', 'missing', 'missing'] : ['unknown', 'unknown', 'unknown', 'unknown']);
      }
    }
  }
});
