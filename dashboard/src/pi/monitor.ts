import { acceptTray, emptyTrayState, failTray, getTrayView, HEARTBEAT_MS, type Clock, type TrayView } from './state.ts';
import { PI_ITEMS, parseTimestamp, type Detection, type PiItemId } from './tray.ts';

export const REQUEST_TIMEOUT_MS = 10_000;
type Cancel = () => void;
export type ReadMonitor = Cancel & { refresh: () => void };
export interface MonitorRead {
  pending: boolean;
  latencyMs: number | null;
}

export interface MonitorOptions {
  pageUrl: string;
  fetcher: typeof fetch;
  clock: () => Clock;
  schedule: (callback: () => void, delayMs: number) => Cancel;
  onChange: (view: TrayView) => void;
  onRead?: (read: MonitorRead) => void;
}

// A same-origin reverse proxy can supply the gateway document without client credentials.
// Reject credentials, query tokens, arbitrary paths and cross-origin exfiltration destinations.
export function resolvePiEndpoint(raw: unknown, pageUrl: string): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || Object.keys(raw).length !== 1 || !('endpoint' in raw) || typeof raw.endpoint !== 'string'
    || !raw.endpoint || raw.endpoint !== raw.endpoint.trim()) throw new Error('Invalid local config');
  const page = new URL(pageUrl);
  const endpoint = new URL(raw.endpoint, page);
  if (!['http:', 'https:'].includes(page.protocol) || page.username || page.password
    || endpoint.origin !== page.origin || endpoint.pathname !== '/tray_state.json'
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Invalid local endpoint');
  }
  return endpoint.href;
}

