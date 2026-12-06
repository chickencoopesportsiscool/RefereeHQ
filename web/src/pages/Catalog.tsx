import React, { useEffect, useState } from 'react';
import {
  LuPlus, LuPencil, LuTrophy, LuShield, LuStar, LuFlag, LuUsers, LuGraduationCap, LuSprout, LuSchool, LuTrash2, LuSave, LuMapPin, LuNavigation, LuPrinter, LuDownload,
  LuMegaphone, LuSparkles, LuCalendarDays, LuCircleCheck, LuCircleDashed, LuWallet, LuUserCheck, LuLayers, LuInfo, LuLightbulb, LuParkingMeter, LuDoorOpen,
} from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, patch, put, del, qs } from '../lib/api';
import { Link, useNavigate, useQueryState } from '../lib/router';
import { cx, fDate, fDateTime, fYmd, fTime, fDay, money, num, pct, toCents, centsToInput, humanize, fFull } from '../lib/format';
import {
  Badge, Button, Card, CardHeader, Checkbox, CompetitionChip, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, KeyValue, Modal, PageHeader, Pagination,
  ProgressBar, SearchInput, SearchSelect, Select, Skeleton, StatTile, StatusBadge, Tabs, Textarea, Toggle, useConfirm, useToast,
} from '../ui/core';
import { CrewDots, GameLine, PositionTag } from './shared';

const ICONS: Record<string, any> = { shield: LuShield, star: LuStar, trophy: LuTrophy, flag: LuFlag, users: LuUsers, graduation: LuGraduationCap, sprout: LuSprout, school: LuSchool };
const LEVELS = ['recreational', 'competitive', 'elite_youth', 'high_school', 'collegiate', 'adult', 'professional', 'showcase'];
function CompIcon({ c, size = 40 }: { c: any; size?: number }) {
  const I = ICONS[c.icon] ?? LuTrophy;
  return <span className="flex shrink-0 items-center justify-center rounded-xl text-white shadow-sm" style={{ width: size, height: size, background: `linear-gradient(135deg, ${c.color}, ${c.color}cc)` }}><I className="size-[45%]" /></span>;
}
const SIMULATED_NOTE = 'Simulated record for demonstration. Not affiliated with, endorsed by, or sourced from any league or governing body.';

function CompetitionForm({ open, onClose, comp, onSaved }: { open: boolean; onClose: () => void; comp?: any; onSaved: (id: number) => void }) {
  const meta = useApi<any>(open ? '/api/meta' : null);
  const toast = useToast();
  const [f, setF] = useState<any>({});
  useEffect(() => { if (open) setF(comp ? { ...comp } : { level: 'competitive', color: '#2563eb', icon: 'trophy', default_duration_min: 90, default_halftime_min: 15, min_referee_age: 0, requires_background: true, requires_safeguarding: true, requires_fitness: false, status: 'active' }); }, [open, comp]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  return (
    <Modal open={open} onClose={onClose} size="lg" title={comp ? `Edit ${comp.name}` : 'Create competition'} icon={LuTrophy}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
        const body = { name: f.name, short_name: f.short_name, category: f.category, level: f.level, color: f.color, icon: f.icon, description: f.description || null, season_id: f.season_id ? Number(f.season_id) : null,
          admin_user_id: f.admin_user_id ? Number(f.admin_user_id) : null, assignor_user_id: f.assignor_user_id ? Number(f.assignor_user_id) : null, match_rules: f.match_rules || null, scheduling_rules: f.scheduling_rules || null,
          default_duration_min: Number(f.default_duration_min), default_halftime_min: Number(f.default_halftime_min), min_referee_age: Number(f.min_referee_age), requires_background: !!f.requires_background, requires_safeguarding: !!f.requires_safeguarding, requires_fitness: !!f.requires_fitness, status: f.status };
        try { const r = comp ? await patch(`/api/competitions/${comp.id}`, body) : await post('/api/competitions', body); toast.success(comp ? 'Competition updated' : 'Competition created'); onSaved(comp ? comp.id : r.id); onClose(); } catch (e: any) { toast.error(e); }
      }}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2"><Input value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Short code" required><Input value={f.short_name ?? ''} onChange={(e) => set('short_name', e.target.value.toUpperCase())} /></Field>
        <Field label="Category" required><Input value={f.category ?? ''} onChange={(e) => set('category', e.target.value)} placeholder="e.g. Recreational soccer" /></Field>
        <Field label="Level"><Select value={f.level} onChange={(e) => set('level', e.target.value)}>{LEVELS.map((l) => <option key={l} value={l}>{humanize(l)}</option>)}</Select></Field>
        <Field label="Season"><Select value={f.season_id ?? ''} onChange={(e) => set('season_id', e.target.value)}><option value="">—</option>{(meta.data?.seasons ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Administrator"><SearchSelect options={(meta.data?.staff ?? []).map((s: any) => ({ value: s.id, label: s.name, sub: humanize(s.role) }))} value={f.admin_user_id} onChange={(v) => set('admin_user_id', v)} /></Field>
        <Field label="Assignor"><SearchSelect options={(meta.data?.staff ?? []).filter((s: any) => s.role === 'assignor').map((s: any) => ({ value: s.id, label: s.name }))} value={f.assignor_user_id} onChange={(v) => set('assignor_user_id', v)} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Color"><Input type="color" value={f.color ?? '#2563eb'} onChange={(e) => set('color', e.target.value)} className="!h-10 !p-1" /></Field><Field label="Icon"><Select value={f.icon} onChange={(e) => set('icon', e.target.value)}>{Object.keys(ICONS).map((i) => <option key={i}>{i}</option>)}</Select></Field></div>
        <div className="grid grid-cols-3 gap-3"><Field label="Match (min)"><Input type="number" value={f.default_duration_min} onChange={(e) => set('default_duration_min', e.target.value)} /></Field><Field label="Half (min)"><Input type="number" value={f.default_halftime_min} onChange={(e) => set('default_halftime_min', e.target.value)} /></Field><Field label="Min. referee age"><Input type="number" value={f.min_referee_age} onChange={(e) => set('min_referee_age', e.target.value)} /></Field></div>
        <div className="space-y-3 rounded-xl border border-line p-4 sm:col-span-2 dark:border-white/8">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Certification & safeguarding requirements (hard restrictions)</p>
          <Toggle checked={!!f.requires_background} onChange={(v) => set('requires_background', v)} label="Cleared background screening required" />
          <Toggle checked={!!f.requires_safeguarding} onChange={(v) => set('requires_safeguarding', v)} label="Completed safeguarding training required" />
          <Toggle checked={!!f.requires_fitness} onChange={(v) => set('requires_fitness', v)} label="Passed fitness test expected (warning)" />
        </div>
        <Field label="Match rules" className="sm:col-span-2"><Textarea value={f.match_rules ?? ''} onChange={(e) => set('match_rules', e.target.value)} /></Field>
        <Field label="Scheduling rules" className="sm:col-span-2"><Textarea value={f.scheduling_rules ?? ''} onChange={(e) => set('scheduling_rules', e.target.value)} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} /></Field>
        {comp && <Field label="Status"><Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="active">Active</option><option value="inactive">Inactive</option><option value="archived">Archived</option></Select></Field>}
      </div>
    </Modal>
  );
}

