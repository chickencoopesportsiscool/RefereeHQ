import { z } from 'zod';
import os from 'node:os';
import { Router, HttpError, parse, notFound, forbidden, pageParams, Where, FileResponse, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, flushOutbox, notify, dataChanged } from '../core/events.ts';
import { loadSettings, saveSettingSection, orgInfo, invalidateSettings } from '../core/settings.ts';
import { invalidatePermissions } from '../core/auth.ts';
import { connectedCount, disconnectUser } from '../core/realtime.ts';
import { DEFAULT_SETTINGS, PERMISSIONS } from '../domain/catalog.ts';
import { toCsv } from '../lib/formats.ts';
import { config } from '../config.ts';
import { certExpiryJob } from './development.ts';
import { tzBounds } from './dashboard.ts';
import { zonedToUtc, isDateStr } from '../lib/time.ts';

const ALLOWED_MIME = ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'image/png', 'image/jpeg', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/msword', 'application/vnd.ms-excel'];

/** Per-section validation for settings so bad values never reach the features that read them. */
const SECTION_SCHEMAS: Record<string, z.ZodTypeAny> = {
  scheduling: z.object({ default_duration_min: z.number().int().min(10).max(240), default_halftime_min: z.number().int().min(0).max(60), min_rest_minutes: z.number().int().min(0).max(600), travel_buffer_minutes: z.number().int().min(0).max(180), max_games_per_day_default: z.number().int().min(1).max(10), game_number_prefix: z.string().regex(/^[A-Z0-9]{2,6}$/) }),
  assignments: z.object({ acceptance_deadline_hours: z.number().int().min(1).max(720), default_positions: z.array(z.string()).min(1), allow_release_requests: z.boolean(), release_cutoff_hours: z.number().int().min(0).max(720), notify_on_publish: z.boolean(), reminder_hours_before: z.number().int().min(1).max(168) }),
  reports: z.object({ deadline_hours: z.number().int().min(1).max(336), require_halftime_score: z.boolean(), sensitive_requires_permission: z.boolean() }),
  notifications: z.object({ email_enabled: z.boolean(), sms_enabled: z.boolean(), cert_expiry_warn_days: z.number().int().min(7).max(365), digest_hour: z.number().int().min(0).max(23) }),
  registration: z.object({ allow_public_registration: z.boolean(), require_email_verification: z.boolean(), require_admin_approval: z.boolean(), default_role: z.enum(['referee']), minimum_age: z.number().int().min(10).max(21) }),
  security: z.object({ session_ttl_hours: z.number().min(1).max(720), max_failed_logins: z.number().int().min(3).max(20), lockout_minutes: z.number().int().min(1).max(1440), password_min_length: z.number().int().min(8).max(64), require_2fa_for_admins: z.boolean(), rate_limit_per_minute: z.number().int().min(60).max(10000) }),
  eligibility: z.object({ block_expired_certifications: z.boolean(), enforce_minimum_age: z.boolean(), youth_requires_safeguarding: z.boolean(), adult_competitions_min_age: z.number().int().min(14).max(25), max_grade_gap_warning: z.number().int().min(1).max(8) }),
  retention: z.object({ notifications_days: z.number().int().min(7).max(3650), outbox_days: z.number().int().min(7).max(3650), audit_days: z.number().int().min(365).max(36500), session_days: z.number().int().min(1).max(365) }),
  integrations: z.object({ email_provider: z.enum(['simulated', 'webhook']), sms_provider: z.enum(['simulated', 'webhook']), maps_provider: z.enum(['openstreetmap', 'google']), routing_provider: z.enum(['estimate']), email_from: z.string().email() }),
  branding: z.object({ primary_color: z.string().regex(/^#[0-9a-fA-F]{6}$/), sidebar_color: z.string().regex(/^#[0-9a-fA-F]{6}$/), product_name: z.string().min(2).max(40), show_demo_banner: z.boolean() }),
  cancellation: z.object({ compensation_window_hours: z.number().int().min(0).max(168), compensation_percent: z.number().int().min(0).max(100) }),
  travel: z.object({ mileage_rate_cents: z.number().int().min(0).max(500), reimburse_over_miles: z.number().int().min(0).max(500) }),
  assessments: z.object({ scale_max: z.number().int().min(5).max(100), pass_threshold: z.number().min(0).max(100) }),
};

export function adminRoutes(r: Router) {
  // ---------- documents ----------
  function docVisibility(ctx: Ctx, w: Where) {
    const role = ctx.me().role;
    const isAdmin = ['super_admin', 'regional_admin'].includes(role);
    const isStaff = role !== 'referee';
    w.add(`(d.visibility = 'all' ${isStaff ? `OR d.visibility = 'staff'` : ''} ${isAdmin ? `OR d.visibility = 'admins'` : ''} OR d.owner_user_id = ? OR d.uploaded_by = ? ${ctx.can('referees.private') ? `OR d.visibility = 'owner'` : ''})`, ctx.me().id, ctx.me().id);
  }
  r.get('/api/documents', { perm: 'documents.view' }, async (ctx) => {
    const w = new Where();
    docVisibility(ctx, w);
    if (ctx.query.get('category')) w.add('d.category = ?', ctx.query.get('category'));
    if (ctx.query.get('owner_user_id')) w.add('d.owner_user_id = ?', Number(ctx.query.get('owner_user_id')));
    else if (ctx.query.get('personal') !== '1') w.add('d.owner_user_id IS NULL');
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(d.title) LIKE ? OR lower(coalesce(d.description,'')) LIKE ? OR lower(d.file_name) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
    const { page, pageSize, offset } = pageParams(ctx.query, 25);
    const total = await val<number>(`SELECT count(*)::int FROM documents d ${w.sql}`, w.params);
    const rows = await q(`SELECT d.id, d.title, d.category, d.description, d.file_name, d.mime_type, d.size_bytes, d.visibility, d.owner_user_id, d.created_at, u.first_name || ' ' || u.last_name AS uploaded_by_name
      FROM documents d JOIN users u ON u.id = d.uploaded_by ${w.sql} ORDER BY d.created_at DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const categories = await q(`SELECT category, count(*)::int AS n FROM documents GROUP BY 1 ORDER BY 1`);
    return { rows, total, page, pageSize, categories };
  });
  r.post('/api/documents', { perm: 'documents.view', bodyLimit: Math.ceil(config.maxUploadBytes * 1.4) + 4096 }, async (ctx) => {
    const b = parse(z.object({ title: z.string().trim().min(2).max(200), category: z.string().trim().min(2).max(60).default('General'), description: z.string().max(1000).nullable().optional(),
      file_name: z.string().trim().min(1).max(200), mime_type: z.string().max(120), content_base64: z.string().min(1), visibility: z.enum(['all', 'staff', 'admins', 'owner']).default('all'),
      owner_user_id: z.number().int().nullable().optional() }), ctx.body);
    const personal = b.owner_user_id != null;
    if (!ctx.can('documents.manage') && !(personal && b.owner_user_id === ctx.me().id)) throw forbidden('You can only upload documents to your own profile.');
    if (personal && b.owner_user_id !== ctx.me().id && !ctx.can('referees.manage')) throw forbidden();
    if (!ALLOWED_MIME.includes(b.mime_type)) throw new HttpError(415, 'File type not allowed. Upload PDF, Office, image, text or CSV files.');
    const buf = Buffer.from(b.content_base64, 'base64');
    if (!buf.length) throw new HttpError(422, 'File is empty.');
    if (buf.length > config.maxUploadBytes) throw new HttpError(413, `File exceeds the ${Math.round(config.maxUploadBytes / 1048576)} MB limit.`);
    const safeName = b.file_name.replace(/[^\w.\- ]/g, '_');
    const d = await one<any>(`INSERT INTO documents (org_id, title, category, description, file_name, mime_type, size_bytes, content, visibility, owner_user_id, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [ctx.me().org_id, b.title, b.category, b.description ?? null, safeName, b.mime_type, buf.length, buf, personal ? 'owner' : b.visibility, b.owner_user_id ?? null, ctx.me().id]);
    await audit(pool, ctx, { action: 'document.upload', entity: 'document', entityId: d.id, summary: `Uploaded "${b.title}" (${safeName}, ${buf.length} bytes)` });
    dataChanged(ctx, 'documents', d.id);
    return { __created: true, id: d.id };
  });
  r.get('/api/documents/:id/download', { perm: 'documents.view' }, async (ctx) => {
    const w = new Where([Number(ctx.params.id)]);
    docVisibility(ctx, w);
    const d = await one<any>(`SELECT d.* FROM documents d WHERE d.id = $1 ${w.and}`, w.params);
    if (!d) throw notFound('Document not found');
    const inline = ctx.query.get('inline') === '1' && ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/markdown', 'text/csv'].includes(d.mime_type);
    return new FileResponse(d.content, d.mime_type.startsWith('text/') ? d.mime_type + '; charset=utf-8' : d.mime_type, d.file_name, inline);
  });
  r.del('/api/documents/:id', { perm: 'documents.view' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const d = await one<any>(`SELECT * FROM documents WHERE id = $1`, [id]);
    if (!d) throw notFound();
    if (!ctx.can('documents.manage') && d.uploaded_by !== ctx.me().id) throw forbidden();
    await pool.query(`DELETE FROM documents WHERE id = $1`, [id]);
    await audit(pool, ctx, { action: 'document.delete', entity: 'document', entityId: id, summary: `Deleted document "${d.title}"` });
    return { ok: true };
  });

  // ---------- audit logs ----------
  const auditWhere = async (ctx: Ctx) => {
    const { tz } = await tzBounds();
    const w = new Where();
    if (ctx.query.get('action')) w.add('a.action LIKE ?', ctx.query.get('action') + '%');
    if (ctx.query.get('entity')) w.add('a.entity_type = ?', ctx.query.get('entity'));
    if (ctx.query.get('entity_id')) w.add('a.entity_id = ?', ctx.query.get('entity_id'));
    if (ctx.query.get('actor_id')) w.add('a.actor_id = ?', Number(ctx.query.get('actor_id')));
    if (ctx.query.get('with_reason') === '1') w.add('a.reason IS NOT NULL');
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(a.summary) LIKE ? OR lower(coalesce(a.actor_name,'')) LIKE ? OR lower(coalesce(a.reason,'')) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
    const from = ctx.query.get('from'), to = ctx.query.get('to');
    if (from && isDateStr(from)) w.add('a.created_at >= ?', zonedToUtc(from, '00:00', tz));
    if (to && isDateStr(to)) w.add('a.created_at < ?', new Date(zonedToUtc(to, '00:00', tz).getTime() + 86400000));
    return w;
  };
  r.get('/api/audit-logs', { perm: 'audit.view' }, async (ctx) => {
    const w = await auditWhere(ctx);
    const { page, pageSize, offset } = pageParams(ctx.query, 50, 500);
    const total = await val<number>(`SELECT count(*)::int FROM audit_logs a ${w.sql}`, w.params);
    const rows = await q(`SELECT a.* FROM audit_logs a ${w.sql} ORDER BY a.created_at DESC, a.id DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const actions = await q(`SELECT split_part(action, '.', 1) AS category, count(*)::int AS n FROM audit_logs GROUP BY 1 ORDER BY 2 DESC`);
    return { rows, total, page, pageSize, actions };
  });
  r.get('/api/audit-logs/export.csv', { perm: 'audit.view' }, async (ctx) => {
    const w = await auditWhere(ctx);
    const rows = await q(`SELECT a.id, a.created_at, a.actor_name, a.action, a.entity_type, a.entity_id, a.summary, a.reason, a.before_value, a.after_value, a.ip FROM audit_logs a ${w.sql} ORDER BY a.created_at DESC LIMIT 100000`, w.params);
    await audit(pool, ctx, { action: 'export.audit_logs', entity: 'audit_log', summary: `Exported ${rows.length} audit records` });
    return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', 'refereehq-audit-log.csv');
  });

  // ---------- settings ----------
  r.get('/api/settings', { perm: 'settings.manage' }, async () => {
    const settings = await loadSettings(true);
    const org = await orgInfo();
    const fees = await q(`SELECT position, fee_cents FROM fee_schedules WHERE competition_id IS NULL ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], position)`);
    const meta = await q(`SELECT s.key, s.updated_at, u.first_name || ' ' || u.last_name AS updated_by FROM system_settings s LEFT JOIN users u ON u.id = s.updated_by`);
    return { settings, org, fees, meta, providers: { email: config.emailProvider, emailConfigured: !!config.emailWebhookUrl, sms: config.smsProvider, smsConfigured: !!config.smsWebhookUrl } };
  });
  r.put('/api/settings/:section', { perm: 'settings.manage' }, async (ctx) => {
    const section = ctx.params.section;
    const schema = SECTION_SCHEMAS[section];
    if (!schema) throw notFound('Unknown settings section');
    if (section === 'security' && !ctx.can('system.manage')) throw forbidden('Security settings require system administration rights.');
    const current = (await loadSettings(true))[section] ?? {};
    const value = parse(schema, { ...(DEFAULT_SETTINGS as any)[section], ...current, ...ctx.body });
    await tx(async (db) => {
      await saveSettingSection(section, value, ctx.me().id, db);
      const changed = Object.keys(value).filter((k) => JSON.stringify(current[k]) !== JSON.stringify(value[k]));
      await audit(db, ctx, { action: 'settings.update', entity: 'settings', entityId: section, summary: `Updated ${section} settings (${changed.join(', ') || 'no changes'})`,
        before: Object.fromEntries(changed.map((k) => [k, current[k]])), after: Object.fromEntries(changed.map((k) => [k, value[k]])) });
    });
    invalidateSettings();
    dataChanged(ctx, 'settings');
    return { ok: true, value };
  });
  r.put('/api/organization', { perm: 'settings.manage' }, async (ctx) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(120), contact_email: z.string().email().nullable().optional(), contact_phone: z.string().max(30).nullable().optional(),
      address: z.string().max(300).nullable().optional(), website: z.string().max(200).nullable().optional(), timezone: z.string().max(60), currency: z.enum(['USD', 'CAD', 'MXN', 'EUR', 'GBP']),
      logo_data: z.string().max(400_000).regex(/^data:image\/(png|svg\+xml|jpeg|webp);base64,/).nullable().optional() }), ctx.body);
    try { new Intl.DateTimeFormat('en-US', { timeZone: b.timezone }); } catch { throw new HttpError(422, 'Unknown time zone'); }
    return tx(async (db) => {
      const before = await one<any>(`SELECT name, contact_email, contact_phone, address, website, timezone, currency FROM organizations ORDER BY id LIMIT 1`, [], db);
      await db.query(`UPDATE organizations SET name=$1, contact_email=$2, contact_phone=$3, address=$4, website=$5, timezone=$6, currency=$7, logo_data = coalesce($8, logo_data) WHERE id = (SELECT id FROM organizations ORDER BY id LIMIT 1)`,
        [b.name, b.contact_email ?? null, b.contact_phone ?? null, b.address ?? null, b.website ?? null, b.timezone, b.currency, b.logo_data ?? null]);
      await audit(db, ctx, { action: 'settings.organization', entity: 'organization', summary: 'Updated organization profile', before, after: { ...b, logo_data: b.logo_data ? '(image)' : undefined } });
      invalidateSettings();
      return { ok: true };
    });
  });

  // ---------- roles & permissions ----------
  r.get('/api/permissions/matrix', { perm: ['permissions.manage', 'settings.manage'] }, async () => {
    const roles = await q(`SELECT r.id, r.key, r.name, r.description, r.rank, (SELECT count(*) FROM users u WHERE u.role_id = r.id AND u.deleted_at IS NULL)::int AS users FROM roles r ORDER BY r.rank DESC`);
    const grants = await q(`SELECT r.key AS role, p.key AS permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id`);
    return { roles, permissions: PERMISSIONS, grants };
  });
  r.put('/api/permissions/matrix/:role', { perm: 'permissions.manage' }, async (ctx) => {
    const role = ctx.params.role;
    const { permissions, reason } = parse(z.object({ permissions: z.array(z.string()).max(200), reason: z.string().trim().min(5).max(500) }), ctx.body);
    const valid = new Set(PERMISSIONS.map((p) => p.key));
    if (permissions.some((p) => !valid.has(p))) throw new HttpError(422, 'Unknown permission');
    if (role === 'super_admin' && (!permissions.includes('permissions.manage') || !permissions.includes('system.manage'))) throw new HttpError(422, 'Super administrators must keep permission and system management rights.');
    return tx(async (db) => {
      const r0 = await one<any>(`SELECT id FROM roles WHERE key = $1`, [role], db);
      if (!r0) throw notFound();
      const before = (await q<any>(`SELECT p.key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1`, [r0.id], db)).map((x) => x.key);
      await db.query(`DELETE FROM role_permissions WHERE role_id = $1`, [r0.id]);
      if (permissions.length) await db.query(`INSERT INTO role_permissions (role_id, permission_id) SELECT $1, id FROM permissions WHERE key = ANY($2::text[])`, [r0.id, permissions]);
      const added = permissions.filter((p) => !before.includes(p)), removed = before.filter((p) => !permissions.includes(p));
      await audit(db, ctx, { action: 'permission.change', entity: 'role', entityId: role, summary: `Changed permissions for ${role}: +${added.length} / -${removed.length}`, before: { removed }, after: { added }, reason });
      invalidatePermissions();
      return { ok: true, added, removed };
    });
  });

  // ---------- system administration ----------
  r.get('/api/system/health', { perm: 'system.manage' }, async () => {
    const tables = ['users', 'games', 'assignments', 'payments', 'match_reports', 'assessments', 'notifications', 'messages', 'audit_logs', 'competitions', 'tournaments', 'teams', 'venues', 'fields', 'certifications', 'announcements', 'documents', 'sessions', 'outbox'];
    const counts: Record<string, number> = {};
    for (const t of tables) counts[t] = await val<number>(`SELECT count(*)::int FROM ${t}`);
    const db = await one<any>(`SELECT version() AS version, pg_size_pretty(pg_database_size(current_database())) AS size, current_database() AS name`);
    const migrations = await q(`SELECT name, applied_at FROM schema_migrations ORDER BY name`);
    const mem = process.memoryUsage();
    return {
      counts, database: db, migrations, websocketClients: connectedCount(), dbPoolConnections: pool.size,
      process: { node: process.version, uptimeSec: Math.round(process.uptime()), rssMb: Math.round(mem.rss / 1048576), heapMb: Math.round(mem.heapUsed / 1048576), pid: process.pid },
      host: { platform: os.platform(), cpus: os.cpus().length, loadavg: os.loadavg().map((x) => Math.round(x * 100) / 100) },
      environment: { production: config.isProd, demoCredentialsEnabled: config.allowDemoCredentials, emailProvider: config.emailProvider, smsProvider: config.smsProvider, publicUrl: config.publicUrl },
    };
  });
  r.get('/api/system/sessions', { perm: 'system.manage' }, async () => q(`SELECT s.id, s.created_at, s.last_seen_at, s.expires_at, s.ip, s.user_agent, s.mfa_pending, u.id AS user_id, u.first_name || ' ' || u.last_name AS name, u.username, r.name AS role
    FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id WHERE s.expires_at > now() ORDER BY s.last_seen_at DESC LIMIT 300`));
  r.del('/api/system/sessions/:id', { perm: 'system.manage' }, async (ctx) => {
    const s = await one<any>(`DELETE FROM sessions WHERE id = $1 RETURNING user_id`, [ctx.params.id]);
    if (!s) throw notFound();
    await audit(pool, ctx, { action: 'security.session_revoke', entity: 'user', entityId: s.user_id, summary: 'Revoked a session' });
    return { ok: true };
  });
  r.post('/api/system/users/:id/signout', { perm: 'system.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const res = await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
    disconnectUser(id);
    await audit(pool, ctx, { action: 'security.signout_all', entity: 'user', entityId: id, summary: `Signed out all sessions (${res.rowCount})` });
    return { revoked: res.rowCount };
  });
  r.post('/api/system/jobs/:job', { perm: 'system.manage' }, async (ctx) => {
    const job = ctx.params.job;
    let result: any;
    switch (job) {
      case 'certification-expiry': result = await tx((db) => certExpiryJob(db, ctx)); break;
      case 'outbox-flush': await flushOutbox(); result = { ok: true }; break;
      case 'report-reminders': {
        const rows = await q<any>(`SELECT DISTINCT mr.referee_id FROM match_reports mr WHERE mr.status IN ('Draft','Correction Requested','Returned') AND mr.due_at < now() + interval '6 hours'`);
        const missing = await q<any>(`SELECT DISTINCT a.referee_id FROM assignments a JOIN games g ON g.id = a.game_id LEFT JOIN match_reports mr ON mr.game_id = g.id
          WHERE a.position = 'REF' AND a.status IN ('Accepted','Completed') AND g.starts_at < now() AND g.starts_at > now() - interval '7 days' AND mr.id IS NULL`);
        const ids = [...new Set([...rows, ...missing].map((x) => x.referee_id))];
        await notify(pool, ctx, ids, { type: 'reminder.report', title: 'Match report due', body: 'You have match reports that are due or overdue.', link: '/match-reports' });
        result = { notified: ids.length };
        break;
      }
      case 'assignment-reminders': {
        const s = await loadSettings();
        const rows = await q<any>(`SELECT DISTINCT a.referee_id FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.status = 'Accepted' AND g.starts_at > now() AND g.starts_at < now() + ($1 || ' hours')::interval`, [String(s.assignments.reminder_hours_before ?? 24)]);
        await notify(pool, ctx, rows.map((x) => x.referee_id), { type: 'reminder.assignment', title: 'Upcoming assignment reminder', body: 'You have a match coming up. Check the venue and crew details.', link: '/assignments' });
        result = { notified: rows.length };
        break;
      }
      case 'retention-purge': {
        const s = (await loadSettings()).retention;
        const n1 = await pool.query(`DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < now() - ($1 || ' days')::interval`, [String(s.notifications_days)]);
        const n2 = await pool.query(`DELETE FROM outbox WHERE created_at < now() - ($1 || ' days')::interval`, [String(s.outbox_days)]);
        const n3 = await pool.query(`DELETE FROM sessions WHERE expires_at < now()`);
        const n4 = await pool.query(`DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`);
        result = { notifications: n1.rowCount, outbox: n2.rowCount, sessions: n3.rowCount, tokens: n4.rowCount, note: 'Audit logs are retained (append-only).' };
        break;
      }
      default: throw notFound('Unknown job');
    }
    await audit(pool, ctx, { action: 'system.job', entity: 'system', entityId: job, summary: `Ran maintenance job "${job}"`, after: result });
    return result;
  });
  r.post('/api/system/reset-demo', { perm: 'system.manage' }, async (ctx) => {
    const { confirm } = parse(z.object({ confirm: z.literal('RESET DEMO DATA') }), ctx.body);
    if (ctx.me().role !== 'super_admin') throw forbidden('Only a super administrator can reset the demonstration environment.');
    if (config.isProd && process.env.ALLOW_DEMO_RESET !== 'true') throw forbidden('Demo reset is disabled in production. Set ALLOW_DEMO_RESET=true to enable it for a private demonstration deployment.');
    const actor = ctx.me();
    const { seed } = await import('../seed/seed.ts');
    const t0 = Date.now();
    const counts = await seed({ reset: true, log: () => {} });
    const admin = await one<any>(`SELECT id FROM users WHERE username = 'anderson.shimkus'`);
    await audit(pool, null, { action: 'system.demo_reset', entity: 'system', summary: `Demonstration data reset by ${actor.first_name} ${actor.last_name} (${actor.username}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`, after: counts, actor: admin ? { id: admin.id, first_name: 'Anderson', last_name: 'Shimkus' } : null, reason: confirm });
    invalidatePermissions(); invalidateSettings();
    return { ok: true, counts, signedOut: true, message: 'Demonstration data was rebuilt. All sessions were cleared; please sign in again.' };
  });
}
