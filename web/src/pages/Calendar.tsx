import React, { useMemo, useState } from 'react';
import { LuChevronLeft, LuChevronRight, LuDownload, LuCalendarDays, LuCalendarRange, LuList, LuSquare, LuGripVertical } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { patch, qs, download } from '../lib/api';
import { Link, useNavigate, useQueryState } from '../lib/router';
import { addDays, cx, fDay, fTime, parts, todayYmd, weekday, fYmd, plural } from '../lib/format';
import { Badge, Button, Card, CompetitionChip, EmptyState, ErrorState, IconButton, PageHeader, SearchSelect, Segmented, Skeleton, useConfirm, useToast } from '../ui/core';
import { CrewDots } from './shared';

const HOUR_START = 7, HOUR_END = 22, PX = 44;
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function coverageColor(g: any) {
  if (['Canceled', 'Abandoned', 'Postponed'].includes(g.status)) return 'border-slate-300 bg-slate-100 text-slate-500 line-through dark:bg-white/5';
  if (g.is_playoff) return 'border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-400/30 dark:bg-violet-500/15 dark:text-violet-100';
  if (g.positions && g.filled < g.positions) return 'border-orange-300 bg-orange-50 text-orange-900 dark:border-orange-400/30 dark:bg-orange-500/12 dark:text-orange-100';
  if (g.positions && g.accepted === g.positions) return 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-400/30 dark:bg-emerald-500/12 dark:text-emerald-100';
  return 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-400/30 dark:bg-blue-500/12 dark:text-blue-100';
}
export function CalendarLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-xs text-slate-500">
      {[['bg-emerald-400', 'Crew confirmed'], ['bg-blue-400', 'Filled, awaiting responses'], ['bg-orange-400', 'Open positions'], ['bg-violet-400', 'Playoff / championship'], ['bg-slate-300', 'Canceled / postponed']].map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1.5"><span className={cx('size-2.5 rounded-sm', c)} />{l}</span>
      ))}
    </div>
  );
}

function useReschedule(onDone: () => void) {
  const toast = useToast();
  const confirm = useConfirm();
  return async (g: any, date: string, time?: string) => {
    const p = parts(g.starts_at);
    const t = time ?? p.time;
    if (p.date === date && p.time === t) return;
    const { ok } = await confirm({ title: 'Reschedule game?', body: <>Move <b>{g.home_team} vs {g.away_team}</b> from {fDay(g.starts_at)} {fTime(g.starts_at)} to <b>{fYmd(date, { weekday: 'short', month: 'short', day: 'numeric' })} at {t}</b>? Published crew members will be notified and conflicts re-checked.</>, confirmLabel: 'Reschedule' });
    if (!ok) return;
    try {
      const r = await patch(`/api/games/${g.id}`, { date, time: t });
      if (r.conflicts?.length) toast.error(`Rescheduled with ${r.conflicts.length} crew conflict(s)`, r.conflicts.map((c: any) => `${c.position}: ${(c.hard[0] ?? c.warnings[0])?.message}`).join(' · '));
      else toast.success('Game rescheduled', 'Crew notified; no conflicts detected.');
      onDone();
    } catch (e: any) {
      if (e.status === 409 && e.details?.fieldClash) {
        const { ok: force } = await confirm({ title: 'Field already booked', body: e.message + ' Book anyway?', confirmLabel: 'Book anyway', tone: 'danger' });
        if (force) { await patch(`/api/games/${g.id}`, { date, time: t, force: true }); toast.success('Game rescheduled'); onDone(); }
      } else toast.error(e);
    }
  };
}

