import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createElement, type ComponentType, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'vite';
import type { HistoryView, MonitorRead } from '../src/pi/monitor.ts';
import { acceptTray, emptyTrayState, failTray, getTrayView, type TrayView } from '../src/pi/state.ts';

const raw = JSON.parse(readFileSync(new URL('./fixtures/gateway-mismatch.json', import.meta.url), 'utf8'));
const clock = { wallMs: Date.UTC(2026, 11, 7, 21, 15, 41), monoMs: 1000 };
let PiDashboard: ComponentType<{ view: TrayView; history?: HistoryView }>;
let PiAdminView: ComponentType<{ view: TrayView; history: HistoryView; read: MonitorRead; onRefresh: () => void; onExport: () => void }>;
let PiUserView: ComponentType<{ view: TrayView; history: HistoryView; dayMode: string; onSelectDayMode: (id: string) => void; onRefresh: () => void }>;
let SegmentedControl: (props: { id: string; label: string; kind: 'tabs' | 'radio'; options: { id: string; label: string }[]; value: string; onSelect: (id: string) => void; describedBy?: string }) => ReactElement;

before(async () => {
  // Compile the real component with the installed production toolchain; no browser or network.
  await build({
    configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
    build: { ssr: 'src/pi/PiDashboard.tsx', outDir: '.cache/ui-test', emptyOutDir: true },
  });
  ({ PiDashboard, PiAdminView, PiUserView, SegmentedControl } = await import(pathToFileURL(resolve('.cache/ui-test/PiDashboard.js')).href));
});

const render = (view: TrayView) => renderToStaticMarkup(createElement(PiDashboard, { view }));

test('Pi renders four true item labels in the existing page geometry with tray-only wording', () => {
  const html = render(getTrayView(acceptTray(emptyTrayState(), raw, clock), clock));
  for (const label of ['Room key', 'Keychain', 'Wallet', 'Phone', 'พวงกุญแจ', 'LIVE-READ-ONLY', 'ตรวจไม่พบบนถาด']) assert.ok(html.includes(label), label);
  assert.equal((html.match(/data-slot=/g) ?? []).length, 4);
  assert.match(html, /max-w-5xl/);
  assert.match(html, /grid-cols-1 sm:grid-cols-2/);
  assert.doesNotMatch(html, /คีย์การ์ด|keycard|พร้อมออกจากห้อง|Ready to leave|หยิบไปแล้ว|<input|<select|<form|fixture-room/i);
});

test('all missing never implies possession, correctness or readiness', () => {
  const allMissing = JSON.parse(readFileSync(new URL('./fixtures/gateway-empty-missing.json', import.meta.url), 'utf8'));
  const observedAt = { wallMs: Date.UTC(2026, 11, 7, 21, 49, 28), monoMs: 1000 };
  const html = render(getTrayView(acceptTray(emptyTrayState(), allMissing, observedAt), observedAt));
  assert.match(html, /data-freshness="fresh"/);
  assert.match(html, /ตรวจไม่พบบนถาด 4 ชิ้น/);
  assert.equal((html.match(/<p[^>]*>Not detected on tray · ตรวจไม่พบบนถาด<\/p>/g) ?? []).length, 4);
  assert.doesNotMatch(html, /STALE|Unknown ·|Last known/);
  assert.doesNotMatch(html, /พร้อมออกจากห้อง|Ready to leave|หยิบไปแล้ว|ตรวจพบบนถาดครบ|bg-green/i);
});

test('stale cards and hero visibly qualify cached detection values as last known', () => {
  const state = failTray(acceptTray(emptyTrayState(), raw, clock), 'Gateway read failed');
  const html = render(getTrayView(state, clock));
  assert.match(html, /STALE/);
  assert.match(html, /data-freshness="stale"/);
  assert.ok((html.match(/Last known/g) ?? []).length >= 5);
  assert.match(html, /2026-12-08 04:15:41 \+07:00/);
  assert.doesNotMatch(html, /bg-green|Current ·/);
});

test('startup and invalid initial data show four unknowns with no live correctness claim', () => {
  for (const state of [emptyTrayState(), acceptTray(emptyTrayState(), null, clock)]) {
    const html = render(getTrayView(state, clock));
    assert.equal((html.match(/<p[^>]*>Unknown · ยังไม่มีข้อมูล<\/p>/g) ?? []).length, 4);
    assert.doesNotMatch(html, /Current ·|ตรวจพบบนถาดครบ|bg-green/);
  }
});

