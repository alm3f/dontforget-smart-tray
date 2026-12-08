import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolvePiEndpoint, startPiMonitor } from '../src/pi/monitor.ts';
import type { TrayView } from '../src/pi/state.ts';

const raw = JSON.parse(readFileSync(new URL('./fixtures/gateway-mismatch.json', import.meta.url), 'utf8'));
const pageUrl = 'http://dashboard.invalid/pi.html';
const start = Date.UTC(2026, 11, 7, 21, 15, 41);
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function harness(fetcher: typeof fetch) {
  let elapsed = 0;
  const tasks: { callback: () => void; delay: number; cancelled: boolean }[] = [];
  const views: TrayView[] = [];
  const stop = startPiMonitor({
    pageUrl, fetcher,
    clock: () => ({ wallMs: start + elapsed, monoMs: elapsed }),
    schedule: (callback, delay) => {
      const task = { callback, delay, cancelled: false };
      tasks.push(task);
      return () => { task.cancelled = true; };
    },
    onChange: (view) => views.push(view),
  });
  return {
    stop, views, tasks,
    fire(delay: number, at = elapsed) {
      elapsed = at;
      const task = tasks.find((candidate) => !candidate.cancelled && candidate.delay === delay);
      assert.ok(task, `expected pending ${delay}ms task`);
      task.cancelled = true;
      task.callback();
    },
  };
}

test('deploy config permits only an uncredentialed same-origin root tray endpoint', () => {
  assert.equal(resolvePiEndpoint({ endpoint: '/tray_state.json' }, pageUrl), 'http://dashboard.invalid/tray_state.json');
  for (const endpoint of ['', '//other.invalid/tray_state.json', 'https://other.invalid/tray_state.json', '/tray_state.json?auth=fixture', '/tray_state.json#token', 'http://user:pass@dashboard.invalid/tray_state.json', '/other.json', 'javascript:alert(1)']) {
    assert.throws(() => resolvePiEndpoint({ endpoint }, pageUrl), undefined, endpoint);
  }
  for (const config of [null, {}, { endpoint: '/tray_state.json', auth: 'fixture' }]) {
    assert.throws(() => resolvePiEndpoint(config, pageUrl));
  }
});

test('config first, then sequential GETs every 30s; failures preserve visibly last-known values', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const responses = [
    () => Response.json({ endpoint: '/tray_state.json' }),
    () => Response.json(raw),
    () => { throw new Error('offline'); },
    () => Response.json(raw),
  ];
  const h = harness(async (url, init) => {
    calls.push({ url: String(url), init });
    return responses.shift()!();
  });
  await settle();
  assert.deepEqual(calls.map((call) => call.url), ['http://dashboard.invalid/pi-config.json', 'http://dashboard.invalid/tray_state.json']);
  assert.equal(h.views.at(-1)?.freshness, 'fresh');
  h.fire(30_000, 30_000);
  await settle();
  assert.equal(h.views.at(-1)?.freshness, 'stale');
  assert.equal(h.views.at(-1)?.lastKnown, true);
  h.fire(30_000, 90_001);
  await settle();
  assert.equal(h.views.at(-1)?.freshness, 'stale');
  for (const { init } of calls) {
    assert.equal(init?.method, 'GET');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.referrerPolicy, 'no-referrer');
    assert.equal(init?.body, undefined);
    assert.deepEqual(init?.headers, { Accept: 'application/json' });
  }
  h.stop();
});

test('a pending request cannot overlap polling and disposal aborts it and ignores late responses', async () => {
  let calls = 0;
  let signal: AbortSignal | null = null;
  let finish!: (response: Response) => void;
  const h = harness(async (_url, init) => {
    calls++;
    if (calls === 1) return Response.json({ endpoint: '/tray_state.json' });
    signal = init?.signal as AbortSignal;
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  await settle();
  assert.equal(calls, 2);
  assert.equal(h.tasks.some((task) => !task.cancelled && task.delay === 30_000), false);
  const count = h.views.length;
  h.stop();
  assert.equal(signal!.aborted, true);
  finish(Response.json(raw));
  await settle();
  assert.equal(h.views.length, count);
  assert.equal(h.tasks.every((task) => task.cancelled), true);
});

test('timeout immediately marks stale and never overlaps an uncooperative old request', async () => {
  let calls = 0;
  const h = harness(async () => {
    if (++calls === 1) return Response.json({ endpoint: '/tray_state.json' });
    return new Promise<Response>(() => {});
  });
  await settle();
  h.fire(10_000, 10_000);
  assert.equal(h.views.at(-1)?.freshness, 'stale');
  assert.equal(calls, 2);
  assert.equal(h.tasks.some((task) => !task.cancelled && task.delay === 30_000), false);
  h.stop();
});

test('missing config, HTTP errors, malformed and oversized JSON fail closed without an endpoint fallback', async () => {
  for (const response of [new Response('missing', { status: 404 }), Response.json(null), new Response('{oops'), new Response(' '.repeat(4097)), Response.json({ endpoint: '//other.invalid/tray_state.json' })]) {
    let calls = 0;
    const h = harness(async () => { calls++; return response; });
    await settle();
    assert.equal(h.views.at(-1)?.freshness, 'stale');
    assert.equal(h.views.at(-1)?.allPresent, null);
    assert.equal(calls, 1);
    h.stop();
  }
});

test('freshness updates while idle, independently of a successful HTTP response', async () => {
  let calls = 0;
  const h = harness(async () => ++calls === 1 ? Response.json({ endpoint: '/tray_state.json' }) : Response.json(raw));
  await settle();
  h.fire(1000, 90_001);
  assert.equal(h.views.at(-1)?.freshness, 'stale');
  assert.equal(h.views.at(-1)?.lastKnown, true);
  h.stop();
});

test('manual refresh retries config and tray GETs while preserving cache, never overlaps and reports measured fetch duration', async () => {
  let elapsed = 0;
  let calls = 0;
  const reads: { pending: boolean; latencyMs: number | null }[] = [];
  const views: TrayView[] = [];
  let finish!: (value: Response) => void;
  const timers = new Set<() => void>();
  const stop = startPiMonitor({ pageUrl, clock: () => ({ wallMs: start + elapsed, monoMs: elapsed }),
    fetcher: async () => {
      calls++;
      if (calls === 1) throw new Error('config offline');
      if (calls === 2) return Response.json({ endpoint: '/tray_state.json' });
      if (calls === 3) { elapsed = 23.5; return Response.json(raw); }
      return new Promise<Response>((resolve) => { finish = resolve; });
    },
    schedule(callback) { timers.add(callback); return () => { timers.delete(callback); }; },
    onChange: (view) => views.push(view), onRead: (read) => reads.push(read),
  });
  await settle();
  assert.equal(views.at(-1)?.freshness, 'stale');
  assert.deepEqual(reads.at(-1), { pending: false, latencyMs: null });
  stop.refresh();
  await settle();
  assert.equal(calls, 3);
  assert.equal(views.at(-1)?.freshness, 'fresh');
  assert.deepEqual(reads.at(-1), { pending: false, latencyMs: 23.5 });
  stop.refresh();
  stop.refresh();
  assert.equal(calls, 4);
  assert.deepEqual(reads.at(-1), { pending: true, latencyMs: null });
  stop();
  const count = reads.length;
  finish(Response.json(raw));
  await settle();
  assert.equal(reads.length, count);
  assert.equal(timers.size, 0);
});