function GameBlock({ g, draggable, compact, narrow }: { g: any; draggable?: boolean; compact?: boolean; narrow?: boolean }) {
  return (
    <Link to={`/games/${g.id}`} draggable={draggable} onDragStart={(e) => { e.dataTransfer.setData('text/game', JSON.stringify({ id: g.id })); e.dataTransfer.effectAllowed = 'move'; }}
      className={cx('group block overflow-hidden rounded-md border px-1.5 py-1 text-[11px] leading-tight shadow-xs transition hover:shadow-md', coverageColor(g), draggable && 'cursor-grab active:cursor-grabbing')}
      title={`${g.home_team} vs ${g.away_team} — ${g.venue} (${g.filled}/${g.positions} filled)`}>
      <span className="flex items-center gap-1 truncate whitespace-nowrap font-semibold">{draggable && !narrow && <LuGripVertical className="size-3 shrink-0 opacity-0 group-hover:opacity-50" />}{fTime(g.starts_at).replace(':00', '').replace(/ (AM|PM)/, (m) => m.trim()[0].toLowerCase())}{!narrow && <span className="truncate font-medium opacity-70">{g.competition}</span>}</span>
      <span className="block truncate">{narrow ? g.competition : `${g.home_team} v ${g.away_team}`}</span>
      {!compact && !narrow && <span className="block truncate opacity-75">{g.venue}{g.field ? ` · ${g.field}` : ''} · {g.filled}/{g.positions}</span>}
      {!compact && narrow && <span className="block truncate opacity-75">{g.filled}/{g.positions}</span>}
    </Link>
  );
}

function lanes(games: any[]) {
  const sorted = [...games].sort((a, b) => +new Date(a.starts_at) - +new Date(b.starts_at));
  const ends: number[] = [];
  const out = sorted.map((g) => {
    const s = +new Date(g.starts_at), e = s + (g.duration_min + g.halftime_min) * 60000;
    let lane = ends.findIndex((x) => x <= s);
    if (lane < 0) { lane = ends.length; ends.push(e); } else ends[lane] = e;
    return { g, lane };
  });
  return { items: out, count: Math.max(1, ends.length) };
}

