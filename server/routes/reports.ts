import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, orderBy, Where, FileResponse, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { loadSettings } from '../core/settings.ts';
import { completeGame } from '../domain/assignments.ts';
import { toCsv } from '../lib/formats.ts';
import { tzBounds } from './dashboard.ts';
import { zonedToUtc, isDateStr, zonedParts } from '../lib/time.ts';

const SENSITIVE = ['injury_notes', 'misconduct_notes', 'team_incidents'];

function redact(ctx: Ctx, r: any) {
  if (!r) return r;
  const own = r.referee_id === ctx.me().id;
  if (!own && !ctx.can('reports.sensitive')) { for (const k of SENSITIVE) if (r[k]) r[k] = '[Restricted — requires sensitive report access]'; r.redacted = true; }
  return r;
}

const reportBody = z.object({
  home_score: z.number().int().min(0).max(99).nullable(), away_score: z.number().int().min(0).max(99).nullable(),
  ht_home_score: z.number().int().min(0).max(99).nullable().optional(), ht_away_score: z.number().int().min(0).max(99).nullable().optional(),
  completion_status: z.enum(['Completed', 'Abandoned', 'Postponed', 'Weather Interrupted', 'Terminated Early']).default('Completed'),
  duration_played: z.number().int().min(0).max(200).nullable().optional(), weather: z.string().max(200).nullable().optional(),
  weather_interruption: z.string().max(2000).nullable().optional(), team_incidents: z.string().max(4000).nullable().optional(),
  admin_issues: z.string().max(4000).nullable().optional(), injury_notes: z.string().max(4000).nullable().optional(),
  misconduct_notes: z.string().max(4000).nullable().optional(), comments: z.string().max(4000).nullable().optional(),
  cards: z.array(z.object({ team_side: z.enum(['home', 'away', 'bench']), card: z.enum(['yellow', 'second_yellow', 'red']), player: z.string().trim().min(1).max(60), minute: z.number().int().min(0).max(130).nullable().optional(), reason: z.string().trim().min(2).max(200) })).max(60).default([]),
  submit: z.boolean().default(false),
});

