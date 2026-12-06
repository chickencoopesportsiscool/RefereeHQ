/** Loads database state into the shapes the pure assignment engine works with. */
import { q, type Db, pool } from '../db/index.ts';
import { loadSettings, orgInfo } from '../core/settings.ts';
import type { Booking, EngineGame, EngineOfficial, EngineSettings, AvailRule } from './engine.ts';

export const ACTIVE_ASG = `('Draft','Offered','Pending','Accepted','Completed')`;

export async function engineSettings(): Promise<EngineSettings> {
  const s = await loadSettings();
  const org = await orgInfo();
  return {
    tz: org?.timezone || 'America/Phoenix',
    min_rest_minutes: Number(s.scheduling.min_rest_minutes ?? 30),
    travel_buffer_minutes: Number(s.scheduling.travel_buffer_minutes ?? 15),
    block_expired_certifications: s.eligibility.block_expired_certifications !== false,
    enforce_minimum_age: s.eligibility.enforce_minimum_age !== false,
    youth_requires_safeguarding: s.eligibility.youth_requires_safeguarding !== false,
    adult_competitions_min_age: Number(s.eligibility.adult_competitions_min_age ?? 18),
  };
}

export async function loadEngineGames(gameIds: number[], db: Db = pool): Promise<EngineGame[]> {
  if (!gameIds.length) return [];
  const rows = await q<any>(`
    SELECT g.id, g.starts_at, g.duration_min, g.halftime_min, g.venue_id, v.lat, v.lng, v.city, g.competition_id,
           c.level AS comp_level, c.min_referee_age, c.requires_background, c.requires_safeguarding, c.requires_fitness,
           g.age_group, g.home_team_id, g.away_team_id, ht.club_name AS home_club, at.club_name AS away_club,
           g.is_priority, g.is_playoff,
           (SELECT coalesce(json_object_agg(cp.position, json_build_object('min_grade_rank', cp.min_grade_rank, 'required', cp.required)), '{}'::json)
              FROM competition_positions cp WHERE cp.competition_id = g.competition_id) AS positions
      FROM games g JOIN venues v ON v.id = g.venue_id JOIN competitions c ON c.id = g.competition_id
      JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
     WHERE g.id = ANY($1::int[])`, [gameIds], db);
  return rows.map((r) => {
    const start = new Date(r.starts_at).getTime();
    return {
      id: r.id, start, end: start + (r.duration_min + r.halftime_min) * 60000, venue_id: r.venue_id, lat: r.lat, lng: r.lng, city: r.city,
      competition_id: r.competition_id, comp_level: r.comp_level, min_referee_age: r.min_referee_age, requires_background: r.requires_background,
      requires_safeguarding: r.requires_safeguarding, requires_fitness: r.requires_fitness, age_group: r.age_group, home_team_id: r.home_team_id,
      away_team_id: r.away_team_id, home_club: r.home_club, away_club: r.away_club, is_priority: r.is_priority, is_playoff: r.is_playoff,
      positions: r.positions || {},
    };
  });
}

