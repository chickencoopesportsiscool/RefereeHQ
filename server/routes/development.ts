import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, orderBy, Where, FileResponse, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool, type Db } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { loadSettings } from '../core/settings.ts';
import { ASSESSMENT_CRITERIA, GRADES } from '../domain/catalog.ts';
import { toCsv } from '../lib/formats.ts';
import { isDateStr } from '../lib/time.ts';

/** Access to one assessment: admins/viewers, the assessor, or the referee (only once submitted, never confidential notes). */
function assessmentAccess(ctx: Ctx, a: any) {
  const isAssessor = a.assessor_id === ctx.me().id;
  const isReferee = a.referee_id === ctx.me().id;
  const staff = ctx.can('assessments.view_all') || ctx.can('assessments.manage');
  if (!staff && !isAssessor && !(isReferee && ['Submitted', 'Acknowledged'].includes(a.status))) throw notFound('Assessment not found');
  if (!staff && !isAssessor) a.confidential_notes = undefined;
  return { isAssessor, isReferee, staff, canEdit: (isAssessor && ctx.can('assessments.conduct') && ['Assigned', 'Draft'].includes(a.status)) || (ctx.can('assessments.manage') && a.status !== 'Acknowledged') };
}

function resultFor(avg: number, scaleMax: number, grade?: string) {
  const pct = avg / scaleMax;
  if (pct >= 0.86 && ['regional_upgrade', 'national_upgrade'].includes(grade ?? '')) return 'Recommend Upgrade';
  if (pct >= 0.82) return 'Exceeds Expectations';
  if (pct >= 0.68) return 'Meets Expectations';
  if (pct >= 0.55) return 'Needs Improvement';
  return 'Below Standard';
}

export async function certExpiryJob(db: Db, ctx: Ctx | null) {
  const s = await loadSettings();
  const warn = Number(s.notifications.cert_expiry_warn_days ?? 60);
  const rows = await q<any>(`SELECT c.id, c.user_id, c.expiration_date, u.first_name || ' ' || u.last_name AS name FROM certifications c JOIN users u ON u.id = c.user_id
    WHERE c.is_primary AND u.deleted_at IS NULL AND u.status = 'active' AND c.manual_status IS NULL AND c.expiration_date >= current_date AND c.expiration_date < current_date + $1::int
      AND (c.expiry_notified_at IS NULL OR c.expiry_notified_at < now() - interval '7 days')`, [warn], db);
  for (const r of rows) {
    await notify(db, ctx, [r.user_id], { type: 'certification.expiring', title: 'Your certification expires soon', body: `Expires on ${r.expiration_date}. Renew to remain eligible for assignments.`, link: '/certifications' });
  }
  if (rows.length) {
    await db.query(`UPDATE certifications SET expiry_notified_at = now() WHERE id = ANY($1::int[])`, [rows.map((r) => r.id)]);
    const admins = await q<any>(`SELECT DISTINCT u.id FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.key = 'certifications.manage' AND u.status = 'active'`, [], db);
    await notify(db, ctx, admins.map((a) => a.id), { type: 'certification.expiring_summary', title: `${rows.length} certification(s) expiring within ${warn} days`, link: '/certifications?status=Expiring Soon', email: false });
  }
  return { notified: rows.length };
}

