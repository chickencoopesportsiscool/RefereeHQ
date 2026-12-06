import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, Where, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, dataChanged } from '../core/events.ts';
import { tzBounds } from './dashboard.ts';
import { addDays, isDateStr, weekdayOf, zonedParts, zonedToUtc, minutesOfDay } from '../lib/time.ts';

function canEdit(ctx: Ctx, userId: number) {
  if (ctx.me().id === userId && ctx.can('availability.self')) return;
  if (ctx.can('referees.manage')) return;
  throw forbidden('You can only manage your own availability.');
}
function canView(ctx: Ctx, userId: number) {
  if (ctx.me().id === userId || ctx.can('availability.view_all')) return;
  throw forbidden();
}
const time = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM');
const ruleSchema = z.object({
  kind: z.enum(['recurring', 'date', 'vacation']),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  date: z.string().refine(isDateStr).nullable().optional(),
  end_date: z.string().refine(isDateStr).nullable().optional(),
  start_time: time.nullable().optional(), end_time: time.nullable().optional(),
  status: z.enum(['available', 'unavailable']),
  note: z.string().max(300).nullable().optional(),
}).superRefine((r, c) => {
  if (r.kind === 'recurring' && r.weekday == null) c.addIssue({ code: 'custom', path: ['weekday'], message: 'Choose a weekday' });
  if (r.kind !== 'recurring' && !r.date) c.addIssue({ code: 'custom', path: ['date'], message: 'Choose a date' });
  if (r.kind === 'vacation' && (!r.end_date || (r.date && r.end_date < r.date))) c.addIssue({ code: 'custom', path: ['end_date'], message: 'End date must be on or after the start date' });
  if ((r.start_time && !r.end_time) || (!r.start_time && r.end_time)) c.addIssue({ code: 'custom', path: ['end_time'], message: 'Provide both start and end times, or neither' });
  if (r.start_time && r.end_time && r.end_time <= r.start_time) c.addIssue({ code: 'custom', path: ['end_time'], message: 'End time must be after start time' });
});

/** Resolve one person's availability for a local date (date rules override recurring rules). */
export function dayStatus(rules: any[], date: string) {
  const wd = weekdayOf(date);
  if (rules.some((r) => r.kind === 'vacation' && date >= r.date && date <= r.end_date)) return { status: 'unavailable', label: 'Vacation', windows: [] as string[] };
  const dated = rules.filter((r) => r.kind === 'date' && r.date === date);
  const set = dated.length ? dated : rules.filter((r) => r.kind === 'recurring' && r.weekday === wd);
  if (!set.length) return { status: 'unknown', label: 'Not submitted', windows: [] };
  const unav = set.filter((r) => r.status === 'unavailable');
  const av = set.filter((r) => r.status === 'available');
  if (unav.some((r) => !r.start_time)) return { status: 'unavailable', label: 'Unavailable', windows: [] };
  const windows = av.map((r) => (r.start_time ? `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}` : 'All day'));
  if (av.length && unav.length) return { status: 'partial', label: 'Partial', windows };
  if (av.some((r) => !r.start_time || (minutesOfDay(r.start_time) <= 8 * 60 && minutesOfDay(r.end_time) >= 18 * 60))) return { status: 'available', label: 'Available', windows };
  if (av.length) return { status: 'partial', label: 'Partial', windows };
  return { status: 'unavailable', label: 'Unavailable (partial)', windows: unav.map((r) => `${r.start_time?.slice(0, 5)}–${r.end_time?.slice(0, 5)} off`) };
}