test('gateway text is escaped and only real optional RSSI is displayed', () => {
  const html = render(getTrayView(acceptTray(emptyTrayState(), { ...raw, gateway: '<script>fixture</script>', rssi: undefined }, clock), clock));
  assert.match(html, /&lt;script&gt;fixture&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script|dBm|PIR|GPIO|Servo|latency/i);
});


const noHistory: HistoryView = { status: 'available', events: [] };
const freshView = () => getTrayView(acceptTray(emptyTrayState(), raw, clock), clock);

test('User uses linked accessible view tabs, centered original tray under heading, day modes and history rows', () => {
  const html = render(freshView());
  assert.match(html, /role="tablist"/);
  assert.match(html, /id="view-user"[^>]*role="tab"[^>]*aria-selected="true"[^>]*aria-controls="view-user-panel"[^>]*tabindex="0"/);
  assert.match(html, /id="view-admin"[^>]*role="tab"[^>]*aria-selected="false"[^>]*aria-controls="view-admin-panel"[^>]*tabindex="-1"/);
  assert.match(html, /id="view-user-panel"[^>]*role="tabpanel"[^>]*aria-labelledby="view-user"/);
  assert.match(html, /id="view-admin-panel"[^>]*role="tabpanel"[^>]*hidden/);
  const hero = html.slice(html.indexOf('data-user-status'), html.indexOf('role="radiogroup"'));
  assert.ok(hero.indexOf('<h1') < hero.indexOf('viewBox="0 0 420 245"'));
  assert.doesNotMatch(hero, /lg:grid-cols-12/);
  assert.match(hero, /w-full max-w-md mx-auto/);
  assert.match(html, /Day Mode/);
  assert.match(html, /local display only/i);
  assert.match(html, /Recent history/);
  for (const dayMode of ['university', 'exercise', 'general', 'custom']) {
    const modeHtml = renderToStaticMarkup(createElement(PiUserView, { view: freshView(), history: noHistory, dayMode, onSelectDayMode() {}, onRefresh() {} }));
    assert.match(modeHtml, new RegExp(`id="day-${dayMode}"[^>]*role="radio"[^>]*aria-checked="true"`));
    assert.equal((modeHtml.match(/data-slot=/g) ?? []).length, 4);
    assert.doesNotMatch(modeHtml, /Ready|พร้อมออกจากห้อง|หยิบไปแล้ว|ส่งแจ้งเตือน/);
  }
});

test('Admin reports one known source, four current readers, measured browser GET and explicitly missing telemetry', () => {
  const html = renderToStaticMarkup(createElement(PiAdminView, { view: freshView(), history: noHistory, read: { pending: false, latencyMs: 23.5 }, onRefresh() {}, onExport() {} }));
  for (const label of ['Admin Console', 'Source', '/tray_state.json', 'Refresh', 'Browser fetch latency', '23.5 ms', 'End-to-End Latency', 'No telemetry', 'Raspberry Pi', 'PIR', 'Sound', 'ECHO', 'flag', 'RESET', 'Firebase', 'Telegram', 'Gateway-managed', 'Event Log', 'Export CSV']) assert.ok(html.includes(label), label);
  assert.equal((html.match(/data-reader=/g) ?? []).length, 4);
  assert.equal((html.match(/data-node=/g) ?? []).length, 1);
  assert.match(html, /grid grid-cols-2 gap-4/);
  assert.doesNotMatch(html, /<input|<form|type="password"|Ready|Simulated|Online|0 ms|fixture-room/i);
  const stale = renderToStaticMarkup(createElement(PiAdminView, { view: getTrayView(failTray(acceptTray(emptyTrayState(), raw, clock), 'offline'), clock), history: noHistory, read: { pending: false, latencyMs: null }, onRefresh() {}, onExport() {} }));
  assert.ok((stale.match(/Last known/g) ?? []).length >= 4);
  assert.match(stale, /STALE/);
  assert.doesNotMatch(stale, /Current ·|Ready/);
});

test('history loading, empty and unavailable are distinct; rows are source observations with safe escaped IDs', () => {
  const cases: [HistoryView, RegExp][] = [
    [{ status: 'loading', events: [] }, /Loading history/],
    [noHistory, /No recorded events/],
    [{ status: 'unavailable', events: [] }, /History unavailable/],
  ];
  for (const [history, expected] of cases) {
    const html = renderToStaticMarkup(createElement(PiAdminView, { view: freshView(), history, read: { pending: false, latencyMs: null }, onRefresh() {}, onExport() {} }));
    assert.match(html, expected);
    assert.match(html, /disabled=""[^>]*>Export CSV/);
  }
  const history: HistoryView = { status: 'available', events: [{ id: 'event-1', item: 'phone', status: 'missing', timestamp: '2026-12-08T04:15:41+07:00' }] };
  const html = renderToStaticMarkup(createElement(PiAdminView, { view: freshView(), history, read: { pending: false, latencyMs: null }, onRefresh() {}, onExport() {} }));
  assert.match(html, /2026-12-08T04:15:41\+07:00/);
  assert.match(html, /Not detected on tray/);
  assert.doesNotMatch(html, /picked up|Ready|พร้อมออกจากห้อง/i);
});

