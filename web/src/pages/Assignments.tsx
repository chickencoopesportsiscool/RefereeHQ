import React, { useMemo, useState } from 'react';
import { LuSparkles, LuSend, LuBell, LuGripVertical, LuUndo2, LuCheck, LuX, LuDownload, LuSearch, LuTriangleAlert, LuCircleCheck, LuClock, LuHistory, LuLayoutGrid, LuInbox, LuCalendarRange } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, qs, download } from '../lib/api';
import { Link, useQueryState } from '../lib/router';
import { addDays, cx, fDay, fTime, fDateTime, relative, todayYmd, num } from '../lib/format';
import {
  AssignmentIcon, Badge, Button, Card, CardHeader, Checkbox, CompetitionChip, DataTable, EmptyState, ErrorState, Field, Input, PageHeader, Pagination,
  SearchInput, SearchSelect, Segmented, Select, Skeleton, StatTile, StatusBadge, Tabs, Toggle, useConfirm, useToast,
} from '../ui/core';
import { AssignmentCard, PositionTag } from './shared';
import { CandidatePicker, useAssign } from './GameDetail';
import { refreshBadges } from '../layout/Shell';

function MyAssignments() {
  const [tab, setTab] = useQueryState('tab', 'pending');
  const [page, setPage] = useQueryState('page', '1');
  const map: Record<string, any> = { pending: { when: 'upcoming', status: 'Pending' }, upcoming: { when: 'upcoming', status: 'Accepted' }, past: { when: 'past' }, declined: { when: 'all', status: 'Declined' } };
  const { data, loading, error, reload } = useApi<any>(`/api/assignments/mine${qs({ ...map[tab], page, pageSize: 20 })}`, { live: ['assignments'], keepPrevious: true });
  return (
    <div>
      <PageHeader title="My assignments" subtitle="Accept or decline offers, request releases and download your schedule." actions={<Button icon={LuDownload} onClick={() => download('/api/calendar.ics?mine=1')}>Add to calendar (.ics)</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ key: 'pending', label: 'Awaiting response', icon: LuClock }, { key: 'upcoming', label: 'Accepted', icon: LuCircleCheck }, { key: 'past', label: 'History', icon: LuHistory }, { key: 'declined', label: 'Declined', icon: LuX }]} />
      {error && <ErrorState error={error} onRetry={reload} />}
      {loading && !data && <div className="grid gap-3 lg:grid-cols-2">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-40" />)}</div>}
      {data && data.rows.length === 0 && <Card><EmptyState icon={LuInbox} title={tab === 'pending' ? 'No offers awaiting a response' : 'Nothing here yet'} /></Card>}
      {data && tab !== 'past' && <div className="grid gap-3 lg:grid-cols-2">{data.rows.map((a: any) => <AssignmentCard key={a.assignment_id} a={a} onChanged={reload} />)}</div>}
      {data && tab === 'past' && data.rows.length > 0 && (
        <Card><DataTable rows={data.rows} rowKey="assignment_id" columns={[
          { key: 'd', header: 'Date', render: (a: any) => <span className="tabular">{fDay(a.starts_at)} {fTime(a.starts_at)}</span> },
          { key: 'p', header: 'Position', render: (a: any) => <PositionTag p={a.position} /> },
          { key: 'm', header: 'Match', render: (a: any) => <Link to={`/games/${a.id}`} className="font-medium hover:text-brand-700">{a.home_team} vs {a.away_team}</Link> },
          { key: 'c', header: 'Competition', render: (a: any) => <CompetitionChip name={a.competition} color={a.competition_color} /> },
          { key: 's', header: 'Score', render: (a: any) => a.home_score != null ? `${a.home_score}–${a.away_score}` : '—' },
          { key: 'st', header: 'Status', render: (a: any) => <StatusBadge status={a.assignment_status} /> },
          { key: 'r', header: 'Report', render: (a: any) => a.position === 'REF' ? <Link to={`/match-reports/${a.id}`}><StatusBadge status={a.report_status ?? 'Not started'} /></Link> : '—' },
        ]} /></Card>
      )}
      {data && data.total > 20 && <Card className="mt-3"><Pagination page={Number(page)} pageSize={20} total={data.total} onPage={(p) => setPage(String(p))} /></Card>}
    </div>
  );
}

