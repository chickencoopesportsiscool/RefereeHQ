/**
 * Test harness: boots the real HTTP server against an isolated database (TEST_DATABASE_URL,
 * default postgres://refereehq:refereehq@127.0.0.1:5432/refereehq_test), freshly seeded.
 */
import type { Server } from 'node:http';

export const TEST_DB = process.env.TEST_DATABASE_URL || 'postgres://refereehq:refereehq@127.0.0.1:5432/refereehq_test';
process.env.DATABASE_URL = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-0123456789';
process.env.PUBLIC_URL ||= 'http://localhost';

export interface Booted { base: string; server: Server; db: typeof import('../server/db/index.ts'); close: () => Promise<void> }

export async function boot(): Promise<Booted> {
  const db = await import('../server/db/index.ts');
  const { migrate } = await import('../server/db/migrate.ts');
  const { seed } = await import('../server/seed/seed.ts');
  const { start } = await import('../server/index.ts');
  await migrate(false);
  await seed({ reset: true, log: () => {} });
  const server = await start(0);
  const addr = server.address() as any;
  const base = `http://127.0.0.1:${addr.port}`;
  return { base, server, db, close: async () => { server.close(); await db.pool.end(); } };
}

export class Client {
  cookie = '';
  csrf = '';
  constructor(public base: string) {}
  async req<T = any>(method: string, path: string, body?: unknown, opts: { csrf?: boolean; raw?: boolean } = {}): Promise<{ status: number; body: T; headers: Headers; text: string }> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf && opts.csrf !== false) headers['x-csrf-token'] = this.csrf;
    const r = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    const sc = r.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const text = await r.text();
    let parsed: any = text;
    try { parsed = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: r.status, body: parsed, headers: r.headers, text };
  }
  get<T = any>(p: string) { return this.req<T>('GET', p); }
  post<T = any>(p: string, b: unknown = {}) { return this.req<T>('POST', p, b); }
  put<T = any>(p: string, b: unknown) { return this.req<T>('PUT', p, b); }
  patch<T = any>(p: string, b: unknown) { return this.req<T>('PATCH', p, b); }
  del<T = any>(p: string) { return this.req<T>('DELETE', p); }
  async login(username: string, password: string) {
    const r = await this.post('/api/auth/login', { username, password });
    if (r.status === 200) this.csrf = r.body.csrf;
    return r;
  }
}

export async function as(base: string, username: string, password = 'referee123') {
  const c = new Client(base);
  const r = await c.login(username, password);
  if (r.status !== 200) throw new Error(`login ${username} failed: ${r.status} ${r.text}`);
  return c;
}

export function ok(r: { status: number; body: any; text: string }, expected = 200): any {
  if (r.status !== expected && !(expected === 201 && r.status === 200)) throw new Error(`Expected HTTP ${expected}, got ${r.status}: ${r.text.slice(0, 600)}`);
  return r.body;
}
