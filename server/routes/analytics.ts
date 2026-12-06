import { Router, HttpError, Where, FileResponse } from '../core/http.ts';
import { q } from '../db/index.ts';
import { toCsv } from '../lib/formats.ts';
import { tzBounds } from './dashboard.ts';
import { zonedToUtc, isDateStr, addDays } from '../lib/time.ts';
import { loadSettings } from '../core/settings.ts';

interface Report { title: string; description: string; columns: { key: string; label: string; type?: 'money' | 'pct' | 'number' | 'text' | 'date' }[]; rows: any[]; chart?: { type: 'bar' | 'line' | 'stacked' | 'pie'; x: string; series: { key: string; label: string }[] }; summary?: { label: string; value: string | number }[] }

export const REPORTS: { key: string; title: string; group: string }[] = [
  { key: 'referee-utilization', title: 'Referee utilization', group: 'Officials' },
  { key: 'acceptance-rates', title: 'Assignment acceptance rates', group: 'Assignments' },
  { key: 'decline-rates', title: 'Assignment decline rates', group: 'Assignments' },
  { key: 'unfilled-positions', title: 'Unfilled positions', group: 'Assignments' },
  { key: 'competition-coverage', title: 'Competition coverage', group: 'Competitions' },
  { key: 'games-per-referee', title: 'Games per referee', group: 'Officials' },
  { key: 'referee-earnings', title: 'Referee earnings', group: 'Finance' },
  { key: 'competition-costs', title: 'Competition officiating costs', group: 'Finance' },
  { key: 'tournament-costs', title: 'Tournament officiating costs', group: 'Finance' },
  { key: 'certification-compliance', title: 'Certification compliance', group: 'Compliance' },
  { key: 'referee-retention', title: 'Referee retention', group: 'Officials' },
  { key: 'registration-growth', title: 'Registration growth', group: 'Officials' },
  { key: 'report-compliance', title: 'Match report compliance', group: 'Compliance' },
  { key: 'scheduling-conflicts', title: 'Scheduling conflicts', group: 'Assignments' },
  { key: 'referee-development', title: 'Referee development', group: 'Development' },
];

