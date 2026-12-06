import React, { useEffect, useState } from 'react';
import { LuChevronLeft, LuChevronRight, LuPlus, LuTrash2, LuPlane, LuRepeat, LuSlidersHorizontal, LuCalendarCheck, LuGrid3X3, LuSearch, LuSave } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, put, patch, del, qs } from '../lib/api';
import { Link, useQueryState } from '../lib/router';
import { addDays, cx, fYmd, todayYmd, num } from '../lib/format';
import { Badge, Button, Card, CardHeader, DataTable, EmptyState, ErrorState, Field, Input, MultiSelect, Modal, PageHeader, Pagination, SearchInput, SearchSelect, Segmented, Select, Skeleton, StatTile, Tabs, useConfirm, useToast } from '../ui/core';

const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STATUS_CLS: Record<string, string> = {
  available: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-400/20',
  partial: 'bg-lime-50 text-lime-800 border-lime-200 dark:bg-lime-500/15 dark:text-lime-200 dark:border-lime-400/20',
  unavailable: 'bg-red-100 text-red-800 border-red-200 dark:bg-red-500/20 dark:text-red-200 dark:border-red-400/20',
  unknown: 'bg-white text-slate-500 border-line dark:bg-navy-850 dark:border-white/8',
};
function Legend() {
  return <div className="flex flex-wrap gap-3 text-xs text-slate-500">{[['available', 'Available'], ['partial', 'Partial day'], ['unavailable', 'Unavailable'], ['unknown', 'Not submitted']].map(([k, l]) => <span key={k} className="inline-flex items-center gap-1.5"><span className={cx('size-3 rounded border', STATUS_CLS[k])} />{l}</span>)}<span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-brand-600" />Assigned game</span></div>;
}

function DayModal({ date, userId, onClose, onDone }: { date: string | null; userId: number; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState('available');
  const [from, setFrom] = useState('08:00'); const [to, setTo] = useState('18:00');
  const [partial, setPartial] = useState(false);
  const toast = useToast();
  useEffect(() => { setMode('available'); setPartial(false); }, [date]);
  return (
    <Modal open={!!date} onClose={onClose} size="sm" title={date ? fYmd(date, { weekday: 'long', month: 'long', day: 'numeric' }) : ''} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
      try { await post(`/api/availability/${userId}/bulk-dates`, { dates: [date], status: mode, start_time: partial && mode !== 'clear' ? from : null, end_time: partial && mode !== 'clear' ? to : null }); toast.success('Availability updated'); onDone(); onClose(); } catch (e: any) { toast.error(e); }
    }}>Save</Button></>}>
      <Segmented value={mode} onChange={setMode} options={[{ value: 'available', label: 'Available' }, { value: 'unavailable', label: 'Unavailable' }, { value: 'clear', label: 'Use weekly default' }]} />
      {mode !== 'clear' && (
        <div className="mt-4 space-y-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} className="accent-brand-600" />Only part of the day</label>
          {partial && <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><Input type="time" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>}
        </div>
      )}
    </Modal>
  );
}

