import React, { useEffect, useMemo, useState } from 'react';
import { LuDownload, LuPrinter, LuSave, LuSend, LuCheck, LuUndo2, LuPencil, LuPlus, LuTrash2, LuLock, LuTriangleAlert, LuGraduationCap, LuShieldCheck, LuBell, LuBadgeCheck, LuFileText, LuSquare, LuTarget, LuTrendingUp } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, put, patch, qs, download } from '../lib/api';
import { Link, useNavigate, useQueryState, useBlockNavigation } from '../lib/router';
import { cx, fDate, fDateTime, fYmd, relative, humanize, num, todayYmd } from '../lib/format';
import {
  Badge, Button, Card, CardHeader, Checkbox, CompetitionChip, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, KeyValue, Modal, PageHeader, Pagination, SearchInput, SearchSelect,
  Select, Skeleton, StatTile, StatusBadge, Tabs, Textarea, useConfirm, useToast, type Column,
} from '../ui/core';
import { LineChart, BarChart, DonutChart } from '../ui/charts';
import { refreshBadges } from '../layout/Shell';

// ================= Match reports =================
export function MatchReportsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const meta = useApi<any>('/api/meta');
  const [status, setStatus] = useQueryState('status', '');
  const [q, setQ] = useQueryState('q', '');
  const [comp, setComp] = useQueryState('competition_id', '');
  const [sensitive, setSensitive] = useQueryState('sensitive', '');
  const [page, setPage] = useQueryState('page', '1');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const { data, loading, error, reload } = useApi<any>(`/api/match-reports${qs({ status, q, competition_id: comp, sensitive, page, sort, dir })}`, { keepPrevious: true, live: ['reports'] });
  const due = useApi<any>(can('reports.submit') && !can('reports.view_all') ? '/api/dashboard/me' : null);
  const c = data?.counts;
  return (
    <div>
      <PageHeader title="Match reports" subtitle="Scores, misconduct, incidents and administrative issues." actions={can('reports.view_all') && <Button icon={LuDownload} onClick={() => download('/api/match-reports/export.csv')}>Export CSV</Button>} />
      {c && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          {[['Submitted', 'Awaiting review', c.submitted, 'blue'], ['overdue', 'Overdue', c.overdue, 'red'], ['Correction Requested', 'Corrections requested', c.corrections, 'orange'], ['Approved', 'Approved', c.approved, 'green'], ['', 'Missing (30 days)', c.missing, 'slate']].map(([k, l, n, t]: any) => (
            <button key={l} onClick={() => k ? setStatus(status === k ? '' : k) : navigate('/games?report=missing&status=Completed&when=past')} className={cx('card px-4 py-3 text-left hover:shadow-pop', status === k && k && 'ring-2 ring-brand-500')}><p className="text-xs text-slate-500">{l}</p><p className={cx('font-display text-2xl font-semibold tabular', t === 'red' && n > 0 && 'text-red-600')}>{num(n)}</p></button>
          ))}
        </div>
      )}
      {due.data?.reportsDue?.length > 0 && (
        <Card className="mb-4"><CardHeader title="Reports you need to file" icon={LuFileText} />
          <ul className="divide-y divide-line dark:divide-white/5">{due.data.reportsDue.map((r: any) => <li key={r.game_id}><Link to={`/match-reports/${r.game_id}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3"><span className="text-sm font-medium">{r.home_team} vs {r.away_team} <span className="font-mono text-xs text-slate-500">{r.game_number}</span></span><span className="flex items-center gap-2 text-xs">{new Date(r.due_at) < new Date() ? <Badge tone="red">Overdue</Badge> : <span className="text-slate-500">Due {fDateTime(r.due_at)}</span>}<StatusBadge status={r.report_status ?? 'Not started'} /></span></Link></li>)}</ul>
        </Card>
      )}
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Game #, team or referee…" className="flex-1" />
          <Select className="w-52" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option><option value="overdue">Overdue</option>{['Draft', 'Submitted', 'Correction Requested', 'Returned', 'Approved'].map((s) => <option key={s}>{s}</option>)}</Select>
          {can('reports.view_all') && <SearchSelect className="w-52" placeholder="All competitions" options={(meta.data?.competitions ?? []).map((x: any) => ({ value: x.id, label: x.name }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />}
          {can('reports.view_all') && <Checkbox checked={sensitive === '1'} onChange={(v) => setSensitive(v ? '1' : '')} label="Incidents & send-offs only" className="!min-w-0" />}
        </FilterBar>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} onRowClick={(r: any) => navigate(`/match-reports/${r.game_id}`)} sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir('desc'); } }} columns={[
          { key: 'game', header: 'Match', sortable: true, render: (r: any) => <div><p className="font-medium">{r.home_team} vs {r.away_team}</p><p className="text-xs text-slate-500"><span className="font-mono">{r.game_number}</span> · {fDateTime(r.starts_at)}</p></div> },
          { key: 'c', header: 'Competition', render: (r: any) => <CompetitionChip name={r.competition} color={r.competition_color} /> },
          { key: 'referee', header: 'Referee', sortable: true, render: (r: any) => r.referee_name },
          { key: 's', header: 'Score', render: (r: any) => r.home_score != null ? <b className="tabular">{r.home_score}–{r.away_score}</b> : '—' },
          { key: 'cards', header: 'Cards', render: (r: any) => <span className="inline-flex items-center gap-1.5 text-xs"><span className="inline-flex items-center gap-0.5"><span className="h-3 w-2 rounded-[2px] bg-yellow-400" />{r.yellows}</span><span className="inline-flex items-center gap-0.5"><span className="h-3 w-2 rounded-[2px] bg-red-600" />{r.reds}</span>{r.has_sensitive && <LuLock className="size-3 text-slate-400" title="Contains sensitive incident details" />}</span> },
          { key: 'due_at', header: 'Due', sortable: true, render: (r: any) => <span className={cx('text-xs', r.overdue && 'font-semibold text-red-600')}>{r.overdue ? 'Overdue · ' : ''}{relative(r.due_at)}</span> },
          { key: 'status', header: 'Status', sortable: true, render: (r: any) => <StatusBadge status={r.status} /> },
        ]} empty={<EmptyState title="No match reports" />} />
        {data && <Pagination page={Number(page)} pageSize={25} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
    </div>
  );
}

const CARD_REASONS = ['Unsporting behavior', 'Dissent by word or action', 'Persistent infringement', 'Delaying the restart', 'Failure to respect required distance', 'Entering/leaving without permission', 'Serious foul play', 'Violent conduct', 'Spitting', 'Denying an obvious goal-scoring opportunity', 'Offensive/insulting language', 'Second caution'];

export function MatchReportPage({ gameId }: { gameId: string }) {
  const { can, me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useApi<any>(`/api/match-reports/game/${gameId}`, { live: ['reports'] });
  const [f, setF] = useState<any>(null);
  const [cards, setCards] = useState<any[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useBlockNavigation(dirty);
  useEffect(() => {
    if (!data) return;
    const r = data.report;
    setF({ home_score: r?.home_score ?? '', away_score: r?.away_score ?? '', ht_home_score: r?.ht_home_score ?? '', ht_away_score: r?.ht_away_score ?? '', completion_status: r?.completion_status ?? 'Completed', duration_played: r?.duration_played ?? data.game.duration_min,
      weather: r?.weather ?? '', weather_interruption: r?.weather_interruption ?? '', team_incidents: r?.team_incidents ?? '', admin_issues: r?.admin_issues ?? '', injury_notes: r?.injury_notes ?? '', misconduct_notes: r?.misconduct_notes ?? '', comments: r?.comments ?? '' });
    setCards(data.cards.map((c: any) => ({ ...c, minute: c.minute ?? '' })));
    setDirty(false);
  }, [data]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data || !f) return <Skeleton className="h-96" />;
  const g = data.game, r = data.report;
  const edit = data.canEdit;
  const set = (k: string, v: any) => { setF((x: any) => ({ ...x, [k]: v })); setDirty(true); };
  const n = (v: any) => (v === '' || v == null ? null : Number(v));
  const save = async (submit: boolean) => {
    if (submit) { const { ok } = await confirm({ title: 'Submit match report?', body: 'You cannot edit the report after submission unless the assignor requests corrections.', confirmLabel: 'Submit report' }); if (!ok) return; }
    setBusy(submit ? 'submit' : 'save');
    try {
      await put(`/api/match-reports/game/${gameId}`, { home_score: n(f.home_score), away_score: n(f.away_score), ht_home_score: n(f.ht_home_score), ht_away_score: n(f.ht_away_score), completion_status: f.completion_status, duration_played: n(f.duration_played),
        weather: f.weather || null, weather_interruption: f.weather_interruption || null, team_incidents: f.team_incidents || null, admin_issues: f.admin_issues || null, injury_notes: f.injury_notes || null, misconduct_notes: f.misconduct_notes || null, comments: f.comments || null,
        cards: cards.map((c) => ({ team_side: c.team_side, card: c.card, player: c.player, minute: n(c.minute), reason: c.reason })), submit });
      setDirty(false); toast.success(submit ? 'Report submitted' : 'Draft saved'); reload(); refreshBadges();
    } catch (e: any) { toast.error(e); } finally { setBusy(null); }
  };
  const review = async (path: string, needs: boolean) => {
    const { ok, reason } = await confirm({ title: path === 'approve' ? 'Approve report?' : path === 'return' ? 'Return report to referee?' : 'Request corrections?', body: path === 'approve' ? 'The game is marked completed and payment records are generated for the crew.' : undefined, reason: needs ? 'required' : 'optional', reasonLabel: needs ? 'Notes for the referee (required)' : 'Notes' });
    if (!ok) return;
    try { await post(`/api/match-reports/${r.id}/${path}`, { notes: reason || undefined }); toast.success('Report updated'); reload(); refreshBadges(); } catch (e: any) { toast.error(e); }
  };
  const ro = !edit;
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Match reports', to: '/match-reports' }, { label: g.game_number }]} title={`Match report — ${g.home_team} vs ${g.away_team}`} badge={<StatusBadge status={r?.status ?? 'Not started'} />}
        subtitle={`${g.competition} · ${fDateTime(g.starts_at)} · ${g.venue}${r?.due_at ? ` · due ${fDateTime(r.due_at)}` : ''}`}
        actions={<>
          <Button icon={LuPrinter} onClick={() => window.print()}>Print</Button>
          {edit && <Button icon={LuSave} loading={busy === 'save'} onClick={() => save(false)}>Save draft</Button>}
          {edit && <Button variant="primary" icon={LuSend} loading={busy === 'submit'} onClick={() => save(true)}>Submit report</Button>}
          {r && can('reports.review') && ['Submitted', 'Correction Requested'].includes(r.status) && <>
            {r.status === 'Submitted' && <Button icon={LuPencil} onClick={() => review('request-correction', true)}>Request corrections</Button>}
            {r.status === 'Submitted' && <Button icon={LuUndo2} onClick={() => review('return', true)}>Return</Button>}
            <Button variant="success" icon={LuCheck} onClick={() => review('approve', false)}>Approve</Button>
          </>}
        </>} />
      {r?.review_notes && <div className={cx('rounded-xl border px-4 py-3 text-sm', r.status === 'Approved' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-orange-200 bg-orange-50 text-orange-900')}><b>Reviewer notes:</b> {r.review_notes}</div>}
      {!r && !edit && <Card><EmptyState icon={LuFileText} title="No report has been filed yet" body={new Date(g.starts_at) > new Date() ? 'Reports can be filed once the match starts.' : 'Only the center referee of this match can file it.'} /></Card>}
      {(r || edit) && (
        <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
          <div className="space-y-5">
            <Card><CardHeader title="Result" />
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                <div className="rounded-xl border border-line p-4 dark:border-white/8">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Final score</p>
                  <div className="flex items-center gap-3"><div className="flex-1"><p className="mb-1 truncate text-xs">{g.home_team}</p><Input disabled={ro} type="number" min={0} className="text-center font-display text-xl" value={f.home_score} onChange={(e) => set('home_score', e.target.value)} aria-label="Home final score" /></div><span className="mt-5 text-slate-400">–</span><div className="flex-1"><p className="mb-1 truncate text-xs">{g.away_team}</p><Input disabled={ro} type="number" min={0} className="text-center font-display text-xl" value={f.away_score} onChange={(e) => set('away_score', e.target.value)} aria-label="Away final score" /></div></div>
                </div>
                <div className="rounded-xl border border-line p-4 dark:border-white/8">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Halftime score{data.requireHalftime && ' *'}</p>
                  <div className="flex items-center gap-3"><Input disabled={ro} type="number" min={0} className="text-center font-display text-xl" value={f.ht_home_score} onChange={(e) => set('ht_home_score', e.target.value)} aria-label="Home halftime score" /><span className="text-slate-400">–</span><Input disabled={ro} type="number" min={0} className="text-center font-display text-xl" value={f.ht_away_score} onChange={(e) => set('ht_away_score', e.target.value)} aria-label="Away halftime score" /></div>
                </div>
                <Field label="Match completion status"><Select disabled={ro} value={f.completion_status} onChange={(e) => set('completion_status', e.target.value)}>{['Completed', 'Abandoned', 'Postponed', 'Weather Interrupted', 'Terminated Early'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
                <Field label="Minutes played"><Input disabled={ro} type="number" value={f.duration_played} onChange={(e) => set('duration_played', e.target.value)} /></Field>
                <Field label="Weather"><Input disabled={ro} value={f.weather} onChange={(e) => set('weather', e.target.value)} placeholder="Clear, 82°F" /></Field>
                <Field label="Weather interruptions"><Input disabled={ro} value={f.weather_interruption} onChange={(e) => set('weather_interruption', e.target.value)} placeholder="Lightning delay 30 min at 61'" /></Field>
              </div>
            </Card>
            <Card><CardHeader title="Cautions and send-offs" actions={!ro && <Button size="sm" icon={LuPlus} onClick={() => { setCards([...cards, { team_side: 'home', card: 'yellow', player: '', minute: '', reason: CARD_REASONS[0] }]); setDirty(true); }}>Add card</Button>} />
              {cards.length === 0 ? <p className="px-5 py-4 text-sm text-slate-500">No cards issued.</p> : (
                <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="table-head"><tr>{['Card', 'Team', 'Player', 'Minute', 'Reason', ''].map((h) => <th key={h} className="border-b border-line px-3 py-2 dark:border-white/8">{h}</th>)}</tr></thead>
                  <tbody>{cards.map((c, i) => { const upd = (k: string, v: any) => { setCards(cards.map((x, j) => (j === i ? { ...x, [k]: v } : x))); setDirty(true); }; return (
                    <tr key={i} className="border-b border-line/60 dark:border-white/5">
                      <td className="px-3 py-1.5"><div className="flex items-center gap-2"><span className={cx('h-5 w-3.5 rounded-[3px]', c.card === 'yellow' ? 'bg-yellow-400' : c.card === 'second_yellow' ? 'bg-gradient-to-br from-yellow-400 from-50% to-red-600 to-50%' : 'bg-red-600')} /><select disabled={ro} aria-label="Card" value={c.card} onChange={(e) => upd('card', e.target.value)} className="rounded border border-line bg-transparent px-1 py-1 text-xs dark:border-white/10"><option value="yellow">Caution</option><option value="second_yellow">Second caution</option><option value="red">Send-off</option></select></div></td>
                      <td className="px-3 py-1.5"><select disabled={ro} aria-label="Team" value={c.team_side} onChange={(e) => upd('team_side', e.target.value)} className="rounded border border-line bg-transparent px-1 py-1 text-xs dark:border-white/10"><option value="home">{g.home_team}</option><option value="away">{g.away_team}</option><option value="bench">Team official</option></select></td>
                      <td className="px-3 py-1.5"><input disabled={ro} aria-label="Player" value={c.player} onChange={(e) => upd('player', e.target.value)} placeholder="#10" className="w-24 rounded border border-line bg-transparent px-2 py-1 text-xs dark:border-white/10" /></td>
                      <td className="px-3 py-1.5"><input disabled={ro} aria-label="Minute" type="number" value={c.minute} onChange={(e) => upd('minute', e.target.value)} className="w-16 rounded border border-line bg-transparent px-2 py-1 text-xs dark:border-white/10" /></td>
                      <td className="px-3 py-1.5"><select disabled={ro} aria-label="Reason" value={c.reason} onChange={(e) => upd('reason', e.target.value)} className="max-w-[230px] rounded border border-line bg-transparent px-1 py-1 text-xs dark:border-white/10">{[...new Set([c.reason, ...CARD_REASONS])].map((x) => <option key={x}>{x}</option>)}</select></td>
                      <td className="px-3 py-1.5">{!ro && <button aria-label="Remove card" onClick={() => { setCards(cards.filter((_, j) => j !== i)); setDirty(true); }} className="text-slate-400 hover:text-red-600"><LuTrash2 className="size-4" /></button>}</td>
                    </tr>); })}</tbody></table></div>
              )}
            </Card>
            <Card><CardHeader title="Incidents & comments" subtitle={<span className="inline-flex items-center gap-1"><LuLock className="size-3" />Misconduct, team incidents and injury details are restricted to authorized staff.</span>} />
              <div className="grid gap-4 p-5">
                <Field label="Misconduct report (required for send-offs)"><Textarea disabled={ro} rows={3} value={f.misconduct_notes} onChange={(e) => set('misconduct_notes', e.target.value)} /></Field>
                <Field label="Team incidents (coaches, spectators, bench)"><Textarea disabled={ro} value={f.team_incidents} onChange={(e) => set('team_incidents', e.target.value)} /></Field>
                <Field label="Injury incidents"><Textarea disabled={ro} value={f.injury_notes} onChange={(e) => set('injury_notes', e.target.value)} placeholder="Player, minute, care provided, guardian notified" /></Field>
                <Field label="Administrative issues (field, equipment, passes)"><Textarea disabled={ro} value={f.admin_issues} onChange={(e) => set('admin_issues', e.target.value)} /></Field>
                <Field label="Additional referee comments"><Textarea disabled={ro} value={f.comments} onChange={(e) => set('comments', e.target.value)} /></Field>
              </div>
            </Card>
          </div>
          <div className="space-y-4">
            <Card><CardHeader title="Report status" /><div className="p-5"><KeyValue cols={1} items={[['Status', <StatusBadge status={r?.status ?? 'Not started'} />], ['Due', r?.due_at ? fDateTime(r.due_at) : `${data.deadlineHours} hours after the match`], ['Submitted', r?.submitted_at ? fDateTime(r.submitted_at) : '—'], ['Reviewed', r?.reviewed_at ? fDateTime(r.reviewed_at) : '—']]} />{r?.redacted && <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500"><LuLock className="size-3.5" />Some sensitive fields are restricted for your role.</p>}</div></Card>
            <Card><CardHeader title="Crew" /><ul className="divide-y divide-line dark:divide-white/5">{data.crew.map((c: any) => <li key={c.position} className="flex justify-between px-5 py-2 text-sm"><span className="font-mono font-semibold">{c.position}</span><span>{c.name}</span></li>)}</ul></Card>
            <Link to={`/games/${g.id}`} className="link block text-sm">Open game →</Link>
          </div>
        </div>
      )}
    </div>
  );
}

// ================= Assessments =================
export function AssessmentsPage() {
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const staff = can('assessments.view_all') || can('assessments.manage');
  const [scope, setScope] = useQueryState('scope', staff ? '' : 'mine');
  const [status, setStatus] = useQueryState('status', '');
  const [q, setQ] = useQueryState('q', '');
  const [page, setPage] = useQueryState('page', '1');
  const { data, loading, error, reload } = useApi<any>(`/api/assessments${qs({ scope, status, q, page })}`, { keepPrevious: true, live: ['assessments'] });
  const [open, setOpen] = useState(false);
  const refs = useApi<any>(open ? '/api/referees?pageSize=500&sort=name&status=active' : null);
  const metaStaff = useApi<any>(open ? '/api/meta' : null);
  const [f, setF] = useState<any>({ assessment_type: 'Formal Assessment' });
  const games = useApi<any>(open && f.referee_id ? `/api/referees/${f.referee_id}/assignments?when=all` : null);
  return (
    <div>
      <PageHeader title={staff ? 'Assessments' : can('assessments.conduct') ? 'My assessments' : 'My evaluations'} subtitle="Referee evaluations, development recommendations and follow-ups."
        actions={<>{!staff && can('assessments.self') && <Link to={`/development/${me!.user.id}`}><Button icon={LuTrendingUp}>My development</Button></Link>}{can('assessments.manage') && <Button variant="primary" icon={LuPlus} onClick={() => setOpen(true)}>Schedule assessment</Button>}</>} />
      {data?.counts && <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5"><StatTile label="Assigned" value={num(data.counts.assigned)} tone="orange" /><StatTile label="Drafts" value={num(data.counts.draft)} tone="slate" /><StatTile label="Completed" value={num(data.counts.completed)} tone="green" /><StatTile label="Average score" value={data.counts.avg_score ?? '—'} tone="blue" /><StatTile label="Upgrade recommendations" value={num(data.counts.upgrades)} tone="purple" /></div>}
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Referee or assessor…" className="flex-1" />
          <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['Assigned', 'Draft', 'Submitted', 'Acknowledged'].map((s) => <option key={s}>{s}</option>)}</Select>
          {staff && can('assessments.conduct') && <Select className="w-44" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Scope"><option value="">All assessments</option><option value="mine">Assigned to me</option></Select>}
        </FilterBar>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} onRowClick={(a: any) => navigate(`/assessments/${a.id}`)} columns={[
          { key: 'r', header: 'Referee', render: (a: any) => <div><p className="font-medium">{a.referee_name}</p><p className="text-xs text-slate-500">{a.grade_name}</p></div> },
          { key: 't', header: 'Type', render: (a: any) => a.assessment_type }, { key: 'm', header: 'Match', render: (a: any) => a.match ? <div className="text-[13px]">{a.match}<p className="text-xs text-slate-500">{fDateTime(a.starts_at)}</p></div> : '—' },
          { key: 'as', header: 'Assessor', render: (a: any) => a.assessor_name },
          { key: 'sc', header: 'Score', render: (a: any) => a.overall_score != null ? <span className="font-display text-base font-semibold tabular">{a.overall_score}</span> : '—' },
          { key: 'res', header: 'Result', render: (a: any) => a.result ? <Badge tone={a.result === 'Recommend Upgrade' ? 'purple' : a.result === 'Exceeds Expectations' ? 'green' : a.result === 'Meets Expectations' ? 'blue' : 'orange'}>{a.result}</Badge> : '—' },
          { key: 's', header: 'Status', render: (a: any) => <StatusBadge status={a.status} /> },
          { key: 'd', header: 'Date', render: (a: any) => <span className="text-xs">{fDate(a.submitted_at ?? a.created_at)}</span> },
        ]} empty={<EmptyState icon={LuGraduationCap} title="No assessments" />} />
        {data && <Pagination page={Number(page)} pageSize={25} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Schedule an assessment" icon={LuGraduationCap} footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={!f.referee_id || !f.assessor_id} onClick={async () => {
        try { const r = await post('/api/assessments', { referee_id: f.referee_id, assessor_id: f.assessor_id, game_id: f.game_id ?? null, assessment_type: f.assessment_type, due_date: f.due_date || null }); toast.success('Assessment scheduled', 'The assessor was notified.'); setOpen(false); navigate(`/assessments/${r.id}`); } catch (e: any) { toast.error(e); }
      }}>Schedule</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Referee" className="sm:col-span-2"><SearchSelect options={(refs.data?.rows ?? []).map((r: any) => ({ value: r.id, label: `${r.first_name} ${r.last_name}`, sub: r.grade_name }))} value={f.referee_id} onChange={(v) => setF({ ...f, referee_id: v, game_id: null })} /></Field>
          <Field label="Assessor / mentor" className="sm:col-span-2"><SearchSelect options={(metaStaff.data?.staff ?? []).filter((s: any) => s.role === 'mentor' || s.role === 'super_admin' || s.role === 'regional_admin').map((s: any) => ({ value: s.id, label: s.name, sub: humanize(s.role) }))} value={f.assessor_id} onChange={(v) => setF({ ...f, assessor_id: v })} /></Field>
          <Field label="Match (optional)" className="sm:col-span-2"><SearchSelect options={(games.data ?? []).map((g: any) => ({ value: g.game_id, label: `${g.home_team} vs ${g.away_team}`, sub: `${g.position} · ${fDateTime(g.starts_at)}` }))} value={f.game_id} onChange={(v) => setF({ ...f, game_id: v })} placeholder={f.referee_id ? 'Choose a game' : 'Choose a referee first'} /></Field>
          <Field label="Type"><Select value={f.assessment_type} onChange={(e) => setF({ ...f, assessment_type: e.target.value })}>{['Formal Assessment', 'Mentoring Session', 'Upgrade Assessment', 'Fitness Review'].map((t) => <option key={t}>{t}</option>)}</Select></Field>
          <Field label="Due date"><Input type="date" value={f.due_date ?? ''} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

export function AssessmentPage({ id }: { id: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useApi<any>(`/api/assessments/${id}`);
  const [f, setF] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  useBlockNavigation(dirty);
  useEffect(() => { if (data) { const a = data.assessment; setF({ scores: a.scores ?? {}, strengths: a.strengths ?? '', improvements: a.improvements ?? '', recommendations: a.recommendations ?? '', training_recommended: a.training_recommended ?? '', confidential_notes: a.confidential_notes ?? '', follow_up_date: a.follow_up_date ?? '', result: a.result ?? '' }); setDirty(false); } }, [data]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data || !f) return <Skeleton className="h-96" />;
  const a = data.assessment, acc = data.access, max = data.scaleMax;
  const edit = acc.canEdit;
  const vals = Object.values(f.scores).filter((v) => typeof v === 'number') as number[];
  const avg = vals.length ? Math.round((vals.reduce((x, y) => x + y, 0) / vals.length) * 10) / 10 : null;
  const save = async (submit: boolean) => {
    if (submit) { const { ok } = await confirm({ title: 'Submit assessment?', body: 'The referee will be notified and can view the assessment (confidential notes stay private).', confirmLabel: 'Submit' }); if (!ok) return; }
    try { const r = await put(`/api/assessments/${id}`, { ...f, follow_up_date: f.follow_up_date || null, result: f.result || null, submit }); setDirty(false); toast.success(submit ? 'Assessment submitted' : 'Draft saved', `Overall ${r.overall ?? '—'}/${max}`); reload(); } catch (e: any) { toast.error(e); }
  };
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Assessments', to: '/assessments' }, { label: a.referee_name }]} title={`${a.assessment_type}: ${a.referee_name}`} badge={<StatusBadge status={a.status} />}
        subtitle={<>{a.grade_name} · Assessor {a.assessor_name}{a.game_number && <> · <Link to={`/games/${a.game_id}`} className="link">{a.home_team} vs {a.away_team}</Link> ({a.position}, {fDate(a.starts_at)})</>}</>}
        actions={<>
          <Button icon={LuPrinter} onClick={() => window.print()}>Print</Button>
          {(acc.staff || acc.isReferee) && <Link to={`/development/${a.referee_id}`}><Button icon={LuTrendingUp}>Development</Button></Link>}
          {acc.isReferee && a.status === 'Submitted' && <Button variant="success" icon={LuCheck} onClick={async () => { await post(`/api/assessments/${id}/acknowledge`); toast.success('Acknowledged'); reload(); }}>Acknowledge</Button>}
          {edit && <><Button icon={LuSave} onClick={() => save(false)}>Save draft</Button><Button variant="primary" icon={LuSend} onClick={() => save(true)}>Submit</Button></>}
        </>} />
      <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Card><CardHeader title="Performance criteria" subtitle={`Scale 0–${max}. Overall is the average of scored criteria.`} actions={<span className="font-display text-2xl font-semibold tabular">{avg ?? '—'}<span className="text-sm text-slate-400">/{max}</span></span>} />
            <div className="divide-y divide-line dark:divide-white/5">
              {data.criteria.map((c: any) => {
                const v = f.scores[c.key];
                return (
                  <div key={c.key} className="grid items-center gap-3 px-5 py-2.5 sm:grid-cols-[1fr_260px_48px]">
                    <span className="text-sm">{c.label}</span>
                    <input type="range" min={0} max={max} step={0.5} disabled={!edit} value={v ?? 0} aria-label={c.label} onChange={(e) => { setF({ ...f, scores: { ...f.scores, [c.key]: Number(e.target.value) } }); setDirty(true); }} className="accent-brand-600" />
                    <span className={cx('text-right font-display font-semibold tabular', v == null ? 'text-slate-300' : v >= max * 0.8 ? 'text-emerald-600' : v >= max * 0.65 ? 'text-blue-600' : 'text-amber-600')}>{v ?? '—'}</span>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card><CardHeader title="Written feedback" />
            <div className="grid gap-4 p-5">
              <Field label="Strengths"><Textarea disabled={!edit} rows={3} value={f.strengths} onChange={(e) => { setF({ ...f, strengths: e.target.value }); setDirty(true); }} /></Field>
              <Field label="Areas for improvement"><Textarea disabled={!edit} rows={3} value={f.improvements} onChange={(e) => { setF({ ...f, improvements: e.target.value }); setDirty(true); }} /></Field>
              <Field label="Development recommendations"><Textarea disabled={!edit} rows={3} value={f.recommendations} onChange={(e) => { setF({ ...f, recommendations: e.target.value }); setDirty(true); }} /></Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Recommended training"><Input disabled={!edit} value={f.training_recommended} onChange={(e) => { setF({ ...f, training_recommended: e.target.value }); setDirty(true); }} /></Field>
                <Field label="Follow-up assessment date"><Input disabled={!edit} type="date" value={f.follow_up_date} onChange={(e) => { setF({ ...f, follow_up_date: e.target.value }); setDirty(true); }} /></Field>
                <Field label="Overall result" hint="Leave blank to derive from score"><Select disabled={!edit} value={f.result} onChange={(e) => { setF({ ...f, result: e.target.value }); setDirty(true); }}><option value="">Automatic</option>{['Exceeds Expectations', 'Meets Expectations', 'Needs Improvement', 'Below Standard', 'Recommend Upgrade'].map((r) => <option key={r}>{r}</option>)}</Select></Field>
              </div>
            </div>
          </Card>
          {(acc.staff || acc.isAssessor) && (
            <Card className="border-amber-200 dark:border-amber-500/20"><CardHeader title={<span className="flex items-center gap-2"><LuLock className="size-4" />Confidential notes</span>} subtitle="Visible only to assessors and administrators — never to the referee." />
              <div className="p-5"><Textarea disabled={!edit} rows={3} value={f.confidential_notes} onChange={(e) => { setF({ ...f, confidential_notes: e.target.value }); setDirty(true); }} /></div>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card><CardHeader title="Summary" /><div className="p-5"><KeyValue cols={1} items={[['Overall', a.overall_score != null ? `${a.overall_score} / ${max}` : '—'], ['Result', a.result ?? '—'], ['Submitted', a.submitted_at ? fDateTime(a.submitted_at) : '—'], ['Due', a.due_date ? fYmd(a.due_date) : '—'], ['Follow-up', a.follow_up_date ? fYmd(a.follow_up_date) : '—']]} /></div></Card>
        </div>
      </div>
    </div>
  );
}

export function DevelopmentPage({ refereeId }: { refereeId: string }) {
  const { data, error, loading, reload } = useApi<any>(`/api/development/${refereeId}`);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-96" />;
  const p = data.person;
  const trend = data.history.map((h: any) => ({ date: fDate(h.submitted_at, { month: 'short', day: 'numeric', year: '2-digit' }), score: Number(h.overall_score) }));
  const latest = data.history[data.history.length - 1];
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Assessments', to: '/assessments' }, { label: p.name }]} title={`Development — ${p.name}`} subtitle={`${p.grade_name ?? ''} · ${p.years_experience ?? 0} years · ${p.referee_code ?? ''}`} actions={<Link to={`/referees/${p.id}`}><Button>Referee profile</Button></Link>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Assessments" value={data.history.length} tone="blue" />
        <StatTile label="Latest score" value={latest?.overall_score ?? '—'} tone="green" sub={latest?.result} />
        <StatTile label="Upgrade path" value={data.nextGrade?.name ?? 'Top classification'} tone="purple" />
        <StatTile label="Upcoming assessments" value={data.upcoming.length} tone="orange" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card><CardHeader title="Score trend" /><div className="p-4"><LineChart data={trend} x="date" yMax={10} series={[{ key: 'score', label: 'Overall score', color: '#7c3aed' }]} empty="No submitted assessments yet" /></div></Card>
        <Card><CardHeader title="Criteria — career average vs. last three" />
          <div className="divide-y divide-line dark:divide-white/5">{data.byCriterion.map((c: any) => (
            <div key={c.key} className="grid grid-cols-[1fr_120px_50px] items-center gap-3 px-5 py-1.5 text-sm"><span className="truncate">{c.label}</span>
              <div className="relative h-2 rounded-full bg-slate-100 dark:bg-white/8"><div className="absolute inset-y-0 left-0 rounded-full bg-brand-200" style={{ width: `${(c.avg ?? 0) * 10}%` }} /><div className="absolute inset-y-0 left-0 rounded-full bg-brand-600" style={{ width: `${(c.recent ?? 0) * 10}%`, opacity: 0.85 }} /></div>
              <span className={cx('text-right tabular', c.recent != null && c.avg != null && c.recent > c.avg ? 'text-emerald-600' : c.recent != null && c.avg != null && c.recent < c.avg ? 'text-red-600' : '')}>{c.recent ?? '—'}</span></div>
          ))}</div>
        </Card>
        <Card><CardHeader title="Latest feedback" />{latest ? <div className="space-y-3 p-5 text-sm"><p><b>Strengths:</b> {latest.strengths}</p><p><b>Improve:</b> {latest.improvements}</p><p><b>Recommendations:</b> {latest.recommendations}</p>{latest.training_recommended && <p><Badge tone="purple">Training</Badge> {latest.training_recommended}</p>}</div> : <EmptyState title="No feedback yet" />}</Card>
        <Card><CardHeader title="Experience by position & level" /><div className="grid gap-4 p-4 sm:grid-cols-2"><DonutChart height={150} data={data.workload.map((w: any) => ({ label: w.position, value: w.n }))} /><DonutChart height={150} data={data.levels.map((w: any) => ({ label: humanize(w.level), value: w.n }))} /></div></Card>
        <Card><CardHeader title="Assessment history" /><ul className="divide-y divide-line dark:divide-white/5">{[...data.history].reverse().map((h: any) => <li key={h.id}><Link to={`/assessments/${h.id}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3"><span className="text-sm">{fDate(h.submitted_at)} · {h.assessment_type} <span className="text-slate-500">by {h.assessor_name}</span></span><span className="font-semibold tabular">{h.overall_score}</span></Link></li>)}</ul></Card>
        <Card><CardHeader title="Certification history & follow-ups" /><ul className="divide-y divide-line dark:divide-white/5">{data.certHistory.map((c: any, i: number) => <li key={i} className="flex justify-between px-5 py-2 text-sm"><span>{c.name}{c.is_primary && <Badge tone="blue" className="ml-2">Current</Badge>}</span><span className="text-xs text-slate-500">{fYmd(c.issue_date)} – {fYmd(c.expiration_date)}</span></li>)}{data.followUps.map((f: any) => <li key={`f${f.id}`} className="flex justify-between px-5 py-2 text-sm"><span>Follow-up{f.training ? `: ${f.training}` : ''}</span><span className="text-xs text-slate-500">{fYmd(f.date)}</span></li>)}</ul></Card>
      </div>
    </div>
  );
}

// ================= Certifications =================
export function CertificationsPage() {
  const { can, me } = useAuth();
  const toast = useToast();
  const meta = useApi<any>('/api/meta');
  const all = can('certifications.view_all');
  const [status, setStatus] = useQueryState('status', '');
  const [cls, setCls] = useQueryState('classification', '');
  const [bg, setBg] = useQueryState('background', '');
  const [q, setQ] = useQueryState('q', '');
  const [page, setPage] = useQueryState('page', '1');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const { data, loading, error, reload } = useApi<any>(`/api/certifications${qs({ status, classification: cls, background: bg, q, page, sort, dir, primary: all ? '' : '0' })}`, { keepPrevious: true, live: ['certifications'] });
  const [edit, setEdit] = useState<any>(null);
  const refs = useApi<any>(edit && !edit.id ? '/api/referees?pageSize=500&sort=name' : null);
  const summary = Object.fromEntries((data?.summary ?? []).map((s: any) => [s.status, s.n]));
  const saveCert = async () => {
    const body: any = { classification: edit.classification, cert_number: edit.cert_number, issuing_org: edit.issuing_org, issue_date: edit.issue_date, expiration_date: edit.expiration_date, registration_year: Number(edit.registration_year), training_complete: !!edit.training_complete,
      fitness_status: edit.fitness_status, background_status: edit.background_status, safeguarding_status: edit.safeguarding_status, upgrade_eligible: !!edit.upgrade_eligible, manual_status: edit.manual_status || null, notes: edit.notes || null };
    try { if (edit.id) await patch(`/api/certifications/${edit.id}`, { ...body, reason: edit.reason || undefined }); else await post('/api/certifications', { ...body, user_id: edit.user_id, is_primary: true }); toast.success('Certification saved'); setEdit(null); reload(); } catch (e: any) { toast.error(e); }
  };
  return (
    <div>
      <PageHeader title={all ? 'Certifications' : 'My certifications'} subtitle={data?.note}
        actions={all && <>{can('certifications.manage') && <Button icon={LuBell} onClick={async () => { const r = await post('/api/certifications/notify-expiring'); toast.success(`Sent ${r.notified} expiration notice(s)`); }}>Notify expiring</Button>}<Button icon={LuDownload} onClick={() => download('/api/certifications/export.csv')}>Export</Button>{can('certifications.manage') && <Button variant="primary" icon={LuPlus} onClick={() => setEdit({ classification: 'grassroots', issuing_org: 'State Referee Committee', registration_year: new Date().getFullYear(), fitness_status: 'not_required', background_status: 'pending', safeguarding_status: 'pending', issue_date: todayYmd() })}>Add certification</Button>}</>} />
      {all && <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">{['Active', 'Expiring Soon', 'Expired', 'Pending Verification', 'Suspended', 'Inactive'].map((s) => <button key={s} onClick={() => setStatus(status === s ? '' : s)} className={cx('card px-4 py-3 text-left hover:shadow-pop', status === s && 'ring-2 ring-brand-500')}><StatusBadge status={s} /><p className="mt-1.5 font-display text-2xl font-semibold tabular">{num(summary[s] ?? 0)}</p></button>)}</div>}
      {all && <p className="mb-4 text-xs text-slate-500">Expiring Soon = within {data?.warnDays ?? 60} days. Requirements per competition (minimum classification, background screening, safeguarding, fitness) are configured on each <Link to="/competitions" className="link">competition</Link>.</p>}
      <Card>
        {all && <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Name or certificate #…" className="flex-1" />
          <Select className="w-52" value={cls} onChange={(e) => setCls(e.target.value)} aria-label="Classification"><option value="">All classifications</option>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select>
          <Select className="w-48" value={bg} onChange={(e) => setBg(e.target.value)} aria-label="Background"><option value="">Any background status</option>{['cleared', 'pending', 'expired', 'not_required'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
        </FilterBar>}
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir(''); } }} columns={[
          ...(all ? [{ key: 'name', header: 'Official', sortable: true, render: (c: any) => <Link to={`/referees/${c.user_id}`} className="font-medium hover:text-brand-700">{c.person_name}</Link> }] : []),
          { key: 'classification', header: 'Classification', sortable: true, render: (c: any) => <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: c.classification_color }} />{c.classification_name}</span> },
          { key: 'num', header: 'Certificate', render: (c: any) => <div><p className="font-mono text-xs">{c.cert_number}</p><p className="text-[11px] text-slate-500">{c.issuing_org}</p></div> },
          { key: 'expiration_date', header: 'Expires', sortable: true, render: (c: any) => fYmd(c.expiration_date) },
          { key: 'status', header: 'Status', sortable: true, render: (c: any) => <StatusBadge status={c.status} /> },
          { key: 'checks', header: 'Screening', render: (c: any) => <div className="flex flex-wrap gap-1"><Badge tone={c.background_status === 'cleared' ? 'green' : c.background_status === 'not_required' ? 'gray' : 'orange'}>BG {humanize(c.background_status)}</Badge><Badge tone={c.safeguarding_status === 'complete' ? 'green' : c.safeguarding_status === 'not_required' ? 'gray' : 'orange'}>SG {humanize(c.safeguarding_status)}</Badge>{c.fitness_status !== 'not_required' && <Badge tone={c.fitness_status === 'passed' ? 'green' : 'orange'}>Fitness {c.fitness_status}</Badge>}</div> },
          { key: 'v', header: 'Verification', render: (c: any) => <span className="text-xs">{c.verification_status === 'simulated' ? 'Simulated — not verified' : humanize(c.verification_status)}</span> },
          { key: 'up', header: 'Upgrade', render: (c: any) => c.upgrade_eligible ? <Badge tone="purple">Eligible</Badge> : '—' },
          ...(can('certifications.manage') ? [{ key: 'a', header: '', render: (c: any) => <Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setEdit({ ...c, reason: '' })}>Edit</Button> }] : []),
        ]} empty={<EmptyState icon={LuBadgeCheck} title="No certifications found" />} />
        {data && <Pagination page={Number(page)} pageSize={25} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} size="lg" title={edit?.id ? `Edit certification — ${edit.person_name}` : 'Add certification'} icon={LuShieldCheck} footer={<>
        {edit?.id && edit.verification_status !== 'simulated' && <Button onClick={async () => { await post(`/api/certifications/${edit.id}/verify`, { status: 'verified' }); toast.success('Marked verified'); setEdit(null); reload(); }}>Mark verified</Button>}
        <span className="flex-1" /><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={saveCert}>Save</Button></>}>
        {edit && <div className="grid gap-3 sm:grid-cols-3">
          {!edit.id && <Field label="Official" className="sm:col-span-3"><SearchSelect options={(refs.data?.rows ?? []).map((r: any) => ({ value: r.id, label: `${r.first_name} ${r.last_name}`, sub: r.referee_code }))} value={edit.user_id} onChange={(v) => setEdit({ ...edit, user_id: v })} /></Field>}
          <Field label="Classification"><Select value={edit.classification} onChange={(e) => setEdit({ ...edit, classification: e.target.value })}>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select></Field>
          <Field label="Certificate number"><Input value={edit.cert_number ?? ''} onChange={(e) => setEdit({ ...edit, cert_number: e.target.value })} /></Field>
          <Field label="Issuing organization"><Input value={edit.issuing_org ?? ''} onChange={(e) => setEdit({ ...edit, issuing_org: e.target.value })} /></Field>
          <Field label="Issue date"><Input type="date" value={edit.issue_date ?? ''} onChange={(e) => setEdit({ ...edit, issue_date: e.target.value })} /></Field>
          <Field label="Expiration date"><Input type="date" value={edit.expiration_date ?? ''} onChange={(e) => setEdit({ ...edit, expiration_date: e.target.value })} /></Field>
          <Field label="Registration year"><Input type="number" value={edit.registration_year ?? ''} onChange={(e) => setEdit({ ...edit, registration_year: e.target.value })} /></Field>
          <Field label="Background screening"><Select value={edit.background_status} onChange={(e) => setEdit({ ...edit, background_status: e.target.value })}>{['cleared', 'pending', 'expired', 'not_required'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></Field>
          <Field label="Safeguarding training"><Select value={edit.safeguarding_status} onChange={(e) => setEdit({ ...edit, safeguarding_status: e.target.value })}>{['complete', 'pending', 'expired', 'not_required'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></Field>
          <Field label="Fitness test"><Select value={edit.fitness_status} onChange={(e) => setEdit({ ...edit, fitness_status: e.target.value })}>{['passed', 'failed', 'pending', 'not_required'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></Field>
          <Field label="Status override"><Select value={edit.manual_status ?? ''} onChange={(e) => setEdit({ ...edit, manual_status: e.target.value })}><option value="">Automatic (by dates)</option><option>Pending Verification</option><option>Suspended</option><option>Inactive</option></Select></Field>
          <div className="flex items-end gap-4 sm:col-span-2"><Checkbox checked={!!edit.training_complete} onChange={(v) => setEdit({ ...edit, training_complete: v })} label="Required training complete" /><Checkbox checked={!!edit.upgrade_eligible} onChange={(v) => setEdit({ ...edit, upgrade_eligible: v })} label="Upgrade eligible" /></div>
          <Field label="Notes" className="sm:col-span-3"><Textarea value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          {edit.id && <Field label="Reason for change (audited)" className="sm:col-span-3"><Input value={edit.reason ?? ''} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field>}
          {edit.verification_status === 'simulated' && <p className="text-xs text-slate-500 sm:col-span-3">Seeded demonstration certifications are simulated and cannot be marked as verified.</p>}
        </div>}
      </Modal>
    </div>
  );
}
