import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, orderBy, Where, FileResponse, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool, type Db } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { loadSettings } from '../core/settings.ts';
import { zonedToUtc, isDateStr, zonedParts } from '../lib/time.ts';
import { toCsv, parseCsv, toIcs } from '../lib/formats.ts';
import { GAME_STATUSES, POSITIONS } from '../domain/catalog.ts';
import { assertGameScope, assertCompetitionScope, ensureGamePositions, refreshGameStatus, cancelGame, completeGame, publishAssignments } from '../domain/assignments.ts';
import { evaluate } from '../domain/engine.ts';
import { engineSettings, loadBookings, loadEngineGames, loadOfficials } from '../domain/engineData.ts';
import { GAME_LIST_SELECT, GAME_JOINS, tzBounds } from './dashboard.ts';

const gameSchema = z.object({
  competition_id: z.number().int().positive(),
  tournament_id: z.number().int().positive().nullable().optional(),
  round_id: z.number().int().positive().nullable().optional(),
  division_id: z.number().int().positive().nullable().optional(),
  age_group: z.string().min(1).max(40),
  gender: z.enum(['Boys', 'Girls', 'Men', 'Women', 'Coed']),
  home_team_id: z.number().int().positive(),
  away_team_id: z.number().int().positive(),
  date: z.string().refine(isDateStr, 'Use YYYY-MM-DD'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)'),
  duration_min: z.number().int().min(10).max(240).optional(),
  halftime_min: z.number().int().min(0).max(60).optional(),
  venue_id: z.number().int().positive(),
  field_id: z.number().int().positive().nullable().optional(),
  status: z.enum(['Draft', 'Scheduled']).optional(),
  assignor_id: z.number().int().positive().nullable().optional(),
  external_id: z.string().max(60).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  special_instructions: z.string().max(2000).nullable().optional(),
  is_priority: z.boolean().optional(),
  is_playoff: z.boolean().optional(),
  travel_cents: z.number().int().min(0).max(100000).optional(),
  extra_positions: z.array(z.enum(POSITIONS)).optional(),
  force: z.boolean().optional(),
}).refine((g) => g.home_team_id !== g.away_team_id, { message: 'Home and away teams must be different', path: ['away_team_id'] });

async function nextGameNumber(db: Db) {
  const prefix = (await loadSettings()).scheduling.game_number_prefix || 'RHQ';
  const n = await val<number>(`SELECT coalesce(max(substring(game_number from '[0-9]+$')::int), 100000) + 1 FROM games`, [], db);
  return `${prefix}-${n}`;
}

async function fieldClash(db: Db, fieldId: number | null | undefined, start: Date, minutes: number, excludeId?: number) {
  if (!fieldId) return null;
  return one<any>(`SELECT g.game_number, g.starts_at FROM games g WHERE g.field_id = $1 AND g.id <> coalesce($4, 0) AND g.status NOT IN ('Canceled','Postponed') AND g.archived_at IS NULL
      AND g.starts_at < $2::timestamptz + ($3 || ' minutes')::interval AND g.starts_at + ((g.duration_min + g.halftime_min) || ' minutes')::interval > $2::timestamptz`,
  [fieldId, start, String(minutes), excludeId ?? null], db);
}

/** Re-run conflict checks for everyone currently on a game's crew. Returns issues per official. */
export async function crewConflicts(db: Db, gameId: number) {
  const crew = await q<any>(`SELECT id, position, referee_id FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND status IN ('Draft','Offered','Pending','Accepted')`, [gameId], db);
  if (!crew.length) return [];
  const [game] = await loadEngineGames([gameId], db);
  const officials = await loadOfficials({ ids: crew.map((c) => c.referee_id) }, db);
  const bookings = await loadBookings(game.start, game.end, { officialIds: crew.map((c) => c.referee_id), excludeAssignmentIds: crew.map((c) => c.id) }, db);
  const st = await engineSettings();
  return crew.map((c) => {
    const o = officials.find((x) => x.id === c.referee_id)!;
    const ev = o ? evaluate(o, game, c.position, bookings.get(c.referee_id) ?? [], st) : { hard: [], warnings: [], availability: 'unknown', distanceMiles: null };
    return { assignment_id: c.id, position: c.position, referee_id: c.referee_id, hard: ev.hard, warnings: ev.warnings, availability: ev.availability, distanceMiles: ev.distanceMiles };
  });
}

