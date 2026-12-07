export type ViewMode = 'user' | 'admin';
export type DataSource = 'live' | 'demo';
export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error'
  | 'demo'
  | 'sim_offline';

export type ItemId = 'keys' | 'wallet' | 'keycard' | 'phone';
export type DayModeId = 'university' | 'exercise' | 'general' | 'custom';
export type EventSource = 'Live' | 'Simulated' | 'System';

export interface ItemMeta {
  id: ItemId;
  slotIndex: number;
  nameTh: string;
  shortTh: string;
  defaultUid: string;
}

export interface DayModeConfig {
  id: DayModeId;
  label: string;
  required: ItemId[];
  caption: string;
}

export interface SlotState {
  present: boolean | null; // true = วางอยู่บนถาด (ยังไม่ได้หยิบ), false = หยิบออกไปแล้ว
  uid: string | null;      // UID จาก RC522
  ir: boolean | null;      // HW-201 IR (แผนเสริมช่อง 1)
  unknownObject: boolean;
}

export interface GatewayTelemetry {
  pirMotion: boolean | null;     // HC-SR501 (GPIO17)
  distanceCm: number | null;     // HC-SR04+ (GPIO23/24)
  soundDetected: boolean | null; // Sound DO (GPIO27)
  stopPressed: boolean | null;   // ปุ่ม STOP (GPIO22)
  servoAngle: number | null;     // SG90 Flag (GPIO18): 0° หรือ 90°
}

export interface NodeState {
  id: string;
  label: string;
  isSimulated: boolean;
  hasData: boolean;
  mode: DayModeId;
  customRequired: ItemId[];
  slots: Record<ItemId, SlotState>;
  gateway: GatewayTelemetry;
  sentMs: number | null;
  updatedAt: string | null;
}

export interface EvaluationResult {
  hasData: boolean;
  requiredIds: ItemId[];
  missingItems: ItemMeta[];
  pickedRequiredCount: number;
  isReady: boolean | null;
  unknownSlots: ItemMeta[];
}

export interface EventLogItem {
  iso: string;
  timeShort: string;
  timeFull: string;
  nodeId: string;
  source: EventSource;
  userText: string | null;
  adminDetail: string;
}

export interface FirebaseConfig {
  url: string;
  path: string;
  auth: string;
  interval: number;
}

export interface TelegramConfig {
  token: string;
  chatId: string;
}

export const STORAGE_KEYS = {
  VIEW_MODE: 'dontforget_view_mode',
  DATA_SOURCE: 'dontforget_data_source',
  FB_URL: 'dontforget_fb_url',
  FB_PATH: 'dontforget_fb_path',
  FB_AUTH: 'dontforget_fb_auth',
  FB_INTERVAL: 'dontforget_fb_interval',
  TG_TOKEN: 'dontforget_tg_token',
  TG_CHAT: 'dontforget_tg_chat_id',
} as const;

export const ITEMS: ItemMeta[] = [
  { id: 'keys', slotIndex: 1, nameTh: 'กุญแจห้อง', shortTh: 'กุญแจ', defaultUid: '04A1B2C3' },
  { id: 'wallet', slotIndex: 2, nameTh: 'กระเป๋าสตางค์', shortTh: 'กระเป๋า', defaultUid: '04D4E5F6' },
  { id: 'keycard', slotIndex: 3, nameTh: 'คีย์การ์ด', shortTh: 'คีย์การ์ด', defaultUid: '0499AA11' },
  { id: 'phone', slotIndex: 4, nameTh: 'โทรศัพท์', shortTh: 'โทรศัพท์', defaultUid: '0477BB22' },
];

export const MODES: Record<DayModeId, DayModeConfig> = {
  university: {
    id: 'university',
    label: 'วันเรียน',
    required: ['keys', 'wallet', 'keycard'],
    caption: 'ต้องพก: กุญแจห้อง, กระเป๋าสตางค์, คีย์การ์ด',
  },
  exercise: {
    id: 'exercise',
    label: 'ออกกำลังกาย',
    required: ['keys', 'phone'],
    caption: 'ต้องพก: กุญแจห้อง, โทรศัพท์',
  },
  general: {
    id: 'general',
    label: 'วันทั่วไป',
    required: ['keys', 'wallet', 'phone'],
    caption: 'ต้องพก: กุญแจห้อง, กระเป๋าสตางค์, โทรศัพท์',
  },
  custom: {
    id: 'custom',
    label: 'กำหนดเอง',
    required: [],
    caption: 'เลือกสิ่งของที่ต้องการพกด้วยตัวเอง',
  },
};

