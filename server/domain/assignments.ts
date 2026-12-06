import { q, one, type Db } from '../db/index.ts';
import { HttpError, forbidden, notFound, type Ctx } from '../core/http.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { loadSettings } from '../core/settings.ts';
import { DEFAULT_FEES, FILLED_STATUSES, PRE_MATCH_STATUSES } from './catalog.ts';
import { evaluate, score, weekLoadOf, type Issue } from './engine.ts';
import { engineSettings, loadBookings, loadEngineGames, loadOfficials } from './engineData.ts';

const ADMIN_ROLES = new Set(['super_admin', 'regional_admin']);

/** Scope check: admins manage everything; assignors/league admins manage games in their competitions or assigned to them. */
export async function assertGameScope(ctx: Ctx, gameId: number, db: Db) {
  const u = ctx.me();
  if (ADMIN_ROLES.has(u.role)) return;
  const g = await one<any>(`SELECT g.assignor_id, c.assignor_user_id, c.admin_user_id FROM games g JOIN competitions c ON c.id = g.competition_id WHERE g.id = $1`, [gameId], db);
  if (!g) throw notFound('Game not found');
  if ([g.assignor_id, g.assignor_user_id, g.admin_user_id].includes(u.id)) return;
  throw forbidden('This game belongs to a competition you do not manage.');
}
export async function assertCompetitionScope(ctx: Ctx, competitionId: number, db: Db) {
  const u = ctx.me();
  if (ADMIN_ROLES.has(u.role)) return;
  const c = await one<any>(`SELECT assignor_user_id, admin_user_id FROM competitions WHERE id = $1`, [competitionId], db);
  if (!c) throw notFound('Competition not found');
  if (c.assignor_user_id === u.id || c.admin_user_id === u.id) return;
  throw forbidden('You can only manage competitions assigned to you.');
}

export async function feeFor(db: Db, competitionId: number | null, position: string): Promise<number> {
  const r = await one<any>(
    `SELECT fee_cents FROM fee_schedules WHERE position = $2 AND (competition_id = $1 OR competition_id IS NULL)
      ORDER BY competition_id NULLS LAST LIMIT 1`, [competitionId, position], db);
  return r ? r.fee_cents : DEFAULT_FEES[position] ?? 0;
}

/** Create Unassigned slots for each required position of the game's competition. */
export async function ensureGamePositions(db: Db, gameId: number, extraPositions: string[] = []) {
  const g = await one<any>(`SELECT id, competition_id, travel_cents FROM games WHERE id = $1`, [gameId], db);
  if (!g) return;
  const req = await q<any>(`SELECT position FROM competition_positions WHERE competition_id = $1 AND required`, [g.competition_id], db);
  let positions = req.map((r) => r.position);
  if (!positions.length) positions = (await loadSettings()).assignments.default_positions || ['REF', 'AR1', 'AR2'];
  for (const p of [...new Set([...positions, ...extraPositions])]) {
    const fee = await feeFor(db, g.competition_id, p);
    await db.query(
      `INSERT INTO assignments (game_id, position, status, fee_cents, travel_cents) VALUES ($1,$2,'Unassigned',$3,$4)
       ON CONFLICT (game_id, position) DO NOTHING`, [gameId, p, fee, g.travel_cents || 0]);
  }
}

/** Derive pre-match game status from its crew. Manual statuses (Draft, Completed, Canceled, ...) are left alone. */
export async function refreshGameStatus(db: Db, gameId: number) {
  const g = await one<any>(`SELECT status FROM games WHERE id = $1`, [gameId], db);
  if (!g || !PRE_MATCH_STATUSES.includes(g.status)) return;
  const rows = await q<any>(`SELECT referee_id, status, published FROM assignments WHERE game_id = $1 AND status <> 'Canceled'`, [gameId], db);
  const total = rows.length;
  const filled = rows.filter((r) => r.referee_id && FILLED_STATUSES.includes(r.status));
  let status = 'Scheduled';
  if (filled.length === 0) status = 'Scheduled';
  else if (filled.length < total) status = 'Partially Assigned';
  else if (filled.every((r) => r.status === 'Accepted' || r.status === 'Completed')) status = 'Confirmed';
  else if (filled.every((r) => r.published)) status = 'Published';
  else status = 'Fully Assigned';
  if (status !== g.status) await db.query(`UPDATE games SET status = $2, updated_at = now() WHERE id = $1`, [gameId, status]);
}

