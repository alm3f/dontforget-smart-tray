import React from 'react';
import {
  type ConnectionState,
  type DataSource,
  type DayModeId,
  type EventLogItem,
  ITEMS,
  type ItemId,
  MODES,
  type NodeState,
  evaluateNode,
} from '../types';
import { ItemIcon, StatusIcon } from './Icons';
import { TrayIllustration } from './TrayIllustration';

interface UserViewProps {
  node: NodeState;
  dataSource: DataSource;
  connectionState: ConnectionState;
  events: EventLogItem[];
  onSwitchToDemo: () => void;
  onOpenAdmin: () => void;
  onRetryConnection: () => void;
  onSelectDayMode: (mode: DayModeId) => void;
  onToggleCustomItem: (itemId: ItemId) => void;
  onToggleSlotSimulated: (itemId: ItemId) => void;
}

export const UserView: React.FC<UserViewProps> = ({
  node,
  dataSource,
  connectionState,
  events,
  onSwitchToDemo,
  onOpenAdmin,
  onRetryConnection,
  onSelectDayMode,
  onToggleCustomItem,
  onToggleSlotSimulated,
}) => {
  const evalRes = evaluateNode(node);
  const requiredSet = new Set(evalRes.requiredIds);
  const isInteractiveDemo = dataSource === 'demo' && connectionState !== 'sim_offline';
  const userEvents = events.filter((e) => e.userText).slice(0, 5);

  const renderHero = () => {
    if (connectionState === 'disconnected') {
      return (
        <div className="rounded-xl border border-zinc-200 bg-white px-6 py-7 sm:px-8 sm:py-9 fade-swap">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-3">
              <p className="text-sm font-medium text-zinc-500">สถานะการเชื่อมต่อ</p>
              <h1 className="text-3xl sm:text-4xl font-semibold text-zinc-900 tracking-tight leading-tight">
                ยังไม่ได้เชื่อมต่อกับถาดวางของ
              </h1>
              <p className="text-base text-zinc-600 leading-relaxed">
                เชื่อมต่อฐานข้อมูลในหน้า Admin เพื่อแสดงสถานะจริงจากถาดหน้าประตู หรือเปิดโหมดทดลองเพื่อดูวิธีทำงานของหน้าจอ
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  onClick={onSwitchToDemo}
                  className="px-4 py-2.5 text-sm font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 fade-swap"
                >
                  เปิดโหมดทดลอง
                </button>
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="px-4 py-2.5 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 fade-swap"
                >
                  ตั้งค่าการเชื่อมต่อ
                </button>
              </div>
            </div>
            <div className="lg:col-span-5">
              <TrayIllustration node={node} interactive={false} onToggleSlot={onToggleSlotSimulated} />
            </div>
          </div>
        </div>
      );
    }

    if (connectionState === 'error' || connectionState === 'sim_offline') {
      return (
        <div className="rounded-xl border border-red-200 bg-red-50/70 px-6 py-7 sm:px-8 sm:py-9 fade-swap">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-red-700 font-medium text-sm">
                <StatusIcon type="alert" />
                <span>ไม่สามารถรับข้อมูลล่าสุดได้</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-semibold text-red-900 tracking-tight">
                การเชื่อมต่อขาดหายชั่วคราว
              </h1>
              <p className="text-base text-red-800">
                กรุณาตรวจสอบอินเทอร์เน็ตหรือไฟเลี้ยงของถาดวางของ ระบบจะเชื่อมต่อกลับให้อัตโนมัติ
              </p>
            </div>
            <button
              type="button"
              onClick={onRetryConnection}
              className="px-4 py-2.5 text-sm font-medium text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-50 shrink-0 fade-swap"
            >
              ลองเชื่อมต่อใหม่
            </button>
          </div>
        </div>
      );
    }

    if (!evalRes.hasData) {
      return (
        <div className="rounded-xl border border-zinc-200 bg-white px-6 py-7 sm:px-8 sm:py-9 fade-swap">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-2">
              <p className="text-sm font-medium text-zinc-500">เชื่อมต่อแล้ว</p>
              <h1 className="text-3xl sm:text-4xl font-semibold text-zinc-900 tracking-tight">
                ยังไม่มีข้อมูลจากถาดวางของ
              </h1>
              <p className="text-base text-zinc-600">
                ลองวางหรือหยิบสิ่งของบนถาดหน้าประตู เมื่อระบบได้รับสัญญาณ สถานะความพร้อมจะปรากฏที่นี่ทันที
              </p>
            </div>
            <div className="lg:col-span-5">
              <TrayIllustration node={node} interactive={false} onToggleSlot={onToggleSlotSimulated} />
            </div>
          </div>
        </div>
      );
    }

    const totalReq = evalRes.requiredIds.length;
    const isReady = evalRes.isReady === true;
    const missingNames = evalRes.missingItems.map((i) => i.nameTh).join(', ');

    return (
      <div
        className={`rounded-xl border px-6 py-7 sm:px-8 sm:py-9 fade-swap ${
          isReady ? 'border-green-300 bg-green-50/80' : 'border-red-300 bg-red-50/80'
        }`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-3">
            <div
              className={`inline-flex items-center gap-2 font-medium text-sm ${
                isReady ? 'text-green-800' : 'text-red-800'
              }`}
            >
              <StatusIcon type={isReady ? 'check' : 'alert'} />
              <span>{isReady ? 'ตรวจสอบครบถ้วน' : 'ของที่จำเป็นยังวางอยู่บนถาด'}</span>
            </div>

            <h1
              className={`text-3xl sm:text-5xl font-semibold tracking-tight leading-tight ${
                isReady ? 'text-green-950' : 'text-red-950'
              }`}
            >
              {isReady ? 'พร้อมออกจากห้อง' : `ยังขาด: ${missingNames}`}
            </h1>

            <p className={`text-base ${isReady ? 'text-green-900' : 'text-red-900'}`}>
              {isReady
                ? totalReq === 0
                  ? 'ไม่ได้กำหนดรายการของที่ต้องพกสำหรับวันนี้'
                  : `หยิบของที่จำเป็นสำหรับ${MODES[node.mode].label}ครบแล้ว (${evalRes.pickedRequiredCount} จาก ${totalReq} ชิ้น)`
                : `กรุณาหยิบสิ่งของดังกล่าวออกจากถาดก่อนออกจากห้อง (${MODES[node.mode].label})`}
            </p>
          </div>

          <div className="lg:col-span-5">
            <TrayIllustration
              node={node}
              interactive={isInteractiveDemo}
              onToggleSlot={onToggleSlotSimulated}
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <section className="space-y-10">
      {renderHero()}

      {/* Day Mode Segmented Control */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="text-base font-medium text-zinc-900">โหมดการใช้งานวันนี้</h2>
          <p className="text-sm text-zinc-600">{MODES[node.mode].caption}</p>
        </div>

        <div
          className="inline-flex flex-wrap gap-1 bg-zinc-100 p-1 rounded-lg border border-zinc-200 w-full sm:w-auto"
          role="radiogroup"
          aria-label="เลือกโหมดการใช้งานวันนี้"
        >
          {Object.values(MODES).map((m) => {
            const active = node.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSelectDayMode(m.id)}
                className={`flex-1 sm:flex-none px-4 py-2 text-sm font-medium rounded-md fade-swap ${
                  active ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:text-zinc-900'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {node.mode === 'custom' && (
          <div className="pt-2">
            <p className="text-sm text-zinc-600 mb-3">เลือกสิ่งของที่ต้องพกในวันนี้:</p>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              {ITEMS.map((item) => (
                <label
                  key={item.id}
                  className="inline-flex items-center gap-2 text-sm text-zinc-800 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={node.customRequired.includes(item.id)}
                    onChange={() => onToggleCustomItem(item.id)}
                    className="w-4 h-4 accent-zinc-900 rounded cursor-pointer"
                  />
                  <span>{item.nameTh}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      <hr className="border-zinc-200" />

      {/* 4-Item Status Grid */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
          <h2 className="text-base font-medium text-zinc-900">สิ่งของบนถาด (4 ช่อง)</h2>
          <p className="text-sm text-zinc-500">
            {isInteractiveDemo
              ? 'โหมดทดลอง: คลิกที่ช่องหรือรูปถาดเพื่อจำลองการหยิบหรือวาง'
              : 'แสดงสถานะของแต่ละชิ้นบนถาดหน้าประตู'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {ITEMS.map((item) => {
            const slot = node.slots[item.id];
            const isRequired = requiredSet.has(item.id);

            let cardBorder = 'border-zinc-200 bg-white';
            let statusColor = 'text-zinc-500';
            let statusType: 'check' | 'alert' | 'minus' = 'minus';
            let statusText = 'ยังไม่มีข้อมูล';
            let subText = isRequired ? 'ต้องพกวันนี้' : 'ไม่จำเป็นวันนี้';

            if (evalRes.hasData && slot) {
              if (slot.unknownObject) {
                cardBorder = 'border-red-300 bg-red-50/40';
                statusColor = 'text-red-800';
                statusType = 'alert';
                statusText = 'พบสิ่งของที่ไม่รู้จักวางอยู่';
                subText = 'กรุณาตรวจสอบช่องวางของ';
              } else if (slot.present === true) {
                cardBorder = isRequired ? 'border-red-300 bg-red-50/40' : 'border-zinc-200 bg-white';
                statusColor = isRequired ? 'text-red-800' : 'text-zinc-700';
                statusType = isRequired ? 'alert' : 'minus';
                statusText = isRequired ? 'อยู่บนถาด (ยังไม่ได้หยิบ)' : 'อยู่บนถาด';
              } else if (slot.present === false) {
                cardBorder = isRequired ? 'border-green-300 bg-green-50/40' : 'border-zinc-200 bg-white';
                statusColor = isRequired ? 'text-green-800' : 'text-zinc-600';
                statusType = 'check';
                statusText = isRequired ? 'ไม่อยู่บนถาด (หยิบไปแล้ว)' : 'ไม่อยู่บนถาด';
              }
            }

            return (
              <div
                key={item.id}
                role={isInteractiveDemo ? 'button' : undefined}
                tabIndex={isInteractiveDemo ? 0 : undefined}
                onClick={isInteractiveDemo ? () => onToggleSlotSimulated(item.id) : undefined}
                onKeyDown={
                  isInteractiveDemo
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onToggleSlotSimulated(item.id);
                        }
                      }
                    : undefined
                }
                className={`rounded-xl border ${cardBorder} p-5 flex flex-col justify-between gap-4 fade-swap ${
                  isInteractiveDemo ? 'cursor-pointer hover:border-zinc-400' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-zinc-900">
                    <ItemIcon id={item.id} />
                    <span className="text-lg font-medium">{item.nameTh}</span>
                  </div>
                  <span className={`text-sm ${isRequired ? 'text-zinc-800 font-medium' : 'text-zinc-500'}`}>
                    {subText}
                  </span>
                </div>
                <div className={`flex items-center gap-2 text-sm font-medium ${statusColor}`}>
                  <StatusIcon type={statusType} />
                  <span>{statusText}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <hr className="border-zinc-200" />

      {/* Recent 5 Human-Readable Activity Items */}
      <div className="space-y-4">
        <h2 className="text-base font-medium text-zinc-900">ประวัติล่าสุด</h2>
        <div className="divide-y divide-zinc-200 border-t border-b border-zinc-200 bg-white">
          {userEvents.length === 0 ? (
            <div className="py-6 px-4 text-sm text-zinc-500">
              ยังไม่มีประวัติการใช้งาน — เมื่อมีการวางหรือหยิบสิ่งของ รายการล่าสุด 5 รายการจะแสดงที่นี่
            </div>
          ) : (
            userEvents.map((ev, idx) => (
              <div key={`${ev.iso}-${idx}`} className="py-3.5 px-4 flex items-baseline gap-4 text-sm sm:text-base">
                <span className="text-zinc-500 tabular-nums shrink-0">{ev.timeShort}</span>
                <span className="text-zinc-900">{ev.userText}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
};