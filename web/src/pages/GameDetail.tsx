import React, { useMemo, useState } from 'react';
import {
  LuPencil, LuCopy, LuBan, LuArchive, LuRotateCcw, LuSend, LuUserPlus, LuUserMinus, LuMail, LuPhone, LuTriangleAlert, LuShieldAlert, LuCircleCheck, LuMapPin, LuClock,
  LuSparkles, LuPlus, LuTrash2, LuFileText, LuTrophy, LuPrinter, LuHistory, LuInfo, LuCheck, LuX, LuDollarSign, LuEllipsis, LuUsers, LuNavigation, LuFlag, LuMessageSquare, LuCalendarClock,
} from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, patch, del, qs, ApiError } from '../lib/api';
import { Link, useNavigate } from '../lib/router';
import { cx, fDay, fTime, fDateTime, fFull, money, relative, toCents, centsToInput, num, humanize } from '../lib/format';
import {
  AssignmentIcon, Avatar, Badge, Button, Card, CardHeader, Checkbox, CompetitionChip, EmptyState, ErrorState, Field, IconButton, Input, KeyValue, Menu, Modal, PageHeader,
  SearchInput, SearchSelect, Select, Skeleton, StatusBadge, Tabs, Textarea, useConfirm, useToast,
} from '../ui/core';
import { GameFormModal } from './Games';
import { PositionTag, POSITION_NAMES } from './shared';
import { refreshBadges } from '../layout/Shell';

/** Assign an official, handling hard restrictions (blocked) and warnings (override with documented reason). */
export function useAssign(onDone: () => void) {
  const toast = useToast();
  const [override, setOverride] = useState<null | { gameId: number; position: string; refereeId: number; warnings: any[]; name?: string }>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const { can } = useAuth();
  const assign = async (gameId: number, position: string, refereeId: number, name?: string, overrideReason?: string) => {
    try {
      const r = await post(`/api/games/${gameId}/assign`, { position, referee_id: refereeId, override_reason: overrideReason ?? null });
      toast.success(`${name ?? 'Official'} assigned as ${position}`, `Draft — publish to notify. Suitability ${r.evaluation.score}/100.`);
      setOverride(null); setReason(''); onDone();
      return true;
    } catch (e: any) {
      if (e.status === 409 && e.details?.requiresOverride) { setOverride({ gameId, position, refereeId, warnings: e.details.warnings, name }); return false; }
      if (e.status === 422 && e.details?.hard) { toast.error('Cannot assign — hard restriction', e.details.hard.map((h: any) => h.message).join(' ')); return false; }
      toast.error(e); return false;
    }
  };
  const modal = (
    <Modal open={!!override} onClose={() => setOverride(null)} size="sm" title="Override conflict warnings?" icon={LuTriangleAlert}
      subtitle={`${override?.name ?? 'This official'} → ${override?.position}`}
      footer={<><Button onClick={() => setOverride(null)}>Cancel</Button><Button variant="danger" disabled={!can('assignments.override') || reason.trim().length < 5} loading={busy}
        onClick={async () => { setBusy(true); await assign(override!.gameId, override!.position, override!.refereeId, override!.name, reason); setBusy(false); }}>Override & assign</Button></>}>
      <ul className="space-y-2">{override?.warnings.map((w, i) => <li key={i} className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><LuTriangleAlert className="mt-0.5 size-4 shrink-0" /><span><b className="font-semibold">{humanize(w.type)}:</b> {w.message}</span></li>)}</ul>
      {can('assignments.override') ? (
        <Field label="Documented reason (required, recorded in the audit log)" className="mt-4"><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Official confirmed by phone; fields are adjacent" /></Field>
      ) : <p className="mt-4 text-sm text-red-600">You do not have permission to override warnings.</p>}
      <p className="mt-3 text-xs text-slate-500">Hard safeguarding and eligibility restrictions can never be overridden.</p>
    </Modal>
  );
  return { assign, modal };
}