function buildGameFilters(ctx: Ctx, w: Where, tz: string) {
  const qy = ctx.query;
  if (!ctx.can('games.view')) {
    w.add(`EXISTS (SELECT 1 FROM assignments ma WHERE ma.game_id = g.id AND ma.referee_id = ? AND ma.published)`, ctx.me().id);
  }
  const archived = qy.get('archived');
  if (archived === 'only') w.add('g.archived_at IS NOT NULL'); else if (archived !== 'include') w.add('g.archived_at IS NULL');
  const s = qy.get('q')?.trim();
  if (s) {
    const like = `%${s.toLowerCase()}%`;
    w.add(`(lower(g.game_number) LIKE ? OR lower(ht.name) LIKE ? OR lower(at.name) LIKE ? OR lower(v.name) LIKE ? OR lower(coalesce(g.external_id,'')) LIKE ?)`, like, like, like, like, like);
  }
  for (const [key, col] of [['competition_id', 'g.competition_id'], ['tournament_id', 'g.tournament_id'], ['venue_id', 'g.venue_id'], ['assignor_id', 'coalesce(g.assignor_id, c.assignor_user_id)'], ['team_id', 'NULL']] as const) {
    const v = qy.get(key);
    if (!v) continue;
    if (key === 'team_id') w.add('(g.home_team_id = ? OR g.away_team_id = ?)', Number(v), Number(v));
    else w.add(`${col} = ?`, Number(v));
  }
  const statuses = qy.getAll('status').flatMap((x) => x.split(',')).filter((x) => (GAME_STATUSES as readonly string[]).includes(x));
  if (statuses.length) w.add('g.status = ANY(?::text[])', statuses);
  if (qy.get('age_group')) w.add('g.age_group = ?', qy.get('age_group'));
  if (qy.get('level')) w.add('c.level = ?', qy.get('level'));
  const from = qy.get('from'), to = qy.get('to');
  if (from && isDateStr(from)) w.add('g.starts_at >= ?', zonedToUtc(from, '00:00', tz));
  if (to && isDateStr(to)) w.add('g.starts_at < ?', new Date(zonedToUtc(to, '00:00', tz).getTime() + 86400000));
  if (qy.get('when') === 'upcoming') w.add('g.starts_at >= now()');
  if (qy.get('when') === 'past') w.add('g.starts_at < now()');
  const cov = qy.get('coverage');
  const filledExpr = `(SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.referee_id IS NOT NULL AND a.status IN ('Draft','Offered','Pending','Accepted','Completed'))`;
  const totalExpr = `(SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.status <> 'Canceled')`;
  if (cov === 'unfilled') w.add(`${filledExpr} < ${totalExpr}`);
  if (cov === 'empty') w.add(`${filledExpr} = 0`);
  if (cov === 'full') w.add(`${filledExpr} = ${totalExpr} AND ${totalExpr} > 0`);
  if (cov === 'pending') w.add(`EXISTS (SELECT 1 FROM assignments a WHERE a.game_id = g.id AND a.status = 'Pending')`);
  if (cov === 'drafts') w.add(`EXISTS (SELECT 1 FROM assignments a WHERE a.game_id = g.id AND a.status = 'Draft')`);
  if (qy.get('referee_id')) w.add(`EXISTS (SELECT 1 FROM assignments ra WHERE ra.game_id = g.id AND ra.referee_id = ? AND ra.status NOT IN ('Removed','Reassigned'))`, Number(qy.get('referee_id')));
  if (qy.get('priority') === '1') w.add('(g.is_priority OR g.is_playoff)');
  if (qy.get('report') === 'missing') w.add(`g.status = 'Completed' AND NOT EXISTS (SELECT 1 FROM match_reports mr WHERE mr.game_id = g.id AND mr.status IN ('Submitted','Approved'))`);
}

const SORTS = { starts_at: 'starts_at', game_number: 'game_number', competition: 'competition', home_team: 'home_team', venue: 'venue', status: 'status', coverage: 'filled::float / nullif(positions,0)' };

