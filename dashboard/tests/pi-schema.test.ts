import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readTrayState } from '../src/pi/tray.ts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/gateway-mismatch.json', import.meta.url), 'utf8'));

test('valid gateway timestamp preserves its explicit timezone, not browser locale or receipt time', () => {
  const snapshot = readTrayState(fixture);
  assert.equal(snapshot.valid, true);
  assert.equal(snapshot.sourceMs, Date.UTC(2026, 11, 7, 21, 15, 41));
  assert.equal(snapshot.allPresent, false);
});

test('null, missing fields and unknown states never establish a complete or all-present tray', () => {
  const variants: unknown[] = [null, [], {}, { ...fixture, items: null }];
  for (const id of ['room_key', 'keychain', 'wallet', 'phone']) {
    for (const field of ['label', 'status', 'uid', 'last_seen']) {
      const raw = structuredClone(fixture);
      delete raw.items[id][field];
      variants.push(raw);
    }
    for (const status of [null, true, false, 'picked', 'unknown', 'PRESENT', '']) {
      const raw = structuredClone(fixture);
      raw.items[id].status = status;
      variants.push(raw);
    }
    const raw = structuredClone(fixture);
    delete raw.items[id];
    variants.push(raw);
  }
  for (const raw of variants) {
    const result = readTrayState(raw);
    assert.equal(result.valid, false, JSON.stringify(raw));
    assert.equal(result.items.length, 4);
    assert.equal(result.allPresent, null);
  }
});

test('bad, timezone-free and rollover timestamps cannot be made fresh by receiving them', () => {
  for (const updated_at of [null, '', 123, 'bad date', '2026-12-08 04:15:41', '2026-02-30 04:15:41 +07:00', '2026-12-08 24:15:41 +07:00', '2026-12-08 04:15:41 +25:00']) {
    const result = readTrayState({ ...fixture, updated_at });
    assert.equal(result.valid, false, String(updated_at));
    assert.equal(result.sourceMs, null);
  }
});

test('all_present must agree with four known states and cannot substitute for them', () => {
  for (const all_present of [true, null, 'false', undefined]) {
    const result = readTrayState({ ...fixture, all_present });
    assert.equal(result.valid, false);
    assert.equal(result.allPresent, null);
  }
  const raw = structuredClone(fixture);
  for (const item of Object.values(raw.items) as { status: string; uid: string; last_seen: string }[]) {
    item.status = 'present';
    item.uid = 'fixture-known';
    item.last_seen = '2026-12-08 04:15:41 +07:00';
  }
  raw.all_present = true;
  assert.equal(readTrayState(raw).allPresent, true);
});

test('a present status with null identity or observation fields cannot establish correctness', () => {
  for (const field of ['uid', 'last_seen']) {
    const raw = structuredClone(fixture);
    raw.items.room_key[field] = null;
    const result = readTrayState(raw);
    assert.equal(result.valid, false);
    assert.equal(result.items[0].status, 'unknown');
    assert.equal(result.allPresent, null);
  }
});
