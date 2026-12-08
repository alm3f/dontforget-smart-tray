import { PI_ITEMS, readTrayState, type PiItem, type TraySnapshot } from './tray.ts';

export const HEARTBEAT_MS = 30_000;
export const STALE_AFTER_MS = 90_000;

export interface Clock {
  wallMs: number;
  monoMs: number;
}

export interface TrayState {
  snapshot: TraySnapshot | null;
  received: Clock | null;
  sourceAgeMs: number | null;
  error: string | null;
}

export interface TrayView {
  freshness: 'waiting' | 'fresh' | 'stale';
  reason: string;
  lastKnown: boolean;
  items: PiItem[];
  gateway: string | null;
  updatedAt: string | null;
  ageSeconds: number | null;
  allPresent: boolean | null;
  rssi: number | null;
}

export function emptyTrayState(): TrayState {
  return { snapshot: null, received: null, sourceAgeMs: null, error: null };
}

export function failTray(state: TrayState, reason: string): TrayState {
  return { ...state, error: reason };
}

function clockValid(clock: Clock): boolean {
  // A Pi booted at the Unix epoch must synchronize its clock before trusting data.
  return Number.isFinite(clock.wallMs) && clock.wallMs >= Date.UTC(2020, 0, 1)
    && Number.isFinite(clock.monoMs) && clock.monoMs >= 0;
}

export function acceptTray(state: TrayState, raw: unknown, clock: Clock): TrayState {
  const snapshot = readTrayState(raw);
  if (!snapshot.valid || snapshot.sourceMs === null) {
    return failTray(state, 'Invalid gateway data or timestamp · ข้อมูลหรือเวลาจากถาดไม่ถูกต้อง');
  }
  if (!clockValid(clock) || snapshot.sourceMs > clock.wallMs
    || (state.received && (clock.wallMs < state.received.wallMs || clock.monoMs < state.received.monoMs))
    || (state.snapshot?.sourceMs !== null && state.snapshot?.sourceMs !== undefined && snapshot.sourceMs < state.snapshot.sourceMs)) {
    return failTray(state, 'Clock mismatch · กรุณาตรวจสอบเวลาของจอและเกตเวย์');
  }
  let sourceAgeMs = clock.wallMs - snapshot.sourceMs;
  if (state.received && state.snapshot?.sourceMs !== null && state.snapshot?.sourceMs !== undefined && state.sourceAgeMs !== null) {
    sourceAgeMs = Math.max(sourceAgeMs, state.sourceAgeMs + clock.monoMs - state.received.monoMs
      - (snapshot.sourceMs - state.snapshot.sourceMs));
  }
  return { snapshot, received: { ...clock }, sourceAgeMs, error: null };
}

export function getTrayView(state: TrayState, clock: Clock): TrayView {
  const { snapshot, received } = state;
  let reason = state.error ?? '';
  let ageMs: number | null = null;
  if (!clockValid(clock) || (received && (clock.wallMs < received.wallMs || clock.monoMs < received.monoMs))) {
    reason = 'Clock mismatch · กรุณาตรวจสอบเวลาของจอและเกตเวย์';
  } else if (snapshot?.sourceMs !== null && snapshot?.sourceMs !== undefined && received) {
    // Receipt time never replaces source time; monotonic age survives a frozen wall clock.
    ageMs = Math.max(clock.wallMs - snapshot.sourceMs,
      (state.sourceAgeMs ?? received.wallMs - snapshot.sourceMs) + clock.monoMs - received.monoMs);
    if (!reason && ageMs > STALE_AFTER_MS) reason = 'No source heartbeat for over 90s · ไม่ได้รับข้อมูลใหม่เกิน 90 วินาที';
  }
  const freshness = reason ? 'stale' : snapshot ? 'fresh' : 'waiting';
  return {
    freshness,
    reason: reason || (snapshot ? 'Source heartbeat normally every 30s · รอบข้อมูลปกติ 30 วินาที' : 'Waiting for gateway data · รอข้อมูลจากถาด'),
    lastKnown: freshness === 'stale' && snapshot !== null,
    items: snapshot?.items ?? PI_ITEMS.map((item) => ({ ...item, status: 'unknown' })),
    gateway: snapshot?.gateway ?? null,
    updatedAt: snapshot?.updatedAt ?? null,
    ageSeconds: ageMs === null ? null : Math.floor(ageMs / 1000),
    allPresent: freshness === 'fresh' ? snapshot?.allPresent ?? null : null,
    rssi: snapshot?.rssi ?? null,
  };
}