export interface EvaluateResult { hard: Issue[]; warnings: Issue[]; score: number; breakdown: any[]; availability: string; distanceMiles: number | null }

export async function evaluateCandidate(db: Db, gameId: number, position: string, officialId: number, excludeAssignmentId?: number): Promise<EvaluateResult> {
  const [game] = await loadEngineGames([gameId], db);
  if (!game) throw notFound('Game not found');
  const [official] = await loadOfficials({ ids: [officialId] }, db);
  if (!official) throw new HttpError(422, 'Selected person is not an official.');
  const bookings = await loadBookings(game.start, game.end, { officialIds: [officialId], excludeAssignmentIds: excludeAssignmentId ? [excludeAssignmentId] : [] }, db);
  const list = bookings.get(officialId) ?? [];
  const st = await engineSettings();
  const ev = evaluate(official, game, position, list, st);
  const sc = score(official, game, position, ev, weekLoadOf(list, game));
  return { hard: ev.hard, warnings: ev.warnings, score: sc.score, breakdown: sc.breakdown, availability: ev.availability, distanceMiles: ev.distanceMiles };
}

export async function assignOfficial(db: Db, ctx: Ctx, input: { gameId: number; position: string; officialId: number; overrideReason?: string | null; feeCents?: number | null }) {
  const { gameId, position, officialId } = input;
  const game = await one<any>(`SELECT g.*, ht.name AS home, at.name AS away FROM games g JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE g.id = $1 FOR UPDATE OF g`, [gameId], db);
  if (!game) throw notFound('Game not found');
  if (['Completed', 'Canceled', 'Abandoned'].includes(game.status) || game.archived_at) throw new HttpError(422, `Cannot assign officials to a ${game.archived_at ? 'archived' : game.status.toLowerCase()} game.`);
  await assertGameScope(ctx, gameId, db);
  let asg = await one<any>(`SELECT * FROM assignments WHERE game_id = $1 AND position = $2 FOR UPDATE`, [gameId, position], db);
  if (!asg) {
    const fee = await feeFor(db, game.competition_id, position);
    asg = await one<any>(`INSERT INTO assignments (game_id, position, status, fee_cents, travel_cents) VALUES ($1,$2,'Unassigned',$3,$4) RETURNING *`, [gameId, position, fee, game.travel_cents || 0], db);
  }
  if (asg.referee_id === officialId && FILLED_STATUSES.includes(asg.status)) throw new HttpError(409, 'That official is already assigned to this position.');

  const ev = await evaluateCandidate(db, gameId, position, officialId, asg.id);
  if (ev.hard.length) throw new HttpError(422, 'This official cannot be assigned: ' + ev.hard.map((h) => h.message).join(' '), { hard: ev.hard, warnings: ev.warnings });
  const reason = input.overrideReason?.trim();
  if (ev.warnings.length) {
    if (!reason) throw new HttpError(409, 'Conflict warnings require an override reason.', { requiresOverride: true, warnings: ev.warnings });
    if (!ctx.can('assignments.override')) throw forbidden('You are not permitted to override conflict warnings.');
    if (reason.length < 5) throw new HttpError(422, 'Please provide a more descriptive override reason.');
  }

  const previous = asg.referee_id && FILLED_STATUSES.includes(asg.status) ? { referee_id: asg.referee_id, status: asg.status, published: asg.published } : null;
  const fee = input.feeCents ?? asg.fee_cents;
  const updated = await one<any>(
    `UPDATE assignments SET referee_id = $2, status = 'Draft', published = false, published_at = NULL, responded_at = NULL, decline_reason = NULL,
            release_requested = false, release_reason = NULL, override_reason = $3, assigned_by = $4, fee_cents = $5, suitability = $6,
            auto_batch_id = NULL, updated_at = now()
      WHERE id = $1 RETURNING *`, [asg.id, officialId, ev.warnings.length ? reason : null, ctx.me().id, fee, ev.score], db);

  if (previous) {
    await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, reason, actor_id) VALUES ($1,$2,'reassigned',$3,$4)`, [asg.id, previous.referee_id, 'Replaced by assignor', ctx.me().id]);
    await db.query(`UPDATE payments SET status = 'Canceled', updated_at = now() WHERE assignment_id = $1 AND status IN ('Estimated','Pending Match Completion')`, [asg.id]);
    if (previous.published) await notify(db, ctx, [previous.referee_id], { type: 'assignment.removed', title: 'Assignment removed', body: `You are no longer assigned as ${position} for ${game.home} vs ${game.away}.`, link: '/assignments' });
  }
  await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, actor_id) VALUES ($1,$2,'assigned',$3)`, [asg.id, officialId, ctx.me().id]);
  for (const w of ev.warnings) {
    await db.query(`INSERT INTO conflicts (game_id, assignment_id, referee_id, type, severity, message, overridden_by, override_reason) VALUES ($1,$2,$3,$4,'warning',$5,$6,$7)`,
      [gameId, asg.id, officialId, w.type, w.message, ctx.me().id, reason]);
  }
  const name = await one<any>(`SELECT first_name || ' ' || last_name AS n FROM users WHERE id = $1`, [officialId], db);
  await audit(db, ctx, {
    action: previous ? 'assignment.reassign' : 'assignment.create', entity: 'assignment', entityId: asg.id,
    summary: `${previous ? 'Reassigned' : 'Assigned'} ${name?.n} as ${position} for game ${game.game_number}`,
    before: previous, after: { referee_id: officialId, status: 'Draft', fee_cents: fee },
  });
  if (ev.warnings.length) {
    await audit(db, ctx, { action: 'assignment.override', entity: 'assignment', entityId: asg.id, summary: `Overrode ${ev.warnings.length} warning(s) assigning ${name?.n} to game ${game.game_number}`, after: { warnings: ev.warnings.map((w) => w.type) }, reason });
  }
  if (fee !== asg.fee_cents) {
    await audit(db, ctx, { action: 'assignment.fee_change', entity: 'assignment', entityId: asg.id, summary: `Changed ${position} fee for game ${game.game_number}`, before: { fee_cents: asg.fee_cents }, after: { fee_cents: fee } });
  }
  await refreshGameStatus(db, gameId);
  dataChanged(ctx, 'assignments', gameId);
  return { assignment: updated, evaluation: ev };
}