export function developmentRoutes(r: Router) {
  // ---------- assessments ----------
  r.get('/api/assessments', async (ctx) => {
    const staff = ctx.can('assessments.view_all') || ctx.can('assessments.manage');
    const w = new Where();
    const scope = ctx.query.get('scope');
    if (!staff || scope === 'mine') {
      if (ctx.can('assessments.conduct') && scope !== 'received') w.add('a.assessor_id = ?', ctx.me().id);
      else if (ctx.can('assessments.self')) w.add(`a.referee_id = ? AND a.status IN ('Submitted','Acknowledged')`, ctx.me().id);
      else throw forbidden();
    }
    if (ctx.query.get('status')) w.add('a.status = ?', ctx.query.get('status'));
    if (ctx.query.get('referee_id')) w.add('a.referee_id = ?', Number(ctx.query.get('referee_id')));
    if (ctx.query.get('assessor_id')) w.add('a.assessor_id = ?', Number(ctx.query.get('assessor_id')));
    if (ctx.query.get('result')) w.add('a.result = ?', ctx.query.get('result'));
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(ru.first_name || ' ' || ru.last_name) LIKE ? OR lower(au.first_name || ' ' || au.last_name) LIKE ?)`, `%${s}%`, `%${s}%`);
    const { page, pageSize, offset } = pageParams(ctx.query);
    const order = orderBy(ctx.query, { date: 'coalesce(a.submitted_at, a.created_at)', score: 'a.overall_score', referee: 'ru.last_name', status: 'a.status' }, 'coalesce(a.submitted_at, a.created_at) DESC');
    const from = `FROM assessments a JOIN users ru ON ru.id = a.referee_id JOIN users au ON au.id = a.assessor_id LEFT JOIN games g ON g.id = a.game_id LEFT JOIN teams ht ON ht.id = g.home_team_id LEFT JOIN teams at ON at.id = g.away_team_id
      LEFT JOIN referee_profiles rp ON rp.user_id = a.referee_id LEFT JOIN grade_levels gl ON gl.key = rp.grade`;
    const total = await val<number>(`SELECT count(*)::int ${from} ${w.sql}`, w.params);
    const rows = await q(`SELECT a.id, a.status, a.assessment_type, a.overall_score, a.result, a.submitted_at, a.created_at, a.due_date, a.follow_up_date, a.referee_id, a.assessor_id,
        ru.first_name || ' ' || ru.last_name AS referee_name, au.first_name || ' ' || au.last_name AS assessor_name, gl.name AS grade_name,
        g.id AS game_id, g.game_number, g.starts_at, ht.name || ' vs ' || at.name AS match
      ${from} ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const counts = staff ? await one(`SELECT count(*) FILTER (WHERE status = 'Assigned')::int AS assigned, count(*) FILTER (WHERE status = 'Draft')::int AS draft,
        count(*) FILTER (WHERE status IN ('Submitted','Acknowledged'))::int AS completed, round(avg(overall_score) FILTER (WHERE status IN ('Submitted','Acknowledged')), 2) AS avg_score,
        count(*) FILTER (WHERE result = 'Recommend Upgrade')::int AS upgrades FROM assessments`) : null;
    return { rows, total, page, pageSize, counts };
  });

  r.post('/api/assessments', { perm: 'assessments.manage' }, async (ctx) => {
    const b = parse(z.object({ referee_id: z.number().int(), assessor_id: z.number().int(), game_id: z.number().int().nullable().optional(),
      assessment_type: z.enum(['Formal Assessment', 'Mentoring Session', 'Upgrade Assessment', 'Fitness Review']).default('Formal Assessment'), due_date: z.string().refine(isDateStr).nullable().optional() }), ctx.body);
    return tx(async (db) => {
      const assessor = await one<any>(`SELECT u.id, r.key FROM users u JOIN roles r ON r.id = u.role_id JOIN role_permissions rp ON rp.role_id = u.role_id JOIN permissions p ON p.id = rp.permission_id
        WHERE u.id = $1 AND p.key = 'assessments.conduct' AND u.status = 'active'`, [b.assessor_id], db);
      if (!assessor) throw new HttpError(422, 'Selected assessor cannot conduct assessments.');
      if (b.assessor_id === b.referee_id) throw new HttpError(422, 'An official cannot assess themselves.');
      if (b.game_id) {
        const onGame = await one(`SELECT 1 FROM assignments WHERE game_id = $1 AND referee_id = $2 AND status NOT IN ('Declined','Removed','Canceled')`, [b.game_id, b.referee_id], db);
        if (!onGame) throw new HttpError(422, 'The referee is not assigned to the selected game.');
      }
      const a = await one<any>(`INSERT INTO assessments (referee_id, assessor_id, game_id, status, assessment_type, due_date, created_by) VALUES ($1,$2,$3,'Assigned',$4,$5,$6) RETURNING id`,
        [b.referee_id, b.assessor_id, b.game_id ?? null, b.assessment_type, b.due_date ?? null, ctx.me().id], db);
      await notify(db, ctx, [b.assessor_id], { type: 'assessment.assigned', title: 'New assessment assigned to you', body: b.assessment_type, link: `/assessments/${a.id}` });
      await audit(db, ctx, { action: 'assessment.create', entity: 'assessment', entityId: a.id, summary: `Scheduled ${b.assessment_type.toLowerCase()} for referee #${b.referee_id}` });
      dataChanged(ctx, 'assessments', a.id);
      return { __created: true, id: a.id };
    });
  });

  r.get('/api/assessments/:id', async (ctx) => {
    const a = await one<any>(`SELECT a.*, ru.first_name || ' ' || ru.last_name AS referee_name, au.first_name || ' ' || au.last_name AS assessor_name, gl.name AS grade_name, rp.grade,
        g.game_number, g.starts_at, ht.name AS home_team, at.name AS away_team, c.short_name AS competition, (SELECT position FROM assignments x WHERE x.game_id = a.game_id AND x.referee_id = a.referee_id LIMIT 1) AS position
      FROM assessments a JOIN users ru ON ru.id = a.referee_id JOIN users au ON au.id = a.assessor_id LEFT JOIN referee_profiles rp ON rp.user_id = a.referee_id LEFT JOIN grade_levels gl ON gl.key = rp.grade
      LEFT JOIN games g ON g.id = a.game_id LEFT JOIN teams ht ON ht.id = g.home_team_id LEFT JOIN teams at ON at.id = g.away_team_id LEFT JOIN competitions c ON c.id = g.competition_id WHERE a.id = $1`, [Number(ctx.params.id)]);
    if (!a) throw notFound();
    const access = assessmentAccess(ctx, a);
    const s = await loadSettings();
    return { assessment: a, access, criteria: ASSESSMENT_CRITERIA, scaleMax: s.assessments?.scale_max ?? 10 };
  });

  r.put('/api/assessments/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const s = await loadSettings();
    const max = Number(s.assessments?.scale_max ?? 10);
    const b = parse(z.object({
      scores: z.record(z.number().min(0).max(max)), strengths: z.string().max(4000).nullable().optional(), improvements: z.string().max(4000).nullable().optional(),
      recommendations: z.string().max(4000).nullable().optional(), training_recommended: z.string().max(500).nullable().optional(), confidential_notes: z.string().max(4000).nullable().optional(),
      follow_up_date: z.string().refine(isDateStr).nullable().optional(), result: z.enum(['Exceeds Expectations', 'Meets Expectations', 'Needs Improvement', 'Below Standard', 'Recommend Upgrade']).nullable().optional(),
      submit: z.boolean().default(false),
    }), ctx.body);
    return tx(async (db) => {
      const a = await one<any>(`SELECT a.*, rp.grade FROM assessments a LEFT JOIN referee_profiles rp ON rp.user_id = a.referee_id WHERE a.id = $1 FOR UPDATE OF a`, [id], db);
      if (!a) throw notFound();
      const acc = assessmentAccess(ctx, a);
      if (!acc.canEdit) throw forbidden('This assessment cannot be edited.');
      const keys = ASSESSMENT_CRITERIA.map((c) => c.key);
      const scores = Object.fromEntries(Object.entries(b.scores).filter(([k]) => keys.includes(k)));
      if (b.submit) {
        const missing = keys.filter((k) => scores[k] == null);
        if (missing.length > 2) throw new HttpError(422, `Score at least ${keys.length - 2} criteria before submitting (${missing.length} missing).`);
        if (!b.strengths?.trim() || !b.improvements?.trim()) throw new HttpError(422, 'Strengths and areas for improvement are required to submit.');
      }
      const vals = Object.values(scores);
      const overall = vals.length ? Math.round((vals.reduce((x, y) => x + y, 0) / vals.length) * 10) / 10 : null;
      const result = b.result ?? (overall != null ? resultFor(overall, max, a.grade) : null);
      const status = b.submit ? 'Submitted' : 'Draft';
      await db.query(`UPDATE assessments SET scores = $2, overall_score = $3, result = $4, strengths = $5, improvements = $6, recommendations = $7, training_recommended = $8, confidential_notes = $9,
          follow_up_date = $10, status = $11, submitted_at = CASE WHEN $11 = 'Submitted' THEN now() ELSE submitted_at END, updated_at = now() WHERE id = $1`,
      [id, scores, overall, result, b.strengths ?? null, b.improvements ?? null, b.recommendations ?? null, b.training_recommended ?? null, b.confidential_notes ?? null, b.follow_up_date ?? null, status]);
      if (b.submit) {
        await notify(db, ctx, [a.referee_id], { type: 'assessment.submitted', title: 'A new assessment is available', body: `Overall: ${overall}/${max} — ${result}`, link: `/assessments/${id}` });
        await audit(db, ctx, { action: 'assessment.submit', entity: 'assessment', entityId: id, summary: `Submitted assessment for referee #${a.referee_id} (${overall}/${max})` });
        await activity(db, ctx, 'assessment.submitted', `${ctx.me().first_name} ${ctx.me().last_name} submitted a referee assessment`, `/assessments/${id}`);
      }
      dataChanged(ctx, 'assessments', id);
      return { ok: true, overall, result, status };
    });
  });

  r.post('/api/assessments/:id/acknowledge', async (ctx) => {
    const id = Number(ctx.params.id);
    const res = await pool.query(`UPDATE assessments SET status = 'Acknowledged', updated_at = now() WHERE id = $1 AND referee_id = $2 AND status = 'Submitted'`, [id, ctx.me().id]);
    if (!res.rowCount) throw new HttpError(409, 'Only your submitted assessments can be acknowledged.');
    return { ok: true };
  });

  r.get('/api/development/:refereeId', async (ctx) => {
    const rid = Number(ctx.params.refereeId);
    const self = rid === ctx.me().id;
    if (!self && !ctx.can('assessments.view_all') && !ctx.can('assessments.manage')) throw forbidden();
    const person = await one<any>(`SELECT u.id, u.first_name || ' ' || u.last_name AS name, rp.grade, gl.name AS grade_name, rp.years_experience, rp.referee_code
      FROM users u LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN grade_levels gl ON gl.key = rp.grade WHERE u.id = $1`, [rid]);
    if (!person) throw notFound();
    const history = await q<any>(`SELECT a.id, a.assessment_type, a.overall_score, a.result, a.scores, a.submitted_at, a.strengths, a.improvements, a.recommendations, a.training_recommended, a.follow_up_date,
        ${self ? '' : 'a.confidential_notes,'} au.first_name || ' ' || au.last_name AS assessor_name, g.game_number, c.short_name AS competition
      FROM assessments a JOIN users au ON au.id = a.assessor_id LEFT JOIN games g ON g.id = a.game_id LEFT JOIN competitions c ON c.id = g.competition_id
      WHERE a.referee_id = $1 AND a.status IN ('Submitted','Acknowledged') ORDER BY a.submitted_at`, [rid]);
    const byCriterion = ASSESSMENT_CRITERIA.map((c) => {
      const vals = history.map((h) => h.scores?.[c.key]).filter((v) => typeof v === 'number');
      const recent = vals.slice(-3);
      return { key: c.key, label: c.label, avg: vals.length ? Math.round((vals.reduce((x: number, y: number) => x + y, 0) / vals.length) * 10) / 10 : null,
        recent: recent.length ? Math.round((recent.reduce((x: number, y: number) => x + y, 0) / recent.length) * 10) / 10 : null };
    });
    const upcoming = await q(`SELECT a.id, a.status, a.assessment_type, a.due_date, g.starts_at, g.game_number FROM assessments a LEFT JOIN games g ON g.id = a.game_id WHERE a.referee_id = $1 AND a.status IN ('Assigned','Draft') ORDER BY g.starts_at`, [rid]);
    const certHistory = await q(`SELECT classification, gl.name, issue_date, expiration_date, is_primary FROM certifications c JOIN grade_levels gl ON gl.key = c.classification WHERE user_id = $1 ORDER BY issue_date`, [rid]);
    const workload = await q(`SELECT a.position, count(*)::int AS n FROM assignments a WHERE a.referee_id = $1 AND a.status = 'Completed' GROUP BY 1 ORDER BY 2 DESC`, [rid]);
    const levels = await q(`SELECT c.level, count(*)::int AS n FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id WHERE a.referee_id = $1 AND a.status = 'Completed' GROUP BY 1 ORDER BY 2 DESC`, [rid]);
    const nextGrade = GRADES.find((g) => g.rank === (GRADES.find((x) => x.key === person.grade)?.rank ?? 0) + 1 && !['emeritus'].includes(g.key));
    return { person, history, byCriterion, upcoming, certHistory, workload, levels, nextGrade, followUps: history.filter((h) => h.follow_up_date).map((h) => ({ id: h.id, date: h.follow_up_date, training: h.training_recommended })) };
  });

  // ---------- certifications ----------
  const certSelect = `c.*, cert_status(c.manual_status, c.expiration_date, current_date, $1::int) AS status, gl.name AS classification_name, gl.color AS classification_color,
    u.first_name || ' ' || u.last_name AS person_name, u.status AS account_status, u.city, u.state, rp.referee_code`;
  const certFrom = `FROM certifications c JOIN users u ON u.id = c.user_id JOIN grade_levels gl ON gl.key = c.classification LEFT JOIN referee_profiles rp ON rp.user_id = u.id`;

  r.get('/api/certifications', async (ctx) => {
    const all = ctx.can('certifications.view_all');
    if (!all && !ctx.can('certifications.self')) throw forbidden();
    const s = await loadSettings();
    const warn = Number(s.notifications.cert_expiry_warn_days ?? 60);
    const w = new Where([warn]);
    w.parts.push('$1::int >= 0');
    w.add('u.deleted_at IS NULL');
    if (!all) w.add('c.user_id = ?', ctx.me().id);
    if (ctx.query.get('primary') !== '0') w.add('c.is_primary');
    if (ctx.query.get('status')) w.add('cert_status(c.manual_status, c.expiration_date, current_date, $1::int) = ?', ctx.query.get('status'));
    if (ctx.query.get('classification')) w.add('c.classification = ?', ctx.query.get('classification'));
    if (ctx.query.get('verification')) w.add('c.verification_status = ?', ctx.query.get('verification'));
    if (ctx.query.get('background')) w.add('c.background_status = ?', ctx.query.get('background'));
    if (ctx.query.get('safeguarding')) w.add('c.safeguarding_status = ?', ctx.query.get('safeguarding'));
    if (ctx.query.get('user_id')) w.add('c.user_id = ?', Number(ctx.query.get('user_id')));
    const sq = ctx.query.get('q')?.trim().toLowerCase();
    if (sq) w.add(`(lower(u.first_name || ' ' || u.last_name) LIKE ? OR lower(c.cert_number) LIKE ?)`, `%${sq}%`, `%${sq}%`);
    const { page, pageSize, offset } = pageParams(ctx.query);
    const order = orderBy(ctx.query, { expiration_date: 'c.expiration_date', name: 'u.last_name', classification: 'gl.rank', status: 'status' }, 'c.expiration_date');
    const total = await val<number>(`SELECT count(*)::int ${certFrom} ${w.sql}`, w.params);
    const rows = await q(`SELECT ${certSelect} ${certFrom} ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const summary = all ? await q(`SELECT cert_status(c.manual_status, c.expiration_date, current_date, $1::int) AS status, count(*)::int AS n ${certFrom} WHERE c.is_primary AND u.deleted_at IS NULL GROUP BY 1`, [warn]) : [];
    return { rows, total, page, pageSize, summary, warnDays: warn, note: 'Seeded certifications are simulated demonstration records and have not been verified with any governing body.' };
  });
  r.get('/api/certifications/export.csv', { perm: 'certifications.view_all' }, async () => {
    const rows = await q(`SELECT u.first_name || ' ' || u.last_name AS name, rp.referee_code, gl.name AS classification, c.cert_number, c.issuing_org, c.issue_date, c.expiration_date,
        cert_status(c.manual_status, c.expiration_date) AS status, c.background_status, c.safeguarding_status, c.fitness_status, c.verification_status
      ${certFrom} WHERE c.is_primary AND u.deleted_at IS NULL ORDER BY c.expiration_date`);
    return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', 'refereehq-certifications.csv');
  });

  const certSchema = z.object({
    user_id: z.number().int(), classification: z.string(), cert_number: z.string().trim().min(3).max(60), issuing_org: z.string().trim().min(2).max(120),
    issue_date: z.string().refine(isDateStr), expiration_date: z.string().refine(isDateStr), registration_year: z.number().int().min(2000).max(2100),
    training_complete: z.boolean().default(false), fitness_status: z.enum(['passed', 'failed', 'pending', 'not_required']).default('not_required'),
    background_status: z.enum(['cleared', 'pending', 'expired', 'not_required']).default('pending'), safeguarding_status: z.enum(['complete', 'pending', 'expired', 'not_required']).default('pending'),
    upgrade_eligible: z.boolean().default(false), manual_status: z.enum(['Pending Verification', 'Suspended', 'Inactive']).nullable().optional(), is_primary: z.boolean().default(true), notes: z.string().max(2000).nullable().optional(),
  }).refine((c) => c.expiration_date > c.issue_date, { message: 'Expiration must be after issue date', path: ['expiration_date'] });

  r.post('/api/certifications', { perm: 'certifications.manage' }, async (ctx) => {
    const b = parse(certSchema, ctx.body);
    if (!GRADES.some((g) => g.key === b.classification)) throw new HttpError(422, 'Unknown classification');
    return tx(async (db) => {
      if (b.is_primary) await db.query(`UPDATE certifications SET is_primary = false WHERE user_id = $1`, [b.user_id]);
      const c = await one<any>(`INSERT INTO certifications (user_id, classification, cert_number, issuing_org, issue_date, expiration_date, registration_year, training_complete, fitness_status, background_status,
          safeguarding_status, upgrade_eligible, verification_status, manual_status, is_primary, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'unverified',$13,$14,$15) RETURNING id`,
      [b.user_id, b.classification, b.cert_number, b.issuing_org, b.issue_date, b.expiration_date, b.registration_year, b.training_complete, b.fitness_status, b.background_status, b.safeguarding_status, b.upgrade_eligible, b.manual_status ?? null, b.is_primary, b.notes ?? null], db);
      if (b.is_primary) await db.query(`UPDATE referee_profiles SET grade = $2 WHERE user_id = $1`, [b.user_id, b.classification]);
      await audit(db, ctx, { action: 'certification.create', entity: 'certification', entityId: c.id, summary: `Added certification ${b.cert_number} for user #${b.user_id}`, after: b });
      await activity(db, ctx, 'certification.updated', `Certification added for user #${b.user_id}`, `/referees/${b.user_id}`);
      dataChanged(ctx, 'certifications', c.id);
      return { __created: true, id: c.id };
    });
  });
  r.patch('/api/certifications/:id', { perm: 'certifications.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(certSchema.innerType().partial().omit({ user_id: true }).extend({ reason: z.string().max(500).optional() }), ctx.body);
    return tx(async (db) => {
      const before = await one<any>(`SELECT * FROM certifications WHERE id = $1 FOR UPDATE`, [id], db);
      if (!before) throw notFound();
      const { reason, ...fields } = b;
      if (fields.expiration_date && fields.expiration_date <= (fields.issue_date ?? before.issue_date)) throw new HttpError(422, 'Expiration must be after issue date');
      const sets: string[] = []; const params: unknown[] = [id];
      for (const [k, v] of Object.entries(fields)) { if (v === undefined) continue; params.push(v); sets.push(`${k} = $${params.length}`); }
      if (sets.length) await db.query(`UPDATE certifications SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
      if (fields.classification && before.is_primary) await db.query(`UPDATE referee_profiles SET grade = $2 WHERE user_id = $1`, [before.user_id, fields.classification]);
      const changed = Object.keys(fields).filter((k) => JSON.stringify(before[k]) !== JSON.stringify((fields as any)[k]));
      await audit(db, ctx, { action: 'certification.update', entity: 'certification', entityId: id, summary: `Updated certification ${before.cert_number}`, before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, (fields as any)[k]])), reason });
      await activity(db, ctx, 'certification.updated', `Certification updated for user #${before.user_id}`, `/referees/${before.user_id}`);
      if (fields.manual_status === 'Suspended') await notify(db, ctx, [before.user_id], { type: 'certification.suspended', title: 'Your certification was suspended', body: reason, link: '/certifications', urgent: true });
      dataChanged(ctx, 'certifications', id);
      return { ok: true };
    });
  });
  r.post('/api/certifications/:id/verify', { perm: 'certifications.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(z.object({ status: z.enum(['verified', 'rejected', 'pending', 'unverified']), note: z.string().max(500).optional() }), ctx.body);
    return tx(async (db) => {
      const c = await one<any>(`SELECT * FROM certifications WHERE id = $1 FOR UPDATE`, [id], db);
      if (!c) throw notFound();
      if (b.status === 'verified' && c.verification_status === 'simulated') throw new HttpError(422, 'Simulated demonstration certifications cannot be marked as verified.');
      await db.query(`UPDATE certifications SET verification_status = $2, manual_status = CASE WHEN $2 = 'verified' AND manual_status = 'Pending Verification' THEN NULL ELSE manual_status END, updated_at = now() WHERE id = $1`, [id, b.status]);
      await audit(db, ctx, { action: 'certification.verify', entity: 'certification', entityId: id, summary: `Verification status ${c.verification_status} → ${b.status}`, reason: b.note });
      return { ok: true };
    });
  });
  r.post('/api/certifications/notify-expiring', { perm: 'certifications.manage' }, async (ctx) => {
    const out = await tx((db) => certExpiryJob(db, ctx));
    await audit(pool, ctx, { action: 'certification.expiry_notices', entity: 'certification', summary: `Sent ${out.notified} expiration notice(s)` });
    return out;
  });
}
