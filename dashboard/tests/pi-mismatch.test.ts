import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readTrayState } from '../src/pi/tray.ts';

test('gateway root fixture maps all four true identities and tray detection states', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/gateway-mismatch.json', import.meta.url), 'utf8'));
  const snapshot = readTrayState(raw);
  assert.deepEqual(snapshot.items.map(({ id, label, status }) => ({ id, label, status })), [
    { id: 'room_key', label: 'Room key · กุญแจห้อง', status: 'present' },
    { id: 'keychain', label: 'Keychain · พวงกุญแจ', status: 'missing' },
    { id: 'wallet', label: 'Wallet · กระเป๋าสตางค์', status: 'present' },
    { id: 'phone', label: 'Phone · โทรศัพท์', status: 'missing' },
  ]);
});