export async function removeAssignment(db: Db, ctx: Ctx, assignmentId: number, reason?: string) {
  const a = await one<any>(`SELECT a.*, g.game_number, g.id AS gid, ht.name AS home, at.name AS away FROM assignments a JOIN games g ON g.id = a.game_id
     JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE a.id = $1 FOR UPDATE OF a`, [assignmentId], db);
  if (!a) throw notFound('Assignment not found');
  await assertGameScope(ctx, a.game_id, db);
  if (!a.referee_id) return a;
  if (a.status === 'Completed') throw new HttpError(422, 'Completed assignments cannot be removed.');
  await db.query(`UPDATE assignments SET referee_id = NULL, status = 'Unassigned', published = false, published_at = NULL, responded_at = NULL,
      release_requested = false, override_reason = NULL, suitability = NULL, auto_batch_id = NULL, updated_at = now() WHERE id = $1`, [assignmentId]);
  await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, reason, actor_id) VALUES ($1,$2,'removed',$3,$4)`, [assignmentId, a.referee_id, reason ?? null, ctx.me().id]);
  await db.query(`UPDATE payments SET status = 'Canceled', updated_at = now() WHERE assignment_id = $1 AND status IN ('Estimated','Pending Match Completion')`, [assignmentId]);
  if (a.published) await notify(db, ctx, [a.referee_id], { type: 'assignment.removed', title: 'Assignment removed', body: `You were removed as ${a.position} for ${a.home} vs ${a.away}.${reason ? ' Reason: ' + reason : ''}`, link: '/assignments' });
  await audit(db, ctx, { action: 'assignment.remove', entity: 'assignment', entityId: assignmentId, summary: `Removed ${a.position} from game ${a.game_number}`, before: { referee_id: a.referee_id, status: a.status }, after: { referee_id: null, status: 'Unassigned' }, reason });
  await refreshGameStatus(db, a.game_id);
  dataChanged(ctx, 'assignments', a.game_id);
  return a;
}

export async function publishAssignments(db: Db, ctx: Ctx, assignmentIds: number[]) {
  if (!assignmentIds.length) return { published: 0 };
  const rows = await q<any>(`SELECT a.id, a.game_id, a.referee_id, a.position, g.game_number, g.starts_at, ht.name AS home, at.name AS away
      FROM assignments a JOIN games g ON g.id = a.game_id JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id
     WHERE a.id = ANY($1::int[]) AND a.status = 'Draft' AND a.referee_id IS NOT NULL AND g.status NOT IN ('Canceled','Completed','Abandoned') FOR UPDATE OF a`, [assignmentIds], db);
  const gameIds = [...new Set(rows.map((r) => r.game_id))];
  for (const gid of gameIds) await assertGameScope(ctx, gid, db);
  if (!rows.length) return { published: 0 };
  const hours = (await loadSettings()).assignments.acceptance_deadline_hours ?? 48;
  await db.query(`UPDATE assignments SET status = 'Pending', published = true, published_at = now(), updated_at = now() WHERE id = ANY($1::int[])`, [rows.map((r) => r.id)]);
  const params: unknown[] = [];
  const tuples = rows.map((r) => { params.push(r.id, r.referee_id, ctx.me().id); const n = params.length; return `($${n - 2},$${n - 1},'published',$${n})`; });
  await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, actor_id) VALUES ${tuples.join(',')}`, params);
  const byRef = new Map<number, any[]>();
  for (const r of rows) { if (!byRef.has(r.referee_id)) byRef.set(r.referee_id, []); byRef.get(r.referee_id)!.push(r); }
  for (const [rid, list] of byRef) {
    const first = list[0];
    await notify(db, ctx, [rid], {
      type: 'assignment.offered',
      title: list.length === 1 ? `New assignment: ${first.position} — ${first.home} vs ${first.away}` : `${list.length} new assignments published`,
      body: `Please accept or decline within ${hours} hours.`, link: '/assignments',
    });
  }
  for (const gid of gameIds) await refreshGameStatus(db, gid);
  await audit(db, ctx, { action: 'assignment.publish', entity: 'game', entityId: gameIds.length === 1 ? gameIds[0] : null, summary: `Published ${rows.length} assignment(s) across ${gameIds.length} game(s)`, after: { assignment_ids: rows.map((r) => r.id) } });
  await activity(db, ctx, 'assignments.published', `${ctx.me().first_name} ${ctx.me().last_name} published ${rows.length} assignment${rows.length === 1 ? '' : 's'}`, '/assignments');
  dataChanged(ctx, 'assignments');
  return { published: rows.length, games: gameIds.length };
}

