import { Router } from '../core/http.ts';
import { q, one } from '../db/index.ts';
import { orgInfo, loadSettings } from '../core/settings.ts';
import { zonedToUtc, todayIn, addDays, weekdayOf } from '../lib/time.ts';

export async function tzBounds() {
  const org = await orgInfo();
  const tz = org?.timezone || 'America/Phoenix';
  const today = todayIn(tz);
  const wd = weekdayOf(today);
  const weekStart = addDays(today, -((wd + 6) % 7));
  const monthStart = today.slice(0, 8) + '01';
  const [y, m] = today.split('-').map(Number);
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const u = (d: string) => zonedToUtc(d, '00:00', tz);
  return { tz, today, dayStart: u(today), dayEnd: u(addDays(today, 1)), weekStart: u(weekStart), weekEnd: u(addDays(weekStart, 7)), monthStart: u(monthStart), monthEnd: u(nextMonth) };
}

export const GAME_LIST_SELECT = `
  g.id, g.game_number, g.starts_at, g.status, g.age_group, g.gender, g.is_priority, g.is_playoff, g.duration_min, g.halftime_min,
  c.id AS competition_id, c.short_name AS competition, c.name AS competition_name, c.color AS competition_color,
  ht.name AS home_team, at.name AS away_team, v.name AS venue, v.city AS venue_city, f.name AS field,
  (SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.status <> 'Canceled')::int AS positions,
  (SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.referee_id IS NOT NULL AND a.status IN ('Draft','Offered','Pending','Accepted','Completed'))::int AS filled,
  (SELECT count(*) FROM assignments a WHERE a.game_id = g.id AND a.status IN ('Accepted','Completed'))::int AS accepted`;
export const GAME_JOINS = `FROM games g JOIN competitions c ON c.id = g.competition_id JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id
  JOIN venues v ON v.id = g.venue_id LEFT JOIN fields f ON f.id = g.field_id`;

