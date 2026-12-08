import { useState } from 'react';
import { PI_ITEMS } from './tray.ts';
import type { HistoryView, MonitorRead } from './monitor.ts';
import type { PiItem, PiItemId } from './tray.ts';
import type { TrayView } from './state.ts';

function ItemShape({ id }: { id: PiItemId }) {
  switch (id) {
    case 'room_key': return <><circle cx="7" cy="8" r="5" /><path d="m11 12 9 9m-3-3 3-3m-6 0 3-3" /></>;
    case 'keychain': return <><circle cx="8" cy="8" r="6" /><path d="m12 12 3 3" /><circle cx="18" cy="18" r="4" /></>;
    case 'wallet': return <><rect x="2" y="5" width="20" height="15" rx="2" /><path d="M2 9h20m-6 5h6" /></>;
    case 'phone': return <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M11 18h2" /></>;
  }
}

function detectionText(item: PiItem) {
  return item.status === 'present' ? 'Detected on tray · ตรวจพบอยู่บนถาด'
    : item.status === 'missing' ? 'Not detected on tray · ตรวจไม่พบบนถาด'
    : 'Unknown · ยังไม่มีข้อมูล';
}

function TrayDiagram({ view }: { view: TrayView }) {
  const lidSkew = 108 / 68;
  const lidRise = 48 / 226;
  const frontX = 133;
  const frontY = 85;
  const columnStep = 69;
  const walletX = frontX + 2 * columnStep;
  const walletY = frontY + 2 * columnStep * lidRise;
  // Back: [empty, empty, Phone]. Front: [Room key, Keychain, Wallet].
  const positions: Record<PiItemId, { x: number; y: number }> = {
    room_key: { x: frontX, y: frontY },
    keychain: { x: frontX + columnStep, y: frontY + columnStep * lidRise },
    wallet: { x: walletX, y: walletY },
    phone: { x: walletX, y: walletY - 32 },
  };
  const padPoints = ([[-32, -9], [32, -9], [32, 9], [-32, 9]] as const)
    .map(([x, y]) => `${x - lidSkew * y},${lidRise * x + y}`)
    .join(' ');

  return (
    <div className="w-full max-w-md mx-auto select-none">
      <svg viewBox="0 0 420 245" className="w-full h-auto block" role="img" aria-label={view.lastKnown ? 'Last known tray detection · ข้อมูลบนถาดครั้งล่าสุด' : 'Tray detection · สถานะการตรวจจับบนถาด'}>
        <polygon points="44,142 152,74 378,122 270,194" fill="#F4F4F5" stroke="#E4E4E7" />
        <polygon points="44,104 270,152 270,192 44,144" fill="#FFFFFF" stroke="#A1A1AA" strokeWidth="1.25" />
        <polygon points="270,152 378,84 378,124 270,192" fill="#FAFAFA" stroke="#A1A1AA" strokeWidth="1.25" />
        <polygon data-tray-lid points="44,104 152,36 378,84 270,152" fill="#FFFFFF" stroke="#52525B" strokeWidth="1.35" />
        {view.items.map((item) => {
          const { x, y } = positions[item.id];
          const current = view.freshness === 'fresh';
          const color = !current || item.status === 'unknown' ? '#71717A' : item.status === 'present' ? '#15803D' : '#B91C1C';
          return (
            <g key={item.id} data-tray-item={item.id} transform={`translate(${x}, ${y})`}>
              <title>{`${item.label}: ${view.lastKnown ? 'Last known · ' : ''}${detectionText(item)}`}</title>
              <polygon points={padPoints} fill="none" stroke={color} strokeOpacity="0.6" strokeWidth="0.8" strokeDasharray={item.status === 'present' ? undefined : '3 2.5'} />
              {item.status === 'present' && (
                <g transform={`matrix(1 ${lidRise} ${-lidSkew} 1 0 0) translate(-30 -4.5) scale(.36)`} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <ItemShape id={item.id} />
                </g>
              )}
              <text transform={`matrix(1 ${lidRise} -.55 .9 0 0)`} x="4" y="2.5" textAnchor="middle" fontSize="9" fontWeight="500" fill="#3F3F46">{item.label.split(' · ')[0]}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

interface SegmentOption { id: string; label: string }
interface SegmentedProps {
  id: string;
  label: string;
  kind: 'tabs' | 'radio';
  options: readonly SegmentOption[];
  value: string;
  onSelect: (id: string) => void;
  describedBy?: string;
}

export function SegmentedControl({ id, label, kind, options, value, onSelect, describedBy }: SegmentedProps) {
  return (
    <div className="inline-flex flex-wrap gap-1 bg-zinc-100 p-1 rounded-lg border border-zinc-200 shrink-0" role={kind === 'tabs' ? 'tablist' : 'radiogroup'} aria-label={label} aria-describedby={describedBy}>
      {options.map((option, index) => (
        <button key={option.id} type="button" id={`${id}-${option.id}`} role={kind === 'tabs' ? 'tab' : 'radio'} aria-selected={kind === 'tabs' ? value === option.id : undefined} aria-checked={kind === 'radio' ? value === option.id : undefined} aria-controls={kind === 'tabs' ? `${id}-${option.id}-panel` : undefined} tabIndex={value === option.id ? 0 : -1}
          onClick={() => onSelect(option.id)}
          onKeyDown={(event) => {
            let next: number;
            switch (event.key) {
              case 'ArrowRight': next = (index + 1) % options.length; break;
              case 'ArrowLeft': next = (index - 1 + options.length) % options.length; break;
              case 'ArrowDown': if (kind === 'tabs') return; next = (index + 1) % options.length; break;
              case 'ArrowUp': if (kind === 'tabs') return; next = (index - 1 + options.length) % options.length; break;
              case 'Home': next = 0; break;
              case 'End': next = options.length - 1; break;
              default: return;
            }
            event.preventDefault();
            onSelect(options[next].id);
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
          }}
          className={`px-3.5 py-1.5 text-sm font-medium rounded-md fade-swap ${value === option.id ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'}`}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

const DAY_MODES = [
  { id: 'university', label: 'วันเรียน' },
  { id: 'exercise', label: 'ออกกำลังกาย' },
  { id: 'general', label: 'วันทั่วไป' },
  { id: 'custom', label: 'กำหนดเอง' },
] as const;
const emptyHistory: HistoryView = { status: 'loading', events: [] };
const idleRead: MonitorRead = { pending: false, latencyMs: null };
const buttonClass = 'px-3.5 py-2 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed fade-swap';
const noAction = () => {};

function sourceStatus(view: TrayView) {
  return view.freshness === 'fresh' ? 'Current · ข้อมูลล่าสุด' : view.freshness === 'stale' ? 'STALE' : 'Waiting · รอข้อมูล';
}

function HistoryRows({ history, compact = false }: { history: HistoryView; compact?: boolean }) {
  const message = history.status === 'loading' ? 'Loading history · กำลังอ่านประวัติ…'
    : history.status === 'unavailable' ? 'History unavailable · ไม่สามารถอ่านประวัติได้'
    : history.events.length === 0 ? 'No recorded events · ยังไม่มีบันทึกเหตุการณ์' : null;
  if (message) return <p role="status" className="py-6 px-4 text-sm text-center text-zinc-500 bg-white border border-zinc-200 rounded-lg">{message}</p>;
  const events = compact ? history.events.slice(0, 5) : history.events;
  return (
    <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
      <table className="w-full text-left border-collapse">
        <caption className="sr-only">{compact ? 'Recent tray history' : 'Gateway event log'} · newest first</caption>
        <thead><tr className="border-b border-zinc-200 text-sm text-zinc-600">
          <th scope="col" className="py-3 px-4 font-medium">เวลา / Source time</th>
          <th scope="col" className="py-3 px-4 font-medium">สิ่งของ / Item</th>
          <th scope="col" className="py-3 px-4 font-medium">การตรวจจับ / Observation</th>
        </tr></thead>
        <tbody className="divide-y divide-zinc-200 text-sm">
          {events.map((event) => <tr key={event.id}>
            <td className="py-3 px-4 text-zinc-500 tabular-nums whitespace-nowrap"><time dateTime={event.timestamp}>{event.timestamp}</time></td>
            <td className="py-3 px-4 text-zinc-900">{PI_ITEMS.find((item) => item.id === event.item)?.label}</td>
            <td className="py-3 px-4 text-zinc-700">{detectionText({ id: event.item, label: '', status: event.status })}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  );
}

export function PiUserView({ view, history, dayMode, onSelectDayMode, onRefresh, pending = false }: {
  view: TrayView;
  history: HistoryView;
  dayMode: string;
  onSelectDayMode: (id: string) => void;
  onRefresh: () => void;
  pending?: boolean;
}) {
  const fresh = view.freshness === 'fresh';
  const missing = view.items.filter((item) => item.status === 'missing');
  const headline = view.freshness === 'stale' ? 'STALE · ข้อมูลไม่เป็นปัจจุบัน'
    : view.freshness === 'waiting' ? 'ยังไม่มีข้อมูลจากถาดวางของ'
    : view.allPresent ? 'ตรวจพบบนถาดครบ 4 ชิ้น' : `ตรวจไม่พบบนถาด ${missing.length} ชิ้น`;
  const heroColor = !fresh ? 'border-zinc-300 bg-zinc-50' : view.allPresent ? 'border-green-300 bg-green-50/80' : 'border-red-300 bg-red-50/80';
  return (
    <section className="space-y-10" aria-label="สถานะถาดวางของ">
      <div data-user-status className={`rounded-xl border px-6 py-7 sm:px-8 sm:py-9 fade-swap ${heroColor}`}>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-3" role="status" aria-live="polite" aria-atomic="true">
            <p className="text-sm font-medium text-zinc-600">สถานะการตรวจจับบนถาด</p>
            <h1 className="text-3xl sm:text-4xl font-semibold text-zinc-900 tracking-tight leading-tight">{headline}</h1>
            <p className="text-base text-zinc-700 leading-relaxed">{view.reason}</p>
            {view.lastKnown && <p className="text-sm font-semibold text-amber-900">Last known · ค่าที่แสดงเป็นข้อมูลครั้งล่าสุด ไม่ใช่สถานะปัจจุบัน</p>}
            {fresh && missing.length > 0 && <p className="text-sm text-red-900">{missing.map((item) => item.label).join(', ')}</p>}
            <p className="text-sm text-zinc-600">เวลาอัปเดตจากเกตเวย์: <span className="tabular-nums">{view.updatedAt ?? '—'}</span></p>
          </div>
          <button type="button" onClick={onRefresh} disabled={pending} className={`${buttonClass} shrink-0`}>{pending ? 'Reading…' : view.freshness === 'stale' ? 'Retry' : 'Refresh'}</button>
        </div>
        <TrayDiagram view={view} />
        <p className="text-sm text-zinc-600">ตรวจไม่พบบนถาด ≠ ยืนยันว่าพกอยู่ · Tray detection only</p>
      </div>

      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="text-base font-medium text-zinc-900">Day Mode · โหมดการใช้งานวันนี้</h2>
          <p className="text-sm text-zinc-600">{DAY_MODES.find((mode) => mode.id === dayMode)?.label}</p>
        </div>
        <SegmentedControl id="day" label="เลือกโหมดการใช้งานวันนี้" kind="radio" options={DAY_MODES} value={dayMode} onSelect={onSelectDayMode} describedBy="day-mode-note" />
        <p id="day-mode-note" className="text-sm text-zinc-500">Local display only · เลือกเพื่อแสดงบนหน้าจอนี้เท่านั้น ไม่เปลี่ยนค่าบนเกตเวย์หรือผลการตรวจจับ</p>
      </div>

      <hr className="border-zinc-200" />
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
          <h2 className="text-base font-medium text-zinc-900">สิ่งของบนถาด (4 ช่อง)</h2>
          <p className="text-sm text-zinc-500">{view.lastKnown ? 'Last known · ข้อมูลครั้งล่าสุด' : 'แสดงเฉพาะผลการตรวจจับบนถาด'}</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {view.items.map((item) => {
            const color = !fresh || item.status === 'unknown' ? 'border-zinc-200 bg-white text-zinc-600'
              : item.status === 'present' ? 'border-green-300 bg-green-50/40 text-green-800' : 'border-red-300 bg-red-50/40 text-red-800';
            return <article key={item.id} data-slot={item.id} className={`rounded-xl border ${color} p-5 space-y-2 fade-swap`}>
              <div className="flex items-center gap-2.5 text-zinc-900">
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><ItemShape id={item.id} /></svg>
                <h3 className="text-base font-medium">{item.label}</h3>
              </div>
              <p className="text-sm font-medium">{detectionText(item)}</p>
              <p className="text-xs text-zinc-500">{view.lastKnown ? 'Last known · ข้อมูลครั้งล่าสุด' : fresh ? 'ผลการตรวจจับล่าสุด' : 'รอข้อมูลที่ตรวจสอบได้'}</p>
            </article>;
          })}
        </div>
      </div>

      <hr className="border-zinc-200" />
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-medium text-zinc-900">Recent history · ประวัติล่าสุด</h2>
          <p className="text-sm text-zinc-500">5 รายการล่าสุด · ข้อมูลจากเกตเวย์</p>
        </div>
        <HistoryRows history={history} compact />
        <p className="text-xs text-zinc-500 break-all">Gateway: {view.gateway ?? '—'} · {view.lastKnown ? 'Last known · ' : ''}{view.updatedAt ?? 'รอข้อมูล'}{view.rssi !== null ? ` · ${view.lastKnown ? 'Last known RSSI' : 'RSSI'} ${view.rssi} dBm` : ''}</p>
      </div>
    </section>
  );
}

export function PiAdminView({ view, history, read, onRefresh, onExport }: {
  view: TrayView;
  history: HistoryView;
  read: MonitorRead;
  onRefresh: () => void;
  onExport: () => void;
}) {
  const sourcePrefix = view.lastKnown ? 'Last known · ' : '';
  const telemetry = [
    ['Gateway', view.gateway ?? 'Unknown · ยังไม่มีข้อมูล'],
    ['Source heartbeat', view.updatedAt ?? 'No telemetry'],
    ['Source age', view.ageSeconds === null ? 'No telemetry' : `${view.ageSeconds} s`],
    ['RSSI', view.rssi === null ? 'No telemetry' : `${view.rssi} dBm`],
    ['PIR', 'No telemetry'], ['Sound DO', 'No telemetry'], ['ECHO', 'No telemetry'], ['flag', 'No telemetry'], ['RESET', 'No telemetry'],
  ];
  return (
    <section className="space-y-10" aria-label="Admin Console">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">Admin Console</h1>
          <p className="text-sm text-zinc-600">Source · Live same-origin GET <code className="text-zinc-800">/tray_state.json</code></p>
          <p className="text-xs text-zinc-500">Pi LIVE-READ-ONLY · Source heartbeat 30s · Stale after 90s</p>
        </div>
        <button type="button" onClick={onRefresh} disabled={read.pending} className={buttonClass}>{read.pending ? 'Reading…' : view.freshness === 'stale' ? 'Retry / Refresh' : 'Refresh now'}</button>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-medium text-zinc-900">เลือก Node</h2>
          <span className="text-sm text-zinc-600">{sourceStatus(view)}</span>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3" role="group" aria-label="Monitored Node">
          {view.gateway ? <button type="button" data-node={view.gateway} aria-pressed="true" className="inline-flex flex-wrap items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border bg-zinc-900 text-white border-zinc-900 break-all">
            {sourcePrefix}{view.gateway}<span className="text-xs text-zinc-300">Single gateway source</span>
          </button> : <span className="text-sm text-zinc-500">Awaiting source identity · ยังไม่มีข้อมูล Node ที่ตรวจสอบได้</span>}
        </div>
        <p role="status" className="text-sm text-zinc-600">{view.reason}</p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Metric label="Browser fetch latency" value={read.latencyMs === null ? 'Unavailable' : `${Math.round(read.latencyMs * 10) / 10} ms`} hint={read.pending ? 'Read in progress' : 'Latest successful tray GET + response body · browser measurement'} />
        <Metric label="End-to-End Latency" value="No telemetry" hint="No end-to-end timing in the monitored source" />
        <Metric label="Recorded events" value={history.status === 'available' ? String(history.events.length) : '—'} hint={history.status === 'available' ? 'Latest history · maximum 35 events' : history.status === 'loading' ? 'Loading history' : 'History unavailable'} />
        <Metric label="Source status" value={sourceStatus(view)} hint={view.updatedAt ? `${sourcePrefix}${view.updatedAt}` : 'No validated source data'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-4">
          <h2 className="text-base font-medium text-zinc-900">ช่องวางของ 4 ช่อง · RC522 readers</h2>
          <p className="text-sm text-zinc-500">{view.lastKnown ? 'Last known · ข้อมูลครั้งล่าสุด ไม่ใช่ค่าปัจจุบัน' : view.freshness === 'fresh' ? 'Validated tray detection · สถานะที่ตรวจสอบได้' : 'Waiting for validated source data · รอข้อมูลที่ตรวจสอบได้'}</p>
          <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">Four reader states</caption>
              <thead><tr className="border-b border-zinc-200 text-sm text-zinc-600">
                <th scope="col" className="py-3 px-4 font-medium">Reader / Item</th><th scope="col" className="py-3 px-4 font-medium">Detection</th>
              </tr></thead>
              <tbody className="divide-y divide-zinc-200 text-sm">{view.items.map((item) => <tr key={item.id} data-reader={item.id}>
                <th scope="row" className="py-3 px-4 font-medium text-zinc-900">{item.label}<span className="block text-xs font-normal text-zinc-500">{item.id}</span></th>
                <td className="py-3 px-4 text-zinc-700">{sourcePrefix}{detectionText(item)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
        <div className="lg:col-span-5 space-y-4">
          <h2 className="text-base font-medium text-zinc-900">Raspberry Pi · Gateway telemetry</h2>
          <p className="text-sm text-zinc-500">{sourcePrefix}Known source data · Missing telemetry is unavailable</p>
          <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">Raspberry Pi gateway telemetry</caption>
              <thead><tr className="border-b border-zinc-200 text-sm text-zinc-600"><th scope="col" className="py-3 px-4 font-medium">Signal</th><th scope="col" className="py-3 px-4 font-medium">Value</th></tr></thead>
              <tbody className="divide-y divide-zinc-200 text-sm">{telemetry.map(([name, value]) => <tr key={name}>
                <th scope="row" className="py-3 px-4 text-zinc-600 font-medium">{name}</th><td className="py-3 px-4 text-zinc-800 break-all tabular-nums">{value}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
      </div>

      <hr className="border-zinc-200" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {['Firebase', 'Telegram'].map((service) => <section key={service} className="space-y-4" aria-label={`${service} configuration status`}>
          <h2 className="text-base font-medium text-zinc-900">{service} · Configuration status</h2>
          <div className="bg-white border border-zinc-200 rounded-lg p-5 space-y-3">
            <span className="inline-flex text-xs font-medium text-zinc-700 bg-zinc-100 border border-zinc-200 px-2 py-1 rounded">Gateway-managed</span>
            <p className="text-sm text-zinc-700">Configuration status unavailable in this source.</p>
            <p className="text-sm text-zinc-500">Managed on the gateway · No browser actions or credentials.</p>
          </div>
        </section>)}
      </div>

      <hr className="border-zinc-200" />
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-zinc-900">Event Log</h2>
            <p className="text-sm text-zinc-600">Gateway history · GET /tray_history.json · newest first · latest 35</p>
          </div>
          <button type="button" onClick={onExport} disabled={history.status !== 'available' || history.events.length === 0} className="px-3.5 py-2 text-sm font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed fade-swap">Export CSV</button>
        </div>
        <HistoryRows history={history} />
      </div>
    </section>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <div className="bg-white border border-zinc-200 rounded-lg p-5 min-w-0">
    <p className="text-sm text-zinc-600">{label}</p>
    <p className="text-xl sm:text-2xl font-semibold text-zinc-900 tabular-nums mt-1 break-words">{value}</p>
    <p className="text-xs text-zinc-500 mt-1 break-words">{hint}</p>
  </div>;
}

export function PiDashboard({ view, history = emptyHistory, read = idleRead, onRefresh = noAction, onExport = noAction }: {
  view: TrayView;
  history?: HistoryView;
  read?: MonitorRead;
  onRefresh?: () => void;
  onExport?: () => void;
}) {
  const [panel, setPanel] = useState('user');
  const [dayMode, setDayMode] = useState('general');
  return (
    <div className="min-h-screen flex flex-col" data-freshness={view.freshness}>
      <header className="bg-white border-b border-zinc-200 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-lg font-semibold tracking-tight text-zinc-900 truncate">Don't Forget</span>
            <span className="hidden sm:inline text-zinc-300" aria-hidden="true">|</span>
            <span className="hidden sm:inline-flex items-center gap-2 text-sm text-zinc-600"><span className={`w-2 h-2 rounded-full ${view.freshness === 'fresh' ? 'bg-zinc-900' : 'bg-zinc-400'}`} />{sourceStatus(view)}</span>
          </div>
          <SegmentedControl id="view" label="สลับมุมมอง / View" kind="tabs" options={[{ id: 'user', label: 'User · ผู้ใช้' }, { id: 'admin', label: 'Admin' }]} value={panel} onSelect={setPanel} />
        </div>
      </header>
      <main className="flex-1 max-w-5xl w-full mx-auto px-5 sm:px-8 py-8 sm:py-10">
        <div id="view-user-panel" role="tabpanel" aria-labelledby="view-user" hidden={panel !== 'user'} tabIndex={0} className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-zinc-900">
          {panel === 'user' && <PiUserView view={view} history={history} dayMode={dayMode} onSelectDayMode={setDayMode} onRefresh={onRefresh} pending={read.pending} />}
        </div>
        <div id="view-admin-panel" role="tabpanel" aria-labelledby="view-admin" hidden={panel !== 'admin'} tabIndex={0} className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-zinc-900">
          {panel === 'admin' && <PiAdminView view={view} history={history} read={read} onRefresh={onRefresh} onExport={onExport} />}
        </div>
      </main>
      <footer className="border-t border-zinc-200 bg-white mt-auto">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-sm text-zinc-500">
          <span>Don't Forget — Smart Entryway Tray</span><span>Pi LIVE-READ-ONLY · อ่านสถานะเท่านั้น</span>
        </div>
      </footer>
    </div>
  );
}
