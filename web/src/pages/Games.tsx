import React, { useEffect, useMemo, useState } from 'react';
import {
  LuPlus, LuUpload, LuDownload, LuList, LuCalendarRange, LuCalendarDays, LuMapPin, LuTrophy, LuLayoutGrid, LuArchive, LuSend, LuBan, LuStar, LuClock,
  LuRotateCcw, LuFileSpreadsheet, LuCircleCheck, LuTriangleAlert, LuUserCog, LuFilePen, LuTrash2,
} from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, patch, qs, download, ApiError } from '../lib/api';
import { Link, useNavigate, useQueryState } from '../lib/router';
import { addDays, cx, fDay, fTime, parts, todayYmd, num, money, centsToInput, toCents } from '../lib/format';
import {
  Badge, Button, Card, Checkbox, CompetitionChip, DataTable, DateChip, EmptyState, ErrorState, Field, FilterBar, Input, Menu, Modal, PageHeader, Pagination,
  ProgressBar, SearchInput, SearchSelect, Segmented, Select, Skeleton, StatusBadge, Textarea, Toggle, useConfirm, useToast, type Column,
} from '../ui/core';
import { CalendarBoard } from './Calendar';
import { CrewDots } from './shared';

const STATUSES = ['Draft', 'Scheduled', 'Assigning', 'Partially Assigned', 'Fully Assigned', 'Published', 'Confirmed', 'In Progress', 'Completed', 'Postponed', 'Canceled', 'Abandoned'];

