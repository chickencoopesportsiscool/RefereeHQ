type Handler = (payload: any) => void;
const handlers = new Map<string, Set<Handler>>();
let ws: WebSocket | null = null;
let retry = 0;
let stopped = true;
let statusListeners = new Set<(s: boolean) => void>();
export let connected = false;

export function on(type: string, fn: Handler) {
  if (!handlers.has(type)) handlers.set(type, new Set());
  handlers.get(type)!.add(fn);
  return () => { handlers.get(type)?.delete(fn); };
}
export function emit(type: string, payload?: any) { handlers.get(type)?.forEach((h) => { try { h(payload); } catch (e) { console.error(e); } }); }
export function onStatus(fn: (s: boolean) => void) { statusListeners.add(fn); return () => { statusListeners.delete(fn); }; }
function setConnected(v: boolean) { connected = v; statusListeners.forEach((f) => f(v)); }

export function connect() {
  stopped = false;
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => { retry = 0; setConnected(true); };
  ws.onmessage = (ev) => {
    try { const m = JSON.parse(ev.data); emit(m.type, m.payload); if (m.type === 'data') emit(`data:${m.payload?.entity}`, m.payload); } catch { /* ignore */ }
  };
  ws.onclose = () => {
    setConnected(false);
    ws = null;
    if (stopped) return;
    retry = Math.min(retry + 1, 6);
    setTimeout(connect, 500 * 2 ** retry);
  };
  ws.onerror = () => ws?.close();
}
export function disconnect() { stopped = true; ws?.close(); ws = null; }
setInterval(() => { if (ws?.readyState === 1) ws.send('ping'); }, 25000);