export function availabilityRoutes(r: Router) {
  r.get('/api/availability/matrix', { perm: 'availability.view_all' }, async (ctx) => {
    const { tz, today } = await tzBounds();
    const start = isDateStr(ctx.query.get('start')) ? ctx.query.get('start')! : today;
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const w = new Where();
    w.add(`u.deleted_at IS NULL AND u.status = 'active'`);
    const s = ctx.query.get('q')?.trim().toLowerCase();
    if (s) w.add(`lower(u.first_name || ' ' || u.last_name) LIKE ?`, `%${s}%`);
    if (ctx.query.get('grade')) w.add('rp.grade = ?', ctx.query.get('grade'));
    if (ctx.query.get('city')) w.add('lower(u.city) = lower(?)', ctx.query.get('city'));
    const { page, pageSize, offset } = pageParams(ctx.query, 40, 400);
    const total = await val<number>(`SELECT count(*)::int FROM users u JOIN referee_profiles rp ON rp.user_id = u.id ${w.sql}`, w.params);
    const people = await q<any>(`SELECT u.id, u.first_name || ' ' || u.last_name AS name, u.city, gl.name AS grade_name, rp.max_games_per_day
      FROM users u JOIN referee_profiles rp ON rp.user_id = u.id JOIN grade_levels gl ON gl.key = rp.grade ${w.sql} ORDER BY u.last_name, u.first_name LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const ids = people.map((p) => p.id);
    const rules = ids.length ? await q<any>(`SELECT * FROM availability WHERE user_id = ANY($1::int[])`, [ids]) : [];
    const from = zonedToUtc(days[0], '00:00', tz), to = zonedToUtc(addDays(days[6], 1), '00:00', tz);
    const booked = ids.length ? await q<any>(`SELECT a.referee_id, g.starts_at FROM assignments a JOIN games g ON g.id = a.game_id
      WHERE a.referee_id = ANY($1::int[]) AND a.status IN ('Draft','Pending','Accepted') AND g.starts_at >= $2 AND g.starts_at < $3 AND g.status NOT IN ('Canceled','Postponed')`, [ids, from, to]) : [];
    const rows = people.map((p) => {
      const pr = rules.filter((x) => x.user_id === p.id);
      return {
        ...p,
        days: days.map((d) => ({
          date: d, ...dayStatus(pr, d),
          games: booked.filter((b) => b.referee_id === p.id && zonedParts(b.starts_at, tz).date === d).length,
        })),
      };
    });
    const summary = days.map((d, i) => ({ date: d, available: rows.filter((r0) => r0.days[i].status === 'available').length, partial: rows.filter((r0) => r0.days[i].status === 'partial').length, unavailable: rows.filter((r0) => r0.days[i].status === 'unavailable').length }));
    return { days, rows, total, page, pageSize, summary };
  });

  r.get('/api/availability/:userId', async (ctx) => {
    const uid = Number(ctx.params.userId);
    canView(ctx, uid);
    const rules = await q(`SELECT * FROM availability WHERE user_id = $1 ORDER BY kind, weekday, date, start_time`, [uid]);
    const prefs = await one(`SELECT rp.max_games_per_day, rp.preferred_cities, rp.preferred_competition_ids, rp.preferred_start_time, rp.preferred_end_time, rp.preferred_travel_miles, rp.preferred_positions,
        u.first_name || ' ' || u.last_name AS name FROM users u LEFT JOIN referee_profiles rp ON rp.user_id = u.id WHERE u.id = $1`, [uid]);
    if (!prefs) throw notFound();
    const { tz, today } = await tzBounds();
    const start = isDateStr(ctx.query.get('month')) ? ctx.query.get('month')! : today.slice(0, 8) + '01';
    const days = Array.from({ length: 42 }, (_, i) => addDays(start, i - weekdayOf(start)));
    const from = zonedToUtc(days[0], '00:00', tz), to = zonedToUtc(addDays(days[41], 1), '00:00', tz);
    const games = await q<any>(`SELECT g.starts_at, a.position, a.status, ht.name || ' vs ' || at.name AS label, g.id FROM assignments a JOIN games g ON g.id = a.game_id
      JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
      WHERE a.referee_id = $1 AND a.status IN ('Pending','Accepted','Completed') AND a.published AND g.starts_at >= $2 AND g.starts_at < $3`, [uid, from, to]);
    const calendar = days.map((d) => ({ date: d, ...dayStatus(rules, d), games: games.filter((g) => zonedParts(g.starts_at, tz).date === d).map((g) => ({ id: g.id, position: g.position, label: g.label, time: zonedParts(g.starts_at, tz).time })) }));
    return { rules, preferences: prefs, calendar, tz };
  });

  r.post('/api/availability/:userId', async (ctx) => {
    const uid = Number(ctx.params.userId);
    canEdit(ctx, uid);
    const b = parse(ruleSchema, ctx.body);
    const row = await one(`INSERT INTO availability (user_id, kind, weekday, date, end_date, start_time, end_time, status, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [uid, b.kind, b.kind === 'recurring' ? b.weekday : null, b.kind === 'recurring' ? null : b.date, b.kind === 'vacation' ? b.end_date : null, b.start_time ?? null, b.end_time ?? null, b.status, b.note ?? null]);
    dataChanged(ctx, 'availability', uid);
    return row;
  });
  r.post('/api/availability/:userId/bulk-dates', async (ctx) => {
    const uid = Number(ctx.params.userId);
    canEdit(ctx, uid);
    const b = parse(z.object({ dates: z.array(z.string().refine(isDateStr)).min(1).max(120), status: z.enum(['available', 'unavailable', 'clear']), start_time: time.nullable().optional(), end_time: time.nullable().optional() }), ctx.body);
    await tx(async (db) => {
      await db.query(`DELETE FROM availability WHERE user_id = $1 AND kind = 'date' AND date = ANY($2::date[])`, [uid, b.dates]);
      if (b.status !== 'clear') for (const d of b.dates) await db.query(`INSERT INTO availability (user_id, kind, date, start_time, end_time, status) VALUES ($1,'date',$2,$3,$4,$5)`, [uid, d, b.start_time ?? null, b.end_time ?? null, b.status]);
    });
    dataChanged(ctx, 'availability', uid);
    return { ok: true, updated: b.dates.length };
  });
  r.put('/api/availability/:userId/weekly', async (ctx) => {
    const uid = Number(ctx.params.userId);
    canEdit(ctx, uid);
    const b = parse(z.object({ days: z.array(z.object({ weekday: z.number().int().min(0).max(6), status: z.enum(['available', 'unavailable', 'none']), start_time: time.nullable().optional(), end_time: time.nullable().optional() })).max(14) }), ctx.body);
    await tx(async (db) => {
      await db.query(`DELETE FROM availability WHERE user_id = $1 AND kind = 'recurring'`, [uid]);
      for (const d of b.days) if (d.status !== 'none') {
        if (d.start_time && d.end_time && d.end_time <= d.start_time) throw new HttpError(422, 'End time must be after start time');
        await db.query(`INSERT INTO availability (user_id, kind, weekday, start_time, end_time, status) VALUES ($1,'recurring',$2,$3,$4,$5)`, [uid, d.weekday, d.start_time ?? null, d.end_time ?? null, d.status]);
      }
      await audit(db, ctx, { action: 'availability.weekly', entity: 'availability', entityId: uid, summary: 'Updated recurring weekly availability' });
    });
    dataChanged(ctx, 'availability', uid);
    return { ok: true };
  });
  r.del('/api/availability/:userId/:id', async (ctx) => {
    const uid = Number(ctx.params.userId);
    canEdit(ctx, uid);
    const res = await pool.query(`DELETE FROM availability WHERE id = $1 AND user_id = $2`, [Number(ctx.params.id), uid]);
    if (!res.rowCount) throw notFound();
    dataChanged(ctx, 'availability', uid);
    return { ok: true };
  });
  r.patch('/api/availability/:userId/preferences', async (ctx) => {
    const uid = Number(ctx.params.userId);
    canEdit(ctx, uid);
    const b = parse(z.object({
      max_games_per_day: z.number().int().min(1).max(8).optional(), preferred_travel_miles: z.number().int().min(1).max(500).optional(),
      preferred_cities: z.array(z.string().max(80)).max(20).optional(), preferred_competition_ids: z.array(z.number().int()).max(40).optional(),
      preferred_start_time: time.nullable().optional(), preferred_end_time: time.nullable().optional(),
      preferred_positions: z.array(z.string()).optional(),
    }), ctx.body);
    const sets: string[] = []; const params: unknown[] = [uid];
    for (const [k, v] of Object.entries(b)) { if (v === undefined) continue; params.push(v); sets.push(`${k} = $${params.length}`); }
    if (sets.length) {
      const res = await pool.query(`UPDATE referee_profiles SET ${sets.join(', ')} WHERE user_id = $1`, params);
      if (!res.rowCount) throw notFound('Referee profile not found');
    }
    return { ok: true };
  });
}