/** Personal availability editor. Used on the Availability page and inside referee profiles. */
export function AvailabilityEditor({ userId, readOnly }: { userId: number; readOnly?: boolean }) {
  const [month, setMonth] = useState(todayYmd().slice(0, 8) + '01');
  const { data, error, loading, reload } = useApi<any>(`/api/availability/${userId}?month=${month}`, { keepPrevious: true, live: ['availability'] });
  const meta = useApi<any>('/api/meta');
  const toast = useToast();
  const confirm = useConfirm();
  const [day, setDay] = useState<string | null>(null);
  const [week, setWeek] = useState<any[]>([]);
  const [vac, setVac] = useState({ date: '', end_date: '', note: '' });
  const [prefs, setPrefs] = useState<any>(null);
  useEffect(() => {
    if (!data) return;
    setWeek(Array.from({ length: 7 }, (_, wd) => { const r = data.rules.find((x: any) => x.kind === 'recurring' && x.weekday === wd); return { weekday: wd, status: r?.status ?? 'none', start_time: r?.start_time?.slice(0, 5) ?? '', end_time: r?.end_time?.slice(0, 5) ?? '' }; }));
    setPrefs({ max_games_per_day: data.preferences.max_games_per_day ?? 3, preferred_travel_miles: data.preferences.preferred_travel_miles ?? 25, preferred_cities: data.preferences.preferred_cities ?? [], preferred_competition_ids: data.preferences.preferred_competition_ids ?? [], preferred_start_time: data.preferences.preferred_start_time?.slice(0, 5) ?? '', preferred_end_time: data.preferences.preferred_end_time?.slice(0, 5) ?? '' });
  }, [data]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Skeleton className="h-96" />;
  const shift = (n: number) => { const [y, m] = month.split('-').map(Number); setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10)); };
  const vacations = data.rules.filter((r: any) => r.kind === 'vacation');
  const dated = data.rules.filter((r: any) => r.kind === 'date' && r.date >= todayYmd()).sort((a: any, b: any) => a.date.localeCompare(b.date));
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_400px]">
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 dark:border-white/8">
          <Button size="sm" icon={LuChevronLeft} onClick={() => shift(-1)} aria-label="Previous month" />
          <Button size="sm" icon={LuChevronRight} onClick={() => shift(1)} aria-label="Next month" />
          <h3 className="font-display font-semibold">{fYmd(month.slice(0, 8) + '15', { month: 'long', year: 'numeric' })}</h3>
          {loading && <span className="text-xs text-slate-400">Updating…</span>}
          <div className="ml-auto"><Legend /></div>
        </div>
        <div className="grid grid-cols-7 gap-1 p-3">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="pb-1 text-center text-[11px] font-semibold uppercase text-slate-400">{d}</div>)}
          {data.calendar.map((c: any) => {
            const inMonth = c.date.slice(0, 7) === month.slice(0, 7);
            const past = c.date < todayYmd();
            return (
              <button key={c.date} type="button" disabled={readOnly || past} onClick={() => setDay(c.date)} title={`${c.label}${c.windows.length ? ' · ' + c.windows.join(', ') : ''}`}
                className={cx('relative flex min-h-[74px] flex-col rounded-lg border p-1.5 text-left transition', STATUS_CLS[c.status], !inMonth && 'opacity-40', past && 'cursor-default opacity-50', !readOnly && !past && 'hover:ring-2 hover:ring-brand-400/40')}>
                <span className={cx('text-xs font-semibold', c.date === todayYmd() && 'flex size-5 items-center justify-center rounded-full bg-brand-600 text-white')}>{Number(c.date.slice(8))}</span>
                {c.windows.length > 0 && c.status !== 'available' && <span className="mt-0.5 text-[10px] leading-tight">{c.windows[0]}</span>}
                {c.games.length > 0 && <span className="mt-auto space-y-0.5">{c.games.slice(0, 2).map((g: any) => <Link key={g.id} to={`/games/${g.id}`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-1 truncate rounded bg-brand-600 px-1 text-[9.5px] font-semibold text-white">{g.time} {g.position}</Link>)}</span>}
              </button>
            );
          })}
        </div>
        {!readOnly && <p className="border-t border-line px-4 py-2.5 text-xs text-slate-500 dark:border-white/8">Click a day to override your weekly pattern. Times are Arizona time. Assignors cannot auto-assign you when you are unavailable.</p>}
      </Card>
      <div className="space-y-5">
        <Card><CardHeader title="Recurring weekly availability" icon={LuRepeat} actions={!readOnly && <Button size="sm" variant="primary" icon={LuSave} onClick={async () => {
          try { await put(`/api/availability/${userId}/weekly`, { days: week.map((w) => ({ weekday: w.weekday, status: w.status, start_time: w.start_time || null, end_time: w.end_time || null })) }); toast.success('Weekly availability saved'); reload(); } catch (e: any) { toast.error(e); }
        }}>Save</Button>} />
          <div className="divide-y divide-line dark:divide-white/5">
            {week.map((w, i) => (
              <div key={w.weekday} className="grid grid-cols-[90px_1fr] items-center gap-2 px-4 py-2">
                <span className="text-sm font-medium">{WD[w.weekday]}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select disabled={readOnly} aria-label={`${WD[w.weekday]} status`} value={w.status} onChange={(e) => setWeek(week.map((x, j) => (j === i ? { ...x, status: e.target.value } : x)))} className="rounded-md border border-line bg-transparent px-1.5 py-1 text-xs dark:border-white/10">
                    <option value="none">Not set</option><option value="available">Available</option><option value="unavailable">Unavailable</option>
                  </select>
                  {w.status !== 'none' && <>
                    <input disabled={readOnly} type="time" aria-label="From" value={w.start_time} onChange={(e) => setWeek(week.map((x, j) => (j === i ? { ...x, start_time: e.target.value } : x)))} className="rounded-md border border-line bg-transparent px-1 py-0.5 text-xs dark:border-white/10" />
                    <span className="text-xs text-slate-400">–</span>
                    <input disabled={readOnly} type="time" aria-label="To" value={w.end_time} onChange={(e) => setWeek(week.map((x, j) => (j === i ? { ...x, end_time: e.target.value } : x)))} className="rounded-md border border-line bg-transparent px-1 py-0.5 text-xs dark:border-white/10" />
                    {!w.start_time && <span className="text-[11px] text-slate-400">all day</span>}
                  </>}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card><CardHeader title="Vacations & blocked dates" icon={LuPlane} />
          <ul className="divide-y divide-line dark:divide-white/5">
            {vacations.length + dated.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No upcoming blocks.</li>}
            {[...vacations, ...dated].map((r: any) => (
              <li key={r.id} className="flex items-center gap-2 px-4 py-2 text-sm">
                <Badge tone={r.status === 'available' ? 'green' : 'red'}>{r.kind === 'vacation' ? 'Vacation' : r.status === 'available' ? 'Available' : 'Blocked'}</Badge>
                <span>{fYmd(r.date)}{r.end_date && ` – ${fYmd(r.end_date)}`}{r.start_time && ` · ${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}`}</span>
                {r.note && <span className="truncate text-xs text-slate-500">{r.note}</span>}
                {!readOnly && <button className="ml-auto text-slate-400 hover:text-red-600" aria-label="Delete" onClick={async () => { await del(`/api/availability/${userId}/${r.id}`); reload(); }}><LuTrash2 className="size-4" /></button>}
              </li>
            ))}
          </ul>
          {!readOnly && (
            <div className="grid grid-cols-2 gap-2 border-t border-line p-4 dark:border-white/8">
              <Field label="From"><Input type="date" value={vac.date} onChange={(e) => setVac({ ...vac, date: e.target.value })} /></Field>
              <Field label="To"><Input type="date" value={vac.end_date} onChange={(e) => setVac({ ...vac, end_date: e.target.value })} /></Field>
              <Input className="col-span-2" placeholder="Note (optional)" value={vac.note} onChange={(e) => setVac({ ...vac, note: e.target.value })} />
              <Button className="col-span-2" icon={LuPlus} disabled={!vac.date || !vac.end_date} onClick={async () => { try { await post(`/api/availability/${userId}`, { kind: 'vacation', date: vac.date, end_date: vac.end_date, status: 'unavailable', note: vac.note || null }); toast.success('Vacation added'); setVac({ date: '', end_date: '', note: '' }); reload(); } catch (e: any) { toast.error(e); } }}>Add vacation period</Button>
            </div>
          )}
        </Card>
        {prefs && (
          <Card><CardHeader title="Assignment preferences" icon={LuSlidersHorizontal} actions={!readOnly && <Button size="sm" variant="primary" onClick={async () => {
            try { await patch(`/api/availability/${userId}/preferences`, { max_games_per_day: Number(prefs.max_games_per_day), preferred_travel_miles: Number(prefs.preferred_travel_miles), preferred_cities: prefs.preferred_cities, preferred_competition_ids: prefs.preferred_competition_ids.map(Number), preferred_start_time: prefs.preferred_start_time || null, preferred_end_time: prefs.preferred_end_time || null }); toast.success('Preferences saved'); } catch (e: any) { toast.error(e); }
          }}>Save</Button>} />
            <div className="grid grid-cols-2 gap-3 p-4">
              <Field label="Max games per day"><Input disabled={readOnly} type="number" min={1} max={8} value={prefs.max_games_per_day} onChange={(e) => setPrefs({ ...prefs, max_games_per_day: e.target.value })} /></Field>
              <Field label="Travel distance (mi)"><Input disabled={readOnly} type="number" min={1} value={prefs.preferred_travel_miles} onChange={(e) => setPrefs({ ...prefs, preferred_travel_miles: e.target.value })} /></Field>
              <Field label="Preferred start"><Input disabled={readOnly} type="time" value={prefs.preferred_start_time} onChange={(e) => setPrefs({ ...prefs, preferred_start_time: e.target.value })} /></Field>
              <Field label="Preferred end"><Input disabled={readOnly} type="time" value={prefs.preferred_end_time} onChange={(e) => setPrefs({ ...prefs, preferred_end_time: e.target.value })} /></Field>
              <Field label="Preferred locations" className="col-span-2"><MultiSelect options={['Phoenix', 'Mesa', 'Chandler', 'Gilbert', 'Tempe', 'Scottsdale', 'Glendale', 'Peoria', 'Surprise', 'Queen Creek', 'Goodyear', 'Tucson', 'Casa Grande', 'Maricopa'].map((c) => ({ value: c, label: c }))} values={prefs.preferred_cities} onChange={(v) => setPrefs({ ...prefs, preferred_cities: v })} /></Field>
              <Field label="Preferred competitions" className="col-span-2"><MultiSelect options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name }))} values={prefs.preferred_competition_ids} onChange={(v) => setPrefs({ ...prefs, preferred_competition_ids: v })} /></Field>
            </div>
          </Card>
        )}
      </div>
      <DayModal date={day} userId={userId} onClose={() => setDay(null)} onDone={reload} />
    </div>
  );
}

function Matrix() {
  const meta = useApi<any>('/api/meta');
  const [start, setStart] = useQueryState('start', todayYmd());
  const [q, setQ] = useQueryState('q', '');
  const [grade, setGrade] = useQueryState('grade', '');
  const [page, setPage] = useQueryState('page', '1');
  const { data, loading, error, reload } = useApi<any>(`/api/availability/matrix${qs({ start, q, grade, page, pageSize: 40 })}`, { keepPrevious: true, live: ['availability', 'assignments'] });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 dark:border-white/8">
        <Button size="sm" onClick={() => setStart(addDays(start, -7))}>‹ Week</Button>
        <input type="date" aria-label="Week start" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} className="field-input !w-auto !py-1.5" />
        <Button size="sm" onClick={() => setStart(addDays(start, 7))}>Week ›</Button>
        <SearchInput value={q} onChange={setQ} placeholder="Find official…" className="w-56" />
        <Select className="w-52" value={grade} onChange={(e) => setGrade(e.target.value)} aria-label="Classification"><option value="">All classifications</option>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select>
        <div className="ml-auto"><Legend /></div>
      </div>
      {error ? <div className="p-4"><ErrorState error={error} onRetry={reload} /></div> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="table-head"><tr><th className="border-b border-line px-3 py-2 dark:border-white/8">Official</th>{data?.days.map((d: string, i: number) => <th key={d} className="border-b border-line px-1 py-2 text-center dark:border-white/8">{fYmd(d, { weekday: 'short', day: 'numeric' })}<div className="text-[10px] font-normal normal-case text-emerald-600">{data.summary[i].available} avail.</div></th>)}</tr></thead>
            <tbody>
              {loading && !data && <tr><td colSpan={8} className="p-4"><Skeleton className="h-64" /></td></tr>}
              {data?.rows.map((r: any) => (
                <tr key={r.id} className="border-b border-line/60 dark:border-white/5">
                  <td className="px-3 py-1.5"><Link to={`/referees/${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link><p className="text-[11px] text-slate-500">{r.grade_name} · {r.city}</p></td>
                  {r.days.map((d: any) => (
                    <td key={d.date} className="px-1 py-1">
                      <div className={cx('flex h-10 flex-col items-center justify-center rounded-md border text-[10.5px] font-medium', STATUS_CLS[d.status])} title={`${d.label}${d.windows.length ? ': ' + d.windows.join(', ') : ''}`}>
                        <span>{d.status === 'unknown' ? '—' : d.windows[0] && d.status !== 'available' ? d.windows[0] : d.label}</span>
                        {d.games > 0 && <span className="rounded bg-brand-600 px-1 text-[9.5px] text-white">{d.games} game{d.games > 1 ? 's' : ''}</span>}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={Number(page)} pageSize={40} total={data.total} onPage={(p) => setPage(String(p))} />}
    </Card>
  );
}

function SlotSearch() {
  const [date, setDate] = useQueryState('date', addDays(todayYmd(), 1));
  const [from, setFrom] = useQueryState('from', '09:00');
  const [to, setTo] = useQueryState('to', '11:00');
  const [status, setStatus] = useQueryState('status', 'available');
  const meta = useApi<any>('/api/meta');
  const [grade, setGrade] = useState('');
  const { data, loading, error, reload } = useApi<any>(`/api/officials/available${qs({ date, from, to, status, grade })}`);
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-6 sm:items-end">
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="From"><Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="time" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Show"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="available">Available & free</option><option value="free">Not unavailable & free</option><option value="">Everyone</option></Select></Field>
          <Field label="Classification" className="sm:col-span-2"><Select value={grade} onChange={(e) => setGrade(e.target.value)}><option value="">All</option>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select></Field>
        </div>
      </Card>
      {data && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><StatTile label="Available & free" value={num(data.counts.available)} tone="green" /><StatTile label="Not submitted" value={num(data.counts.unknown)} tone="slate" /><StatTile label="Unavailable" value={num(data.counts.unavailable)} tone="red" /><StatTile label="Already assigned" value={num(data.counts.busy)} tone="orange" /></div>}
      <Card>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} columns={[
          { key: 'n', header: 'Official', render: (r: any) => <Link to={`/referees/${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link> },
          { key: 'g', header: 'Classification', render: (r: any) => r.grade_name }, { key: 'c', header: 'City', render: (r: any) => r.city },
          { key: 'a', header: 'Availability', render: (r: any) => <Badge tone={r.availability === 'available' ? 'green' : r.availability === 'unavailable' ? 'red' : 'gray'}>{r.availability === 'unknown' ? 'Not submitted' : r.availability}</Badge> },
          { key: 'b', header: 'Busy in window', render: (r: any) => r.busy ? <Badge tone="orange">Assigned</Badge> : 'Free' }, { key: 'd', header: 'Games that day', render: (r: any) => r.games_that_day },
          { key: 'cs', header: 'Certification', render: (r: any) => <Badge tone={r.cert_status === 'Active' ? 'green' : r.cert_status === 'Expired' ? 'red' : 'orange'}>{r.cert_status ?? 'None'}</Badge> },
        ]} empty={<EmptyState title="No officials match this time slot" />} />
      </Card>
    </div>
  );
}

export function AvailabilityPage() {
  const { can, me } = useAuth();
  const staff = can('availability.view_all');
  const self = can('availability.self') && !!me!.user.referee_code;
  const [tab, setTab] = useQueryState('tab', staff ? 'matrix' : 'mine');
  const [other, setOther] = useState<any>(null);
  const refs = useApi<any>(staff && can('referees.manage') && tab === 'edit' ? '/api/referees?pageSize=500&sort=name' : null);
  return (
    <div>
      <PageHeader title="Availability" subtitle={staff ? 'See who can work, when. Automatic assigning never uses unavailable officials.' : 'Tell assignors when you can officiate.'} />
      {staff && <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ key: 'matrix', label: 'Weekly matrix', icon: LuGrid3X3 }, { key: 'slot', label: 'Available for a time slot', icon: LuSearch }, ...(self ? [{ key: 'mine', label: 'My availability', icon: LuCalendarCheck }] : []), ...(can('referees.manage') ? [{ key: 'edit', label: "Edit an official's availability", icon: LuSlidersHorizontal }] : [])]} />}
      {tab === 'matrix' && staff && <Matrix />}
      {tab === 'slot' && staff && <SlotSearch />}
      {tab === 'mine' && (self ? <AvailabilityEditor userId={me!.user.id} /> : <Card><EmptyState title="No referee profile" body="Availability applies to officials." /></Card>)}
      {tab === 'edit' && staff && (
        <div className="space-y-4">
          <SearchSelect className="max-w-md" placeholder="Choose an official…" options={(refs.data?.rows ?? []).map((r: any) => ({ value: r.id, label: `${r.first_name} ${r.last_name}`, sub: `${r.referee_code} · ${r.grade_name}` }))} value={other} onChange={setOther} />
          {other && <AvailabilityEditor key={other} userId={other} />}
        </div>
      )}
    </div>
  );
}
