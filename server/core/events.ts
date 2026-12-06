import { pool, q, type Db } from '../db/index.ts';
import type { Ctx, RealtimeEvent } from './http.ts';
import { loadSettings } from './settings.ts';
import { config } from '../config.ts';

type Actor = { id: number; first_name?: string; last_name?: string } | null;

export async function audit(db: Db, ctx: Ctx | null, a: {
  action: string; entity: string; entityId?: string | number | null; summary: string;
  before?: unknown; after?: unknown; reason?: string | null; actor?: Actor;
}) {
  const actor = a.actor ?? ctx?.user ?? null;
  const name = actor ? `${actor.first_name ?? ''} ${actor.last_name ?? ''}`.trim() || null : 'System';
  await db.query(
    `INSERT INTO audit_logs (actor_id, actor_name, action, entity_type, entity_id, summary, before_value, after_value, reason, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [actor?.id ?? null, name, a.action, a.entity, a.entityId == null ? null : String(a.entityId), a.summary,
      a.before === undefined ? null : a.before, a.after === undefined ? null : a.after, a.reason ?? null, ctx?.ip ?? null]);
}

export async function activity(db: Db, ctx: Ctx | null, type: string, message: string, link?: string | null, actorId?: number | null) {
  const rows = await q(`INSERT INTO activity_events (type, actor_id, message, link) VALUES ($1,$2,$3,$4) RETURNING id, type, message, link, created_at`,
    [type, actorId ?? ctx?.user?.id ?? null, message, link ?? null], db);
  ctx?.events.push({ type: 'activity', payload: rows[0], perm: 'dashboard.view' });
}

export interface NotifyInput { type: string; title: string; body?: string; link?: string; email?: boolean; sms?: boolean; urgent?: boolean }

/** In-app notification + simulated (or webhook) email/SMS per user preference. */
export async function notify(db: Db, ctx: Ctx | null, userIds: number[], n: NotifyInput) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  const settings = await loadSettings();
  const users = await q<{ id: number; email: string; phone: string | null; notification_prefs: any; status: string }>(
    `SELECT id, email, phone, notification_prefs, status FROM users WHERE id = ANY($1::int[]) AND deleted_at IS NULL`, [ids], db);
  const notifRows: unknown[][] = [];
  const outRows: unknown[][] = [];
  for (const u of users) {
    const prefs = u.notification_prefs || {};
    notifRows.push([u.id, n.type, n.title, n.body ?? null, n.link ?? null]);
    const wantsEmail = (n.email ?? true) && settings.notifications.email_enabled && prefs.email !== false && (n.urgent || prefs[categoryOf(n.type)] !== false);
    if (wantsEmail && u.status === 'active') {
      outRows.push(['email', u.id, u.email, n.title, `${n.body ?? ''}${n.link ? `\n\n${config.publicUrl}${n.link}` : ''}`, providerFor('email', settings), n.type]);
    }
    const wantsSms = (n.sms || n.urgent) && settings.notifications.sms_enabled && prefs.sms === true && u.phone;
    if (wantsSms && u.status === 'active') {
      outRows.push(['sms', u.id, u.phone, null, `${n.title}${n.body ? ': ' + n.body : ''}`.slice(0, 300), providerFor('sms', settings), n.type]);
    }
  }
  if (notifRows.length) {
    const params: unknown[] = [];
    const tuples = notifRows.map((r) => '(' + r.map((v) => { params.push(v); return '$' + params.length; }).join(',') + ')');
    await db.query(`INSERT INTO notifications (user_id, type, title, body, link) VALUES ${tuples.join(',')}`, params);
  }
  if (outRows.length) {
    const params: unknown[] = [];
    const tuples = outRows.map((r) => '(' + r.map((v) => { params.push(v); return '$' + params.length; }).join(',') + ",'queued')");
    await db.query(`INSERT INTO outbox (channel, user_id, to_address, subject, body, provider, related, status) VALUES ${tuples.join(',')}`, params);
    scheduleOutboxFlush();
  }
  ctx?.events.push({ type: 'notification', payload: { title: n.title, body: n.body, link: n.link, kind: n.type }, userIds: ids });
}
function categoryOf(type: string) {
  if (type.startsWith('assignment')) return 'assignment';
  if (type.startsWith('reminder')) return 'reminders';
  if (type.startsWith('announcement')) return 'announcements';
  return 'other';
}
function providerFor(channel: 'email' | 'sms', settings: Record<string, any>) {
  const p = channel === 'email' ? settings.integrations.email_provider : settings.integrations.sms_provider;
  const url = channel === 'email' ? config.emailWebhookUrl : config.smsWebhookUrl;
  return p === 'webhook' && url ? 'webhook' : 'simulated';
}

/**
 * Delivers queued outbox rows. With no provider configured, rows are marked 'simulated' — they are
 * NOT delivered anywhere, and the UI labels them that way. With the webhook provider, a JSON POST is
 * sent to EMAIL_WEBHOOK_URL / SMS_WEBHOOK_URL (e.g. a relay to SendGrid, Postmark or Twilio).
 */
let flushTimer: NodeJS.Timeout | null = null;
export function scheduleOutboxFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flushOutbox().catch((e) => console.error('outbox', e)); }, 250);
}
export async function flushOutbox(db: Db = pool) {
  const rows = await q<any>(`SELECT * FROM outbox WHERE status = 'queued' ORDER BY id LIMIT 200`, [], db);
  for (const r of rows) {
    if (r.provider !== 'webhook') {
      await db.query(`UPDATE outbox SET status='simulated', sent_at=now() WHERE id=$1`, [r.id]);
      continue;
    }
    const url = r.channel === 'email' ? config.emailWebhookUrl : config.smsWebhookUrl;
    try {
      const resp = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: r.channel, to: r.to_address, subject: r.subject, body: r.body }) });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      await db.query(`UPDATE outbox SET status='sent', sent_at=now() WHERE id=$1`, [r.id]);
    } catch (e: any) {
      await db.query(`UPDATE outbox SET status='failed', error=$2 WHERE id=$1`, [r.id, String(e.message).slice(0, 500)]);
    }
  }
}

export function dataChanged(ctx: Ctx | null, entity: string, id?: number | string) {
  ctx?.events.push({ type: 'data', payload: { entity, id } });
}
export type { RealtimeEvent };