test('segmented controls support click, arrows, wrapping, Home and End with roving focus', () => {
  for (const kind of ['tabs', 'radio'] as const) {
    const selected: string[] = [];
    const focused: number[] = [];
    const control = SegmentedControl({ id: 'test', label: 'Test', kind, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], value: 'b', onSelect: (id) => selected.push(id) });
    const buttons = (control.props as { children: ReactElement[] }).children;
    const elements = buttons.map((_, index) => ({ focus() { focused.push(index); } }));
    const props = buttons[1].props as { onClick: () => void; onKeyDown: (event: unknown) => void; tabIndex: number };
    assert.equal(props.tabIndex, 0);
    props.onClick();
    assert.deepEqual(selected, ['b']);
    for (const [index, key, next] of [[1, 'ArrowRight', 2], [2, 'ArrowRight', 0], [0, 'ArrowLeft', 2], [1, 'Home', 0], [1, 'End', 2]] as const) {
      let prevented = false;
      const handler = (buttons[index].props as typeof props).onKeyDown;
      handler({ key, preventDefault() { prevented = true; }, currentTarget: { parentElement: { querySelectorAll() { return elements; } } } });
      assert.equal(prevented, true);
      assert.equal(selected.at(-1), ['a', 'b', 'c'][next]);
      assert.equal(focused.at(-1), next);
    }
  }
});

test('the deployed physical positions and pad projection remain exact for all four slots', () => {
  const html = render(freshView());
  for (const [id, position] of [
    ['room_key', '133, 85'], ['keychain', '202, 99.65486725663717'],
    ['wallet', '271, 114.30973451327434'], ['phone', '271, 82.30973451327434'],
  ]) assert.ok(html.includes(`data-tray-item="${id}" transform="translate(${position})"`), id);
  assert.match(html, /data-tray-lid="true" points="44,104 152,36 378,84 270,152"/);
  assert.equal((html.match(/points="-17\.705882352941178,-15\.79646017699115 46\.294117647058826,-2\.2035398230088497 17\.705882352941178,15\.79646017699115 -46\.294117647058826,2\.2035398230088497"/g) ?? []).length, 4);
});

test('history is independent evidence: five recent user rows, 35 Admin rows, and no live status inferred from events', () => {
  const history: HistoryView = { status: 'available', events: Array.from({ length: 35 }, (_, i) => ({ id: `event-${i}`, item: 'phone', status: 'present', timestamp: '2026-12-08T04:15:41+07:00' })) };
  const user = renderToStaticMarkup(createElement(PiDashboard, { view: getTrayView(emptyTrayState(), clock), history }));
  assert.equal((user.match(/<time /g) ?? []).length, 5);
  assert.equal((user.match(/<p[^>]*>Unknown · ยังไม่มีข้อมูล<\/p>/g) ?? []).length, 4);
  assert.doesNotMatch(user, /Current ·|ตรวจพบบนถาดครบ|Ready|bg-green/);
  const admin = renderToStaticMarkup(createElement(PiAdminView, { view: getTrayView(emptyTrayState(), clock), history, read: { pending: false, latencyMs: null }, onRefresh() {}, onExport() {} }));
  assert.equal((admin.match(/<time /g) ?? []).length, 35);
  assert.equal((admin.match(/data-node=/g) ?? []).length, 0);
  assert.equal((admin.match(/Unknown · ยังไม่มีข้อมูล/g) ?? []).length, 5);
  assert.doesNotMatch(admin, /Current ·|Ready/);
});

test('even a complete validated tray reports detection rather than readiness or possession', () => {
  const allPresent = structuredClone(raw);
  allPresent.all_present = true;
  for (const item of Object.values(allPresent.items) as { status: string; uid: string; last_seen: string }[]) {
    item.status = 'present'; item.uid = 'offline-test-id'; item.last_seen = allPresent.updated_at;
  }
  const html = render(getTrayView(acceptTray(emptyTrayState(), allPresent, clock), clock));
  assert.match(html, /ตรวจพบบนถาดครบ 4 ชิ้น/);
  assert.doesNotMatch(html, /Ready|พร้อมออกจากห้อง|หยิบไปแล้ว/);
});
