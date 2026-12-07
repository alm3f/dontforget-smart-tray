import {
  type DayModeId,
  type EventLogItem,
  type FirebaseConfig,
  ITEMS,
  type ItemId,
  MODES,
  type NodeState,
  type TelegramConfig,
  createEmptySlots,
  evaluateNode,
} from '../types';

export function formatTimeHHMM(date = new Date()): string {
  return date.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function formatTimeHHMMSS(date = new Date()): string {
  return date.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function buildFirebaseEndpoint(cfg: FirebaseConfig, subpath = ''): string {
  const base = cfg.url.replace(/\/+$/, '');
  const cleanRoot = cfg.path.replace(/^\/+|\/+$/g, '');
  const fullPath = [cleanRoot, subpath].filter(Boolean).join('/');
  const authQuery = cfg.auth ? `?auth=${encodeURIComponent(cfg.auth)}` : '';
  return `${base}/${fullPath}.json${authQuery}`;
}

export function normalizeRemoteNode(
  nodeId: string,
  raw: Record<string, unknown> | null | undefined,
  existing: NodeState
): { node: NodeState; newEvents: EventLogItem[]; e2eMs: number | null } {
  const newEvents: EventLogItem[] = [];
  let e2eMs: number | null = null;

  if (!raw || typeof raw !== 'object') {
    return { node: { ...existing, hasData: false }, newEvents, e2eMs };
  }

  const nextSlots = createEmptySlots();
  const rawSlots = (raw.slots || raw.items || raw) as Record<string, unknown>;

  const aliasMap: Record<ItemId, string[]> = {
    keys: ['keys', 'key', 'Key', 'House Key', 'slot_1', 'slot1', '1'],
    wallet: ['wallet', 'Wallet', 'slot_2', 'slot2', '2'],
    keycard: ['keycard', 'Keycard', 'student_card', 'Student Card', 'slot_3', 'slot3', '3'],
    phone: ['phone', 'Phone', 'slot_4', 'slot4', '4'],
  };

  let foundAny = false;

  ITEMS.forEach((item) => {
    let entry: unknown = undefined;
    for (const key of aliasMap[item.id]) {
      if (rawSlots && rawSlots[key] !== undefined) {
        entry = rawSlots[key];
        break;
      }
    }

    if (entry === undefined) {
      nextSlots[item.id] = existing.slots[item.id];
      return;
    }

    foundAny = true;
    let present: boolean | null = null;
    let uid: string | null = null;
    let ir: boolean | null = null;
    let unknownObject = false;

    if (typeof entry === 'boolean') {
      present = entry;
      uid = entry ? item.defaultUid : null;
    } else if (typeof entry === 'string') {
      const lower = entry.toLowerCase();
      present = lower === 'present' || lower === 'on_tray' || lower === 'true';
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      if (typeof obj.present === 'boolean') present = obj.present;
      else if (typeof obj.on_tray === 'boolean') present = obj.on_tray;

      if (typeof obj.uid === 'string') uid = obj.uid;
      else if (typeof obj.rfid === 'string') uid = obj.rfid;

      if (typeof obj.ir === 'boolean') ir = obj.ir;
      unknownObject = Boolean(ir === true && !uid && present === false);
    }

    nextSlots[item.id] = { present, uid, ir, unknownObject };

    const prevPresent = existing.slots[item.id]?.present;
    if (existing.hasData && prevPresent !== null && present !== null && prevPresent !== present) {
      const now = new Date();
      newEvents.push({
        iso: now.toISOString(),
        timeShort: formatTimeHHMM(now),
        timeFull: formatTimeHHMMSS(now),
        nodeId,
        source: existing.isSimulated ? 'Simulated' : 'Live',
        userText: present ? `วาง${item.nameTh}ลงถาด` : `หยิบ${item.nameTh}ออกจากถาด`,
        adminDetail: `${item.id}: present=${present}, uid=${uid ?? 'null'}`,
      });
    }
  });

  const gw = (raw.gateway || raw) as Record<string, unknown>;
  const sentMs = typeof raw.sent_ms === 'number' ? raw.sent_ms : existing.sentMs;
  if (typeof raw.sent_ms === 'number' && raw.sent_ms !== existing.sentMs) {
    const diff = Math.round(Date.now() - raw.sent_ms);
    if (diff >= 0 && diff < 60000) e2eMs = diff;
  }

  const nextMode =
    typeof raw.mode === 'string' && raw.mode in MODES ? (raw.mode as DayModeId) : existing.mode;
  const nextCustom = Array.isArray(raw.custom_required)
    ? (raw.custom_required.filter((x) => ITEMS.some((i) => i.id === x)) as ItemId[])
    : existing.customRequired;

  return {
    node: {
      ...existing,
      hasData: foundAny,
      mode: nextMode,
      customRequired: nextCustom,
      slots: nextSlots,
      gateway: {
        pirMotion: typeof gw.pir_motion === 'boolean' ? gw.pir_motion : null,
        distanceCm: typeof gw.distance_cm === 'number' ? gw.distance_cm : null,
        soundDetected: typeof gw.sound_detected === 'boolean' ? gw.sound_detected : null,
        stopPressed: typeof gw.stop_pressed === 'boolean' ? gw.stop_pressed : null,
        servoAngle: typeof gw.servo_angle === 'number' ? gw.servo_angle : null,
      },
      sentMs,
      updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : formatTimeHHMMSS(),
    },
    newEvents,
    e2eMs,
  };
}

export async function patchNodeMode(cfg: FirebaseConfig, node: NodeState, isSingleRoot: boolean): Promise<void> {
  const endpoint = buildFirebaseEndpoint(cfg, isSingleRoot ? '' : node.id);
  const res = await fetch(endpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: node.mode,
      custom_required: node.customRequired,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export function buildTelegramMessage(node: NodeState): string {
  const modeLabel = MODES[node.mode]?.label || node.mode;
  const evalRes = evaluateNode(node);

  if (!node.hasData) {
    return `ℹ️ <b>Don't Forget</b> (${node.id})\nยังไม่มีข้อมูลจากถาดวางของ`;
  }

  if (evalRes.isReady) {
    return [
      `✅ <b>Don't Forget</b>`,
      `โหมด: <b>${modeLabel}</b> (${node.id})`,
      ``,
      `สถานะ: พร้อมออกจากห้อง (หยิบของครบแล้ว)`,
    ].join('\n');
  }

  const missingList = evalRes.missingItems.map((i) => `• ${i.nameTh}`).join('\n');

  return [
    `🚨 <b>Don't Forget Alert!</b>`,
    `โหมด: <b>${modeLabel}</b> (${node.id})`,
    ``,
    `คุณกำลังจะออกจากห้อง แต่ยังลืมสิ่งของต่อไปนี้:`,
    missingList,
    ``,
    `⚠️ กรุณาหยิบของให้ครบก่อนออกจากห้อง`,
  ].join('\n');
}

export async function sendTelegramMessage(cfg: TelegramConfig, text: string): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: cfg.chatId,
      text,
      parse_mode: 'HTML',
    }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
}

export function exportEventsToCSV(events: EventLogItem[]): void {
  const header = ['timestamp_iso', 'time', 'node_id', 'source', 'detail'];
  const rows = events.map((ev) => [
    ev.iso,
    ev.timeFull,
    ev.nodeId,
    ev.source,
    `"${String(ev.adminDetail || ev.userText || '').replace(/"/g, '""')}"`,
  ]);
  const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dontforget_events_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}