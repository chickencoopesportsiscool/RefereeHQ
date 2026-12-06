import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, orderBy, Where, FileResponse, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { hashPassword, randomToken, sha256 } from '../lib/crypto.ts';
import { invalidatePermissions } from '../core/auth.ts';
import { disconnectUser } from '../core/realtime.ts';
import { loadSettings } from '../core/settings.ts';
import { toCsv } from '../lib/formats.ts';
import { config } from '../config.ts';
import { POSITIONS } from '../domain/catalog.ts';
import { CITIES } from '../seed/data.ts';

const ADMIN = ['super_admin', 'regional_admin'];

/** Contact details, finances and notes: self, or holders of referees.private. Minors' contact info: admins only. */
function privacy(ctx: Ctx, target: { id: number; is_minor: boolean }) {
  const self = ctx.me().id === target.id;
  const priv = self || ctx.can('referees.private') || ctx.can('users.manage');
  const contact = self || (target.is_minor ? ADMIN.includes(ctx.me().role) : priv);
  return { self, priv, contact, notes: ctx.can('referees.private') && !self, finance: self || ctx.can('payments.view_all') };
}
async function assertCanView(ctx: Ctx, id: number) {
  if (ctx.me().id === id) return;
  if (!ctx.can('referees.view') && !ctx.can('users.view')) throw forbidden();
}

const certStatusSql = `cert_status(c.manual_status, c.expiration_date, current_date, 60)`;