function ScoreBreakdown({ items, score }: { items: any[]; score: number }) {
  return (
    <div className="w-72 space-y-1.5 p-3 text-xs">
      <p className="flex justify-between font-semibold"><span>Suitability score</span><span className="tabular">{score}/100</span></p>
      {items.map((b) => (
        <div key={b.label}>
          <div className="flex justify-between"><span className="text-slate-600 dark:text-slate-300">{b.label}</span><span className={cx('tabular font-semibold', b.points < 0 && 'text-red-600')}>{b.points > 0 ? '+' : ''}{b.points}{b.max ? ` / ${b.max}` : ''}</span></div>
          <p className="text-[11px] text-slate-400">{b.note}</p>
        </div>
      ))}
    </div>
  );
}
function ScorePill({ row }: { row: any }) {
  const [open, setOpen] = useState(false);
  const color = !row.eligible ? 'bg-slate-100 text-slate-400 dark:bg-white/5' : row.score >= 75 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200' : row.score >= 55 ? 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200';
  return (
    <span className="relative inline-block" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} className={cx('inline-flex h-7 w-11 items-center justify-center rounded-md font-display text-sm font-bold tabular', color)} aria-label={`Suitability ${row.score}`}>{row.eligible ? row.score : '—'}</button>
      {open && <div className="absolute right-0 top-8 z-50 rounded-xl border border-line bg-white shadow-pop dark:border-white/10 dark:bg-navy-850"><ScoreBreakdown items={row.breakdown} score={row.score} /></div>}
    </span>
  );
}

