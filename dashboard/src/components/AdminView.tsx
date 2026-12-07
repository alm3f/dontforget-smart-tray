import React, { useState } from 'react';
import {
  type ConnectionState,
  type DataSource,
  type EventLogItem,
  type FirebaseConfig,
  ITEMS,
  type ItemId,
  MODES,
  type NodeState,
  type TelegramConfig,
  evaluateNode,
} from '../types';
import { buildTelegramMessage, exportEventsToCSV } from '../services/api';

interface AdminViewProps {
  nodes: Record<string, NodeState>;
  activeNodeId: string;
  dataSource: DataSource;
  connectionState: ConnectionState;
  pollLatencies: number[];
  e2eLatencies: number[];
  lastSyncText: string;
  events: EventLogItem[];
  fbConfig: FirebaseConfig;
  tgConfig: TelegramConfig;
  onSetDataSource: (src: DataSource) => void;
  onPollNow: () => void;
  onSelectNode: (id: string) => void;
  onToggleSlotSim: (itemId: ItemId) => void;
  onSimDoorExit: () => void;
  onSimUnknownObject: () => void;
  onSimConnectionDrop: () => void;
  onSimTogglePir: () => void;
  onSimDistanceChange: (cm: number) => void;
  onSimToggleSound: () => void;
  onSimToggleStop: () => void;
  onSaveFirebase: (cfg: FirebaseConfig) => void;
  onClearFirebase: () => void;
  onSaveTelegram: (cfg: TelegramConfig) => void;
  onSendTelegramTest: () => Promise<{ ok: boolean; msg: string }>;
  onClearLogs: () => void;
}

function summarizeMs(arr: number[]): { latest: string; stats: string } {
  if (arr.length === 0) return { latest: '—', stats: 'ยังไม่มีข้อมูลการวัด' };
  const latest = arr[arr.length - 1];
  const mean = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
  return {
    latest: `${latest} ms`,
    stats: `Mean ${mean} · Min ${Math.min(...arr)} · Max ${Math.max(...arr)} ms (n=${arr.length})`,
  };
}

