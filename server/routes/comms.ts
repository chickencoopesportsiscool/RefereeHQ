import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, Where, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool, type Db } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';

const STAFF_ROLES = ['super_admin', 'regional_admin', 'assignor', 'league_admin', 'mentor'];
const ADMIN_ROLES = ['super_admin', 'regional_admin', 'assignor'];

/** Resolve recipients for a message target, enforcing who may contact whom. */
async function resolveRecipients(db: Db, ctx: Ctx, t: any): Promise<number[]> {
  const me = ctx.me();
  const ids = new Set<number>();
  const broadcast = t.role || t.competition_id || t.tournament_id || t.game_id || t.all || (t.user_ids?.length ?? 0) > 1;
  if (broadcast && !ctx.can('messages.broadcast') && !(t.game_id && !t.role && !t.all)) throw forbidden('Group messages require broadcast permission.');
  if (t.user_ids?.length) for (const id of t.user_ids) ids.add(id);
  if (t.role) (await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = $1 AND u.status = 'active' AND u.deleted_at IS NULL`, [t.role], db)).forEach((x) => ids.add(x.id));
  if (t.all) (await q<any>(`SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL`, [], db)).forEach((x) => ids.add(x.id));
  if (t.game_id) {
    const crew = await q<any>(`SELECT referee_id FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND published AND status IN ('Pending','Accepted','Completed')`, [t.game_id], db);
    if (!ctx.can('messages.broadcast') && !crew.some((c) => c.referee_id === me.id)) throw forbidden('You can only message crews you belong to.');
    crew.forEach((c) => ids.add(c.referee_id));
  }
  if (t.competition_id) (await q<any>(`SELECT DISTINCT a.referee_id FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.competition_id = $1 AND a.referee_id IS NOT NULL AND a.published AND g.starts_at > now() - interval '30 days' AND a.status IN ('Pending','Accepted','Completed')`, [t.competition_id], db)).forEach((x) => ids.add(x.referee_id));
  if (t.tournament_id) (await q<any>(`SELECT DISTINCT a.referee_id FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.tournament_id = $1 AND a.referee_id IS NOT NULL AND a.published AND a.status IN ('Pending','Accepted','Completed')`, [t.tournament_id], db)).forEach((x) => ids.add(x.referee_id));
  ids.delete(me.id);
  if (!ids.size) throw new HttpError(422, 'No recipients matched.');
  // Referees may message staff, or officials they share a published crew with.
  if (!STAFF_ROLES.includes(me.role)) {
    const allowed = await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ANY($1::int[]) AND (r.key = ANY($2::text[]) OR EXISTS (
        SELECT 1 FROM assignments a1 JOIN assignments a2 ON a2.game_id = a1.game_id WHERE a1.referee_id = $3 AND a2.referee_id = u.id AND a1.published AND a2.published))`, [[...ids], STAFF_ROLES, me.id], db);
    if (allowed.length !== ids.size) throw forbidden('Officials can message staff and members of their own crews only.');
  }
  return [...ids];
}

