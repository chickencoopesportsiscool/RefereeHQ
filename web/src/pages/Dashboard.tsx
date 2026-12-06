import React, { useEffect, useState } from 'react';
import {
  LuUsers, LuShieldCheck, LuUserX, LuCalendarDays, LuCalendarRange, LuCalendar, LuCircleAlert, LuCircleDashed, LuClock, LuCircleCheck, LuCircleX, LuTrophy,
  LuWallet, LuBanknote, LuBadgeAlert, LuActivity, LuSparkles, LuPlus, LuFlag, LuFileText, LuBell, LuCalendarCheck, LuArrowRight, LuGraduationCap, LuMedal,
} from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { on } from '../lib/realtime';
import { Link } from '../lib/router';
import { fFull, money, num, pct, relative, fYmd, cx, fDay, fTime } from '../lib/format';
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, ProgressBar, Skeleton, StatTile, StatusBadge } from '../ui/core';
import { BarChart, DonutChart, LineChart } from '../ui/charts';
import { AssignmentCard, GameLine, ReportDueLine } from './shared';

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const monthLabel = (m: string) => new Date(m + '-15').toLocaleDateString('en-US', { month: 'short' });
const weekLabel = (w: string) => new Date(w + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }

export function DashboardPage() {
  const { me, can } = useAuth();
  if (!can('assignments.view_all') && !can('games.view') && can('assignments.self')) return <RefereeDashboard />;
  return <AdminDashboard />;
}