export function GameFormModal({ open, onClose, game, onSaved }: { open: boolean; onClose: () => void; game?: any; onSaved: (id: number) => void }) {
  const meta = useApi<any>(open ? '/api/meta' : null);
  const toast = useToast();
  const confirm = useConfirm();
  const blank = { competition_id: '', tournament_id: '', round_id: '', division_id: '', age_group: '', gender: 'Boys', home_team_id: '', away_team_id: '', date: addDays(todayYmd(), 7), time: '10:00', duration_min: '', halftime_min: '', venue_id: '', field_id: '', assignor_id: '', external_id: '', notes: '', special_instructions: '', is_priority: false, is_playoff: false, travel: '', status: 'Scheduled' };
  const [f, setF] = useState<any>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (game) {
      const p = parts(game.starts_at);
      setF({ ...blank, ...Object.fromEntries(Object.entries(game).map(([k, v]) => [k, v ?? ''])), date: p.date, time: p.time, travel: centsToInput(game.travel_cents), status: ['Draft', 'Scheduled'].includes(game.status) ? game.status : 'Scheduled' });
    } else setF(blank);
  }, [open, game]); // eslint-disable-line
  const m = meta.data;
  const comp = m?.competitions.find((c: any) => String(c.id) === String(f.competition_id));
  const teams = useMemo(() => (m?.teams ?? []).filter((t: any) => !f.age_group || t.age_group === f.age_group || !['U7', 'U8', 'U9', 'U10', 'U11', 'U12', 'U13', 'U14', 'U15', 'U16', 'U17', 'U19'].includes(f.age_group)), [m, f.age_group]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async (force = false) => {
    setBusy(true); setErrors({});
    const body: any = {
      competition_id: Number(f.competition_id) || 0, tournament_id: f.tournament_id ? Number(f.tournament_id) : null, round_id: f.round_id ? Number(f.round_id) : null, division_id: f.division_id ? Number(f.division_id) : null,
      age_group: f.age_group, gender: f.gender, home_team_id: Number(f.home_team_id) || 0, away_team_id: Number(f.away_team_id) || 0, date: f.date, time: f.time,
      duration_min: f.duration_min ? Number(f.duration_min) : undefined, halftime_min: f.halftime_min !== '' ? Number(f.halftime_min) : undefined,
      venue_id: Number(f.venue_id) || 0, field_id: f.field_id ? Number(f.field_id) : null, assignor_id: f.assignor_id ? Number(f.assignor_id) : null, external_id: f.external_id || null,
      notes: f.notes || null, special_instructions: f.special_instructions || null, is_priority: !!f.is_priority, is_playoff: !!f.is_playoff, travel_cents: f.travel ? toCents(f.travel) ?? 0 : 0, force,
    };
    if (!game) body.status = f.status;
    try {
      const r = game ? await patch(`/api/games/${game.id}`, body) : await post('/api/games', body);
      toast.success(game ? 'Game updated' : `Game ${r.game_number} created`, r.conflicts?.length ? `${r.conflicts.length} crew conflict(s) detected — review the crew panel.` : undefined);
      onSaved(game ? game.id : r.id);
    } catch (e: any) {
      if (e.status === 409 && e.details?.fieldClash) {
        const { ok } = await confirm({ title: 'Field already booked', body: `${e.message} Save anyway?`, confirmLabel: 'Save anyway', tone: 'danger' });
        if (ok) { setBusy(false); return save(true); }
      } else { setErrors(e.details?.fields ?? {}); toast.error(e); }
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title={game ? `Edit game ${game.game_number}` : 'Schedule a new game'} subtitle="Times are entered in Arizona time." icon={LuFilePen}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => save()}>{game ? 'Save changes' : 'Create game'}</Button></>}>
      {!m ? <Skeleton className="h-80" /> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Competition" required error={errors.competition_id} className="sm:col-span-2">
            <SearchSelect options={m.competitions.map((c: any) => ({ value: c.id, label: c.name, sub: c.category, color: c.color }))} value={f.competition_id} onChange={(v) => set('competition_id', v ?? '')} invalid={!!errors.competition_id} />
          </Field>
          <Field label="Tournament"><SearchSelect options={m.tournaments.map((t: any) => ({ value: t.id, label: t.name }))} value={f.tournament_id} onChange={(v) => { set('tournament_id', v ?? ''); set('round_id', ''); }} placeholder="None" /></Field>
          <Field label="Round"><Select value={f.round_id} onChange={(e) => set('round_id', e.target.value)} disabled={!f.tournament_id}><option value="">—</option>{m.rounds.filter((r: any) => String(r.tournament_id) === String(f.tournament_id)).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          <Field label="Division"><Select value={f.division_id} onChange={(e) => { const d = m.divisions.find((x: any) => String(x.id) === e.target.value); set('division_id', e.target.value); if (d) { set('age_group', d.age_group); set('gender', d.gender); } }}><option value="">—</option>{m.divisions.filter((d: any) => String(d.competition_id) === String(f.competition_id)).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Age group" required error={errors.age_group}><Select value={f.age_group} onChange={(e) => set('age_group', e.target.value)}><option value="">Select…</option>{m.ageGroups.map((a: string) => <option key={a}>{a}</option>)}</Select></Field>
            <Field label="Gender" required><Select value={f.gender} onChange={(e) => set('gender', e.target.value)}>{['Boys', 'Girls', 'Men', 'Women', 'Coed'].map((g) => <option key={g}>{g}</option>)}</Select></Field>
          </div>
          <Field label="Home team" required error={errors.home_team_id}><SearchSelect options={teams.map((t: any) => ({ value: t.id, label: t.name, sub: `${t.club_name} · ${t.age_group} ${t.gender}` }))} value={f.home_team_id} onChange={(v) => set('home_team_id', v ?? '')} invalid={!!errors.home_team_id} /></Field>
          <Field label="Away team" required error={errors.away_team_id}><SearchSelect options={teams.filter((t: any) => String(t.id) !== String(f.home_team_id)).map((t: any) => ({ value: t.id, label: t.name, sub: `${t.club_name} · ${t.age_group} ${t.gender}` }))} value={f.away_team_id} onChange={(v) => set('away_team_id', v ?? '')} invalid={!!errors.away_team_id} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date" required error={errors.date}><Input type="date" value={f.date} onChange={(e) => set('date', e.target.value)} /></Field>
            <Field label="Kickoff" required error={errors.time}><Input type="time" step={300} value={f.time} onChange={(e) => set('time', e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Duration (min)" hint={comp ? 'Defaults from competition' : undefined}><Input type="number" min={10} max={240} value={f.duration_min} placeholder="90" onChange={(e) => set('duration_min', e.target.value)} /></Field>
            <Field label="Halftime (min)"><Input type="number" min={0} max={60} value={f.halftime_min} placeholder="15" onChange={(e) => set('halftime_min', e.target.value)} /></Field>
          </div>
          <Field label="Venue" required error={errors.venue_id}><SearchSelect options={m.venues.map((v: any) => ({ value: v.id, label: v.name, sub: v.city }))} value={f.venue_id} onChange={(v) => { set('venue_id', v ?? ''); set('field_id', ''); }} invalid={!!errors.venue_id} /></Field>
          <Field label="Field"><Select value={f.field_id} onChange={(e) => set('field_id', e.target.value)} disabled={!f.venue_id}><option value="">Unspecified</option>{m.fields.filter((x: any) => String(x.venue_id) === String(f.venue_id)).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
          <Field label="Assignor override" hint="Defaults to the competition assignor."><SearchSelect options={m.staff.filter((s: any) => ['assignor', 'super_admin', 'regional_admin'].includes(s.role)).map((s: any) => ({ value: s.id, label: s.name, sub: s.role.replace('_', ' ') }))} value={f.assignor_id} onChange={(v) => set('assignor_id', v ?? '')} placeholder="Competition default" /></Field>
          <Field label="External match ID"><Input value={f.external_id} onChange={(e) => set('external_id', e.target.value)} /></Field>
          <Field label="Travel compensation per official ($)"><Input inputMode="decimal" value={f.travel} placeholder="0.00" onChange={(e) => set('travel', e.target.value)} /></Field>
          {!game && <Field label="Initial status"><Select value={f.status} onChange={(e) => set('status', e.target.value)}><option>Scheduled</option><option>Draft</option></Select></Field>}
          <div className="flex flex-col justify-end gap-3 sm:col-span-2 sm:flex-row sm:gap-8">
            <Toggle checked={!!f.is_priority} onChange={(v) => set('is_priority', v)} label="High priority" description="Highlighted on the dashboard" />
            <Toggle checked={!!f.is_playoff} onChange={(v) => set('is_playoff', v)} label="Playoff / championship" description="Purple indicators; eligible for appointments" />
          </div>
          <Field label="Special instructions (shown to the crew)" className="sm:col-span-2"><Textarea value={f.special_instructions} onChange={(e) => set('special_instructions', e.target.value)} /></Field>
          <Field label="Internal notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
      )}
    </Modal>
  );
}

function ImportModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const template = 'date,time,competition,home_team,away_team,venue,field,age_group,gender,duration_min,external_id,notes\n2027-01-16,09:00,AZPL,Saguaro FC U14 Boys,Sonoran Strikers SC U14 Boys,Gilbert North Soccer Park,1,U14,Boys,90,EXT-1001,Imported example\n';
  const run = async (dryRun: boolean) => {
    setBusy(true);
    try { const r = await post('/api/games/import', { csv, dryRun }); setRes(r); if (!dryRun && r.imported) { toast.success(`Imported ${r.imported} games`); onDone(); onClose(); setCsv(''); setRes(null); } }
    catch (e: any) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Import games from CSV" icon={LuFileSpreadsheet} subtitle="Validate first; nothing is saved until you import a file with zero errors."
      footer={<><Button onClick={() => { const b = new Blob([template], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'refereehq-import-template.csv'; a.click(); }} icon={LuDownload}>Template</Button><span className="flex-1" /><Button onClick={() => run(true)} loading={busy} disabled={!csv.trim()}>Validate</Button><Button variant="primary" onClick={() => run(false)} loading={busy} disabled={!res || res.errors?.length > 0 || !res.valid}>Import {res?.valid ? `${res.valid} games` : ''}</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-500">Required columns: <code className="font-mono text-xs">date, time, competition, home_team, away_team, venue</code>. Optional: field, age_group, gender, duration_min, halftime_min, external_id, notes. Names must match existing records (competition by name or short code).</p>
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { setCsv(await file.text()); setRes(null); } }} className="block text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-700" />
        <Textarea rows={8} className="font-mono text-xs" value={csv} onChange={(e) => { setCsv(e.target.value); setRes(null); }} placeholder={template} />
        {res && (
          <div className={cx('rounded-lg border p-3 text-sm', res.errors?.length ? 'border-red-200 bg-red-50 dark:border-red-500/20 dark:bg-red-500/10' : 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/20 dark:bg-emerald-500/10')}>
            {res.errors?.length ? <><p className="flex items-center gap-2 font-semibold text-red-700"><LuTriangleAlert className="size-4" />{res.errors.length} row(s) need fixing</p><ul className="mt-2 max-h-40 space-y-0.5 overflow-auto text-xs text-red-700">{res.errors.map((e: any, i: number) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul></>
              : <p className="flex items-center gap-2 font-semibold text-emerald-700"><LuCircleCheck className="size-4" />{res.valid} game(s) ready to import</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}


/** Permanently delete games: shows exact counts first (dry run), then requires typed confirmation. */
async function deleteGames(confirm: ReturnType<typeof useConfirm>, toast: ReturnType<typeof useToast>, req: { mode: 'ids' | 'filtered' | 'all'; ids?: number[]; filters?: Record<string, any> }) {
  try {
    const filters = req.filters ? Object.fromEntries(Object.entries(req.filters).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)])) : undefined;
    const preview = await post('/api/games/delete', { ...req, filters, dryRun: true });
    if (!preview.games) { toast.error('No games match — nothing to delete.'); return false; }
    const phrase = req.mode === 'all' ? 'DELETE ALL GAMES' : `DELETE ${preview.games} GAMES`;
    const needsPhrase = req.mode !== 'ids' || preview.games > 25;
    const { ok, reason } = await confirm({
      title: req.mode === 'all' ? `Delete ALL ${num(preview.games)} games?` : `Permanently delete ${num(preview.games)} game${preview.games === 1 ? '' : 's'}?`,
      body: <div className="space-y-2"><p>This cannot be undone. Also removed: <b>{num(preview.assignments)}</b> assignments, <b>{num(preview.reports)}</b> match reports and <b>{num(preview.paid_payments + preview.unpaid_payments)}</b> linked payment records.</p>{preview.upcoming > 0 && <p>{num(preview.upcoming)} upcoming game(s) — assigned officials will be notified.</p>}<p className="text-xs text-slate-500">The deletion is recorded in the audit log.</p></div>,
      tone: 'danger', confirmLabel: 'Delete permanently', reason: 'optional', ...(needsPhrase ? { typeToConfirm: phrase } : {}),
    });
    if (!ok) return false;
    const r = await post('/api/games/delete', { ...req, filters, confirm: needsPhrase ? phrase : undefined, reason: reason || undefined });
    toast.success(`Deleted ${num(r.deleted)} game${r.deleted === 1 ? '' : 's'}`);
    return true;
  } catch (e: any) { toast.error(e); return false; }
}

function BulkBar({ ids, onDone, clear }: { ids: number[]; onDone: () => void; clear: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAuth();
  const meta = useApi<any>('/api/meta');
  const [assignorOpen, setAssignorOpen] = useState(false);
  const [assignor, setAssignor] = useState<any>(null);
  const run = async (action: string, value?: any, reason?: string) => {
    try { const r = await post('/api/games/bulk', { ids, action, value, reason }); toast.success(`${r.affected} game(s) updated`); clear(); onDone(); } catch (e: any) { toast.error(e); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/70 px-4 py-2 dark:border-white/8 dark:bg-brand-500/10">
      <span className="text-sm font-semibold text-brand-800 dark:text-brand-200">{ids.length} selected</span>
      {can('assignments.publish') && <Button size="sm" icon={LuSend} onClick={() => run('publish')}>Publish drafts</Button>}
      <Menu trigger={() => <Button size="sm" icon={LuCircleCheck}>Set status</Button>} items={['Scheduled', 'Draft', 'In Progress', 'Completed'].map((s) => ({ label: s, onClick: () => run('status', s) }))} align="left" />
      <Button size="sm" icon={LuUserCog} onClick={() => setAssignorOpen(true)}>Assignor</Button>
      <Button size="sm" icon={LuStar} onClick={() => run('priority', true)}>Mark priority</Button>
      <Menu trigger={() => <Button size="sm" icon={LuClock}>Shift time</Button>} items={[-60, -30, 30, 60].map((m) => ({ label: `${m > 0 ? '+' : ''}${m} minutes`, onClick: () => run('shift', m) }))} align="left" />
      <Button size="sm" icon={LuArchive} onClick={() => run('archive')}>Archive</Button>
      <Button size="sm" icon={LuRotateCcw} onClick={() => run('restore')}>Restore</Button>
      <Button size="sm" variant="ghost" icon={LuBan} className="text-red-600" onClick={async () => { const { ok, reason } = await confirm({ title: `Cancel ${ids.length} game(s)?`, body: 'Published crews receive urgent notifications. Late cancellations may generate compensation.', tone: 'danger', confirmLabel: 'Cancel games', reason: 'required' }); if (ok) run('cancel', undefined, reason); }}>Cancel games</Button>
      {can('games.delete') && <Button size="sm" variant="ghost" icon={LuTrash2} className="text-red-600" onClick={async () => { if (await deleteGames(confirm, toast, { mode: 'ids', ids })) { clear(); onDone(); } }}>Delete</Button>}
      <Button size="sm" variant="ghost" onClick={clear} className="ml-auto">Clear</Button>
      <Modal open={assignorOpen} onClose={() => setAssignorOpen(false)} title="Change assignor" size="sm" footer={<><Button onClick={() => setAssignorOpen(false)}>Cancel</Button><Button variant="primary" onClick={() => { run('assignor', assignor); setAssignorOpen(false); }}>Apply</Button></>}>
        <SearchSelect options={(meta.data?.staff ?? []).filter((s: any) => ['assignor', 'super_admin', 'regional_admin'].includes(s.role)).map((s: any) => ({ value: s.id, label: s.name }))} value={assignor} onChange={setAssignor} placeholder="Competition default" />
      </Modal>
    </div>
  );
}

function GroupedView({ by, filters }: { by: 'venue' | 'competition'; filters: Record<string, any> }) {
  const [date, setDate] = useQueryState('date', todayYmd());
  const span = by === 'venue' ? 0 : 13;
  const { data, loading, error, reload } = useApi<any>(`/api/games/range${qs({ ...filters, from: date, to: addDays(date, span) })}`, { live: ['games', 'assignments'], keepPrevious: true });
  const groups = useMemo(() => {
    const m = new Map<string, { label: string; sub?: string; color?: string; rows: any[] }>();
    for (const g of data?.rows ?? []) {
      const key = by === 'venue' ? `${g.venue_id}` : `${g.competition_id}`;
      if (!m.has(key)) m.set(key, { label: by === 'venue' ? g.venue : g.competition_name, sub: by === 'venue' ? g.venue_city : g.competition, color: g.competition_color, rows: [] });
      m.get(key)!.rows.push(g);
    }
    return [...m.values()].sort((a, b) => b.rows.length - a.rows.length);
  }, [data, by]);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 dark:border-white/8">
        <span className="text-sm text-slate-500">{by === 'venue' ? 'Venue schedule for' : 'Two weeks from'}</span>
        <input type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="field-input !w-auto !py-1.5" />
        <Button size="sm" onClick={() => setDate(addDays(date, by === 'venue' ? -1 : -14))}>Previous</Button><Button size="sm" onClick={() => setDate(addDays(date, by === 'venue' ? 1 : 14))}>Next</Button>
        <span className="text-xs text-slate-400">{data?.rows?.length ?? 0} games</span>
      </div>
      {error && <div className="p-4"><ErrorState error={error} onRetry={reload} /></div>}
      {loading && !data && <div className="p-4"><Skeleton className="h-64" /></div>}
      {data && groups.length === 0 && <EmptyState title="No games in this range" />}
      <div className="grid gap-4 p-4 xl:grid-cols-2">
        {groups.map((grp) => {
          const filled = grp.rows.reduce((s, g) => s + g.filled, 0), total = grp.rows.reduce((s, g) => s + g.positions, 0);
          return (
            <div key={grp.label} className="overflow-hidden rounded-xl border border-line dark:border-white/8">
              <div className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-2.5 dark:bg-white/3">
                <div className="flex min-w-0 items-center gap-2">{by === 'competition' ? <span className="size-3 rounded" style={{ background: grp.color }} /> : <LuMapPin className="size-4 text-slate-400" />}<p className="truncate font-semibold">{grp.label}</p><span className="text-xs text-slate-500">{grp.sub}</span></div>
                <div className="flex w-40 items-center gap-2 text-xs text-slate-500"><ProgressBar value={total ? (filled / total) * 100 : 0} className="flex-1" /><span className="tabular">{filled}/{total}</span></div>
              </div>
              <ul className="divide-y divide-line dark:divide-white/5">
                {grp.rows.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                    <span className="w-24 text-xs tabular text-slate-500">{by === 'competition' && <>{fDay(g.starts_at)}<br /></>}{fTime(g.starts_at)}{by === 'venue' && g.field ? ` · ${g.field}` : ''}</span>
                    <Link to={`/games/${g.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:text-brand-700">{g.home_team} vs {g.away_team}</Link>
                    <CrewDots crew={g.crew} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CoverageView({ filters }: { filters: Record<string, any> }) {
  const [from, setFrom] = useQueryState('from', todayYmd());
  const { data, loading, error, reload } = useApi<any>(`/api/games/range${qs({ ...filters, from, to: addDays(from, 6) })}`, { live: ['assignments', 'games'], keepPrevious: true });
  const POS = ['REF', 'AR1', 'AR2', '4TH', 'RO', 'VAR', 'AVAR', 'ASSESSOR', 'MENTOR'];
  const used = POS.filter((p) => (data?.rows ?? []).some((g: any) => g.crew?.some((c: any) => c.position === p)));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 dark:border-white/8">
        <span className="text-sm text-slate-500">Week starting</span>
        <input type="date" aria-label="Week start" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="field-input !w-auto !py-1.5" />
        <Button size="sm" onClick={() => setFrom(addDays(from, -7))}>Previous</Button><Button size="sm" onClick={() => setFrom(addDays(from, 7))}>Next</Button>
      </div>
      {error ? <div className="p-4"><ErrorState error={error} onRetry={reload} /></div> : (
        <DataTable loading={loading} rows={data?.rows} dense columns={[
          { key: 'when', header: 'Kickoff', render: (g: any) => <span className="whitespace-nowrap text-xs tabular">{fDay(g.starts_at)}<br />{fTime(g.starts_at)}</span> },
          { key: 'match', header: 'Match', render: (g: any) => <div className="min-w-[200px]"><Link to={`/games/${g.id}`} className="font-medium hover:text-brand-700">{g.home_team} vs {g.away_team}</Link><p className="text-xs text-slate-500">{g.competition} · {g.venue}</p></div> },
          ...used.map((p) => ({ key: p, header: p, render: (g: any) => { const c = g.crew?.find((x: any) => x.position === p); if (!c) return <span className="text-slate-300">·</span>; return (
            <span className={cx('inline-flex max-w-[140px] items-center gap-1 truncate rounded px-1.5 py-0.5 text-[11.5px]', !c.name ? 'bg-red-50 text-red-700 dark:bg-red-500/10' : c.status === 'Accepted' || c.status === 'Completed' ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200' : c.status === 'Declined' ? 'bg-red-50 text-red-700 line-through' : c.status === 'Pending' ? 'bg-orange-50 text-orange-800 dark:bg-orange-500/10 dark:text-orange-200' : 'bg-slate-100 text-slate-600 dark:bg-white/8')}>
              {c.name ?? 'OPEN'}</span>); } })),
          { key: 'cov', header: 'Coverage', render: (g: any) => <div className="w-24"><ProgressBar value={g.positions ? (g.filled / g.positions) * 100 : 0} showLabel /></div> },
        ] as Column<any>[]} />
      )}
    </div>
  );
}

export function GamesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [view, setView] = useQueryState('view', 'list');
  const [q, setQ] = useQueryState('q', '');
  const [comp, setComp] = useQueryState('competition_id', '');
  const [status, setStatus] = useQueryState('status', '');
  const [coverage, setCoverage] = useQueryState('coverage', '');
  const [when, setWhen] = useQueryState('when', 'upcoming');
  const [from, setFrom] = useQueryState('from', '');
  const [to, setTo] = useQueryState('to', '');
  const [archived, setArchived] = useQueryState('archived', '');
  const [tournament, setTournament] = useQueryState('tournament_id', '');
  const [venue, setVenue] = useQueryState('venue_id', '');
  const [page, setPage] = useQueryState('page', '1');
  const [pageSize, setPageSize] = useQueryState('pageSize', '25');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const [isNew, setIsNew] = useQueryState('new', '');
  const [anchor, setAnchor] = useQueryState('date', todayYmd());
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const confirmDel = useConfirm();
  const toastDel = useToast();
  const meta = useApi<any>('/api/meta');
  const filters = { q, competition_id: comp, status, coverage, when: from || to ? '' : when, from, to, archived, tournament_id: tournament, venue_id: venue };
  const list = useApi<any>(view === 'list' ? `/api/games${qs({ ...filters, page, pageSize, sort, dir })}` : null, { live: ['games', 'assignments'], keepPrevious: true });
  const manage = can('games.manage');
  const onSort = (k: string) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir(''); } };
  const columns: Column<any>[] = [
    { key: 'starts_at', header: 'Kickoff', sortable: true, render: (g) => <div className="flex items-center gap-2.5"><DateChip date={g.starts_at} /><span className="text-[13px] tabular text-slate-600 dark:text-slate-300">{fTime(g.starts_at)}</span></div> },
    { key: 'home_team', header: 'Match', sortable: true, render: (g) => (
      <div className="min-w-[220px]">
        <div className="flex flex-wrap items-center gap-1.5"><Link to={`/games/${g.id}`} className="font-semibold text-slate-800 hover:text-brand-700 dark:text-slate-100" onClick={(e) => e.stopPropagation()}>{g.home_team} <span className="font-normal text-slate-400">vs</span> {g.away_team}</Link>
          {g.is_playoff && <Badge tone="purple" icon={LuTrophy}>Playoff</Badge>}{g.is_priority && !g.is_playoff && <Badge tone="red">Priority</Badge>}{g.archived_at && <Badge>Archived</Badge>}</div>
        <p className="mt-0.5 text-xs text-slate-500"><span className="font-mono">{g.game_number}</span> · {g.age_group} {g.gender}{g.home_score != null && g.status === 'Completed' ? ` · Final ${g.home_score}–${g.away_score}` : ''}</p>
      </div>) },
    { key: 'competition', header: 'Competition', sortable: true, render: (g) => <CompetitionChip name={g.competition} color={g.competition_color} /> },
    { key: 'venue', header: 'Venue', sortable: true, render: (g) => <div className="max-w-[200px] text-[13px]"><p className="truncate">{g.venue}</p><p className="truncate text-xs text-slate-500">{g.field ?? ''}{g.venue_city ? ` · ${g.venue_city}` : ''}</p></div> },
    { key: 'status', header: 'Status', sortable: true, render: (g) => <StatusBadge status={g.status} /> },
    { key: 'coverage', header: 'Crew', sortable: true, render: (g) => (
      <div className="w-36">
        <ProgressBar value={g.positions ? (g.filled / g.positions) * 100 : 0} />
        <p className="mt-1 flex gap-2 text-[11px] tabular text-slate-500"><span>{g.filled}/{g.positions}</span>{g.accepted > 0 && <span className="text-emerald-600">✓{g.accepted}</span>}{g.pending > 0 && <span className="text-orange-600">⏱{g.pending}</span>}{g.declined > 0 && <span className="text-red-600">✗{g.declined}</span>}{g.drafts > 0 && <span>✎{g.drafts}</span>}</p>
      </div>) },
    { key: 'report', header: 'Report', render: (g) => g.status === 'Completed' ? <StatusBadge status={g.report_status ?? 'Missing'} /> : <span className="text-slate-300">—</span> },
  ];
  return (
    <div>
      <PageHeader title="Games" subtitle="Schedule, assign and track every match."
        actions={<>
          <Button icon={LuDownload} onClick={() => download(`/api/games/export.csv${qs(filters)}`)}>Export CSV</Button>
          {manage && <Button icon={LuUpload} onClick={() => setImportOpen(true)}>Import CSV</Button>}
          {can('games.delete') && <Menu trigger={() => <Button icon={LuTrash2} className="text-red-600">Delete…</Button>} items={[
            { label: 'Delete all games matching current filters', onClick: async () => { if (await deleteGames(confirmDel, toastDel, { mode: 'filtered', filters })) { setSelected(new Set()); list.reload(); } } },
            { label: 'Delete ALL games (erase everything)', danger: true, onClick: async () => { if (await deleteGames(confirmDel, toastDel, { mode: 'all' })) { setSelected(new Set()); list.reload(); } } },
          ]} width={310} />}
          {manage && <Button variant="primary" icon={LuPlus} onClick={() => setIsNew('1')}>New game</Button>}
        </>} />
      <div className="mb-3 overflow-x-auto">
        <Segmented value={view} onChange={(v) => { setView(v); setSelected(new Set()); }} options={[
          { value: 'list', label: 'List', icon: LuList }, { value: 'week', label: 'Weekly', icon: LuCalendarRange }, { value: 'month', label: 'Monthly', icon: LuCalendarDays },
          { value: 'venue', label: 'Venue', icon: LuMapPin }, { value: 'competition', label: 'Competition', icon: LuTrophy }, { value: 'coverage', label: 'Coverage', icon: LuLayoutGrid },
        ]} />
      </div>
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Search team, game #, venue…" className="min-w-[220px] flex-1" />
          <SearchSelect className="w-56" placeholder="All competitions" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name, color: c.color }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />
          <SearchSelect className="w-48" placeholder="All tournaments" options={(meta.data?.tournaments ?? []).map((c: any) => ({ value: c.id, label: c.name }))} value={tournament} onChange={(v) => setTournament(v ? String(v) : '')} />
          <SearchSelect className="w-48" placeholder="All venues" options={(meta.data?.venues ?? []).map((v: any) => ({ value: v.id, label: v.name, sub: v.city }))} value={venue} onChange={(v) => setVenue(v ? String(v) : '')} />
          {view === 'list' && <>
            <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
            <Select className="w-44" value={coverage} onChange={(e) => setCoverage(e.target.value)} aria-label="Coverage"><option value="">Any coverage</option><option value="unfilled">Needs officials</option><option value="empty">No crew</option><option value="pending">Awaiting responses</option><option value="drafts">Unpublished drafts</option><option value="full">Fully assigned</option></Select>
            <Select className="w-36" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="When"><option value="upcoming">Upcoming</option><option value="past">Past</option><option value="">All dates</option></Select>
            <Input type="date" className="!w-auto" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" className="!w-auto" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Checkbox checked={archived === 'include'} onChange={(v) => setArchived(v ? 'include' : '')} label="Include archived" className="!min-w-0" />
          </>}
        </FilterBar>
        {view === 'list' && (
          <>
            {selected.size > 0 && manage && <BulkBar ids={[...selected]} clear={() => setSelected(new Set())} onDone={list.reload} />}
            <DataTable columns={columns} rows={list.data?.rows} loading={list.loading} error={list.error} onRetry={list.reload} sort={sort} dir={dir} onSort={onSort}
              selectable={manage} selected={selected} onSelect={setSelected} onRowClick={(g) => navigate(`/games/${g.id}`)}
              empty={<EmptyState title="No games match these filters" body="Change the filters or schedule a new game." action={manage && <Button variant="primary" icon={LuPlus} onClick={() => setIsNew('1')}>New game</Button>} />} />
            {list.data && <Pagination page={Number(page)} pageSize={Number(pageSize)} total={list.data.total} onPage={(p) => setPage(String(p))} onPageSize={(n) => setPageSize(String(n))} />}
          </>
        )}
        {view === 'venue' && <GroupedView by="venue" filters={filters} />}
        {view === 'competition' && <GroupedView by="competition" filters={filters} />}
        {view === 'coverage' && <CoverageView filters={filters} />}
      </Card>
      {(view === 'week' || view === 'month') && <div className="mt-4"><CalendarBoard view={view} anchor={anchor} setAnchor={setAnchor} filters={filters} /></div>}
      <GameFormModal open={isNew === '1'} onClose={() => setIsNew('')} onSaved={(id) => { setIsNew(''); navigate(`/games/${id}`); }} />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} onDone={list.reload} />
    </div>
  );
}
