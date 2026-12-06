import React, { useState } from 'react';
import { LuMapPin, LuClock, LuUser, LuInfo, LuCheck, LuX, LuLogOut, LuUsers, LuTrophy, LuFileText, LuNavigation } from 'react-icons/lu';
import { post } from '../lib/api';
import { fDay, fTime, money, cx, fDateTime } from '../lib/format';
import { Link } from '../lib/router';
import { AssignmentIcon, Badge, Button, CompetitionChip, DateChip, Field, Modal, StatusBadge, Textarea, useToast } from '../ui/core';
import { refreshBadges } from '../layout/Shell';

export const POSITION_NAMES: Record<string, string> = { REF: 'Center Referee', AR1: 'Assistant Referee 1', AR2: 'Assistant Referee 2', '4TH': 'Fourth Official', RO: 'Reserve Official', VAR: 'Video Assistant Referee', AVAR: 'Assistant VAR', MENTOR: 'Mentor', ASSESSOR: 'Assessor' };

export function PositionTag({ p, className }: { p: string; className?: string }) {
  return <span className={cx('inline-flex min-w-[42px] justify-center rounded-md bg-navy-900 px-1.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-white dark:bg-white/12', className)} title={POSITION_NAMES[p]}>{p}</span>;
}

export function DeclineModal({ open, onClose, onSubmit, title = 'Decline assignment' }: { open: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void>; title?: string }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const presets = ['Family commitment', 'Work conflict', 'Injury', 'Too far to travel', 'Already committed elsewhere'];
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} onClick={async () => { setBusy(true); try { await onSubmit(reason); setReason(''); } finally { setBusy(false); } }}>Decline</Button></>}>
      <div className="mb-3 flex flex-wrap gap-1.5">{presets.map((p) => <button key={p} type="button" onClick={() => setReason(p)} className="rounded-full border border-line px-2.5 py-1 text-xs hover:bg-slate-50 dark:border-white/10 dark:hover:bg-white/5">{p}</button>)}</div>
      <Field label="Reason (optional)" hint="Shared with your assignor."><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