function ActivityFeed({ initial }: { initial: any[] }) {
  const [items, setItems] = useState(initial);
  useEffect(() => setItems(initial), [initial]);
  useEffect(() => on('activity', (a) => setItems((x) => [{ ...a, fresh: true }, ...x].slice(0, 40))), []);
  const icon = (t: string) => t.includes('accepted') ? <LuCircleCheck className="size-4 text-emerald-500" /> : t.includes('declined') ? <LuCircleX className="size-4 text-red-500" /> : t.includes('registered') ? <LuUsers className="size-4 text-brand-500" />
    : t.includes('published') || t.includes('auto') ? <LuSparkles className="size-4 text-violet-500" /> : t.includes('report') ? <LuFileText className="size-4 text-teal-500" /> : t.includes('payment') ? <LuWallet className="size-4 text-emerald-600" />
      : t.includes('location') || t.includes('resched') || t.includes('cancel') ? <LuFlag className="size-4 text-orange-500" /> : t.includes('cert') ? <LuShieldCheck className="size-4 text-blue-500" /> : <LuActivity className="size-4 text-slate-400" />;
  return (
    <ul className="max-h-[520px] divide-y divide-line overflow-y-auto dark:divide-white/5">
      {items.length === 0 && <li><EmptyState title="No recent activity" /></li>}
      {items.map((a) => (
        <li key={a.id} className={cx('flex gap-3 px-5 py-2.5', a.fresh && 'animate-slide-up bg-brand-50/50 dark:bg-brand-500/5')}>
          <span className="mt-0.5">{icon(a.type)}</span>
          <div className="min-w-0 flex-1">
            {a.link ? <Link to={a.link} className="text-[13px] text-slate-700 hover:text-brand-700 dark:text-slate-200">{a.message}</Link> : <p className="text-[13px] text-slate-700 dark:text-slate-200">{a.message}</p>}
            <p className="text-[11px] text-slate-400">{relative(a.created_at)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AdminDashboard() {
  const { me, can } = useAuth();
  const { data, error, loading, reload } = useApi<any>('/api/dashboard/admin', { live: ['assignments', 'games', 'payments', 'reports'], keepPrevious: true });
  const mine = useApi<any>(can('assessments.conduct') && !can('assessments.manage') ? '/api/dashboard/me' : null);
  const s = data?.stats ?? {};
  const c = data?.charts;
  const L = loading && !data;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-5">
      <PageHeader title={`${greeting()}, ${me!.user.first_name}`} subtitle={<>{fFull(new Date())} · {data?.tz ?? 'America/Phoenix'} (no daylight saving)</>}
        actions={<>
          {can('assignments.manage') && <Link to="/assignments?auto=1"><Button icon={LuSparkles}>Auto-assign</Button></Link>}
          {can('games.manage') && <Link to="/games?new=1"><Button variant="primary" icon={LuPlus}>New game</Button></Link>}
        </>} />

      {mine.data?.mentorQueue?.length > 0 && (
        <Card><CardHeader title="Your assessment queue" icon={LuGraduationCap} actions={<Link to="/assessments" className="link text-sm">View all</Link>} />
          <ul className="divide-y divide-line dark:divide-white/5">{mine.data.mentorQueue.map((a: any) => (
            <li key={a.id}><Link to={`/assessments/${a.id}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3"><span className="text-sm font-medium">{a.referee_name} <span className="text-slate-500">· {a.assessment_type}</span></span><span className="flex items-center gap-2 text-xs text-slate-500">{a.starts_at ? fDay(a.starts_at) : '—'}<StatusBadge status={a.status} /></span></Link></li>
          ))}</ul>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile loading={L} label="Registered accounts" value={num(s.total_accounts)} icon={LuUsers} tone="blue" to={can('users.view') ? '/people' : undefined} />
        <StatTile loading={L} label="Active referees" value={num(s.active_referees)} icon={LuShieldCheck} tone="green" sub={`${num(s.inactive_referees)} inactive`} to={can('referees.view') ? '/referees?status=active' : undefined} />
        <StatTile loading={L} label="Games today" value={num(s.games_today)} icon={LuCalendar} tone="purple" sub={`${num(s.games_week)} this week · ${num(s.games_month)} this month`} to="/calendar?view=day" />
        <StatTile loading={L} label="Unfilled positions" value={num(s.unfilled_positions)} icon={LuCircleDashed} tone="red" sub={`${num(s.unassigned_games)} games with no crew`} to="/games?coverage=unfilled&when=upcoming" />
        <StatTile loading={L} label="Pending responses" value={num(s.pending_responses)} icon={LuClock} tone="orange" sub={`${num(s.accepted_assignments)} accepted · ${num(s.declined_assignments)} declined`} to="/games?coverage=pending&when=upcoming" />
        {can('payments.view_all')
          ? <StatTile loading={L} label="Outstanding payments" value={money(s.outstanding_cents, { compact: true })} icon={LuWallet} tone="teal" sub={`${money(s.total_fees_cents, { compact: true })} total fees`} to="/payments?status=Pending Approval" />
          : <StatTile loading={L} label="Completed matches" value={num(s.completed_matches)} icon={LuCircleCheck} tone="green" />}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {[
          ['Games this week', num(s.games_week), LuCalendarRange, '/games?when=upcoming'], ['Games this month', num(s.games_month), LuCalendarDays, '/calendar'],
          ['Unassigned games', num(s.unassigned_games), LuCircleAlert, '/games?coverage=empty&when=upcoming'], ['Accepted', num(s.accepted_assignments), LuCircleCheck, '/games?when=upcoming'],
          ['Declined', num(s.declined_assignments), LuCircleX, '/games?when=upcoming'], ['Completed', num(s.completed_matches), LuFlag, '/games?status=Completed'],
          ['Canceled', num(s.canceled_matches), LuUserX, '/games?status=Canceled,Abandoned'], ['Tournaments', num(s.upcoming_tournaments), LuMedal, '/tournaments'],
        ].map(([l, v, I, to]: any) => (
          <Link key={l} to={to} className="card flex items-center gap-2.5 px-3 py-2.5 transition hover:shadow-pop">
            <I className="size-4 shrink-0 text-slate-400" />
            <div className="min-w-0"><p className="truncate text-[11px] text-slate-500">{l}</p>{L ? <Skeleton className="mt-1 h-4 w-10" /> : <p className="font-display text-[17px] font-semibold tabular">{v}</p>}</div>
          </Link>
        ))}
      </div>
      {(s.expiring_certs > 0 || s.reports_to_review > 0 || s.release_requests > 0) && (
        <div className="flex flex-wrap gap-2">
          {s.expiring_certs > 0 && <Link to="/certifications?status=Expiring Soon" className="inline-flex items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:border-orange-500/20 dark:bg-orange-500/10 dark:text-orange-200"><LuBadgeAlert className="size-4" /><b>{s.expiring_certs}</b> certifications expiring soon · {s.expired_certs} expired<LuArrowRight className="size-3.5" /></Link>}
          {s.reports_to_review > 0 && <Link to="/match-reports?status=Submitted" className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-500/20 dark:bg-blue-500/10 dark:text-blue-200"><LuFileText className="size-4" /><b>{s.reports_to_review}</b> match reports awaiting review<LuArrowRight className="size-3.5" /></Link>}
          {s.release_requests > 0 && <Link to="/assignments?tab=releases" className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"><LuBell className="size-4" /><b>{s.release_requests}</b> release requests<LuArrowRight className="size-3.5" /></Link>}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <div className="grid min-w-0 gap-5 md:grid-cols-2">
          <Card className="md:col-span-2"><CardHeader title="Monthly match volume" subtitle="Completed, canceled and scheduled games" />
            <div className="p-4">{L ? <Skeleton className="h-[240px]" /> : <BarChart data={c.monthly} x="month" xFormat={monthLabel} stacked series={[{ key: 'completed', label: 'Completed', color: '#2563eb' }, { key: 'scheduled', label: 'Scheduled', color: '#93c5fd' }, { key: 'canceled', label: 'Canceled / postponed', color: '#f87171' }]} />}</div>
          </Card>
          <Card><CardHeader title="Assignment acceptance rate" subtitle="Weekly accepted share of responses" />
            <div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <LineChart height={200} yMax={100} format={(v) => `${Math.round(v)}%`} xFormat={weekLabel} data={c.acceptance.map((r: any) => ({ ...r, rate: r.accepted + r.declined ? (r.accepted / (r.accepted + r.declined)) * 100 : null }))} x="week" series={[{ key: 'rate', label: 'Acceptance', color: '#16a34a' }]} />}</div>
          </Card>
          <Card><CardHeader title="Match coverage" subtitle="Filled share of positions by week (±6 weeks)" />
            <div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <BarChart height={200} format={(v) => `${Math.round(v)}%`} xFormat={weekLabel} data={c.coverage.map((r: any) => ({ ...r, pct: r.positions ? (r.filled / r.positions) * 100 : 0 }))} x="week" series={[{ key: 'pct', label: 'Coverage', color: '#0891b2' }]} />}</div>
          </Card>
          <Card><CardHeader title="Referee registration growth" subtitle="Cumulative registered referees" />
            <div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <LineChart height={200} xFormat={monthLabel} data={c.growth} x="month" series={[{ key: 'total', label: 'Total referees', color: '#7c3aed' }]} />}</div>
          </Card>
          {can('payments.view_all') ? (
            <Card><CardHeader title="Referee payment totals" subtitle="Paid vs pending by month (simulated)" />
              <div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <BarChart height={200} stacked format={(v) => money(v, { compact: true })} xFormat={monthLabel} data={c.payTotals} x="month" series={[{ key: 'paid', label: 'Paid', color: '#16a34a' }, { key: 'pending', label: 'Pending', color: '#fbbf24' }]} />}</div>
            </Card>
          ) : (
            <Card><CardHeader title="Weekly referee availability" /><div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <BarChart height={200} data={c.weeklyAvail.map((r: any) => ({ ...r, day: WD[r.weekday] }))} x="day" series={[{ key: 'available', label: 'Available', color: '#16a34a' }]} />}</div></Card>
          )}
          <Card><CardHeader title="Games by competition" subtitle="Last 90 days and upcoming" />
            <div className="p-4">{L ? <Skeleton className="h-[260px]" /> : <BarChart horizontal data={c.byComp} x="name" series={[{ key: 'games', label: 'Games' }]} />}</div>
          </Card>
          <Card><CardHeader title="Assignments by referee classification" subtitle="Last 90 days and upcoming" />
            <div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <DonutChart data={c.byGrade.map((g: any) => ({ label: g.name, value: g.assignments, color: g.color }))} format={(v) => num(v)} />}</div>
          </Card>
          {can('payments.view_all') && (
            <Card className="md:col-span-2"><CardHeader title="Weekly referee availability" subtitle="Officials with recurring availability by weekday" />
              <div className="p-4">{L ? <Skeleton className="h-[200px]" /> : <BarChart height={200} data={c.weeklyAvail.map((r: any) => ({ ...r, day: WD[r.weekday] }))} x="day" series={[{ key: 'available', label: 'Available', color: '#16a34a' }, { key: 'unavailable', label: 'Unavailable', color: '#f87171' }]} />}</div>
            </Card>
          )}
        </div>
        <div className="space-y-5">
          <Card><CardHeader title="Urgently unfilled" subtitle="Next 7 days" icon={LuCircleAlert} actions={<Link to="/assignments" className="link text-sm">Assign</Link>} />
            <div className="divide-y divide-line dark:divide-white/5">
              {L && <div className="space-y-2 p-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
              {data?.urgent?.length === 0 && <EmptyState icon={LuCircleCheck} title="All positions covered" body="No open positions in the next 7 days." />}
              {data?.urgent?.map((g: any) => <GameLine key={g.id} g={g} right={<div className="text-right"><Badge tone="red">{g.positions - g.filled} open</Badge><p className="mt-1 font-mono text-[10.5px] text-slate-500">{g.open_positions}</p></div>} />)}
            </div>
          </Card>
          <Card><CardHeader title="High-priority matches" icon={LuTrophy} subtitle="Playoffs and priority games, next 21 days" />
            <div className="divide-y divide-line dark:divide-white/5">
              {data?.priority?.length === 0 && <EmptyState title="No priority matches scheduled" />}
              {data?.priority?.map((g: any) => <GameLine key={g.id} g={g} right={<div className="w-20"><ProgressBar value={g.positions ? (g.filled / g.positions) * 100 : 0} /><p className="mt-1 text-right text-[11px] tabular text-slate-500">{g.filled}/{g.positions} filled</p></div>} />)}
            </div>
          </Card>
          <Card><CardHeader title="Live activity" icon={LuActivity} subtitle="Updates in real time" />
            {L ? <div className="space-y-2 p-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-9" />)}</div> : <ActivityFeed initial={data.activity} />}
          </Card>
        </div>
      </div>
    </div>
  );
}

function RefereeDashboard() {
  const { me } = useAuth();
  const { data, error, loading, reload } = useApi<any>('/api/dashboard/me', { live: ['assignments', 'payments', 'reports'], keepPrevious: true });
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const d = data;
  const next = d?.next;
  return (
    <div className="space-y-5">
      <PageHeader title={`Welcome back, ${me!.user.first_name}`} subtitle={<>{me!.user.grade_name ?? me!.user.role_name}{me!.user.referee_code && <> · <span className="font-mono">{me!.user.referee_code}</span></>} · {fFull(new Date())}</>}
        actions={<><Link to="/availability"><Button icon={LuCalendarCheck}>Update availability</Button></Link><Link to="/assignments"><Button variant="primary">My assignments</Button></Link></>} />
      {loading && !d ? <div className="grid gap-4 md:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div> : (
        <>
          {next && (
            <div className="relative overflow-hidden rounded-2xl bg-navy-900 p-5 text-white shadow-pop">
              <div className="absolute -right-10 -top-16 size-64 rounded-full bg-brand-600/30 blur-3xl" />
              <p className="relative text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-200">Next assignment · {relative(next.starts_at)}</p>
              <div className="relative mt-2 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <Link to={`/games/${next.id}`} className="font-display text-2xl font-semibold tracking-tight hover:underline">{next.home_team} vs {next.away_team}</Link>
                  <p className="mt-1 text-sm text-navy-200">{fDay(next.starts_at)} at {fTime(next.starts_at)} · {next.venue}{next.field ? `, ${next.field}` : ''} · {next.competition_name}</p>
                </div>
                <div className="flex items-center gap-3"><span className="rounded-lg bg-white/10 px-3 py-1.5 font-mono text-sm font-bold">{next.position}</span><span className="font-display text-xl font-semibold tabular">{money(next.fee_cents)}</span><StatusBadge status={next.assignment_status} /></div>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Pending offers" value={d.pending.length} icon={LuClock} tone="orange" />
            <StatTile label="Upcoming accepted" value={d.upcoming.length} icon={LuCircleCheck} tone="green" />
            <StatTile label="Pending earnings" value={money(d.earnings.pending_cents)} icon={LuWallet} tone="teal" to="/payments" />
            <StatTile label="Paid (lifetime)" value={money(d.earnings.paid_cents)} icon={LuBanknote} tone="blue" sub={`${money(d.earnings.ytd_cents)} this year`} to="/payments" />
          </div>
          <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
            <div className="space-y-5">
              <section>
                <h2 className="mb-2.5 flex items-center gap-2 font-display text-[15px] font-semibold">Pending assignment offers <Badge tone="orange">{d.pending.length}</Badge></h2>
                {d.pending.length === 0 ? <Card><EmptyState icon={LuCircleCheck} title="No offers waiting" body="New assignments appear here when your assignor publishes them." /></Card>
                  : <div className="grid gap-3 lg:grid-cols-2">{d.pending.map((a: any) => <AssignmentCard key={a.assignment_id} a={a} onChanged={reload} />)}</div>}
              </section>
              {d.today.length > 0 && <section><h2 className="mb-2.5 font-display text-[15px] font-semibold">Today's games</h2><div className="grid gap-3 lg:grid-cols-2">{d.today.map((a: any) => <AssignmentCard key={a.assignment_id} a={a} onChanged={reload} />)}</div></section>}
              <section>
                <h2 className="mb-2.5 font-display text-[15px] font-semibold">Upcoming games</h2>
                {d.upcoming.length === 0 ? <Card><EmptyState title="No accepted upcoming games" /></Card> : <div className="grid gap-3 lg:grid-cols-2">{d.upcoming.map((a: any) => <AssignmentCard key={a.assignment_id} a={a} onChanged={reload} />)}</div>}
              </section>
            </div>
            <div className="space-y-5">
              <Card><CardHeader title="Certification" icon={LuShieldCheck} actions={<Link to="/certifications" className="link text-sm">Details</Link>} />
                {d.cert ? (
                  <div className="space-y-2 p-5 text-sm">
                    <div className="flex items-center justify-between"><span className="font-semibold">{d.cert.grade_name}</span><StatusBadge status={d.cert.status} /></div>
                    <p className="text-slate-500">Expires {fYmd(d.cert.expiration_date)}</p>
                    <div className="flex flex-wrap gap-1.5 pt-1"><Badge tone={d.cert.background_status === 'cleared' ? 'green' : 'orange'}>Background: {d.cert.background_status.replace('_', ' ')}</Badge><Badge tone={d.cert.safeguarding_status === 'complete' ? 'green' : 'orange'}>Safeguarding: {d.cert.safeguarding_status.replace('_', ' ')}</Badge></div>
                    {d.cert.verification_status === 'simulated' && <p className="text-xs text-slate-400">Simulated demonstration record — not verified.</p>}
                  </div>
                ) : <EmptyState title="No certification on file" />}
              </Card>
              {d.availability.rules === 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
                  <p className="font-semibold">Set your availability</p><p className="mt-1">Assignors see who is available when building crews. <Link to="/availability" className="font-semibold underline">Add availability</Link></p>
                </div>
              )}
              <Card><CardHeader title="Match reports due" icon={LuFileText} />
                <div className="divide-y divide-line dark:divide-white/5">
                  {d.reportsDue.length === 0 ? <EmptyState icon={LuCircleCheck} title="Nothing due" /> : d.reportsDue.map((r: any) => <ReportDueLine key={r.game_id} r={r} />)}
                </div>
              </Card>
              <Card><CardHeader title="Recent notifications" icon={LuBell} />
                <ul className="divide-y divide-line dark:divide-white/5">
                  {d.notifications.map((n: any) => <li key={n.id} className="px-5 py-2.5">{n.link ? <Link to={n.link} className="text-[13px] font-medium hover:text-brand-700">{n.title}</Link> : <p className="text-[13px] font-medium">{n.title}</p>}<p className="text-[11px] text-slate-400">{relative(n.created_at)}</p></li>)}
                </ul>
              </Card>
              {d.assessments.length > 0 && (
                <Card><CardHeader title="Recent evaluations" icon={LuGraduationCap} actions={<Link to={`/development/${me!.user.id}`} className="link text-sm">Development</Link>} />
                  <ul className="divide-y divide-line dark:divide-white/5">{d.assessments.map((a: any) => <li key={a.id}><Link to={`/assessments/${a.id}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3"><span className="text-sm">{a.assessment_type}</span><span className="text-sm font-semibold tabular">{a.overall_score}/10</span></Link></li>)}</ul>
                </Card>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
