export const PI_ITEMS = [
  { id: 'room_key', label: 'Room key · กุญแจห้อง' },
  { id: 'keychain', label: 'Keychain · พวงกุญแจ' },
  { id: 'wallet', label: 'Wallet · กระเป๋าสตางค์' },
  { id: 'phone', label: 'Phone · โทรศัพท์' },
] as const;

export type PiItemId = typeof PI_ITEMS[number]['id'];
export type Detection = 'present' | 'missing' | 'unknown';

export interface PiItem {
  id: PiItemId;
  label: string;
  status: Detection;
}

export interface TraySnapshot {
  items: PiItem[];
  gateway: string | null;
  updatedAt: string | null;
  sourceMs: number | null;
  allPresent: boolean | null;
  rssi: number | null;
  valid: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function readTrayState(raw: unknown) {
  const root = record(raw);
  const rawItems = record(root.items);
  const sourceMs = parseTimestamp(root.updated_at);
  let valid = typeof root.gateway === 'string' && root.gateway.trim().length > 0
    && root.gateway.length <= 128 && sourceMs !== null && typeof root.all_present === 'boolean';
  const items = PI_ITEMS.map((meta): PiItem => {
    const entry = record(rawItems[meta.id]);
    const lastSeen = parseTimestamp(entry.last_seen);
    const knownUid = typeof entry.uid === 'string' && entry.uid.trim().length > 0 && entry.uid.length <= 256;
    const missing = entry.status === 'missing';
    const complete = typeof entry.label === 'string' && entry.label.trim().length > 0 && entry.label.length <= 128
      // The gateway uses empty UID / Never for missing items; neither proves presence.
      && (entry.uid === null || knownUid || (missing && entry.uid === ''))
      && (entry.last_seen === null || (missing && entry.last_seen === 'Never')
        || (lastSeen !== null && sourceMs !== null && lastSeen <= sourceMs))
      && (entry.status !== 'present' || (knownUid && lastSeen !== null));
    const status: Detection = complete && (entry.status === 'present' || entry.status === 'missing')
      ? entry.status : 'unknown';
    if (status === 'unknown') valid = false;
    return { ...meta, status };
  });
  const detectedAll = items.every((item) => item.status === 'present');
  if (root.all_present !== detectedAll) valid = false;
  if (root.rssi !== undefined && (typeof root.rssi !== 'number' || !Number.isFinite(root.rssi))) valid = false;
  return {
    items,
    gateway: typeof root.gateway === 'string' ? root.gateway : null,
    updatedAt: typeof root.updated_at === 'string' ? root.updated_at : null,
    sourceMs,
    allPresent: valid ? detectedAll : null,
    rssi: typeof root.rssi === 'number' && Number.isFinite(root.rssi) ? root.rssi : null,
    valid,
  } satisfies TraySnapshot;
}

// Only explicit offsets are accepted. Calendar round-tripping rejects Date.parse rollovers.
export function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))? ?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = '', zone] = match;
  const fields = [year, month, day, hour, minute, second].map(Number);
  const [y, mo, d, h, mi, s] = fields;
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const local = Date.UTC(y, mo - 1, d, h, mi, s, Number(fraction.padEnd(3, '0')));
  const check = new Date(local);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const offsetHour = zone === 'Z' ? 0 : Number(zone.slice(1, 3));
  const offsetMinute = zone === 'Z' ? 0 : Number(zone.slice(4, 6));
  if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) return null;
  const sign = zone.startsWith('-') ? -1 : 1;
  return local - sign * (offsetHour * 60 + offsetMinute) * 60_000;
}
