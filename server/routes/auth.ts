import { z } from 'zod';
import { Router, HttpError, parse, RateLimiter } from '../core/http.ts';
import { q, one, tx, pool } from '../db/index.ts';
import { createSession, sessionCookie, clearCookie, invalidatePermissions } from '../core/auth.ts';
import { hashPassword, verifyPassword, dummyVerify, randomToken, sha256, newTotpSecret, verifyTotp } from '../lib/crypto.ts';
import { audit, activity, notify } from '../core/events.ts';
import { loadSettings, orgInfo } from '../core/settings.ts';
import { config } from '../config.ts';
import { disconnectUser } from '../core/realtime.ts';

const loginLimiter = new RateLimiter(10, 15 * 60000);
const resetLimiter = new RateLimiter(5, 60 * 60000);

async function passwordRule(pw: string) {
  const min = (await loadSettings()).security.password_min_length ?? 8;
  if (pw.length < min) throw new HttpError(422, `Password must be at least ${min} characters.`);
  if (pw.length > 200) throw new HttpError(422, 'Password is too long.');
  if (config.isProd && (!/[A-Za-z]/.test(pw) || !/\d/.test(pw))) throw new HttpError(422, 'Password must include letters and numbers.');
}

export async function mePayload(userId: number, perms: Set<string>, csrf: string | null) {
  const u = await one<any>(`SELECT u.id, u.username, u.first_name, u.last_name, u.email, u.phone, u.city, u.state, u.timezone, u.avatar_color, u.status, u.is_minor,
      u.totp_enabled, u.must_change_password, u.notification_prefs, u.last_login_at, r.key AS role, r.name AS role_name,
      rp.referee_code, rp.grade, gl.name AS grade_name
    FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN grade_levels gl ON gl.key = rp.grade WHERE u.id = $1`, [userId]);
  const org = await orgInfo();
  const settings = await loadSettings();
  return {
    user: u, permissions: [...perms].sort(), csrf,
    org: { name: org.name, timezone: org.timezone, currency: org.currency, logo: org.logo_data, contact_email: org.contact_email },
    branding: settings.branding, demo: !config.isProd,
  };
}