export function ReleaseModal({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title="Request release from assignment" size="sm" subtitle="Your assignor must approve before you are removed."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={reason.trim().length < 5} loading={busy} onClick={async () => { setBusy(true); try { await onSubmit(reason); setReason(''); } finally { setBusy(false); } }}>Send request</Button></>}>
      <Field label="Reason" hint="At least 5 characters."><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

/** A referee's assignment card with accept / decline / release actions. */
export function AssignmentCard({ a, onChanged, compact }: { a: any; onChanged?: () => void; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [decline, setDecline] = useState(false);
  const [release, setRelease] = useState(false);
  const respond = async (action: 'accept' | 'decline', reason?: string) => {
    setBusy(action);
    try {
      await post(`/api/assignments/${a.assignment_id}/respond`, { action, reason: reason || null });
      toast.success(action === 'accept' ? 'Assignment accepted' : 'Assignment declined', `${a.position} · ${a.home_team} vs ${a.away_team}`);
      setDecline(false); refreshBadges(); onChanged?.();
    } catch (e: any) { toast.error(e); } finally { setBusy(null); }
  };
  const pending = ['Pending', 'Offered'].includes(a.assignment_status);
  const future = new Date(a.starts_at).getTime() > Date.now();
  const mapUrl = `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${a.venue_address ?? ''} ${a.venue_city ?? ''}`)}`;
  return (
    <div className={cx('card overflow-hidden', pending && 'ring-2 ring-orange-300/60 dark:ring-orange-400/30')}>
      <div className="flex gap-3.5 p-4">
        <DateChip date={a.starts_at} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <PositionTag p={a.position} />
            <StatusBadge status={a.assignment_status} />
            <CompetitionChip name={a.competition} color={a.competition_color} />
            {a.release_requested && <Badge tone="yellow">Release requested</Badge>}
          </div>
          <Link to={`/games/${a.id}`} className="mt-1.5 block font-display text-[15px] font-semibold text-slate-900 hover:text-brand-700 dark:text-white">{a.home_team} <span className="font-normal text-slate-400">vs</span> {a.away_team}</Link>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-500">
            <span className="inline-flex items-center gap-1"><LuClock className="size-3.5" />{fDay(a.starts_at)} · {fTime(a.starts_at)}</span>
            <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-brand-600"><LuMapPin className="size-3.5" />{a.venue}{a.field ? ` — ${a.field}` : ''}</a>
            <span className="inline-flex items-center gap-1 font-semibold text-slate-700 tabular dark:text-slate-200">{money(a.fee_cents)}{a.travel_cents > 0 && <span className="font-normal text-slate-500">+ {money(a.travel_cents)} travel</span>}</span>
          </div>
          {!compact && (
            <div className="mt-2 grid gap-1 text-[13px] text-slate-600 dark:text-slate-300">
              {a.crew?.length > 0 && <p className="flex items-start gap-1.5"><LuUsers className="mt-0.5 size-3.5 shrink-0 text-slate-400" /><span>{a.crew.map((c: any) => `${c.position} ${c.name}`).join(' · ')}</span></p>}
              {a.assignor_name && <p className="flex items-center gap-1.5"><LuUser className="size-3.5 text-slate-400" />Assignor: {a.assignor_name}</p>}
              {a.special_instructions && <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><LuInfo className="mt-0.5 size-3.5 shrink-0" />{a.special_instructions}</p>}
              {a.age_group && <p className="text-xs text-slate-500">{a.age_group} {a.gender} · {a.duration_min} min + {a.halftime_min} min half</p>}
            </div>
          )}
        </div>
      </div>
      {(pending || (a.assignment_status === 'Accepted' && future && !a.release_requested)) && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-4 py-2.5 dark:border-white/8 dark:bg-white/2">
          {pending ? (
            <>
              <Button size="sm" variant="secondary" icon={LuX} loading={busy === 'decline'} onClick={() => setDecline(true)} className="text-red-600">Decline</Button>
              <Button size="sm" variant="success" icon={LuCheck} loading={busy === 'accept'} onClick={() => respond('accept')}>Accept</Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" icon={LuLogOut} onClick={() => setRelease(true)}>Request release</Button>
          )}
          <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/8"><LuNavigation className="size-3.5" />Directions</a>
        </div>
      )}
      <DeclineModal open={decline} onClose={() => setDecline(false)} onSubmit={(r) => respond('decline', r)} />
      <ReleaseModal open={release} onClose={() => setRelease(false)} onSubmit={async (reason) => {
        try { await post(`/api/assignments/${a.assignment_id}/release`, { reason }); toast.success('Release requested', 'Your assignor will review it.'); setRelease(false); onChanged?.(); } catch (e: any) { toast.error(e); }
      }} />
    </div>
  );
}

/** Compact crew line for game rows: REF ✓ · AR1 ⏱ · AR2 ✗ … */
export function CrewDots({ crew }: { crew: any[] | null | undefined }) {
  if (!crew?.length) return <span className="text-xs text-slate-400">No positions</span>;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {crew.map((c: any) => (
        <span key={c.position} className="inline-flex items-center gap-1 rounded-md border border-line bg-white py-0.5 pl-1 pr-1.5 text-[11px] dark:border-white/10 dark:bg-navy-850" title={`${c.position}: ${c.name ?? 'Open'} (${c.status})`}>
          <AssignmentIcon status={c.referee_id || c.name ? c.status : 'Unassigned'} className="size-4" />
          <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">{c.position}</span>
        </span>
      ))}
    </div>
  );
}

export function GameLine({ g, right }: { g: any; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <DateChip date={g.starts_at} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <CompetitionChip name={g.competition} color={g.competition_color} />
          {g.is_playoff && <Badge tone="purple" icon={LuTrophy}>Playoff</Badge>}
          {!g.is_playoff && g.is_priority && <Badge tone="red">Priority</Badge>}
        </div>
        <Link to={`/games/${g.id}`} className="mt-0.5 block truncate text-sm font-semibold text-slate-800 hover:text-brand-700 dark:text-slate-100">{g.home_team} vs {g.away_team}</Link>
        <p className="truncate text-xs text-slate-500">{fTime(g.starts_at)} · {g.venue}{g.field ? ` · ${g.field}` : ''}</p>
      </div>
      {right}
    </div>
  );
}

export function ReportDueLine({ r }: { r: any }) {
  const overdue = r.due_at && new Date(r.due_at).getTime() < Date.now();
  return (
    <Link to={`/match-reports/${r.game_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3">
      <LuFileText className={cx('size-4', overdue ? 'text-red-500' : 'text-orange-500')} />
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{r.home_team} vs {r.away_team}</p><p className="text-xs text-slate-500">{r.game_number} · due {fDateTime(r.due_at)}</p></div>
      {overdue ? <Badge tone="red">Overdue</Badge> : <StatusBadge status={r.report_status ?? 'Not started'} />}
    </Link>
  );
}