function Board() {
  const [date, setDate] = useQueryState('date', addDays(todayYmd(), 1));
  const [comp, setComp] = useQueryState('competition_id', '');
  const [onlyOpen, setOnlyOpen] = useQueryState('open', '1');
  const [q, setQ] = useState('');
  const [picker, setPicker] = useState<null | { game: any; position: string }>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const toast = useToast();
  const meta = useApi<any>('/api/meta');
  const games = useApi<any>(`/api/games/range${qs({ from: date, to: date, competition_id: comp, coverage: onlyOpen === '1' ? 'unfilled' : '' })}`, { live: ['assignments', 'games'], keepPrevious: true });
  const { can } = useAuth();
  const canAssign = can('assignments.manage') && can('availability.view_all');
  const officials = useApi<any>(canAssign ? `/api/officials/available${qs({ date, from: '07:00', to: '21:00', status: 'free' })}` : null, { live: ['assignments', 'availability'], keepPrevious: true });
  const { assign, modal } = useAssign(() => { games.reload(); officials.reload(); refreshBadges(); });
  const list = (officials.data?.rows ?? []).filter((o: any) => !q || o.name.toLowerCase().includes(q.toLowerCase()) || (o.grade_name ?? '').toLowerCase().includes(q.toLowerCase()) || (o.city ?? '').toLowerCase().includes(q.toLowerCase()));
  const rows = (games.data?.rows ?? []).filter((g: any) => !['Canceled', 'Postponed', 'Completed'].includes(g.status));
  const drafts = rows.flatMap((g: any) => g.crew?.filter((c: any) => c.status === 'Draft' && c.referee_id).map((c: any) => c.id) ?? []);
  return (
    <div className={cx('grid gap-4', canAssign && 'xl:grid-cols-[1fr_340px]')}>
      <Card className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 dark:border-white/8">
          <Button size="sm" onClick={() => setDate(addDays(date, -1))}>‹</Button>
          <input type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="field-input !w-auto !py-1.5" />
          <Button size="sm" onClick={() => setDate(addDays(date, 1))}>›</Button>
          <SearchSelect className="w-60" placeholder="All competitions" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name, color: c.color }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />
          <Checkbox checked={onlyOpen === '1'} onChange={(v) => setOnlyOpen(v ? '1' : '0')} label="Only games needing officials" />
          <Button size="sm" variant="primary" icon={LuSend} className="ml-auto" disabled={!drafts.length} onClick={async () => { const r = await post('/api/assignments/publish', { assignment_ids: drafts }); toast.success(`Published ${r.published} assignment(s)`); games.reload(); }}>Publish {drafts.length} drafts</Button>
        </div>
        <p className="border-b border-line bg-slate-50/60 px-4 py-2 text-xs text-slate-500 dark:border-white/8 dark:bg-white/2">{canAssign ? 'Drag an official from the right onto an open position, or click a position to search all officials with suitability scores.' : 'Read-only view of crew coverage. Assigning officials requires assignor permissions.'}</p>
        {games.error && <div className="p-4"><ErrorState error={games.error} onRetry={games.reload} /></div>}
        {games.loading && !games.data && <div className="space-y-3 p-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div>}
        {games.data && rows.length === 0 && <EmptyState icon={LuCircleCheck} title="No games need officials on this day" body="Pick another date or include fully assigned games." />}
        <ul className="divide-y divide-line dark:divide-white/6">
          {rows.map((g: any) => (
            <li key={g.id} className="px-4 py-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="w-16 text-sm font-semibold tabular">{fTime(g.starts_at)}</span>
                <CompetitionChip name={g.competition} color={g.competition_color} />
                <Link to={`/games/${g.id}`} className="min-w-0 flex-1 truncate text-sm font-semibold hover:text-brand-700">{g.home_team} vs {g.away_team}</Link>
                <span className="text-xs text-slate-500">{g.venue}{g.field ? ` · ${g.field}` : ''}</span>
              </div>
              <div className="flex flex-wrap gap-2 pl-0 sm:pl-[72px]">
                {(g.crew ?? []).map((c: any) => {
                  const key = `${g.id}|${c.position}`;
                  const open = !c.referee_id || c.status === 'Declined';
                  return (
                    <button key={c.position} type="button" disabled={!canAssign} onClick={() => canAssign && setPicker({ game: g, position: c.position })}
                      onDragOver={(e) => { if (!canAssign) return; e.preventDefault(); setDragOver(key); }} onDragLeave={() => setDragOver(null)}
                      onDrop={(e) => { e.preventDefault(); setDragOver(null); const raw = e.dataTransfer.getData('text/official'); if (raw) { const o = JSON.parse(raw); assign(g.id, c.position, o.id, o.name); } }}
                      className={cx('flex min-w-[150px] items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[13px] transition',
                        dragOver === key ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-500/30 dark:bg-brand-500/15' : open ? 'border-dashed border-slate-300 hover:border-brand-400 hover:bg-brand-50/50 dark:border-white/20' : 'border-line bg-white hover:border-slate-300 dark:border-white/10 dark:bg-navy-850')}>
                      <PositionTag p={c.position} />
                      <AssignmentIcon status={c.referee_id ? c.status : 'Unassigned'} className="size-4" />
                      <span className={cx('truncate', open && 'text-slate-400')}>{c.name && c.status !== 'Declined' ? c.name : c.status === 'Declined' ? `${c.name} (declined)` : 'Drop or click'}</span>
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {canAssign && <Card className="xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-hidden">
        <CardHeader title="Available officials" subtitle={`${fDay(date + 'T12:00:00Z')} · ${officials.data ? `${officials.data.counts.available} marked available, ${officials.data.counts.unknown} not submitted` : '…'}`} />
        <div className="border-b border-line p-3 dark:border-white/8"><SearchInput value={q} onChange={setQ} placeholder="Filter officials…" /></div>
        <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto xl:max-h-[calc(100vh-15rem)] dark:divide-white/5">
          {officials.loading && !officials.data && <li className="p-3"><Skeleton className="h-40" /></li>}
          {list.slice(0, 200).map((o: any) => (
            <li key={o.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/official', JSON.stringify({ id: o.id, name: o.name })); e.dataTransfer.effectAllowed = 'copy'; }}
              className="group flex cursor-grab items-center gap-2 px-3 py-2 hover:bg-slate-50 active:cursor-grabbing dark:hover:bg-white/3">
              <LuGripVertical className="size-4 text-slate-300 group-hover:text-slate-500" />
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{o.name}</p><p className="truncate text-xs text-slate-500">{o.grade_name} · {o.city ?? '—'}</p></div>
              <div className="text-right"><Badge tone={o.availability === 'available' ? 'green' : 'gray'}>{o.availability === 'available' ? 'Available' : 'Not set'}</Badge>{o.games_that_day > 0 && <p className="mt-0.5 text-[10.5px] text-slate-500">{o.games_that_day} game(s) that day</p>}</div>
            </li>
          ))}
        </ul>
      </Card>}
      {picker && <CandidatePicker open onClose={() => setPicker(null)} game={{ id: picker.game.id, label: `${picker.game.home_team} vs ${picker.game.away_team} · ${fDateTime(picker.game.starts_at)}` }} position={picker.position} onPick={(r) => assign(picker.game.id, picker.position, r.id, r.name)} />}
      {modal}
    </div>
  );
}

function AutoAssign() {
  const toast = useToast();
  const confirm = useConfirm();
  const meta = useApi<any>('/api/meta');
  const batches = useApi<any>('/api/autoassign/batches', { live: ['assignments'] });
  const [scope, setScope] = useState('range');
  const [id, setId] = useState<any>(null);
  const [from, setFrom] = useState(todayYmd());
  const [to, setTo] = useState(addDays(todayYmd(), 7));
  const [vacantOnly, setVacantOnly] = useState(true);
  const [preview, setPreview] = useState<any>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const run = async () => {
    setBusy('preview'); setPreview(null); setExcluded(new Set());
    try { setPreview(await post('/api/autoassign/preview', { scope, id: id ?? undefined, from: scope === 'range' || scope === 'competition' ? from : undefined, to: scope === 'range' || scope === 'competition' ? to : undefined, vacantOnly })); }
    catch (e: any) { toast.error(e); } finally { setBusy(null); }
  };
  const apply = async () => {
    const proposals = preview.proposals.filter((p: any) => !excluded.has(`${p.game_id}|${p.position}`)).map((p: any) => ({ game_id: p.game_id, position: p.position, official_id: p.official_id, score: p.score }));
    setBusy('apply');
    try {
      const r = await post('/api/autoassign/apply', { scope, id: id ?? undefined, from, to, vacantOnly, proposals });
      toast.success(`${r.applied} draft assignments created`, r.skipped.length ? `${r.skipped.length} skipped because data changed since the preview.` : 'Review on the board, then publish.');
      setPreview(null); batches.reload(); refreshBadges();
    } catch (e: any) { toast.error(e); } finally { setBusy(null); }
  };
  const selCount = preview ? preview.proposals.length - excluded.size : 0;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Intelligent automatic assigning" icon={LuSparkles} subtitle="Recommends the most suitable conflict-free official for each open position. Results are created as unpublished drafts." />
        <div className="grid gap-4 p-5 md:grid-cols-[200px_1fr_auto] md:items-end">
          <Field label="Scope"><Select value={scope} onChange={(e) => { setScope(e.target.value); setId(null); }}><option value="range">Date range</option><option value="tournament">Entire tournament</option><option value="competition">Competition</option><option value="game">Single game</option></Select></Field>
          <div className="grid gap-3 sm:grid-cols-3">
            {scope === 'tournament' && <Field label="Tournament" className="sm:col-span-3"><SearchSelect options={(meta.data?.tournaments ?? []).filter((t: any) => t.status !== 'completed').map((t: any) => ({ value: t.id, label: t.name, sub: `${t.start_date} – ${t.end_date}` }))} value={id} onChange={setId} /></Field>}
            {scope === 'competition' && <Field label="Competition"><SearchSelect options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name, color: c.color }))} value={id} onChange={setId} /></Field>}
            {scope === 'game' && <Field label="Game ID" hint="Open a game and use “Auto-fill vacancies”, or enter its numeric ID." className="sm:col-span-3"><Input type="number" value={id ?? ''} onChange={(e) => setId(Number(e.target.value) || null)} /></Field>}
            {(scope === 'range' || scope === 'competition') && <>
              <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </>}
          </div>
          <Button variant="primary" icon={LuSparkles} loading={busy === 'preview'} onClick={run} disabled={scope !== 'range' && !id}>Preview</Button>
          <div className="md:col-span-3"><Toggle checked={vacantOnly} onChange={setVacantOnly} label="Fill only vacant positions" description="When off, unpublished draft assignments in scope are also re-optimized. Published assignments are never changed." /></div>
        </div>
        <div className="border-t border-line bg-slate-50/60 px-5 py-3 text-xs text-slate-500 dark:border-white/8 dark:bg-white/2">
          <b>How scoring works:</b> qualification fit (25), availability (15), proximity (15), experience (15), evaluations (10), preferences (10), workload balance (10), plus a development bonus for upgrade candidates. Officials with any hard restriction (certification, safeguarding, age, declared conflict, overlap) or any warning (rest, travel time, workload, unavailability) are never proposed.
        </div>
      </Card>
      {preview && (
        <Card>
          <CardHeader title={`Preview — ${preview.label || 'selection'}`} subtitle={`${preview.games} games · ${preview.openSlots} open positions · ${preview.proposals.length} proposals · ${preview.unfilled.length} unfilled · computed in ${preview.ms} ms`}
            actions={<><Button onClick={() => setPreview(null)}>Discard</Button><Button variant="primary" icon={LuCheck} loading={busy === 'apply'} disabled={!selCount} onClick={apply}>Create {selCount} drafts</Button></>} />
          <DataTable rows={preview.proposals.map((p: any) => ({ ...p, key: `${p.game_id}|${p.position}` }))} rowKey="key" dense columns={[
            { key: 'sel', header: '', render: (p: any) => { const k = `${p.game_id}|${p.position}`; return <Checkbox checked={!excluded.has(k)} onChange={(v) => { const s = new Set(excluded); v ? s.delete(k) : s.add(k); setExcluded(s); }} />; } },
            { key: 'g', header: 'Game', render: (p: any) => <div><Link to={`/games/${p.game_id}`} className="font-medium hover:text-brand-700">{p.game?.home_team} vs {p.game?.away_team}</Link><p className="text-xs text-slate-500">{fDateTime(p.game?.starts_at)} · {p.game?.venue}</p></div> },
            { key: 'p', header: 'Position', render: (p: any) => <PositionTag p={p.position} /> },
            { key: 'o', header: 'Proposed official', render: (p: any) => <Link to={`/referees/${p.official_id}`} className="font-medium hover:text-brand-700">{p.official_name}</Link> },
            { key: 's', header: 'Score', render: (p: any) => <span className={cx('font-display text-base font-bold tabular', p.score >= 75 ? 'text-emerald-600' : p.score >= 55 ? 'text-blue-600' : 'text-amber-600')}>{p.score}</span> },
            { key: 'b', header: 'Why', render: (p: any) => <p className="max-w-md text-xs text-slate-500">{p.breakdown.filter((b: any) => b.points > 0).map((b: any) => `${b.label} +${b.points}`).join(' · ')}</p> },
          ]} />
          {preview.unfilled.length > 0 && (
            <div className="border-t border-line px-5 py-3 dark:border-white/8">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-amber-700"><LuTriangleAlert className="size-4" />{preview.unfilled.length} position(s) could not be filled automatically</p>
              <ul className="grid gap-1 text-xs text-slate-600 md:grid-cols-2 dark:text-slate-300">{preview.unfilled.slice(0, 40).map((u: any, i: number) => <li key={i}><b>{u.position}</b> · <Link to={`/games/${u.game_id}`} className="hover:underline">{u.game?.home_team} vs {u.game?.away_team}</Link> — {u.reason}</li>)}</ul>
            </div>
          )}
        </Card>
      )}
      <Card>
        <CardHeader title="Automatic assigning history" icon={LuHistory} subtitle="Undo reverts drafts that have not been published or changed since." />
        <DataTable rows={batches.data} loading={batches.loading} columns={[
          { key: 'created_at', header: 'When', render: (b: any) => fDateTime(b.created_at) },
          { key: 'by', header: 'By', render: (b: any) => b.created_by_name },
          { key: 'scope', header: 'Scope', render: (b: any) => b.scope_label },
          { key: 'n', header: 'Assigned', render: (b: any) => <span className="tabular">{b.assigned_count}</span> },
          { key: 'st', header: 'State', render: (b: any) => b.undone_at ? <Badge>Undone</Badge> : <span className="text-xs text-slate-500">{b.still_draft} draft · {b.published} published</span> },
          { key: 'a', header: '', render: (b: any) => !b.undone_at && <Button size="sm" icon={LuUndo2} onClick={async () => { const { ok } = await confirm({ title: 'Undo this automatic assigning run?', body: `${b.still_draft} draft assignment(s) will be reverted. Published assignments are kept.`, confirmLabel: 'Undo' }); if (ok) { try { const r = await post(`/api/autoassign/batches/${b.id}/undo`); toast.success(`Reverted ${r.reverted}`, r.kept ? `${r.kept} kept (already published or changed)` : undefined); batches.reload(); } catch (e: any) { toast.error(e); } } }}>Undo</Button> },
        ]} empty={<EmptyState title="No automatic assigning runs yet" />} />
      </Card>
    </div>
  );
}

function Releases() {
  const { data, loading, reload } = useApi<any>('/api/assignments/releases', { live: ['assignments'] });
  const toast = useToast();
  const confirm = useConfirm();
  const decide = async (r: any, approve: boolean) => {
    const { ok, reason } = await confirm({ title: `${approve ? 'Approve' : 'Deny'} release for ${r.referee_name}?`, reason: 'optional', confirmLabel: approve ? 'Approve' : 'Deny', tone: approve ? 'primary' : 'danger' });
    if (!ok) return;
    try { await post(`/api/assignments/${r.id}/release-decision`, { approve, note: reason }); toast.success(approve ? 'Release approved — position reopened' : 'Release denied'); reload(); refreshBadges(); } catch (e: any) { toast.error(e); }
  };
  return (
    <Card>
      <CardHeader title="Release requests" subtitle="Officials asking to be released from accepted assignments" />
      <DataTable rows={data} loading={loading} columns={[
        { key: 'r', header: 'Official', render: (r: any) => <Link to={`/referees/${r.referee_id}`} className="font-medium hover:text-brand-700">{r.referee_name}</Link> },
        { key: 'p', header: 'Position', render: (r: any) => <PositionTag p={r.position} /> },
        { key: 'g', header: 'Game', render: (r: any) => <div><Link to={`/games/${r.game_id}`} className="hover:text-brand-700">{r.home_team} vs {r.away_team}</Link><p className="text-xs text-slate-500">{fDateTime(r.starts_at)} · {relative(r.starts_at)}</p></div> },
        { key: 'reason', header: 'Reason', render: (r: any) => <span className="text-sm text-slate-600 dark:text-slate-300">{r.release_reason}</span> },
        { key: 'a', header: '', render: (r: any) => <div className="flex justify-end gap-2"><Button size="sm" icon={LuX} onClick={() => decide(r, false)}>Deny</Button><Button size="sm" variant="success" icon={LuCheck} onClick={() => decide(r, true)}>Approve</Button></div> },
      ]} empty={<EmptyState icon={LuCircleCheck} title="No pending release requests" />} />
    </Card>
  );
}

export function AssignmentsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useQueryState('tab', new URLSearchParams(location.search).get('auto') ? 'auto' : 'board');
  const summary = useApi<any>(can('assignments.view_all') ? '/api/assignments/summary' : null, { live: ['assignments'] });
  const toast = useToast();
  if (!can('assignments.view_all')) return <MyAssignments />;
  const s = summary.data;
  return (
    <div>
      <PageHeader title="Assignments" subtitle="Build crews, resolve conflicts and publish assignments."
        actions={<>
          {can('assignments.publish') && <Button icon={LuBell} onClick={async () => { const r = await post('/api/assignments/remind'); toast.success(`Reminders sent to ${r.notified} official(s)`); }}>Remind pending</Button>}
          {can('assignments.publish') && <Button variant="primary" icon={LuSend} disabled={!s?.drafts} onClick={async () => { const r = await post('/api/assignments/publish', { all_drafts: true }); toast.success(`Published ${r.published} assignments`, `${r.games} games updated; officials notified.`); summary.reload(); }}>Publish all drafts{s?.drafts ? ` (${s.drafts})` : ''}</Button>}
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <StatTile label="Open positions" value={num(s?.open)} tone="red" loading={!s} />
        <StatTile label="Unpublished drafts" value={num(s?.drafts)} tone="slate" loading={!s} />
        <StatTile label="Awaiting response" value={num(s?.pending)} tone="orange" loading={!s} />
        <StatTile label="Accepted" value={num(s?.accepted)} tone="green" loading={!s} />
        <StatTile label="Declined" value={num(s?.declined)} tone="red" loading={!s} />
        <StatTile label="Release requests" value={num(s?.releases)} tone="purple" loading={!s} />
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ key: 'board', label: 'Assigning board', icon: LuLayoutGrid }, ...(can('assignments.manage') ? [{ key: 'auto', label: 'Auto-assign', icon: LuSparkles }] : []), { key: 'releases', label: 'Release requests', icon: LuInbox, count: s?.releases ?? null }]} />
      {tab === 'board' && <Board />}
      {tab === 'auto' && <AutoAssign />}
      {tab === 'releases' && <Releases />}
    </div>
  );
}