export async function respondToAssignment(db: Db, ctx: Ctx, assignmentId: number, action: 'accept' | 'decline', reason?: string | null) {
  const me = ctx.me();
  const a = await one<any>(`SELECT a.*, g.game_number, g.status AS game_status, g.starts_at, g.assignor_id, g.tournament_id, c.assignor_user_id, ht.name AS home, at.name AS away
      FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id
      JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE a.id = $1 FOR UPDATE OF a`, [assignmentId], db);
  if (!a || a.referee_id !== me.id || !a.published) throw notFound('Assignment not found');
  if (!['Pending', 'Offered'].includes(a.status)) throw new HttpError(409, `This assignment is already ${a.status.toLowerCase()}.`);
  if (['Canceled', 'Completed', 'Abandoned'].includes(a.game_status)) throw new HttpError(409, 'This game is no longer active.');
  const status = action === 'accept' ? 'Accepted' : 'Declined';
  await db.query(`UPDATE assignments SET status = $2, responded_at = now(), decline_reason = $3, updated_at = now() WHERE id = $1`, [assignmentId, status, action === 'decline' ? reason || null : null]);
  await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, reason, actor_id) VALUES ($1,$2,$3,$4,$2)`, [assignmentId, me.id, action === 'accept' ? 'accepted' : 'declined', reason || null]);
  if (action === 'accept') {
    await db.query(`INSERT INTO payments (referee_id, assignment_id, game_id, kind, position, amount_cents, status, description)
        SELECT $1, $2, $3, 'match_fee', $4, $5, 'Pending Match Completion', $6
        WHERE NOT EXISTS (SELECT 1 FROM payments WHERE assignment_id = $2 AND kind = 'match_fee' AND status <> 'Canceled')`,
      [me.id, assignmentId, a.game_id, a.position, a.fee_cents, `${a.position} fee — game ${a.game_number}`]);
    if (a.travel_cents > 0) {
      await db.query(`INSERT INTO payments (referee_id, assignment_id, game_id, kind, position, amount_cents, status, description)
          SELECT $1, $2, $3, 'travel', $4, $5, 'Pending Match Completion', $6
          WHERE NOT EXISTS (SELECT 1 FROM payments WHERE assignment_id = $2 AND kind = 'travel' AND status <> 'Canceled')`,
        [me.id, assignmentId, a.game_id, a.position, a.travel_cents, `Travel — game ${a.game_number}`]);
    }
  }
  const who = `${me.first_name} ${me.last_name}`;
  const assignor = a.assignor_id || a.assignor_user_id;
  if (assignor) await notify(db, ctx, [assignor], {
    type: `assignment.${status.toLowerCase()}`, title: `${who} ${status.toLowerCase()} ${a.position} — ${a.home} vs ${a.away}`,
    body: action === 'decline' && reason ? `Reason: ${reason}` : undefined, link: `/games/${a.game_id}`, email: action === 'decline',
  });
  await activity(db, ctx, `assignment.${status.toLowerCase()}`, `${who} ${status.toLowerCase()} ${a.position} for ${a.home} vs ${a.away}`, `/games/${a.game_id}`);
  await refreshGameStatus(db, a.game_id);
  dataChanged(ctx, 'assignments', a.game_id);
  return { status };
}

export async function requestRelease(db: Db, ctx: Ctx, assignmentId: number, reason: string) {
  const me = ctx.me();
  const s = await loadSettings();
  if (!s.assignments.allow_release_requests) throw new HttpError(422, 'Release requests are disabled by your organization.');
  const a = await one<any>(`SELECT a.*, g.starts_at, g.assignor_id, c.assignor_user_id, ht.name AS home, at.name AS away FROM assignments a JOIN games g ON g.id=a.game_id
      JOIN competitions c ON c.id=g.competition_id JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE a.id=$1 FOR UPDATE OF a`, [assignmentId], db);
  if (!a || a.referee_id !== me.id || !a.published) throw notFound('Assignment not found');
  if (a.status !== 'Accepted') throw new HttpError(409, 'Only accepted assignments can be released.');
  if (a.release_requested) throw new HttpError(409, 'A release request is already pending.');
  await db.query(`UPDATE assignments SET release_requested = true, release_reason = $2, updated_at = now() WHERE id = $1`, [assignmentId, reason]);
  await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, reason, actor_id) VALUES ($1,$2,'release_requested',$3,$2)`, [assignmentId, me.id, reason]);
  const assignor = a.assignor_id || a.assignor_user_id;
  if (assignor) await notify(db, ctx, [assignor], { type: 'assignment.release_requested', title: `Release requested: ${me.first_name} ${me.last_name} (${a.position})`, body: `${a.home} vs ${a.away}. Reason: ${reason}`, link: `/games/${a.game_id}` });
  dataChanged(ctx, 'assignments', a.game_id);
}