async function boundedJson(response: Response, limit: number): Promise<unknown> {
  if (!response.ok || response.redirected || !response.body) throw new Error('Read failed');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('Document too large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export function startPiMonitor(options: MonitorOptions): ReadMonitor {
  const { pageUrl, fetcher, clock, schedule, onChange } = options;
  let state = emptyTrayState();
  let disposed = false;
  let pending = false;
  let endpoint: string | null = null;
  let active: AbortController | null = null;
  let cancelPoll: Cancel = () => {};
  let cancelTick: Cancel = () => {};
  let cancelDeadline: Cancel = () => {};

  const publish = () => { if (!disposed) onChange(getTrayView(state, clock())); };
  const tick = () => {
    if (disposed) return;
    publish();
    cancelTick = schedule(tick, 1000);
  };

  const getJson = async (url: string, limit: number): Promise<unknown> => {
    const controller = new AbortController();
    active = controller;
    let expired = false;
    cancelDeadline = schedule(() => {
      expired = true;
      controller.abort();
      state = failTray(state, 'Read timed out · หมดเวลารอข้อมูล');
      publish();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetcher(url, {
        method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (disposed || expired) throw new Error('Read cancelled');
      const raw = await boundedJson(response, limit);
      if (disposed || expired) throw new Error('Read cancelled');
      return raw;
    } finally {
      cancelDeadline();
      if (active === controller) active = null;
    }
  };

  const poll = async () => {
    if (disposed || pending) return;
    cancelPoll();
    pending = true;
    let latencyMs: number | null = null;
    options.onRead?.({ pending: true, latencyMs: null });
    try {
      if (!endpoint) {
        const page = new URL(pageUrl);
        if (!['http:', 'https:'].includes(page.protocol) || page.username || page.password) throw new Error('Invalid page origin');
        const config = await getJson(new URL('./pi-config.json', page).href, 4096);
        if (disposed) return;
        endpoint = resolvePiEndpoint(config, pageUrl);
      }
      const started = clock().monoMs;
      const raw = await getJson(endpoint, 65_536);
      if (disposed) return;
      const elapsed = clock().monoMs - started;
      latencyMs = Number.isFinite(started) && started >= 0 && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
      state = acceptTray(state, raw, clock());
    } catch {
      if (disposed) return;
      state = failTray(state, endpoint
        ? 'Gateway read failed · ไม่สามารถรับข้อมูลล่าสุดได้'
        : 'Local pi-config.json unavailable or invalid · ยังไม่มีการตั้งค่าที่ถูกต้อง');
    } finally {
      pending = false;
    }
    if (disposed) return;
    options.onRead?.({ pending: false, latencyMs });
    publish();
    // Schedule only after settling. A fetch that ignores abort cannot overlap a later poll.
    cancelPoll = schedule(() => { void poll(); }, HEARTBEAT_MS);
  };

  tick();
  void poll();
  return Object.assign(() => {
    disposed = true;
    cancelPoll();
    cancelTick();
    cancelDeadline();
    active?.abort();
  }, { refresh: () => { void poll(); } });
}

export interface HistoryEvent {
  id: string;
  item: PiItemId;
  status: Detection;
  timestamp: string;
}

export type HistoryView =
  | { status: 'loading' | 'unavailable'; events: [] }
  | { status: 'available'; events: HistoryEvent[] };

// Reject the whole document on malformed observations; invalid data is never an empty log.
export function readTrayHistory(raw: unknown): HistoryEvent[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('events' in raw)
    || !Array.isArray(raw.events) || raw.events.length > 1000) throw new Error('Invalid history');
  const ids = new Set<string>();
  const events = raw.events.map((entry: unknown): HistoryEvent => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || !('id' in entry) || typeof entry.id !== 'string' || !/^[-A-Za-z0-9_]{1,128}$/.test(entry.id)
      || ids.has(entry.id) || !('item' in entry) || !PI_ITEMS.some((item) => item.id === entry.item)
      || !('status' in entry) || typeof entry.status !== 'string' || !['present', 'missing', 'unknown'].includes(entry.status)
      || !('timestamp' in entry) || typeof entry.timestamp !== 'string' || parseTimestamp(entry.timestamp) === null) {
      throw new Error('Invalid history event');
    }
    ids.add(entry.id);
    return { id: entry.id, item: entry.item as PiItemId, status: entry.status as Detection, timestamp: entry.timestamp };
  });
  return events.sort((a, b) => parseTimestamp(b.timestamp)! - parseTimestamp(a.timestamp)!).slice(0, 35);
}

export function historyToCsv(events: readonly HistoryEvent[]): string {
  const cell = (value: string) => {
    const safe = /^(?:\s*[=+@-]|[\t\r\n])/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return [['id', 'item', 'status', 'timestamp'], ...events.slice(0, 35).map((event) => [event.id, event.item, event.status, event.timestamp])]
    .map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function startHistoryMonitor(options: Pick<MonitorOptions, 'pageUrl' | 'fetcher' | 'schedule'> & {
  onChange: (view: HistoryView) => void;
}): ReadMonitor {
  let disposed = false;
  let pending = false;
  let active: AbortController | null = null;
  let cancelPoll: Cancel = () => {};
  let cancelDeadline: Cancel = () => {};
  const publish = (view: HistoryView) => { if (!disposed) options.onChange(view); };
  const poll = async () => {
    if (disposed || pending) return;
    cancelPoll();
    pending = true;
    const controller = new AbortController();
    active = controller;
    let expired = false;
    publish({ status: 'loading', events: [] });
    cancelDeadline = options.schedule(() => {
      expired = true;
      controller.abort();
      publish({ status: 'unavailable', events: [] });
    }, REQUEST_TIMEOUT_MS);
    try {
      const page = new URL(options.pageUrl);
      if (!['http:', 'https:'].includes(page.protocol) || page.username || page.password) throw new Error('Invalid page origin');
      const response = await options.fetcher(new URL('/tray_history.json', page).href, {
        method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      if (disposed || expired) return;
      const raw = await boundedJson(response, 65_536);
      if (disposed || expired) return;
      publish({ status: 'available', events: readTrayHistory(raw) });
    } catch {
      publish({ status: 'unavailable', events: [] });
    } finally {
      cancelDeadline();
      active = null;
      pending = false;
      if (!disposed) cancelPoll = options.schedule(() => { void poll(); }, HEARTBEAT_MS);
    }
  };
  void poll();
  return Object.assign(() => {
    disposed = true;
    cancelPoll();
    cancelDeadline();
    active?.abort();
  }, { refresh: () => { void poll(); } });
}