export const AdminView: React.FC<AdminViewProps> = ({
  nodes,
  activeNodeId,
  dataSource,
  connectionState,
  pollLatencies,
  e2eLatencies,
  lastSyncText,
  events,
  fbConfig,
  tgConfig,
  onSetDataSource,
  onPollNow,
  onSelectNode,
  onToggleSlotSim,
  onSimDoorExit,
  onSimUnknownObject,
  onSimConnectionDrop,
  onSimTogglePir,
  onSimDistanceChange,
  onSimToggleSound,
  onSimToggleStop,
  onSaveFirebase,
  onClearFirebase,
  onSaveTelegram,
  onSendTelegramTest,
  onClearLogs,
}) => {
  const [fbForm, setFbForm] = useState<FirebaseConfig>(fbConfig);
  const [tgForm, setTgForm] = useState<TelegramConfig>(tgConfig);
  const [fbFeedback, setFbFeedback] = useState('');
  const [tgFeedback, setTgFeedback] = useState<{ text: string; isErr?: boolean }>({ text: '' });

  const node = nodes[activeNodeId];
  const evalRes = evaluateNode(node);
  const isDemo = dataSource === 'demo';
  const nodeIsSimulated = isDemo || node.isSimulated;
  const requiredSet = new Set(evalRes.requiredIds);

  const pollSummary = summarizeMs(pollLatencies);
  const e2eSummary = summarizeMs(e2eLatencies);

  const handleFbSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbForm.url.trim()) {
      setFbFeedback('กรุณาระบุ Database URL');
      return;
    }
    onSaveFirebase({ ...fbForm, url: fbForm.url.trim(), path: fbForm.path.trim() || 'tray_state' });
    setFbFeedback('บันทึกและเริ่มเชื่อมต่อ Live แล้ว');
  };

  const handleTgSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveTelegram({ token: tgForm.token.trim(), chatId: tgForm.chatId.trim() });
    setTgFeedback({ text: 'บันทึกค่าลง localStorage แล้ว' });
  };

  const handleTgTest = async () => {
    setTgFeedback({ text: 'กำลังส่ง...' });
    const res = await onSendTelegramTest();
    setTgFeedback({ text: res.msg, isErr: !res.ok });
  };

  const copySchema = () => {
    const schema = {
      mode: 'university',
      custom_required: ['keys', 'wallet', 'keycard'],
      slots: {
        keys: { present: true, uid: '04A1B2C3', ir: true },
        wallet: { present: true, uid: '04D4E5F6' },
        keycard: { present: false, uid: null },
        phone: { present: false, uid: null },
      },
      gateway: {
        pir_motion: false,
        distance_cm: 120,
        sound_detected: false,
        stop_pressed: false,
        servo_angle: 0,
      },
      sent_ms: Date.now(),
      updated_at: new Date().toISOString(),
    };
    navigator.clipboard?.writeText(JSON.stringify(schema, null, 2));
    setFbFeedback('คัดลอก JSON Schema (tray_state) แล้ว');
  };

  return (
    <section className="space-y-10">
      {/* Header & Source */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-zinc-200">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">Admin Console</h1>
          <p className="text-sm text-zinc-600 mt-1">
            ตรวจสอบสถานะ Node (RC522 ×4), เซนเซอร์ฝั่ง Raspberry Pi, ทดสอบระบบ และส่งออกข้อมูล
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center bg-zinc-100 p-1 rounded-lg border border-zinc-200">
            <button
              type="button"
              onClick={() => onSetDataSource('live')}
              className={`px-3 py-1.5 text-sm font-medium rounded-md fade-swap ${
                !isDemo ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Live (Firebase)
            </button>
            <button
              type="button"
              onClick={() => onSetDataSource('demo')}
              className={`px-3 py-1.5 text-sm font-medium rounded-md fade-swap ${
                isDemo ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Demo (Simulated)
            </button>
          </div>

          <button
            type="button"
            disabled={isDemo}
            onClick={onPollNow}
            className={`px-3.5 py-2 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap ${
              isDemo ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            ดึงข้อมูลทันที
          </button>
        </div>
      </div>

      {/* Node Tabs (1 Physical + 2 Simulated) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium text-zinc-900">เลือก Node</h2>
          <span className="text-sm text-zinc-600">
            ID: {node.id} · โหมด: {MODES[node.mode].label}
          </span>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3">
          {Object.values(nodes).map((n) => {
            const active = n.id === activeNodeId;
            const showSim = n.isSimulated || isDemo;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onSelectNode(n.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border fade-swap ${
                  active
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                }`}
              >
                <span>{n.label}</span>
                {showSim ? (
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded ${
                      active ? 'bg-zinc-700 text-zinc-100' : 'bg-zinc-100 text-zinc-700 border border-zinc-300'
                    }`}
                  >
                    Simulated
                  </span>
                ) : (
                  <span className={`text-xs ${active ? 'text-zinc-300' : 'text-zinc-500'}`}>Physical</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Honest Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 py-5 border-y border-zinc-200 bg-white px-5 rounded-lg">
        <div>
          <p className="text-sm text-zinc-600">Firebase Poll Latency</p>
          <p className="text-2xl font-semibold text-zinc-900 tabular-nums mt-1">{pollSummary.latest}</p>
          <p className="text-sm text-zinc-500 tabular-nums mt-0.5">{pollSummary.stats}</p>
        </div>
        <div className="border-l border-zinc-200 pl-5">
          <p className="text-sm text-zinc-600">End-to-End Latency</p>
          <p className="text-2xl font-semibold text-zinc-900 tabular-nums mt-1">{e2eSummary.latest}</p>
          <p className="text-sm text-zinc-500 tabular-nums mt-0.5">
            {e2eLatencies.length > 0 ? e2eSummary.stats : 'รอค่า sent_ms จาก Node'}
          </p>
        </div>
        <div className="lg:border-l lg:border-zinc-200 lg:pl-5">
          <p className="text-sm text-zinc-600">เหตุการณ์ที่บันทึกได้</p>
          <p className="text-2xl font-semibold text-zinc-900 tabular-nums mt-1">{events.length}</p>
          <p className="text-sm text-zinc-500 mt-0.5">อัปเดตล่าสุด: {lastSyncText}</p>
        </div>
        <div className="border-l border-zinc-200 pl-5">
          <p className="text-sm text-zinc-600">การประเมินความพร้อม</p>
          <p
            className={`text-2xl font-semibold mt-1 ${
              !evalRes.hasData ? 'text-zinc-900' : evalRes.isReady ? 'text-green-700' : 'text-red-700'
            }`}
          >
            {!evalRes.hasData ? '—' : evalRes.isReady ? 'Ready' : `Not Ready (${evalRes.missingItems.length})`}
          </p>
          <p className="text-sm text-zinc-500 mt-0.5">Rule-based checklist</p>
        </div>
      </div>

      {/* Slots Table + Pi Gateway Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-medium text-zinc-900">ช่องวางของ 4 ช่อง (NodeMCU · RC522 ×4)</h2>
            <span className="text-sm text-zinc-500">
              {nodeIsSimulated
                ? 'แหล่งข้อมูล: Simulated'
                : connectionState === 'connected'
                  ? 'แหล่งข้อมูล: Live Firebase'
                  : 'ยังไม่ได้เชื่อมต่อ Live Firebase'}
            </span>
          </div>

          <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 text-sm text-zinc-600">
                  <th className="py-3 px-4 font-medium">ช่อง / สิ่งของ</th>
                  <th className="py-3 px-3 font-medium">UID (RC522)</th>
                  <th className="py-3 px-3 font-medium">HW-201 IR</th>
                  <th className="py-3 px-3 font-medium">สถานะ</th>
                  <th className="py-3 px-4 font-medium text-right">จำลอง (Simulated)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 text-sm">
                {ITEMS.map((item) => {
                  const slot = node.slots[item.id];
                  const req = requiredSet.has(item.id);
                  return (
                    <tr key={item.id}>
                      <td className="py-3 px-4">
                        <div className="font-medium text-zinc-900">
                          {item.slotIndex}. {item.nameTh}
                        </div>
                        <div className="text-xs text-zinc-500">{req ? 'Required วันนี้' : 'Optional'}</div>
                      </td>
                      <td className="py-3 px-3 text-zinc-700 tabular-nums">
                        {evalRes.hasData ? slot.uid || 'null' : '—'}
                      </td>
                      <td className="py-3 px-3 text-zinc-700">
                        {item.id !== 'keys'
                          ? '—'
                          : evalRes.hasData && slot.ir !== null
                            ? slot.ir
                              ? 'true'
                              : 'false'
                            : '—'}
                      </td>
                      <td className="py-3 px-3">
                        {!evalRes.hasData ? (
                          <span className="text-zinc-500">—</span>
                        ) : slot.unknownObject ? (
                          <span className="text-red-700 font-medium">Unknown Object (IR only)</span>
                        ) : slot.present === true ? (
                          <span className={req ? 'text-red-700 font-medium' : 'text-zinc-700'}>
                            {req ? 'อยู่บนถาด (ยังไม่ได้หยิบ)' : 'อยู่บนถาด'}
                          </span>
                        ) : (
                          <span className={req ? 'text-green-700 font-medium' : 'text-zinc-500'}>
                            {req ? 'หยิบออกไปแล้ว' : 'ว่าง'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {nodeIsSimulated ? (
                          <button
                            type="button"
                            onClick={() => onToggleSlotSim(item.id)}
                            className="px-2.5 py-1 text-xs font-medium text-zinc-800 border border-zinc-300 rounded hover:bg-zinc-50"
                          >
                            {slot.present ? 'หยิบออก' : 'วางลงถาด'}
                          </button>
                        ) : (
                          <span className="text-xs text-zinc-400">Live only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-zinc-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-zinc-900">เครื่องมือทดสอบและจำลองเหตุการณ์</h3>
              <span className="text-xs font-medium text-zinc-700 bg-zinc-100 border border-zinc-300 px-2 py-0.5 rounded">
                Simulated
              </span>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={onSimDoorExit}
                className="px-3.5 py-2 text-sm font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 fade-swap"
              >
                จำลองเดินเข้าหาประตู (Simulated)
              </button>
              <button
                type="button"
                onClick={onSimUnknownObject}
                className="px-3.5 py-2 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap"
              >
                จำลองวัตถุไม่มีแท็ก ช่อง 1 IR (Simulated)
              </button>
              <button
                type="button"
                onClick={onSimConnectionDrop}
                className="px-3.5 py-2 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap"
              >
                {connectionState === 'sim_offline' ? 'กู้คืนการเชื่อมต่อ (Simulated)' : 'จำลองเน็ตหลุด (Simulated)'}
              </button>
            </div>
          </div>
        </div>

        {/* Gateway Telemetry (Pi 4 Actual Hardware Set) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-medium text-zinc-900">Raspberry Pi 4 Gateway Telemetry</h2>
            {nodeIsSimulated && (
              <span className="text-xs font-medium text-zinc-700 bg-zinc-100 border border-zinc-300 px-2 py-0.5 rounded">
                Simulated
              </span>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-lg divide-y divide-zinc-200">
            {/* PIR Motion */}
            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-900">HC-SR501 PIR (GPIO17)</p>
                <p className="text-xs text-zinc-500">ตรวจจับการเคลื่อนไหวหน้าประตู</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium text-zinc-900">
                  {node.gateway.pirMotion === null ? '—' : node.gateway.pirMotion ? 'พบการเคลื่อนไหว' : 'นิ่ง'}
                </span>
                {nodeIsSimulated && (
                  <button
                    type="button"
                    onClick={onSimTogglePir}
                    className="px-2.5 py-1 text-xs font-medium text-zinc-800 border border-zinc-300 rounded hover:bg-zinc-50"
                  >
                    สลับ
                  </button>
                )}
              </div>
            </div>

            {/* Ultrasonic */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-zinc-900">HC-SR04+ Ultrasonic (GPIO23/24)</p>
                  <p className="text-xs text-zinc-500">เริ่มตรวจเมื่อระยะน้อยกว่า 80 cm</p>
                </div>
                <span className="text-base font-semibold text-zinc-900 tabular-nums">
                  {node.gateway.distanceCm !== null ? `${node.gateway.distanceCm} cm` : '—'}
                </span>
              </div>
              {nodeIsSimulated && (
                <div className="pt-1">
                  <label className="flex items-center justify-between text-xs text-zinc-600 mb-1">
                    <span>ปรับระยะจำลอง (Simulated)</span>
                    <span className="tabular-nums">20 – 200 cm</span>
                  </label>
                  <input
                    type="range"
                    min={20}
                    max={200}
                    value={node.gateway.distanceCm ?? 135}
                    onChange={(e) => onSimDistanceChange(Number(e.target.value))}
                    className="w-full accent-zinc-900 cursor-pointer"
                  />
                </div>
              )}
            </div>

            {/* Sound Sensor */}
            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-900">Sound Sensor DO (GPIO27)</p>
                <p className="text-xs text-zinc-500">สัญญาณเสียงเสริม (ไม่สั่งแจ้งเตือนเดี่ยว)</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium text-zinc-900">
                  {node.gateway.soundDetected === null ? '—' : node.gateway.soundDetected ? 'ตรวจพบเสียง' : 'ปกติ'}
                </span>
                {nodeIsSimulated && (
                  <button
                    type="button"
                    onClick={onSimToggleSound}
                    className="px-2.5 py-1 text-xs font-medium text-zinc-800 border border-zinc-300 rounded hover:bg-zinc-50"
                  >
                    สลับ
                  </button>
                )}
              </div>
            </div>

            {/* STOP Button */}
            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-900">ปุ่ม STOP (GPIO22)</p>
                <p className="text-xs text-zinc-500">หยุดการยกธงและยกเลิกสถานะแจ้งเตือน</p>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={`text-sm font-medium ${
                    node.gateway.stopPressed ? 'text-red-700' : 'text-zinc-900'
                  }`}
                >
                  {node.gateway.stopPressed === null ? '—' : node.gateway.stopPressed ? 'กด STOP อยู่' : 'Idle'}
                </span>
                {nodeIsSimulated && (
                  <button
                    type="button"
                    onClick={onSimToggleStop}
                    className="px-2.5 py-1 text-xs font-medium text-red-800 border border-red-300 rounded hover:bg-red-50"
                  >
                    {node.gateway.stopPressed ? 'ปล่อย' : 'กด STOP'}
                  </button>
                )}
              </div>
            </div>

            {/* SG90 Servo Flag */}
            <div className="p-4 flex items-center justify-between gap-4 bg-zinc-50/70">
              <div>
                <p className="text-sm font-medium text-zinc-900">SG90 Servo Flag (GPIO18 PWM)</p>
                <p className="text-xs text-zinc-500">Actuator ยกธงเตือนหน้าประตู</p>
              </div>
              <span
                className={`text-sm font-semibold tabular-nums ${
                  (node.gateway.servoAngle ?? 0) > 0 ? 'text-red-700' : 'text-zinc-900'
                }`}
              >
                {node.gateway.servoAngle === null
                  ? '—'
                  : node.gateway.servoAngle > 0
                    ? `ยกธงเตือน (${node.gateway.servoAngle}°)`
                    : `ปกติ (${node.gateway.servoAngle}°)`}
              </span>
            </div>
          </div>
        </div>
      </div>

      <hr className="border-zinc-200" />

      {/* Firebase & Telegram Config */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-zinc-900">ตั้งค่า Firebase Realtime Database</h2>
            <button
              type="button"
              onClick={copySchema}
              className="text-sm font-medium text-zinc-700 underline underline-offset-4 hover:text-zinc-900"
            >
              คัดลอก JSON Schema
            </button>
          </div>
          <form onSubmit={handleFbSubmit} className="bg-white border border-zinc-200 rounded-lg p-5 space-y-4">
            <div>
              <label className="block text-sm font-medium text-zinc-800 mb-1">Database URL</label>
              <input
                type="url"
                value={fbForm.url}
                onChange={(e) => setFbForm({ ...fbForm, url: e.target.value })}
                placeholder="https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app"
                className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-zinc-800 mb-1">Node Path</label>
                <input
                  type="text"
                  value={fbForm.path}
                  onChange={(e) => setFbForm({ ...fbForm, path: e.target.value })}
                  placeholder="tray_state"
                  className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-zinc-800 mb-1">Poll Interval (ms)</label>
                <input
                  type="number"
                  min={1000}
                  max={30000}
                  step={500}
                  value={fbForm.interval}
                  onChange={(e) => setFbForm({ ...fbForm, interval: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900 tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-zinc-800 mb-1">
                Auth Token (ไม่บังคับ — เก็บเฉพาะในเครื่องนี้)
              </label>
              <input
                type="password"
                autoComplete="off"
                value={fbForm.auth}
                onChange={(e) => setFbForm({ ...fbForm, auth: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 fade-swap"
              >
                บันทึกและเชื่อมต่อ Live
              </button>
              <button
                type="button"
                onClick={() => {
                  const empty = { url: '', path: 'tray_state', auth: '', interval: 2500 };
                  setFbForm(empty);
                  onClearFirebase();
                  setFbFeedback('ล้างค่าการเชื่อมต่อแล้ว');
                }}
                className="px-3.5 py-2 text-sm font-medium text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap"
              >
                ล้างการตั้งค่า
              </button>
              {fbFeedback && <span className="text-sm text-zinc-600">{fbFeedback}</span>}
            </div>
          </form>
        </div>

        <div className="space-y-4">
          <h2 className="text-base font-medium text-zinc-900">การแจ้งเตือน Telegram & ตัวอย่างข้อความ</h2>
          <div className="bg-white border border-zinc-200 rounded-lg p-5 space-y-4">
            <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-lg space-y-1.5">
              <p className="text-xs font-medium text-zinc-500">ตัวอย่างข้อความที่จะส่งเมื่อของไม่ครบ</p>
              <pre className="text-sm text-zinc-800 whitespace-pre-wrap font-sans leading-relaxed">
                {buildTelegramMessage(node)}
              </pre>
            </div>
            <form onSubmit={handleTgSubmit} className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-zinc-800 mb-1">
                  Bot Token (เก็บใน localStorage เท่านั้น)
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={tgForm.token}
                  onChange={(e) => setTgForm({ ...tgForm, token: e.target.value })}
                  placeholder="1234567890:AAH..."
                  className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-zinc-800 mb-1">Chat ID</label>
                <input
                  type="text"
                  value={tgForm.chatId}
                  onChange={(e) => setTgForm({ ...tgForm, chatId: e.target.value })}
                  placeholder="123456789"
                  className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900 tabular-nums"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 fade-swap"
                >
                  บันทึกค่า Telegram
                </button>
                <button
                  type="button"
                  onClick={handleTgTest}
                  className="px-3.5 py-2 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap"
                >
                  ส่งแจ้งเตือนทดสอบ
                </button>
                {tgFeedback.text && (
                  <span className={`text-sm ${tgFeedback.isErr ? 'text-red-700' : 'text-green-700'}`}>
                    {tgFeedback.text}
                  </span>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>

      <hr className="border-zinc-200" />

      {/* Event Log & Export */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-zinc-900">Event Log</h2>
            <p className="text-sm text-zinc-600">บันทึกเหตุการณ์ที่เกิดขึ้นจริงในเซสชันนี้ (ไม่มีข้อมูลจำลองเริ่มต้น)</p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => (events.length ? exportEventsToCSV(events) : alert('ยังไม่มีบันทึกเหตุการณ์สำหรับส่งออก'))}
              className="px-3.5 py-2 text-sm font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 fade-swap"
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={onClearLogs}
              className="px-3.5 py-2 text-sm font-medium text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap"
            >
              ล้างประวัติ
            </button>
          </div>
        </div>

        <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-200 text-sm text-zinc-600">
                <th className="py-3 px-4 font-medium w-28">เวลา</th>
                <th className="py-3 px-4 font-medium w-44">Node</th>
                <th className="py-3 px-4 font-medium w-32">แหล่งข้อมูล</th>
                <th className="py-3 px-4 font-medium">รายละเอียด</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 text-sm">
              {events.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 px-4 text-center text-zinc-500">
                    ยังไม่มีบันทึกเหตุการณ์ (—)
                  </td>
                </tr>
              ) : (
                events.map((ev, idx) => (
                  <tr key={`${ev.iso}-${idx}`}>
                    <td className="py-3 px-4 text-zinc-600 tabular-nums">{ev.timeFull}</td>
                    <td className="py-3 px-4 text-zinc-800">{ev.nodeId}</td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          ev.source === 'Simulated'
                            ? 'text-xs font-medium text-zinc-700 bg-zinc-100 border border-zinc-300 px-2 py-0.5 rounded'
                            : 'text-xs font-medium text-zinc-800'
                        }
                      >
                        {ev.source}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-zinc-900">{ev.adminDetail || ev.userText}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};