export async function decideRelease(db: Db, ctx: Ctx, assignmentId: number, approve: boolean, note?: string) {
  const a = await one<any>(`SELECT a.*, g.game_number, ht.name AS home, at.name AS away FROM assignments a JOIN games g ON g.id=a.game_id
      JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE a.id=$1 FOR UPDATE OF a`, [assignmentId], db);
  if (!a || !a.release_requested) throw notFound('No pending release request');
  await assertGameScope(ctx, a.game_id, db);
  const refId = a.referee_id;
  if (approve) {
    await db.query(`UPDATE assignments SET referee_id = NULL, status = 'Unassigned', published = false, published_at = NULL, release_requested = false, updated_at = now() WHERE id = $1`, [assignmentId]);
    await db.query(`UPDATE payments SET status = 'Canceled', updated_at = now() WHERE assignment_id = $1 AND status IN ('Estimated','Pending Match Completion')`, [assignmentId]);
  } else {
    await db.query(`UPDATE assignments SET release_requested = false, updated_at = now() WHERE id = $1`, [assignmentId]);
  }
  await db.query(`INSERT INTO assignment_responses (assignment_id, referee_id, action, reason, actor_id) VALUES ($1,$2,$3,$4,$5)`, [assignmentId, refId, approve ? 'release_approved' : 'release_denied', note ?? null, ctx.me().id]);
  await notify(db, ctx, [refId], { type: 'assignment.release', title: `Release request ${approve ? 'approved' : 'denied'}`, body: `${a.position} — ${a.home} vs ${a.away}${note ? '. ' + note : ''}`, link: '/assignments' });
  await audit(db, ctx, { action: approve ? 'assignment.release_approved' : 'assignment.release_denied', entity: 'assignment', entityId: assignmentId, summary: `${approve ? 'Approved' : 'Denied'} release for ${a.position} on game ${a.game_number}`, reason: note });
  await refreshGameStatus(db, a.game_id);
  dataChanged(ctx, 'assignments', a.game_id);
}

