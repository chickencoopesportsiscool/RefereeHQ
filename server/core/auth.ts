import type http from 'node:http';
import { q, one, pool } from '../db/index.ts';
import { parseCookies, type SessionUser } from './http.ts';
import { randomToken, sha256 } from '../lib/crypto.ts';
import { config } from '../config.ts';
import { loadSettings } from './settings.ts';

export const COOKIE = 'rhq_session';

let permCache: Map<number, Set<string>> | null = null;
let permCacheAt = 0;
export async function rolePermissions(): Promise<Map<number, Set<string>>> {
  if (permCache && Date.now() - permCacheAt < 60000) return permCache;
  const rows = await q<{ role_id: number; key: string }>(
    `SELECT rp.role_id, p.key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id`);
  const m = new Map<number, Set<string>>();
  for (const r of rows) { if (!m.has(r.role_id)) m.set(r.role_id, new Set()); m.get(r.role_id)!.add(r.key); }
  permCache = m;
  permCacheAt = Date.now();
  return m;
}
export function invalidatePermissions() { permCache = null; }

export interface LoadedSession { sessionId: string; csrf: string; user: SessionUser; perms: Set<string>; mfaPending: boolean }

export async function loadSession(req: http.IncomingMessage): Promise<LoadedSession | null> {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token || token.length > 200) return null;
  const sid = sha256(token);
  const row = await one<any>(
    `SELECT s.id AS sid, s.csrf_token, s.expires_at, s.last_seen_at, s.mfa_pending,
            u.id, u.username, u.first_name, u.last_name, u.email, u.status, u.timezone, u.avatar_color, u.is_minor,
            u.totp_enabled, u.must_change_password, u.org_id, u.role_id, r.key AS role, r.name AS role_name
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
      WHERE s.id = $1 AND s.expires_at > now() AND u.deleted_at IS NULL`, [sid]);
  if (!row) return null;
  if (row.status !== 'active') {
    await pool.query('DELETE FROM sessions WHERE id = $1', [sid]);
    return null;
  }
  // Sliding expiration: refresh at most once a minute
  if (Date.now() - new Date(row.last_seen_at).getTime() > 60000) {
    const ttl = (await loadSettings()).security.session_ttl_hours || config.sessionTtlHours;
    pool.query(`UPDATE sessions SET last_seen_at = now(), expires_at = now() + ($2 || ' hours')::interval WHERE id = $1`, [sid, String(ttl)]).catch(() => {});
    pool.query(`UPDATE users SET last_activity_at = now() WHERE id = $1`, [row.id]).catch(() => {});
  }
  const perms = (await rolePermissions()).get(row.role_id) ?? new Set<string>();
  const user: SessionUser = {
    id: row.id, username: row.username, first_name: row.first_name, last_name: row.last_name, email: row.email,
    role: row.role, role_name: row.role_name, status: row.status, timezone: row.timezone, avatar_color: row.avatar_color,
    is_minor: row.is_minor, totp_enabled: row.totp_enabled, must_change_password: row.must_change_password, org_id: row.org_id,
  };
  return { sessionId: sid, csrf: row.csrf_token, user, perms, mfaPending: row.mfa_pending };
}

export async function createSession(userId: number, ip: string, ua: string, mfaPending = false) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const ttl = (await loadSettings()).security.session_ttl_hours || config.sessionTtlHours;
  await pool.query(
    `INSERT INTO sessions (id, user_id, csrf_token, expires_at, ip, user_agent, mfa_pending) VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval, $5, $6, $7)`,
    [sha256(token), userId, csrf, String(mfaPending ? 0.25 : ttl), ip, ua.slice(0, 300), mfaPending]);
  return { token, csrf };
}

export function sessionCookie(token: string, maxAgeSec: number) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${config.cookieSecure ? '; Secure' : ''}`;
}
export function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.cookieSecure ? '; Secure' : ''}`;
}
