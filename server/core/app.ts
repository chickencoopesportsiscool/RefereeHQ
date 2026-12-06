import type http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { FileResponse, HttpError, RateLimiter, Router, readBody, securityHeaders, type Ctx } from './http.ts';
import { loadSession } from './auth.ts';
import { broadcast } from './realtime.ts';
import { PgError } from '../db/pg.ts';
import { loadSettings } from './settings.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};

export const apiLimiter = new RateLimiter(600, 60000);

function clientIp(req: http.IncomingMessage) {
  if (process.env.TRUST_PROXY === 'true') {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return req.socket.remoteAddress || 'unknown';
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(s);
}

export function createHandler(router: Router) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    securityHeaders(res);
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    try {
      if (pathname.startsWith('/api/')) await handleApi(router, req, res, url);
      else serveStatic(req, res, pathname);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
    }
  };
}

async function handleApi(router: Router, req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const method = (req.method || 'GET').toUpperCase();
  const ip = clientIp(req);
  const settings = await loadSettings();
  apiLimiter.setLimit(settings.security.rate_limit_per_minute || 600);
  if (!apiLimiter.check(ip)) { res.setHeader('Retry-After', '60'); return sendJson(res, 429, { error: 'Too many requests. Please slow down.' }); }

  const m = router.match(method, url.pathname);
  if (!m) return sendJson(res, 404, { error: 'Endpoint not found' });
  if (m === 'method') return sendJson(res, 405, { error: 'Method not allowed' });
  const { route, params } = m;

  const session = await loadSession(req);
  const ctx: Ctx = {
    req, res, method, path: url.pathname, params, query: url.searchParams, body: null, ip,
    user: session && (!session.mfaPending || route.opts.allowMfaPending) ? session.user : null,
    perms: session && !session.mfaPending ? session.perms : new Set(),
    sessionId: session?.sessionId ?? null, csrf: session?.csrf ?? null, events: [],
    can(p) { return this.perms.has(p); },
    require(p) {
      const list = Array.isArray(p) ? p : [p];
      if (!list.some((x) => this.perms.has(x))) throw new HttpError(403, 'You do not have permission to perform this action.');
    },
    me() { if (!this.user) throw new HttpError(401, 'Authentication required'); return this.user; },
  };

  try {
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (mutating) {
      // Origin check (defense in depth alongside SameSite cookies and CSRF tokens)
      const origin = req.headers.origin;
      if (origin && req.headers.host && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked');
      if (session && req.headers['x-csrf-token'] !== session.csrf) throw new HttpError(403, 'Invalid or missing CSRF token. Refresh the page and try again.');
    }
    if (route.opts.auth !== false) {
      if (session?.mfaPending && !route.opts.allowMfaPending) throw new HttpError(401, 'Two-factor verification required', { mfaRequired: true });
      if (!ctx.user) throw new HttpError(401, 'Authentication required');
    }
    if (route.opts.perm) ctx.require(route.opts.perm);
    if (mutating) {
      const raw = await readBody(req, route.opts.bodyLimit ?? 1024 * 1024);
      if (raw.length) {
        const ct = String(req.headers['content-type'] || '');
        if (!ct.includes('application/json')) throw new HttpError(415, 'Expected application/json');
        try { ctx.body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'Malformed JSON'); }
      } else ctx.body = {};
    }
    const result = await route.handler(ctx);
    broadcast(ctx.events);
    if (res.writableEnded) return;
    if (result instanceof FileResponse) {
      const headers: Record<string, string> = { 'Content-Type': result.contentType, 'Cache-Control': 'no-store' };
      if (result.filename) headers['Content-Disposition'] = `${result.inline ? 'inline' : 'attachment'}; filename="${result.filename.replace(/[^\w.\- ]/g, '_')}"`;
      res.writeHead(200, headers);
      res.end(result.body);
      return;
    }
    if (result === undefined) { res.writeHead(204); res.end(); return; }
    const created = method === 'POST' && !!(result as any)?.__created;
    if (created) delete (result as any).__created;
    sendJson(res, created ? 201 : 200, result);
  } catch (e: any) {
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message, details: e.details });
    if (e instanceof PgError) {
      if (e.code === '23505') return sendJson(res, 409, { error: friendlyUnique(e), details: { constraint: e.constraint } });
      if (e.code === '23503') return sendJson(res, 409, { error: 'This record is referenced by other records and cannot be changed that way.' });
      if (e.code === '23514') return sendJson(res, 422, { error: 'A value failed validation: ' + (e.constraint || e.message) });
      if (e.code === '22P02' || e.code === '22007' || e.code === '22008') return sendJson(res, 400, { error: 'Invalid value format.' });
    }
    console.error(`[api] ${method} ${url.pathname}`, e);
    return sendJson(res, 500, { error: 'Something went wrong on our side. The error has been logged.' });
  }
}

function friendlyUnique(e: PgError) {
  const c = e.constraint || '';
  if (c.includes('username')) return 'That username is already taken.';
  if (c.includes('email')) return 'An account with that email already exists.';
  if (c.includes('one_pos_per_game')) return 'This official already holds another position in this match.';
  if (c.includes('game_number')) return 'That game number already exists.';
  if (c.includes('name')) return 'A record with that name already exists.';
  return 'This record already exists.';
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
  const root = config.staticDir;
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const full = path.normalize(path.join(root, rel));
  if (!full.startsWith(root)) { res.writeHead(400); res.end(); return; }
  let file = full;
  let isFallback = false;
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(rel)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    file = path.join(root, 'index.html');
    isFallback = true;
  }
  if (!fs.existsSync(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('Frontend not built. Run "npm run build".');
    return;
  }
  const ext = path.extname(file);
  const immutable = rel.startsWith('/assets/') && !isFallback;
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}