export function createEmptySlots(): Record<ItemId, SlotState> {
  return {
    keys: { present: null, uid: null, ir: null, unknownObject: false },
    wallet: { present: null, uid: null, ir: null, unknownObject: false },
    keycard: { present: null, uid: null, ir: null, unknownObject: false },
    phone: { present: null, uid: null, ir: null, unknownObject: false },
  };
}

export function createDemoSlots(onTrayIds: ItemId[]): Record<ItemId, SlotState> {
  const slots = createEmptySlots();
  ITEMS.forEach((item) => {
    const present = onTrayIds.includes(item.id);
    slots[item.id] = {
      present,
      uid: present ? item.defaultUid : null,
      ir: item.id === 'keys' ? present : null,
      unknownObject: false,
    };
  });
  return slots;
}

export function getRequiredIds(node: NodeState): ItemId[] {
  return node.mode === 'custom' ? node.customRequired : MODES[node.mode].required;
}

export function evaluateNode(node: NodeState): EvaluationResult {
  const requiredIds = getRequiredIds(node);
  if (!node.hasData) {
    return {
      hasData: false,
      requiredIds,
      missingItems: [],
      pickedRequiredCount: 0,
      isReady: null,
      unknownSlots: [],
    };
  }

  const missingItems: ItemMeta[] = [];
  let pickedRequiredCount = 0;

  requiredIds.forEach((id) => {
    const slot = node.slots[id];
    const meta = ITEMS.find((i) => i.id === id);
    if (!meta || !slot) return;
    if (slot.present === true) missingItems.push(meta);
    else if (slot.present === false) pickedRequiredCount += 1;
  });

  const unknownSlots = ITEMS.filter((item) => node.slots[item.id]?.unknownObject);
  return {
    hasData: true,
    requiredIds,
    missingItems,
    pickedRequiredCount,
    isReady: missingItems.length === 0,
    unknownSlots,
  };
}

export function withSimulatedGatewayOutputs(node: NodeState): NodeState {
  const evalRes = evaluateNode(node);
  const stopActive = node.gateway.stopPressed === true;
  const nearDoor = node.gateway.distanceCm !== null && node.gateway.distanceCm < 80;
  const approaching = node.gateway.pirMotion === true || nearDoor;
  const shouldRaiseFlag = !stopActive && approaching && evalRes.hasData && !evalRes.isReady;

  return {
    ...node,
    gateway: {
      ...node.gateway,
      servoAngle: shouldRaiseFlag ? 90 : 0,
    },
  };
}

export function createInitialNodes(isDemo: boolean): Record<string, NodeState> {
  const nodes: Record<string, NodeState> = {
    entryway_node_01: {
      id: 'entryway_node_01',
      label: 'Node 01 — ประตูห้อง',
      isSimulated: false,
      hasData: isDemo,
      mode: 'university',
      customRequired: ['keys', 'wallet', 'keycard'],
      slots: isDemo ? createDemoSlots(['wallet']) : createEmptySlots(),
      gateway: {
        pirMotion: isDemo ? false : null,
        distanceCm: isDemo ? 135 : null,
        soundDetected: isDemo ? false : null,
        stopPressed: isDemo ? false : null,
        servoAngle: isDemo ? 0 : null,
      },
      sentMs: null,
      updatedAt: null,
    },
    entryway_node_02: {
      id: 'entryway_node_02',
      label: 'Node 02 — โต๊ะทำงาน',
      isSimulated: true,
      hasData: isDemo,
      mode: 'exercise',
      customRequired: ['keys', 'phone'],
      slots: isDemo ? createDemoSlots([]) : createEmptySlots(),
      gateway: {
        pirMotion: isDemo ? false : null,
        distanceCm: isDemo ? 160 : null,
        soundDetected: isDemo ? false : null,
        stopPressed: isDemo ? false : null,
        servoAngle: isDemo ? 0 : null,
      },
      sentMs: null,
      updatedAt: null,
    },
    entryway_node_03: {
      id: 'entryway_node_03',
      label: 'Node 03 — ห้องนั่งเล่น',
      isSimulated: true,
      hasData: isDemo,
      mode: 'general',
      customRequired: ['keys', 'wallet', 'phone'],
      slots: isDemo ? createDemoSlots(['keys', 'phone']) : createEmptySlots(),
      gateway: {
        pirMotion: isDemo ? false : null,
        distanceCm: isDemo ? 110 : null,
        soundDetected: isDemo ? false : null,
        stopPressed: isDemo ? false : null,
        servoAngle: isDemo ? 0 : null,
      },
      sentMs: null,
      updatedAt: null,
    },
  };

  if (isDemo) {
    Object.keys(nodes).forEach((k) => {
      nodes[k] = withSimulatedGatewayOutputs(nodes[k]);
    });
  }
  return nodes;
}