export function reportRoutes(r: Router) {
  r.get('/api/match-reports', async (ctx) => {
    const all = ctx.can('reports.view_all');
    if (!all && !ctx.can('reports.submit')) throw forbidden();
    const { tz } = await tzBounds();
    const w = new Where();
    if (!all) w.add('mr.referee_id = ?', ctx.me().id);
    const st = ctx.query.get('status');
    if (st === 'overdue') w.add(`mr.status IN ('Draft','Correction Requested','Returned') AND mr.due_at < now()`);
    else if (st) w.add('mr.status = ?', st);
    if (ctx.query.get('competition_id')) w.add('g.competition_id = ?', Number(ctx.query.get('competition_id')));
    if (ctx.query.get('sensitive') === '1') w.add('(mr.has_sensitive OR EXISTS (SELECT 1 FROM match_report_cards x WHERE x.report_id = mr.id AND x.card <> \'yellow\'))');
    const from = ctx.query.get('from'), to = ctx.query.get('to');
    if (from && isDateStr(from)) w.add('g.starts_at >= ?', zonedToUtc(from, '00:00', tz));
    if (to && isDateStr(to)) w.add('g.starts_at < ?', new Date(zonedToUtc(to, '00:00', tz).getTime() + 86400000));
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`(lower(g.game_number) LIKE ? OR lower(ht.name) LIKE ? OR lower(at.name) LIKE ? OR lower(u.first_name || ' ' || u.last_name) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`);
    const { page, pageSize, offset } = pageParams(ctx.query);
    const order = orderBy(ctx.query, { game: 'g.starts_at', due_at: 'mr.due_at', status: 'mr.status', referee: 'u.last_name', submitted_at: 'mr.submitted_at' }, 'g.starts_at DESC');
    const from_ = `FROM match_reports mr JOIN games g ON g.id = mr.game_id JOIN users u ON u.id = mr.referee_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id JOIN competitions c ON c.id = g.competition_id`;
    const total = await val<number>(`SELECT count(*)::int ${from_} ${w.sql}`, w.params);
    const rows = await q(`SELECT mr.id, mr.status, mr.home_score, mr.away_score, mr.completion_status, mr.due_at, mr.submitted_at, mr.reviewed_at, mr.has_sensitive, mr.referee_id,
        g.id AS game_id, g.game_number, g.starts_at, ht.name AS home_team, at.name AS away_team, c.short_name AS competition, c.color AS competition_color, u.first_name || ' ' || u.last_name AS referee_name,
        (mr.status IN ('Draft','Correction Requested','Returned') AND mr.due_at < now()) AS overdue,
        (SELECT count(*) FROM match_report_cards x WHERE x.report_id = mr.id AND x.card = 'yellow')::int AS yellows,
        (SELECT count(*) FROM match_report_cards x WHERE x.report_id = mr.id AND x.card <> 'yellow')::int AS reds
      ${from_} ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const counts = all ? await one(`SELECT count(*) FILTER (WHERE status = 'Submitted')::int AS submitted, count(*) FILTER (WHERE status IN ('Draft','Correction Requested','Returned') AND due_at < now())::int AS overdue,
        count(*) FILTER (WHERE status = 'Correction Requested')::int AS corrections, count(*) FILTER (WHERE status = 'Approved')::int AS approved,
        (SELECT count(*) FROM games g WHERE g.status = 'Completed' AND g.starts_at > now() - interval '30 days' AND NOT EXISTS (SELECT 1 FROM match_reports m2 WHERE m2.game_id = g.id))::int AS missing
      FROM match_reports`) : null;
    return { rows, total, page, pageSize, counts };
  });

  r.get('/api/match-reports/export.csv', { perm: 'reports.view_all' }, async (ctx) => {
    const { tz } = await tzBounds();
    const sens = ctx.can('reports.sensitive');
    const rows = await q<any>(`SELECT g.game_number, g.starts_at, c.short_name AS competition, ht.name AS home_team, at.name AS away_team, mr.home_score, mr.away_score, mr.ht_home_score, mr.ht_away_score,
        mr.completion_status, mr.status, u.first_name || ' ' || u.last_name AS referee, mr.submitted_at,
        (SELECT count(*) FROM match_report_cards x WHERE x.report_id = mr.id AND x.card = 'yellow')::int AS yellow_cards,
        (SELECT count(*) FROM match_report_cards x WHERE x.report_id = mr.id AND x.card <> 'yellow')::int AS red_cards, mr.comments ${sens ? ', mr.misconduct_notes, mr.injury_notes, mr.team_incidents' : ''}
      FROM match_reports mr JOIN games g ON g.id = mr.game_id JOIN users u ON u.id = mr.referee_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id JOIN competitions c ON c.id = g.competition_id
      ORDER BY g.starts_at DESC LIMIT 20000`);
    for (const r0 of rows) r0.starts_at = zonedParts(r0.starts_at, tz).date + ' ' + zonedParts(r0.starts_at, tz).time;
    await audit(pool, ctx, { action: 'export.match_reports', entity: 'match_report', summary: `Exported ${rows.length} match reports${sens ? ' (including sensitive fields)' : ''}` });
    return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', 'refereehq-match-reports.csv');
  });

  /** Report context for a game: existing report (if any) and whether the current user may file it. */
  r.get('/api/match-reports/game/:gameId', async (ctx) => {
    const gameId = Number(ctx.params.gameId);
    const g = await one<any>(`SELECT g.id, g.game_number, g.starts_at, g.status, g.duration_min, g.halftime_min, g.home_score, g.away_score, ht.name AS home_team, at.name AS away_team, c.short_name AS competition, v.name AS venue
      FROM games g JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id JOIN competitions c ON c.id = g.competition_id JOIN venues v ON v.id = g.venue_id WHERE g.id = $1`, [gameId]);
    if (!g) throw notFound();
    const filer = await one<any>(`SELECT referee_id FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND status IN ('Accepted','Completed') ORDER BY (position = 'REF') DESC, position LIMIT 1`, [gameId]);
    const mine = filer?.referee_id === ctx.me().id;
    if (!mine && !ctx.can('reports.view_all')) throw forbidden();
    const report = redact(ctx, await one(`SELECT * FROM match_reports WHERE game_id = $1`, [gameId]));
    const cards = report ? await q(`SELECT * FROM match_report_cards WHERE report_id = $1 ORDER BY minute NULLS LAST, id`, [report.id]) : [];
    const crew = await q(`SELECT a.position, u.first_name || ' ' || u.last_name AS name FROM assignments a JOIN users u ON u.id = a.referee_id WHERE a.game_id = $1 AND a.status IN ('Accepted','Completed') ORDER BY a.position`, [gameId]);
    const s = await loadSettings();
    const started = new Date(g.starts_at).getTime() < Date.now();
    return { game: g, report, cards, crew, canEdit: mine && started && (!report || ['Draft', 'Correction Requested', 'Returned'].includes(report.status)), deadlineHours: s.reports.deadline_hours, requireHalftime: s.reports.require_halftime_score };
  });

  r.put('/api/match-reports/game/:gameId', { perm: 'reports.submit' }, async (ctx) => {
    const gameId = Number(ctx.params.gameId);
    const b = parse(reportBody, ctx.body);
    const s = await loadSettings();
    return tx(async (db) => {
      const g = await one<any>(`SELECT g.*, c.assignor_user_id, ht.name AS home, at.name AS away FROM games g JOIN competitions c ON c.id = g.competition_id JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE g.id = $1`, [gameId], db);
      if (!g) throw notFound();
      const filer = await one<any>(`SELECT referee_id FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL AND status IN ('Accepted','Completed') ORDER BY (position = 'REF') DESC, position LIMIT 1`, [gameId], db);
      if (filer?.referee_id !== ctx.me().id) throw forbidden('Only the center referee of this match can file the match report.');
      if (new Date(g.starts_at).getTime() > Date.now()) throw new HttpError(422, 'Reports can be filed once the match has started.');
      if (b.submit) {
        if (b.completion_status === 'Completed' && (b.home_score == null || b.away_score == null)) throw new HttpError(422, 'Final score is required to submit.');
        if (s.reports.require_halftime_score && b.completion_status === 'Completed' && (b.ht_home_score == null || b.ht_away_score == null)) throw new HttpError(422, 'Halftime score is required to submit.');
        if (b.home_score != null && b.ht_home_score != null && (b.ht_home_score > b.home_score || (b.ht_away_score ?? 0) > (b.away_score ?? 0))) throw new HttpError(422, 'Halftime score cannot exceed the final score.');
        if (b.cards.some((c) => c.card !== 'yellow') && !b.misconduct_notes?.trim()) throw new HttpError(422, 'Send-offs require a misconduct report.');
      }
      const existing = await one<any>(`SELECT * FROM match_reports WHERE game_id = $1 FOR UPDATE`, [gameId], db);
      if (existing && !['Draft', 'Correction Requested', 'Returned'].includes(existing.status)) throw new HttpError(409, `This report is ${existing.status.toLowerCase()} and can no longer be edited.`);
      const due = new Date(new Date(g.starts_at).getTime() + (g.duration_min + g.halftime_min) * 60000 + Number(s.reports.deadline_hours ?? 24) * 3600000);
      const sensitive = !!(b.injury_notes?.trim() || b.cards.some((c) => c.card !== 'yellow'));
      const status = b.submit ? 'Submitted' : existing?.status ?? 'Draft';
      const vals = [b.home_score, b.away_score, b.ht_home_score ?? null, b.ht_away_score ?? null, b.completion_status, b.duration_played ?? null, b.weather ?? null, b.weather_interruption ?? null,
        b.team_incidents ?? null, b.admin_issues ?? null, b.injury_notes ?? null, b.misconduct_notes ?? null, b.comments ?? null, sensitive];
      let id: number;
      if (existing) {
        await db.query(`UPDATE match_reports SET home_score=$2, away_score=$3, ht_home_score=$4, ht_away_score=$5, completion_status=$6, duration_played=$7, weather=$8, weather_interruption=$9,
            team_incidents=$10, admin_issues=$11, injury_notes=$12, misconduct_notes=$13, comments=$14, has_sensitive=$15, status=$16, submitted_at = CASE WHEN $16 = 'Submitted' THEN now() ELSE submitted_at END, updated_at = now() WHERE id = $1`,
        [existing.id, ...vals, status]);
        id = existing.id;
      } else {
        const row = await one<any>(`INSERT INTO match_reports (game_id, referee_id, home_score, away_score, ht_home_score, ht_away_score, completion_status, duration_played, weather, weather_interruption,
            team_incidents, admin_issues, injury_notes, misconduct_notes, comments, has_sensitive, status, due_at, submitted_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, CASE WHEN $17 = 'Submitted' THEN now() END) RETURNING id`, [gameId, ctx.me().id, ...vals, status, due], db);
        id = row.id;
      }
      await db.query(`DELETE FROM match_report_cards WHERE report_id = $1`, [id]);
      for (const c of b.cards) await db.query(`INSERT INTO match_report_cards (report_id, team_side, card, player, minute, reason) VALUES ($1,$2,$3,$4,$5,$6)`, [id, c.team_side, c.card, c.player, c.minute ?? null, c.reason]);
      if (b.submit) {
        await db.query(`UPDATE games SET home_score = $2, away_score = $3, status = CASE WHEN $4 = 'Abandoned' THEN 'Abandoned' WHEN $4 = 'Postponed' THEN 'Postponed' ELSE status END, updated_at = now() WHERE id = $1`, [gameId, b.home_score, b.away_score, b.completion_status]);
        const assignor = g.assignor_id || g.assignor_user_id;
        if (assignor) await notify(db, ctx, [assignor], { type: 'report.submitted', title: `Match report submitted: ${g.home} vs ${g.away}`, body: sensitive ? 'Includes sensitive incident details.' : undefined, link: `/match-reports/${gameId}`, email: false });
        await activity(db, ctx, 'report.submitted', `${ctx.me().first_name} ${ctx.me().last_name} submitted a match report for ${g.home} vs ${g.away}`, `/match-reports/${gameId}`);
        await audit(db, ctx, { action: 'report.submit', entity: 'match_report', entityId: id, summary: `Submitted match report for game ${g.game_number}` });
      }
      dataChanged(ctx, 'reports', gameId);
      return { id, status };
    });
  });

  const review = (path: string, toStatus: string, needNote: boolean) => r.post(`/api/match-reports/:id/${path}`, { perm: 'reports.review' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(z.object({ notes: needNote ? z.string().trim().min(5).max(2000) : z.string().max(2000).optional() }), ctx.body);
    return tx(async (db) => {
      const mr = await one<any>(`SELECT mr.*, g.game_number, ht.name AS home, at.name AS away FROM match_reports mr JOIN games g ON g.id = mr.game_id JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id WHERE mr.id = $1 FOR UPDATE OF mr`, [id], db);
      if (!mr) throw notFound();
      if (mr.status !== 'Submitted' && !(path === 'approve' && mr.status === 'Correction Requested')) throw new HttpError(409, `Only submitted reports can be reviewed (current: ${mr.status}).`);
      await db.query(`UPDATE match_reports SET status = $2, reviewed_by = $3, reviewed_at = now(), review_notes = $4, updated_at = now() WHERE id = $1`, [id, toStatus, ctx.me().id, b.notes ?? null]);
      let pay: any = null;
      if (toStatus === 'Approved' && mr.completion_status !== 'Postponed') pay = await completeGame(db, ctx, mr.game_id, { home: mr.home_score, away: mr.away_score });
      await notify(db, ctx, [mr.referee_id], {
        type: `report.${path}`, title: toStatus === 'Approved' ? `Match report approved: ${mr.home} vs ${mr.away}` : `Match report ${toStatus === 'Returned' ? 'returned' : 'needs corrections'}: ${mr.home} vs ${mr.away}`,
        body: b.notes, link: `/match-reports/${mr.game_id}`,
      });
      await audit(db, ctx, { action: `report.${path}`, entity: 'match_report', entityId: id, summary: `${toStatus} match report for game ${mr.game_number}`, before: { status: mr.status }, after: { status: toStatus }, reason: b.notes });
      dataChanged(ctx, 'reports', mr.game_id);
      return { ok: true, payments: pay };
    });
  });
  review('approve', 'Approved', false);
  review('request-correction', 'Correction Requested', true);
  review('return', 'Returned', true);
}
