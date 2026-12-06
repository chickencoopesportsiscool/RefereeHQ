import type http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { RealtimeEvent } from './http.ts';

interface Client { ws: WebSocket; userId: number; perms: Set<string> }
const clients = new Set<Client>();
let wss: WebSocketServer | null = null;

export function attachRealtime(server: http.Server, authenticate: (req: http.IncomingMessage) => Promise<{ userId: number; perms: Set<string> } | null>) {
  wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on('upgrade', async (req, socket, head) => {
    if (!req.url?.startsWith('/ws')) { socket.destroy(); return; }
    // Same-origin check for browser upgrades
    const origin = req.headers.origin;
    if (origin && req.headers.host && new URL(origin).host !== req.headers.host) { socket.destroy(); return; }
    const auth = await authenticate(req).catch(() => null);
    if (!auth) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss!.handleUpgrade(req, socket, head, (ws) => {
      const c: Client = { ws, userId: auth.userId, perms: auth.perms };
      clients.add(c);
      ws.on('close', () => clients.delete(c));
      ws.on('error', () => clients.delete(c));
      ws.on('message', (m) => { if (String(m) === 'ping') ws.send('{"type":"pong"}'); });
      ws.send(JSON.stringify({ type: 'hello', payload: { at: new Date().toISOString() } }));
    });
  });
  // keep-alive
  setInterval(() => { for (const c of clients) { try { c.ws.ping(); } catch { clients.delete(c); } } }, 30000).unref();
}

export function broadcast(events: RealtimeEvent[]) {
  if (!events.length) return;
  for (const e of events) {
    const msg = JSON.stringify({ type: e.type, payload: e.payload });
    for (const c of clients) {
      if (e.userIds && !e.userIds.includes(c.userId)) continue;
      if (e.perm && !c.perms.has(e.perm)) continue;
      if (c.ws.readyState === 1) c.ws.send(msg);
    }
  }
}
/** Drop sockets for a user (e.g. after suspension or logout everywhere). */
export function disconnectUser(userId: number) {
  for (const c of clients) if (c.userId === userId) { try { c.ws.close(4001, 'Session ended'); } catch { /* */ } clients.delete(c); }
}
export function connectedCount() { return clients.size; }