/** Create missing payment records for completed games (idempotent). */
export async function generatePayments(db: Db, ctx: Ctx | null, gameIds?: number[]) {
  const filter = gameIds ? `AND g.id = ANY($1::int[])` : '';
  const params = gameIds ? [gameIds] : [];
  // Move fees on completed games out of "Pending Match Completion"
  const moved = await db.query(`UPDATE payments p SET status = 'Pending Approval', updated_at = now() FROM games g
      WHERE p.game_id = g.id AND g.status = 'Completed' AND p.status IN ('Pending Match Completion','Estimated') ${filter}`, params);
  const created = await db.query(`INSERT INTO payments (referee_id, assignment_id, game_id, kind, position, amount_cents, status, description)
      SELECT a.referee_id, a.id, g.id, 'match_fee', a.position, a.fee_cents, 'Pending Approval', a.position || ' fee — game ' || g.game_number
        FROM assignments a JOIN games g ON g.id = a.game_id
       WHERE g.status = 'Completed' AND a.status IN ('Accepted','Completed') AND a.referee_id IS NOT NULL ${filter}
         AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.assignment_id = a.id AND p.kind = 'match_fee' AND p.status <> 'Canceled')
      RETURNING id`, params);
  const travel = await db.query(`INSERT INTO payments (referee_id, assignment_id, game_id, kind, position, amount_cents, status, description)
      SELECT a.referee_id, a.id, g.id, 'travel', a.position, a.travel_cents, 'Pending Approval', 'Travel — game ' || g.game_number
        FROM assignments a JOIN games g ON g.id = a.game_id
       WHERE g.status = 'Completed' AND a.status IN ('Accepted','Completed') AND a.referee_id IS NOT NULL AND a.travel_cents > 0 ${filter}
         AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.assignment_id = a.id AND p.kind = 'travel' AND p.status <> 'Canceled')
      RETURNING id`, params);
  const bonus = await db.query(`INSERT INTO payments (referee_id, assignment_id, game_id, kind, position, amount_cents, status, description)
      SELECT a.referee_id, a.id, g.id, 'tournament_bonus', a.position, t.bonus_cents, 'Pending Approval', 'Tournament bonus — ' || t.name
        FROM assignments a JOIN games g ON g.id = a.game_id JOIN tournaments t ON t.id = g.tournament_id
       WHERE g.status = 'Completed' AND a.status IN ('Accepted','Completed') AND a.referee_id IS NOT NULL AND t.bonus_cents > 0 ${filter}
         AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.assignment_id = a.id AND p.kind = 'tournament_bonus' AND p.status <> 'Canceled')
      RETURNING id`, params);
  await db.query(`UPDATE assignments a SET status = 'Completed', updated_at = now() FROM games g WHERE g.id = a.game_id AND g.status = 'Completed' AND a.status = 'Accepted' ${filter}`, params);
  const total = created.rowCount + travel.rowCount + bonus.rowCount;
  if (ctx && (total || moved.rowCount)) {
    await audit(db, ctx, { action: 'payment.generate', entity: 'payment', summary: `Generated ${total} payment record(s); ${moved.rowCount} moved to Pending Approval` });
  }
  return { created: total, moved: moved.rowCount };
}