function TimeGrid({ days, games, canDrag, onDrop, onMore }: { days: string[]; games: any[]; canDrag: boolean; onDrop: (gameId: number, date: string, time: string) => void; onMore: (date: string) => void }) {
  const maxLanes = days.length > 1 ? 3 : 8;
  const byDay = useMemo(() => Object.fromEntries(days.map((d) => [d, games.filter((g) => parts(g.starts_at).date === d)])), [days, games]);
  const hours = Array.from({ length: HOUR_END - HOUR_START }, (_, i) => HOUR_START + i);
  const today = todayYmd();
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[720px]">
        <div className="grid border-b border-line dark:border-white/8" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0,1fr))` }}>
          <div />
          {days.map((d) => <div key={d} className={cx('px-2 py-2 text-center text-xs font-semibold', d === today ? 'text-brand-600' : 'text-slate-500')}>{WD[weekday(d)]} <span className={cx('ml-1 inline-flex size-6 items-center justify-center rounded-full', d === today && 'bg-brand-600 text-white')}>{Number(d.slice(8))}</span> <span className="font-normal text-slate-400">({byDay[d].length})</span></div>)}
        </div>
        <div className="relative grid" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0,1fr))` }}>
          <div>{hours.map((h) => <div key={h} style={{ height: PX }} className="pr-2 text-right text-[10.5px] text-slate-400">{h % 12 || 12}{h < 12 ? 'a' : 'p'}</div>)}</div>
          {days.map((d) => {
            const { items: all, count: rawCount } = lanes(byDay[d]);
            const count = Math.min(rawCount, maxLanes);
            const overflow = rawCount > maxLanes;
            // Visible lanes: 0..count-2 when overflowing (last lane holds "+N more" chips grouped per hour)
            const visLanes = overflow ? count - 1 : count;
            const items = all.filter((x) => x.lane < visLanes);
            const hidden: Record<number, any[]> = {};
            if (overflow) for (const x of all) if (x.lane >= visLanes) { const hh = Number(parts(x.g.starts_at).time.slice(0, 2)); (hidden[hh] ??= []).push(x.g); }
            return (
              <div key={d} className="relative border-l border-line dark:border-white/8" style={{ height: hours.length * PX }}
                onDragOver={(e) => { if (canDrag) e.preventDefault(); }}
                onDrop={(e) => {
                  const raw = e.dataTransfer.getData('text/game'); if (!raw) return;
                  const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                  const mins = Math.round(((e.clientY - rect.top) / PX) * 60 / 15) * 15 + HOUR_START * 60;
                  const hh = String(Math.floor(mins / 60)).padStart(2, '0'), mm = String(mins % 60).padStart(2, '0');
                  onDrop(JSON.parse(raw).id, d, `${hh}:${mm}`);
                }}>
                {hours.map((h) => <div key={h} style={{ height: PX }} className="border-b border-line/60 dark:border-white/5" />)}
                {items.map(({ g, lane }) => {
                  const p = parts(g.starts_at);
                  const [hh, mm] = p.time.split(':').map(Number);
                  const top = ((hh + mm / 60) - HOUR_START) * PX;
                  const h = Math.max(22, ((g.duration_min + g.halftime_min) / 60) * PX - 2);
                  return <div key={g.id} className="absolute px-0.5" style={{ top, height: h, left: `${(lane / count) * 100}%`, width: `${100 / count}%` }}><div className="h-full"><GameBlock g={g} draggable={canDrag} compact={h < 50} narrow={count > 2} /></div></div>;
                })}
                {Object.entries(hidden).map(([hh, gs]) => (
                  <button key={hh} onClick={() => onMore(d)} title={gs.map((g) => `${fTime(g.starts_at)} ${g.home_team} v ${g.away_team}`).join('\n')}
                    className="absolute rounded-md border border-dashed border-brand-300 bg-brand-50 px-1 py-0.5 text-[10.5px] font-semibold text-brand-700 hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-200"
                    style={{ top: (Number(hh) - HOUR_START) * PX + 2, left: `calc(${((count - 1) / count) * 100}% + 2px)`, width: `calc(${100 / count}% - 4px)` }}>+{gs.length}</button>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MonthGrid({ month, games, canDrag, onDrop }: { month: string; games: any[]; canDrag: boolean; onDrop: (id: number, date: string) => void }) {
  const first = month.slice(0, 8) + '01';
  const start = addDays(first, -weekday(first));
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const byDay = useMemo(() => { const m: Record<string, any[]> = {}; for (const g of games) (m[parts(g.starts_at).date] ??= []).push(g); return m; }, [games]);
  const today = todayYmd();
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[720px] grid-cols-7">
        {WD.map((w) => <div key={w} className="border-b border-line px-2 py-2 text-xs font-semibold text-slate-500 dark:border-white/8">{w}</div>)}
        {days.map((d) => {
          const list = (byDay[d] ?? []).sort((a, b) => +new Date(a.starts_at) - +new Date(b.starts_at));
          const show = expanded === d ? list : list.slice(0, 3);
          return (
            <div key={d} className={cx('min-h-[112px] border-b border-r border-line p-1.5 dark:border-white/8', d.slice(0, 7) !== month.slice(0, 7) && 'bg-slate-50/70 dark:bg-white/2')}
              onDragOver={(e) => { if (canDrag) e.preventDefault(); }} onDrop={(e) => { const raw = e.dataTransfer.getData('text/game'); if (raw) onDrop(JSON.parse(raw).id, d); }}>
              <div className="mb-1 flex items-center justify-between"><span className={cx('inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold', d === today ? 'bg-brand-600 text-white' : 'text-slate-600 dark:text-slate-300')}>{Number(d.slice(8))}</span>{list.length > 0 && <span className="text-[10.5px] text-slate-400">{list.length}</span>}</div>
              <div className="space-y-1">{show.map((g) => <GameBlock key={g.id} g={g} draggable={canDrag} compact />)}</div>
              {list.length > 3 && <button onClick={() => setExpanded(expanded === d ? null : d)} className="mt-1 text-[11px] font-semibold text-brand-600 hover:underline">{expanded === d ? 'Show less' : `+${list.length - 3} more`}</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Agenda({ games }: { games: any[] }) {
  const groups = useMemo(() => { const m = new Map<string, any[]>(); for (const g of games) { const d = parts(g.starts_at).date; if (!m.has(d)) m.set(d, []); m.get(d)!.push(g); } return [...m.entries()]; }, [games]);
  if (!groups.length) return <EmptyState title="No games in this range" />;
  return (
    <div className="divide-y divide-line dark:divide-white/8">
      {groups.map(([d, list]) => (
        <div key={d} className="grid gap-2 px-4 py-3 md:grid-cols-[150px_1fr]">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{fYmd(d, { weekday: 'long', month: 'short', day: 'numeric' })}<span className="block text-xs font-normal text-slate-400">{list.length} games</span></p>
          <ul className="divide-y divide-line/70 dark:divide-white/5">
            {list.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="w-16 text-sm tabular text-slate-500">{fTime(g.starts_at)}</span>
                <CompetitionChip name={g.competition} color={g.competition_color} />
                <Link to={`/games/${g.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:text-brand-700">{g.home_team} vs {g.away_team}</Link>
                <span className="text-xs text-slate-500">{g.venue}{g.field ? ` · ${g.field}` : ''}</span>
                <CrewDots crew={g.crew} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Reusable calendar board. `filters` are passed straight to /api/games/range. */
export function CalendarBoard({ view, anchor, setAnchor, filters, toolbarExtra, onDayClick }: { view: string; anchor: string; setAnchor: (d: string) => void; filters: Record<string, any>; toolbarExtra?: React.ReactNode; onDayClick?: (d: string) => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const range = useMemo(() => {
    if (view === 'day') return { from: anchor, to: anchor, days: [anchor] };
    if (view === 'week') { const s = addDays(anchor, -weekday(anchor)); return { from: s, to: addDays(s, 6), days: Array.from({ length: 7 }, (_, i) => addDays(s, i)) }; }
    if (view === 'month') { const f = anchor.slice(0, 8) + '01'; const s = addDays(f, -weekday(f)); return { from: s, to: addDays(s, 41), days: [] }; }
    return { from: anchor, to: addDays(anchor, 20), days: [] };
  }, [view, anchor]);
  const { data, error, loading, reload } = useApi<any>(`/api/games/range${qs({ ...filters, from: range.from, to: range.to })}`, { live: ['games', 'assignments'], keepPrevious: true });
  const reschedule = useReschedule(reload);
  const canDrag = can('games.manage');
  const games = data?.rows ?? [];
  const step = (dir: number) => setAnchor(view === 'day' ? addDays(anchor, dir) : view === 'week' ? addDays(anchor, 7 * dir) : view === 'month' ? (() => { const [y, m] = anchor.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + dir, 1)); return d.toISOString().slice(0, 10); })() : addDays(anchor, 21 * dir));
  const title = view === 'month' ? fYmd(anchor.slice(0, 8) + '15', { month: 'long', year: 'numeric' }) : view === 'day' ? fYmd(anchor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : `${fYmd(range.from, { month: 'short', day: 'numeric' })} – ${fYmd(range.to, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const onDropTime = (id: number, date: string, time: string) => { const g = games.find((x: any) => x.id === id); if (g) reschedule(g, date, time); };
  const onDropDay = (id: number, date: string) => { const g = games.find((x: any) => x.id === id); if (g) reschedule(g, date); };
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 dark:border-white/8">
        <IconButton icon={LuChevronLeft} label="Previous" onClick={() => step(-1)} />
        <IconButton icon={LuChevronRight} label="Next" onClick={() => step(1)} />
        <Button size="sm" onClick={() => setAnchor(todayYmd())}>Today</Button>
        <input type="date" aria-label="Jump to date" value={anchor} onChange={(e) => e.target.value && setAnchor(e.target.value)} className="field-input !w-auto !py-1 text-[13px]" />
        <h2 className="ml-1 font-display text-[15px] font-semibold">{title}</h2>
        <span className="text-xs text-slate-400">{loading ? 'Loading…' : plural(games.length, "game")}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">{toolbarExtra}</div>
      </div>
      {error ? <div className="p-4"><ErrorState error={error} onRetry={reload} /></div> : loading && !data ? <div className="p-4"><Skeleton className="h-[480px]" /></div> : (
        view === 'month' ? <MonthGrid month={anchor} games={games} canDrag={canDrag} onDrop={onDropDay} />
          : view === 'agenda' ? <Agenda games={games} />
            : <TimeGrid days={range.days} games={games} canDrag={canDrag} onDrop={onDropTime} onMore={(d) => (onDayClick ? onDayClick(d) : navigate(`/calendar?view=day&date=${d}`))} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 dark:border-white/8">
        <CalendarLegend />
        {canDrag && view !== 'agenda' && <span className="text-xs text-slate-400">Drag a game to reschedule — conflicts are re-checked and the crew is notified.</span>}
      </div>
    </Card>
  );
}

export function CalendarPage() {
  const { can, me } = useAuth();
  const staff = can('games.view');
  const [view, setView] = useQueryState('view', 'week');
  const [anchor, setAnchor] = useQueryState('date', todayYmd());
  const [comp, setComp] = useQueryState('competition_id', '');
  const [venue, setVenue] = useQueryState('venue_id', '');
  const [ref, setRef] = useQueryState('referee_id', '');
  const meta = useApi<any>(staff ? '/api/meta' : null);
  const refs = useApi<any>(staff && can('referees.view') ? '/api/referees?pageSize=500&sort=name' : null);
  const filters = staff ? { competition_id: comp, venue_id: venue, referee_id: ref } : {};
  const icsUrl = `/api/calendar.ics${qs(staff && !ref ? { competition_id: comp, venue_id: venue } : { mine: ref === String(me!.user.id) || !staff ? 1 : undefined, referee_id: ref || undefined })}`;
  return (
    <div>
      <PageHeader title="Calendar" subtitle={staff ? 'All games across competitions and venues. Times shown in Arizona time.' : 'Your published assignments.'}
        actions={<>
          <Segmented value={view} onChange={setView} options={[{ value: 'day', label: 'Day', icon: LuSquare }, { value: 'week', label: 'Week', icon: LuCalendarRange }, { value: 'month', label: 'Month', icon: LuCalendarDays }, { value: 'agenda', label: 'Agenda', icon: LuList }]} />
          <Button icon={LuDownload} onClick={() => download(icsUrl)} title="Subscribe in Google Calendar, Apple Calendar or Outlook by importing this file">Download .ics</Button>
        </>} />
      {staff && (
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          <SearchSelect placeholder="All competitions" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name, color: c.color }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />
          <SearchSelect placeholder="All venues" options={(meta.data?.venues ?? []).map((v: any) => ({ value: v.id, label: v.name, sub: v.city }))} value={venue} onChange={(v) => setVenue(v ? String(v) : '')} />
          <SearchSelect placeholder="Referee calendar…" options={[{ value: me!.user.id, label: 'My schedule' }, ...(refs.data?.rows ?? []).map((r: any) => ({ value: r.id, label: `${r.first_name} ${r.last_name}`, sub: r.grade_name }))]} value={ref} onChange={(v) => setRef(v ? String(v) : '')} />
        </div>
      )}
      <CalendarBoard view={view} anchor={anchor} setAnchor={setAnchor} filters={filters} onDayClick={(d) => { setAnchor(d); setView('day'); }} />
    </div>
  );
}
