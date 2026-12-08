import assert from 'node:assert/strict';
import test from 'node:test';
import { historyToCsv, readTrayHistory, startHistoryMonitor, type HistoryView } from '../src/pi/monitor.ts';

const event = { id: 'ev-01', item: 'phone', status: 'missing', timestamp: '2026-12-08T04:15:41+07:00' };
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('real Firebase push IDs can start with a hyphen and remain spreadsheet-safe', () => {
  const liveEvent = { ...event, id: '-DemoPushid_12345678', timestamp: '2026-12-08 08:42:30 +07:00' };
  const parsed = readTrayHistory({ events: [liveEvent] });
  assert.deepEqual(parsed, [liveEvent]);
  assert.ok(historyToCsv(parsed).includes(`"'${liveEvent.id}"`));
});

test('history validates event identities and observations, sorts newest first and keeps only latest 35', () => {
  const events = Array.from({ length: 40 }, (_, i) => ({ ...event, id: `ev-${i}`, timestamp: `2026-12-08T04:15:${String(i).padStart(2, '0')}+07:00` }));
  const result = readTrayHistory({ events });
  assert.equal(result.length, 35);
  assert.equal(result[0].id, 'ev-39');
  assert.equal(result.at(-1)?.id, 'ev-5');
  assert.deepEqual(readTrayHistory({ events: [] }), []);
  assert.equal(readTrayHistory({ events: [{ ...event, status: 'unknown' }] })[0].status, 'unknown');
});

test('malformed history cannot masquerade as empty history or supply arbitrary labels or IDs', () => {
  for (const raw of [null, [], {}, { events: null }, { events: [null] }, { events: [event, event] },
    ...['', ' ', '=cmd', '../event', '<script>', 'x'.repeat(129), 'event\n', 'event\r\n', 'event\u2028', 42].map((id) => ({ events: [{ ...event, id }] })),
    ...[{ item: 'keycard' }, { status: 'picked_up' }, { status: ['present'] }, { status: { value: 'missing' } }, { timestamp: '2026-02-30T12:00:00Z' }, { timestamp: '2026-12-08 04:15:41' }, { timestamp: '2026-12-08T04:15:41Z\n' }].map((patch) => ({ events: [{ ...event, ...patch }] }))]) {
    assert.throws(() => readTrayHistory(raw));
  }
});

test('CSV quotes every field, preserves source timestamps and neutralizes spreadsheet formulas', () => {
  const csv = historyToCsv([{ ...event, item: 'phone', status: 'missing' }]);
  assert.equal(csv, '"id","item","status","timestamp"\r\n"ev-01","phone","missing","2026-12-08T04:15:41+07:00"\r\n');
  for (const id of ['=1+1', '+SUM(1)', '-1+2', '@SUM(1)', ' \t=cmd', '\r=cmd', '\n=cmd']) {
    assert.ok(historyToCsv([{ ...event, id, item: 'phone', status: 'missing' }]).includes(`"'${id}"`));
  }
  assert.ok(historyToCsv([{ ...event, id: 'a,"b', item: 'phone', status: 'missing' }]).includes('"a,""b"'));
});

function harness(fetcher: typeof fetch, pageUrl = 'http://dashboard.invalid/pi.html?ignored=true') {
  const tasks: { callback: () => void; delay: number; cancelled: boolean }[] = [];
  const views: HistoryView[] = [];
  const stop = startHistoryMonitor({ pageUrl, fetcher, onChange: (view) => views.push(view), schedule(callback, delay) {
    const task = { callback, delay, cancelled: false };
    tasks.push(task);
    return () => { task.cancelled = true; };
  } });
  return { stop, views, tasks, fire(delay: number) {
    const task = tasks.find((entry) => !entry.cancelled && entry.delay === delay);
    assert.ok(task);
    task.cancelled = true;
    task.callback();
  } };
}

test('history uses only the fixed root same-origin strict GET and separates loading, empty and unavailable', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const h = harness(async (url, init) => { calls.push({ url: String(url), init }); return Response.json({ events: [] }); });
  assert.equal(h.views[0].status, 'loading');
  await settle();
  assert.deepEqual(h.views.at(-1), { status: 'available', events: [] });
  assert.equal(calls[0].url, 'http://dashboard.invalid/tray_history.json');
  const init = calls[0].init!;
  assert.equal(init.method, 'GET');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.redirect, 'error');
  assert.equal(init.referrerPolicy, 'no-referrer');
  assert.equal(init.body, undefined);
  assert.deepEqual(init.headers, { Accept: 'application/json' });
  h.stop();
  for (const response of [new Response('missing', { status: 404 }), new Response('{bad'), Response.json({ events: [{ ...event, id: '=bad' }] }), new Response(' '.repeat(65_537)), new Response(new Uint8Array([0xff]))]) {
    const failed = harness(async () => response);
    await settle();
    assert.deepEqual(failed.views.at(-1), { status: 'unavailable', events: [] });
    failed.stop();
  }
  let callsForInvalidOrigin = 0;
  const invalid = harness(async () => { callsForInvalidOrigin++; return Response.json({ events: [] }); }, 'file:///pi.html');
  await settle();
  assert.equal(callsForInvalidOrigin, 0);
  assert.equal(invalid.views.at(-1)?.status, 'unavailable');
  invalid.stop();
});

test('history refresh retries real reads, cannot overlap pending reads, and disposal ignores late responses', async () => {
  let calls = 0;
  let finish!: (value: Response) => void;
  let signal: AbortSignal | undefined;
  const h = harness(async (_url, init) => {
    calls++;
    signal = init?.signal as AbortSignal;
    if (calls === 1) throw new Error('offline');
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  await settle();
  assert.equal(h.views.at(-1)?.status, 'unavailable');
  h.stop.refresh();
  h.stop.refresh();
  assert.equal(calls, 2);
  assert.equal(h.views.at(-1)?.status, 'loading');
  const count = h.views.length;
  h.stop();
  assert.equal(signal?.aborted, true);
  finish(Response.json({ events: [event] }));
  await settle();
  assert.equal(h.views.length, count);
  assert.ok(h.tasks.every((task) => task.cancelled));
});

test('history timeout stays unavailable until the old request settles and never overlaps it', async () => {
  let calls = 0;
  let finish!: (value: Response) => void;
  const h = harness(async () => { calls++; return new Promise<Response>((resolve) => { finish = resolve; }); });
  h.fire(10_000);
  assert.equal(h.views.at(-1)?.status, 'unavailable');
  h.stop.refresh();
  assert.equal(calls, 1);
  finish(Response.json({ events: [event] }));
  await settle();
  assert.equal(h.views.at(-1)?.status, 'unavailable');
  h.stop();
});
