import { z } from 'zod';
import { Router, HttpError, parse, notFound, pageParams, Where } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { POSITIONS } from '../domain/catalog.ts';
import { evaluate, score, weekLoadOf, autoAssign, MENTOR_POSITIONS, type Booking } from '../domain/engine.ts';
import { engineSettings, loadBookings, loadEngineGames, loadOfficials } from '../domain/engineData.ts';
import {
  assignOfficial, removeAssignment, publishAssignments, respondToAssignment, requestRelease, decideRelease,
  assertGameScope, feeFor, refreshGameStatus,
} from '../domain/assignments.ts';
import { tzBounds } from './dashboard.ts';
import { zonedToUtc, isDateStr } from '../lib/time.ts';

const OPEN_SLOT = `(a.referee_id IS NULL OR a.status = 'Declined')`;

export function assignmentRoutes(r: Router) {
  // ---------- candidate picker ----------
  r.get('/api/games/:id/candidates', { perm: 'assignments.manage' }, async (ctx) => {
    const gameId = Number(ctx.params.id);
    const position = String(ctx.query.get('position') || 'REF');
    if (!(POSITIONS as readonly string[]).includes(position)) throw new HttpError(422, 'Unknown position');
    const [game] = await loadEngineGames([gameId]);
    if (!game) throw notFound('Game not found');
    const current = await one<any>(`SELECT id, referee_id FROM assignments WHERE game_id = $1 AND position = $2`, [gameId, position]);
    const officials = (await loadOfficials({ includeMentors: MENTOR_POSITIONS.has(position) })).filter((o) => MENTOR_POSITIONS.has(position) || o.role === 'referee');
    const bookings = await loadBookings(game.start, game.end, { excludeAssignmentIds: current ? [current.id] : [] });
    const st = await engineSettings();
    const search = (ctx.query.get('q') || '').toLowerCase().trim();
    const onlyEligible = ctx.query.get('eligible') === '1';
    const stats = await q<any>(`SELECT a.referee_id, max(g.starts_at) FILTER (WHERE g.starts_at < now()) AS last_game,
        count(*) FILTER (WHERE g.starts_at > now() AND a.status IN ('Pending','Accepted','Draft'))::int AS upcoming
      FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.referee_id IS NOT NULL GROUP BY a.referee_id`);
    const statBy = new Map(stats.map((s) => [s.referee_id, s]));
    const rows = officials
      .filter((o) => !search || o.name.toLowerCase().includes(search) || (o.city ?? '').toLowerCase().includes(search) || (o.grade_name ?? '').toLowerCase().includes(search))
      .map((o) => {
        const list = bookings.get(o.id) ?? [];
        const ev = evaluate(o, game, position, list, st);
        const wl = weekLoadOf(list, game);
        const sc = score(o, game, position, ev, wl);
        const s = statBy.get(o.id);
        return {
          id: o.id, name: o.name, role: o.role, status: o.status, grade: o.grade, grade_name: o.grade_name, grade_rank: o.grade_rank, city: o.city,
          years_experience: o.years_experience, total_games: o.total_games, position_games: o.position_counts[position] ?? 0,
          admin_rating: o.admin_rating, avg_assessment: o.avg_assessment, availability: ev.availability, distance_miles: ev.distanceMiles, travel_minutes: ev.travelMinutes,
          same_day: ev.sameDayCount, week_load: wl, upcoming: s?.upcoming ?? 0, last_game: s?.last_game ?? null,
          cert_status: o.cert?.status ?? null, hard: ev.hard, warnings: ev.warnings, eligible: ev.hard.length === 0, score: sc.score, breakdown: sc.breakdown,
          current: current?.referee_id === o.id,
        };
      })
      .filter((x) => !onlyEligible || x.eligible)
      .sort((a, b) => Number(b.eligible) - Number(a.eligible) || Number(b.warnings.length === 0) - Number(a.warnings.length === 0) || b.score - a.score || a.name.localeCompare(b.name));
    return { position, rows: rows.slice(0, Number(ctx.query.get('limit') || 150)), total: rows.length, distanceNote: 'Distances and travel times are straight-line estimates, not routed.' };
  });

  r.get('/api/games/:id/evaluate', { perm: 'assignments.manage' }, async (ctx) => {
    const { evaluateCandidate } = await import('../domain/assignments.ts');
    const position = String(ctx.query.get('position'));
    const cur = await one<any>(`SELECT id FROM assignments WHERE game_id = $1 AND position = $2`, [Number(ctx.params.id), position]);
    return evaluateCandidate(pool, Number(ctx.params.id), position, Number(ctx.query.get('referee_id')), cur?.id);
  });

  r.post('/api/games/:id/assign', { perm: 'assignments.manage' }, async (ctx) => {
    const body = parse(z.object({ position: z.enum(POSITIONS), referee_id: z.number().int().positive(), override_reason: z.string().max(500).nullable().optional(), fee_cents: z.number().int().min(0).max(1_000_000).nullable().optional() }), ctx.body);
    const out = await tx((db) => assignOfficial(db, ctx, { gameId: Number(ctx.params.id), position: body.position, officialId: body.referee_id, overrideReason: body.override_reason, feeCents: body.fee_cents }));
    return out;
  });

  r.post('/api/games/:id/positions', { perm: 'assignments.manage' }, async (ctx) => {
    const { position } = parse(z.object({ position: z.enum(POSITIONS) }), ctx.body);
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      await assertGameScope(ctx, id, db);
      const g = await one<any>(`SELECT competition_id, travel_cents, game_number FROM games WHERE id = $1`, [id], db);
      const fee = await feeFor(db, g.competition_id, position);
      const ins = await db.query(`INSERT INTO assignments (game_id, position, status, fee_cents, travel_cents) VALUES ($1,$2,'Unassigned',$3,$4) ON CONFLICT (game_id, position) DO UPDATE SET status = 'Unassigned' WHERE assignments.status = 'Canceled' RETURNING id`, [id, position, fee, g.travel_cents]);
      if (!ins.rowCount) throw new HttpError(409, `${position} already exists on this game.`);
      await audit(db, ctx, { action: 'assignment.position_add', entity: 'game', entityId: id, summary: `Added ${position} position to game ${g.game_number}` });
      await refreshGameStatus(db, id);
      dataChanged(ctx, 'assignments', id);
      return { ok: true };
    });
  });
  r.del('/api/assignments/:id/position', { perm: 'assignments.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      const a = await one<any>(`SELECT a.*, g.game_number FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.id = $1`, [id], db);
      if (!a) throw notFound();
      await assertGameScope(ctx, a.game_id, db);
      if (a.referee_id && !['Declined'].includes(a.status)) throw new HttpError(409, 'Remove the assigned official before deleting the position.');
      const hist = await val<number>(`SELECT count(*)::int FROM assignment_responses WHERE assignment_id = $1`, [id], db);
      if (hist) await db.query(`UPDATE assignments SET status = 'Canceled', referee_id = NULL WHERE id = $1`, [id]);
      else await db.query(`DELETE FROM assignments WHERE id = $1`, [id]);
      await audit(db, ctx, { action: 'assignment.position_remove', entity: 'game', entityId: a.game_id, summary: `Removed ${a.position} position from game ${a.game_number}` });
      await refreshGameStatus(db, a.game_id);
      dataChanged(ctx, 'assignments', a.game_id);
      return { ok: true };
    });
  });

  r.post('/api/assignments/:id/remove', { perm: 'assignments.manage' }, async (ctx) => {
    const { reason } = parse(z.object({ reason: z.string().max(500).optional() }), ctx.body);
    await tx((db) => removeAssignment(db, ctx, Number(ctx.params.id), reason));
    return { ok: true };
  });

  r.patch('/api/assignments/:id/fee', { perm: ['assignments.manage', 'payments.manage'] }, async (ctx) => {
    const body = parse(z.object({ fee_cents: z.number().int().min(0).max(1_000_000), travel_cents: z.number().int().min(0).max(100_000).optional(), reason: z.string().trim().min(3).max(500) }), ctx.body);
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      const a = await one<any>(`SELECT a.*, g.game_number FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.id = $1 FOR UPDATE OF a`, [id], db);
      if (!a) throw notFound();
      await assertGameScope(ctx, a.game_id, db);
      await db.query(`UPDATE assignments SET fee_cents = $2, travel_cents = coalesce($3, travel_cents), updated_at = now() WHERE id = $1`, [id, body.fee_cents, body.travel_cents ?? null]);
      // keep unpaid fee records in sync
      await db.query(`UPDATE payments SET amount_cents = $2, updated_at = now() WHERE assignment_id = $1 AND kind = 'match_fee' AND status IN ('Estimated','Pending Match Completion','Pending Approval')`, [id, body.fee_cents]);
      await audit(db, ctx, { action: 'assignment.fee_change', entity: 'assignment', entityId: id, summary: `Changed ${a.position} fee for game ${a.game_number}`, before: { fee_cents: a.fee_cents, travel_cents: a.travel_cents }, after: { fee_cents: body.fee_cents, travel_cents: body.travel_cents ?? a.travel_cents }, reason: body.reason });
      dataChanged(ctx, 'assignments', a.game_id);
      return { ok: true };
    });
  });

  r.post('/api/assignments/publish', { perm: 'assignments.publish' }, async (ctx) => {
    const body = parse(z.object({ assignment_ids: z.array(z.number().int()).optional(), game_ids: z.array(z.number().int()).optional(), all_drafts: z.boolean().optional() }), ctx.body);
    return tx(async (db) => {
      let ids = body.assignment_ids ?? [];
      if (body.game_ids?.length) ids = ids.concat((await q<any>(`SELECT id FROM assignments WHERE game_id = ANY($1::int[]) AND status = 'Draft' AND referee_id IS NOT NULL`, [body.game_ids], db)).map((x) => x.id));
      if (body.all_drafts) {
        const scoped = ['super_admin', 'regional_admin'].includes(ctx.me().role) ? '' : `AND (g.assignor_id = $1 OR c.assignor_user_id = $1 OR c.admin_user_id = $1)`;
        ids = ids.concat((await q<any>(`SELECT a.id FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id
          WHERE a.status = 'Draft' AND a.referee_id IS NOT NULL AND g.starts_at > now() AND g.archived_at IS NULL ${scoped}`, scoped ? [ctx.me().id] : [], db)).map((x) => x.id));
      }
      return publishAssignments(db, ctx, [...new Set(ids)]);
    });
  });

  r.post('/api/games/:id/copy-crew', { perm: 'assignments.manage' }, async (ctx) => {
    const { from_game_id, override_reason } = parse(z.object({ from_game_id: z.number().int().positive(), override_reason: z.string().max(500).optional() }), ctx.body);
    const target = Number(ctx.params.id);
    const src = await q<any>(`SELECT position, referee_id FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND status IN ('Draft','Pending','Accepted','Completed')`, [from_game_id]);
    if (!src.length) throw new HttpError(422, 'The source game has no crew to copy.');
    const results: { position: string; referee_id: number; ok: boolean; message?: string }[] = [];
    for (const s of src) {
      try {
        await tx((db) => assignOfficial(db, ctx, { gameId: target, position: s.position, officialId: s.referee_id, overrideReason: override_reason }));
        results.push({ position: s.position, referee_id: s.referee_id, ok: true });
      } catch (e: any) {
        results.push({ position: s.position, referee_id: s.referee_id, ok: false, message: e.message });
      }
    }
    return { results };
  });

  // ---------- referee-facing ----------
  r.get('/api/assignments/mine', async (ctx) => {
    const me = ctx.me();
    const w = new Where([me.id]);
    const when = ctx.query.get('when') || 'upcoming';
    if (when === 'upcoming') w.add(`g.starts_at > now() - interval '3 hours'`);
    if (when === 'past') w.add(`g.starts_at <= now()`);
    const status = ctx.query.get('status');
    if (status) w.add('a.status = ?', status);
    const { page, pageSize, offset } = pageParams(ctx.query, 50);
    const sql = `FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
      JOIN venues v ON v.id = g.venue_id LEFT JOIN fields f ON f.id = g.field_id LEFT JOIN users asg ON asg.id = coalesce(g.assignor_id, c.assignor_user_id)
      WHERE a.referee_id = $1 AND a.published ${w.and}`;
    const total = await val<number>(`SELECT count(*)::int ${sql}`, w.params);
    const rows = await q(`SELECT a.id AS assignment_id, a.position, a.status AS assignment_status, a.fee_cents, a.travel_cents, a.release_requested, a.decline_reason, a.published_at, a.responded_at,
        g.id, g.game_number, g.starts_at, g.status, g.age_group, g.gender, g.duration_min, g.halftime_min, g.special_instructions, g.home_score, g.away_score,
        c.name AS competition_name, c.short_name AS competition, c.color AS competition_color, ht.name AS home_team, at.name AS away_team,
        v.name AS venue, v.address AS venue_address, v.city AS venue_city, f.name AS field, asg.first_name || ' ' || asg.last_name AS assignor_name,
        (SELECT json_agg(json_build_object('position', x.position, 'name', u.first_name || ' ' || u.last_name, 'status', x.status) ORDER BY x.position)
           FROM assignments x JOIN users u ON u.id = x.referee_id WHERE x.game_id = g.id AND x.id <> a.id AND x.published AND x.status IN ('Pending','Accepted','Completed')) AS crew,
        (SELECT mr.status FROM match_reports mr WHERE mr.game_id = g.id) AS report_status
      ${sql} ORDER BY g.starts_at ${when === 'past' ? 'DESC' : 'ASC'} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    return { rows, total, page, pageSize };
  });

  r.post('/api/assignments/:id/respond', { perm: 'assignments.self' }, async (ctx) => {
    const body = parse(z.object({ action: z.enum(['accept', 'decline']), reason: z.string().max(500).nullable().optional() }), ctx.body);
    return tx((db) => respondToAssignment(db, ctx, Number(ctx.params.id), body.action, body.reason));
  });
  r.post('/api/assignments/:id/release', { perm: 'assignments.self' }, async (ctx) => {
    const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Please explain why you need to be released').max(500) }), ctx.body);
    await tx((db) => requestRelease(db, ctx, Number(ctx.params.id), reason));
    return { ok: true };
  });
  r.post('/api/assignments/:id/release-decision', { perm: 'assignments.publish' }, async (ctx) => {
    const body = parse(z.object({ approve: z.boolean(), note: z.string().max(500).optional() }), ctx.body);
    await tx((db) => decideRelease(db, ctx, Number(ctx.params.id), body.approve, body.note));
    return { ok: true };
  });
  r.get('/api/assignments/releases', { perm: 'assignments.view_all' }, async () => q(`SELECT a.id, a.position, a.release_reason, a.updated_at, g.id AS game_id, g.game_number, g.starts_at,
      ht.name AS home_team, at.name AS away_team, u.first_name || ' ' || u.last_name AS referee_name, u.id AS referee_id
    FROM assignments a JOIN games g ON g.id = a.game_id JOIN users u ON u.id = a.referee_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
    WHERE a.release_requested ORDER BY g.starts_at`));

  r.get('/api/assignments/summary', { perm: 'assignments.view_all' }, async () => one(`SELECT
      count(*) FILTER (WHERE a.status = 'Draft' AND a.referee_id IS NOT NULL)::int AS drafts,
      count(*) FILTER (WHERE a.status = 'Pending')::int AS pending,
      count(*) FILTER (WHERE a.status = 'Accepted')::int AS accepted,
      count(*) FILTER (WHERE a.status = 'Declined')::int AS declined,
      count(*) FILTER (WHERE a.referee_id IS NULL AND a.status = 'Unassigned')::int AS open,
      count(*) FILTER (WHERE a.release_requested)::int AS releases
    FROM assignments a JOIN games g ON g.id = a.game_id WHERE g.starts_at > now() AND g.archived_at IS NULL AND g.status NOT IN ('Canceled','Postponed','Completed')`));

  // ---------- availability lookup for a slot ----------
  r.get('/api/officials/available', { perm: 'availability.view_all' }, async (ctx) => {
    const { tz } = await tzBounds();
    const date = ctx.query.get('date');
    if (!date || !isDateStr(date)) throw new HttpError(422, 'date is required (YYYY-MM-DD)');
    const from = ctx.query.get('from') || '08:00', to = ctx.query.get('to') || '10:00';
    const start = zonedToUtc(date, from, tz).getTime(), end = zonedToUtc(date, to, tz).getTime();
    if (end <= start) throw new HttpError(422, 'End time must be after start time');
    const { availabilityFor } = await import('../domain/engine.ts');
    const officials = (await loadOfficials({ onlyActive: true, includeMentors: false }));
    const bookings = await loadBookings(start, end);
    const grade = ctx.query.get('grade');
    const city = (ctx.query.get('city') || '').toLowerCase();
    const rows = officials.filter((o) => (!grade || o.grade === grade) && (!city || (o.city ?? '').toLowerCase().includes(city))).map((o) => {
      const list = bookings.get(o.id) ?? [];
      const busy = list.some((b) => b.start < end && b.end > start);
      return { id: o.id, name: o.name, grade_name: o.grade_name, grade_rank: o.grade_rank, city: o.city, availability: availabilityFor(o.availability, { start, end }, tz), busy,
        games_that_day: list.length, cert_status: o.cert?.status ?? null };
    });
    const status = ctx.query.get('status');
    const filtered = rows.filter((x) => (status === 'available' ? x.availability === 'available' && !x.busy : status === 'free' ? x.availability !== 'unavailable' && !x.busy : true));
    filtered.sort((a, b) => (a.availability === 'available' ? 0 : a.availability === 'unknown' ? 1 : 2) - (b.availability === 'available' ? 0 : b.availability === 'unknown' ? 1 : 2) || Number(a.busy) - Number(b.busy) || b.grade_rank - a.grade_rank);
    return { rows: filtered, counts: { available: rows.filter((x) => x.availability === 'available' && !x.busy).length, unknown: rows.filter((x) => x.availability === 'unknown').length, unavailable: rows.filter((x) => x.availability === 'unavailable').length, busy: rows.filter((x) => x.busy).length } };
  });

  // ---------- automatic assigning ----------
  const scopeSchema = z.object({
    scope: z.enum(['game', 'tournament', 'competition', 'range']),
    id: z.number().int().positive().optional(),
    from: z.string().optional(), to: z.string().optional(),
    vacantOnly: z.boolean().default(true),
    positions: z.array(z.enum(POSITIONS)).optional(),
  });
  async function loadScope(ctx: any, body: z.infer<typeof scopeSchema>) {
    const { tz } = await tzBounds();
    const w = new Where();
    w.add(`g.starts_at > now()`);
    w.add(`g.archived_at IS NULL`);
    w.add(`g.status NOT IN ('Draft','Canceled','Postponed','Completed','In Progress','Abandoned')`);
    let label = '';
    if (body.scope === 'game') { if (!body.id) throw new HttpError(422, 'id required'); w.add('g.id = ?', body.id); label = 'game'; }
    if (body.scope === 'tournament') { if (!body.id) throw new HttpError(422, 'id required'); w.add('g.tournament_id = ?', body.id); label = (await one<any>('SELECT name FROM tournaments WHERE id=$1', [body.id]))?.name ?? 'tournament'; }
    if (body.scope === 'competition') { if (!body.id) throw new HttpError(422, 'id required'); w.add('g.competition_id = ?', body.id); label = (await one<any>('SELECT name FROM competitions WHERE id=$1', [body.id]))?.name ?? 'competition'; }
    if (body.from && isDateStr(body.from)) w.add('g.starts_at >= ?', zonedToUtc(body.from, '00:00', tz));
    if (body.to && isDateStr(body.to)) w.add('g.starts_at < ?', new Date(zonedToUtc(body.to, '00:00', tz).getTime() + 86400000));
    if (body.scope === 'range') { if (!body.from || !body.to) throw new HttpError(422, 'from and to dates are required'); label = `${body.from} – ${body.to}`; }
    if (!['super_admin', 'regional_admin'].includes(ctx.me().role)) w.add(`(g.assignor_id = ? OR c.assignor_user_id = ? OR c.admin_user_id = ?)`, ctx.me().id, ctx.me().id, ctx.me().id);
    const games = await q<any>(`SELECT g.id, g.game_number FROM games g JOIN competitions c ON c.id = g.competition_id ${w.sql} ORDER BY g.starts_at LIMIT 800`, w.params);
    if (body.scope === 'game' && body.id) {
      const label2 = await one<any>(`SELECT g.game_number, ht.name || ' vs ' || at.name AS m FROM games g JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE g.id = $1`, [body.id]);
      label = label2 ? `${label2.game_number} ${label2.m}` : 'game';
    }
    const ids = games.map((g) => g.id);
    const slotFilter = body.vacantOnly ? OPEN_SLOT : `(${OPEN_SLOT} OR a.status = 'Draft')`;
    const slots = ids.length ? await q<any>(`SELECT a.id, a.game_id, a.position, a.referee_id, a.status FROM assignments a WHERE a.game_id = ANY($1::int[]) AND ${slotFilter} AND a.status <> 'Canceled'
      ${body.positions?.length ? 'AND a.position = ANY($2::text[])' : ''}`, body.positions?.length ? [ids, body.positions] : [ids]) : [];
    return { ids, slots, label };
  }
  async function runEngine(slots: any[], gameIds: number[], db = pool as any) {
    const games = await loadEngineGames(gameIds, db);
    if (!games.length || !slots.length) return { proposals: [], unfilled: [], games };
    const from = Math.min(...games.map((g) => g.start)), to = Math.max(...games.map((g) => g.end));
    const officials = await loadOfficials({ onlyActive: true }, db);
    const replacing = slots.filter((s) => s.status === 'Draft').map((s) => s.id);
    const bookings: Map<number, Booking[]> = await loadBookings(from, to, { excludeAssignmentIds: replacing }, db);
    // Declined officials must not be re-proposed for the same slot
    const declined = new Map<string, number>();
    for (const s of slots) if (s.status === 'Declined' && s.referee_id) declined.set(`${s.game_id}|${s.position}`, s.referee_id);
    const st = await engineSettings();
    const result = autoAssign(games, slots.map((s) => ({ game_id: s.game_id, position: s.position })), officials.map((o) => ({ ...o })), bookings, st);
    // Remove proposals that put back an official who declined this exact slot
    result.proposals = result.proposals.filter((p) => declined.get(`${p.game_id}|${p.position}`) !== p.official_id);
    return { ...result, games };
  }

  r.post('/api/autoassign/preview', { perm: 'assignments.manage' }, async (ctx) => {
    const body = parse(scopeSchema, ctx.body);
    const { ids, slots, label } = await loadScope(ctx, body);
    const t0 = Date.now();
    const { proposals, unfilled } = await runEngine(slots, ids);
    const meta = ids.length ? await q<any>(`SELECT g.id, g.game_number, g.starts_at, ht.name AS home_team, at.name AS away_team, c.short_name AS competition, v.name AS venue
        FROM games g JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id JOIN competitions c ON c.id=g.competition_id JOIN venues v ON v.id=g.venue_id WHERE g.id = ANY($1::int[])`, [ids]) : [];
    const gm = new Map(meta.map((m) => [m.id, m]));
    return {
      label, games: ids.length, openSlots: slots.length, ms: Date.now() - t0,
      proposals: proposals.map((p) => ({ ...p, game: gm.get(p.game_id) })), unfilled: unfilled.map((u) => ({ ...u, game: gm.get(u.game_id) })),
      note: 'Proposals contain only officials with no hard restrictions and no conflict warnings. Applying creates unpublished drafts.',
    };
  });

  r.post('/api/autoassign/apply', { perm: 'assignments.manage' }, async (ctx) => {
    const body = parse(scopeSchema.extend({ proposals: z.array(z.object({ game_id: z.number().int(), position: z.enum(POSITIONS), official_id: z.number().int(), score: z.number().optional() })).min(1).max(3000) }), ctx.body);
    const result = await tx(async (db) => {
      for (const gid of [...new Set(body.proposals.map((p) => p.game_id))]) await assertGameScope(ctx, gid, db);
      const gameIds = [...new Set(body.proposals.map((p) => p.game_id))];
      // Lock affected slots and re-validate against current state
      const slots = await q<any>(`SELECT a.* FROM assignments a WHERE a.game_id = ANY($1::int[]) FOR UPDATE`, [gameIds], db);
      const slotKey = new Map(slots.map((s) => [`${s.game_id}|${s.position}`, s]));
      const games = await loadEngineGames(gameIds, db);
      const gById = new Map(games.map((g) => [g.id, g]));
      const from = Math.min(...games.map((g) => g.start)), to = Math.max(...games.map((g) => g.end));
      const targetIds = body.proposals.map((p) => slotKey.get(`${p.game_id}|${p.position}`)?.id).filter(Boolean) as number[];
      const officials = await loadOfficials({ ids: [...new Set(body.proposals.map((p) => p.official_id))] }, db);
      const oById = new Map(officials.map((o) => [o.id, o]));
      const bookings = await loadBookings(from, to, { officialIds: officials.map((o) => o.id), excludeAssignmentIds: body.vacantOnly ? [] : targetIds.filter((id) => slots.find((s) => s.id === id)?.status === 'Draft') }, db);
      const st = await engineSettings();
      const [batch] = (await db.query(`INSERT INTO auto_assign_batches (created_by, scope, scope_label, options) VALUES ($1,$2,$3,$4) RETURNING id`, [ctx.me().id, body.scope, body.scope, { vacantOnly: body.vacantOnly, scope_id: body.id, from: body.from, to: body.to }])).rows;
      const prior: any[] = [];
      const skipped: { game_id: number; position: string; reason: string }[] = [];
      let applied = 0;
      for (const p of body.proposals) {
        const slot = slotKey.get(`${p.game_id}|${p.position}`);
        const g = gById.get(p.game_id), o = oById.get(p.official_id);
        if (!slot || !g || !o) { skipped.push({ game_id: p.game_id, position: p.position, reason: 'Slot or official no longer exists' }); continue; }
        const open = !slot.referee_id || slot.status === 'Declined' || (!body.vacantOnly && slot.status === 'Draft');
        if (!open || slot.status === 'Canceled') { skipped.push({ game_id: p.game_id, position: p.position, reason: 'Position was filled in the meantime' }); continue; }
        if (slot.status === 'Declined' && slot.referee_id === o.id) { skipped.push({ game_id: p.game_id, position: p.position, reason: 'Official previously declined' }); continue; }
        const list = bookings.get(o.id) ?? [];
        const ev = evaluate(o, g, p.position, list, st);
        if (ev.hard.length || ev.warnings.length || ev.availability === 'unavailable') { skipped.push({ game_id: p.game_id, position: p.position, reason: (ev.hard[0] ?? ev.warnings[0])?.message ?? 'Unavailable' }); continue; }
        const sc = score(o, g, p.position, ev, weekLoadOf(list, g));
        prior.push({ assignment_id: slot.id, referee_id: slot.referee_id, status: slot.status, published: slot.published, suitability: slot.suitability, decline_reason: slot.decline_reason });
        await db.query(`UPDATE assignments SET referee_id = $2, status = 'Draft', published = false, published_at = NULL, responded_at = NULL, decline_reason = NULL,
            auto_batch_id = $3, suitability = $4, assigned_by = $5, override_reason = NULL, updated_at = now() WHERE id = $1`, [slot.id, o.id, batch.id, sc.score, ctx.me().id]);
        await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, reason, actor_id) VALUES ($1,$2,'auto_assigned',$3,$4)`, [slot.id, o.id, `Suitability ${sc.score}/100`, ctx.me().id]);
        list.push({ game_id: g.id, position: p.position, start: g.start, end: g.end, venue_id: g.venue_id, lat: g.lat, lng: g.lng });
        bookings.set(o.id, list);
        applied++;
      }
      await db.query(`UPDATE auto_assign_batches SET prior_state = $2::jsonb, assigned_count = $3, scope_label = $4 WHERE id = $1`, [batch.id, JSON.stringify(prior), applied, `${body.scope}${body.id ? ' #' + body.id : ''}${body.from ? ` ${body.from}–${body.to ?? ''}` : ''}`]);
      for (const gid of gameIds) await refreshGameStatus(db, gid);
      await audit(db, ctx, { action: 'assignment.auto_assign', entity: 'auto_assign_batch', entityId: batch.id, summary: `Automatic assigning created ${applied} draft assignment(s) (${skipped.length} skipped)`, after: { scope: body.scope, id: body.id, applied } });
      await activity(db, ctx, 'assignments.auto', `${ctx.me().first_name} ${ctx.me().last_name} auto-assigned ${applied} position${applied === 1 ? '' : 's'} (drafts)`, '/assignments');
      dataChanged(ctx, 'assignments');
      return { batch_id: batch.id, applied, skipped };
    });
    return result;
  });

  r.get('/api/autoassign/batches', { perm: 'assignments.manage' }, async () => q(`SELECT b.id, b.scope, b.scope_label, b.assigned_count, b.created_at, b.undone_at,
      u.first_name || ' ' || u.last_name AS created_by_name,
      (SELECT count(*) FROM assignments a WHERE a.auto_batch_id = b.id AND a.status = 'Draft')::int AS still_draft,
      (SELECT count(*) FROM assignments a WHERE a.auto_batch_id = b.id AND a.published)::int AS published
    FROM auto_assign_batches b JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC LIMIT 30`));

  r.post('/api/autoassign/batches/:id/undo', { perm: 'assignments.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    return tx(async (db) => {
      const b = await one<any>(`SELECT * FROM auto_assign_batches WHERE id = $1 FOR UPDATE`, [id], db);
      if (!b) throw notFound();
      if (b.undone_at) throw new HttpError(409, 'This operation was already undone.');
      let reverted = 0, kept = 0;
      const games = new Set<number>();
      for (const p of b.prior_state as any[]) {
        const cur = await one<any>(`SELECT id, game_id, auto_batch_id, status FROM assignments WHERE id = $1 FOR UPDATE`, [p.assignment_id], db);
        if (!cur || cur.auto_batch_id !== id || cur.status !== 'Draft') { kept++; continue; }
        await db.query(`UPDATE assignments SET referee_id = $2, status = $3, published = $4, suitability = $5, decline_reason = $6, auto_batch_id = NULL, updated_at = now() WHERE id = $1`,
          [p.assignment_id, p.referee_id, p.status, p.published, p.suitability, p.decline_reason ?? null]);
        await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, actor_id) VALUES ($1,$2,'auto_undone',$3)`, [p.assignment_id, p.referee_id, ctx.me().id]);
        games.add(cur.game_id);
        reverted++;
      }
      await db.query(`UPDATE auto_assign_batches SET undone_at = now(), undone_by = $2 WHERE id = $1`, [id, ctx.me().id]);
      for (const g of games) await refreshGameStatus(db, g);
      await audit(db, ctx, { action: 'assignment.auto_undo', entity: 'auto_assign_batch', entityId: id, summary: `Undid automatic assigning batch #${id}: ${reverted} reverted, ${kept} kept (already published or changed)` });
      dataChanged(ctx, 'assignments');
      return { reverted, kept };
    });
  });

  // reminders for pending responses
  r.post('/api/assignments/remind', { perm: 'assignments.publish' }, async (ctx) => {
    const rows = await q<any>(`SELECT DISTINCT a.referee_id FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.status = 'Pending' AND g.starts_at > now() AND g.starts_at < now() + interval '14 days'`);
    await notify(pool, ctx, rows.map((x) => x.referee_id), { type: 'reminder.pending', title: 'Reminder: you have assignments awaiting your response', body: 'Please accept or decline your pending assignments.', link: '/assignments' });
    await audit(pool, ctx, { action: 'assignment.remind', entity: 'assignment', summary: `Sent response reminders to ${rows.length} official(s)` });
    return { notified: rows.length };
  });
}