export function gameRoutes(r: Router) {
  r.get('/api/games', async (ctx) => {
    const { tz } = await tzBounds();
    const w = new Where();
    buildGameFilters(ctx, w, tz);
    const { page, pageSize, offset } = pageParams(ctx.query, 25, 2000);
    const order = orderBy(ctx.query, SORTS, ctx.query.get('when') === 'past' ? 'starts_at DESC' : 'starts_at ASC');
    const total = await val<number>(`SELECT count(*)::int ${GAME_JOINS} ${w.sql}`, w.params);
    const rows = await q(`SELECT * FROM (SELECT ${GAME_LIST_SELECT}, g.archived_at, g.tournament_id, g.venue_id, g.field_id, g.home_score, g.away_score, g.external_id,
        (SELECT mr.status FROM match_reports mr WHERE mr.game_id = g.id) AS report_status,
        (SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.status = 'Pending')::int AS pending,
        (SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.status = 'Declined')::int AS declined,
        (SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.status = 'Draft')::int AS drafts
      ${GAME_JOINS} ${w.sql}) g ORDER BY ${order}, id LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    return { rows, total, page, pageSize };
  });

  /** Lightweight range query for calendars and coverage boards (includes crew). */
  r.get('/api/games/range', async (ctx) => {
    const { tz } = await tzBounds();
    const w = new Where();
    buildGameFilters(ctx, w, tz);
    const includeDrafts = ctx.can('assignments.view_all');
    const rows = await q(`SELECT ${GAME_LIST_SELECT}, g.venue_id, g.field_id, g.tournament_id, v.lat, v.lng,
        (SELECT json_agg(json_build_object('id', a.id, 'position', a.position, 'status', a.status, 'referee_id', a.referee_id, 'name', u.first_name || ' ' || u.last_name,
                 'fee_cents', a.fee_cents, 'published', a.published, 'release_requested', a.release_requested) ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], a.position))
           FROM assignments a LEFT JOIN users u ON u.id = a.referee_id WHERE a.game_id = g.id AND a.status <> 'Canceled' ${includeDrafts ? '' : 'AND (a.published OR a.referee_id IS NULL)'}) AS crew
      ${GAME_JOINS} ${w.sql} ORDER BY g.starts_at LIMIT 2000`, w.params);
    if (!includeDrafts) for (const g of rows as any[]) for (const c of g.crew ?? []) if (!c.published) { c.name = null; c.referee_id = null; c.status = 'Unassigned'; }
    return { rows, tz };
  });

  r.get('/api/games/export.csv', async (ctx) => {
    const { tz } = await tzBounds();
    const w = new Where();
    buildGameFilters(ctx, w, tz);
    const rows = await q<any>(`SELECT g.game_number, g.external_id, g.starts_at, c.name AS competition, g.age_group, g.gender, ht.name AS home_team, at.name AS away_team,
        v.name AS venue, f.name AS field, g.status, g.duration_min, g.halftime_min, g.home_score, g.away_score,
        (SELECT string_agg(a.position || ': ' || coalesce(u.first_name || ' ' || u.last_name, 'OPEN') || ' (' || a.status || ')', '; ' ORDER BY a.position)
           FROM assignments a LEFT JOIN users u ON u.id = a.referee_id WHERE a.game_id = g.id AND a.status <> 'Canceled') AS crew
      ${GAME_JOINS} ${w.sql} ORDER BY g.starts_at LIMIT 20000`, w.params);
    for (const r0 of rows) { const p = zonedParts(r0.starts_at, tz); r0.date = p.date; r0.time = p.time; }
    const csv = toCsv(rows, ['game_number', 'external_id', 'date', 'time', 'competition', 'age_group', 'gender', 'home_team', 'away_team', 'venue', 'field', 'status', 'duration_min', 'halftime_min', 'home_score', 'away_score', 'crew'].map((k) => ({ key: k, label: k })));
    return new FileResponse(csv, 'text/csv; charset=utf-8', `refereehq-games-${new Date().toISOString().slice(0, 10)}.csv`);
  });

  r.get('/api/games/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const g = await one<any>(`SELECT g.*, c.name AS competition_name, c.short_name AS competition, c.color AS competition_color, c.level, c.is_simulated,
        c.assignor_user_id, ht.name AS home_team, ht.club_name AS home_club, at.name AS away_team, at.club_name AS away_club,
        v.name AS venue, v.address AS venue_address, v.city AS venue_city, v.state AS venue_state, v.lat, v.lng, v.checkin_location, v.parking_info, v.instructions AS venue_instructions,
        f.name AS field, f.number AS field_number, f.surface, t.name AS tournament, tr.name AS round, tr.stage, d.name AS division,
        asg.first_name || ' ' || asg.last_name AS assignor_name, coalesce(g.assignor_id, c.assignor_user_id) AS effective_assignor_id
      FROM games g JOIN competitions c ON c.id = g.competition_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
      JOIN venues v ON v.id = g.venue_id LEFT JOIN fields f ON f.id = g.field_id LEFT JOIN tournaments t ON t.id = g.tournament_id
      LEFT JOIN tournament_rounds tr ON tr.id = g.round_id LEFT JOIN divisions d ON d.id = g.division_id
      LEFT JOIN users asg ON asg.id = coalesce(g.assignor_id, c.assignor_user_id) WHERE g.id = $1`, [id]);
    if (!g) throw notFound('Game not found');
    const seeAll = ctx.can('assignments.view_all');
    const mine = await one(`SELECT id FROM assignments WHERE game_id = $1 AND referee_id = $2 AND published`, [id, ctx.me().id]);
    if (!ctx.can('games.view') && !mine) throw notFound('Game not found');
    const showContact = ctx.can('referees.private') || !!mine;
    let crew = await q<any>(`SELECT a.id, a.position, a.status, a.referee_id, a.fee_cents, a.travel_cents, a.published, a.published_at, a.responded_at, a.decline_reason,
        a.release_requested, a.release_reason, a.override_reason, a.suitability, a.auto_batch_id,
        u.first_name || ' ' || u.last_name AS name, u.avatar_color, ${showContact ? 'CASE WHEN u.is_minor THEN NULL ELSE u.email END AS email, CASE WHEN u.is_minor THEN NULL ELSE u.phone END AS phone,' : ''} u.is_minor,
        rp.referee_code, gl.name AS grade_name, gl.color AS grade_color, cp.min_grade_rank, cp.required,
        cert_status(c2.manual_status, c2.expiration_date) AS cert_status
      FROM assignments a LEFT JOIN users u ON u.id = a.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = a.referee_id LEFT JOIN grade_levels gl ON gl.key = rp.grade
      LEFT JOIN games gg ON gg.id = a.game_id LEFT JOIN competition_positions cp ON cp.competition_id = gg.competition_id AND cp.position = a.position
      LEFT JOIN LATERAL (SELECT manual_status, expiration_date FROM certifications WHERE user_id = a.referee_id AND is_primary ORDER BY expiration_date DESC LIMIT 1) c2 ON true
      WHERE a.game_id = $1 ORDER BY array_position(ARRAY['REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR'], a.position)`, [id]);
    if (!seeAll) crew = crew.filter((c) => c.published || !c.referee_id).map((c) => (c.published ? c : { ...c, status: 'Unassigned' }));
    if (!ctx.can('payments.view_all')) crew = crew.map((c) => (c.referee_id === ctx.me().id ? c : { ...c, fee_cents: undefined, travel_cents: undefined }));
    const conflicts = seeAll && !['Completed', 'Canceled', 'Abandoned'].includes(g.status) ? await crewConflicts(pool, id) : [];
    const history = seeAll ? await q(`SELECT ar.action, ar.reason, ar.created_at, a.position, u.first_name || ' ' || u.last_name AS referee, act.first_name || ' ' || act.last_name AS actor
        FROM assignment_responses ar JOIN assignments a ON a.id = ar.assignment_id LEFT JOIN users u ON u.id = ar.referee_id LEFT JOIN users act ON act.id = ar.actor_id
       WHERE a.game_id = $1 ORDER BY ar.created_at DESC LIMIT 60`, [id]) : [];
    const overrides = seeAll ? await q(`SELECT cf.*, u.first_name || ' ' || u.last_name AS referee, o.first_name || ' ' || o.last_name AS overridden_by_name FROM conflicts cf
        LEFT JOIN users u ON u.id = cf.referee_id LEFT JOIN users o ON o.id = cf.overridden_by WHERE cf.game_id = $1 ORDER BY cf.created_at DESC`, [id]) : [];
    const report = await one(`SELECT id, status, home_score, away_score, submitted_at, referee_id FROM match_reports WHERE game_id = $1`, [id]);
    const appointment = await one(`SELECT * FROM championship_appointments WHERE game_id = $1`, [id]);
    const auditRows = ctx.can('audit.view') ? await q(`SELECT actor_name, action, summary, reason, created_at FROM audit_logs WHERE entity_type = 'game' AND entity_id = $1 ORDER BY created_at DESC LIMIT 30`, [String(id)]) : [];
    const canManage = ctx.can('games.manage') ? await assertGameScope(ctx, id, pool).then(() => true).catch(() => false) : false;
    return { game: g, crew, conflicts, history, overrides, report, appointment, audit: auditRows, canManage, myAssignmentId: (mine as any)?.id ?? null };
  });

  r.post('/api/games', { perm: 'games.manage' }, async (ctx) => {
    const body = parse(gameSchema, ctx.body);
    await assertCompetitionScope(ctx, body.competition_id, pool);
    const { tz } = await tzBounds();
    const s = await loadSettings();
    return tx(async (db) => {
      const comp = await one<any>(`SELECT * FROM competitions WHERE id = $1`, [body.competition_id], db);
      if (!comp) throw new HttpError(422, 'Competition not found');
      const field = body.field_id ? await one<any>(`SELECT venue_id FROM fields WHERE id = $1`, [body.field_id], db) : null;
      if (field && field.venue_id !== body.venue_id) throw new HttpError(422, 'Field does not belong to the selected venue.');
      const start = zonedToUtc(body.date, body.time, tz);
      const dur = body.duration_min ?? comp.default_duration_min ?? s.scheduling.default_duration_min;
      const half = body.halftime_min ?? comp.default_halftime_min ?? s.scheduling.default_halftime_min;
      const clash = await fieldClash(db, body.field_id, start, dur + half);
      if (clash && !body.force) throw new HttpError(409, `Field is already booked for game ${clash.game_number} at that time.`, { fieldClash: clash });
      const number = await nextGameNumber(db);
      const g = await one<any>(`INSERT INTO games (org_id, game_number, external_id, competition_id, tournament_id, round_id, division_id, age_group, gender, home_team_id, away_team_id,
          starts_at, duration_min, halftime_min, venue_id, field_id, status, assignor_id, notes, special_instructions, is_priority, is_playoff, travel_cents, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING *`,
        [ctx.me().org_id, number, body.external_id ?? null, body.competition_id, body.tournament_id ?? null, body.round_id ?? null, body.division_id ?? null, body.age_group, body.gender,
          body.home_team_id, body.away_team_id, start, dur, half, body.venue_id, body.field_id ?? null, body.status ?? 'Scheduled', body.assignor_id ?? null, body.notes ?? null,
          body.special_instructions ?? null, body.is_priority ?? false, body.is_playoff ?? false, body.travel_cents ?? 0, ctx.me().id], db);
      await ensureGamePositions(db, g.id, body.extra_positions ?? []);
      await refreshGameStatus(db, g.id);
      await audit(db, ctx, { action: 'game.create', entity: 'game', entityId: g.id, summary: `Created game ${number}`, after: body });
      dataChanged(ctx, 'games', g.id);
      return { __created: true, id: g.id, game_number: number };
    });
  });

  r.patch('/api/games/:id', { perm: 'games.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const body = parse(gameSchema.innerType().partial().extend({ status: z.enum(GAME_STATUSES).optional(), notify: z.boolean().optional() }), ctx.body);
    const { tz } = await tzBounds();
    return tx(async (db) => {
      await assertGameScope(ctx, id, db);
      const before = await one<any>(`SELECT * FROM games WHERE id = $1 FOR UPDATE`, [id], db);
      if (!before) throw notFound();
      const cur = zonedParts(before.starts_at, tz);
      const start = body.date || body.time ? zonedToUtc(body.date ?? cur.date, body.time ?? cur.time, tz) : new Date(before.starts_at);
      const next = {
        competition_id: body.competition_id ?? before.competition_id, tournament_id: body.tournament_id === undefined ? before.tournament_id : body.tournament_id,
        round_id: body.round_id === undefined ? before.round_id : body.round_id, division_id: body.division_id === undefined ? before.division_id : body.division_id,
        age_group: body.age_group ?? before.age_group, gender: body.gender ?? before.gender, home_team_id: body.home_team_id ?? before.home_team_id, away_team_id: body.away_team_id ?? before.away_team_id,
        starts_at: start, duration_min: body.duration_min ?? before.duration_min, halftime_min: body.halftime_min ?? before.halftime_min, venue_id: body.venue_id ?? before.venue_id,
        field_id: body.field_id === undefined ? (body.venue_id && body.venue_id !== before.venue_id ? null : before.field_id) : body.field_id,
        assignor_id: body.assignor_id === undefined ? before.assignor_id : body.assignor_id, external_id: body.external_id === undefined ? before.external_id : body.external_id,
        notes: body.notes === undefined ? before.notes : body.notes, special_instructions: body.special_instructions === undefined ? before.special_instructions : body.special_instructions,
        is_priority: body.is_priority ?? before.is_priority, is_playoff: body.is_playoff ?? before.is_playoff, travel_cents: body.travel_cents ?? before.travel_cents,
        status: body.status ?? before.status,
      };
      if (next.home_team_id === next.away_team_id) throw new HttpError(422, 'Home and away teams must be different');
      if (next.competition_id !== before.competition_id) await assertCompetitionScope(ctx, next.competition_id, db);
      if (next.field_id) {
        const f = await one<any>(`SELECT venue_id FROM fields WHERE id = $1`, [next.field_id], db);
        if (!f || f.venue_id !== next.venue_id) throw new HttpError(422, 'Field does not belong to the selected venue.');
      }
      const scheduleChanged = start.getTime() !== new Date(before.starts_at).getTime() || next.venue_id !== before.venue_id || next.field_id !== before.field_id || next.duration_min !== before.duration_min;
      if (scheduleChanged) {
        const clash = await fieldClash(db, next.field_id, start, next.duration_min + next.halftime_min, id);
        if (clash && !body.force) throw new HttpError(409, `Field is already booked for game ${clash.game_number} at that time.`, { fieldClash: clash });
      }
      await db.query(`UPDATE games SET competition_id=$2, tournament_id=$3, round_id=$4, division_id=$5, age_group=$6, gender=$7, home_team_id=$8, away_team_id=$9, starts_at=$10,
          duration_min=$11, halftime_min=$12, venue_id=$13, field_id=$14, assignor_id=$15, external_id=$16, notes=$17, special_instructions=$18, is_priority=$19, is_playoff=$20,
          travel_cents=$21, status=$22, updated_at=now() WHERE id=$1`,
        [id, next.competition_id, next.tournament_id, next.round_id, next.division_id, next.age_group, next.gender, next.home_team_id, next.away_team_id, next.starts_at,
          next.duration_min, next.halftime_min, next.venue_id, next.field_id, next.assignor_id, next.external_id, next.notes, next.special_instructions, next.is_priority,
          next.is_playoff, next.travel_cents, next.status]);
      if (next.status === 'Completed' && before.status !== 'Completed') await completeGame(db, ctx, id, { home: null, away: null });
      const changes: Record<string, [unknown, unknown]> = {};
      for (const k of Object.keys(next) as (keyof typeof next)[]) {
        const a = k === 'starts_at' ? new Date(before[k]).toISOString() : before[k];
        const b2 = k === 'starts_at' ? (next[k] as Date).toISOString() : next[k];
        if (JSON.stringify(a) !== JSON.stringify(b2)) changes[k] = [a, b2];
      }
      await audit(db, ctx, { action: scheduleChanged ? 'game.reschedule' : 'game.update', entity: 'game', entityId: id, summary: `${scheduleChanged ? 'Rescheduled' : 'Updated'} game ${before.game_number}`,
        before: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v[0]])), after: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v[1]])) });
      let conflicts: any[] = [];
      if (scheduleChanged) {
        conflicts = (await crewConflicts(db, id)).filter((c) => c.hard.length || c.warnings.length);
        const crew = await q<any>(`SELECT referee_id FROM assignments WHERE game_id = $1 AND published AND referee_id IS NOT NULL AND status IN ('Pending','Accepted')`, [id], db);
        const v = await one<any>(`SELECT name FROM venues WHERE id = $1`, [next.venue_id], db);
        const p = zonedParts(start, tz);
        if (body.notify !== false) await notify(db, ctx, crew.map((c) => c.referee_id), {
          type: next.venue_id !== before.venue_id ? 'game.venue_changed' : 'game.rescheduled', urgent: true,
          title: `${next.venue_id !== before.venue_id ? 'Venue change' : 'Schedule change'}: game ${before.game_number}`, body: `Now ${p.date} at ${p.time} — ${v.name}`, link: `/games/${id}`,
        });
        await activity(db, ctx, next.venue_id !== before.venue_id ? 'game.location_changed' : 'game.rescheduled', `${next.venue_id !== before.venue_id ? 'Venue changed' : 'Rescheduled'}: game ${before.game_number}`, `/games/${id}`);
      }
      await refreshGameStatus(db, id);
      dataChanged(ctx, 'games', id);
      return { ok: true, conflicts };
    });
  });

  r.post('/api/games/:id/duplicate', { perm: 'games.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const body = parse(z.object({ days: z.number().int().min(-365).max(365).default(7), copyCrew: z.boolean().default(false) }), ctx.body);
    return tx(async (db) => {
      await assertGameScope(ctx, id, db);
      const g = await one<any>(`SELECT * FROM games WHERE id = $1`, [id], db);
      if (!g) throw notFound();
      const number = await nextGameNumber(db);
      const ng = await one<any>(`INSERT INTO games (org_id, game_number, competition_id, tournament_id, round_id, division_id, age_group, gender, home_team_id, away_team_id, starts_at,
          duration_min, halftime_min, venue_id, field_id, status, assignor_id, notes, special_instructions, is_priority, is_playoff, travel_cents, created_by)
        SELECT org_id, $2, competition_id, tournament_id, round_id, division_id, age_group, gender, home_team_id, away_team_id, starts_at + ($3 || ' days')::interval,
          duration_min, halftime_min, venue_id, field_id, 'Scheduled', assignor_id, notes, special_instructions, is_priority, is_playoff, travel_cents, $4 FROM games WHERE id = $1 RETURNING id`,
        [id, number, String(body.days), ctx.me().id], db);
      await db.query(`INSERT INTO assignments (game_id, position, status, fee_cents, travel_cents) SELECT $2, position, 'Unassigned', fee_cents, travel_cents FROM assignments WHERE game_id = $1 AND status <> 'Canceled' ON CONFLICT DO NOTHING`, [id, ng.id]);
      await ensureGamePositions(db, ng.id);
      await audit(db, ctx, { action: 'game.create', entity: 'game', entityId: ng.id, summary: `Duplicated game ${g.game_number} as ${number}` });
      dataChanged(ctx, 'games', ng.id);
      return { id: ng.id, game_number: number };
    });
  });

  r.post('/api/games/:id/cancel', { perm: 'games.manage' }, async (ctx) => {
    const body = parse(z.object({ status: z.enum(['Canceled', 'Postponed', 'Abandoned']).default('Canceled'), reason: z.string().trim().min(3).max(500) }), ctx.body);
    return tx((db) => cancelGame(db, ctx, Number(ctx.params.id), body.reason, body.status));
  });
  r.post('/api/games/:id/status', { perm: 'games.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const body = parse(z.object({ status: z.enum(GAME_STATUSES), home_score: z.number().int().min(0).max(99).nullable().optional(), away_score: z.number().int().min(0).max(99).nullable().optional() }), ctx.body);
    return tx(async (db) => {
      await assertGameScope(ctx, id, db);
      const before = await one<any>(`SELECT status, game_number FROM games WHERE id = $1`, [id], db);
      if (body.status === 'Completed') return completeGame(db, ctx, id, { home: body.home_score ?? null, away: body.away_score ?? null });
      if (['Canceled', 'Postponed', 'Abandoned'].includes(body.status)) throw new HttpError(422, 'Use cancel/postpone with a reason.');
      await db.query(`UPDATE games SET status = $2, updated_at = now() WHERE id = $1`, [id, body.status]);
      if (['Scheduled', 'Assigning', 'Partially Assigned', 'Fully Assigned', 'Published', 'Confirmed'].includes(body.status) && ['Canceled', 'Postponed'].includes(before.status)) {
        await db.query(`UPDATE assignments SET status = CASE WHEN referee_id IS NULL THEN 'Unassigned' ELSE 'Draft' END, published = false WHERE game_id = $1 AND status = 'Canceled'`, [id]);
        await db.query(`UPDATE games SET canceled_at = NULL, cancel_reason = NULL WHERE id = $1`, [id]);
        await refreshGameStatus(db, id);
      }
      await audit(db, ctx, { action: 'game.status', entity: 'game', entityId: id, summary: `Game ${before.game_number} status ${before.status} → ${body.status}`, before: { status: before.status }, after: { status: body.status } });
      dataChanged(ctx, 'games', id);
      return { ok: true };
    });
  });
  r.post('/api/games/:id/archive', { perm: 'games.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      await assertGameScope(ctx, id, db);
      const g = await one<any>(`UPDATE games SET archived_at = now() WHERE id = $1 RETURNING game_number`, [id], db);
      await audit(db, ctx, { action: 'game.archive', entity: 'game', entityId: id, summary: `Archived game ${g.game_number}` });
      dataChanged(ctx, 'games', id);
      return { ok: true };
    });
  });
  r.post('/api/games/:id/restore', { perm: 'games.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      await assertGameScope(ctx, id, db);
      const g = await one<any>(`UPDATE games SET archived_at = NULL WHERE id = $1 RETURNING game_number`, [id], db);
      await audit(db, ctx, { action: 'game.restore', entity: 'game', entityId: id, summary: `Restored game ${g.game_number}` });
      dataChanged(ctx, 'games', id);
      return { ok: true };
    });
  });

  r.post('/api/games/bulk', { perm: 'games.manage' }, async (ctx) => {
    const body = parse(z.object({
      ids: z.array(z.number().int()).min(1).max(1000),
      action: z.enum(['status', 'assignor', 'archive', 'restore', 'cancel', 'publish', 'priority', 'instructions', 'shift']),
      value: z.any().optional(), reason: z.string().max(500).optional(),
    }), ctx.body);
    return tx(async (db) => {
      for (const id of body.ids) await assertGameScope(ctx, id, db);
      let affected = 0;
      switch (body.action) {
        case 'status': {
          const st = parse(z.enum(['Draft', 'Scheduled', 'In Progress', 'Completed']), body.value);
          if (st === 'Completed') { for (const id of body.ids) await completeGame(db, ctx, id, { home: null, away: null }); affected = body.ids.length; }
          else affected = (await db.query(`UPDATE games SET status = $2, updated_at = now() WHERE id = ANY($1::int[]) AND status NOT IN ('Completed','Canceled')`, [body.ids, st])).rowCount;
          for (const id of body.ids) await refreshGameStatus(db, id);
          break;
        }
        case 'assignor': affected = (await db.query(`UPDATE games SET assignor_id = $2, updated_at = now() WHERE id = ANY($1::int[])`, [body.ids, body.value ?? null])).rowCount; break;
        case 'archive': affected = (await db.query(`UPDATE games SET archived_at = now() WHERE id = ANY($1::int[]) AND archived_at IS NULL`, [body.ids])).rowCount; break;
        case 'restore': affected = (await db.query(`UPDATE games SET archived_at = NULL WHERE id = ANY($1::int[])`, [body.ids])).rowCount; break;
        case 'priority': affected = (await db.query(`UPDATE games SET is_priority = $2 WHERE id = ANY($1::int[])`, [body.ids, !!body.value])).rowCount; break;
        case 'instructions': affected = (await db.query(`UPDATE games SET special_instructions = $2 WHERE id = ANY($1::int[])`, [body.ids, String(body.value ?? '').slice(0, 2000) || null])).rowCount; break;
        case 'shift': {
          const minutes = parse(z.number().int().min(-1440).max(1440), body.value);
          affected = (await db.query(`UPDATE games SET starts_at = starts_at + ($2 || ' minutes')::interval, updated_at = now() WHERE id = ANY($1::int[]) AND status NOT IN ('Completed','Canceled')`, [body.ids, String(minutes)])).rowCount;
          break;
        }
        case 'cancel': {
          if (!body.reason || body.reason.length < 3) throw new HttpError(422, 'A reason is required to cancel games.');
          for (const id of body.ids) { const g = await one<any>(`SELECT status FROM games WHERE id = $1`, [id], db); if (g && !['Completed', 'Canceled'].includes(g.status)) { await cancelGame(db, ctx, id, body.reason); affected++; } }
          break;
        }
        case 'publish': {
          ctx.require('assignments.publish');
          const ids = await q<any>(`SELECT id FROM assignments WHERE game_id = ANY($1::int[]) AND status = 'Draft' AND referee_id IS NOT NULL`, [body.ids], db);
          affected = (await publishAssignments(db, ctx, ids.map((x) => x.id))).published;
          break;
        }
      }
      await audit(db, ctx, { action: `game.bulk_${body.action}`, entity: 'game', summary: `Bulk ${body.action} on ${body.ids.length} game(s) (${affected} changed)`, after: { ids: body.ids.slice(0, 200), value: body.value }, reason: body.reason });
      dataChanged(ctx, 'games');
      return { affected };
    });
  });

  /**
   * Permanent bulk deletion. Modes: explicit ids, every game matching the list filters, or all games.
   * dryRun returns counts so the UI can show exactly what will be removed before confirming.
   * Everything attached to the deleted games (assignments, reports, payments, appointments) is removed.
   * Officials on upcoming published assignments are notified. Audit logs are never deleted.
   */
  r.post('/api/games/delete', { perm: 'games.delete' }, async (ctx) => {
    const body = parse(z.object({
      mode: z.enum(['ids', 'filtered', 'all']),
      ids: z.array(z.number().int().positive()).max(20000).optional(),
      filters: z.record(z.string()).optional(),
      dryRun: z.boolean().default(false),
      confirm: z.string().optional(),
      reason: z.string().trim().max(500).optional(),
    }), ctx.body);
    const { tz } = await tzBounds();
    let ids: number[];
    if (body.mode === 'ids') {
      if (!body.ids?.length) throw new HttpError(422, 'Select at least one game.');
      ids = (await q<any>(`SELECT id FROM games WHERE id = ANY($1::int[])`, [body.ids])).map((x) => x.id);
    } else if (body.mode === 'all') {
      ids = (await q<any>(`SELECT id FROM games`)).map((x) => x.id);
    } else {
      const f = { ...(body.filters ?? {}) };
      const w = new Where();
      const fctx = Object.assign(Object.create(ctx), { query: new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v != null)) });
      buildGameFilters(fctx, w, tz);
      ids = (await q<any>(`SELECT g.id ${GAME_JOINS} ${w.sql}`, w.params)).map((x) => x.id);
    }
    const stats = ids.length ? await one<any>(`SELECT
        (SELECT count(*)::int FROM assignments WHERE game_id = ANY($1::int[]) AND referee_id IS NOT NULL) AS assignments,
        (SELECT count(*)::int FROM match_reports WHERE game_id = ANY($1::int[])) AS reports,
        (SELECT count(*)::int FROM payments WHERE game_id = ANY($1::int[]) AND status = 'Paid') AS paid_payments,
        (SELECT count(*)::int FROM payments WHERE game_id = ANY($1::int[]) AND status NOT IN ('Paid','Canceled')) AS unpaid_payments,
        (SELECT count(*)::int FROM games WHERE id = ANY($1::int[]) AND starts_at > now() AND status NOT IN ('Canceled','Completed')) AS upcoming`, [ids])
      : { assignments: 0, reports: 0, paid_payments: 0, unpaid_payments: 0, upcoming: 0 };
    if (body.dryRun) return { games: ids.length, ...stats };
    if (!ids.length) return { deleted: 0, ...stats };
    const phrase = body.mode === 'all' ? 'DELETE ALL GAMES' : `DELETE ${ids.length} GAMES`;
    if (body.mode !== 'ids' || ids.length > 25) {
      if ((body.confirm ?? '').trim().toUpperCase() !== phrase) throw new HttpError(422, `Type "${phrase}" to confirm.`);
    }
    return tx(async (db) => {
      // notify officials on upcoming, published assignments
      const notifyRows = await q<any>(`SELECT DISTINCT a.referee_id, g.game_number, g.starts_at FROM assignments a JOIN games g ON g.id = a.game_id
        WHERE a.game_id = ANY($1::int[]) AND a.referee_id IS NOT NULL AND a.status IN ('Pending','Accepted') AND g.starts_at > now() AND g.status NOT IN ('Canceled','Completed') LIMIT 5000`, [ids], db);
      const byRef = new Map<number, string[]>();
      for (const n of notifyRows) (byRef.get(n.referee_id) ?? byRef.set(n.referee_id, []).get(n.referee_id)!).push(n.game_number);
      for (const [uid, nums] of byRef) {
        await notify(db, ctx, [uid], { type: 'game.deleted', urgent: true, title: nums.length === 1 ? `Game ${nums[0]} was removed` : `${nums.length} of your games were removed`, body: `The schedule was changed by ${ctx.me().first_name} ${ctx.me().last_name}. These games no longer appear in your assignments: ${nums.slice(0, 10).join(', ')}${nums.length > 10 ? '…' : ''}.`, link: '/assignments' });
      }
      await db.query(`DELETE FROM payments WHERE game_id = ANY($1::int[]) OR assignment_id IN (SELECT id FROM assignments WHERE game_id = ANY($1::int[]))`, [ids]);
      const res = await db.query(`DELETE FROM games WHERE id = ANY($1::int[])`, [ids]);
      await audit(db, ctx, {
        action: body.mode === 'all' ? 'game.delete_all' : 'game.bulk_delete', entity: 'game',
        summary: `Permanently deleted ${res.rowCount} game(s)${body.mode === 'all' ? ' (all games)' : body.mode === 'filtered' ? ' matching filters' : ''}; ${stats.assignments} assignments and ${stats.reports} match reports removed; ${stats.paid_payments + stats.unpaid_payments} linked payment record(s) deleted`,
        before: { ids: ids.slice(0, 500), count: ids.length, filters: body.filters ?? null }, reason: body.reason || null,
      });
      dataChanged(ctx, 'games');
      dataChanged(ctx, 'assignments');
      dataChanged(ctx, 'payments');
      return { deleted: res.rowCount, ...stats };
    });
  });

  r.post('/api/games/import', { perm: 'games.manage', bodyLimit: 5 * 1024 * 1024 }, async (ctx) => {
    const body = parse(z.object({ csv: z.string().min(1).max(4_000_000), dryRun: z.boolean().default(true) }), ctx.body);
    const rows = parseCsv(body.csv);
    if (rows.length < 2) throw new HttpError(422, 'CSV must include a header row and at least one game.');
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
    const need = ['date', 'time', 'competition', 'home_team', 'away_team', 'venue'];
    const missing = need.filter((n) => !header.includes(n));
    if (missing.length) throw new HttpError(422, `Missing required column(s): ${missing.join(', ')}`);
    const { tz } = await tzBounds();
    const [comps, teams, venues, fields] = await Promise.all([
      q<any>(`SELECT id, lower(name) AS n, lower(short_name) AS s, default_duration_min, default_halftime_min FROM competitions`),
      q<any>(`SELECT id, lower(name) AS n, age_group, gender FROM teams`), q<any>(`SELECT id, lower(name) AS n FROM venues`), q<any>(`SELECT id, venue_id, lower(name) AS n, number FROM fields`)]);
    const errors: { row: number; message: string }[] = [];
    const valid: any[] = [];
    rows.slice(1).forEach((cells, i) => {
      const rec: Record<string, string> = {};
      header.forEach((h, k) => { rec[h] = (cells[k] ?? '').trim(); });
      const line = i + 2;
      const err = (m: string) => errors.push({ row: line, message: m });
      if (!isDateStr(rec.date)) return err(`Invalid date "${rec.date}" (use YYYY-MM-DD)`);
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(rec.time)) return err(`Invalid time "${rec.time}" (use HH:MM, 24-hour)`);
      const comp = comps.find((c) => c.n === rec.competition.toLowerCase() || c.s === rec.competition.toLowerCase());
      if (!comp) return err(`Unknown competition "${rec.competition}"`);
      const home = teams.find((t) => t.n === rec.home_team.toLowerCase());
      const away = teams.find((t) => t.n === rec.away_team.toLowerCase());
      if (!home) return err(`Unknown home team "${rec.home_team}"`);
      if (!away) return err(`Unknown away team "${rec.away_team}"`);
      if (home.id === away.id) return err('Home and away teams are the same');
      const venue = venues.find((v) => v.n === rec.venue.toLowerCase());
      if (!venue) return err(`Unknown venue "${rec.venue}"`);
      let fieldId: number | null = null;
      if (rec.field) {
        const f = fields.find((x) => x.venue_id === venue.id && (x.n === rec.field.toLowerCase() || x.number === rec.field));
        if (!f) return err(`Field "${rec.field}" not found at ${rec.venue}`);
        fieldId = f.id;
      }
      const dur = rec.duration_min ? Number(rec.duration_min) : comp.default_duration_min;
      if (!Number.isInteger(dur) || dur < 10 || dur > 240) return err('duration_min must be 10–240');
      const gender = rec.gender || home.gender;
      if (!['Boys', 'Girls', 'Men', 'Women', 'Coed'].includes(gender)) return err(`Invalid gender "${gender}"`);
      valid.push({ line, competition_id: comp.id, home: home.id, away: away.id, venue: venue.id, field: fieldId, start: zonedToUtc(rec.date, rec.time.padStart(5, '0'), tz), dur, half: rec.halftime_min ? Number(rec.halftime_min) : comp.default_halftime_min,
        age: rec.age_group || home.age_group, gender, external: rec.external_id || null, notes: rec.notes || null });
    });
    if (body.dryRun || errors.length) return { dryRun: true, valid: valid.length, errors, preview: valid.slice(0, 20).map((v) => ({ line: v.line, starts_at: v.start })) };
    for (const v of valid) await assertCompetitionScope(ctx, v.competition_id, pool);
    const created = await tx(async (db) => {
      const ids: number[] = [];
      for (const v of valid) {
        const number = await nextGameNumber(db);
        const g = await one<any>(`INSERT INTO games (org_id, game_number, external_id, competition_id, age_group, gender, home_team_id, away_team_id, starts_at, duration_min, halftime_min, venue_id, field_id, notes, created_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [ctx.me().org_id, number, v.external, v.competition_id, v.age, v.gender, v.home, v.away, v.start, v.dur, v.half, v.venue, v.field, v.notes, ctx.me().id], db);
        await ensureGamePositions(db, g.id);
        ids.push(g.id);
      }
      await audit(db, ctx, { action: 'game.import', entity: 'game', summary: `Imported ${ids.length} game(s) from CSV`, after: { ids } });
      return ids;
    });
    dataChanged(ctx, 'games');
    return { imported: created.length, errors: [] };
  });

  r.get('/api/calendar.ics', async (ctx) => {
    const { tz } = await tzBounds();
    const w = new Where();
    const refId = ctx.query.get('referee_id');
    if (!ctx.can('games.view') || ctx.query.get('mine') === '1' || (refId && Number(refId) === ctx.me().id)) {
      w.add(`EXISTS (SELECT 1 FROM assignments ma WHERE ma.game_id = g.id AND ma.referee_id = ? AND ma.published AND ma.status IN ('Pending','Accepted','Completed'))`, ctx.me().id);
    } else {
      buildGameFilters(ctx, w, tz);
    }
    w.add(`g.starts_at > now() - interval '30 days'`);
    const rows = await q<any>(`SELECT g.id, g.game_number, g.starts_at, g.duration_min, g.halftime_min, g.status, ht.name AS home, at.name AS away, c.short_name AS comp, v.name AS venue, v.address, v.city, f.name AS field,
        (SELECT a.position FROM assignments a WHERE a.game_id = g.id AND a.referee_id = $${w.params.length + 1} AND a.published LIMIT 1) AS my_position
      ${GAME_JOINS} ${w.sql} ORDER BY g.starts_at LIMIT 3000`, [...w.params, ctx.me().id]);
    const ics = toIcs('RefereeHQ Schedule', rows.map((g) => ({
      uid: `game-${g.id}@refereehq`, start: g.starts_at, end: new Date(new Date(g.starts_at).getTime() + (g.duration_min + g.halftime_min) * 60000),
      summary: `${g.my_position ? `[${g.my_position}] ` : ''}${g.home} vs ${g.away} (${g.comp})`, location: `${g.venue}${g.field ? ' — ' + g.field : ''}, ${g.address}, ${g.city}`,
      description: `Game ${g.game_number}. Status: ${g.status}. Times shown in your calendar's time zone (source: ${tz}).`, status: ['Canceled', 'Abandoned'].includes(g.status) ? 'CANCELLED' : 'CONFIRMED',
    })));
    return new FileResponse(ics, 'text/calendar; charset=utf-8', 'refereehq-schedule.ics');
  });
}