export function commsRoutes(r: Router) {
  // ---------- notifications ----------
  r.get('/api/notifications', async (ctx) => {
    const w = new Where([ctx.me().id]);
    if (ctx.query.get('unread') === '1') w.add('read_at IS NULL');
    const { page, pageSize, offset } = pageParams(ctx.query, 20, 100);
    const rows = await q(`SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = $1 ${w.and} ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const unread = await val<number>(`SELECT count(*)::int FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [ctx.me().id]);
    const total = await val<number>(`SELECT count(*)::int FROM notifications WHERE user_id = $1 ${w.and}`, w.params);
    return { rows, unread, total, page, pageSize };
  });
  r.post('/api/notifications/read', async (ctx) => {
    const b = parse(z.object({ ids: z.array(z.number().int()).optional(), all: z.boolean().optional(), unread: z.boolean().optional() }), ctx.body);
    if (b.all) await pool.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [ctx.me().id]);
    else if (b.ids?.length) await pool.query(`UPDATE notifications SET read_at = ${b.unread ? 'NULL' : 'now()'} WHERE user_id = $1 AND id = ANY($2::int[])`, [ctx.me().id, b.ids]);
    return { ok: true };
  });
  r.get('/api/badges', async (ctx) => {
    const me = ctx.me();
    const out: Record<string, number> = {
      notifications: await val<number>(`SELECT count(*)::int FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [me.id]),
      messages: await val<number>(`SELECT count(*)::int FROM thread_participants tp JOIN message_threads t ON t.id = tp.thread_id WHERE tp.user_id = $1 AND NOT tp.archived AND (tp.last_read_at IS NULL OR tp.last_read_at < t.last_message_at)
        AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.sender_id <> $1)`, [me.id]),
    };
    if (ctx.can('assignments.self')) out.my_pending = await val<number>(`SELECT count(*)::int FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.referee_id = $1 AND a.status = 'Pending' AND a.published AND g.starts_at > now()`, [me.id]);
    if (ctx.can('assignments.view_all')) {
      out.unfilled = await val<number>(`SELECT count(*)::int FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.starts_at > now() AND g.starts_at < now() + interval '7 days' AND g.archived_at IS NULL AND g.status NOT IN ('Canceled','Postponed','Completed') AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled'`);
      out.releases = await val<number>(`SELECT count(*)::int FROM assignments WHERE release_requested`);
    }
    if (ctx.can('reports.review')) out.reports = await val<number>(`SELECT count(*)::int FROM match_reports WHERE status = 'Submitted'`);
    if (ctx.can('reports.submit')) out.my_reports = await val<number>(`SELECT count(*)::int FROM assignments a JOIN games g ON g.id = a.game_id LEFT JOIN match_reports mr ON mr.game_id = g.id
        WHERE a.referee_id = $1 AND a.position = 'REF' AND a.status IN ('Accepted','Completed') AND g.starts_at < now() AND g.starts_at > now() - interval '21 days' AND (mr.id IS NULL OR mr.status IN ('Draft','Correction Requested','Returned'))`, [me.id]);
    if (ctx.can('payments.manage')) out.payments = await val<number>(`SELECT count(*)::int FROM payments WHERE status IN ('Pending Approval','Disputed')`);
    if (ctx.can('certifications.view_all')) out.certifications = await val<number>(`SELECT count(*)::int FROM certifications c JOIN users u ON u.id = c.user_id WHERE c.is_primary AND u.deleted_at IS NULL AND u.status = 'active' AND cert_status(c.manual_status, c.expiration_date) IN ('Expiring Soon','Expired','Pending Verification')`);
    if (ctx.can('assessments.conduct')) out.assessments = await val<number>(`SELECT count(*)::int FROM assessments WHERE assessor_id = $1 AND status IN ('Assigned','Draft')`, [me.id]);
    if (ctx.can('users.manage')) out.pending_users = await val<number>(`SELECT count(*)::int FROM users WHERE status = 'pending' AND deleted_at IS NULL`);
    return out;
  });

  // ---------- messages ----------
  r.get('/api/messages/threads', { perm: 'messages.send' }, async (ctx) => {
    const me = ctx.me();
    const w = new Where([me.id]);
    const folder = ctx.query.get('folder') || 'inbox';
    if (folder === 'archived') w.add('tp.archived'); else w.add('NOT tp.archived');
    if (folder === 'unread') w.add(`(tp.last_read_at IS NULL OR tp.last_read_at < t.last_message_at)`);
    if (folder === 'sent') w.add('t.created_by = ?', me.id);
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(t.subject) LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND lower(m.body) LIKE ?))`, `%${s}%`, `%${s}%`);
    const { page, pageSize, offset } = pageParams(ctx.query, 30, 100);
    const total = await val<number>(`SELECT count(*)::int FROM message_threads t JOIN thread_participants tp ON tp.thread_id = t.id AND tp.user_id = $1 ${w.sql}`, w.params);
    const rows = await q(`SELECT t.id, t.subject, t.kind, t.last_message_at, t.created_at, t.safeguarding_copy, tp.archived,
        (tp.last_read_at IS NULL OR tp.last_read_at < t.last_message_at) AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.sender_id <> $1) AS unread,
        (SELECT body FROM messages m WHERE m.thread_id = t.id ORDER BY created_at DESC LIMIT 1) AS preview,
        (SELECT u.first_name || ' ' || u.last_name FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_sender,
        (SELECT count(*) FROM thread_participants x WHERE x.thread_id = t.id)::int AS participants,
        (SELECT string_agg(u.first_name || ' ' || u.last_name, ', ') FROM (SELECT user_id FROM thread_participants x WHERE x.thread_id = t.id AND x.user_id <> $1 LIMIT 3) p JOIN users u ON u.id = p.user_id) AS names
      FROM message_threads t JOIN thread_participants tp ON tp.thread_id = t.id AND tp.user_id = $1 ${w.sql} ORDER BY t.last_message_at DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    return { rows, total, page, pageSize };
  });
  r.get('/api/messages/threads/:id', { perm: 'messages.send' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const part = await one(`SELECT * FROM thread_participants WHERE thread_id = $1 AND user_id = $2`, [id, ctx.me().id]);
    if (!part) throw notFound('Conversation not found');
    const thread = await one(`SELECT t.*, g.game_number FROM message_threads t LEFT JOIN games g ON g.id = t.game_id WHERE t.id = $1`, [id]);
    const messages = await q(`SELECT m.id, m.body, m.created_at, m.sender_id, u.first_name || ' ' || u.last_name AS sender_name, u.avatar_color FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.thread_id = $1 ORDER BY m.created_at`, [id]);
    const participants = await q(`SELECT u.id, u.first_name || ' ' || u.last_name AS name, r.name AS role, u.avatar_color, tp.last_read_at FROM thread_participants tp JOIN users u ON u.id = tp.user_id JOIN roles r ON r.id = u.role_id WHERE tp.thread_id = $1 ORDER BY u.last_name LIMIT 200`, [id]);
    const delivery = await q(`SELECT channel, status, count(*)::int AS n FROM outbox WHERE related = $1 GROUP BY 1, 2`, [`thread:${id}`]);
    await pool.query(`UPDATE thread_participants SET last_read_at = now() WHERE thread_id = $1 AND user_id = $2`, [id, ctx.me().id]);
    return { thread, messages, participants, delivery };
  });
  r.post('/api/messages/threads', { perm: 'messages.send' }, async (ctx) => {
    const b = parse(z.object({
      subject: z.string().trim().min(2).max(200), body: z.string().trim().min(1).max(10000),
      kind: z.enum(['direct', 'group', 'crew', 'tournament', 'competition', 'organization', 'reminder', 'weather', 'venue', 'emergency', 'support']).default('direct'),
      user_ids: z.array(z.number().int()).max(2000).optional(), role: z.string().optional(), competition_id: z.number().int().optional(), tournament_id: z.number().int().optional(),
      game_id: z.number().int().optional(), all: z.boolean().optional(), email: z.boolean().default(true), sms: z.boolean().default(false),
    }), ctx.body);
    if (['organization', 'emergency', 'weather', 'venue', 'reminder'].includes(b.kind) && !ctx.can('messages.broadcast')) throw forbidden();
    if (b.kind === 'support') {
      const admins = await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key IN ('super_admin','regional_admin') AND u.status = 'active' LIMIT 10`);
      b.user_ids = admins.map((a) => a.id);
    }
    return tx(async (db) => {
      const recipients = await resolveRecipients(db, ctx, b.kind === 'support' ? { user_ids: b.user_ids } : b);
      // Safeguarding: any conversation that includes a minor is copied to the safeguarding contacts (rule of three).
      const minors = await q<any>(`SELECT id FROM users WHERE id = ANY($1::int[]) AND is_minor`, [recipients], db);
      let safeguardingIds: number[] = [];
      if (minors.length || ctx.me().is_minor) {
        if (!ADMIN_ROLES.includes(ctx.me().role) && !STAFF_ROLES.includes(ctx.me().role) && minors.length) throw forbidden('Messages to officials under 18 must come from organization staff.');
        safeguardingIds = (await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key IN ('super_admin','regional_admin') AND u.status = 'active' ORDER BY r.rank DESC, u.id LIMIT 2`, [], db)).map((x) => x.id).filter((id) => id !== ctx.me().id);
      }
      const all = [...new Set([ctx.me().id, ...recipients, ...safeguardingIds])];
      const t = await one<any>(`INSERT INTO message_threads (subject, kind, game_id, tournament_id, competition_id, safeguarding_copy, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [b.subject, b.kind, b.game_id ?? null, b.tournament_id ?? null, b.competition_id ?? null, safeguardingIds.length > 0, ctx.me().id], db);
      const params: unknown[] = [];
      const tuples = all.map((uid) => { params.push(t.id, uid, uid === ctx.me().id ? new Date() : null); const n = params.length; return `($${n - 2},$${n - 1},$${n})`; });
      for (let i = 0; i < tuples.length; i += 5000) {
        const chunk = tuples.slice(i, i + 5000);
        const p2 = params.slice(i * 3, i * 3 + chunk.length * 3);
        await db.query(`INSERT INTO thread_participants (thread_id, user_id, last_read_at) VALUES ${chunk.map((_, k) => `($${k * 3 + 1},$${k * 3 + 2},$${k * 3 + 3})`).join(',')}`, p2);
      }
      await db.query(`INSERT INTO messages (thread_id, sender_id, body) VALUES ($1,$2,$3)`, [t.id, ctx.me().id, b.body]);
      const urgent = ['emergency', 'weather', 'venue'].includes(b.kind);
      await notify(db, ctx, recipients, { type: `message.${b.kind}`, title: `${urgent ? '⚠ ' : ''}${b.subject}`, body: `From ${ctx.me().first_name} ${ctx.me().last_name}: ${b.body.slice(0, 160)}`, link: `/communications?thread=${t.id}`, email: b.email, sms: b.sms || urgent, urgent });
      await db.query(`UPDATE outbox SET related = $1 WHERE related LIKE 'message.%' AND created_at > now() - interval '5 seconds' AND related <> $1 AND user_id = ANY($2::int[])`, [`thread:${t.id}`, recipients]);
      await audit(db, ctx, { action: 'message.send', entity: 'message_thread', entityId: t.id, summary: `Sent ${b.kind} message "${b.subject}" to ${recipients.length} recipient(s)${safeguardingIds.length ? ' (safeguarding copy)' : ''}` });
      dataChanged(ctx, 'messages');
      return { __created: true, id: t.id, recipients: recipients.length, safeguardingCopy: safeguardingIds.length > 0 };
    });
  });
  r.post('/api/messages/threads/:id/reply', { perm: 'messages.send' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(10000) }), ctx.body);
    return tx(async (db) => {
      const part = await one(`SELECT 1 FROM thread_participants WHERE thread_id = $1 AND user_id = $2`, [id, ctx.me().id], db);
      if (!part) throw notFound();
      const t = await one<any>(`SELECT * FROM message_threads WHERE id = $1`, [id], db);
      if (['organization'].includes(t.kind) && !ctx.can('messages.broadcast') && t.created_by !== ctx.me().id) throw forbidden('Replies to organization-wide announcements are disabled. Start a direct message instead.');
      const m = await one(`INSERT INTO messages (thread_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id, created_at`, [id, ctx.me().id, body], db);
      await db.query(`UPDATE message_threads SET last_message_at = now() WHERE id = $1`, [id]);
      await db.query(`UPDATE thread_participants SET last_read_at = now(), archived = false WHERE thread_id = $1 AND user_id = $2`, [id, ctx.me().id]);
      await db.query(`UPDATE thread_participants SET archived = false WHERE thread_id = $1`, [id]);
      const others = await q<any>(`SELECT user_id FROM thread_participants WHERE thread_id = $1 AND user_id <> $2`, [id, ctx.me().id], db);
      if (others.length <= 50) await notify(db, ctx, others.map((o) => o.user_id), { type: 'message.reply', title: `Re: ${t.subject}`, body: `${ctx.me().first_name}: ${body.slice(0, 160)}`, link: `/communications?thread=${id}`, email: false });
      dataChanged(ctx, 'messages');
      return m;
    });
  });
  r.post('/api/messages/threads/:id/state', { perm: 'messages.send' }, async (ctx) => {
    const b = parse(z.object({ archived: z.boolean().optional(), unread: z.boolean().optional() }), ctx.body);
    const id = Number(ctx.params.id);
    if (b.archived !== undefined) await pool.query(`UPDATE thread_participants SET archived = $3 WHERE thread_id = $1 AND user_id = $2`, [id, ctx.me().id, b.archived]);
    if (b.unread !== undefined) await pool.query(`UPDATE thread_participants SET last_read_at = ${b.unread ? 'NULL' : 'now()'} WHERE thread_id = $1 AND user_id = $2`, [id, ctx.me().id]);
    return { ok: true };
  });
  r.get('/api/messages/recipients', { perm: 'messages.send' }, async (ctx) => {
    const s = (ctx.query.get('q') || '').trim().toLowerCase();
    const staff = STAFF_ROLES.includes(ctx.me().role);
    const rows = await q(`SELECT u.id, u.first_name || ' ' || u.last_name AS name, r.name AS role, r.key AS role_key, u.is_minor, u.city FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.deleted_at IS NULL AND u.status = 'active' AND u.id <> $1 AND (lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.username) LIKE $2)
        ${staff ? '' : `AND (r.key = ANY($3::text[]) OR EXISTS (SELECT 1 FROM assignments a1 JOIN assignments a2 ON a2.game_id = a1.game_id WHERE a1.referee_id = $1 AND a2.referee_id = u.id AND a1.published AND a2.published))`}
      ORDER BY u.last_name LIMIT 25`, staff ? [ctx.me().id, `%${s}%`] : [ctx.me().id, `%${s}%`, STAFF_ROLES]);
    return rows;
  });
  r.get('/api/outbox', { perm: ['messages.broadcast', 'system.manage'] }, async (ctx) => {
    const w = new Where();
    if (ctx.query.get('channel')) w.add('o.channel = ?', ctx.query.get('channel'));
    if (ctx.query.get('status')) w.add('o.status = ?', ctx.query.get('status'));
    const { page, pageSize, offset } = pageParams(ctx.query, 50);
    const total = await val<number>(`SELECT count(*)::int FROM outbox o ${w.sql}`, w.params);
    const rows = await q(`SELECT o.id, o.channel, o.subject, o.status, o.provider, o.error, o.created_at, o.sent_at, o.related,
        CASE WHEN u.is_minor THEN '(protected)' ELSE regexp_replace(o.to_address, '(^.).*(@.*$)', '\\1•••\\2') END AS to_masked, u.first_name || ' ' || u.last_name AS recipient
      FROM outbox o LEFT JOIN users u ON u.id = o.user_id ${w.sql} ORDER BY o.created_at DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    return { rows, total, page, pageSize, note: 'Rows marked "simulated" were not delivered externally. Configure EMAIL_PROVIDER/SMS_PROVIDER to send real messages.' };
  });

  // ---------- announcements ----------
  r.get('/api/announcements', { perm: 'announcements.view' }, async (ctx) => {
    const w = new Where();
    w.add('(a.expires_at IS NULL OR a.expires_at > now())');
    const staff = STAFF_ROLES.includes(ctx.me().role);
    if (!staff) w.add(`a.audience IN ('all','referees','competition','tournament')`);
    if (ctx.query.get('audience')) w.add('a.audience = ?', ctx.query.get('audience'));
    if (ctx.query.get('tournament_id')) w.add('a.tournament_id = ?', Number(ctx.query.get('tournament_id')));
    if (ctx.query.get('competition_id')) w.add('a.competition_id = ?', Number(ctx.query.get('competition_id')));
    if (ctx.query.get('priority')) w.add('a.priority = ?', ctx.query.get('priority'));
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(a.title) LIKE ? OR lower(a.body) LIKE ?)`, `%${s}%`, `%${s}%`);
    const { page, pageSize, offset } = pageParams(ctx.query, 20);
    const total = await val<number>(`SELECT count(*)::int FROM announcements a ${w.sql}`, w.params);
    const rows = await q(`SELECT a.*, u.first_name || ' ' || u.last_name AS author, c.short_name AS competition, t.name AS tournament FROM announcements a JOIN users u ON u.id = a.author_id
      LEFT JOIN competitions c ON c.id = a.competition_id LEFT JOIN tournaments t ON t.id = a.tournament_id ${w.sql} ORDER BY a.pinned DESC, a.published_at DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    return { rows, total, page, pageSize };
  });
  const annSchema = z.object({
    title: z.string().trim().min(3).max(200), body: z.string().trim().min(3).max(20000), audience: z.enum(['all', 'referees', 'staff', 'competition', 'tournament']),
    competition_id: z.number().int().nullable().optional(), tournament_id: z.number().int().nullable().optional(), priority: z.enum(['normal', 'high', 'urgent']).default('normal'),
    pinned: z.boolean().default(false), expires_at: z.string().nullable().optional(), notify: z.boolean().default(true),
  }).refine((a) => a.audience !== 'competition' || a.competition_id, { message: 'Choose a competition', path: ['competition_id'] })
    .refine((a) => a.audience !== 'tournament' || a.tournament_id, { message: 'Choose a tournament', path: ['tournament_id'] });
  r.post('/api/announcements', { perm: 'announcements.manage' }, async (ctx) => {
    const b = parse(annSchema, ctx.body);
    return tx(async (db) => {
      const a = await one<any>(`INSERT INTO announcements (org_id, title, body, audience, competition_id, tournament_id, priority, pinned, author_id, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [ctx.me().org_id, b.title, b.body, b.audience, b.audience === 'competition' ? b.competition_id : null, b.audience === 'tournament' ? b.tournament_id : null, b.priority, b.pinned, ctx.me().id, b.expires_at || null], db);
      let audience: number[] = [];
      if (b.notify) {
        if (b.audience === 'all') audience = (await q<any>(`SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL`, [], db)).map((x) => x.id);
        if (b.audience === 'referees') audience = (await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'referee' AND u.status = 'active'`, [], db)).map((x) => x.id);
        if (b.audience === 'staff') audience = (await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key <> 'referee' AND u.status = 'active'`, [], db)).map((x) => x.id);
        if (b.audience === 'competition') audience = (await q<any>(`SELECT DISTINCT a.referee_id AS id FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.competition_id = $1 AND a.referee_id IS NOT NULL AND a.published AND g.starts_at > now() - interval '30 days'`, [b.competition_id], db)).map((x) => x.id);
        if (b.audience === 'tournament') audience = (await q<any>(`SELECT DISTINCT a.referee_id AS id FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.tournament_id = $1 AND a.referee_id IS NOT NULL AND a.published`, [b.tournament_id], db)).map((x) => x.id);
        audience = audience.filter((x) => x !== ctx.me().id);
        await notify(db, ctx, audience, { type: 'announcement', title: `${b.priority === 'urgent' ? 'Urgent: ' : ''}${b.title}`, body: b.body.slice(0, 200), link: '/announcements', email: b.priority !== 'normal', urgent: b.priority === 'urgent' });
      }
      await audit(db, ctx, { action: 'announcement.publish', entity: 'announcement', entityId: a.id, summary: `Published announcement "${b.title}" (${b.audience}) to ${audience.length} recipient(s)` });
      await activity(db, ctx, 'announcement.published', `Announcement published: ${b.title}`, '/announcements');
      dataChanged(ctx, 'announcements', a.id);
      return { __created: true, id: a.id, notified: audience.length };
    });
  });
  r.patch('/api/announcements/:id', { perm: 'announcements.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(annSchema.innerType().innerType().partial().omit({ notify: true }), ctx.body);
    const sets: string[] = []; const params: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v === '' ? null : v); sets.push(`${k} = $${params.length}`); }
    if (sets.length) await pool.query(`UPDATE announcements SET ${sets.join(', ')} WHERE id = $1`, params);
    await audit(pool, ctx, { action: 'announcement.update', entity: 'announcement', entityId: id, summary: 'Updated announcement', after: b });
    dataChanged(ctx, 'announcements', id);
    return { ok: true };
  });
  r.del('/api/announcements/:id', { perm: 'announcements.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const a = await one<any>(`DELETE FROM announcements WHERE id = $1 RETURNING title`, [id]);
    if (!a) throw notFound();
    await audit(pool, ctx, { action: 'announcement.delete', entity: 'announcement', entityId: id, summary: `Deleted announcement "${a.title}"` });
    dataChanged(ctx, 'announcements', id);
    return { ok: true };
  });
}