/** Searchable referee selection window for one position. */
export function CandidatePicker({ open, onClose, game, position, onPick }: { open: boolean; onClose: () => void; game: { id: number; label?: string }; position: string; onPick: (row: any) => Promise<boolean> }) {
  const [q, setQ] = useState('');
  const [eligibleOnly, setEligibleOnly] = useState(true);
  const { data, loading, error, reload } = useApi<any>(open ? `/api/games/${game.id}/candidates${qs({ position, q, eligible: eligibleOnly ? 1 : '' })}` : null);
  const [busyId, setBusyId] = useState<number | null>(null);
  return (
    <Modal open={open} onClose={onClose} size="full" title={<span className="flex items-center gap-2">Select official for <PositionTag p={position} /> <span className="text-sm font-normal text-slate-500">{POSITION_NAMES[position]}</span></span>}
      subtitle={game.label} icon={LuUserPlus}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search by name, city or classification…" className="min-w-[260px] flex-1" autoFocus />
        <Checkbox checked={eligibleOnly} onChange={setEligibleOnly} label="Eligible officials only" />
        <span className="text-xs text-slate-500">{data ? `${data.total} officials` : ''} · Hover a score for its explanation. {data?.distanceNote}</span>
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="overflow-x-auto rounded-xl border border-line dark:border-white/8">
          <table className="w-full text-sm">
            <thead className="table-head"><tr>{['Official', 'Classification', 'Availability', 'Same day', 'Experience', `${position} games`, 'Distance', 'Certification', 'Rating', 'Workload', 'Score', ''].map((h) => <th key={h} className="border-b border-line px-3 py-2.5 dark:border-white/8">{h}</th>)}</tr></thead>
            <tbody>
              {loading && !data && Array.from({ length: 8 }).map((_, i) => <tr key={i}><td colSpan={12} className="px-3 py-2"><Skeleton className="h-6" /></td></tr>)}
              {data?.rows?.length === 0 && <tr><td colSpan={12}><EmptyState title="No officials match" body={eligibleOnly ? 'Try including ineligible officials to see why.' : undefined} /></td></tr>}
              {data?.rows?.map((r: any) => (
                <tr key={r.id} className={cx('border-b border-line/70 dark:border-white/5', !r.eligible && 'bg-slate-50/70 dark:bg-white/2', r.current && 'bg-brand-50/60')}>
                  <td className="px-3 py-2">
                    <Link to={`/referees/${r.id}`} target="_blank" className="font-semibold hover:text-brand-700">{r.name}</Link>
                    <p className="text-xs text-slate-500">{r.city ?? '—'}{r.last_game && ` · last game ${relative(r.last_game)}`}</p>
                    {(r.hard.length > 0 || r.warnings.length > 0) && (
                      <div className="mt-1 space-y-0.5">
                        {r.hard.map((h: any, i: number) => <p key={i} className="flex items-start gap-1 text-[11.5px] text-red-600"><LuShieldAlert className="mt-px size-3.5 shrink-0" />{h.message}</p>)}
                        {r.warnings.map((h: any, i: number) => <p key={i} className="flex items-start gap-1 text-[11.5px] text-amber-700 dark:text-amber-300"><LuTriangleAlert className="mt-px size-3.5 shrink-0" />{h.message}</p>)}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">{r.grade_name ?? (r.role === 'mentor' ? 'Mentor / Assessor' : '—')}</td>
                  <td className="px-3 py-2"><Badge tone={r.availability === 'available' ? 'green' : r.availability === 'unavailable' ? 'red' : 'gray'}>{r.availability === 'unknown' ? 'Not set' : humanize(r.availability)}</Badge></td>
                  <td className="px-3 py-2 tabular">{r.same_day}</td>
                  <td className="px-3 py-2 text-xs tabular">{r.years_experience} yrs · {r.total_games} games</td>
                  <td className="px-3 py-2 tabular">{r.position_games}</td>
                  <td className="px-3 py-2 text-xs tabular">{r.distance_miles != null ? <>{r.distance_miles} mi<br /><span className="text-slate-400">~{r.travel_minutes} min est.</span></> : '—'}</td>
                  <td className="px-3 py-2"><StatusBadge status={r.cert_status ?? (r.role === 'mentor' ? 'Active' : 'Expired')} /></td>
                  <td className="px-3 py-2 text-xs tabular">{r.admin_rating ?? '—'}{r.avg_assessment != null && <span className="block text-slate-400">assess {r.avg_assessment}</span>}</td>
                  <td className="px-3 py-2 text-xs tabular">{r.week_load} this week<br /><span className="text-slate-400">{r.upcoming} upcoming</span></td>
                  <td className="px-3 py-2"><ScorePill row={r} /></td>
                  <td className="px-3 py-2 text-right">
                    {r.current ? <Badge tone="blue">Current</Badge> : (
                      <Button size="sm" variant={r.eligible && !r.warnings.length ? 'primary' : 'secondary'} disabled={!r.eligible} loading={busyId === r.id}
                        onClick={async () => { setBusyId(r.id); const ok = await onPick(r); setBusyId(null); if (ok) onClose(); }}>{r.eligible ? (r.warnings.length ? 'Assign…' : 'Assign') : 'Blocked'}</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

function FeeModal({ asg, onClose, onDone }: { asg: any; onClose: () => void; onDone: () => void }) {
  const [fee, setFee] = useState(centsToInput(asg?.fee_cents));
  const [travel, setTravel] = useState(centsToInput(asg?.travel_cents));
  const [reason, setReason] = useState('');
  const toast = useToast();
  React.useEffect(() => { setFee(centsToInput(asg?.fee_cents)); setTravel(centsToInput(asg?.travel_cents)); setReason(''); }, [asg]);
  return (
    <Modal open={!!asg} onClose={onClose} size="sm" title={`Adjust ${asg?.position} fee`} icon={LuDollarSign}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={toCents(fee) == null || reason.trim().length < 3} onClick={async () => {
        try { await patch(`/api/assignments/${asg.id}/fee`, { fee_cents: toCents(fee), travel_cents: toCents(travel || '0') ?? 0, reason }); toast.success('Fee updated'); onDone(); onClose(); } catch (e: any) { toast.error(e); }
      }}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Match fee ($)"><Input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
        <Field label="Travel ($)"><Input inputMode="decimal" value={travel} onChange={(e) => setTravel(e.target.value)} /></Field>
        <Field label="Reason (audited)" className="col-span-2"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Tournament rate" /></Field>
      </div>
    </Modal>
  );
}

function CrewPanel({ data, reload }: { data: any; reload: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const g = data.game;
  const manage = can('assignments.manage') && data.canManage;
  const [picker, setPicker] = useState<string | null>(null);
  const [fee, setFee] = useState<any>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState<any>(null);
  const { assign, modal } = useAssign(() => { reload(); refreshBadges(); });
  const conflictsBy = useMemo(() => Object.fromEntries((data.conflicts ?? []).map((c: any) => [c.assignment_id, c])), [data.conflicts]);
  const drafts = data.crew.filter((c: any) => c.status === 'Draft' && c.referee_id);
  const closed = ['Completed', 'Canceled', 'Abandoned'].includes(g.status) || g.archived_at;
  const recent = useApi<any>(copyOpen ? `/api/games${qs({ competition_id: g.competition_id, when: '', pageSize: 40, sort: 'starts_at', dir: 'desc' })}` : null);
  const positionsAvail = ['REF', 'AR1', 'AR2', '4TH', 'RO', 'VAR', 'AVAR', 'MENTOR', 'ASSESSOR'].filter((p) => !data.crew.some((c: any) => c.position === p && c.status !== 'Canceled'));
  const publishAll = async () => { try { const r = await post('/api/assignments/publish', { game_ids: [g.id] }); toast.success(`Published ${r.published} assignment(s)`, 'Officials were notified.'); reload(); } catch (e: any) { toast.error(e); } };
  const autoThis = async () => {
    try {
      const prev = await post('/api/autoassign/preview', { scope: 'game', id: g.id, vacantOnly: true });
      if (!prev.proposals.length) { toast.info('No conflict-free officials found', prev.unfilled.map((u: any) => `${u.position}: ${u.reason}`).join(' · ') || 'All positions are filled.'); return; }
      const { ok } = await confirm({ title: `Auto-assign ${prev.proposals.length} position(s)?`, body: <ul className="space-y-1">{prev.proposals.map((p: any) => <li key={p.position} className="flex justify-between"><span><b>{p.position}</b> {p.official_name}</span><span className="tabular text-slate-500">{p.score}/100</span></li>)}{prev.unfilled.map((u: any) => <li key={u.position} className="text-amber-700"><b>{u.position}</b> unfilled — {u.reason}</li>)}</ul>, confirmLabel: 'Create drafts' });
      if (!ok) return;
      const r = await post('/api/autoassign/apply', { scope: 'game', id: g.id, vacantOnly: true, proposals: prev.proposals.map((p: any) => ({ game_id: p.game_id, position: p.position, official_id: p.official_id })) });
      toast.success(`${r.applied} draft assignment(s) created`, 'Review and publish when ready. You can undo from Assignments → Auto-assign history.'); reload();
    } catch (e: any) { toast.error(e); }
  };
  return (
    <Card>
      <CardHeader title="Referee crew" icon={LuUsers} subtitle={`${data.crew.filter((c: any) => c.referee_id && !['Declined', 'Canceled'].includes(c.status)).length}/${data.crew.filter((c: any) => c.status !== 'Canceled').length} positions filled · assignments stay private until published`}
        actions={manage && !closed && <>
          <Button size="sm" icon={LuSparkles} onClick={autoThis}>Auto-fill vacancies</Button>
          <Button size="sm" icon={LuCopy} onClick={() => setCopyOpen(true)}>Copy crew</Button>
          {can('assignments.publish') && <Button size="sm" variant="primary" icon={LuSend} disabled={!drafts.length} onClick={publishAll}>Publish {drafts.length ? `(${drafts.length})` : ''}</Button>}
        </>} />
      <ul className="divide-y divide-line dark:divide-white/6">
        {data.crew.filter((c: any) => c.status !== 'Canceled' || g.status === 'Canceled').map((c: any) => {
          const cf = conflictsBy[c.id];
          const filled = !!c.referee_id;
          return (
            <li key={c.id} className={cx('grid gap-3 px-5 py-3.5 md:grid-cols-[64px_minmax(0,1fr)_auto] md:items-center', c.status === 'Declined' && 'bg-red-50/40 dark:bg-red-500/5')}>
              <div className="flex items-center gap-2 md:flex-col md:items-start">
                <PositionTag p={c.position} />
                {!c.required && c.required !== undefined && <span className="text-[10px] uppercase text-slate-400">optional</span>}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <AssignmentIcon status={filled ? c.status : 'Unassigned'} />
                  {filled ? <Link to={`/referees/${c.referee_id}`} className="font-semibold hover:text-brand-700">{c.name}</Link> : <span className="font-medium text-slate-400">Unassigned</span>}
                  {filled && <StatusBadge status={c.status} />}
                  {filled && c.grade_name && <span className="text-xs text-slate-500">{c.grade_name}</span>}
                  {filled && c.cert_status && c.cert_status !== 'Active' && <StatusBadge status={c.cert_status} />}
                  {c.release_requested && <Badge tone="yellow">Release requested</Badge>}
                  {c.auto_batch_id && c.status === 'Draft' && <Badge tone="purple" icon={LuSparkles}>Auto</Badge>}
                  {c.fee_cents != null && <span className="ml-auto font-semibold tabular text-slate-700 md:ml-0 dark:text-slate-200">{money(c.fee_cents)}{c.travel_cents > 0 && <span className="text-xs font-normal text-slate-400"> +{money(c.travel_cents)}</span>}</span>}
                </div>
                {filled && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    {cf && <span className={cx(cf.availability === 'available' ? 'text-emerald-600' : cf.availability === 'unavailable' ? 'text-red-600' : '')}>Availability: {cf.availability === 'unknown' ? 'not submitted' : cf.availability}</span>}
                    {c.suitability != null && <span>Suitability {c.suitability}/100</span>}
                    {c.email && <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 hover:text-brand-600"><LuMail className="size-3.5" />{c.email}</a>}
                    {c.phone && <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 hover:text-brand-600"><LuPhone className="size-3.5" />{c.phone}</a>}
                    {c.is_minor && <Badge tone="yellow">Minor — contact protected</Badge>}
                    {c.decline_reason && <span className="text-red-600">Declined: {c.decline_reason}</span>}
                    {c.release_reason && c.release_requested && <span className="text-amber-700">Release reason: {c.release_reason}</span>}
                    {c.override_reason && <span className="text-amber-700">Override: {c.override_reason}</span>}
                  </div>
                )}
                {cf && (cf.hard.length > 0 || cf.warnings.length > 0) && (
                  <div className="mt-1.5 space-y-0.5">
                    {cf.hard.map((h: any, i: number) => <p key={i} className="flex items-center gap-1 text-xs font-medium text-red-600"><LuShieldAlert className="size-3.5" />{h.message}</p>)}
                    {cf.warnings.map((h: any, i: number) => <p key={i} className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><LuTriangleAlert className="size-3.5" />{h.message}</p>)}
                  </div>
                )}
              </div>
              {manage && !closed && (
                <div className="flex items-center gap-1.5 md:justify-end">
                  {c.release_requested && can('assignments.publish') && <>
                    <Button size="sm" variant="success" icon={LuCheck} onClick={async () => { const { ok, reason } = await confirm({ title: 'Approve release?', body: `${c.name} will be removed and the position reopened.`, reason: 'optional' }); if (ok) { await post(`/api/assignments/${c.id}/release-decision`, { approve: true, note: reason }); toast.success('Release approved'); reload(); } }}>Approve</Button>
                    <Button size="sm" icon={LuX} onClick={async () => { const { ok, reason } = await confirm({ title: 'Deny release?', reason: 'optional' }); if (ok) { await post(`/api/assignments/${c.id}/release-decision`, { approve: false, note: reason }); toast.success('Release denied'); reload(); } }}>Deny</Button>
                  </>}
                  <Button size="sm" variant={filled && c.status !== 'Declined' ? 'secondary' : 'primary'} icon={LuUserPlus} onClick={() => setPicker(c.position)}>{filled ? (c.status === 'Declined' ? 'Reassign' : 'Change') : 'Assign'}</Button>
                  <Menu trigger={() => <IconButton icon={LuEllipsis} label="More actions" />} items={[
                    filled && c.status === 'Draft' && can('assignments.publish') ? { label: 'Publish this assignment', icon: LuSend, onClick: async () => { await post('/api/assignments/publish', { assignment_ids: [c.id] }); toast.success('Published'); reload(); } } : null,
                    (can('assignments.manage') || can('payments.manage')) ? { label: 'Adjust fee', icon: LuDollarSign, onClick: () => setFee(c) } : null,
                    filled ? { label: 'Remove official', icon: LuUserMinus, danger: true, onClick: async () => { const { ok, reason } = await confirm({ title: `Remove ${c.name}?`, body: c.published ? 'They will be notified.' : undefined, tone: 'danger', reason: 'optional', confirmLabel: 'Remove' }); if (ok) { try { await post(`/api/assignments/${c.id}/remove`, { reason }); toast.success('Removed'); reload(); } catch (e: any) { toast.error(e); } } } } : null,
                    !filled ? { label: 'Delete position', icon: LuTrash2, danger: true, onClick: async () => { try { await del(`/api/assignments/${c.id}/position`); reload(); } catch (e: any) { toast.error(e); } } } : null,
                  ]} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {manage && !closed && positionsAvail.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 dark:border-white/8">
          <span className="text-xs text-slate-500">Add position:</span>
          {positionsAvail.map((p) => <Button key={p} size="sm" variant="ghost" icon={LuPlus} onClick={async () => { try { await post(`/api/games/${g.id}/positions`, { position: p }); reload(); } catch (e: any) { toast.error(e); } }}>{p}</Button>)}
        </div>
      )}
      {picker && <CandidatePicker open onClose={() => setPicker(null)} game={{ id: g.id, label: `${g.home_team} vs ${g.away_team} · ${fDateTime(g.starts_at)} · ${g.venue}` }} position={picker} onPick={(r) => assign(g.id, picker, r.id, r.name)} />}
      {modal}
      <FeeModal asg={fee} onClose={() => setFee(null)} onDone={reload} />
      <Modal open={copyOpen} onClose={() => setCopyOpen(false)} title="Copy crew from another game" size="md" footer={<><Button onClick={() => setCopyOpen(false)}>Cancel</Button><Button variant="primary" disabled={!copyFrom} onClick={async () => {
        const r = await post(`/api/games/${g.id}/copy-crew`, { from_game_id: copyFrom });
        const ok = r.results.filter((x: any) => x.ok).length;
        toast[ok ? 'success' : 'error'](`Copied ${ok} of ${r.results.length} official(s)`, r.results.filter((x: any) => !x.ok).map((x: any) => `${x.position}: ${x.message}`).join(' · ') || undefined);
        setCopyOpen(false); reload();
      }}>Copy as drafts</Button></>}>
        <p className="mb-3 text-sm text-slate-500">Each official is re-checked for conflicts. Officials with warnings or restrictions are skipped.</p>
        <SearchSelect options={(recent.data?.rows ?? []).filter((x: any) => x.id !== g.id && x.filled > 0).map((x: any) => ({ value: x.id, label: `${x.home_team} vs ${x.away_team}`, sub: `${x.game_number} · ${fDay(x.starts_at)} · ${x.filled} officials` }))} value={copyFrom} onChange={setCopyFrom} placeholder="Choose a game…" />
      </Modal>
    </Card>
  );
}

function StatusModal({ open, onClose, game, onDone }: { open: boolean; onClose: () => void; game: any; onDone: () => void }) {
  const [status, setStatus] = useState('Completed');
  const [h, setH] = useState(''); const [a, setA] = useState('');
  const toast = useToast();
  return (
    <Modal open={open} onClose={onClose} title="Update match status" size="sm" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
      try { await post(`/api/games/${game.id}/status`, { status, home_score: h === '' ? null : Number(h), away_score: a === '' ? null : Number(a) }); toast.success(`Status set to ${status}`, status === 'Completed' ? 'Payment records were generated for the crew.' : undefined); onDone(); onClose(); } catch (e: any) { toast.error(e); }
    }}>Save</Button></>}>
      <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}>{['Scheduled', 'Draft', 'Assigning', 'In Progress', 'Completed'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
      {status === 'Completed' && <div className="mt-3 grid grid-cols-2 gap-3"><Field label={`${game.home_team} score`}><Input type="number" min={0} value={h} onChange={(e) => setH(e.target.value)} /></Field><Field label={`${game.away_team} score`}><Input type="number" min={0} value={a} onChange={(e) => setA(e.target.value)} /></Field></div>}
    </Modal>
  );
}

export function GameDetailPage({ id }: { id: string }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useApi<any>(`/api/games/${id}`, { live: ['assignments', 'games', 'reports'], keepPrevious: true });
  const [tab, setTab] = useState('crew');
  const [edit, setEdit] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [apptOpen, setApptOpen] = useState(false);
  const [apptTitle, setApptTitle] = useState('');
  const [apptNotes, setApptNotes] = useState('');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-96" /></div>;
  const g = data.game;
  const manage = can('games.manage') && data.canManage;
  const end = new Date(new Date(g.starts_at).getTime() + (g.duration_min + g.halftime_min) * 60000);
  const mapUrl = g.lat ? `https://www.openstreetmap.org/?mlat=${g.lat}&mlon=${g.lng}#map=16/${g.lat}/${g.lng}` : `https://www.openstreetmap.org/search?query=${encodeURIComponent(g.venue_address + ' ' + g.venue_city)}`;
  const act = async (fn: () => Promise<any>, msg: string) => { try { await fn(); toast.success(msg); reload(); } catch (e: any) { toast.error(e); } };
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Games', to: '/games' }, { label: g.game_number }]}
        title={<>{g.home_team} <span className="font-normal text-slate-400">vs</span> {g.away_team}</>}
        badge={<><StatusBadge status={g.status} />{g.is_playoff && <Badge tone="purple" icon={LuTrophy}>Playoff</Badge>}{g.is_priority && <Badge tone="red">Priority</Badge>}{g.archived_at && <Badge>Archived</Badge>}{g.is_simulated && <Badge tone="gray">Simulated competition</Badge>}</>}
        subtitle={<span className="flex flex-wrap items-center gap-x-4 gap-y-1"><span className="inline-flex items-center gap-1.5"><LuClock className="size-4" />{fFull(g.starts_at)} · {fTime(g.starts_at)}–{fTime(end)}</span><a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-brand-600"><LuMapPin className="size-4" />{g.venue}{g.field ? ` · ${g.field}` : ''}</a><CompetitionChip name={g.competition_name} color={g.competition_color} /></span>}
        actions={<>
          {data.myAssignmentId && g.status === 'Completed' || (data.myAssignmentId && new Date(g.starts_at) < new Date()) ? <Link to={`/match-reports/${g.id}`}><Button icon={LuFileText}>Match report</Button></Link> : null}
          {can('reports.view_all') && data.report && <Link to={`/match-reports/${g.id}`}><Button icon={LuFileText}>Match report</Button></Link>}
          {manage && <Button icon={LuPencil} onClick={() => setEdit(true)}>Edit</Button>}
          {manage && (
            <Menu trigger={() => <Button icon={LuEllipsis}>More</Button>} items={[
              { label: 'Update status / final score', icon: LuFlag, onClick: () => setStatusOpen(true) },
              { label: 'Duplicate (+7 days)', icon: LuCopy, onClick: async () => { try { const r = await post(`/api/games/${g.id}/duplicate`, { days: 7 }); toast.success(`Duplicated as ${r.game_number}`); navigate(`/games/${r.id}`); } catch (e: any) { toast.error(e); } } },
              can('tournaments.manage') && g.is_playoff ? { label: data.appointment ? 'Update championship appointment' : 'Publish championship appointment', icon: LuTrophy, onClick: () => { setApptTitle(data.appointment?.title ?? `${g.tournament ? g.tournament.replace(' (Simulated)', '') + ' — ' : ''}${g.round ?? 'Championship Final'}`); setApptNotes(data.appointment?.notes ?? ''); setApptOpen(true); } } : null,
              data.appointment ? { label: 'View appointment sheet', icon: LuPrinter, to: `/appointments/${g.id}` } : null,
              can('messages.broadcast') ? { label: 'Message crew', icon: LuMessageSquare, to: `/communications?compose=crew&game_id=${g.id}` } : null,
              'divider',
              !['Canceled', 'Completed'].includes(g.status) ? { label: 'Postpone…', icon: LuCalendarClock, onClick: async () => { const { ok, reason } = await confirm({ title: 'Postpone game?', body: 'The crew keeps their assignments and is notified.', reason: 'required' }); if (ok) act(() => post(`/api/games/${g.id}/cancel`, { status: 'Postponed', reason }), 'Game postponed'); } } : null,
              !['Canceled', 'Completed'].includes(g.status) ? { label: 'Cancel game…', icon: LuBan, danger: true, onClick: async () => { const { ok, reason } = await confirm({ title: 'Cancel this game?', body: 'Published officials receive an urgent cancellation notice. Late cancellations generate compensation per your settings.', tone: 'danger', reason: 'required', confirmLabel: 'Cancel game' }); if (ok) act(() => post(`/api/games/${g.id}/cancel`, { status: 'Canceled', reason }), 'Game canceled'); } } : null,
              ['Canceled', 'Postponed'].includes(g.status) ? { label: 'Restore to scheduled', icon: LuRotateCcw, onClick: () => act(() => post(`/api/games/${g.id}/status`, { status: 'Scheduled' }), 'Game restored') } : null,
              g.status === 'In Progress' ? { label: 'Mark abandoned…', icon: LuBan, danger: true, onClick: async () => { const { ok, reason } = await confirm({ title: 'Mark as abandoned?', reason: 'required', tone: 'danger' }); if (ok) act(() => post(`/api/games/${g.id}/cancel`, { status: 'Abandoned', reason }), 'Marked abandoned'); } } : null,
              g.archived_at ? { label: 'Restore from archive', icon: LuRotateCcw, onClick: () => act(() => post(`/api/games/${g.id}/restore`), 'Restored') } : { label: 'Archive', icon: LuArchive, onClick: () => act(() => post(`/api/games/${g.id}/archive`), 'Archived') },
            ]} />
          )}
        </>} />

      {g.status === 'Canceled' && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200"><b>Canceled</b> {g.canceled_at && relative(g.canceled_at)}{g.cancel_reason && ` — ${g.cancel_reason}`}</div>}
      {g.special_instructions && <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"><LuInfo className="mt-0.5 size-4 shrink-0" /><span><b>Special instructions:</b> {g.special_instructions}</span></div>}

      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'crew', label: 'Crew & assignments' }, ...(can('assignments.view_all') ? [{ key: 'history', label: 'History', count: data.history.length }] : []), ...(data.audit.length ? [{ key: 'audit', label: 'Audit trail' }] : [])]} />
          {tab === 'crew' && <CrewPanel data={data} reload={reload} />}
          {tab === 'history' && (
            <Card><CardHeader title="Assignment history" icon={LuHistory} />
              {data.overrides.length > 0 && <div className="border-b border-line px-5 py-3 dark:border-white/8"><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Overridden warnings</p>{data.overrides.map((o: any) => <p key={o.id} className="text-sm"><b>{o.referee}</b> — {humanize(o.type)}: {o.message} <span className="text-slate-500">Overridden by {o.overridden_by_name}: “{o.override_reason}” · {relative(o.created_at)}</span></p>)}</div>}
              <ul className="divide-y divide-line dark:divide-white/5">{data.history.map((h: any, i: number) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 px-5 py-2 text-sm"><PositionTag p={h.position} /><b>{h.referee ?? '—'}</b><span className="text-slate-600 dark:text-slate-300">{humanize(h.action)}</span>{h.reason && <span className="text-slate-500">“{h.reason}”</span>}<span className="ml-auto text-xs text-slate-400">{h.actor && h.actor !== h.referee ? `by ${h.actor} · ` : ''}{fDateTime(h.created_at)}</span></li>
              ))}</ul>
            </Card>
          )}
          {tab === 'audit' && (
            <Card><CardHeader title="Audit trail" />
              <ul className="divide-y divide-line dark:divide-white/5">{data.audit.map((a: any, i: number) => <li key={i} className="px-5 py-2.5 text-sm"><p>{a.summary}</p><p className="text-xs text-slate-500">{a.actor_name} · {a.action} · {fDateTime(a.created_at)}{a.reason ? ` · “${a.reason}”` : ''}</p></li>)}</ul>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card><CardHeader title="Match details" />
            <div className="p-5">
              <KeyValue cols={1} items={[
                ['Game number', <span className="font-mono">{g.game_number}</span>], ['External match ID', g.external_id ? <span className="font-mono">{g.external_id}</span> : '—'],
                ['Competition', g.competition_name], ...(g.tournament ? [['Tournament', <Link to={`/tournaments/${g.tournament_id}`} className="link">{g.tournament}</Link>] as [string, any]] : []), ...(g.round ? [['Round', g.round] as [string, any]] : []),
                ['Division', g.division ?? `${g.age_group} ${g.gender}`], ['Kickoff', fDateTime(g.starts_at)], ['Estimated end', fTime(end)],
                ['Duration', `${g.duration_min} min + ${g.halftime_min} min halftime`], ['Assignor', g.assignor_name ?? '—'], ...(g.travel_cents ? [['Travel compensation', money(g.travel_cents)] as [string, any]] : []),
                ...(g.home_score != null ? [['Final score', <b className="font-display text-lg">{g.home_score} – {g.away_score}</b>] as [string, any]] : []),
                ['Match report', data.report ? <Link to={`/match-reports/${g.id}`}><StatusBadge status={data.report.status} /></Link> : g.status === 'Completed' ? <Badge tone="red">Missing</Badge> : 'Not yet due'],
                ...(g.notes && can('games.view') ? [['Notes', g.notes] as [string, any]] : []),
              ]} />
            </div>
          </Card>
          <Card><CardHeader title="Venue" icon={LuMapPin} actions={<a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand-600"><LuNavigation className="size-3.5" />Directions</a>} />
            <div className="space-y-2 p-5 text-sm">
              <Link to={`/venues/${g.venue_id}`} className="font-semibold hover:text-brand-700">{g.venue}</Link>
              <p className="text-slate-500">{g.venue_address}, {g.venue_city}, {g.venue_state}</p>
              {g.field && <p>Field: <b>{g.field}</b> {g.surface && <span className="text-slate-500">({g.surface})</span>}</p>}
              {g.checkin_location && <p><span className="text-slate-500">Referee check-in:</span> {g.checkin_location}</p>}
              {g.parking_info && <p><span className="text-slate-500">Parking:</span> {g.parking_info}</p>}
              {g.venue_instructions && <p className="rounded-lg bg-slate-50 p-2 text-xs dark:bg-white/4">{g.venue_instructions}</p>}
            </div>
          </Card>
        </div>
      </div>
      <GameFormModal open={edit} onClose={() => setEdit(false)} game={g} onSaved={() => { setEdit(false); reload(); }} />
      <StatusModal open={statusOpen} onClose={() => setStatusOpen(false)} game={g} onDone={reload} />
      <Modal open={apptOpen} onClose={() => setApptOpen(false)} title="Publish championship appointment" icon={LuTrophy} footer={<><Button onClick={() => setApptOpen(false)}>Cancel</Button><Button variant="primary" onClick={async () => {
        try { await post(`/api/games/${g.id}/appointment`, { title: apptTitle, notes: apptNotes || null, announce: true }); toast.success('Appointment published', 'Crew notified and a tournament announcement was posted.'); setApptOpen(false); navigate(`/appointments/${g.id}`); } catch (e: any) { toast.error(e); }
      }}>Publish</Button></>}>
        <div className="space-y-3"><Field label="Title"><Input value={apptTitle} onChange={(e) => setApptTitle(e.target.value)} /></Field><Field label="Notes for the crew"><Textarea value={apptNotes} onChange={(e) => setApptNotes(e.target.value)} /></Field></div>
      </Modal>
    </div>
  );
}
