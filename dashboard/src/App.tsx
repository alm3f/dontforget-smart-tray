import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ConnectionState,
  type DataSource,
  type DayModeId,
  type EventLogItem,
  type EventSource,
  type FirebaseConfig,
  ITEMS,
  type ItemId,
  MODES,
  type NodeState,
  STORAGE_KEYS,
  type TelegramConfig,
  type ViewMode,
  createInitialNodes,
  evaluateNode,
  withSimulatedGatewayOutputs,
} from './types';
import {
  buildFirebaseEndpoint,
  buildTelegramMessage,
  formatTimeHHMM,
  formatTimeHHMMSS,
  normalizeRemoteNode,
  patchNodeMode,
  sendTelegramMessage,
} from './services/api';
import { UserView } from './components/UserView';
import { AdminView } from './components/AdminView';

export function App() {
  const [viewMode, setViewModeState] = useState<ViewMode>(() =>
    localStorage.getItem(STORAGE_KEYS.VIEW_MODE) === 'admin' ? 'admin' : 'user'
  );
  const [dataSource, setDataSourceState] = useState<DataSource>(() =>
    localStorage.getItem(STORAGE_KEYS.DATA_SOURCE) === 'demo' ? 'demo' : 'live'
  );
  const [activeNodeId, setActiveNodeId] = useState('entryway_node_01');
  const [nodes, setNodes] = useState<Record<string, NodeState>>(() =>
    createInitialNodes(localStorage.getItem(STORAGE_KEYS.DATA_SOURCE) === 'demo')
  );
  const [fbConfig, setFbConfig] = useState<FirebaseConfig>(() => ({
    url: (localStorage.getItem(STORAGE_KEYS.FB_URL) || '').trim(),
    path: (localStorage.getItem(STORAGE_KEYS.FB_PATH) || 'tray_state').trim() || 'tray_state',
    auth: localStorage.getItem(STORAGE_KEYS.FB_AUTH) || '',
    interval: Number(localStorage.getItem(STORAGE_KEYS.FB_INTERVAL)) || 2500,
  }));
  const [tgConfig, setTgConfig] = useState<TelegramConfig>(() => ({
    token: localStorage.getItem(STORAGE_KEYS.TG_TOKEN) || '',
    chatId: localStorage.getItem(STORAGE_KEYS.TG_CHAT) || '',
  }));

  const [connectionState, setConnectionState] = useState<ConnectionState>(() => {
    if (localStorage.getItem(STORAGE_KEYS.DATA_SOURCE) === 'demo') return 'demo';
    return localStorage.getItem(STORAGE_KEYS.FB_URL) ? 'connecting' : 'disconnected';
  });
  const [events, setEvents] = useState<EventLogItem[]>([]);
  const [pollLatencies, setPollLatencies] = useState<number[]>([]);
  const [e2eLatencies, setE2eLatencies] = useState<number[]>([]);
  const [lastSyncText, setLastSyncText] = useState('—');

  const isSingleRootRef = useRef(true);
  const lastTgSentRef = useRef(0);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const pushEvent = useCallback(
    (nodeId: string, source: EventSource, userText: string | null, adminDetail: string) => {
      const now = new Date();
      setEvents((prev) =>
        [
          {
            iso: now.toISOString(),
            timeShort: formatTimeHHMM(now),
            timeFull: formatTimeHHMMSS(now),
            nodeId,
            source,
            userText,
            adminDetail,
          },
          ...prev,
        ].slice(0, 200)
      );
    },
    []
  );

  const pollFirebaseNow = useCallback(async () => {
    if (dataSource !== 'live') return;
    if (!fbConfig.url) {
      setConnectionState('disconnected');
      return;
    }

    const start = performance.now();
    try {
      const res = await fetch(buildFirebaseEndpoint(fbConfig), { method: 'GET' });
      const elapsed = Math.round(performance.now() - start);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = (await res.json()) as Record<string, unknown> | null;
      setPollLatencies((prev) => [...prev.slice(-49), elapsed]);
      setConnectionState('connected');
      setLastSyncText(formatTimeHHMMSS());

      const current = nodesRef.current;
      const updated: Record<string, NodeState> = { ...current };
      const collectedEvents: EventLogItem[] = [];
      const collectedE2e: number[] = [];

      if (!data || typeof data !== 'object') {
        Object.keys(updated).forEach((k) => {
          updated[k] = { ...updated[k], hasData: false };
        });
      } else if (data.slots || data.items || data.keys !== undefined || data.slot_1 !== undefined) {
        isSingleRootRef.current = true;
        const resNode = normalizeRemoteNode('entryway_node_01', data, current.entryway_node_01);
        updated.entryway_node_01 = resNode.node;
        collectedEvents.push(...resNode.newEvents);
        if (resNode.e2eMs !== null) collectedE2e.push(resNode.e2eMs);
      } else {
        isSingleRootRef.current = false;
        Object.keys(current).forEach((id) => {
          const rawNode = data[id] as Record<string, unknown> | undefined;
          if (rawNode) {
            const resNode = normalizeRemoteNode(id, rawNode, current[id]);
            updated[id] = resNode.node;
            collectedEvents.push(...resNode.newEvents);
            if (resNode.e2eMs !== null) collectedE2e.push(resNode.e2eMs);
          } else {
            updated[id] = { ...current[id], hasData: false };
          }
        });
      }

      setNodes(updated);
      if (collectedEvents.length) setEvents((prev) => [...collectedEvents, ...prev].slice(0, 200));
      if (collectedE2e.length) setE2eLatencies((prev) => [...prev, ...collectedE2e].slice(-50));
    } catch {
      setConnectionState('error');
    }
  }, [dataSource, fbConfig]);

  useEffect(() => {
    if (dataSource !== 'live' || !fbConfig.url) return;
    pollFirebaseNow();
    const timer = setInterval(pollFirebaseNow, Math.max(1000, fbConfig.interval || 2500));
    return () => clearInterval(timer);
  }, [dataSource, fbConfig, pollFirebaseNow]);

  const setViewMode = (m: ViewMode) => {
    setViewModeState(m);
    localStorage.setItem(STORAGE_KEYS.VIEW_MODE, m);
  };

  const setDataSource = (src: DataSource) => {
    setDataSourceState(src);
    localStorage.setItem(STORAGE_KEYS.DATA_SOURCE, src);
    if (src === 'demo') {
      setConnectionState('demo');
      setNodes(createInitialNodes(true));
      setLastSyncText(formatTimeHHMMSS());
      pushEvent(activeNodeId, 'Simulated', 'เปิดโหมดทดลองใช้งาน', 'Switched data source to Demo (Simulated)');
    } else {
      setNodes(createInitialNodes(false));
      setConnectionState(fbConfig.url ? 'connecting' : 'disconnected');
    }
  };

  const updateActiveNode = (updater: (n: NodeState) => NodeState) => {
    setNodes((prev) => ({ ...prev, [activeNodeId]: updater(prev[activeNodeId]) }));
  };

  const handleSelectDayMode = (mode: DayModeId) => {
    const current = nodes[activeNodeId];
    const nextNode =
      dataSource === 'demo' || current.isSimulated
        ? withSimulatedGatewayOutputs({ ...current, mode })
        : { ...current, mode };

    setNodes((prev) => ({ ...prev, [activeNodeId]: nextNode }));
    pushEvent(
      activeNodeId,
      dataSource === 'demo' || current.isSimulated ? 'Simulated' : 'Live',
      `เปลี่ยนโหมดเป็น ${MODES[mode].label}`,
      `Mode changed to ${mode}`
    );
    if (dataSource === 'live' && connectionState === 'connected') {
      patchNodeMode(fbConfig, nextNode, isSingleRootRef.current).catch(() => {});
    }
  };

  const handleToggleCustomItem = (itemId: ItemId) => {
    const current = nodes[activeNodeId];
    const set = new Set(current.customRequired);
    if (set.has(itemId)) set.delete(itemId);
    else set.add(itemId);
    const updated = { ...current, customRequired: Array.from(set) };
    const nextNode =
      dataSource === 'demo' || current.isSimulated ? withSimulatedGatewayOutputs(updated) : updated;

    setNodes((prev) => ({ ...prev, [activeNodeId]: nextNode }));
    if (dataSource === 'live' && connectionState === 'connected') {
      patchNodeMode(fbConfig, nextNode, isSingleRootRef.current).catch(() => {});
    }
  };

  const handleToggleSlotSim = (itemId: ItemId) => {
    const current = nodes[activeNodeId];
    if ((dataSource !== 'demo' && !current.isSimulated) || connectionState === 'sim_offline') return;
    const meta = ITEMS.find((i) => i.id === itemId)!;
    const nextPresent = !current.slots[itemId].present;

    updateActiveNode((n) =>
      withSimulatedGatewayOutputs({
        ...n,
        hasData: true,
        updatedAt: formatTimeHHMMSS(),
        slots: {
          ...n.slots,
          [itemId]: {
            present: nextPresent,
            uid: nextPresent ? meta.defaultUid : null,
            ir: itemId === 'keys' ? nextPresent : n.slots[itemId].ir,
            unknownObject: false,
          },
        },
      })
    );
    setLastSyncText(formatTimeHHMMSS());
    pushEvent(
      activeNodeId,
      'Simulated',
      nextPresent ? `วาง${meta.nameTh}ลงถาด` : `หยิบ${meta.nameTh}ออกจากถาด`,
      `Simulated toggle ${itemId}: present=${nextPresent}`
    );
  };

  const handleSimDoorExit = () => {
    if (dataSource !== 'demo') setDataSource('demo');
    updateActiveNode((n) => {
      const next = withSimulatedGatewayOutputs({
        ...n,
        gateway: { ...n.gateway, pirMotion: true, distanceCm: 45, stopPressed: false },
      });
      const evalRes = evaluateNode(next);
      pushEvent(
        n.id,
        'Simulated',
        evalRes.isReady
          ? 'ตรวจสอบที่ประตูแล้ว: พร้อมออกจากห้อง'
          : `แจ้งเตือนก่อนออกจากห้อง: ยังขาด ${evalRes.missingItems.map((i) => i.nameTh).join(', ')}`,
        `Simulated approach (PIR=true, dist=45cm, servo=${next.gateway.servoAngle}deg)`
      );
      return next;
    });
  };

  const handleSimUnknownObject = () => {
    if (dataSource !== 'demo') setDataSource('demo');
    updateActiveNode((n) => {
      const nextUnknown = !n.slots.keys.unknownObject;
      pushEvent(
        n.id,
        'Simulated',
        nextUnknown ? 'พบวัตถุที่ไม่ได้ลงทะเบียนในช่องกุญแจ' : 'นำวัตถุที่ไม่รู้จักออกจากช่องกุญแจแล้ว',
        `Simulated unknown object on slot 1 (HW-201 IR=${nextUnknown}, uid=null)`
      );
      return withSimulatedGatewayOutputs({
        ...n,
        slots: {
          ...n.slots,
          keys: { present: false, uid: null, ir: nextUnknown, unknownObject: nextUnknown },
        },
      });
    });
  };

  const handleSimConnectionDrop = () => {
    if (dataSource !== 'demo') setDataSource('demo');
    if (connectionState === 'sim_offline') {
      setConnectionState('demo');
      pushEvent(activeNodeId, 'Simulated', 'กลับมาเชื่อมต่อได้ตามปกติแล้ว', 'Simulated network recovery');
    } else {
      setConnectionState('sim_offline');
      pushEvent(activeNodeId, 'Simulated', 'การเชื่อมต่อขาดหายชั่วคราว', 'Simulated network drop');
    }
  };

  const connLabel =
    connectionState === 'connected'
      ? 'เชื่อมต่อถาดวางของแล้ว'
      : connectionState === 'demo'
        ? viewMode === 'user'
          ? 'โหมดทดลองใช้งาน'
          : 'Demo (Simulated)'
        : connectionState === 'connecting'
          ? 'กำลังเชื่อมต่อ...'
          : connectionState === 'error' || connectionState === 'sim_offline'
            ? 'การเชื่อมต่อขาดหาย'
            : 'ยังไม่ได้เชื่อมต่อ';

  const connDot =
    connectionState === 'connected'
      ? 'bg-green-600'
      : connectionState === 'demo'
        ? 'bg-zinc-900'
        : connectionState === 'error' || connectionState === 'sim_offline'
          ? 'bg-red-600'
          : 'bg-zinc-400';

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-white border-b border-zinc-200 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-lg font-semibold tracking-tight text-zinc-900 truncate">Don't Forget</span>
            <span className="hidden sm:inline text-zinc-300" aria-hidden="true">|</span>
            <span className="hidden sm:inline-flex items-center gap-2 text-sm text-zinc-600">
              <span className={`w-2 h-2 rounded-full ${connDot}`} />
              <span>{connLabel}</span>
            </span>
          </div>

          <div
            className="inline-flex items-center bg-zinc-100 p-1 rounded-lg border border-zinc-200 shrink-0"
            role="tablist"
            aria-label="สลับมุมมอง"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'user'}
              onClick={() => setViewMode('user')}
              className={`px-3.5 py-1.5 text-sm font-medium rounded-md fade-swap ${
                viewMode === 'user' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              ผู้ใช้
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'admin'}
              onClick={() => setViewMode('admin')}
              className={`px-3.5 py-1.5 text-sm font-medium rounded-md fade-swap ${
                viewMode === 'admin' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Admin
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-5 sm:px-8 py-8 sm:py-10">
        {viewMode === 'user' ? (
          <UserView
            node={nodes[activeNodeId]}
            dataSource={dataSource}
            connectionState={connectionState}
            events={events}
            onSwitchToDemo={() => setDataSource('demo')}
            onOpenAdmin={() => setViewMode('admin')}
            onRetryConnection={connectionState === 'sim_offline' ? handleSimConnectionDrop : pollFirebaseNow}
            onSelectDayMode={handleSelectDayMode}
            onToggleCustomItem={handleToggleCustomItem}
            onToggleSlotSimulated={handleToggleSlotSim}
          />
        ) : (
          <AdminView
            nodes={nodes}
            activeNodeId={activeNodeId}
            dataSource={dataSource}
            connectionState={connectionState}
            pollLatencies={pollLatencies}
            e2eLatencies={e2eLatencies}
            lastSyncText={lastSyncText}
            events={events}
            fbConfig={fbConfig}
            tgConfig={tgConfig}
            onSetDataSource={setDataSource}
            onPollNow={pollFirebaseNow}
            onSelectNode={setActiveNodeId}
            onToggleSlotSim={handleToggleSlotSim}
            onSimDoorExit={handleSimDoorExit}
            onSimUnknownObject={handleSimUnknownObject}
            onSimConnectionDrop={handleSimConnectionDrop}
            onSimTogglePir={() =>
              updateActiveNode((n) => {
                const nextPir = !n.gateway.pirMotion;
                pushEvent(n.id, 'Simulated', null, `Simulated PIR (GPIO17): ${nextPir}`);
                return withSimulatedGatewayOutputs({ ...n, gateway: { ...n.gateway, pirMotion: nextPir } });
              })
            }
            onSimDistanceChange={(cm) =>
              updateActiveNode((n) => withSimulatedGatewayOutputs({ ...n, gateway: { ...n.gateway, distanceCm: cm } }))
            }
            onSimToggleSound={() =>
              updateActiveNode((n) => {
                const nextSound = !n.gateway.soundDetected;
                pushEvent(n.id, 'Simulated', null, `Simulated Sound DO (GPIO27): ${nextSound}`);
                return withSimulatedGatewayOutputs({ ...n, gateway: { ...n.gateway, soundDetected: nextSound } });
              })
            }
            onSimToggleStop={() =>
              updateActiveNode((n) => {
                const nextStop = !n.gateway.stopPressed;
                pushEvent(
                  n.id,
                  'Simulated',
                  nextStop ? 'กดปุ่มหยุดแจ้งเตือนบนถาด' : 'ปล่อยปุ่มหยุดแจ้งเตือนแล้ว',
                  `Simulated STOP (GPIO22): pressed=${nextStop}`
                );
                return withSimulatedGatewayOutputs({ ...n, gateway: { ...n.gateway, stopPressed: nextStop } });
              })
            }
            onSaveFirebase={(cfg) => {
              setFbConfig(cfg);
              localStorage.setItem(STORAGE_KEYS.FB_URL, cfg.url);
              localStorage.setItem(STORAGE_KEYS.FB_PATH, cfg.path);
              localStorage.setItem(STORAGE_KEYS.FB_AUTH, cfg.auth);
              localStorage.setItem(STORAGE_KEYS.FB_INTERVAL, String(cfg.interval));
              setDataSource('live');
            }}
            onClearFirebase={() => {
              const empty = { url: '', path: 'tray_state', auth: '', interval: 2500 };
              setFbConfig(empty);
              localStorage.removeItem(STORAGE_KEYS.FB_URL);
              localStorage.removeItem(STORAGE_KEYS.FB_PATH);
              localStorage.removeItem(STORAGE_KEYS.FB_AUTH);
              localStorage.removeItem(STORAGE_KEYS.FB_INTERVAL);
              if (dataSource === 'live') setConnectionState('disconnected');
            }}
            onSaveTelegram={(cfg) => {
              setTgConfig(cfg);
              localStorage.setItem(STORAGE_KEYS.TG_TOKEN, cfg.token);
              localStorage.setItem(STORAGE_KEYS.TG_CHAT, cfg.chatId);
            }}
            onSendTelegramTest={async () => {
              if (!tgConfig.token || !tgConfig.chatId) {
                return { ok: false, msg: 'กรุณากรอก Bot Token และ Chat ID แล้วบันทึกก่อน' };
              }
              const left = Math.ceil((15000 - (Date.now() - lastTgSentRef.current)) / 1000);
              if (left > 0) return { ok: false, msg: `รออีก ${left} วินาที (Cooldown 15 วินาที)` };
              try {
                await sendTelegramMessage(tgConfig, buildTelegramMessage(nodes[activeNodeId]));
                lastTgSentRef.current = Date.now();
                pushEvent(activeNodeId, 'System', 'ส่งแจ้งเตือนไปที่ Telegram แล้ว', `Telegram OK (chat_id=${tgConfig.chatId})`);
                return { ok: true, msg: 'ส่งข้อความเข้า Telegram สำเร็จ' };
              } catch (err) {
                return { ok: false, msg: `ส่งไม่สำเร็จ (${(err as Error).message})` };
              }
            }}
            onClearLogs={() => {
              setEvents([]);
              setPollLatencies([]);
              setE2eLatencies([]);
            }}
          />
        )}
      </main>

      <footer className="border-t border-zinc-200 bg-white mt-auto">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-sm text-zinc-500">
          <span>Don't Forget — Smart Entryway Tray</span>
          <span>ข้อมูลการตั้งค่าถูกเก็บไว้เฉพาะในเบราว์เซอร์นี้</span>
        </div>
      </footer>
    </div>
  );
}

export default App;