export function analyticsRoutes(r: Router) {
  r.get('/api/analytics', { perm: 'analytics.view' }, async () => REPORTS);

  r.get('/api/analytics/:key', { perm: 'analytics.view' }, async (ctx) => {
    const { tz, today } = await tzBounds();
    const qy = ctx.query;
    const from = isDateStr(qy.get('from')) ? qy.get('from')! : addDays(today, -90);
    const to = isDateStr(qy.get('to')) ? qy.get('to')! : addDays(today, 30);
    const fromTs = zonedToUtc(from, '00:00', tz), toTs = zonedToUtc(addDays(to, 1), '00:00', tz);
    const money = ctx.can('payments.view_all');
    // Shared filters for game-based reports
    const gw = new Where([fromTs, toTs]);
    gw.add('g.starts_at >= $1 AND g.starts_at < $2 AND g.archived_at IS NULL');
    if (qy.get('competition_id')) gw.add('g.competition_id = ?', Number(qy.get('competition_id')));
    if (qy.get('city')) gw.add('v.city = ?', qy.get('city'));
    const rw = new Where();
    if (qy.get('grade')) rw.add('rp.grade = ?', qy.get('grade'));
    if (qy.get('state')) rw.add('u.state = ?', qy.get('state'));
    /** Referee filters, renumbered so their parameters follow `start` existing parameters. */
    const refF = (start: number) => (rw.parts.length ? ' AND ' + rw.parts.map((p) => p.replace(/\$(\d+)/g, (_, n) => '$' + (Number(n) + start))).join(' AND ') : '');
    const refFilter = refF(gw.params.length);
    const P = [...gw.params, ...rw.params];
    const G = `FROM games g JOIN venues v ON v.id = g.venue_id JOIN competitions c ON c.id = g.competition_id ${gw.sql}`;
    let rep: Report;
    switch (ctx.params.key) {
      case 'referee-utilization': {
        const rows = await q(`SELECT u.first_name || ' ' || u.last_name AS referee, gl.name AS grade, u.city,
            count(*) FILTER (WHERE a.status = 'Completed')::int AS completed, count(*) FILTER (WHERE a.status IN ('Accepted','Pending'))::int AS upcoming,
            round(sum((g.duration_min + g.halftime_min) / 60.0) FILTER (WHERE a.status = 'Completed'), 1)::float AS hours,
            count(DISTINCT (g.starts_at AT TIME ZONE '${tz.replace(/'/g, '')}')::date)::int AS match_days
          FROM assignments a JOIN games g ON g.id = a.game_id JOIN venues v ON v.id = g.venue_id JOIN users u ON u.id = a.referee_id JOIN referee_profiles rp ON rp.user_id = u.id JOIN grade_levels gl ON gl.key = rp.grade
          ${gw.sql} AND a.status IN ('Completed','Accepted','Pending') ${refFilter} GROUP BY u.id, gl.name ORDER BY completed DESC, upcoming DESC LIMIT 200`, P);
        const active = await q<any>(`SELECT count(*)::int AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'referee' AND u.status = 'active'`);
        rep = { title: 'Referee utilization', description: 'Completed and upcoming assignments per official in the selected period.', columns: [{ key: 'referee', label: 'Referee' }, { key: 'grade', label: 'Classification' }, { key: 'city', label: 'City' }, { key: 'completed', label: 'Completed', type: 'number' }, { key: 'upcoming', label: 'Upcoming', type: 'number' }, { key: 'hours', label: 'Hours', type: 'number' }, { key: 'match_days', label: 'Match days', type: 'number' }],
          rows, chart: { type: 'bar', x: 'referee', series: [{ key: 'completed', label: 'Completed' }, { key: 'upcoming', label: 'Upcoming' }] },
          summary: [{ label: 'Officials used', value: rows.length }, { label: 'Active referees', value: active[0].n }, { label: 'Utilization', value: `${Math.round((rows.length / Math.max(1, active[0].n)) * 100)}%` }] };
        break;
      }
      case 'acceptance-rates':
      case 'decline-rates': {
        const decline = ctx.params.key === 'decline-rates';
        const rows = await q(`SELECT to_char(date_trunc('week', ar.created_at AT TIME ZONE '${tz.replace(/'/g, '')}'), 'YYYY-MM-DD') AS week,
            count(*) FILTER (WHERE ar.action = 'accepted')::int AS accepted, count(*) FILTER (WHERE ar.action = 'declined')::int AS declined
          FROM assignment_responses ar JOIN assignments a ON a.id = ar.assignment_id JOIN games g ON g.id = a.game_id JOIN venues v ON v.id = g.venue_id
          JOIN users u ON u.id = ar.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id
          WHERE ar.action IN ('accepted','declined') AND ar.created_at >= $1 AND ar.created_at < $2 ${gw.and.replace('g.starts_at >= $1 AND g.starts_at < $2 AND g.archived_at IS NULL', 'true')} ${refFilter} GROUP BY 1 ORDER BY 1`, P);
        for (const x of rows as any[]) { const t = x.accepted + x.declined; x.rate = t ? Math.round(((decline ? x.declined : x.accepted) / t) * 1000) / 10 : null; }
        const reasons = decline ? await q(`SELECT coalesce(nullif(ar.reason, ''), 'No reason given') AS reason, count(*)::int AS n FROM assignment_responses ar WHERE ar.action = 'declined' AND ar.created_at >= $1 AND ar.created_at < $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, [fromTs, toTs]) : [];
        const tot = (rows as any[]).reduce((s, x) => ({ a: s.a + x.accepted, d: s.d + x.declined }), { a: 0, d: 0 });
        rep = { title: decline ? 'Assignment decline rates' : 'Assignment acceptance rates', description: 'Weekly responses to published assignments.', columns: [{ key: 'week', label: 'Week of', type: 'date' }, { key: 'accepted', label: 'Accepted', type: 'number' }, { key: 'declined', label: 'Declined', type: 'number' }, { key: 'rate', label: decline ? 'Decline rate' : 'Acceptance rate', type: 'pct' }],
          rows, chart: { type: 'line', x: 'week', series: [{ key: 'rate', label: decline ? 'Decline %' : 'Acceptance %' }] },
          summary: [{ label: 'Accepted', value: tot.a }, { label: 'Declined', value: tot.d }, { label: decline ? 'Decline rate' : 'Acceptance rate', value: `${tot.a + tot.d ? Math.round(((decline ? tot.d : tot.a) / (tot.a + tot.d)) * 1000) / 10 : 0}%` },
            ...(reasons as any[]).slice(0, 4).map((x) => ({ label: x.reason, value: x.n }))] };
        break;
      }
      case 'unfilled-positions': {
        const rows = await q(`SELECT c.short_name AS competition, a.position, count(*)::int AS open, min(g.starts_at) AS next_game
          ${G.replace('FROM games g', 'FROM assignments a JOIN games g ON g.id = a.game_id')} AND g.status NOT IN ('Canceled','Postponed','Completed') AND g.starts_at > now() AND (a.referee_id IS NULL OR a.status = 'Declined') AND a.status <> 'Canceled'
          GROUP BY 1, 2 ORDER BY 3 DESC`, gw.params);
        rep = { title: 'Unfilled positions', description: 'Open or declined positions on upcoming games in the period.', columns: [{ key: 'competition', label: 'Competition' }, { key: 'position', label: 'Position' }, { key: 'open', label: 'Open', type: 'number' }, { key: 'next_game', label: 'Next game', type: 'date' }],
          rows, chart: { type: 'bar', x: 'competition', series: [{ key: 'open', label: 'Open positions' }] }, summary: [{ label: 'Open positions', value: (rows as any[]).reduce((s, x) => s + x.open, 0) }] };
        break;
      }
      case 'competition-coverage': {
        const rows = await q(`SELECT c.short_name AS competition, c.name, count(DISTINCT g.id)::int AS games, count(a.*)::int AS positions,
            count(a.*) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Pending','Accepted','Completed'))::int AS filled,
            count(a.*) FILTER (WHERE a.status IN ('Accepted','Completed'))::int AS confirmed
          ${G.replace('FROM games g', 'FROM games g LEFT JOIN assignments a ON a.game_id = g.id AND a.status <> \'Canceled\'')} AND g.status NOT IN ('Canceled','Postponed') GROUP BY c.id ORDER BY games DESC`, gw.params);
        for (const x of rows as any[]) { x.coverage = x.positions ? Math.round((x.filled / x.positions) * 1000) / 10 : null; x.confirmed_pct = x.positions ? Math.round((x.confirmed / x.positions) * 1000) / 10 : null; }
        rep = { title: 'Competition coverage', description: 'Share of positions filled per competition.', columns: [{ key: 'competition', label: 'Competition' }, { key: 'games', label: 'Games', type: 'number' }, { key: 'positions', label: 'Positions', type: 'number' }, { key: 'filled', label: 'Filled', type: 'number' }, { key: 'coverage', label: 'Coverage', type: 'pct' }, { key: 'confirmed_pct', label: 'Confirmed', type: 'pct' }],
          rows, chart: { type: 'bar', x: 'competition', series: [{ key: 'coverage', label: 'Coverage %' }, { key: 'confirmed_pct', label: 'Confirmed %' }] } };
        break;
      }
      case 'games-per-referee': {
        const rows = await q(`WITH per AS (SELECT u.id, count(a.id) FILTER (WHERE a.status IN ('Completed','Accepted') AND g.id IS NOT NULL)::int AS n
            FROM users u JOIN roles r ON r.id = u.role_id JOIN referee_profiles rp ON rp.user_id = u.id
            LEFT JOIN assignments a ON a.referee_id = u.id LEFT JOIN games g ON g.id = a.game_id AND g.starts_at >= $1 AND g.starts_at < $2
            WHERE r.key = 'referee' AND u.status = 'active' ${refF(2)} GROUP BY u.id)
          SELECT b.bucket, count(per.id)::int AS referees FROM (VALUES (1,'0'),(2,'1–2'),(3,'3–5'),(4,'6–10'),(5,'11–20'),(6,'21+')) b(o, bucket)
          LEFT JOIN per ON (CASE WHEN per.n = 0 THEN 1 WHEN per.n <= 2 THEN 2 WHEN per.n <= 5 THEN 3 WHEN per.n <= 10 THEN 4 WHEN per.n <= 20 THEN 5 ELSE 6 END) = b.o GROUP BY b.o, b.bucket ORDER BY b.o`, [fromTs, toTs, ...rw.params]);
        rep = { title: 'Games per referee', description: 'Distribution of active referees by number of games in the period.', columns: [{ key: 'bucket', label: 'Games' }, { key: 'referees', label: 'Referees', type: 'number' }], rows, chart: { type: 'bar', x: 'bucket', series: [{ key: 'referees', label: 'Referees' }] } };
        break;
      }
      case 'referee-earnings': {
        if (!money) throw new HttpError(403, 'Financial reports require payment access.');
        const rows = await q(`SELECT u.first_name || ' ' || u.last_name AS referee, gl.name AS grade, count(*) FILTER (WHERE p.kind = 'match_fee')::int AS games,
            coalesce(sum(p.amount_cents) FILTER (WHERE p.status = 'Paid'),0)::bigint AS paid, coalesce(sum(p.amount_cents) FILTER (WHERE p.status NOT IN ('Paid','Canceled')),0)::bigint AS pending
          FROM payments p JOIN users u ON u.id = p.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN grade_levels gl ON gl.key = rp.grade LEFT JOIN games g ON g.id = p.game_id
          WHERE coalesce(g.starts_at, p.created_at) >= $1 AND coalesce(g.starts_at, p.created_at) < $2 AND p.status <> 'Canceled' ${qy.get('competition_id') ? `AND g.competition_id = ${Number(qy.get('competition_id'))}` : ''} ${refF(2)}
          GROUP BY u.id, gl.name ORDER BY coalesce(sum(p.amount_cents),0) DESC LIMIT 300`, [fromTs, toTs, ...rw.params]);
        const tot = (rows as any[]).reduce((s, x) => ({ p: s.p + Number(x.paid), q: s.q + Number(x.pending) }), { p: 0, q: 0 });
        rep = { title: 'Referee earnings', description: 'Earnings per official for games in the period (simulated payments).', columns: [{ key: 'referee', label: 'Referee' }, { key: 'grade', label: 'Classification' }, { key: 'games', label: 'Games', type: 'number' }, { key: 'paid', label: 'Paid', type: 'money' }, { key: 'pending', label: 'Pending', type: 'money' }],
          rows, chart: { type: 'stacked', x: 'referee', series: [{ key: 'paid', label: 'Paid' }, { key: 'pending', label: 'Pending' }] }, summary: [{ label: 'Total paid', value: `$${(tot.p / 100).toFixed(2)}` }, { label: 'Total pending', value: `$${(tot.q / 100).toFixed(2)}` }] };
        break;
      }
      case 'competition-costs':
      case 'tournament-costs': {
        if (!money) throw new HttpError(403, 'Financial reports require payment access.');
        const byT = ctx.params.key === 'tournament-costs';
        const rows = await q(`SELECT ${byT ? 't.name' : 'c.short_name'} AS name, count(DISTINCT g.id)::int AS games,
            coalesce(sum(a.fee_cents + a.travel_cents) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Pending','Accepted','Completed')),0)::bigint AS crew_cost,
            (SELECT coalesce(sum(p.amount_cents),0) FROM payments p JOIN games g2 ON g2.id = p.game_id WHERE ${byT ? 'g2.tournament_id = t.id' : 'g2.competition_id = c.id'} AND g2.starts_at >= $1 AND g2.starts_at < $2 AND p.status <> 'Canceled')::bigint AS payments
          ${G.replace('FROM games g', `FROM games g LEFT JOIN assignments a ON a.game_id = g.id${byT ? ' JOIN tournaments t ON t.id = g.tournament_id' : ''}`)} GROUP BY ${byT ? 't.id' : 'c.id'} ORDER BY crew_cost DESC`, gw.params);
        for (const x of rows as any[]) x.per_game = x.games ? Math.round(Number(x.crew_cost) / x.games) : 0;
        rep = { title: byT ? 'Tournament officiating costs' : 'Competition officiating costs', description: 'Scheduled crew fees and recorded payments for games in the period.', columns: [{ key: 'name', label: byT ? 'Tournament' : 'Competition' }, { key: 'games', label: 'Games', type: 'number' }, { key: 'crew_cost', label: 'Crew fees', type: 'money' }, { key: 'payments', label: 'Payments recorded', type: 'money' }, { key: 'per_game', label: 'Per game', type: 'money' }],
          rows, chart: { type: 'bar', x: 'name', series: [{ key: 'crew_cost', label: 'Crew fees' }] } };
        break;
      }
      case 'certification-compliance': {
        const warn = Number((await loadSettings()).notifications.cert_expiry_warn_days ?? 60);
        const rows = await q(`SELECT gl.name AS classification, count(*)::int AS total,
            count(*) FILTER (WHERE cert_status(c.manual_status, c.expiration_date, current_date, $1) = 'Active')::int AS active,
            count(*) FILTER (WHERE cert_status(c.manual_status, c.expiration_date, current_date, $1) = 'Expiring Soon')::int AS expiring,
            count(*) FILTER (WHERE cert_status(c.manual_status, c.expiration_date, current_date, $1) = 'Expired')::int AS expired,
            count(*) FILTER (WHERE c.background_status <> 'cleared' AND c.background_status <> 'not_required')::int AS background_gaps,
            count(*) FILTER (WHERE c.safeguarding_status <> 'complete' AND c.safeguarding_status <> 'not_required')::int AS safeguarding_gaps
          FROM certifications c JOIN users u ON u.id = c.user_id JOIN grade_levels gl ON gl.key = c.classification LEFT JOIN referee_profiles rp ON rp.user_id = u.id
          WHERE c.is_primary AND u.deleted_at IS NULL ${refF(1)} GROUP BY gl.name, gl.rank ORDER BY gl.rank`, [warn, ...rw.params]);
        for (const x of rows as any[]) x.compliance = x.total ? Math.round(((x.active + x.expiring) / x.total) * 1000) / 10 : null;
        rep = { title: 'Certification compliance', description: `Certification status by classification (expiring = within ${warn} days). Seeded certifications are simulated.`, columns: [{ key: 'classification', label: 'Classification' }, { key: 'total', label: 'Total', type: 'number' }, { key: 'active', label: 'Active', type: 'number' }, { key: 'expiring', label: 'Expiring', type: 'number' }, { key: 'expired', label: 'Expired', type: 'number' }, { key: 'background_gaps', label: 'Background gaps', type: 'number' }, { key: 'safeguarding_gaps', label: 'Safeguarding gaps', type: 'number' }, { key: 'compliance', label: 'Compliance', type: 'pct' }],
          rows, chart: { type: 'stacked', x: 'classification', series: [{ key: 'active', label: 'Active' }, { key: 'expiring', label: 'Expiring' }, { key: 'expired', label: 'Expired' }] } };
        break;
      }
      case 'referee-retention': {
        const rows = await q(`WITH m AS (SELECT generate_series(date_trunc('month', $1::timestamptz - interval '5 months'), date_trunc('month', $2::timestamptz), interval '1 month') AS month),
          act AS (SELECT DISTINCT a.referee_id, date_trunc('month', g.starts_at) AS month FROM assignments a JOIN games g ON g.id = a.game_id WHERE a.status = 'Completed')
          SELECT to_char(m.month, 'YYYY-MM') AS month, (SELECT count(*) FROM act WHERE act.month = m.month)::int AS active,
            (SELECT count(*) FROM act a1 WHERE a1.month = m.month AND EXISTS (SELECT 1 FROM act a0 WHERE a0.referee_id = a1.referee_id AND a0.month = m.month - interval '1 month'))::int AS retained,
            (SELECT count(*) FROM act a0 WHERE a0.month = m.month - interval '1 month')::int AS prior
          FROM m ORDER BY m.month`, [fromTs, toTs]);
        for (const x of rows as any[]) x.retention = x.prior ? Math.round((x.retained / x.prior) * 1000) / 10 : null;
        rep = { title: 'Referee retention', description: 'Officials who worked a completed game in consecutive months.', columns: [{ key: 'month', label: 'Month' }, { key: 'active', label: 'Active officials', type: 'number' }, { key: 'retained', label: 'Retained from prior month', type: 'number' }, { key: 'retention', label: 'Retention', type: 'pct' }],
          rows, chart: { type: 'line', x: 'month', series: [{ key: 'retention', label: 'Retention %' }] } };
        break;
      }
      case 'registration-growth': {
        const rows = await q(`WITH m AS (SELECT generate_series(date_trunc('month', $1::timestamptz - interval '11 months'), date_trunc('month', $2::timestamptz), interval '1 month') AS month)
          SELECT to_char(m.month, 'YYYY-MM') AS month,
            (SELECT count(*) FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id WHERE r.key = 'referee' AND date_trunc('month', u.created_at) = m.month ${refF(2)})::int AS new_referees,
            (SELECT count(*) FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id WHERE r.key = 'referee' AND u.created_at < m.month + interval '1 month' AND u.deleted_at IS NULL ${refF(2)})::int AS total
          FROM m ORDER BY m.month`, [fromTs, toTs, ...rw.params]);
        rep = { title: 'Registration growth', description: 'New and cumulative referee registrations by month.', columns: [{ key: 'month', label: 'Month' }, { key: 'new_referees', label: 'New', type: 'number' }, { key: 'total', label: 'Total', type: 'number' }], rows, chart: { type: 'line', x: 'month', series: [{ key: 'total', label: 'Total' }, { key: 'new_referees', label: 'New' }] } };
        break;
      }
      case 'report-compliance': {
        const rows = await q(`SELECT to_char(date_trunc('month', g.starts_at AT TIME ZONE '${tz.replace(/'/g, '')}'), 'YYYY-MM') AS month, count(*)::int AS completed_games,
            count(mr.id) FILTER (WHERE mr.submitted_at IS NOT NULL AND mr.submitted_at <= mr.due_at)::int AS on_time,
            count(mr.id) FILTER (WHERE mr.submitted_at IS NOT NULL AND mr.submitted_at > mr.due_at)::int AS late,
            count(*) FILTER (WHERE mr.id IS NULL OR mr.submitted_at IS NULL)::int AS missing
          ${G} AND g.status = 'Completed' AND g.starts_at < now() GROUP BY 1 ORDER BY 1`.replace(`${G}`, `FROM games g JOIN venues v ON v.id = g.venue_id JOIN competitions c ON c.id = g.competition_id LEFT JOIN match_reports mr ON mr.game_id = g.id ${gw.sql}`), gw.params);
        for (const x of rows as any[]) x.compliance = x.completed_games ? Math.round((x.on_time / x.completed_games) * 1000) / 10 : null;
        rep = { title: 'Match report compliance', description: 'Reports submitted before the deadline, late, or missing.', columns: [{ key: 'month', label: 'Month' }, { key: 'completed_games', label: 'Completed games', type: 'number' }, { key: 'on_time', label: 'On time', type: 'number' }, { key: 'late', label: 'Late', type: 'number' }, { key: 'missing', label: 'Missing', type: 'number' }, { key: 'compliance', label: 'On-time rate', type: 'pct' }],
          rows, chart: { type: 'stacked', x: 'month', series: [{ key: 'on_time', label: 'On time' }, { key: 'late', label: 'Late' }, { key: 'missing', label: 'Missing' }] } };
        break;
      }
      case 'scheduling-conflicts': {
        const rows = await q(`SELECT cf.type, count(*)::int AS overrides, count(DISTINCT cf.referee_id)::int AS officials, max(cf.created_at) AS latest FROM conflicts cf WHERE cf.created_at >= $1 AND cf.created_at < $2 GROUP BY 1 ORDER BY 2 DESC`, [fromTs, toTs]);
        const audits = await q<any>(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'assignment.override' AND created_at >= $1 AND created_at < $2`, [fromTs, toTs]);
        rep = { title: 'Scheduling conflicts', description: 'Conflict warnings that were overridden with a documented reason. Hard restrictions can never be overridden.', columns: [{ key: 'type', label: 'Conflict type' }, { key: 'overrides', label: 'Overrides', type: 'number' }, { key: 'officials', label: 'Officials', type: 'number' }, { key: 'latest', label: 'Latest', type: 'date' }],
          rows, chart: { type: 'bar', x: 'type', series: [{ key: 'overrides', label: 'Overrides' }] }, summary: [{ label: 'Override audit entries', value: audits[0].n }] };
        break;
      }
      case 'referee-development': {
        const rows = await q(`SELECT to_char(date_trunc('month', a.submitted_at AT TIME ZONE '${tz.replace(/'/g, '')}'), 'YYYY-MM') AS month, count(*)::int AS assessments, round(avg(a.overall_score), 2)::float AS avg_score,
            count(*) FILTER (WHERE a.result = 'Recommend Upgrade')::int AS upgrades, count(*) FILTER (WHERE a.result IN ('Needs Improvement','Below Standard'))::int AS needs_work
          FROM assessments a JOIN users u ON u.id = a.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id
          WHERE a.status IN ('Submitted','Acknowledged') AND a.submitted_at >= $1::timestamptz - interval '6 months' AND a.submitted_at < $2::timestamptz ${refF(2)} GROUP BY 1 ORDER BY 1`, [fromTs, toTs, ...rw.params]);
        rep = { title: 'Referee development', description: 'Assessment volume, average score and outcomes by month.', columns: [{ key: 'month', label: 'Month' }, { key: 'assessments', label: 'Assessments', type: 'number' }, { key: 'avg_score', label: 'Avg score', type: 'number' }, { key: 'upgrades', label: 'Upgrade recs', type: 'number' }, { key: 'needs_work', label: 'Needs improvement', type: 'number' }],
          rows, chart: { type: 'line', x: 'month', series: [{ key: 'avg_score', label: 'Average score' }] } };
        break;
      }
      default: throw new HttpError(404, 'Unknown report');
    }
    if (qy.get('format') === 'csv') {
      const rows = rep.rows.map((r0) => Object.fromEntries(rep.columns.map((c) => [c.label, c.type === 'money' ? (Number(r0[c.key]) / 100).toFixed(2) : r0[c.key]])));
      return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', `refereehq-${ctx.params.key}-${from}-to-${to}.csv`);
    }
    return { ...rep, from, to };
  });
}