export function peopleRoutes(r: Router) {
  // ---------- generic people directory ----------
  r.get('/api/people', { perm: 'users.view' }, async (ctx) => {
    const w = new Where();
    w.add('u.deleted_at IS NULL');
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(u.first_name || ' ' || u.last_name) LIKE ? OR lower(u.username) LIKE ? OR lower(u.email) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
    if (ctx.query.get('role')) w.add('r.key = ?', ctx.query.get('role'));
    if (ctx.query.get('status')) w.add('u.status = ?', ctx.query.get('status'));
    if (ctx.query.get('state')) w.add('u.state = ?', ctx.query.get('state'));
    const { page, pageSize, offset } = pageParams(ctx.query);
    const order = orderBy(ctx.query, { name: 'u.last_name', role: 'r.rank', status: 'u.status', city: 'u.city', state: 'u.state', last_login_at: 'u.last_login_at', created_at: 'u.created_at' }, 'u.last_name, u.first_name');
    const total = await val<number>(`SELECT count(*)::int FROM users u JOIN roles r ON r.id = u.role_id ${w.sql}`, w.params);
    const showEmail = ctx.can('users.manage') || ctx.can('referees.private');
    const rows = await q<any>(`SELECT u.id, u.first_name, u.last_name, u.username, ${showEmail ? 'CASE WHEN u.is_minor AND $' + (w.params.length + 1) + '::bool = false THEN NULL ELSE u.email END AS email,' : ''}
        u.status, u.city, u.state, u.avatar_color, u.is_minor, u.last_login_at, u.last_activity_at, u.created_at, u.email_verified_at, u.totp_enabled, r.key AS role, r.name AS role_name, rp.referee_code
      FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`,
    showEmail ? [...w.params, ADMIN.includes(ctx.me().role)] : w.params);
    const roleCounts = await q(`SELECT r.key, r.name, count(u.id)::int AS n FROM roles r LEFT JOIN users u ON u.role_id = r.id AND u.deleted_at IS NULL GROUP BY r.id ORDER BY r.rank DESC`);
    return { rows, total, page, pageSize, roleCounts };
  });

  r.get('/api/people/export.csv', { perm: 'users.view' }, async (ctx) => {
    const showEmail = ctx.can('users.manage');
    const rows = await q(`SELECT u.id, u.first_name, u.last_name, u.username, ${showEmail ? `CASE WHEN u.is_minor THEN '(protected)' ELSE u.email END AS email,` : ''} r.name AS role, u.status, u.city, u.state, u.created_at, u.last_login_at
      FROM users u JOIN roles r ON r.id = u.role_id WHERE u.deleted_at IS NULL ORDER BY u.last_name, u.first_name`);
    await audit(pool, ctx, { action: 'export.people', entity: 'user', summary: `Exported ${rows.length} people to CSV` });
    return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', 'refereehq-people.csv');
  });

  r.get('/api/roles', async () => q(`SELECT id, key, name, description, rank FROM roles ORDER BY rank DESC`));

  const userCreate = z.object({
    first_name: z.string().trim().min(1).max(60), last_name: z.string().trim().min(1).max(60),
    username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/), email: z.string().trim().email().max(200),
    role: z.string(), status: z.enum(['active', 'inactive', 'suspended', 'pending']).default('active'),
    phone: z.string().trim().max(30).nullable().optional(), city: z.string().trim().max(80).nullable().optional(), state: z.string().trim().max(2).nullable().optional(),
    birth_year: z.number().int().min(1920).max(new Date().getFullYear() - 10).nullable().optional(),
    password: z.string().min(8).max(200).optional(),
    grade: z.string().optional(), years_experience: z.number().int().min(0).max(60).optional(),
  });
  r.post('/api/people', { perm: 'users.manage' }, async (ctx) => {
    const body = parse(userCreate, ctx.body);
    const role = await one<any>(`SELECT id, key, rank FROM roles WHERE key = $1`, [body.role]);
    if (!role) throw new HttpError(422, 'Unknown role');
    if (role.key === 'super_admin' && ctx.me().role !== 'super_admin') throw forbidden('Only a super administrator can create super administrators.');
    const temp = body.password ?? randomToken(9);
    const hash = await hashPassword(temp);
    const isMinor = body.birth_year ? new Date().getFullYear() - body.birth_year < 18 : false;
    const out = await tx(async (db) => {
      const u = await one<any>(`INSERT INTO users (org_id, role_id, username, email, password_hash, first_name, last_name, phone, city, state, status, is_minor, birth_year, email_verified_at, must_change_password)
        VALUES ($1,$2,$3,lower($4),$5,$6,$7,$8,$9,$10,$11,$12,$13, now(), $14) RETURNING id`,
        [ctx.me().org_id, role.id, body.username, body.email, hash, body.first_name, body.last_name, isMinor ? null : body.phone ?? null, body.city ?? null, body.state?.toUpperCase() ?? null, body.status, isMinor, body.birth_year ?? null, !body.password], db);
      if (role.key === 'referee' || body.grade) {
        const n = await val<number>(`SELECT coalesce(max(substring(referee_code from 5)::int), 10000) + 1 FROM referee_profiles`, [], db);
        const city = CITIES.find((c) => c.city.toLowerCase() === (body.city ?? '').toLowerCase());
        await db.query(`INSERT INTO referee_profiles (user_id, referee_code, grade, years_experience, home_lat, home_lng, preferred_cities) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [u.id, `RHQ-${n}`, body.grade ?? 'grassroots', body.years_experience ?? 0, city?.lat ?? null, city?.lng ?? null, body.city ? [body.city] : []]);
      }
      if (role.key === 'assignor') await db.query(`INSERT INTO assignor_profiles (user_id, title) VALUES ($1, 'Assignor') ON CONFLICT DO NOTHING`, [u.id]);
      await db.query(`INSERT INTO outbox (channel, user_id, to_address, subject, body, status, provider, related) VALUES ('email',$1,$2,'Your RefereeHQ account',$3,'simulated','simulated','user.invite')`,
        [u.id, body.email, `An account was created for you. Username: ${body.username}. Sign in at ${config.publicUrl}/login and change your temporary password.`]);
      await audit(db, ctx, { action: 'user.create', entity: 'user', entityId: u.id, summary: `Created ${role.key.replace('_', ' ')} account ${body.username}`, after: { ...body, password: undefined } });
      if (role.key === 'referee') await activity(db, ctx, 'user.registered', `${body.first_name} ${body.last_name} was added as a referee`, `/referees/${u.id}`);
      return u;
    });
    dataChanged(ctx, 'people');
    return { __created: true, id: out.id, temporaryPassword: body.password ? undefined : temp };
  });

  r.patch('/api/people/:id', { perm: 'users.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const body = parse(userCreate.partial().omit({ password: true }).extend({ reason: z.string().max(500).optional() }), ctx.body);
    return tx(async (db) => {
      const before = await one<any>(`SELECT u.*, r.key AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE OF u`, [id], db);
      if (!before) throw notFound();
      if (before.role === 'super_admin' && ctx.me().role !== 'super_admin') throw forbidden('Only a super administrator can modify a super administrator.');
      let roleId = before.role_id;
      if (body.role && body.role !== before.role) {
        if (!ctx.can('permissions.manage') && (body.role === 'super_admin' || before.role === 'super_admin')) throw forbidden('Changing super administrator roles requires permission management rights.');
        if (id === ctx.me().id) throw new HttpError(422, 'You cannot change your own role.');
        const role = await one<any>(`SELECT id FROM roles WHERE key = $1`, [body.role], db);
        if (!role) throw new HttpError(422, 'Unknown role');
        roleId = role.id;
        if (body.role === 'referee' || body.role === 'mentor') {
          const n = await val<number>(`SELECT coalesce(max(substring(referee_code from 5)::int), 10000) + 1 FROM referee_profiles`, [], db);
          if (body.role === 'referee') await db.query(`INSERT INTO referee_profiles (user_id, referee_code, grade) VALUES ($1,$2,'grassroots') ON CONFLICT DO NOTHING`, [id, `RHQ-${n}`]);
        }
        await audit(db, ctx, { action: 'user.role_change', entity: 'user', entityId: id, summary: `Changed role for ${before.username}: ${before.role} → ${body.role}`, before: { role: before.role }, after: { role: body.role }, reason: body.reason });
      }
      if (body.status && body.status !== before.status && id === ctx.me().id) throw new HttpError(422, 'You cannot change your own account status.');
      const birth = body.birth_year === undefined ? before.birth_year : body.birth_year;
      const isMinor = birth ? new Date().getFullYear() - birth < 18 : before.is_minor;
      await db.query(`UPDATE users SET first_name = $2, last_name = $3, username = $4, email = lower($5), role_id = $6, status = $7, phone = $8, city = $9, state = $10, birth_year = $11, is_minor = $12, updated_at = now() WHERE id = $1`,
        [id, body.first_name ?? before.first_name, body.last_name ?? before.last_name, body.username ?? before.username, body.email ?? before.email, roleId, body.status ?? before.status,
          isMinor ? null : body.phone === undefined ? before.phone : body.phone, body.city === undefined ? before.city : body.city, body.state === undefined ? before.state : body.state?.toUpperCase() ?? null, birth, isMinor]);
      if (body.status && body.status !== before.status) {
        if (body.status !== 'active') { await db.query(`DELETE FROM sessions WHERE user_id = $1`, [id]); disconnectUser(id); }
        await audit(db, ctx, { action: body.status === 'suspended' ? 'user.suspend' : 'user.status', entity: 'user', entityId: id, summary: `${before.username}: ${before.status} → ${body.status}`, before: { status: before.status }, after: { status: body.status }, reason: body.reason });
      }
      if (body.grade) await db.query(`UPDATE referee_profiles SET grade = $2 WHERE user_id = $1`, [id, body.grade]);
      await audit(db, ctx, { action: 'user.update', entity: 'user', entityId: id, summary: `Updated account ${before.username}`, after: Object.keys(body) });
      invalidatePermissions();
      dataChanged(ctx, 'people', id);
      return { ok: true };
    });
  });

  r.post('/api/people/:id/approve', { perm: 'users.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      const u = await one<any>(`UPDATE users SET status = 'active', email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1 AND status = 'pending' RETURNING username`, [id], db);
      if (!u) throw new HttpError(409, 'Account is not pending approval.');
      await notify(db, ctx, [id], { type: 'user.approved', title: 'Your RefereeHQ account is approved', body: 'You can now sign in and manage your availability.', link: '/' });
      await audit(db, ctx, { action: 'user.approve', entity: 'user', entityId: id, summary: `Approved registration for ${u.username}` });
      return { ok: true };
    });
  });

  r.post('/api/people/:id/reset-password', { perm: 'users.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const u = await one<any>(`SELECT id, email, username FROM users WHERE id = $1`, [id]);
    if (!u) throw notFound();
    const token = randomToken(24);
    await pool.query(`INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at) VALUES ($1,$2,'password_reset', now() + interval '24 hours')`, [sha256(token), id]);
    const link = `/reset-password?token=${token}`;
    await pool.query(`INSERT INTO outbox (channel, user_id, to_address, subject, body, status, provider, related) VALUES ('email',$1,$2,'Reset your RefereeHQ password',$3,'simulated','simulated','auth.reset')`, [id, u.email, `${config.publicUrl}${link}`]);
    await audit(pool, ctx, { action: 'user.password_reset_sent', entity: 'user', entityId: id, summary: `Sent password reset link to ${u.username}` });
    return { ok: true, devResetLink: config.isProd ? undefined : link };
  });

  r.del('/api/people/:id', { perm: 'users.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    if (id === ctx.me().id) throw new HttpError(422, 'You cannot delete your own account.');
    return tx(async (db) => {
      const u = await one<any>(`SELECT u.username, r.key AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND u.deleted_at IS NULL`, [id], db);
      if (!u) throw notFound();
      if (u.role === 'super_admin' && ctx.me().role !== 'super_admin') throw forbidden();
      const active = await val<number>(`SELECT count(*)::int FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.referee_id = $1 AND g.starts_at > now() AND a.status IN ('Draft','Pending','Accepted')`, [id], db);
      if (active) throw new HttpError(409, `This person has ${active} upcoming assignment(s). Remove them first or suspend the account instead.`);
      await db.query(`UPDATE users SET deleted_at = now(), status = 'inactive', username = username || '.deleted.' || id, email = 'deleted+' || id || '@invalid.example' WHERE id = $1`, [id]);
      await db.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
      disconnectUser(id);
      await audit(db, ctx, { action: 'user.delete', entity: 'user', entityId: id, summary: `Deleted account ${u.username}`, before: { username: u.username, role: u.role } });
      return { ok: true };
    });
  });

  r.post('/api/people/bulk', { perm: 'users.manage' }, async (ctx) => {
    const body = parse(z.object({ ids: z.array(z.number().int()).min(1).max(1000), action: z.enum(['activate', 'deactivate', 'suspend', 'approve', 'role']), value: z.string().optional(), reason: z.string().max(500).optional() }), ctx.body);
    const ids = body.ids.filter((x) => x !== ctx.me().id);
    return tx(async (db) => {
      const protectedAdmins = await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ANY($1::int[]) AND r.key = 'super_admin'`, [ids], db);
      if (protectedAdmins.length && ctx.me().role !== 'super_admin') throw forbidden('Selection includes a super administrator.');
      let n = 0;
      if (body.action === 'role') {
        const role = await one<any>(`SELECT id FROM roles WHERE key = $1`, [body.value], db);
        if (!role || body.value === 'super_admin') throw new HttpError(422, 'Invalid role for bulk change');
        n = (await db.query(`UPDATE users SET role_id = $2 WHERE id = ANY($1::int[])`, [ids, role.id])).rowCount;
      } else {
        const status = body.action === 'activate' || body.action === 'approve' ? 'active' : body.action === 'deactivate' ? 'inactive' : 'suspended';
        n = (await db.query(`UPDATE users SET status = $2, updated_at = now() WHERE id = ANY($1::int[]) AND deleted_at IS NULL`, [ids, status])).rowCount;
        if (status !== 'active') { await db.query(`DELETE FROM sessions WHERE user_id = ANY($1::int[])`, [ids]); ids.forEach(disconnectUser); }
      }
      await audit(db, ctx, { action: `user.bulk_${body.action}`, entity: 'user', summary: `Bulk ${body.action} on ${n} account(s)`, after: { ids, value: body.value }, reason: body.reason });
      invalidatePermissions();
      dataChanged(ctx, 'people');
      return { affected: n };
    });
  });

  // ---------- referee directory ----------
  const refFilter = (ctx: Ctx) => {
    const w = new Where();
    w.add('u.deleted_at IS NULL');
    const role = ctx.query.get('role');
    if (role) w.add('r.key = ?', role); else w.add(`r.key = 'referee'`);
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(u.first_name || ' ' || u.last_name) LIKE ? OR lower(rp.referee_code) LIKE ? OR lower(u.username) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
    if (ctx.query.get('state')) w.add('u.state = ?', ctx.query.get('state'));
    if (ctx.query.get('city')) w.add('lower(u.city) = lower(?)', ctx.query.get('city'));
    if (ctx.query.get('grade')) w.add('rp.grade = ?', ctx.query.get('grade'));
    if (ctx.query.get('status')) w.add('u.status = ?', ctx.query.get('status'));
    if (ctx.query.get('cert_status')) w.add(`cs.status = ?`, ctx.query.get('cert_status'));
    if (ctx.query.get('competition_id')) w.add(`EXISTS (SELECT 1 FROM assignments xa JOIN games xg ON xg.id = xa.game_id WHERE xa.referee_id = u.id AND xa.status = 'Completed' AND xg.competition_id = ?)`, Number(ctx.query.get('competition_id')));
    if (ctx.query.get('availability') === 'available') w.add(`EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id AND av.status = 'available')`);
    if (ctx.query.get('availability') === 'none') w.add(`NOT EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id)`);
    if (ctx.query.get('availability') === 'blocked') w.add(`EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id AND av.status = 'unavailable' AND av.kind <> 'recurring' AND coalesce(av.end_date, av.date) >= current_date)`);
    if (ctx.query.get('minor') === '1') w.add('u.is_minor');
    return w;
  };
  const REF_FROM = `FROM users u JOIN roles r ON r.id = u.role_id JOIN referee_profiles rp ON rp.user_id = u.id JOIN grade_levels gl ON gl.key = rp.grade
    LEFT JOIN LATERAL (SELECT ${certStatusSql} AS status, c.expiration_date FROM certifications c WHERE c.user_id = u.id AND c.is_primary ORDER BY c.expiration_date DESC LIMIT 1) cs ON true`;

  r.get('/api/referees', { perm: 'referees.view' }, async (ctx) => {
    const w = refFilter(ctx);
    const { page, pageSize, offset } = pageParams(ctx.query, 25, 500);
    const order = orderBy(ctx.query, { name: 'last_name', referee_code: 'referee_code', grade: 'rank', state: 'state', city: 'city', cert_status: 'cert_status', upcoming: 'upcoming', completed: 'completed', status: 'status', last_activity: 'last_activity_at' }, 'last_name, first_name');
    const total = await val<number>(`SELECT count(*)::int ${REF_FROM} ${w.sql}`, w.params);
    const rows = await q(`SELECT * FROM (SELECT u.id, u.first_name, u.last_name, u.avatar_color, u.city, u.state, u.status, u.is_minor, u.last_activity_at, rp.referee_code, rp.grade, gl.name AS grade_name, gl.color AS grade_color, gl.rank,
        cs.status AS cert_status, cs.expiration_date,
        (SELECT count(*) FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.referee_id = u.id AND g.starts_at > now() AND a.status IN ('Pending','Accepted'))::int AS upcoming,
        (SELECT count(*) FROM assignments a WHERE a.referee_id = u.id AND a.status = 'Completed')::int AS completed,
        CASE WHEN EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id AND av.status = 'unavailable' AND av.kind <> 'recurring' AND current_date BETWEEN av.date AND coalesce(av.end_date, av.date)) THEN 'Unavailable today'
             WHEN EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id AND av.status = 'available') THEN 'Has availability'
             ELSE 'Not submitted' END AS availability
      ${REF_FROM} ${w.sql}) x ORDER BY ${order}, id LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    return { rows, total, page, pageSize };
  });

  r.get('/api/referees/export.csv', { perm: 'referees.view' }, async (ctx) => {
    const w = refFilter(ctx);
    const showContact = ctx.can('referees.private');
    const rows = await q(`SELECT rp.referee_code, u.first_name, u.last_name, gl.name AS classification, u.city, u.state, cs.status AS certification_status, cs.expiration_date,
        u.status AS account_status, rp.years_experience ${showContact ? `, CASE WHEN u.is_minor THEN '(protected minor)' ELSE u.email END AS email, CASE WHEN u.is_minor THEN NULL ELSE u.phone END AS phone` : ''}
      ${REF_FROM} ${w.sql} ORDER BY u.last_name, u.first_name`, w.params);
    await audit(pool, ctx, { action: 'export.referees', entity: 'user', summary: `Exported ${rows.length} referees to CSV${showContact ? ' (with contact details)' : ''}` });
    return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', 'refereehq-referees.csv');
  });

  r.get('/api/referees/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCanView(ctx, id);
    const u = await one<any>(`SELECT u.id, u.first_name, u.last_name, u.username, u.email, u.phone, u.city, u.state, u.status, u.is_minor, u.birth_year, u.avatar_color, u.created_at,
        u.last_login_at, u.last_activity_at, u.email_verified_at, r.key AS role, r.name AS role_name, rp.*, gl.name AS grade_name, gl.color AS grade_color, gl.rank AS grade_rank
      FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN grade_levels gl ON gl.key = rp.grade WHERE u.id = $1 AND u.deleted_at IS NULL`, [id]);
    if (!u) throw notFound('Person not found');
    const p = privacy(ctx, u);
    if (!p.contact) { u.email = null; u.phone = null; u.emergency_contact = null; }
    if (!p.notes) u.admin_notes = undefined;
    if (!p.priv) { u.birth_year = undefined; u.home_lat = undefined; u.home_lng = undefined; }
    if (!(p.self || ctx.can('referees.manage'))) u.admin_rating = undefined;
    const stats = await one<any>(`SELECT
        count(*) FILTER (WHERE a.status = 'Completed')::int AS completed,
        count(*) FILTER (WHERE a.status = 'Canceled')::int AS canceled,
        (SELECT count(*) FROM assignment_responses ar WHERE ar.referee_id = $1 AND ar.action = 'declined')::int AS declined,
        (SELECT count(*) FROM assignment_responses ar WHERE ar.referee_id = $1 AND ar.action = 'accepted')::int AS accepted_responses,
        count(*) FILTER (WHERE a.status IN ('Pending','Accepted') AND g.starts_at > now())::int AS upcoming,
        count(*) FILTER (WHERE a.status = 'Pending' AND g.starts_at > now())::int AS pending
      FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.referee_id = $1`, [id]);
    const totalResp = stats.accepted_responses + stats.declined;
    stats.acceptance_rate = totalResp ? Math.round((stats.accepted_responses / totalResp) * 1000) / 10 : null;
    if (p.finance) Object.assign(stats, await one(`SELECT coalesce(sum(amount_cents) FILTER (WHERE status = 'Paid'),0)::bigint AS lifetime_cents,
        coalesce(sum(amount_cents) FILTER (WHERE status IN ('Pending Match Completion','Pending Approval','Approved','Processing','On Hold','Disputed')),0)::bigint AS pending_cents FROM payments WHERE referee_id = $1`, [id]));
    const cert = await one(`SELECT c.*, ${certStatusSql} AS status, gl.name AS classification_name FROM certifications c JOIN grade_levels gl ON gl.key = c.classification WHERE user_id = $1 AND is_primary ORDER BY expiration_date DESC LIMIT 1`, [id]);
    const conflicts = p.priv ? await q(`SELECT rc.id, coalesce(rc.club_name, t.club_name) AS club_name, t.name AS team, rc.reason, rc.created_at FROM referee_conflicts rc LEFT JOIN teams t ON t.id = rc.team_id WHERE rc.referee_id = $1`, [id]) : [];
    const prefs = u.preferred_competition_ids?.length ? await q(`SELECT id, short_name, name FROM competitions WHERE id = ANY($1::int[])`, [u.preferred_competition_ids]) : [];
    return { person: u, stats, cert, conflicts, preferredCompetitions: prefs, access: p };
  });

  r.get('/api/referees/:id/assignments', async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCanView(ctx, id);
    const when = ctx.query.get('when') || 'upcoming';
    const seeDrafts = ctx.can('assignments.view_all');
    const p = privacy(ctx, { id, is_minor: false });
    const rows = await q(`SELECT a.id, a.position, a.status, ${p.finance ? 'a.fee_cents,' : ''} a.published, g.id AS game_id, g.game_number, g.starts_at, g.status AS game_status, c.short_name AS competition, c.color AS competition_color,
        ht.name AS home_team, at.name AS away_team, v.name AS venue, g.home_score, g.away_score
      FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id JOIN venues v ON v.id = g.venue_id
      WHERE a.referee_id = $1 ${seeDrafts || p.self ? '' : 'AND a.published'} ${p.self && !seeDrafts ? 'AND a.published' : ''}
        AND ${when === 'upcoming' ? `g.starts_at > now() AND a.status NOT IN ('Canceled')` : when === 'history' ? `a.status = 'Completed'` : 'true'}
      ORDER BY g.starts_at ${when === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 300`, [id]);
    return rows;
  });

  r.get('/api/referees/:id/activity', async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCanView(ctx, id);
    const responses = await q(`SELECT ar.action, ar.reason, ar.created_at, a.position, g.game_number, g.id AS game_id FROM assignment_responses ar JOIN assignments a ON a.id = ar.assignment_id JOIN games g ON g.id = a.game_id
      WHERE ar.referee_id = $1 ORDER BY ar.created_at DESC LIMIT 100`, [id]);
    const auditRows = ctx.can('audit.view') ? await q(`SELECT actor_name, action, summary, reason, created_at FROM audit_logs WHERE entity_type IN ('user','referee') AND entity_id = $1 ORDER BY created_at DESC LIMIT 50`, [String(id)]) : [];
    return { responses, audit: auditRows };
  });

  r.patch('/api/referees/:id/profile', async (ctx) => {
    const id = Number(ctx.params.id);
    const self = ctx.me().id === id;
    if (!self && !ctx.can('referees.manage')) throw forbidden();
    const body = parse(z.object({
      grade: z.string().optional(), years_experience: z.number().int().min(0).max(60).optional(),
      preferred_travel_miles: z.number().int().min(1).max(500).optional(), max_games_per_day: z.number().int().min(1).max(8).optional(),
      preferred_positions: z.array(z.enum(POSITIONS)).optional(), preferred_competition_ids: z.array(z.number().int()).optional(), preferred_cities: z.array(z.string().max(80)).max(20).optional(),
      preferred_start_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(), preferred_end_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
      admin_rating: z.number().min(1).max(5).nullable().optional(), bio: z.string().max(1000).nullable().optional(), emergency_contact: z.string().max(200).nullable().optional(),
      home_city: z.string().max(80).optional(),
    }), ctx.body);
    if (self && !ctx.can('referees.manage') && (body.grade || body.admin_rating !== undefined || body.years_experience !== undefined)) throw forbidden('Classification, experience and ratings are managed by administrators.');
    return tx(async (db) => {
      const before = await one<any>(`SELECT * FROM referee_profiles WHERE user_id = $1 FOR UPDATE`, [id], db);
      if (!before) throw notFound('Referee profile not found');
      const fields = { ...body } as any;
      delete fields.home_city;
      if (body.home_city) { const c = CITIES.find((x) => x.city.toLowerCase() === body.home_city!.toLowerCase()); if (c) { fields.home_lat = c.lat; fields.home_lng = c.lng; } }
      const sets: string[] = []; const params: unknown[] = [id];
      for (const [k, v] of Object.entries(fields)) { if (v === undefined) continue; params.push(v); sets.push(`${k} = $${params.length}`); }
      if (sets.length) await db.query(`UPDATE referee_profiles SET ${sets.join(', ')} WHERE user_id = $1`, params);
      if (body.grade && body.grade !== before.grade) {
        await audit(db, ctx, { action: 'certification.grade_change', entity: 'referee', entityId: id, summary: `Classification changed ${before.grade} → ${body.grade}`, before: { grade: before.grade }, after: { grade: body.grade } });
        await activity(db, ctx, 'certification.updated', `Classification updated for referee #${before.referee_code}`, `/referees/${id}`);
      }
      await audit(db, ctx, { action: 'referee.profile_update', entity: 'referee', entityId: id, summary: `Updated referee profile ${before.referee_code}`, after: Object.keys(body) });
      dataChanged(ctx, 'people', id);
      return { ok: true };
    });
  });

  r.patch('/api/referees/:id/notes', { perm: 'referees.private' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const { admin_notes } = parse(z.object({ admin_notes: z.string().max(10000).nullable() }), ctx.body);
    await pool.query(`UPDATE referee_profiles SET admin_notes = $2 WHERE user_id = $1`, [id, admin_notes]);
    await audit(pool, ctx, { action: 'referee.notes_update', entity: 'referee', entityId: id, summary: 'Updated administrative notes' });
    return { ok: true };
  });

  r.post('/api/referees/:id/conflicts', async (ctx) => {
    const id = Number(ctx.params.id);
    if (ctx.me().id !== id && !ctx.can('referees.manage')) throw forbidden();
    const body = parse(z.object({ club_name: z.string().trim().min(2).max(120).nullable().optional(), team_id: z.number().int().nullable().optional(), reason: z.string().trim().min(3).max(300) }), ctx.body);
    if (!body.club_name && !body.team_id) throw new HttpError(422, 'Choose a club or team.');
    const row = await one(`INSERT INTO referee_conflicts (referee_id, club_name, team_id, reason) VALUES ($1,$2,$3,$4) RETURNING id`, [id, body.club_name ?? null, body.team_id ?? null, body.reason]);
    await audit(pool, ctx, { action: 'referee.conflict_declared', entity: 'referee', entityId: id, summary: `Declared conflict of interest: ${body.club_name ?? 'team #' + body.team_id}`, reason: body.reason });
    return row;
  });
  r.del('/api/referees/:id/conflicts/:cid', async (ctx) => {
    const id = Number(ctx.params.id);
    if (ctx.me().id !== id && !ctx.can('referees.manage')) throw forbidden();
    await pool.query(`DELETE FROM referee_conflicts WHERE id = $1 AND referee_id = $2`, [Number(ctx.params.cid), id]);
    await audit(pool, ctx, { action: 'referee.conflict_removed', entity: 'referee', entityId: id, summary: 'Removed a declared conflict of interest' });
    return { ok: true };
  });

  // ---------- assignors ----------
  r.get('/api/assignors', { perm: 'users.view' }, async () => q(`SELECT u.id, u.first_name, u.last_name, u.avatar_color, u.status, u.city, u.last_activity_at, ap.title, ap.region,
      (SELECT count(*) FROM competitions c WHERE c.assignor_user_id = u.id)::int AS competitions,
      (SELECT string_agg(c.short_name, ', ' ORDER BY c.short_name) FROM competitions c WHERE c.assignor_user_id = u.id) AS competition_names,
      (SELECT count(*) FROM games g JOIN competitions c ON c.id = g.competition_id WHERE coalesce(g.assignor_id, c.assignor_user_id) = u.id AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed') AND g.archived_at IS NULL)::int AS upcoming_games,
      (SELECT count(*) FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id
         WHERE coalesce(g.assignor_id, c.assignor_user_id) = u.id AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed') AND g.archived_at IS NULL AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled')::int AS open_positions,
      (SELECT count(*) FROM assignment_responses ar WHERE ar.actor_id = u.id AND ar.action = 'published' AND ar.created_at > now() - interval '30 days')::int AS published_30d
    FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN assignor_profiles ap ON ap.user_id = u.id WHERE r.key = 'assignor' AND u.deleted_at IS NULL ORDER BY u.last_name`));
}