export function dashboardRoutes(r: Router) {
  r.get('/api/dashboard/admin', { perm: 'dashboard.view' }, async (ctx) => {
    const b = await tzBounds();
    const s = await loadSettings();
    const warn = Number(s.notifications.cert_expiry_warn_days ?? 60);
    const showMoney = ctx.can('payments.view_all');
    const stats = await one<any>(`
      SELECT
        (SELECT count(*) FROM users WHERE deleted_at IS NULL)::int AS total_accounts,
        (SELECT count(*) FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='referee' AND u.status='active' AND u.deleted_at IS NULL)::int AS active_referees,
        (SELECT count(*) FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='referee' AND u.status<>'active' AND u.deleted_at IS NULL)::int AS inactive_referees,
        (SELECT count(*) FROM games WHERE starts_at >= $1 AND starts_at < $2 AND archived_at IS NULL AND status NOT IN ('Canceled'))::int AS games_today,
        (SELECT count(*) FROM games WHERE starts_at >= $3 AND starts_at < $4 AND archived_at IS NULL AND status NOT IN ('Canceled'))::int AS games_week,
        (SELECT count(*) FROM games WHERE starts_at >= $5 AND starts_at < $6 AND archived_at IS NULL AND status NOT IN ('Canceled'))::int AS games_month,
        (SELECT count(*) FROM games g WHERE g.starts_at > now() AND g.archived_at IS NULL AND g.status NOT IN ('Canceled','Postponed','Completed','Abandoned')
            AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.game_id=g.id AND a.referee_id IS NOT NULL AND a.status IN ('Draft','Offered','Pending','Accepted')))::int AS unassigned_games,
        (SELECT count(*) FROM assignments a JOIN games g ON g.id=a.game_id WHERE g.starts_at > now() AND g.archived_at IS NULL AND g.status NOT IN ('Canceled','Postponed','Completed','Abandoned')
            AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled')::int AS unfilled_positions,
        (SELECT count(*) FROM assignments a JOIN games g ON g.id=a.game_id WHERE a.status = 'Pending' AND g.starts_at > now())::int AS pending_responses,
        (SELECT count(*) FROM assignments a JOIN games g ON g.id=a.game_id WHERE a.status = 'Accepted' AND g.starts_at > now())::int AS accepted_assignments,
        (SELECT count(*) FROM assignments a JOIN games g ON g.id=a.game_id WHERE a.status = 'Declined' AND g.starts_at > now())::int AS declined_assignments,
        (SELECT count(*) FROM games WHERE status = 'Completed')::int AS completed_matches,
        (SELECT count(*) FROM games WHERE status IN ('Canceled','Abandoned'))::int AS canceled_matches,
        (SELECT count(*) FROM tournaments WHERE status IN ('upcoming','in_progress'))::int AS upcoming_tournaments,
        (SELECT coalesce(sum(amount_cents),0) FROM payments WHERE status IN ('Pending Approval','Approved','Processing','On Hold','Disputed'))::bigint AS outstanding_cents,
        (SELECT coalesce(sum(amount_cents),0) FROM payments WHERE status <> 'Canceled')::bigint AS total_fees_cents,
        (SELECT count(*) FROM certifications c JOIN users u ON u.id=c.user_id WHERE c.is_primary AND u.deleted_at IS NULL AND cert_status(c.manual_status, c.expiration_date, current_date, $7) = 'Expiring Soon')::int AS expiring_certs,
        (SELECT count(*) FROM certifications c JOIN users u ON u.id=c.user_id WHERE c.is_primary AND u.deleted_at IS NULL AND cert_status(c.manual_status, c.expiration_date, current_date, $7) = 'Expired')::int AS expired_certs,
        (SELECT count(*) FROM match_reports WHERE status = 'Submitted')::int AS reports_to_review,
        (SELECT count(*) FROM assignments WHERE release_requested)::int AS release_requests`,
      [b.dayStart, b.dayEnd, b.weekStart, b.weekEnd, b.monthStart, b.monthEnd, warn]);
    if (!showMoney) { delete stats.outstanding_cents; delete stats.total_fees_cents; }

    const [monthly, growth, acceptance, coverage, payTotals, byComp, byGrade, weeklyAvail] = await Promise.all([
      q(`SELECT to_char(date_trunc('month', starts_at AT TIME ZONE $1), 'YYYY-MM') AS month,
                count(*) FILTER (WHERE status = 'Completed')::int AS completed,
                count(*) FILTER (WHERE status IN ('Canceled','Abandoned','Postponed'))::int AS canceled,
                count(*) FILTER (WHERE status NOT IN ('Completed','Canceled','Abandoned','Postponed'))::int AS scheduled
           FROM games WHERE starts_at > now() - interval '6 months' AND starts_at < now() + interval '3 months' AND archived_at IS NULL GROUP BY 1 ORDER BY 1`, [b.tz]),
      q(`WITH m AS (SELECT generate_series(date_trunc('month', now() - interval '23 months'), date_trunc('month', now()), interval '1 month') AS month)
         SELECT to_char(m.month, 'YYYY-MM') AS month,
                (SELECT count(*) FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='referee' AND u.created_at < m.month + interval '1 month' AND u.deleted_at IS NULL)::int AS total,
                (SELECT count(*) FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='referee' AND date_trunc('month', u.created_at) = m.month)::int AS new
           FROM m ORDER BY m.month`),
      q(`SELECT to_char(date_trunc('week', created_at AT TIME ZONE $1), 'YYYY-MM-DD') AS week,
                count(*) FILTER (WHERE action = 'accepted')::int AS accepted, count(*) FILTER (WHERE action = 'declined')::int AS declined
           FROM assignment_responses WHERE action IN ('accepted','declined') AND created_at > now() - interval '12 weeks' GROUP BY 1 ORDER BY 1`, [b.tz]),
      q(`SELECT to_char(date_trunc('week', g.starts_at AT TIME ZONE $1), 'YYYY-MM-DD') AS week, count(*)::int AS positions,
                count(*) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Offered','Pending','Accepted','Completed'))::int AS filled
           FROM assignments a JOIN games g ON g.id = a.game_id
          WHERE g.starts_at > now() - interval '6 weeks' AND g.starts_at < now() + interval '6 weeks' AND g.status NOT IN ('Canceled','Postponed') AND a.status <> 'Canceled' AND g.archived_at IS NULL
          GROUP BY 1 ORDER BY 1`, [b.tz]),
      showMoney ? q(`SELECT to_char(date_trunc('month', coalesce(paid_at, created_at) AT TIME ZONE $1), 'YYYY-MM') AS month,
                coalesce(sum(amount_cents) FILTER (WHERE status = 'Paid'),0)::bigint AS paid,
                coalesce(sum(amount_cents) FILTER (WHERE status IN ('Pending Approval','Approved','Processing')),0)::bigint AS pending
           FROM payments WHERE coalesce(paid_at, created_at) > now() - interval '6 months' AND status <> 'Canceled' GROUP BY 1 ORDER BY 1`, [b.tz]) : Promise.resolve([]),
      q(`SELECT c.short_name AS name, c.color, count(*)::int AS games FROM games g JOIN competitions c ON c.id = g.competition_id
          WHERE g.starts_at > now() - interval '90 days' AND g.archived_at IS NULL GROUP BY c.id ORDER BY 3 DESC LIMIT 12`),
      q(`SELECT gl.name, gl.color, count(*)::int AS assignments FROM assignments a JOIN referee_profiles rp ON rp.user_id = a.referee_id JOIN grade_levels gl ON gl.key = rp.grade
          JOIN games g ON g.id = a.game_id WHERE a.status IN ('Accepted','Completed','Pending','Draft') AND g.starts_at > now() - interval '90 days' GROUP BY gl.key ORDER BY gl.rank`),
      q(`SELECT d.wd AS weekday,
                (SELECT count(DISTINCT user_id) FROM availability WHERE kind = 'recurring' AND weekday = d.wd AND status = 'available')::int AS available,
                (SELECT count(DISTINCT user_id) FROM availability WHERE kind = 'recurring' AND weekday = d.wd AND status = 'unavailable')::int AS unavailable
           FROM generate_series(0,6) AS d(wd) ORDER BY 1`),
    ]);

    const activity = await q(`SELECT e.id, e.type, e.message, e.link, e.created_at, u.first_name || ' ' || u.last_name AS actor, u.avatar_color
      FROM activity_events e LEFT JOIN users u ON u.id = e.actor_id ORDER BY e.created_at DESC LIMIT 30`);
    const priority = await q(`SELECT ${GAME_LIST_SELECT} ${GAME_JOINS}
      WHERE g.starts_at > now() AND g.starts_at < now() + interval '21 days' AND (g.is_priority OR g.is_playoff) AND g.status NOT IN ('Canceled','Postponed') AND g.archived_at IS NULL
      ORDER BY g.starts_at LIMIT 8`);
    const urgent = await q(`SELECT ${GAME_LIST_SELECT},
        (SELECT string_agg(a.position, ', ' ORDER BY a.position) FROM assignments a WHERE a.game_id = g.id AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled') AS open_positions
      ${GAME_JOINS}
      WHERE g.starts_at > now() AND g.starts_at < now() + interval '7 days' AND g.status NOT IN ('Canceled','Postponed','Completed') AND g.archived_at IS NULL
        AND EXISTS (SELECT 1 FROM assignments a WHERE a.game_id = g.id AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled')
      ORDER BY g.starts_at LIMIT 10`);
    return { stats, charts: { monthly, growth, acceptance, coverage, payTotals, byComp, byGrade, weeklyAvail }, activity, priority, urgent, tz: b.tz };
  });

  r.get('/api/dashboard/me', async (ctx) => {
    const me = ctx.me();
    const s = await loadSettings();
    const b = await tzBounds();
    const base = `SELECT a.id AS assignment_id, a.position, a.status AS assignment_status, a.fee_cents, a.travel_cents, a.release_requested, a.decline_reason, a.published_at,
        g.id, g.game_number, g.starts_at, g.status, g.age_group, g.gender, g.duration_min, g.halftime_min, g.special_instructions, g.notes,
        c.name AS competition_name, c.short_name AS competition, c.color AS competition_color,
        ht.name AS home_team, at.name AS away_team, v.name AS venue, v.address AS venue_address, v.city AS venue_city, v.lat, v.lng, f.name AS field, f.number AS field_number,
        asg.first_name || ' ' || asg.last_name AS assignor_name, asg.id AS assignor_id,
        (SELECT json_agg(json_build_object('position', x.position, 'name', u.first_name || ' ' || u.last_name, 'status', x.status) ORDER BY x.position)
           FROM assignments x JOIN users u ON u.id = x.referee_id WHERE x.game_id = g.id AND x.id <> a.id AND x.published AND x.status IN ('Pending','Accepted','Completed')) AS crew
      FROM assignments a JOIN games g ON g.id = a.game_id JOIN competitions c ON c.id = g.competition_id
      JOIN teams ht ON ht.id = g.home_team_id JOIN teams at ON at.id = g.away_team_id JOIN venues v ON v.id = g.venue_id LEFT JOIN fields f ON f.id = g.field_id
      LEFT JOIN users asg ON asg.id = coalesce(g.assignor_id, c.assignor_user_id)
      WHERE a.referee_id = $1 AND a.published`;
    const [pending, upcoming, today, earnings, cert, reports, notifications, availabilityNext, assessments, mentorQueue] = await Promise.all([
      q(`${base} AND a.status IN ('Pending','Offered') AND g.starts_at > now() AND g.status NOT IN ('Canceled','Postponed') ORDER BY g.starts_at`, [me.id]),
      q(`${base} AND a.status = 'Accepted' AND g.starts_at > now() ORDER BY g.starts_at LIMIT 12`, [me.id]),
      q(`${base} AND a.status IN ('Accepted','Pending') AND g.starts_at >= $2 AND g.starts_at < $3 ORDER BY g.starts_at`, [me.id, b.dayStart, b.dayEnd]),
      one(`SELECT coalesce(sum(amount_cents) FILTER (WHERE status IN ('Pending Match Completion','Pending Approval','Approved','Processing','On Hold','Disputed')),0)::bigint AS pending_cents,
                  coalesce(sum(amount_cents) FILTER (WHERE status = 'Paid'),0)::bigint AS paid_cents,
                  coalesce(sum(amount_cents) FILTER (WHERE status = 'Paid' AND paid_at > date_trunc('year', now())),0)::bigint AS ytd_cents
             FROM payments WHERE referee_id = $1`, [me.id]),
      one(`SELECT classification, gl.name AS grade_name, cert_number, expiration_date, cert_status(manual_status, expiration_date, current_date, $2) AS status,
                  background_status, safeguarding_status, verification_status FROM certifications c JOIN grade_levels gl ON gl.key = c.classification
            WHERE user_id = $1 AND is_primary ORDER BY expiration_date DESC LIMIT 1`, [me.id, Number(s.notifications.cert_expiry_warn_days ?? 60)]),
      q(`SELECT mr.id, mr.status, mr.due_at, mr.submitted_at, g.id AS game_id, g.game_number, g.starts_at, ht.name AS home_team, at.name AS away_team
           FROM match_reports mr JOIN games g ON g.id = mr.game_id JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id
          WHERE mr.referee_id = $1 ORDER BY g.starts_at DESC LIMIT 6`, [me.id]),
      q(`SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 8`, [me.id]),
      one(`SELECT count(*)::int AS rules, count(*) FILTER (WHERE kind <> 'recurring' AND coalesce(end_date, date) >= current_date)::int AS upcoming_blocks FROM availability WHERE user_id = $1`, [me.id]),
      q(`SELECT a.id, a.status, a.overall_score, a.result, a.submitted_at, a.assessment_type FROM assessments a WHERE a.referee_id = $1 AND a.status IN ('Submitted','Acknowledged') ORDER BY a.submitted_at DESC LIMIT 3`, [me.id]),
      ctx.can('assessments.conduct') ? q(`SELECT a.id, a.status, a.due_date, a.assessment_type, u.first_name || ' ' || u.last_name AS referee_name, g.starts_at, g.game_number
           FROM assessments a JOIN users u ON u.id = a.referee_id LEFT JOIN games g ON g.id = a.game_id
          WHERE a.assessor_id = $1 AND a.status IN ('Assigned','Draft') ORDER BY coalesce(g.starts_at, a.created_at) LIMIT 10`, [me.id]) : Promise.resolve([]),
    ]);
    // Reports due: completed games where I was REF without a submitted report
    const reportsDue = await q(`SELECT g.id AS game_id, g.game_number, g.starts_at, ht.name AS home_team, at.name AS away_team, mr.id AS report_id, mr.status AS report_status,
        g.starts_at + ((g.duration_min + g.halftime_min) || ' minutes')::interval + ($2 || ' hours')::interval AS due_at
      FROM assignments a JOIN games g ON g.id = a.game_id JOIN teams ht ON ht.id=g.home_team_id JOIN teams at ON at.id=g.away_team_id
      LEFT JOIN match_reports mr ON mr.game_id = g.id
      WHERE a.referee_id = $1 AND a.position = 'REF' AND a.status IN ('Accepted','Completed') AND g.starts_at < now() AND g.starts_at > now() - interval '21 days'
        AND (mr.id IS NULL OR mr.status IN ('Draft','Correction Requested','Returned')) ORDER BY g.starts_at DESC`, [me.id, String(s.reports.deadline_hours ?? 24)]);
    return { pending, upcoming, today, next: upcoming[0] ?? pending[0] ?? null, earnings, cert, reports, reportsDue, notifications, availability: availabilityNext, assessments, mentorQueue, tz: b.tz };
  });
}
