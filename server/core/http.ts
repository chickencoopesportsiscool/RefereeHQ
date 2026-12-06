import type http from 'node:http';
import { ZodError, type ZodTypeAny, type infer as zInfer } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}
export const badRequest = (m: string, d?: unknown) => new HttpError(400, m, d);
export const forbidden = (m = 'You do not have permission to perform this action.') => new HttpError(403, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);

export interface SessionUser {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  role: string;
  role_name: string;
  status: string;
  timezone: string;
  avatar_color: string;
  is_minor: boolean;
  totp_enabled: boolean;
  must_change_password: boolean;
  org_id: number;
}

export interface RealtimeEvent { type: string; payload?: any; userIds?: number[]; perm?: string }

export interface Ctx {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  ip: string;
  user: SessionUser | null;
  perms: Set<string>;
  sessionId: string | null;
  csrf: string | null;
  events: RealtimeEvent[];
  can(p: string): boolean;
  require(p: string | string[]): void;
  me(): SessionUser;
}

export class FileResponse {
  constructor(public body: string | Buffer, public contentType: string, public filename?: string, public inline = false) {}
}

export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
export interface RouteOpts { auth?: boolean; perm?: string | string[]; bodyLimit?: number; allowMfaPending?: boolean; rateKey?: string }
interface Route { method: string; re: RegExp; keys: string[]; opts: RouteOpts; handler: Handler; pattern: string }

export class Router {
  routes: Route[] = [];
  add(method: string, pattern: string, opts: RouteOpts | Handler, handler?: Handler) {
    const h = (typeof opts === 'function' ? opts : handler)!;
    const o = typeof opts === 'function' ? {} : opts;
    const keys: string[] = [];
    const re = new RegExp('^' + pattern.replace(/\/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, opts: o, handler: h, pattern });
  }
  get(p: string, o: RouteOpts | Handler, h?: Handler) { this.add('GET', p, o, h); }
  post(p: string, o: RouteOpts | Handler, h?: Handler) { this.add('POST', p, o, h); }
  put(p: string, o: RouteOpts | Handler, h?: Handler) { this.add('PUT', p, o, h); }
  patch(p: string, o: RouteOpts | Handler, h?: Handler) { this.add('PATCH', p, o, h); }
  del(p: string, o: RouteOpts | Handler, h?: Handler) { this.add('DELETE', p, o, h); }
  match(method: string, path: string) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
    return pathMatched ? 'method' as const : null;
  }
}

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): zInfer<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw validationError(r.error);
  return r.data;
}
export function validationError(e: ZodError) {
  const fields: Record<string, string> = {};
  for (const i of e.issues) fields[i.path.join('.') || '_'] = i.message;
  const first = e.issues[0];
  return new HttpError(422, first ? `${first.path.join('.') || 'Input'}: ${first.message}` : 'Invalid input', { fields });
}

export function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function securityHeaders(res: http.ServerResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
}

/** Simple in-memory sliding-window rate limiter. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number) {}
  setLimit(n: number) { this.limit = n; }
  check(key: string): boolean {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) { this.hits.set(key, arr); return false; }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 20000) this.gc(now);
    return true;
  }
  reset(key: string) { this.hits.delete(key); }
  private gc(now: number) {
    for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

/** Pagination helpers */
export function pageParams(q: URLSearchParams, defSize = 25, maxSize = 200) {
  const page = Math.max(1, Number(q.get('page') || 1) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Number(q.get('pageSize') || defSize) || defSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}
/** Whitelisted ORDER BY builder to avoid SQL injection through sort parameters. */
export function orderBy(q: URLSearchParams, allowed: Record<string, string>, def: string) {
  const key = q.get('sort') || '';
  const dir = q.get('dir') === 'desc' ? 'DESC' : 'ASC';
  const col = allowed[key];
  return col ? `${col} ${dir} NULLS LAST` : def;
}

/** Collects WHERE clauses with bound parameters. */
export class Where {
  parts: string[] = [];
  params: unknown[] = [];
  constructor(params: unknown[] = []) { this.params = params; }
  add(sql: string, ...vals: unknown[]) {
    let s = sql;
    for (const v of vals) { this.params.push(v); s = s.replace('?', '$' + this.params.length); }
    this.parts.push(s);
    return this;
  }
  p(v: unknown) { this.params.push(v); return '$' + this.params.length; }
  get sql() { return this.parts.length ? 'WHERE ' + this.parts.join(' AND ') : ''; }
  get and() { return this.parts.length ? ' AND ' + this.parts.join(' AND ') : ''; }
}
