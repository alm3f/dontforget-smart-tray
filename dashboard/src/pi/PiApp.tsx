import { useEffect, useRef, useState } from 'react';
import { PiDashboard } from './PiDashboard.tsx';
import { historyToCsv, startHistoryMonitor, startPiMonitor, type HistoryView, type MonitorRead, type ReadMonitor } from './monitor.ts';
import { emptyTrayState, getTrayView } from './state.ts';

const clock = () => ({ wallMs: Date.now(), monoMs: performance.now() });

export function PiApp() {
  const [view, setView] = useState(() => getTrayView(emptyTrayState(), clock()));
  const [history, setHistory] = useState<HistoryView>({ status: 'loading', events: [] });
  const [read, setRead] = useState<MonitorRead>({ pending: false, latencyMs: null });
  const monitors = useRef<ReadMonitor[]>([]);
  useEffect(() => {
    const options = {
      pageUrl: window.location.href,
      fetcher: window.fetch.bind(window),
      schedule: (callback: () => void, delay: number) => {
        const timer = window.setTimeout(callback, delay);
        return () => window.clearTimeout(timer);
      },
    };
    const tray = startPiMonitor({ ...options, clock, onChange: setView, onRead: setRead });
    const events = startHistoryMonitor({ ...options, onChange: setHistory });
    monitors.current = [tray, events];
    return () => {
      tray();
      events();
      monitors.current = [];
    };
  }, []);

  const refresh = () => { for (const monitor of monitors.current) monitor.refresh(); };
  const exportHistory = () => {
    if (history.status !== 'available' || history.events.length === 0) return;
    const url = URL.createObjectURL(new Blob(['\uFEFF', historyToCsv(history.events)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tray-history.csv';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <PiDashboard view={view} history={history} read={read} onRefresh={refresh} onExport={exportHistory} />;
}