export function CompetitionsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useQueryState('q', '');
  const [level, setLevel] = useQueryState('level', '');
  const { data, loading, error, reload } = useApi<any>(`/api/competitions${qs({ q, level })}`, { live: ['competitions'] });
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader title="Competitions" subtitle="Leagues, cups, school and collegiate competitions with their own requirements and fee structures." actions={can('competitions.manage') && <Button variant="primary" icon={LuPlus} onClick={() => setOpen(true)}>New competition</Button>} />
      <div className="mb-4 flex flex-wrap gap-2"><SearchInput value={q} onChange={setQ} placeholder="Search competitions…" className="w-72" /><Select className="w-48" value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level"><option value="">All levels</option>{LEVELS.map((l) => <option key={l} value={l}>{humanize(l)}</option>)}</Select></div>
      <p className="mb-4 flex items-center gap-2 text-xs text-slate-500"><LuInfo className="size-3.5" />Competition records marked “Simulated” are demonstration data. {SIMULATED_NOTE}</p>
      {error && <ErrorState error={error} onRetry={reload} />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loading && !data && [1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} className="h-52" />)}
        {data?.map((c: any) => (
          <Link key={c.id} to={`/competitions/${c.id}`} className="card group block p-5 transition hover:-translate-y-0.5 hover:shadow-pop">
            <div className="flex items-start gap-3">
              <CompIcon c={c} />
              <div className="min-w-0 flex-1"><p className="font-display font-semibold leading-snug group-hover:text-brand-700">{c.name}</p><p className="text-xs text-slate-500">{c.category} · {humanize(c.level)}</p></div>
              {c.is_simulated && <Badge>Simulated</Badge>}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
              <div><p className="font-display text-lg font-semibold tabular">{c.active_matches}</p><p className="text-slate-500">Active matches</p></div>
              <div><p className="font-display text-lg font-semibold tabular">{c.teams}</p><p className="text-slate-500">Teams</p></div>
              <div><p className="font-display text-lg font-semibold tabular">{c.total_matches}</p><p className="text-slate-500">Total games</p></div>
            </div>
            <div className="mt-4"><div className="mb-1 flex justify-between text-xs text-slate-500"><span>Upcoming coverage</span><span className="tabular">{c.coverage_pct != null ? `${c.coverage_pct}%` : '—'}</span></div><ProgressBar value={c.coverage_pct} /></div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span className="font-mono">{c.required_positions}</span><span>{c.assignor_name ? `Assignor: ${c.assignor_name}` : 'No assignor'}</span></div>
          </Link>
        ))}
      </div>
      <CompetitionForm open={open} onClose={() => setOpen(false)} onSaved={(id) => navigate(`/competitions/${id}`)} />
    </div>
  );
}

function RequirementsEditor({ compId, positions, onSaved, readOnly }: { compId: number; positions: any[]; onSaved: () => void; readOnly: boolean }) {
  const meta = useApi<any>('/api/meta');
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => setRows(positions.map((p) => ({ ...p, fee: centsToInput(p.fee_cents) }))), [positions]);
  const grades = (meta.data?.grades ?? []).filter((g: any) => g.key !== 'emeritus');
  const all = ['REF', 'AR1', 'AR2', '4TH', 'RO', 'VAR', 'AVAR', 'MENTOR', 'ASSESSOR'];
  return (
    <Card><CardHeader title="Required positions, certification minimums & fees" subtitle="Configurable per competition. Officials below the minimum generate a warning; safeguarding requirements are hard restrictions."
      actions={!readOnly && <Button size="sm" variant="primary" icon={LuSave} onClick={async () => {
        const bad = rows.find((r) => toCents(r.fee) == null);
        if (bad) { toast.error(`Invalid fee for ${bad.position}`); return; }
        try { await put(`/api/competitions/${compId}/positions`, { positions: rows.map((r) => ({ position: r.position, required: !!r.required, min_grade_rank: Number(r.min_grade_rank), fee_cents: toCents(r.fee) })) }); toast.success('Requirements saved', 'Fees on future unassigned positions were updated.'); onSaved(); } catch (e: any) { toast.error(e); }
      }}>Save</Button>} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="table-head"><tr>{['Position', 'Required', 'Minimum classification', 'Match fee', ''].map((h) => <th key={h} className="border-b border-line px-4 py-2 dark:border-white/8">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.position} className="border-b border-line/60 dark:border-white/5">
                <td className="px-4 py-2"><PositionTag p={r.position} /></td>
                <td className="px-4 py-2"><Checkbox disabled={readOnly || r.position === 'REF'} checked={!!r.required} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, required: v } : x)))} /></td>
                <td className="px-4 py-2"><Select disabled={readOnly} value={r.min_grade_rank} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, min_grade_rank: e.target.value } : x)))} className="w-64">{grades.map((g: any) => <option key={g.key} value={g.rank}>{g.name}</option>)}</Select></td>
                <td className="px-4 py-2"><div className="relative w-32"><span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400">$</span><Input disabled={readOnly} className="pl-6 tabular" inputMode="decimal" value={r.fee} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, fee: e.target.value } : x)))} /></div></td>
                <td className="px-4 py-2 text-right">{!readOnly && r.position !== 'REF' && <button aria-label="Remove position" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600"><LuTrash2 className="size-4" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3 dark:border-white/8">{all.filter((p) => !rows.some((r) => r.position === p)).map((p) => <Button key={p} size="sm" variant="ghost" icon={LuPlus} onClick={() => setRows([...rows, { position: p, required: false, min_grade_rank: 1, fee: '0.00' }])}>{p}</Button>)}</div>}
    </Card>
  );
}