export async function completeGame(db: Db, ctx: Ctx, gameId: number, score: { home: number | null; away: number | null }) {
  const g = await one<any>(`SELECT id, status, game_number FROM games WHERE id = $1 FOR UPDATE`, [gameId], db);
  if (!g) throw notFound();
  await db.query(`UPDATE games SET status = 'Completed', home_score = coalesce($2, home_score), away_score = coalesce($3, away_score), updated_at = now() WHERE id = $1`, [gameId, score.home, score.away]);
  if (g.status !== 'Completed') await audit(db, ctx, { action: 'game.complete', entity: 'game', entityId: gameId, summary: `Game ${g.game_number} marked completed`, before: { status: g.status }, after: { status: 'Completed', ...score } });
  return generatePayments(db, ctx, [gameId]);
}

export async function cancelGame(db: Db, ctx: Ctx, gameId: number, reason: string, status: 'Canceled' | 'Postponed' | 'Abandoned' = 'Canceled') {
  const g = await one<any>(`SELECT g.*, ht.name AS home, at.name AS away FROM games g JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE g.id = $1 FOR UPDATE OF g`, [gameId], db);
  if (!g) throw notFound();
  if (g.status === 'Completed') throw new HttpError(422, 'Completed games cannot be canceled.');
  const s = await loadSettings();
  const crew = await q<any>(`SELECT * FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND status IN ('Draft','Offered','Pending','Accepted')`, [gameId], db);
  await db.query(`UPDATE games SET status = $2, canceled_at = now(), cancel_reason = $3, updated_at = now() WHERE id = $1`, [gameId, status, reason]);
  let compensated = 0;
  if (status !== 'Postponed') {
    await db.query(`UPDATE assignments SET status = 'Canceled', updated_at = now() WHERE game_id = $1 AND status IN ('Draft','Offered','Pending','Accepted','Unassigned')`, [gameId]);
    await db.query(`UPDATE payments SET status = 'Canceled', updated_at = now() WHERE game_id = $1 AND status IN ('Estimated','Pending Match Completion')`, [gameId]);
    const hoursBefore = (new Date(g.starts_at).getTime() - Date.now()) / 3600000;
    const pct = Number(s.cancellation.compensation_percent ?? 0);
    if (status === 'Abandoned' || (hoursBefore < Number(s.cancellation.compensation_window_hours ?? 24) && pct > 0)) {
      for (const a of crew.filter((c) => c.status === 'Accepted')) {
        const amt = status === 'Abandoned' ? a.fee_cents : Math.round((a.fee_cents * pct) / 100);
        await db.query(`INSERT INTO payments (referee_id, assignment_id, game_id, kind, position, amount_cents, status, description)
            SELECT $1,$2,$3,'cancellation',$4,$5,'Pending Approval',$6 WHERE NOT EXISTS (SELECT 1 FROM payments WHERE assignment_id=$2 AND kind='cancellation')`,
          [a.referee_id, a.id, gameId, a.position, amt, `${status === 'Abandoned' ? 'Abandoned match fee' : 'Late cancellation compensation'} — game ${g.game_number}`]);
        compensated++;
      }
    }
  }
  const published = crew.filter((c) => c.published).map((c) => c.referee_id);
  await notify(db, ctx, published, { type: 'game.canceled', title: `${status}: ${g.home} vs ${g.away}`, body: reason, link: `/games/${gameId}`, urgent: true, sms: true });
  await audit(db, ctx, { action: `game.${status.toLowerCase()}`, entity: 'game', entityId: gameId, summary: `Game ${g.game_number} ${status.toLowerCase()}`, before: { status: g.status }, after: { status }, reason });
  await activity(db, ctx, 'game.canceled', `${g.home} vs ${g.away} was ${status.toLowerCase()}`, `/games/${gameId}`);
  dataChanged(ctx, 'games', gameId);
  return { notified: published.length, compensated };
}
