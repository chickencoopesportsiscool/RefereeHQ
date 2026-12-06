import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, orderBy, Where } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { GRADES, POSITIONS, POSITION_LABELS, GAME_STATUSES, AGE_GROUPS, ASSESSMENT_CRITERIA, PAYMENT_STATUSES, ASSIGNMENT_STATUSES } from '../domain/catalog.ts';
import { assertCompetitionScope } from '../domain/assignments.ts';
import { GAME_LIST_SELECT, GAME_JOINS } from './dashboard.ts';
import { estimateTravelMinutes, haversineMiles } from '../lib/formats.ts';
import { isDateStr } from '../lib/time.ts';

const LEVELS = ['recreational', 'competitive', 'elite_youth', 'high_school', 'collegiate', 'adult', 'professional', 'showcase'] as const;
const compSchema = z.object({
  name: z.string().trim().min(3).max(120), short_name: z.string().trim().min(2).max(20), category: z.string().trim().min(2).max(80),
  level: z.enum(LEVELS), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563eb'), icon: z.string().max(30).default('trophy'),
  description: z.string().max(2000).nullable().optional(), season_id: z.number().int().nullable().optional(),
  admin_user_id: z.number().int().nullable().optional(), assignor_user_id: z.number().int().nullable().optional(),
  match_rules: z.string().max(4000).nullable().optional(), scheduling_rules: z.string().max(4000).nullable().optional(),
  default_duration_min: z.number().int().min(10).max(240).default(90), default_halftime_min: z.number().int().min(0).max(60).default(15),
  min_referee_age: z.number().int().min(0).max(80).default(0), requires_background: z.boolean().default(false),
  requires_safeguarding: z.boolean().default(false), requires_fitness: z.boolean().default(false),
  status: z.enum(['active', 'inactive', 'archived']).default('active'),
});
const posSchema = z.array(z.object({ position: z.enum(POSITIONS), required: z.boolean(), min_grade_rank: z.number().int().min(1).max(8), fee_cents: z.number().int().min(0).max(1_000_000) })).max(9);