export function authRoutes(r: Router) {
  r.post('/api/auth/login', { auth: false }, async (ctx) => {
    const body = parse(z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }), ctx.body);
    const key = `${ctx.ip}|${body.username.toLowerCase()}`;
    if (!loginLimiter.check(key)) throw new HttpError(429, 'Too many login attempts. Please wait 15 minutes and try again.');
    const user = await one<any>(`SELECT u.*, r.key AS role FROM users u JOIN roles r ON r.id = u.role_id
      WHERE (lower(u.username) = lower($1) OR lower(u.email) = lower($1)) AND u.deleted_at IS NULL`, [body.username.trim()]);
    const settings = await loadSettings();
    if (!user) { await dummyVerify(body.password); throw new HttpError(401, 'Invalid username or password.'); }
    if (user.locked_until && new Date(user.locked_until) > new Date()) throw new HttpError(423, 'Account temporarily locked after repeated failed attempts. Try again later.');
    const ok = await verifyPassword(body.password, user.password_hash);
    if (!ok) {
      const fails = user.failed_logins + 1;
      const max = settings.security.max_failed_logins ?? 5;
      await pool.query(`UPDATE users SET failed_logins = $2::int, locked_until = CASE WHEN $2::int >= $3::int THEN now() + ($4 || ' minutes')::interval ELSE locked_until END WHERE id = $1`,
        [user.id, fails, max, String(settings.security.lockout_minutes ?? 15)]);
      throw new HttpError(401, 'Invalid username or password.');
    }
    // The documented development password must never work in production.
    if (config.isProd && user.username === 'anderson.shimkus' && body.password === 'admin') throw new HttpError(403, 'The development administrator password is disabled in production.');
    if (user.status === 'suspended') throw new HttpError(403, 'This account is suspended. Contact your administrator.');
    if (user.status === 'inactive') throw new HttpError(403, 'This account is inactive. Contact your administrator to reactivate it.');
    if (user.status === 'pending') throw new HttpError(403, user.email_verified_at ? 'Your registration is awaiting administrator approval.' : 'Please verify your email address before signing in.');
    loginLimiter.reset(key);
    await pool.query(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now(), last_activity_at = now() WHERE id = $1`, [user.id]);
    const mfa = !!user.totp_enabled;
    const { token, csrf } = await createSession(user.id, ctx.ip, String(ctx.req.headers['user-agent'] || ''), mfa);
    const ttl = mfa ? 900 : (settings.security.session_ttl_hours ?? 12) * 3600;
    ctx.res.setHeader('Set-Cookie', sessionCookie(token, ttl));
    await audit(pool, ctx, { action: 'auth.login', entity: 'user', entityId: user.id, summary: `${user.username} signed in${mfa ? ' (2FA pending)' : ''}`, actor: user });
    if (mfa) return { mfaRequired: true, csrf };
    return { ok: true, csrf };
  });

  r.post('/api/auth/mfa', { allowMfaPending: true }, async (ctx) => {
    const body = parse(z.object({ code: z.string().min(6).max(8) }), ctx.body);
    const u = await one<any>(`SELECT id, totp_secret FROM users WHERE id = $1`, [ctx.me().id]);
    if (!loginLimiter.check(`mfa|${u.id}`)) throw new HttpError(429, 'Too many attempts.');
    if (!u.totp_secret || !verifyTotp(u.totp_secret, body.code)) throw new HttpError(401, 'Invalid verification code.');
    const ttl = (await loadSettings()).security.session_ttl_hours ?? 12;
    await pool.query(`UPDATE sessions SET mfa_pending = false, expires_at = now() + ($2 || ' hours')::interval WHERE id = $1`, [ctx.sessionId, String(ttl)]);
    return { ok: true };
  });

  r.post('/api/auth/logout', { auth: false }, async (ctx) => {
    if (ctx.sessionId) await pool.query('DELETE FROM sessions WHERE id = $1', [ctx.sessionId]);
    ctx.res.setHeader('Set-Cookie', clearCookie());
    return { ok: true };
  });

  r.get('/api/auth/me', { auth: false, allowMfaPending: true }, async (ctx) => {
    if (!ctx.user) {
      const s = await loadSettings();
      const org = await orgInfo();
      return { user: null, registration: s.registration.allow_public_registration, org: { name: org?.name ?? 'RefereeHQ' }, demo: !config.isProd };
    }
    if (ctx.perms.size === 0 && ctx.user) return { user: null, mfaRequired: true, csrf: ctx.csrf };
    return mePayload(ctx.user.id, ctx.perms, ctx.csrf);
  });

  r.post('/api/auth/register', { auth: false }, async (ctx) => {
    const s = await loadSettings();
    if (!s.registration.allow_public_registration) throw new HttpError(403, 'Public registration is disabled.');
    if (!resetLimiter.check(`reg|${ctx.ip}`)) throw new HttpError(429, 'Too many registrations from this network. Try again later.');
    const body = parse(z.object({
      first_name: z.string().trim().min(1).max(60), last_name: z.string().trim().min(1).max(60),
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Letters, numbers, dot, dash and underscore only'),
      email: z.string().trim().email().max(200), password: z.string().min(1).max(200),
      city: z.string().trim().max(80).optional(), state: z.string().trim().max(2).optional(),
      birth_year: z.number().int().min(1930).max(new Date().getFullYear() - 10),
    }), ctx.body);
    await passwordRule(body.password);
    const age = new Date().getFullYear() - body.birth_year;
    if (age < (s.registration.minimum_age ?? 13)) throw new HttpError(422, `Officials must be at least ${s.registration.minimum_age ?? 13} years old to register.`);
    const hash = await hashPassword(body.password);
    const result = await tx(async (db) => {
      const org = await one<any>('SELECT id FROM organizations ORDER BY id LIMIT 1', [], db);
      const role = await one<any>(`SELECT id FROM roles WHERE key = 'referee'`, [], db);
      const u = await one<any>(`INSERT INTO users (org_id, role_id, username, email, password_hash, first_name, last_name, city, state, status, is_minor, birth_year)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11) RETURNING id`,
        [org.id, role.id, body.username, body.email.toLowerCase(), hash, body.first_name, body.last_name, body.city ?? null, body.state?.toUpperCase() ?? null, age < 18, body.birth_year], db);
      const n = await one<any>(`SELECT coalesce(max(substring(referee_code from 5)::int), 10000) + 1 AS n FROM referee_profiles`, [], db);
      await db.query(`INSERT INTO referee_profiles (user_id, referee_code, grade) VALUES ($1, $2, 'grassroots')`, [u.id, `RHQ-${n.n}`]);
      const token = randomToken(24);
      await db.query(`INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at) VALUES ($1,$2,'email_verify', now() + interval '48 hours')`, [sha256(token), u.id]);
      const link = `/verify-email?token=${token}`;
      await db.query(`INSERT INTO outbox (channel, user_id, to_address, subject, body, status, provider, related) VALUES ('email',$1,$2,'Verify your RefereeHQ account',$3,'simulated','simulated','auth.verify')`,
        [u.id, body.email, `Welcome to RefereeHQ! Verify your email: ${config.publicUrl}${link}`]);
      await audit(db, ctx, { action: 'user.register', entity: 'user', entityId: u.id, summary: `New registration: ${body.username}`, actor: { id: u.id, first_name: body.first_name, last_name: body.last_name } });
      await activity(db, ctx, 'user.registered', `${body.first_name} ${body.last_name} registered as a new referee`, `/referees/${u.id}`, u.id);
      return { id: u.id, link };
    });
    return {
      ok: true,
      message: s.registration.require_email_verification ? 'Check your email to verify your account.' : 'Registration received.',
      // Email delivery is simulated unless a provider is configured; expose the link in non-production so the flow can be completed.
      devVerificationLink: config.isProd ? undefined : result.link,
    };
  });

  r.post('/api/auth/verify-email', { auth: false }, async (ctx) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), ctx.body);
    return tx(async (db) => {
      const t = await one<any>(`SELECT * FROM auth_tokens WHERE token_hash = $1 AND kind = 'email_verify' AND used_at IS NULL AND expires_at > now() FOR UPDATE`, [sha256(token)], db);
      if (!t) throw new HttpError(400, 'This verification link is invalid or has expired.');
      const s = await loadSettings();
      const status = s.registration.require_admin_approval ? 'pending' : 'active';
      await db.query(`UPDATE auth_tokens SET used_at = now() WHERE id = $1`, [t.id]);
      await db.query(`UPDATE users SET email_verified_at = now(), status = CASE WHEN status = 'pending' THEN $2 ELSE status END WHERE id = $1`, [t.user_id, status]);
      if (status === 'pending') {
        const admins = await q<any>(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key IN ('super_admin','regional_admin') AND u.status='active'`, [], db);
        await notify(db, ctx, admins.map((a) => a.id), { type: 'user.pending', title: 'New referee registration awaiting approval', link: `/people?status=pending`, email: false });
      }
      return { ok: true, approvalRequired: status === 'pending' };
    });
  });

  r.post('/api/auth/forgot-password', { auth: false }, async (ctx) => {
    const { email } = parse(z.object({ email: z.string().trim().min(3).max(200) }), ctx.body);
    if (!resetLimiter.check(`reset|${ctx.ip}`)) throw new HttpError(429, 'Too many requests. Try again later.');
    const u = await one<any>(`SELECT id, email FROM users WHERE (lower(email) = lower($1) OR lower(username) = lower($1)) AND deleted_at IS NULL`, [email]);
    let link: string | undefined;
    if (u) {
      const token = randomToken(24);
      await pool.query(`INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at) VALUES ($1,$2,'password_reset', now() + interval '1 hour')`, [sha256(token), u.id]);
      link = `/reset-password?token=${token}`;
      await pool.query(`INSERT INTO outbox (channel, user_id, to_address, subject, body, status, provider, related) VALUES ('email',$1,$2,'Reset your RefereeHQ password',$3,'simulated','simulated','auth.reset')`,
        [u.id, u.email, `Reset your password (valid for 1 hour): ${config.publicUrl}${link}`]);
    }
    // Same response whether or not the account exists (prevents account enumeration).
    return { ok: true, message: 'If an account matches, a reset link has been sent.', devResetLink: config.isProd ? undefined : link };
  });

  r.post('/api/auth/reset-password', { auth: false }, async (ctx) => {
    const body = parse(z.object({ token: z.string().min(10).max(200), password: z.string().min(1).max(200) }), ctx.body);
    await passwordRule(body.password);
    const hash = await hashPassword(body.password);
    return tx(async (db) => {
      const t = await one<any>(`SELECT * FROM auth_tokens WHERE token_hash = $1 AND kind = 'password_reset' AND used_at IS NULL AND expires_at > now() FOR UPDATE`, [sha256(body.token)], db);
      if (!t) throw new HttpError(400, 'This reset link is invalid or has expired.');
      await db.query(`UPDATE auth_tokens SET used_at = now() WHERE id = $1`, [t.id]);
      await db.query(`UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, must_change_password = false, updated_at = now() WHERE id = $1`, [t.user_id, hash]);
      await db.query(`DELETE FROM sessions WHERE user_id = $1`, [t.user_id]);
      await audit(db, ctx, { action: 'auth.password_reset', entity: 'user', entityId: t.user_id, summary: 'Password reset via emailed link', actor: { id: t.user_id } });
      disconnectUser(t.user_id);
      return { ok: true };
    });
  });

  r.post('/api/auth/change-password', async (ctx) => {
    const body = parse(z.object({ current: z.string().min(1), password: z.string().min(1).max(200) }), ctx.body);
    const u = await one<any>(`SELECT password_hash FROM users WHERE id = $1`, [ctx.me().id]);
    if (!(await verifyPassword(body.current, u.password_hash))) throw new HttpError(422, 'Current password is incorrect.');
    await passwordRule(body.password);
    await pool.query(`UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1`, [ctx.me().id, await hashPassword(body.password)]);
    await pool.query(`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, [ctx.me().id, ctx.sessionId]);
    await audit(pool, ctx, { action: 'auth.password_change', entity: 'user', entityId: ctx.me().id, summary: 'Changed password (other sessions signed out)' });
    return { ok: true };
  });

  // ---- Two-factor authentication (TOTP) ----
  r.post('/api/auth/2fa/setup', async (ctx) => {
    const secret = newTotpSecret();
    await pool.query(`UPDATE users SET totp_secret = $2, totp_enabled = false WHERE id = $1`, [ctx.me().id, secret]);
    const label = encodeURIComponent(`RefereeHQ:${ctx.me().username}`);
    return { secret, otpauth: `otpauth://totp/${label}?secret=${secret}&issuer=RefereeHQ&algorithm=SHA1&digits=6&period=30` };
  });
  r.post('/api/auth/2fa/enable', async (ctx) => {
    const { code } = parse(z.object({ code: z.string() }), ctx.body);
    const u = await one<any>(`SELECT totp_secret FROM users WHERE id = $1`, [ctx.me().id]);
    if (!u.totp_secret || !verifyTotp(u.totp_secret, code)) throw new HttpError(422, 'That code is not valid. Check your authenticator app and try again.');
    await pool.query(`UPDATE users SET totp_enabled = true WHERE id = $1`, [ctx.me().id]);
    await audit(pool, ctx, { action: 'auth.2fa_enabled', entity: 'user', entityId: ctx.me().id, summary: 'Enabled two-factor authentication' });
    return { ok: true };
  });
  r.post('/api/auth/2fa/disable', async (ctx) => {
    const { password } = parse(z.object({ password: z.string().min(1) }), ctx.body);
    const u = await one<any>(`SELECT password_hash FROM users WHERE id = $1`, [ctx.me().id]);
    if (!(await verifyPassword(password, u.password_hash))) throw new HttpError(422, 'Password is incorrect.');
    await pool.query(`UPDATE users SET totp_enabled = false, totp_secret = NULL WHERE id = $1`, [ctx.me().id]);
    await audit(pool, ctx, { action: 'auth.2fa_disabled', entity: 'user', entityId: ctx.me().id, summary: 'Disabled two-factor authentication' });
    return { ok: true };
  });

  // ---- own profile ----
  r.patch('/api/me', async (ctx) => {
    const body = parse(z.object({
      first_name: z.string().trim().min(1).max(60).optional(), last_name: z.string().trim().min(1).max(60).optional(),
      email: z.string().trim().email().max(200).optional(), phone: z.string().trim().max(30).nullable().optional(),
      city: z.string().trim().max(80).nullable().optional(), state: z.string().trim().max(2).nullable().optional(),
      timezone: z.string().max(60).optional(), avatar_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      notification_prefs: z.record(z.boolean()).optional(),
      emergency_contact: z.string().max(200).nullable().optional(), bio: z.string().max(1000).nullable().optional(),
    }), ctx.body);
    if (body.timezone) { try { new Intl.DateTimeFormat('en-US', { timeZone: body.timezone }); } catch { throw new HttpError(422, 'Unknown time zone'); } }
    const { emergency_contact, bio, ...userFields } = body;
    const sets: string[] = []; const params: unknown[] = [ctx.me().id];
    for (const [k, v] of Object.entries(userFields)) { if (v === undefined) continue; params.push(k === 'state' && typeof v === 'string' ? v.toUpperCase() : v); sets.push(`${k} = $${params.length}`); }
    await tx(async (db) => {
      if (sets.length) await db.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
      if (emergency_contact !== undefined || bio !== undefined) {
        await db.query(`UPDATE referee_profiles SET emergency_contact = coalesce($2, emergency_contact), bio = coalesce($3, bio) WHERE user_id = $1`, [ctx.me().id, emergency_contact ?? null, bio ?? null]);
      }
      await audit(db, ctx, { action: 'user.profile_update', entity: 'user', entityId: ctx.me().id, summary: 'Updated own profile', after: Object.keys(body) });
    });
    invalidatePermissions();
    return mePayload(ctx.me().id, ctx.perms, ctx.csrf);
  });

  r.get('/api/me/sessions', async (ctx) => q(`SELECT id = $2 AS current, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions WHERE user_id = $1 ORDER BY last_seen_at DESC`, [ctx.me().id, ctx.sessionId]));
  r.post('/api/me/sessions/revoke-others', async (ctx) => {
    const res = await pool.query(`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, [ctx.me().id, ctx.sessionId]);
    return { revoked: res.rowCount };
  });
}