export function CompetitionDetailPage({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const meta = useApi<any>('/api/meta');
  const { data, error, loading, reload } = useApi<any>(`/api/competitions/${id}`, { live: ['competitions', 'games'] });
  const [tab, setTab] = useQueryState('tab', 'overview');
  const [edit, setEdit] = useState(false);
  const [div, setDiv] = useState({ name: '', age_group: '', gender: 'Boys' });
  const [addTeams, setAddTeams] = useState<any[]>([]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96" />;
  const c = data.competition;
  const manage = can('competitions.manage');
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Competitions', to: '/competitions' }, { label: c.short_name }]} title={<span className="flex items-center gap-3"><CompIcon c={c} size={44} />{c.name}</span>}
        badge={<><StatusBadge status={c.status} />{c.is_simulated && <Badge>Simulated</Badge>}</>} subtitle={`${c.category} · ${humanize(c.level)} · ${c.season ?? 'No season'}`}
        actions={<>{manage && <Button icon={LuPencil} onClick={() => setEdit(true)}>Edit</Button>}<Link to={`/games?competition_id=${c.id}&when=upcoming`}><Button icon={LuCalendarDays}>Games</Button></Link>{can('assignments.manage') && <Link to={`/assignments?tab=auto`}><Button icon={LuSparkles}>Auto-assign</Button></Link>}</>} />
      {c.is_simulated && <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-white/5 dark:text-slate-300">{SIMULATED_NOTE}</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatTile label="Total games" value={num(data.stats.total)} /><StatTile label="Upcoming" value={num(data.stats.upcoming)} tone="purple" /><StatTile label="Completed" value={num(data.stats.completed)} tone="green" />
        <StatTile label="Teams" value={num(data.teams.length)} tone="teal" />{data.costs && <StatTile label="Officiating cost" value={money(data.costs.total_cents, { compact: true })} tone="orange" sub={`${money(data.costs.paid_cents, { compact: true })} paid`} />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'requirements', label: 'Positions & fees' }, { key: 'divisions', label: 'Divisions', count: data.divisions.length }, { key: 'teams', label: 'Teams', count: data.teams.length }, { key: 'games', label: 'Upcoming games' }]} />
      {tab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card><CardHeader title="Competition details" /><div className="p-5"><KeyValue items={[['Administrator', c.admin_name ?? '—'], ['Assignor', c.assignor_name ?? '—'], ['Match length', `${c.default_duration_min} min + ${c.default_halftime_min} min half`], ['Minimum referee age', c.min_referee_age || 'None'],
            ['Background screening', c.requires_background ? 'Required' : 'Not required'], ['Safeguarding training', c.requires_safeguarding ? 'Required' : 'Not required'], ['Fitness test', c.requires_fitness ? 'Expected' : 'Not required'], ['Tournaments', data.tournaments.length]]} />
            {c.match_rules && <div className="mt-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Match rules</p><p className="mt-1 text-sm">{c.match_rules}</p></div>}
            {c.scheduling_rules && <div className="mt-3"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Scheduling rules</p><p className="mt-1 text-sm">{c.scheduling_rules}</p></div>}</div></Card>
          <Card><CardHeader title="Tournaments" />{data.tournaments.length === 0 ? <EmptyState title="No tournaments" /> : <ul className="divide-y divide-line dark:divide-white/5">{data.tournaments.map((t: any) => <li key={t.id}><Link to={`/tournaments/${t.id}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3"><span className="text-sm font-medium">{t.name}</span><span className="flex items-center gap-2 text-xs text-slate-500">{fYmd(t.start_date)}<StatusBadge status={t.status} /></span></Link></li>)}</ul>}</Card>
        </div>
      )}
      {tab === 'requirements' && <RequirementsEditor compId={c.id} positions={data.positions} onSaved={reload} readOnly={!manage} />}
      {tab === 'divisions' && (
        <Card><CardHeader title="Age divisions" />
          <DataTable rows={data.divisions} columns={[{ key: 'name', header: 'Division' }, { key: 'age_group', header: 'Age group' }, { key: 'gender', header: 'Gender' }, { key: 'games', header: 'Games', className: 'tabular' },
            ...(manage ? [{ key: 'x', header: '', render: (d: any) => <button aria-label="Delete division" className="text-slate-400 hover:text-red-600" onClick={async () => { try { await del(`/api/divisions/${d.id}`); reload(); } catch (e: any) { toast.error(e); } }}><LuTrash2 className="size-4" /></button> }] : [])]} />
          {manage && <div className="flex flex-wrap gap-2 border-t border-line p-4 dark:border-white/8"><Input className="!w-48" placeholder="Division name" value={div.name} onChange={(e) => setDiv({ ...div, name: e.target.value })} /><Select className="w-40" value={div.age_group} onChange={(e) => setDiv({ ...div, age_group: e.target.value })}><option value="">Age group</option>{(meta.data?.ageGroups ?? []).map((a: string) => <option key={a}>{a}</option>)}</Select><Select className="w-32" value={div.gender} onChange={(e) => setDiv({ ...div, gender: e.target.value })}>{['Boys', 'Girls', 'Men', 'Women', 'Coed'].map((g) => <option key={g}>{g}</option>)}</Select><Button icon={LuPlus} disabled={!div.name || !div.age_group} onClick={async () => { try { await post(`/api/competitions/${c.id}/divisions`, div); setDiv({ name: '', age_group: '', gender: 'Boys' }); reload(); } catch (e: any) { toast.error(e); } }}>Add division</Button></div>}
        </Card>
      )}
      {tab === 'teams' && (
        <Card><CardHeader title="Participating teams" />
          <DataTable rows={data.teams} columns={[{ key: 'name', header: 'Team' }, { key: 'club_name', header: 'Club' }, { key: 'age_group', header: 'Age' }, { key: 'gender', header: 'Gender' }, { key: 'city', header: 'City' },
            ...(manage ? [{ key: 'x', header: '', render: (t: any) => <button aria-label="Remove team" className="text-slate-400 hover:text-red-600" onClick={async () => { await post(`/api/competitions/${c.id}/teams`, { team_ids: [t.id], remove: true }); reload(); }}><LuTrash2 className="size-4" /></button> }] : [])]} />
          {manage && <div className="border-t border-line p-4 dark:border-white/8"><div className="flex flex-wrap gap-2"><SearchSelect className="min-w-[260px] flex-1" placeholder="Add a team…" options={(meta.data?.teams ?? []).filter((t: any) => !data.teams.some((x: any) => x.id === t.id)).map((t: any) => ({ value: t.id, label: t.name, sub: t.club_name }))} value={null} onChange={async (v) => { if (v) { await post(`/api/competitions/${c.id}/teams`, { team_ids: [v] }); reload(); } }} /></div></div>}
        </Card>
      )}
      {tab === 'games' && <Card><CardHeader title="Next 15 games" actions={<Link to={`/games?competition_id=${c.id}`} className="link text-sm">All games</Link>} /><div className="divide-y divide-line dark:divide-white/5">{data.upcoming.length === 0 ? <EmptyState title="No upcoming games" /> : data.upcoming.map((g: any) => <GameLine key={g.id} g={g} right={<div className="w-24"><ProgressBar value={g.positions ? (g.filled / g.positions) * 100 : 0} showLabel /></div>} />)}</div></Card>}
      <CompetitionForm open={edit} onClose={() => setEdit(false)} comp={c} onSaved={reload} />
    </div>
  );
}

// ---------------- Tournaments ----------------
function TournamentForm({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (id: number) => void }) {
  const meta = useApi<any>(open ? '/api/meta' : null);
  const toast = useToast();
  const [f, setF] = useState<any>({ format: 'Group + Knockout', bonus: '0', age_divisions: '' });
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  return (
    <Modal open={open} onClose={onClose} title="Create tournament" icon={LuTrophy} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
      const stages: Record<string, any[]> = {
        'Group + Knockout': [{ name: 'Group Stage', stage: 'group' }, { name: 'Quarterfinals', stage: 'quarterfinal' }, { name: 'Semifinals', stage: 'semifinal' }, { name: 'Consolation', stage: 'consolation' }, { name: 'Final', stage: 'final' }],
        'Round Robin': [{ name: 'Round Robin', stage: 'round_robin' }, { name: 'Final', stage: 'final' }], Knockout: [{ name: 'Round of 16', stage: 'knockout' }, { name: 'Quarterfinals', stage: 'quarterfinal' }, { name: 'Semifinals', stage: 'semifinal' }, { name: 'Final', stage: 'final' }],
        Showcase: [{ name: 'Showcase Day 1', stage: 'showcase' }, { name: 'Showcase Day 2', stage: 'showcase' }],
      };
      try { const r = await post('/api/tournaments', { name: f.name, competition_id: f.competition_id ? Number(f.competition_id) : null, format: f.format, start_date: f.start_date, end_date: f.end_date, director_name: f.director_name || null, description: f.description || null, bonus_cents: toCents(f.bonus || '0') ?? 0, age_divisions: String(f.age_divisions).split(',').map((s) => s.trim()).filter(Boolean), rounds: stages[f.format] }); toast.success('Tournament created'); onSaved(r.id); } catch (e: any) { toast.error(e); }
    }}>Create</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2"><Input value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Competition"><SearchSelect options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name, color: c.color }))} value={f.competition_id} onChange={(v) => set('competition_id', v)} /></Field>
        <Field label="Format"><Select value={f.format} onChange={(e) => set('format', e.target.value)}>{['Group + Knockout', 'Round Robin', 'Knockout', 'Showcase'].map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Start date" required><Input type="date" value={f.start_date ?? ''} onChange={(e) => set('start_date', e.target.value)} /></Field>
        <Field label="End date" required><Input type="date" value={f.end_date ?? ''} onChange={(e) => set('end_date', e.target.value)} /></Field>
        <Field label="Tournament director"><Input value={f.director_name ?? ''} onChange={(e) => set('director_name', e.target.value)} /></Field>
        <Field label="Per-assignment bonus ($)"><Input inputMode="decimal" value={f.bonus} onChange={(e) => set('bonus', e.target.value)} /></Field>
        <Field label="Age divisions (comma separated)" className="sm:col-span-2"><Input value={f.age_divisions} onChange={(e) => set('age_divisions', e.target.value)} placeholder="U15, U16, U17" /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function TournamentsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useApi<any>('/api/tournaments', { live: ['tournaments', 'games'] });
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader title="Tournaments" subtitle="Group stages, knockouts, showcases and championship appointments." actions={can('tournaments.manage') && <Button variant="primary" icon={LuPlus} onClick={() => setOpen(true)}>New tournament</Button>} />
      {error && <ErrorState error={error} onRetry={reload} />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loading && !data && [1, 2, 3].map((i) => <Skeleton key={i} className="h-48" />)}
        {data?.map((t: any) => (
          <Link key={t.id} to={`/tournaments/${t.id}`} className="card group block overflow-hidden transition hover:-translate-y-0.5 hover:shadow-pop">
            <div className="h-1.5" style={{ background: t.color ?? '#7c3aed' }} />
            <div className="p-5">
              <div className="flex items-start justify-between gap-2"><p className="font-display font-semibold group-hover:text-brand-700">{t.name}</p><StatusBadge status={t.status} /></div>
              <p className="mt-1 text-xs text-slate-500">{fYmd(t.start_date, { month: 'short', day: 'numeric' })} – {fYmd(t.end_date)} · {t.format} · {t.competition}</p>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs"><div><p className="font-display text-lg font-semibold tabular">{t.games}</p><p className="text-slate-500">Games</p></div><div><p className="font-display text-lg font-semibold tabular">{t.completed}</p><p className="text-slate-500">Completed</p></div><div><p className="font-display text-lg font-semibold tabular">{t.venues}</p><p className="text-slate-500">Venues</p></div></div>
              <div className="mt-4"><div className="mb-1 flex justify-between text-xs text-slate-500"><span>Crew coverage</span><span className="tabular">{t.coverage_pct ?? '—'}%</span></div><ProgressBar value={t.coverage_pct} /></div>
            </div>
          </Link>
        ))}
      </div>
      <TournamentForm open={open} onClose={() => setOpen(false)} onSaved={(id) => navigate(`/tournaments/${id}`)} />
    </div>
  );
}

export function TournamentDetailPage({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi<any>(`/api/tournaments/${id}`, { live: ['assignments', 'games', 'announcements'] });
  const [ann, setAnn] = useState(false);
  const [a, setA] = useState({ title: '', body: '', priority: 'normal' });
  const [round, setRound] = useState({ name: '', stage: 'group' });
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96" />;
  const t = data.tournament, s = data.stats;
  const byRound = data.rounds.map((r: any) => ({ ...r, games: data.games.filter((g: any) => g.round_id === r.id) }));
  const unrounded = data.games.filter((g: any) => !g.round_id);
  const auto = async () => {
    const prev = await post('/api/autoassign/preview', { scope: 'tournament', id: t.id, vacantOnly: true });
    const { ok } = await confirm({ title: `Auto-assign ${t.name}?`, body: `${prev.proposals.length} of ${prev.openSlots} open positions can be filled with conflict-free officials (${prev.unfilled.length} remain). Results are drafts until you publish.`, confirmLabel: `Create ${prev.proposals.length} drafts` });
    if (!ok || !prev.proposals.length) return;
    const r = await post('/api/autoassign/apply', { scope: 'tournament', id: t.id, vacantOnly: true, proposals: prev.proposals.map((p: any) => ({ game_id: p.game_id, position: p.position, official_id: p.official_id })) });
    toast.success(`${r.applied} drafts created`); reload();
  };
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Tournaments', to: '/tournaments' }, { label: t.name }]} title={t.name} badge={<><StatusBadge status={t.status} />{t.is_simulated && <Badge>Simulated</Badge>}</>}
        subtitle={`${fYmd(t.start_date, { weekday: 'short', month: 'short', day: 'numeric' })} – ${fYmd(t.end_date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · ${t.format}${t.director_name ? ` · Director: ${t.director_name}` : ''}`}
        actions={<>
          <Link to={`/games?tournament_id=${t.id}&when=`}><Button icon={LuCalendarDays}>All games</Button></Link>
          {can('assignments.manage') && <Button icon={LuSparkles} onClick={auto}>Auto-assign tournament</Button>}
          {can('assignments.publish') && <Button icon={LuMegaphone} onClick={async () => { const r = await post('/api/assignments/publish', { game_ids: data.games.map((g: any) => g.id) }); toast.success(`Published ${r.published} assignments`); reload(); }}>Publish crews</Button>}
          {can('announcements.manage') && <Button variant="primary" icon={LuMegaphone} onClick={() => setAnn(true)}>Announcement</Button>}
        </>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <StatTile label="Total games" value={s.total} /><StatTile label="Completed" value={s.completed} tone="green" /><StatTile label="Upcoming" value={s.upcoming} tone="purple" /><StatTile label="Fully assigned" value={s.fully_assigned} tone="teal" />
        <StatTile label="Unassigned positions" value={s.unassigned_positions} tone="red" /><StatTile label="Assigned referees" value={s.assigned_referees} tone="blue" /><StatTile label="Available referees" value={s.available_referees} tone="green" sub="During tournament dates" />
        {data.cost && <StatTile label="Officiating cost" value={money(data.cost.crew_cents, { compact: true })} tone="orange" sub={`${money(t.bonus_cents)} bonus / assignment`} />}
      </div>
      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {[...byRound, ...(unrounded.length ? [{ id: 0, name: 'Other games', stage: 'group', games: unrounded }] : [])].map((r: any) => (
            <Card key={r.id}>
              <CardHeader title={<span className="flex items-center gap-2">{r.name}<Badge tone={['final', 'semifinal'].includes(r.stage) ? 'purple' : 'gray'}>{humanize(r.stage)}</Badge></span>} subtitle={`${r.games.length} games`} />
              {r.games.length === 0 ? <p className="px-5 py-3 text-sm text-slate-500">No games scheduled in this round.</p> : (
                <ul className="divide-y divide-line dark:divide-white/5">{r.games.map((g: any) => (
                  <li key={g.id} className="grid gap-2 px-5 py-2.5 md:grid-cols-[110px_1fr_auto] md:items-center">
                    <span className="text-xs tabular text-slate-500">{fDay(g.starts_at)}<br />{fTime(g.starts_at)}</span>
                    <div className="min-w-0"><Link to={`/games/${g.id}`} className="font-medium hover:text-brand-700">{g.home_team} vs {g.away_team}</Link>{g.home_score != null && g.status === 'Completed' && <span className="ml-2 font-semibold tabular">{g.home_score}–{g.away_score}</span>}<p className="text-xs text-slate-500">{g.venue}{g.field ? ` · ${g.field}` : ''}</p></div>
                    <div className="flex flex-wrap items-center gap-2"><CrewDots crew={g.crew} />{g.appointment_id && <Link to={`/appointments/${g.id}`}><Badge tone="purple" icon={LuTrophy}>Appointment</Badge></Link>}</div>
                  </li>
                ))}</ul>
              )}
            </Card>
          ))}
          {can('tournaments.manage') && <Card className="flex flex-wrap items-end gap-2 p-4"><Field label="New round"><Input value={round.name} onChange={(e) => setRound({ ...round, name: e.target.value })} placeholder="e.g. Third Place" /></Field><Field label="Stage"><Select value={round.stage} onChange={(e) => setRound({ ...round, stage: e.target.value })}>{['group', 'round_robin', 'knockout', 'quarterfinal', 'semifinal', 'final', 'consolation', 'showcase'].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</Select></Field><Button icon={LuPlus} disabled={!round.name} onClick={async () => { await post(`/api/tournaments/${t.id}/rounds`, round); setRound({ name: '', stage: 'group' }); reload(); }}>Add round</Button></Card>}
        </div>
        <div className="space-y-4">
          <Card><CardHeader title="Championship appointments" icon={LuTrophy} subtitle="Open a playoff game to publish its appointment" />
            {data.appointments.length === 0 ? <EmptyState title="No appointments published" /> : <ul className="divide-y divide-line dark:divide-white/5">{data.appointments.map((ap: any) => <li key={ap.id}><Link to={`/appointments/${ap.game_id}`} className="block px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-white/3"><p className="text-sm font-medium">{ap.title}</p><p className="text-xs text-slate-500">{fDateTime(ap.starts_at)} · published {fDate(ap.published_at)}</p></Link></li>)}</ul>}
          </Card>
          <Card><CardHeader title="Tournament announcements" icon={LuMegaphone} />
            {data.announcements.length === 0 ? <EmptyState title="No announcements yet" /> : <ul className="divide-y divide-line dark:divide-white/5">{data.announcements.map((x: any) => <li key={x.id} className="px-5 py-3"><p className="flex items-center gap-2 text-sm font-semibold">{x.title}{x.priority !== 'normal' && <Badge tone={x.priority === 'urgent' ? 'red' : 'orange'}>{x.priority}</Badge>}</p><p className="mt-0.5 line-clamp-3 text-xs text-slate-500">{x.body}</p><p className="mt-1 text-[11px] text-slate-400">{x.author} · {fDateTime(x.published_at)}</p></li>)}</ul>}
          </Card>
          {t.description && <Card className="p-5 text-sm text-slate-600 dark:text-slate-300">{t.description}</Card>}
        </div>
      </div>
      <Modal open={ann} onClose={() => setAnn(false)} title="Publish tournament announcement" icon={LuMegaphone} footer={<><Button onClick={() => setAnn(false)}>Cancel</Button><Button variant="primary" disabled={a.title.length < 3 || a.body.length < 3} onClick={async () => {
        try { const r = await post('/api/announcements', { ...a, audience: 'tournament', tournament_id: t.id, notify: true }); toast.success('Announcement published', `${r.notified} tournament officials notified.`); setAnn(false); setA({ title: '', body: '', priority: 'normal' }); reload(); } catch (e: any) { toast.error(e); }
      }}>Publish</Button></>}>
        <div className="space-y-3"><Field label="Title"><Input value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} /></Field><Field label="Message"><Textarea rows={6} value={a.body} onChange={(e) => setA({ ...a, body: e.target.value })} /></Field><Field label="Priority"><Select value={a.priority} onChange={(e) => setA({ ...a, priority: e.target.value })}><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent (also SMS where enabled)</option></Select></Field></div>
      </Modal>
    </div>
  );
}

export function AppointmentSheetPage({ gameId }: { gameId: string }) {
  const { data, error, loading, reload } = useApi<any>(`/api/appointments/${gameId}`);
  const [org, setOrg] = useState<any>(null);
  useEffect(() => { fetch('/api/auth/me').then((r) => r.json()).then((m) => setOrg(m.org)); }, []);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-96" />;
  const { appointment: ap, game: g, crew } = data;
  return (
    <div>
      <div className="no-print mb-4 flex justify-between"><Link to={`/games/${gameId}`} className="link text-sm">← Back to game</Link><Button variant="primary" icon={LuPrinter} onClick={() => window.print()}>Print / Save as PDF</Button></div>
      <div className="print-area mx-auto max-w-3xl overflow-hidden rounded-2xl border border-line bg-white shadow-pop dark:border-white/10 dark:bg-white dark:text-slate-900">
        <div className="relative overflow-hidden bg-navy-900 px-10 py-8 text-white">
          <div className="absolute -right-16 -top-16 size-64 rounded-full bg-violet-600/40 blur-3xl" />
          <div className="relative flex items-center justify-between"><div className="flex items-center gap-3"><img src="/logo.svg" alt="" className="size-10" /><div><p className="font-display text-lg font-semibold">{org?.name ?? 'RefereeHQ'}</p><p className="text-xs uppercase tracking-[0.2em] text-navy-200">Official Referee Appointment</p></div></div><LuTrophy className="size-10 text-violet-300" /></div>
          <h1 className="relative mt-6 font-display text-3xl font-semibold tracking-tight">{ap.title}</h1>
          <p className="relative mt-1 text-navy-200">{g.competition}{g.tournament ? ` · ${g.tournament.replace(' (Simulated)', '')}` : ''}{g.round ? ` · ${g.round}` : ''}</p>
        </div>
        <div className="px-10 py-8">
          <div className="grid gap-6 sm:grid-cols-2">
            <div><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Match</p><p className="mt-1 font-display text-xl font-semibold">{g.home_team}<span className="mx-2 font-normal text-slate-400">vs</span>{g.away_team}</p><p className="text-sm text-slate-500">{g.age_group} {g.gender} · Game {g.game_number}</p></div>
            <div><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Kickoff</p><p className="mt-1 font-display text-xl font-semibold">{fFull(g.starts_at)}</p><p className="text-sm text-slate-500">{fTime(g.starts_at)} (Arizona time)</p></div>
            <div className="sm:col-span-2"><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Venue</p><p className="mt-1 font-semibold">{g.venue}{g.field ? ` — ${g.field}` : ''}</p><p className="text-sm text-slate-500">{g.address}, {g.city}, {g.state}</p></div>
          </div>
          <table className="mt-8 w-full text-sm">
            <thead><tr className="border-b-2 border-slate-900 text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="py-2">Position</th><th className="py-2">Official</th><th className="py-2">Classification</th><th className="py-2">State association</th></tr></thead>
            <tbody>{crew.map((c: any) => <tr key={c.position} className="border-b border-slate-200"><td className="py-3 font-mono font-bold">{c.position}</td><td className="py-3 font-semibold">{c.name}</td><td className="py-3">{c.classification ?? '—'}</td><td className="py-3">{c.association_state ?? '—'}</td></tr>)}</tbody>
          </table>
          {ap.notes && <p className="mt-6 rounded-lg bg-slate-50 p-4 text-sm">{ap.notes}</p>}
          <div className="mt-10 flex items-end justify-between text-xs text-slate-500"><div><p>Published {fFull(ap.published_at)}</p><p>by {ap.published_by_name}</p></div>{g.is_simulated && <p className="max-w-xs text-right">Simulated competition record for demonstration. Not an official appointment of any governing body.</p>}</div>
        </div>
      </div>
    </div>
  );
}

// ---------------- Teams ----------------
export function TeamsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const meta = useApi<any>('/api/meta');
  const [q, setQ] = useQueryState('q', '');
  const [age, setAge] = useQueryState('age_group', '');
  const [gender, setGender] = useQueryState('gender', '');
  const [club, setClub] = useQueryState('club', '');
  const [comp, setComp] = useQueryState('competition_id', '');
  const [page, setPage] = useQueryState('page', '1');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const { data, loading, error, reload } = useApi<any>(`/api/teams${qs({ q, age_group: age, gender, club, competition_id: comp, page, sort, dir })}`, { keepPrevious: true, live: ['teams'] });
  const [form, setForm] = useState<any>(null);
  const save = async () => {
    const body = { name: form.name, club_name: form.club_name, age_group: form.age_group, gender: form.gender, city: form.city || null, state: form.state || 'AZ', coach_name: form.coach_name || null, contact_email: form.contact_email || '', color: form.color || '#334155', status: form.status || 'active' };
    try { if (form.id) await patch(`/api/teams/${form.id}`, body); else await post('/api/teams', body); toast.success('Team saved'); setForm(null); reload(); } catch (e: any) { toast.error(e); }
  };
  return (
    <div>
      <PageHeader title="Teams" subtitle="Clubs and teams participating in your competitions." actions={can('teams.manage') && <Button variant="primary" icon={LuPlus} onClick={() => setForm({ gender: 'Boys', age_group: 'U14', state: 'AZ' })}>New team</Button>} />
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Search teams or clubs…" className="flex-1" />
          <Select className="w-36" value={age} onChange={(e) => setAge(e.target.value)} aria-label="Age group"><option value="">All ages</option>{(meta.data?.ageGroups ?? []).map((a: string) => <option key={a}>{a}</option>)}</Select>
          <Select className="w-32" value={gender} onChange={(e) => setGender(e.target.value)} aria-label="Gender"><option value="">All genders</option>{['Boys', 'Girls', 'Men', 'Women', 'Coed'].map((g) => <option key={g}>{g}</option>)}</Select>
          <SearchSelect className="w-52" placeholder="All clubs" options={(data?.clubs ?? []).map((c: any) => ({ value: c.club_name, label: c.club_name, sub: `${c.n} teams` }))} value={club} onChange={(v) => setClub(v ?? '')} />
          <SearchSelect className="w-52" placeholder="All competitions" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />
        </FilterBar>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir(''); } }} columns={[
          { key: 'name', header: 'Team', sortable: true, render: (t: any) => <span className="flex items-center gap-2 font-medium"><span className="size-3 rounded-sm" style={{ background: t.color }} />{t.name}{t.status === 'inactive' && <Badge>Inactive</Badge>}</span> },
          { key: 'club_name', header: 'Club', sortable: true }, { key: 'age_group', header: 'Age', sortable: true }, { key: 'gender', header: 'Gender', sortable: true }, { key: 'city', header: 'City', sortable: true },
          { key: 'competitions', header: 'Competitions', render: (t: any) => <span className="text-xs text-slate-500">{t.competitions ?? '—'}</span> }, { key: 'games', header: 'Games', sortable: true, className: 'tabular' },
          ...(can('teams.manage') ? [{ key: 'a', header: '', render: (t: any) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setForm(t)}>Edit</Button><Button size="sm" variant="ghost" icon={LuTrash2} className="text-red-600" onClick={async () => { const { ok } = await confirm({ title: `Remove ${t.name}?`, body: 'Teams with games are deactivated instead of deleted.', tone: 'danger' }); if (ok) { const r = await del(`/api/teams/${t.id}`); toast.success(r.deactivated ? 'Team deactivated (has games)' : 'Team deleted'); reload(); } }} /></div> }] : []),
        ]} />
        {data && <Pagination page={Number(page)} pageSize={25} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit team' : 'New team'} footer={<><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
        {form && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Team name" required className="sm:col-span-2"><Input value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Club" required><Input value={form.club_name ?? ''} onChange={(e) => setForm({ ...form, club_name: e.target.value })} /></Field>
          <Field label="Coach"><Input value={form.coach_name ?? ''} onChange={(e) => setForm({ ...form, coach_name: e.target.value })} /></Field>
          <Field label="Age group"><Select value={form.age_group} onChange={(e) => setForm({ ...form, age_group: e.target.value })}>{(meta.data?.ageGroups ?? []).map((a: string) => <option key={a}>{a}</option>)}</Select></Field>
          <Field label="Gender"><Select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>{['Boys', 'Girls', 'Men', 'Women', 'Coed'].map((g) => <option key={g}>{g}</option>)}</Select></Field>
          <Field label="City"><Input value={form.city ?? ''} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
          <Field label="Team contact email"><Input type="email" value={form.contact_email ?? ''} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} /></Field>
          <Field label="Color"><Input type="color" className="!h-10 !p-1" value={form.color ?? '#334155'} onChange={(e) => setForm({ ...form, color: e.target.value })} /></Field>
          {form.id && <Field label="Status"><Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>}
        </div>}
      </Modal>
    </div>
  );
}

// ---------------- Venues ----------------
function VenueForm({ venue, onClose, onSaved }: { venue: any; onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState<any>({});
  useEffect(() => { if (venue) setF({ state: 'AZ', fieldsCount: 2, ...venue }); }, [venue]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  return (
    <Modal open={!!venue} onClose={onClose} size="lg" title={venue?.id ? `Edit ${venue.name}` : 'New venue'} icon={LuMapPin} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
      const body: any = { name: f.name, address: f.address, city: f.city, state: f.state, postal_code: f.postal_code || null, lat: f.lat !== '' && f.lat != null ? Number(f.lat) : null, lng: f.lng !== '' && f.lng != null ? Number(f.lng) : null, parking_info: f.parking_info || null, checkin_location: f.checkin_location || null, facilities: f.facilities || null, instructions: f.instructions || null, contact_name: f.contact_name || null, contact_phone: f.contact_phone || null, contact_email: f.contact_email || '' };
      if (!venue.id) body.fields = Array.from({ length: Math.max(1, Number(f.fieldsCount) || 1) }, (_, i) => ({ name: `Field ${i + 1}`, number: String(i + 1), surface: 'Natural Grass', has_lights: false }));
      try { const r = venue.id ? await patch(`/api/venues/${venue.id}`, body) : await post('/api/venues', body); toast.success('Venue saved'); onSaved(venue.id ?? r.id); } catch (e: any) { toast.error(e); }
    }}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Venue name" required className="sm:col-span-2"><Input value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Street address" required className="sm:col-span-2"><Input value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} /></Field>
        <Field label="City" required><Input value={f.city ?? ''} onChange={(e) => set('city', e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="State" required><Input maxLength={2} value={f.state ?? ''} onChange={(e) => set('state', e.target.value.toUpperCase())} /></Field><Field label="Postal code"><Input value={f.postal_code ?? ''} onChange={(e) => set('postal_code', e.target.value)} /></Field></div>
        <Field label="Latitude" hint="Used for distance estimates"><Input type="number" step="0.0001" value={f.lat ?? ''} onChange={(e) => set('lat', e.target.value)} /></Field>
        <Field label="Longitude"><Input type="number" step="0.0001" value={f.lng ?? ''} onChange={(e) => set('lng', e.target.value)} /></Field>
        {!venue?.id && <Field label="Number of fields"><Input type="number" min={1} max={30} value={f.fieldsCount} onChange={(e) => set('fieldsCount', e.target.value)} /></Field>}
        <Field label="Referee check-in location"><Input value={f.checkin_location ?? ''} onChange={(e) => set('checkin_location', e.target.value)} /></Field>
        <Field label="Parking" className="sm:col-span-2"><Textarea value={f.parking_info ?? ''} onChange={(e) => set('parking_info', e.target.value)} /></Field>
        <Field label="Referee facilities" className="sm:col-span-2"><Input value={f.facilities ?? ''} onChange={(e) => set('facilities', e.target.value)} /></Field>
        <Field label="Venue instructions" className="sm:col-span-2"><Textarea value={f.instructions ?? ''} onChange={(e) => set('instructions', e.target.value)} /></Field>
        <Field label="Site contact"><Input value={f.contact_name ?? ''} onChange={(e) => set('contact_name', e.target.value)} /></Field>
        <Field label="Contact phone"><Input value={f.contact_phone ?? ''} onChange={(e) => set('contact_phone', e.target.value)} /></Field>
        <Field label="Contact email" className="sm:col-span-2"><Input type="email" value={f.contact_email ?? ''} onChange={(e) => set('contact_email', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function VenuesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useQueryState('q', '');
  const [city, setCity] = useQueryState('city', '');
  const [page, setPage] = useQueryState('page', '1');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const { data, loading, error, reload } = useApi<any>(`/api/venues${qs({ q, city, page, sort, dir })}`, { keepPrevious: true, live: ['venues'] });
  const [form, setForm] = useState<any>(null);
  return (
    <div>
      <PageHeader title="Venues & fields" subtitle="Arizona is the primary demonstration region — Gilbert, Mesa, Chandler, Tempe, Phoenix, Scottsdale and more." actions={can('venues.manage') && <Button variant="primary" icon={LuPlus} onClick={() => setForm({})}>New venue</Button>} />
      <Card>
        <FilterBar><SearchInput value={q} onChange={setQ} placeholder="Search venues…" className="flex-1" /><Select className="w-48" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City"><option value="">All cities</option>{(data?.cities ?? []).map((c: any) => <option key={c.city} value={c.city}>{c.city} ({c.n})</option>)}</Select></FilterBar>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} onRowClick={(v: any) => navigate(`/venues/${v.id}`)} sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir(''); } }} columns={[
          { key: 'name', header: 'Venue', sortable: true, render: (v: any) => <div><p className="font-medium">{v.name}{v.status === 'inactive' && <Badge className="ml-2">Inactive</Badge>}</p><p className="text-xs text-slate-500">{v.address}</p></div> },
          { key: 'city', header: 'City', sortable: true, render: (v: any) => `${v.city}, ${v.state}` }, { key: 'fields', header: 'Fields', sortable: true, className: 'tabular' },
          { key: 'upcoming', header: 'Upcoming games', sortable: true, className: 'tabular' }, { key: 'competitions', header: 'Active competitions', render: (v: any) => <span className="text-xs text-slate-500">{v.competitions ?? '—'}</span> },
        ]} />
        {data && <Pagination page={Number(page)} pageSize={25} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <VenueForm venue={form} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); navigate(`/venues/${id}`); }} />
    </div>
  );
}

export function VenueDetailPage({ id }: { id: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi<any>(`/api/venues/${id}`, { live: ['venues', 'games'] });
  const [form, setForm] = useState<any>(null);
  const [field, setField] = useState<any>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96" />;
  const v = data.venue;
  const manage = can('venues.manage');
  const osm = v.lat ? `https://www.openstreetmap.org/?mlat=${v.lat}&mlon=${v.lng}#map=16/${v.lat}/${v.lng}` : `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${v.address} ${v.city} ${v.state}`)}`;
  const dir = `https://www.openstreetmap.org/directions?to=${v.lat ?? ''},${v.lng ?? ''}`;
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Venues', to: '/venues' }, { label: v.name }]} title={v.name} badge={<StatusBadge status={v.status} />} subtitle={`${v.address}, ${v.city}, ${v.state} ${v.postal_code ?? ''}`}
        actions={<><a href={osm} target="_blank" rel="noreferrer"><Button icon={LuMapPin}>Map</Button></a><a href={dir} target="_blank" rel="noreferrer"><Button icon={LuNavigation}>Directions</Button></a>{manage && <Button icon={LuPencil} onClick={() => setForm(v)}>Edit</Button>}
          {manage && <Button variant="ghost" className="text-red-600" icon={LuTrash2} onClick={async () => { const { ok } = await confirm({ title: 'Remove venue?', body: 'Venues with games are deactivated instead of deleted.', tone: 'danger' }); if (ok) { const r = await del(`/api/venues/${v.id}`); toast.success(r.deactivated ? 'Venue deactivated' : 'Venue deleted'); navigate('/venues'); } }}>Remove</Button>}</>} />
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          <Card><CardHeader title="Fields" subtitle={`${data.fields.length} fields`} actions={manage && <Button size="sm" icon={LuPlus} onClick={() => setField({ surface: 'Natural Grass', has_lights: false, number: String(data.fields.length + 1), name: `Field ${data.fields.length + 1}` })}>Add field</Button>} />
            <DataTable rows={data.fields} columns={[{ key: 'name', header: 'Field', render: (f: any) => <span className="font-medium">{f.name}</span> }, { key: 'number', header: '#' }, { key: 'surface', header: 'Surface' }, { key: 'size', header: 'Size' },
              { key: 'lights', header: 'Lights', render: (f: any) => f.has_lights ? 'Yes' : 'No' }, { key: 'upcoming', header: 'Upcoming games', className: 'tabular' }, { key: 'status', header: 'Status', render: (f: any) => <StatusBadge status={f.status} /> },
              ...(manage ? [{ key: 'a', header: '', render: (f: any) => <Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setField(f)}>Edit</Button> }] : [])]} />
          </Card>
          <Card><CardHeader title="Upcoming games" />{data.upcoming.length === 0 ? <EmptyState title="No upcoming games" /> : <div className="divide-y divide-line dark:divide-white/5">{data.upcoming.map((g: any) => <GameLine key={g.id} g={g} right={<span className="text-xs tabular text-slate-500">{g.filled}/{g.positions}</span>} />)}</div>}</Card>
        </div>
        <div className="space-y-5">
          <Card><CardHeader title="Referee information" />
            <div className="space-y-3 p-5 text-sm">
              <p className="flex gap-2"><LuDoorOpen className="mt-0.5 size-4 shrink-0 text-slate-400" /><span><b>Check-in:</b> {v.checkin_location ?? '—'}</span></p>
              <p className="flex gap-2"><LuParkingMeter className="mt-0.5 size-4 shrink-0 text-slate-400" /><span><b>Parking:</b> {v.parking_info ?? '—'}</span></p>
              <p className="flex gap-2"><LuUserCheck className="mt-0.5 size-4 shrink-0 text-slate-400" /><span><b>Facilities:</b> {v.facilities ?? '—'}</span></p>
              {v.instructions && <p className="flex gap-2 rounded-lg bg-amber-50 p-2.5 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><LuLightbulb className="mt-0.5 size-4 shrink-0" />{v.instructions}</p>}
              <p className="border-t border-line pt-3 text-slate-500 dark:border-white/8">Site contact: {v.contact_name ?? '—'} {v.contact_phone && `· ${v.contact_phone}`} {v.contact_email && `· ${v.contact_email}`}</p>
            </div>
          </Card>
          <Card><CardHeader title="Active competitions" />{data.competitions.length === 0 ? <EmptyState title="None" /> : <ul className="divide-y divide-line dark:divide-white/5">{data.competitions.map((c: any) => <li key={c.id} className="flex items-center justify-between px-5 py-2"><CompetitionChip name={c.name} color={c.color} /><span className="text-xs tabular text-slate-500">{c.games} games</span></li>)}</ul>}</Card>
          <Card><CardHeader title="Nearby venues" subtitle={data.travelNote} /><ul className="divide-y divide-line dark:divide-white/5">{data.nearby.map((n: any) => <li key={n.id}><Link to={`/venues/${n.id}`} className="flex items-center justify-between px-5 py-2 text-sm hover:bg-slate-50 dark:hover:bg-white/3"><span>{n.name}</span><span className="text-xs tabular text-slate-500">{n.miles} mi · ~{n.est_minutes} min (est.)</span></Link></li>)}</ul></Card>
        </div>
      </div>
      <VenueForm venue={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />
      <Modal open={!!field} onClose={() => setField(null)} title={field?.id ? 'Edit field' : 'Add field'} size="sm" footer={<><Button onClick={() => setField(null)}>Cancel</Button><Button variant="primary" onClick={async () => {
        const body = { name: field.name, number: String(field.number), surface: field.surface, size: field.size || null, has_lights: !!field.has_lights, ...(field.id ? { status: field.status } : {}) };
        try { if (field.id) await patch(`/api/fields/${field.id}`, body); else await post(`/api/venues/${v.id}/fields`, body); toast.success('Field saved'); setField(null); reload(); } catch (e: any) { toast.error(e); }
      }}>Save</Button></>}>
        {field && <div className="grid grid-cols-2 gap-3"><Field label="Name"><Input value={field.name} onChange={(e) => setField({ ...field, name: e.target.value })} /></Field><Field label="Number"><Input value={field.number} onChange={(e) => setField({ ...field, number: e.target.value })} /></Field>
          <Field label="Surface"><Select value={field.surface} onChange={(e) => setField({ ...field, surface: e.target.value })}>{['Natural Grass', 'Artificial Turf', 'Hybrid', 'Indoor'].map((s) => <option key={s}>{s}</option>)}</Select></Field><Field label="Size"><Input value={field.size ?? ''} onChange={(e) => setField({ ...field, size: e.target.value })} placeholder="Full (110x70)" /></Field>
          <div className="col-span-2"><Toggle checked={!!field.has_lights} onChange={(x) => setField({ ...field, has_lights: x })} label="Has lights" /></div>
          {field.id && <Field label="Status"><Select value={field.status} onChange={(e) => setField({ ...field, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>}</div>}
      </Modal>
    </div>
  );
}