export function catalogRoutes(r: Router) {
  r.get('/api/meta', async (ctx) => {
    const [competitions, venues, fields, tournaments, teams, seasons, staff] = await Promise.all([
      q(`SELECT id, name, short_name, color, level, category, status FROM competitions ORDER BY name`),
      q(`SELECT id, name, city, lat, lng FROM venues WHERE status = 'active' ORDER BY name`),
      q(`SELECT id, venue_id, name, number FROM fields WHERE status = 'active' ORDER BY venue_id, number`),
      q(`SELECT id, name, competition_id, start_date, end_date, status FROM tournaments ORDER BY start_date DESC`),
      q(`SELECT id, name, club_name, age_group, gender FROM teams WHERE status = 'active' ORDER BY name`),
      q(`SELECT id, name FROM seasons ORDER BY start_date DESC`),
      ctx.can('games.view') || ctx.can('users.view') ? q(`SELECT u.id, u.first_name || ' ' || u.last_name AS name, r.key AS role FROM users u JOIN roles r ON r.id = u.role_id
          WHERE r.key IN ('super_admin','regional_admin','assignor','league_admin','mentor') AND u.status = 'active' AND u.deleted_at IS NULL ORDER BY u.last_name`) : Promise.resolve([]),
    ]);
    const rounds = await q(`SELECT id, tournament_id, name, stage FROM tournament_rounds ORDER BY tournament_id, sort_order`);
    const divisions = await q(`SELECT id, competition_id, name, age_group, gender FROM divisions ORDER BY competition_id, name`);
    return {
      competitions, venues, fields, tournaments, rounds, divisions, teams, seasons, staff,
      grades: GRADES, positions: POSITIONS.map((p) => ({ key: p, label: POSITION_LABELS[p] })), gameStatuses: GAME_STATUSES, ageGroups: AGE_GROUPS,
      criteria: ASSESSMENT_CRITERIA, paymentStatuses: PAYMENT_STATUSES, assignmentStatuses: ASSIGNMENT_STATUSES, levels: LEVELS,
    };
  });

  // ---------- competitions ----------
  r.get('/api/competitions', { perm: 'competitions.view' }, async (ctx) => {
    const w = new Where();
    if (ctx.query.get('status')) w.add('c.status = ?', ctx.query.get('status'));
    if (ctx.query.get('level')) w.add('c.level = ?', ctx.query.get('level'));
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(c.name) LIKE ? OR lower(c.category) LIKE ? OR lower(c.short_name) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
    return q(`SELECT c.*, s.name AS season, adm.first_name || ' ' || adm.last_name AS admin_name, asg.first_name || ' ' || asg.last_name AS assignor_name,
        (SELECT count(*) FROM competition_teams ct WHERE ct.competition_id = c.id)::int AS teams,
        (SELECT count(*) FROM games g WHERE g.competition_id = c.id AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed','Completed') AND g.archived_at IS NULL)::int AS active_matches,
        (SELECT count(*) FROM games g WHERE g.competition_id = c.id)::int AS total_matches,
        (SELECT round(100.0 * count(*) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Pending','Accepted')) / nullif(count(*),0), 1)
           FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.competition_id = c.id AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed') AND a.status <> 'Canceled' AND g.archived_at IS NULL) AS coverage_pct,
        (SELECT string_agg(cp.position, ' · ' ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], cp.position)) FROM competition_positions cp WHERE cp.competition_id = c.id AND cp.required) AS required_positions
      FROM competitions c LEFT JOIN seasons s ON s.id = c.season_id LEFT JOIN users adm ON adm.id = c.admin_user_id LEFT JOIN users asg ON asg.id = c.assignor_user_id
      ${w.sql} ORDER BY c.status, c.name`, w.params);
  });

  r.get('/api/competitions/:id', { perm: 'competitions.view' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const c = await one<any>(`SELECT c.*, s.name AS season, adm.first_name || ' ' || adm.last_name AS admin_name, asg.first_name || ' ' || asg.last_name AS assignor_name
      FROM competitions c LEFT JOIN seasons s ON s.id = c.season_id LEFT JOIN users adm ON adm.id = c.admin_user_id LEFT JOIN users asg ON asg.id = c.assignor_user_id WHERE c.id = $1`, [id]);
    if (!c) throw notFound('Competition not found');
    const positions = await q(`SELECT p.position, p.required, p.min_grade_rank, coalesce(f.fee_cents, d.fee_cents, 0) AS fee_cents
      FROM competition_positions p LEFT JOIN fee_schedules f ON f.competition_id = p.competition_id AND f.position = p.position LEFT JOIN fee_schedules d ON d.competition_id IS NULL AND d.position = p.position
      WHERE p.competition_id = $1 ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], p.position)`, [id]);
    const divisions = await q(`SELECT d.*, (SELECT count(*) FROM games g WHERE g.division_id = d.id)::int AS games FROM divisions d WHERE competition_id = $1 ORDER BY age_group, gender`, [id]);
    const teams = await q(`SELECT t.id, t.name, t.club_name, t.age_group, t.gender, t.city FROM teams t JOIN competition_teams ct ON ct.team_id = t.id WHERE ct.competition_id = $1 ORDER BY t.name`, [id]);
    const stats = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'Completed')::int AS completed,
        count(*) FILTER (WHERE starts_at > now() AND status NOT IN ('Canceled','Postponed'))::int AS upcoming, count(*) FILTER (WHERE status IN ('Canceled','Abandoned'))::int AS canceled
      FROM games WHERE competition_id = $1 AND archived_at IS NULL`, [id]);
    const upcoming = await q(`SELECT ${GAME_LIST_SELECT} ${GAME_JOINS} WHERE g.competition_id = $1 AND g.starts_at > now() AND g.archived_at IS NULL ORDER BY g.starts_at LIMIT 15`, [id]);
    const costs = ctx.can('payments.view_all') ? await one(`SELECT coalesce(sum(p.amount_cents),0)::bigint AS total_cents, coalesce(sum(p.amount_cents) FILTER (WHERE p.status = 'Paid'),0)::bigint AS paid_cents
      FROM payments p JOIN games g ON g.id = p.game_id WHERE g.competition_id = $1 AND p.status <> 'Canceled'`, [id]) : null;
    const tournaments = await q(`SELECT id, name, start_date, end_date, status FROM tournaments WHERE competition_id = $1 ORDER BY start_date DESC`, [id]);
    return { competition: c, positions, divisions, teams, stats, upcoming, costs, tournaments };
  });

  r.post('/api/competitions', { perm: 'competitions.manage' }, async (ctx) => {
    if (!['super_admin', 'regional_admin', 'league_admin', 'assignor'].includes(ctx.me().role)) throw forbidden();
    const b = parse(compSchema.extend({ positions: posSchema.optional() }), ctx.body);
    return tx(async (db) => {
      const c = await one<any>(`INSERT INTO competitions (org_id, season_id, name, short_name, category, level, color, icon, description, admin_user_id, assignor_user_id, match_rules, scheduling_rules,
          default_duration_min, default_halftime_min, min_referee_age, requires_background, requires_safeguarding, requires_fitness, status, is_simulated)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,false) RETURNING id`,
        [ctx.me().org_id, b.season_id ?? null, b.name, b.short_name, b.category, b.level, b.color, b.icon, b.description ?? null,
          b.admin_user_id ?? (ctx.me().role === 'league_admin' ? ctx.me().id : null), b.assignor_user_id ?? (ctx.me().role === 'assignor' ? ctx.me().id : null),
          b.match_rules ?? null, b.scheduling_rules ?? null, b.default_duration_min, b.default_halftime_min, b.min_referee_age, b.requires_background, b.requires_safeguarding, b.requires_fitness, b.status], db);
      const positions = b.positions?.length ? b.positions : [{ position: 'REF', required: true, min_grade_rank: 1, fee_cents: 6500 }, { position: 'AR1', required: true, min_grade_rank: 1, fee_cents: 4500 }, { position: 'AR2', required: true, min_grade_rank: 1, fee_cents: 4500 }];
      for (const p of positions) {
        await db.query(`INSERT INTO competition_positions (competition_id, position, required, min_grade_rank) VALUES ($1,$2,$3,$4)`, [c.id, p.position, p.required, p.min_grade_rank]);
        await db.query(`INSERT INTO fee_schedules (competition_id, position, fee_cents) VALUES ($1,$2,$3)`, [c.id, p.position, p.fee_cents]);
      }
      await audit(db, ctx, { action: 'competition.create', entity: 'competition', entityId: c.id, summary: `Created competition ${b.name}`, after: b });
      dataChanged(ctx, 'competitions', c.id);
      return { __created: true, id: c.id };
    });
  });

  r.patch('/api/competitions/:id', { perm: 'competitions.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCompetitionScope(ctx, id, pool);
    const b = parse(compSchema.partial(), ctx.body);
    return tx(async (db) => {
      const before = await one<any>(`SELECT * FROM competitions WHERE id = $1 FOR UPDATE`, [id], db);
      const sets: string[] = []; const params: unknown[] = [id];
      for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v); sets.push(`${k} = $${params.length}`); }
      if (sets.length) await db.query(`UPDATE competitions SET ${sets.join(', ')} WHERE id = $1`, params);
      const changed = Object.fromEntries(Object.keys(b).filter((k) => JSON.stringify(before[k]) !== JSON.stringify((b as any)[k])).map((k) => [k, [before[k], (b as any)[k]]]));
      await audit(db, ctx, { action: 'competition.update', entity: 'competition', entityId: id, summary: `Updated competition ${before.name}`,
        before: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, (v as any)[0]])), after: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, (v as any)[1]])) });
      dataChanged(ctx, 'competitions', id);
      return { ok: true };
    });
  });

  r.put('/api/competitions/:id/positions', { perm: 'competitions.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCompetitionScope(ctx, id, pool);
    const { positions, reason } = parse(z.object({ positions: posSchema.min(1), reason: z.string().max(500).optional() }), ctx.body);
    if (!positions.some((p) => p.position === 'REF' && p.required)) throw new HttpError(422, 'A required center referee (REF) position is mandatory.');
    return tx(async (db) => {
      const before = await q(`SELECT p.position, p.required, p.min_grade_rank, f.fee_cents FROM competition_positions p LEFT JOIN fee_schedules f ON f.competition_id = p.competition_id AND f.position = p.position WHERE p.competition_id = $1`, [id], db);
      await db.query(`DELETE FROM competition_positions WHERE competition_id = $1`, [id]);
      await db.query(`DELETE FROM fee_schedules WHERE competition_id = $1`, [id]);
      for (const p of positions) {
        await db.query(`INSERT INTO competition_positions (competition_id, position, required, min_grade_rank) VALUES ($1,$2,$3,$4)`, [id, p.position, p.required, p.min_grade_rank]);
        await db.query(`INSERT INTO fee_schedules (competition_id, position, fee_cents) VALUES ($1,$2,$3)`, [id, p.position, p.fee_cents]);
      }
      // Update fees on future, still-unpaid slots for this competition
      for (const p of positions) {
        await db.query(`UPDATE assignments a SET fee_cents = $3 FROM games g WHERE g.id = a.game_id AND g.competition_id = $1 AND a.position = $2 AND g.starts_at > now() AND a.status IN ('Unassigned','Draft')`, [id, p.position, p.fee_cents]);
      }
      await audit(db, ctx, { action: 'competition.requirements', entity: 'competition', entityId: id, summary: 'Updated required positions, certification minimums and fee structure', before, after: positions, reason });
      dataChanged(ctx, 'competitions', id);
      return { ok: true };
    });
  });

  r.post('/api/competitions/:id/divisions', { perm: 'competitions.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCompetitionScope(ctx, id, pool);
    const b = parse(z.object({ name: z.string().trim().min(2).max(80), age_group: z.string().min(1).max(40), gender: z.enum(['Boys', 'Girls', 'Men', 'Women', 'Coed']) }), ctx.body);
    const row = await one(`INSERT INTO divisions (competition_id, name, age_group, gender) VALUES ($1,$2,$3,$4) RETURNING *`, [id, b.name, b.age_group, b.gender]);
    await audit(pool, ctx, { action: 'competition.division_add', entity: 'competition', entityId: id, summary: `Added division ${b.name}` });
    return row;
  });
  r.del('/api/divisions/:id', { perm: 'competitions.manage' }, async (ctx) => {
    const d = await one<any>(`SELECT * FROM divisions WHERE id = $1`, [Number(ctx.params.id)]);
    if (!d) throw notFound();
    await assertCompetitionScope(ctx, d.competition_id, pool);
    const used = await val<number>(`SELECT count(*)::int FROM games WHERE division_id = $1`, [d.id]);
    if (used) throw new HttpError(409, `Division is used by ${used} game(s).`);
    await pool.query(`DELETE FROM divisions WHERE id = $1`, [d.id]);
    return { ok: true };
  });
  r.post('/api/competitions/:id/teams', { perm: 'competitions.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    await assertCompetitionScope(ctx, id, pool);
    const { team_ids, remove } = parse(z.object({ team_ids: z.array(z.number().int()).min(1).max(500), remove: z.boolean().optional() }), ctx.body);
    if (remove) await pool.query(`DELETE FROM competition_teams WHERE competition_id = $1 AND team_id = ANY($2::int[])`, [id, team_ids]);
    else for (const t of team_ids) await pool.query(`INSERT INTO competition_teams (competition_id, team_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, t]);
    await audit(pool, ctx, { action: 'competition.teams', entity: 'competition', entityId: id, summary: `${remove ? 'Removed' : 'Added'} ${team_ids.length} team(s)` });
    return { ok: true };
  });

  r.get('/api/fees/defaults', async () => q(`SELECT position, fee_cents FROM fee_schedules WHERE competition_id IS NULL ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], position)`));
  r.put('/api/fees/defaults', { perm: 'settings.manage' }, async (ctx) => {
    const { fees } = parse(z.object({ fees: z.array(z.object({ position: z.enum(POSITIONS), fee_cents: z.number().int().min(0).max(1_000_000) })) }), ctx.body);
    await tx(async (db) => {
      const before = await q(`SELECT position, fee_cents FROM fee_schedules WHERE competition_id IS NULL`, [], db);
      for (const f of fees) await db.query(`INSERT INTO fee_schedules (competition_id, position, fee_cents) VALUES (NULL,$1,$2) ON CONFLICT ((coalesce(competition_id, 0)), position) DO UPDATE SET fee_cents = EXCLUDED.fee_cents, updated_at = now()`, [f.position, f.fee_cents]);
      await audit(db, ctx, { action: 'settings.fees', entity: 'fee_schedule', summary: 'Updated default match fees', before, after: fees });
    });
    return { ok: true };
  });

  // ---------- tournaments ----------
  const tournSchema = z.object({
    name: z.string().trim().min(3).max(120), competition_id: z.number().int().nullable().optional(), format: z.string().max(60).default('Group + Knockout'),
    start_date: z.string().refine(isDateStr), end_date: z.string().refine(isDateStr), status: z.enum(['upcoming', 'in_progress', 'completed', 'canceled']).default('upcoming'),
    director_name: z.string().max(120).nullable().optional(), description: z.string().max(4000).nullable().optional(), bonus_cents: z.number().int().min(0).max(100000).default(0),
    age_divisions: z.array(z.string().max(40)).max(20).default([]), rounds: z.array(z.object({ name: z.string().min(1).max(60), stage: z.enum(['group', 'round_robin', 'knockout', 'quarterfinal', 'semifinal', 'final', 'consolation', 'showcase']) })).optional(),
  }).refine((t) => t.end_date >= t.start_date, { message: 'End date must be on or after start date', path: ['end_date'] });

  r.get('/api/tournaments', { perm: 'tournaments.view' }, async () => q(`SELECT t.*, c.name AS competition_name, c.short_name AS competition, c.color,
      (SELECT count(*) FROM games g WHERE g.tournament_id = t.id AND g.archived_at IS NULL)::int AS games,
      (SELECT count(*) FROM games g WHERE g.tournament_id = t.id AND g.status = 'Completed')::int AS completed,
      (SELECT count(DISTINCT g.venue_id) FROM games g WHERE g.tournament_id = t.id)::int AS venues,
      (SELECT round(100.0 * count(*) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Pending','Accepted','Completed')) / nullif(count(*),0), 1)
         FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.tournament_id = t.id AND a.status <> 'Canceled') AS coverage_pct
    FROM tournaments t LEFT JOIN competitions c ON c.id = t.competition_id ORDER BY (t.status = 'completed'), t.start_date`));

  r.get('/api/tournaments/:id', { perm: 'tournaments.view' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const t = await one<any>(`SELECT t.*, c.name AS competition_name, c.short_name AS competition, c.color FROM tournaments t LEFT JOIN competitions c ON c.id = t.competition_id WHERE t.id = $1`, [id]);
    if (!t) throw notFound();
    const stats = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE g.status = 'Completed')::int AS completed,
        count(*) FILTER (WHERE g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed'))::int AS upcoming,
        count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM assignments a WHERE a.game_id = g.id AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled'))::int AS fully_assigned,
        (SELECT count(*) FROM assignments a JOIN games g2 ON g2.id = a.game_id WHERE g2.tournament_id = $1 AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled' AND g2.status NOT IN ('Canceled','Completed'))::int AS unassigned_positions,
        (SELECT count(DISTINCT a.referee_id) FROM assignments a JOIN games g2 ON g2.id = a.game_id WHERE g2.tournament_id = $1 AND a.referee_id IS NOT NULL AND a.status NOT IN ('Declined','Removed','Canceled'))::int AS assigned_referees
      FROM games g WHERE g.tournament_id = $1 AND g.archived_at IS NULL`, [id]);
    const cost = ctx.can('payments.view_all') ? await one(`SELECT coalesce(sum(a.fee_cents + a.travel_cents) FILTER (WHERE a.referee_id IS NOT NULL AND a.status NOT IN ('Declined','Canceled','Removed')),0)::bigint AS crew_cents,
        (SELECT coalesce(sum(p.amount_cents),0) FROM payments p JOIN games g2 ON g2.id = p.game_id WHERE g2.tournament_id = $1 AND p.status <> 'Canceled')::bigint AS payments_cents
      FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.tournament_id = $1`, [id]) : null;
    const available = await val<number>(`SELECT count(DISTINCT u.id)::int FROM users u JOIN referee_profiles rp ON rp.user_id = u.id
      WHERE u.status = 'active' AND EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id AND av.status = 'available' AND
        ((av.kind = 'recurring' AND av.weekday IN (SELECT extract(dow FROM d)::int FROM generate_series($1::date, $2::date, interval '1 day') d)) OR (av.kind = 'date' AND av.date BETWEEN $1 AND $2)))
        AND NOT EXISTS (SELECT 1 FROM availability av WHERE av.user_id = u.id AND av.status = 'unavailable' AND av.kind = 'vacation' AND av.date <= $2 AND av.end_date >= $1)`, [t.start_date, t.end_date]);
    const rounds = await q(`SELECT * FROM tournament_rounds WHERE tournament_id = $1 ORDER BY sort_order`, [id]);
    const games = await q(`SELECT ${GAME_LIST_SELECT}, g.round_id, g.home_score, g.away_score,
        (SELECT json_agg(json_build_object('position', a.position, 'status', a.status, 'name', u.first_name || ' ' || u.last_name) ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], a.position))
           FROM assignments a LEFT JOIN users u ON u.id = a.referee_id WHERE a.game_id = g.id AND a.status <> 'Canceled') AS crew,
        (SELECT ca.id FROM championship_appointments ca WHERE ca.game_id = g.id) AS appointment_id
      ${GAME_JOINS} WHERE g.tournament_id = $1 AND g.archived_at IS NULL ORDER BY g.starts_at`, [id]);
    const announcements = await q(`SELECT a.id, a.title, a.body, a.priority, a.published_at, u.first_name || ' ' || u.last_name AS author FROM announcements a JOIN users u ON u.id = a.author_id WHERE a.tournament_id = $1 ORDER BY a.published_at DESC`, [id]);
    const appointments = await q(`SELECT ca.*, g.game_number, g.starts_at FROM championship_appointments ca JOIN games g ON g.id = ca.game_id WHERE g.tournament_id = $1 ORDER BY g.starts_at`, [id]);
    return { tournament: t, stats: { ...stats, available_referees: available }, cost, rounds, games, announcements, appointments };
  });

  r.post('/api/tournaments', { perm: 'tournaments.manage' }, async (ctx) => {
    const b = parse(tournSchema, ctx.body);
    return tx(async (db) => {
      const t = await one<any>(`INSERT INTO tournaments (org_id, competition_id, name, format, start_date, end_date, status, director_name, description, bonus_cents, age_divisions, is_simulated)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false) RETURNING id`, [ctx.me().org_id, b.competition_id ?? null, b.name, b.format, b.start_date, b.end_date, b.status, b.director_name ?? null, b.description ?? null, b.bonus_cents, b.age_divisions], db);
      const rounds = b.rounds?.length ? b.rounds : [{ name: 'Group Stage', stage: 'group' }, { name: 'Quarterfinals', stage: 'quarterfinal' }, { name: 'Semifinals', stage: 'semifinal' }, { name: 'Final', stage: 'final' }];
      for (const [i, rd] of rounds.entries()) await db.query(`INSERT INTO tournament_rounds (tournament_id, name, stage, sort_order) VALUES ($1,$2,$3,$4)`, [t.id, rd.name, rd.stage, i]);
      await audit(db, ctx, { action: 'tournament.create', entity: 'tournament', entityId: t.id, summary: `Created tournament ${b.name}`, after: b });
      dataChanged(ctx, 'tournaments', t.id);
      return { __created: true, id: t.id };
    });
  });
  r.patch('/api/tournaments/:id', { perm: 'tournaments.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(tournSchema.innerType().partial().omit({ rounds: true }), ctx.body);
    const sets: string[] = []; const params: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v); sets.push(`${k} = $${params.length}`); }
    if (sets.length) await pool.query(`UPDATE tournaments SET ${sets.join(', ')} WHERE id = $1`, params);
    await audit(pool, ctx, { action: 'tournament.update', entity: 'tournament', entityId: id, summary: 'Updated tournament', after: b });
    dataChanged(ctx, 'tournaments', id);
    return { ok: true };
  });
  r.post('/api/tournaments/:id/rounds', { perm: 'tournaments.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(z.object({ name: z.string().min(1).max(60), stage: z.enum(['group', 'round_robin', 'knockout', 'quarterfinal', 'semifinal', 'final', 'consolation', 'showcase']) }), ctx.body);
    const n = await val<number>(`SELECT coalesce(max(sort_order), -1) + 1 FROM tournament_rounds WHERE tournament_id = $1`, [id]);
    return one(`INSERT INTO tournament_rounds (tournament_id, name, stage, sort_order) VALUES ($1,$2,$3,$4) RETURNING *`, [id, b.name, b.stage, n]);
  });

  // ---------- championship appointments ----------
  r.post('/api/games/:id/appointment', { perm: 'tournaments.manage' }, async (ctx) => {
    const gameId = Number(ctx.params.id);
    const b = parse(z.object({ title: z.string().trim().min(3).max(160), notes: z.string().max(2000).nullable().optional(), announce: z.boolean().default(true) }), ctx.body);
    return tx(async (db) => {
      const g = await one<any>(`SELECT g.*, ht.name AS home, at.name AS away FROM games g JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id WHERE g.id = $1`, [gameId], db);
      if (!g) throw notFound();
      const crew = await q<any>(`SELECT referee_id FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND status IN ('Pending','Accepted','Completed','Draft')`, [gameId], db);
      if (!crew.some(Boolean)) throw new HttpError(422, 'Assign a crew before publishing a championship appointment.');
      const row = await one<any>(`INSERT INTO championship_appointments (game_id, title, notes, published_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (game_id) DO UPDATE SET title = EXCLUDED.title, notes = EXCLUDED.notes, published_by = EXCLUDED.published_by, published_at = now() RETURNING *`, [gameId, b.title, b.notes ?? null, ctx.me().id], db);
      await notify(db, ctx, crew.map((c) => c.referee_id), { type: 'appointment.published', title: `Championship appointment: ${b.title}`, body: `${g.home} vs ${g.away}`, link: `/appointments/${gameId}` });
      if (b.announce && g.tournament_id) {
        await db.query(`INSERT INTO announcements (org_id, title, body, audience, tournament_id, priority, author_id) VALUES ($1,$2,$3,'tournament',$4,'high',$5)`,
          [ctx.me().org_id, `Appointments: ${b.title}`, `The officiating crew for ${g.home} vs ${g.away} has been appointed. View the appointment sheet in RefereeHQ.`, g.tournament_id, ctx.me().id]);
      }
      await audit(db, ctx, { action: 'appointment.publish', entity: 'game', entityId: gameId, summary: `Published championship appointment "${b.title}"` });
      await activity(db, ctx, 'appointment.published', `Championship appointment published: ${b.title}`, `/appointments/${gameId}`);
      return row;
    });
  });
  r.get('/api/appointments/:gameId', async (ctx) => {
    const gameId = Number(ctx.params.gameId);
    const appt = await one<any>(`SELECT ca.*, u.first_name || ' ' || u.last_name AS published_by_name FROM championship_appointments ca JOIN users u ON u.id = ca.published_by WHERE ca.game_id = $1`, [gameId]);
    if (!appt) throw notFound('No appointment has been published for this match.');
    const g = await one<any>(`SELECT g.game_number, g.starts_at, g.age_group, g.gender, c.name AS competition, c.is_simulated, t.name AS tournament, tr.name AS round,
        ht.name AS home_team, at.name AS away_team, v.name AS venue, v.address, v.city, v.state, f.name AS field
      FROM games g JOIN competitions c ON c.id = g.competition_id LEFT JOIN tournaments t ON t.id = g.tournament_id LEFT JOIN tournament_rounds tr ON tr.id = g.round_id
      JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id JOIN venues v ON v.id = g.venue_id LEFT JOIN fields f ON f.id = g.field_id WHERE g.id = $1`, [gameId]);
    const crew = await q(`SELECT a.position, u.first_name || ' ' || u.last_name AS name, gl.name AS classification, u.state AS association_state, a.status
      FROM assignments a JOIN users u ON u.id = a.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN grade_levels gl ON gl.key = rp.grade
      WHERE a.game_id = $1 AND a.status IN ('Draft','Pending','Accepted','Completed') ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], a.position)`, [gameId]);
    return { appointment: appt, game: g, crew };
  });

  // ---------- teams ----------
  const teamSchema = z.object({
    name: z.string().trim().min(2).max(120), club_name: z.string().trim().min(2).max(120), age_group: z.string().min(1).max(40), gender: z.enum(['Boys', 'Girls', 'Men', 'Women', 'Coed']),
    city: z.string().max(80).nullable().optional(), state: z.string().max(2).nullable().optional(), coach_name: z.string().max(120).nullable().optional(),
    contact_email: z.string().email().max(200).nullable().optional().or(z.literal('')), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), status: z.enum(['active', 'inactive']).optional(),
  });
  r.get('/api/teams', { perm: 'teams.view' }, async (ctx) => {
    const w = new Where();
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(t.name) LIKE ? OR lower(t.club_name) LIKE ?)`, `%${s}%`, `%${s}%`);
    if (ctx.query.get('age_group')) w.add('t.age_group = ?', ctx.query.get('age_group'));
    if (ctx.query.get('gender')) w.add('t.gender = ?', ctx.query.get('gender'));
    if (ctx.query.get('club')) w.add('t.club_name = ?', ctx.query.get('club'));
    if (ctx.query.get('competition_id')) w.add('EXISTS (SELECT 1 FROM competition_teams ct WHERE ct.team_id = t.id AND ct.competition_id = ?)', Number(ctx.query.get('competition_id')));
    if (ctx.query.get('status')) w.add('t.status = ?', ctx.query.get('status'));
    const { page, pageSize, offset } = pageParams(ctx.query);
    const order = orderBy(ctx.query, { name: 't.name', club_name: 't.club_name', age_group: 't.age_group', gender: 't.gender', city: 't.city', games: 'games' }, 't.name');
    const total = await val<number>(`SELECT count(*)::int FROM teams t ${w.sql}`, w.params);
    const rows = await q(`SELECT t.*, (SELECT count(*) FROM games g WHERE g.home_team_id = t.id OR g.away_team_id = t.id)::int AS games,
        (SELECT string_agg(c.short_name, ', ') FROM competition_teams ct JOIN competitions c ON c.id = ct.competition_id WHERE ct.team_id = t.id) AS competitions
      FROM teams t ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const clubs = await q(`SELECT club_name, count(*)::int AS n FROM teams GROUP BY club_name ORDER BY club_name`);
    return { rows, total, page, pageSize, clubs };
  });
  r.post('/api/teams', { perm: 'teams.manage' }, async (ctx) => {
    const b = parse(teamSchema, ctx.body);
    const t = await one<any>(`INSERT INTO teams (org_id, name, club_name, age_group, gender, city, state, coach_name, contact_email, color) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [ctx.me().org_id, b.name, b.club_name, b.age_group, b.gender, b.city ?? null, b.state ?? 'AZ', b.coach_name ?? null, b.contact_email || null, b.color ?? '#334155']);
    await audit(pool, ctx, { action: 'team.create', entity: 'team', entityId: t.id, summary: `Created team ${b.name}` });
    dataChanged(ctx, 'teams', t.id);
    return { __created: true, id: t.id };
  });
  r.patch('/api/teams/:id', { perm: 'teams.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(teamSchema.partial(), ctx.body);
    const sets: string[] = []; const params: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v === '' ? null : v); sets.push(`${k} = $${params.length}`); }
    if (sets.length) await pool.query(`UPDATE teams SET ${sets.join(', ')} WHERE id = $1`, params);
    await audit(pool, ctx, { action: 'team.update', entity: 'team', entityId: id, summary: 'Updated team', after: b });
    dataChanged(ctx, 'teams', id);
    return { ok: true };
  });
  r.del('/api/teams/:id', { perm: 'teams.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const used = await val<number>(`SELECT count(*)::int FROM games WHERE home_team_id = $1 OR away_team_id = $1`, [id]);
    if (used) { await pool.query(`UPDATE teams SET status = 'inactive' WHERE id = $1`, [id]); await audit(pool, ctx, { action: 'team.deactivate', entity: 'team', entityId: id, summary: `Team has ${used} game(s); marked inactive instead of deleting` }); return { deactivated: true }; }
    await pool.query(`DELETE FROM teams WHERE id = $1`, [id]);
    await audit(pool, ctx, { action: 'team.delete', entity: 'team', entityId: id, summary: 'Deleted team' });
    return { deleted: true };
  });

  // ---------- venues & fields ----------
  const venueSchema = z.object({
    name: z.string().trim().min(2).max(120), address: z.string().trim().min(3).max(200), city: z.string().trim().min(2).max(80), state: z.string().trim().length(2),
    postal_code: z.string().max(12).nullable().optional(), lat: z.number().min(-90).max(90).nullable().optional(), lng: z.number().min(-180).max(180).nullable().optional(),
    parking_info: z.string().max(1000).nullable().optional(), checkin_location: z.string().max(300).nullable().optional(), facilities: z.string().max(1000).nullable().optional(),
    instructions: z.string().max(2000).nullable().optional(), contact_name: z.string().max(120).nullable().optional(), contact_phone: z.string().max(30).nullable().optional(),
    contact_email: z.string().email().max(200).nullable().optional().or(z.literal('')), status: z.enum(['active', 'inactive']).optional(),
  });
  const fieldSchema = z.object({ name: z.string().trim().min(1).max(60), number: z.string().trim().min(1).max(10), surface: z.enum(['Natural Grass', 'Artificial Turf', 'Hybrid', 'Indoor']), size: z.string().max(40).nullable().optional(), has_lights: z.boolean().default(false), status: z.enum(['active', 'inactive']).optional() });

  r.get('/api/venues', { perm: 'venues.view' }, async (ctx) => {
    const w = new Where();
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(v.name) LIKE ? OR lower(v.city) LIKE ? OR lower(v.address) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
    if (ctx.query.get('city')) w.add('v.city = ?', ctx.query.get('city'));
    if (ctx.query.get('status')) w.add('v.status = ?', ctx.query.get('status'));
    const { page, pageSize, offset } = pageParams(ctx.query);
    const order = orderBy(ctx.query, { name: 'v.name', city: 'v.city', fields: 'fields', upcoming: 'upcoming' }, 'v.name');
    const total = await val<number>(`SELECT count(*)::int FROM venues v ${w.sql}`, w.params);
    const rows = await q(`SELECT v.*, (SELECT count(*) FROM fields f WHERE f.venue_id = v.id)::int AS fields,
        (SELECT count(*) FROM games g WHERE g.venue_id = v.id AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed'))::int AS upcoming,
        (SELECT string_agg(DISTINCT c.short_name, ', ') FROM games g JOIN competitions c ON c.id = g.competition_id WHERE g.venue_id = v.id AND g.starts_at > now() - interval '60 days') AS competitions
      FROM venues v ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const cities = await q(`SELECT city, count(*)::int AS n FROM venues GROUP BY city ORDER BY city`);
    return { rows, total, page, pageSize, cities };
  });
  r.get('/api/venues/:id', { perm: 'venues.view' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const v = await one<any>(`SELECT * FROM venues WHERE id = $1`, [id]);
    if (!v) throw notFound();
    const fields = await q(`SELECT f.*, (SELECT count(*) FROM games g WHERE g.field_id = f.id AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed'))::int AS upcoming FROM fields f WHERE venue_id = $1 ORDER BY number`, [id]);
    const upcoming = await q(`SELECT ${GAME_LIST_SELECT} ${GAME_JOINS} WHERE g.venue_id = $1 AND g.starts_at > now() AND g.archived_at IS NULL ORDER BY g.starts_at LIMIT 25`, [id]);
    const competitions = await q(`SELECT c.id, c.name, c.short_name, c.color, count(*)::int AS games FROM games g JOIN competitions c ON c.id = g.competition_id WHERE g.venue_id = $1 GROUP BY c.id ORDER BY 5 DESC`, [id]);
    const nearby = v.lat != null ? (await q<any>(`SELECT id, name, city, lat, lng FROM venues WHERE id <> $1 AND lat IS NOT NULL`, [id]))
      .map((o) => { const mi = haversineMiles(v.lat, v.lng, o.lat, o.lng); return { id: o.id, name: o.name, city: o.city, miles: Math.round(mi * 10) / 10, est_minutes: estimateTravelMinutes(mi) }; })
      .sort((a, b) => a.miles - b.miles).slice(0, 6) : [];
    return { venue: v, fields, upcoming, competitions, nearby, travelNote: 'Travel times are estimates (straight-line distance × 1.3 at 35 mph + 10 min). Configure a routing provider for real drive times.' };
  });
  r.post('/api/venues', { perm: 'venues.manage' }, async (ctx) => {
    const b = parse(venueSchema.extend({ fields: z.array(fieldSchema).max(30).optional() }), ctx.body);
    return tx(async (db) => {
      const v = await one<any>(`INSERT INTO venues (org_id, name, address, city, state, postal_code, lat, lng, parking_info, checkin_location, facilities, instructions, contact_name, contact_phone, contact_email)
        VALUES ($1,$2,$3,$4,upper($5),$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [ctx.me().org_id, b.name, b.address, b.city, b.state, b.postal_code ?? null, b.lat ?? null, b.lng ?? null,
        b.parking_info ?? null, b.checkin_location ?? null, b.facilities ?? null, b.instructions ?? null, b.contact_name ?? null, b.contact_phone ?? null, b.contact_email || null], db);
      const fields = b.fields?.length ? b.fields : [{ name: 'Field 1', number: '1', surface: 'Natural Grass' as const, has_lights: false }];
      for (const f of fields) await db.query(`INSERT INTO fields (venue_id, name, number, surface, size, has_lights) VALUES ($1,$2,$3,$4,$5,$6)`, [v.id, f.name, f.number, f.surface, (f as any).size ?? null, f.has_lights]);
      await audit(db, ctx, { action: 'venue.create', entity: 'venue', entityId: v.id, summary: `Created venue ${b.name} with ${fields.length} field(s)` });
      dataChanged(ctx, 'venues', v.id);
      return { __created: true, id: v.id };
    });
  });
  r.patch('/api/venues/:id', { perm: 'venues.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(venueSchema.partial(), ctx.body);
    const sets: string[] = []; const params: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v === '' ? null : v); sets.push(`${k} = $${params.length}`); }
    if (sets.length) await pool.query(`UPDATE venues SET ${sets.join(', ')} WHERE id = $1`, params);
    await audit(pool, ctx, { action: 'venue.update', entity: 'venue', entityId: id, summary: 'Updated venue', after: b });
    dataChanged(ctx, 'venues', id);
    return { ok: true };
  });
  r.del('/api/venues/:id', { perm: 'venues.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const used = await val<number>(`SELECT count(*)::int FROM games WHERE venue_id = $1`, [id]);
    if (used) { await pool.query(`UPDATE venues SET status = 'inactive' WHERE id = $1`, [id]); await audit(pool, ctx, { action: 'venue.deactivate', entity: 'venue', entityId: id, summary: 'Venue has games; marked inactive' }); return { deactivated: true }; }
    await pool.query(`DELETE FROM venues WHERE id = $1`, [id]);
    await audit(pool, ctx, { action: 'venue.delete', entity: 'venue', entityId: id, summary: 'Deleted venue' });
    return { deleted: true };
  });
  r.post('/api/venues/:id/fields', { perm: 'venues.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(fieldSchema, ctx.body);
    const f = await one(`INSERT INTO fields (venue_id, name, number, surface, size, has_lights) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [id, b.name, b.number, b.surface, b.size ?? null, b.has_lights]);
    await audit(pool, ctx, { action: 'field.create', entity: 'venue', entityId: id, summary: `Added field ${b.name}` });
    dataChanged(ctx, 'venues', id);
    return f;
  });
  r.patch('/api/fields/:id', { perm: 'venues.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(fieldSchema.partial(), ctx.body);
    const sets: string[] = []; const params: unknown[] = [id];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v); sets.push(`${k} = $${params.length}`); }
    if (sets.length) await pool.query(`UPDATE fields SET ${sets.join(', ')} WHERE id = $1`, params);
    return { ok: true };
  });
  r.del('/api/fields/:id', { perm: 'venues.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const used = await val<number>(`SELECT count(*)::int FROM games WHERE field_id = $1`, [id]);
    if (used) { await pool.query(`UPDATE fields SET status = 'inactive' WHERE id = $1`, [id]); return { deactivated: true }; }
    await pool.query(`DELETE FROM fields WHERE id = $1`, [id]);
    return { deleted: true };
  });
}