export async function loadOfficials(opts: { ids?: number[]; includeMentors?: boolean; onlyActive?: boolean } = {}, db: Db = pool): Promise<EngineOfficial[]> {
  const params: unknown[] = [];
  let where = `u.deleted_at IS NULL AND (rp.user_id IS NOT NULL${opts.includeMentors === false ? '' : ` OR r.key = 'mentor'`})`;
  if (opts.ids) { params.push(opts.ids); where += ` AND u.id = ANY($${params.length}::int[])`; }
  if (opts.onlyActive) where += ` AND u.status = 'active'`;
  const base = await q<any>(`
    SELECT u.id, u.first_name || ' ' || u.last_name AS name, CASE WHEN rp.user_id IS NULL THEN 'mentor' ELSE 'referee' END AS role, u.status, u.birth_year, u.is_minor, u.city,
           rp.grade, gl.name AS grade_name, coalesce(gl.rank, 0) AS grade_rank, coalesce(rp.years_experience, 0) AS years_experience,
           rp.home_lat, rp.home_lng, coalesce(rp.preferred_travel_miles, 30) AS preferred_travel_miles, coalesce(rp.max_games_per_day, 3) AS max_games_per_day,
           coalesce(rp.preferred_positions, '{}') AS preferred_positions, coalesce(rp.preferred_competition_ids, '{}') AS preferred_competition_ids,
           coalesce(rp.preferred_cities, '{}') AS preferred_cities, rp.admin_rating
      FROM users u JOIN roles r ON r.id = u.role_id
      LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN grade_levels gl ON gl.key = rp.grade
     WHERE ${where}`, params, db);
  if (!base.length) return [];
  const ids = base.map((b) => b.id);
  const [certs, conflicts, avail, assess, posCounts] = await Promise.all([
    q<any>(`SELECT DISTINCT ON (user_id) user_id, cert_status(manual_status, expiration_date) AS status, expiration_date,
                   background_status, safeguarding_status, fitness_status
              FROM certifications WHERE user_id = ANY($1::int[]) AND is_primary ORDER BY user_id, expiration_date DESC`, [ids], db),
    q<any>(`SELECT rc.referee_id, coalesce(rc.club_name, t.club_name) AS club_name, rc.team_id, rc.reason
              FROM referee_conflicts rc LEFT JOIN teams t ON t.id = rc.team_id WHERE rc.referee_id = ANY($1::int[])`, [ids], db),
    q<any>(`SELECT user_id, kind, weekday, date, end_date, start_time, end_time, status FROM availability
             WHERE user_id = ANY($1::int[]) AND (kind = 'recurring' OR coalesce(end_date, date) >= current_date - 1)`, [ids], db),
    q<any>(`SELECT referee_id, round(avg(overall_score)::numeric, 1) AS avg FROM assessments
             WHERE status IN ('Submitted','Acknowledged') AND overall_score IS NOT NULL AND referee_id = ANY($1::int[]) GROUP BY referee_id`, [ids], db),
    q<any>(`SELECT referee_id, position, count(*)::int AS n FROM assignments
             WHERE status IN ('Accepted','Completed') AND referee_id = ANY($1::int[]) GROUP BY referee_id, position`, [ids], db),
  ]);
  const group = <T,>(rows: any[], key: string) => { const m = new Map<number, T[]>(); for (const r of rows) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key])!.push(r); } return m; };
  const certBy = new Map(certs.map((c) => [c.user_id, c]));
  const confBy = group<any>(conflicts, 'referee_id');
  const availBy = group<any>(avail, 'user_id');
  const assessBy = new Map(assess.map((a) => [a.referee_id, Number(a.avg)]));
  const posBy = group<any>(posCounts, 'referee_id');
  return base.map((b) => {
    const pc: Record<string, number> = {};
    let total = 0;
    for (const r of posBy.get(b.id) ?? []) { pc[r.position] = r.n; total += r.n; }
    const c = certBy.get(b.id);
    return {
      ...b,
      admin_rating: b.admin_rating == null ? null : Number(b.admin_rating),
      avg_assessment: assessBy.get(b.id) ?? null,
      position_counts: pc,
      total_games: total,
      cert: c ? { status: c.status, expiration_date: c.expiration_date, background_status: c.background_status, safeguarding_status: c.safeguarding_status, fitness_status: c.fitness_status } : null,
      conflicts: (confBy.get(b.id) ?? []).map((x) => ({ club_name: x.club_name, team_id: x.team_id, reason: x.reason })),
      availability: (availBy.get(b.id) ?? []) as AvailRule[],
    } as EngineOfficial;
  });
}

/** Active assignments for officials in a time window, keyed by official. Optionally exclude given assignment ids. */
export async function loadBookings(from: number, to: number, opts: { officialIds?: number[]; excludeAssignmentIds?: number[] } = {}, db: Db = pool) {
  const params: unknown[] = [new Date(from - 86400000), new Date(to + 86400000)];
  let extra = '';
  if (opts.officialIds) { params.push(opts.officialIds); extra += ` AND a.referee_id = ANY($${params.length}::int[])`; }
  if (opts.excludeAssignmentIds?.length) { params.push(opts.excludeAssignmentIds); extra += ` AND a.id <> ALL($${params.length}::int[])`; }
  const rows = await q<any>(`
    SELECT a.referee_id, a.game_id, a.position, g.starts_at, g.duration_min, g.halftime_min, g.venue_id, v.lat, v.lng,
           ht.name || ' vs ' || at.name AS label
      FROM assignments a JOIN games g ON g.id = a.game_id JOIN venues v ON v.id = g.venue_id
      JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
     WHERE a.referee_id IS NOT NULL AND a.status IN ${ACTIVE_ASG}
       AND g.status NOT IN ('Canceled','Postponed') AND g.archived_at IS NULL
       AND g.starts_at BETWEEN $1 AND $2 ${extra}`, params, db);
  const m = new Map<number, Booking[]>();
  for (const r of rows) {
    const start = new Date(r.starts_at).getTime();
    const b: Booking = { game_id: r.game_id, position: r.position, start, end: start + (r.duration_min + r.halftime_min) * 60000, venue_id: r.venue_id, lat: r.lat, lng: r.lng, label: r.label };
    if (!m.has(r.referee_id)) m.set(r.referee_id, []);
    m.get(r.referee_id)!.push(b);
  }
  return m;
}
