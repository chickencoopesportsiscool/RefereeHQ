import React, { useState } from 'react';
import {
  LuUserPlus, LuDownload, LuShieldCheck, LuMail, LuPhone, LuMapPin, LuCalendarDays, LuPencil, LuKeyRound, LuTrash2, LuBan, LuCircleCheck, LuUserCheck, LuStickyNote,
  LuFileText, LuWallet, LuGraduationCap, LuActivity, LuClipboardList, LuIdCard, LuCalendarCheck, LuHistory, LuPlus, LuX, LuUpload, LuTriangleAlert,
} from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, patch, del, qs, download, fileToBase64 } from '../lib/api';
import { Link, useNavigate, useQueryState } from '../lib/router';
import { cx, fDate, fDateTime, fYmd, money, num, pct, relative, humanize } from '../lib/format';
import {
  Avatar, Badge, Button, Card, CardHeader, Checkbox, CompetitionChip, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, KeyValue, Menu, Modal, MultiSelect, PageHeader, Pagination,
  SearchInput, SearchSelect, Select, Skeleton, StatTile, StatusBadge, Tabs, Textarea, useConfirm, useToast, type Column,
} from '../ui/core';
import { BarChart } from '../ui/charts';
import { PositionTag } from './shared';
import { AvailabilityEditor } from './Availability';

const STATES = ['AZ', 'CA', 'NV', 'CO', 'TX', 'UT', 'NM', 'WA', 'OR', 'FL', 'GA', 'IL'];

function UserFormModal({ open, onClose, user, onSaved }: { open: boolean; onClose: () => void; user?: any; onSaved: () => void }) {
  const meta = useApi<any>(open ? '/api/meta' : null);
  const roles = useApi<any>(open ? '/api/roles' : null);
  const toast = useToast();
  const [f, setF] = useState<any>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);
  React.useEffect(() => { if (open) { setErrors({}); setTemp(null); setF(user ? { ...user, birth_year: user.birth_year ?? '' } : { role: 'referee', status: 'active', state: 'AZ', grade: 'grassroots' }); } }, [open, user]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true); setErrors({});
    const body: any = { first_name: f.first_name, last_name: f.last_name, username: f.username, email: f.email, role: f.role, status: f.status, phone: f.phone || null, city: f.city || null, state: f.state || null, birth_year: f.birth_year ? Number(f.birth_year) : null };
    if (!user) { body.grade = f.role === 'referee' ? f.grade : undefined; body.years_experience = f.years_experience ? Number(f.years_experience) : undefined; if (f.password) body.password = f.password; }
    try {
      if (user) { await patch(`/api/people/${user.id}`, body); toast.success('Account updated'); onSaved(); onClose(); }
      else { const r = await post('/api/people', body); toast.success('Account created'); onSaved(); if (r.temporaryPassword) setTemp(r.temporaryPassword); else onClose(); }
    } catch (e: any) { setErrors(e.details?.fields ?? {}); toast.error(e); } finally { setBusy(false); }
  };
  if (temp) return (
    <Modal open={open} onClose={onClose} title="Account created" size="sm" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <p className="text-sm text-slate-600">Share this temporary password securely. It is shown once and must be changed at first sign-in. A simulated invitation email was queued.</p>
      <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-center font-mono text-lg tracking-wider dark:bg-white/8">{temp}</p>
    </Modal>
  );
  return (
    <Modal open={open} onClose={onClose} size="lg" title={user ? `Edit ${user.first_name} ${user.last_name}` : 'Add person'} icon={LuUserPlus}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>{user ? 'Save' : 'Create account'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First name" required error={errors.first_name}><Input value={f.first_name ?? ''} onChange={(e) => set('first_name', e.target.value)} /></Field>
        <Field label="Last name" required error={errors.last_name}><Input value={f.last_name ?? ''} onChange={(e) => set('last_name', e.target.value)} /></Field>
        <Field label="Username" required error={errors.username}><Input value={f.username ?? ''} onChange={(e) => set('username', e.target.value)} /></Field>
        <Field label="Email" required error={errors.email}><Input type="email" value={f.email ?? ''} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="Role"><Select value={f.role} onChange={(e) => set('role', e.target.value)}>{(roles.data ?? []).map((r: any) => <option key={r.key} value={r.key}>{r.name}</option>)}</Select></Field>
        <Field label="Account status"><Select value={f.status} onChange={(e) => set('status', e.target.value)}>{['active', 'inactive', 'suspended', 'pending'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></Field>
        <Field label="Phone" hint="Hidden automatically for officials under 18"><Input value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Birth year"><Input type="number" value={f.birth_year ?? ''} onChange={(e) => set('birth_year', e.target.value)} /></Field>
        <Field label="City"><Input value={f.city ?? ''} onChange={(e) => set('city', e.target.value)} /></Field>
        <Field label="State"><Select value={f.state ?? ''} onChange={(e) => set('state', e.target.value)}><option value="">—</option>{STATES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
        {!user && f.role === 'referee' && <>
          <Field label="Referee classification"><Select value={f.grade} onChange={(e) => set('grade', e.target.value)}>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select></Field>
          <Field label="Years of experience"><Input type="number" min={0} value={f.years_experience ?? ''} onChange={(e) => set('years_experience', e.target.value)} /></Field>
        </>}
        {!user && <Field label="Initial password" hint="Leave blank to generate a temporary password" className="sm:col-span-2"><Input type="password" autoComplete="new-password" value={f.password ?? ''} onChange={(e) => set('password', e.target.value)} /></Field>}
        {user && f.role !== user.role && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800 sm:col-span-2">Changing a role changes this person's permissions immediately and is recorded in the audit log.</p>}
      </div>
    </Modal>
  );
}

export function PeoplePage() {
  const { can, me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useQueryState('q', '');
  const [role, setRole] = useQueryState('role', '');
  const [status, setStatus] = useQueryState('status', '');
  const [state, setState] = useQueryState('state', '');
  const [page, setPage] = useQueryState('page', '1');
  const [pageSize, setPageSize] = useQueryState('pageSize', '25');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [form, setForm] = useState<{ open: boolean; user?: any }>({ open: false });
  const { data, loading, error, reload } = useApi<any>(`/api/people${qs({ q, role, status, state, page, pageSize, sort, dir })}`, { live: ['people'], keepPrevious: true });
  const manage = can('users.manage');
  const bulk = async (action: string, value?: string) => {
    const { ok, reason } = await confirm({ title: `${humanize(action)} ${sel.size} account(s)?`, reason: 'optional', tone: ['suspend', 'deactivate'].includes(action) ? 'danger' : 'primary' });
    if (!ok) return;
    try { const r = await post('/api/people/bulk', { ids: [...sel], action, value, reason }); toast.success(`${r.affected} account(s) updated`); setSel(new Set()); reload(); } catch (e: any) { toast.error(e); }
  };
  const cols: Column<any>[] = [
    { key: 'name', header: 'Name', sortable: true, render: (u) => <div className="flex items-center gap-2.5"><Avatar name={`${u.first_name} ${u.last_name}`} color={u.avatar_color} /><div><Link to={u.referee_code ? `/referees/${u.id}` : `/referees/${u.id}`} className="font-medium hover:text-brand-700">{u.first_name} {u.last_name}</Link><p className="text-xs text-slate-500">@{u.username}{u.is_minor && ' · under 18'}</p></div></div> },
    { key: 'email', header: 'Email', render: (u) => u.email ? <span className="text-[13px]">{u.email}</span> : <span className="text-xs text-slate-400">{u.is_minor ? 'Protected (minor)' : 'Hidden'}</span> },
    { key: 'role', header: 'Role', sortable: true, render: (u) => <Badge tone={u.role === 'super_admin' ? 'navy' : u.role === 'referee' ? 'gray' : 'blue'}>{u.role_name}</Badge> },
    { key: 'city', header: 'Location', sortable: true, render: (u) => <span className="text-[13px]">{[u.city, u.state].filter(Boolean).join(', ') || '—'}</span> },
    { key: 'status', header: 'Status', sortable: true, render: (u) => <StatusBadge status={u.status} /> },
    { key: 'last_login_at', header: 'Last sign-in', sortable: true, render: (u) => <span className="text-xs text-slate-500">{u.last_login_at ? relative(u.last_login_at) : 'Never'}{u.totp_enabled && <Badge tone="green" className="ml-1">2FA</Badge>}</span> },
    ...(manage ? [{ key: 'actions', header: '', render: (u: any) => u.id !== me!.user.id && (
      <Menu trigger={() => <Button size="sm" variant="ghost">Manage</Button>} items={[
        { label: 'Edit account', icon: LuPencil, onClick: () => setForm({ open: true, user: u }) },
        u.status === 'pending' ? { label: 'Approve registration', icon: LuUserCheck, onClick: async () => { await post(`/api/people/${u.id}/approve`); toast.success('Approved'); reload(); } } : null,
        u.status !== 'suspended' ? { label: 'Suspend', icon: LuBan, danger: true, onClick: async () => { const { ok, reason } = await confirm({ title: `Suspend ${u.first_name}?`, body: 'They are signed out immediately and cannot be assigned.', reason: 'required', tone: 'danger' }); if (ok) { await patch(`/api/people/${u.id}`, { status: 'suspended', reason }); toast.success('Suspended'); reload(); } } } : { label: 'Reactivate', icon: LuCircleCheck, onClick: async () => { await patch(`/api/people/${u.id}`, { status: 'active' }); toast.success('Reactivated'); reload(); } },
        { label: 'Send password reset', icon: LuKeyRound, onClick: async () => { const r = await post(`/api/people/${u.id}/reset-password`); toast.success('Reset link sent (simulated email)', r.devResetLink ? `Dev link: ${location.origin}${r.devResetLink}` : undefined); } },
        'divider',
        { label: 'Delete account', icon: LuTrash2, danger: true, onClick: async () => { const { ok } = await confirm({ title: `Delete ${u.first_name} ${u.last_name}?`, body: 'The account is removed from directories. Historical assignments, payments and audit records are kept.', tone: 'danger', typeToConfirm: 'DELETE' }); if (ok) { try { await del(`/api/people/${u.id}`); toast.success('Account deleted'); reload(); } catch (e: any) { toast.error(e); } } } },
      ]} />) }] : []),
  ];
  return (
    <div>
      <PageHeader title="People" subtitle="Every account in the organization, across all roles."
        actions={<><Button icon={LuDownload} onClick={() => download('/api/people/export.csv')}>Export CSV</Button>{manage && <Button variant="primary" icon={LuUserPlus} onClick={() => setForm({ open: true })}>Add person</Button>}</>} />
      {data?.roleCounts && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button onClick={() => setRole('')} className={cx('rounded-full border px-3 py-1 text-[13px] font-medium', !role ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white hover:bg-slate-50 dark:border-white/10 dark:bg-navy-900')}>All <span className="tabular opacity-70">{num(data.roleCounts.reduce((s: number, r: any) => s + r.n, 0))}</span></button>
          {data.roleCounts.map((r: any) => <button key={r.key} onClick={() => setRole(r.key)} className={cx('rounded-full border px-3 py-1 text-[13px] font-medium', role === r.key ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white hover:bg-slate-50 dark:border-white/10 dark:bg-navy-900')}>{r.name} <span className="tabular opacity-70">{r.n}</span></button>)}
        </div>
      )}
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Search name, username, email…" className="flex-1" />
          <Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['active', 'inactive', 'suspended', 'pending'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
          <Select className="w-32" value={state} onChange={(e) => setState(e.target.value)} aria-label="State"><option value="">All states</option>{STATES.map((s) => <option key={s}>{s}</option>)}</Select>
        </FilterBar>
        {sel.size > 0 && manage && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/70 px-4 py-2 dark:border-white/8 dark:bg-brand-500/10">
            <span className="text-sm font-semibold">{sel.size} selected</span>
            <Button size="sm" onClick={() => bulk('approve')}>Approve</Button><Button size="sm" onClick={() => bulk('activate')}>Activate</Button><Button size="sm" onClick={() => bulk('deactivate')}>Deactivate</Button>
            <Button size="sm" className="text-red-600" onClick={() => bulk('suspend')}>Suspend</Button>
            <Menu trigger={() => <Button size="sm">Change role</Button>} items={['referee', 'mentor', 'assignor', 'league_admin', 'regional_admin'].map((r) => ({ label: humanize(r), onClick: () => bulk('role', r) }))} align="left" />
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSel(new Set())}>Clear</Button>
          </div>
        )}
        <DataTable columns={cols} rows={data?.rows} loading={loading} error={error} onRetry={reload} selectable={manage} selected={sel} onSelect={setSel}
          sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir(''); } }} />
        {data && <Pagination page={Number(page)} pageSize={Number(pageSize)} total={data.total} onPage={(p) => setPage(String(p))} onPageSize={(n) => setPageSize(String(n))} />}
      </Card>
      <UserFormModal open={form.open} user={form.user} onClose={() => setForm({ open: false })} onSaved={reload} />
    </div>
  );
}

export function RefereesPage() {
  const navigate = useNavigate();
  const meta = useApi<any>('/api/meta');
  const [q, setQ] = useQueryState('q', '');
  const [grade, setGrade] = useQueryState('grade', '');
  const [cert, setCert] = useQueryState('cert_status', '');
  const [state, setState] = useQueryState('state', '');
  const [city, setCity] = useQueryState('city', '');
  const [status, setStatus] = useQueryState('status', '');
  const [avail, setAvail] = useQueryState('availability', '');
  const [comp, setComp] = useQueryState('competition_id', '');
  const [role, setRole] = useQueryState('role', '');
  const [page, setPage] = useQueryState('page', '1');
  const [pageSize, setPageSize] = useQueryState('pageSize', '25');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const filters = { q, grade, cert_status: cert, state, city, status, availability: avail, competition_id: comp, role };
  const { data, loading, error, reload } = useApi<any>(`/api/referees${qs({ ...filters, page, pageSize, sort, dir })}`, { live: ['people', 'certifications'], keepPrevious: true });
  const cols: Column<any>[] = [
    { key: 'name', header: 'Referee', sortable: true, render: (r) => <div className="flex items-center gap-2.5"><Avatar name={`${r.first_name} ${r.last_name}`} color={r.avatar_color} /><div><p className="font-medium">{r.first_name} {r.last_name}{r.is_minor && <Badge tone="yellow" className="ml-1.5">U18</Badge>}</p><p className="font-mono text-[11px] text-slate-500">{r.referee_code}</p></div></div> },
    { key: 'grade', header: 'Classification', sortable: true, render: (r) => <span className="inline-flex items-center gap-1.5 text-[13px]"><span className="size-2 rounded-full" style={{ background: r.grade_color }} />{r.grade_name}</span> },
    { key: 'city', header: 'Location', sortable: true, render: (r) => <span className="text-[13px]">{r.city}, {r.state}</span> },
    { key: 'cert_status', header: 'Certification', sortable: true, render: (r) => <div><StatusBadge status={r.cert_status} /><p className="mt-0.5 text-[11px] text-slate-500">{fYmd(r.expiration_date)}</p></div> },
    { key: 'availability', header: 'Availability', render: (r) => <span className={cx('text-xs', r.availability === 'Has availability' ? 'text-emerald-700 dark:text-emerald-300' : r.availability === 'Unavailable today' ? 'text-red-600' : 'text-slate-400')}>{r.availability}</span> },
    { key: 'upcoming', header: 'Upcoming', sortable: true, className: 'tabular', render: (r) => r.upcoming },
    { key: 'completed', header: 'Completed', sortable: true, className: 'tabular', render: (r) => r.completed },
    { key: 'status', header: 'Account', sortable: true, render: (r) => <StatusBadge status={r.status} /> },
    { key: 'last_activity', header: 'Last activity', sortable: true, render: (r) => <span className="text-xs text-slate-500">{r.last_activity_at ? relative(r.last_activity_at) : '—'}</span> },
  ];
  return (
    <div>
      <PageHeader title="Referee directory" subtitle={data ? `${num(data.total)} officials match your filters` : 'Search, filter and review officials.'} actions={<Button icon={LuDownload} onClick={() => download(`/api/referees/export.csv${qs(filters)}`)}>Export CSV</Button>} />
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Name, referee ID…" className="flex-1" />
          <Select className="w-52" value={grade} onChange={(e) => setGrade(e.target.value)} aria-label="Classification"><option value="">All classifications</option>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select>
          <Select className="w-44" value={cert} onChange={(e) => setCert(e.target.value)} aria-label="Certification"><option value="">Any certification</option>{['Active', 'Expiring Soon', 'Expired', 'Pending Verification', 'Suspended', 'Inactive'].map((s) => <option key={s}>{s}</option>)}</Select>
          <Select className="w-44" value={avail} onChange={(e) => setAvail(e.target.value)} aria-label="Availability"><option value="">Any availability</option><option value="available">Has availability</option><option value="blocked">Has upcoming blocks</option><option value="none">Not submitted</option></Select>
          <Select className="w-28" value={state} onChange={(e) => setState(e.target.value)} aria-label="State"><option value="">All states</option>{STATES.map((s) => <option key={s}>{s}</option>)}</Select>
          <Input className="!w-36" placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City" />
          <SearchSelect className="w-52" placeholder="Competition experience" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name, color: c.color }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />
          <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Account status"><option value="">All accounts</option>{['active', 'inactive', 'suspended', 'pending'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
          <Select className="w-40" value={role} onChange={(e) => setRole(e.target.value)} aria-label="Account role"><option value="">Referees</option><option value="super_admin">Administrators (with profile)</option></Select>
        </FilterBar>
        <DataTable columns={cols} rows={data?.rows} loading={loading} error={error} onRetry={reload} onRowClick={(r) => navigate(`/referees/${r.id}`)} sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir(''); } }} />
        {data && <Pagination page={Number(page)} pageSize={Number(pageSize)} total={data.total} onPage={(p) => setPage(String(p))} onPageSize={(n) => setPageSize(String(n))} />}
      </Card>
    </div>
  );
}

function ProfileEditModal({ open, onClose, person, onSaved }: { open: boolean; onClose: () => void; person: any; onSaved: () => void }) {
  const meta = useApi<any>(open ? '/api/meta' : null);
  const { can, me } = useAuth();
  const toast = useToast();
  const [f, setF] = useState<any>({});
  React.useEffect(() => { if (open && person) setF({ grade: person.grade, years_experience: person.years_experience, preferred_travel_miles: person.preferred_travel_miles, max_games_per_day: person.max_games_per_day, preferred_positions: person.preferred_positions ?? [], preferred_competition_ids: person.preferred_competition_ids ?? [], admin_rating: person.admin_rating ?? '', bio: person.bio ?? '', emergency_contact: person.emergency_contact ?? '', home_city: '' }); }, [open, person]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const admin = can('referees.manage');
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Edit referee profile" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => {
      const body: any = { preferred_travel_miles: Number(f.preferred_travel_miles), max_games_per_day: Number(f.max_games_per_day), preferred_positions: f.preferred_positions, preferred_competition_ids: f.preferred_competition_ids.map(Number), bio: f.bio || null, emergency_contact: f.emergency_contact || null };
      if (f.home_city) body.home_city = f.home_city;
      if (admin) { body.grade = f.grade; body.years_experience = Number(f.years_experience); body.admin_rating = f.admin_rating === '' ? null : Number(f.admin_rating); }
      try { await patch(`/api/referees/${person.id}/profile`, body); toast.success('Profile updated'); onSaved(); onClose(); } catch (e: any) { toast.error(e); }
    }}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {admin && <>
          <Field label="Classification"><Select value={f.grade} onChange={(e) => set('grade', e.target.value)}>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select></Field>
          <Field label="Years of experience"><Input type="number" value={f.years_experience} onChange={(e) => set('years_experience', e.target.value)} /></Field>
          <Field label="Administrative rating (1–5)"><Input type="number" step={0.5} min={1} max={5} value={f.admin_rating} onChange={(e) => set('admin_rating', e.target.value)} /></Field>
        </>}
        <Field label="Preferred travel distance (miles)"><Input type="number" value={f.preferred_travel_miles} onChange={(e) => set('preferred_travel_miles', e.target.value)} /></Field>
        <Field label="Maximum games per day"><Input type="number" min={1} max={8} value={f.max_games_per_day} onChange={(e) => set('max_games_per_day', e.target.value)} /></Field>
        <Field label="Home city (for distance estimates)" hint="Updates estimated location"><Input value={f.home_city} placeholder={person?.city} onChange={(e) => set('home_city', e.target.value)} /></Field>
        <Field label="Position preferences" className="sm:col-span-2"><MultiSelect options={(meta.data?.positions ?? []).map((p: any) => ({ value: p.key, label: `${p.key} — ${p.label}` }))} values={f.preferred_positions ?? []} onChange={(v) => set('preferred_positions', v)} /></Field>
        <Field label="Preferred competitions" className="sm:col-span-2"><MultiSelect options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name }))} values={f.preferred_competition_ids ?? []} onChange={(v) => set('preferred_competition_ids', v)} /></Field>
        {(me!.user.id === person?.id || admin) && <Field label="Emergency contact" className="sm:col-span-2"><Input value={f.emergency_contact} onChange={(e) => set('emergency_contact', e.target.value)} /></Field>}
        <Field label="Bio" className="sm:col-span-2"><Textarea value={f.bio} onChange={(e) => set('bio', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function RefereeProfilePage({ id }: { id: string }) {
  const { can, me } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useQueryState('tab', 'overview');
  const { data, error, loading, reload } = useApi<any>(`/api/referees/${id}`, { live: ['people', 'certifications'], keepPrevious: true });
  const [edit, setEdit] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <div className="space-y-4"><Skeleton className="h-32" /><Skeleton className="h-96" /></div>;
  const p = data.person, st = data.stats, acc = data.access;
  const name = `${p.first_name} ${p.last_name}`;
  const isSelf = me!.user.id === p.id;
  const tabs = [
    { key: 'overview', label: 'Overview', icon: LuIdCard }, { key: 'contact', label: 'Contact', icon: LuMail }, { key: 'assignments', label: 'Assignments', icon: LuClipboardList },
    { key: 'availability', label: 'Availability', icon: LuCalendarCheck }, { key: 'history', label: 'Match history', icon: LuHistory },
    ...(acc.finance ? [{ key: 'payments', label: 'Payments', icon: LuWallet }] : []), { key: 'certifications', label: 'Certifications', icon: LuShieldCheck },
    ...(isSelf || can('assessments.view_all') || can('assessments.manage') ? [{ key: 'assessments', label: 'Assessments', icon: LuGraduationCap }] : []),
    { key: 'documents', label: 'Documents', icon: LuFileText }, ...(acc.notes ? [{ key: 'notes', label: 'Admin notes', icon: LuStickyNote }] : []), { key: 'activity', label: 'Activity', icon: LuActivity },
  ];
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Referees', to: '/referees' }, { label: name }]} title={<span className="flex items-center gap-3"><Avatar name={name} color={p.avatar_color} size={44} />{name}</span>}
        badge={<><StatusBadge status={p.status} />{p.is_minor && <Badge tone="yellow">Youth official (U18)</Badge>}</>}
        subtitle={<span className="flex flex-wrap gap-x-4 gap-y-1">{p.referee_code && <span className="font-mono">{p.referee_code}</span>}<span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: p.grade_color }} />{p.grade_name ?? p.role_name}</span><span className="inline-flex items-center gap-1"><LuMapPin className="size-3.5" />{p.city}, {p.state}</span><span>Registered {fYmd(p.registration_date ?? p.created_at?.slice(0, 10))}</span></span>}
        actions={<>
          {(isSelf || can('referees.manage')) && p.referee_code && <Button icon={LuPencil} onClick={() => setEdit(true)}>Edit profile</Button>}
          {can('messages.send') && !isSelf && !p.is_minor && <Link to={`/communications?compose=direct&to=${p.id}`}><Button icon={LuMail}>Message</Button></Link>}
          {(isSelf || can('assessments.view_all')) && <Link to={`/development/${p.id}`}><Button icon={LuGraduationCap}>Development</Button></Link>}
        </>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <StatTile label="Completed games" value={num(st.completed)} tone="blue" />
        <StatTile label="Upcoming" value={num(st.upcoming)} tone="green" sub={`${st.pending} pending response`} />
        <StatTile label="Acceptance rate" value={pct(st.acceptance_rate)} tone="teal" />
        <StatTile label="Declined" value={num(st.declined)} tone="red" />
        <StatTile label="Canceled games" value={num(st.canceled)} tone="slate" />
        {acc.finance && <StatTile label="Pending payments" value={money(st.pending_cents)} tone="orange" />}
        {acc.finance && <StatTile label="Lifetime earnings" value={money(st.lifetime_cents)} tone="green" />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'overview' && <Overview data={data} />}
      {tab === 'contact' && (
        <Card><CardHeader title="Contact information" />
          <div className="p-5">{acc.contact ? <KeyValue items={[['Email', p.email ? <a href={`mailto:${p.email}`} className="link">{p.email}</a> : '—'], ['Phone', p.phone ? <a href={`tel:${p.phone}`} className="link">{p.phone}</a> : '—'], ['City / State', `${p.city ?? '—'}, ${p.state ?? '—'}`], ['Username', `@${p.username}`], ['Emergency contact', p.emergency_contact ?? '—'], ['Email verified', p.email_verified_at ? fDate(p.email_verified_at) : 'No']]} />
            : <EmptyState icon={LuShieldCheck} title="Contact details are restricted" body={p.is_minor ? 'Contact information for officials under 18 is visible only to administrators. Use Communications — conversations are automatically copied to the safeguarding contact.' : 'You need the "view referee private information" permission.'} />}</div>
        </Card>
      )}
      {tab === 'assignments' && <AsgTab id={p.id} when="upcoming" />}
      {tab === 'history' && <AsgTab id={p.id} when="history" />}
      {tab === 'availability' && <AvailabilityEditor userId={p.id} readOnly={!(isSelf || can('referees.manage'))} />}
      {tab === 'payments' && <PaymentsTab id={p.id} />}
      {tab === 'certifications' && <CertTab id={p.id} />}
      {tab === 'assessments' && <AssessTab id={p.id} />}
      {tab === 'documents' && <DocsTab id={p.id} canUpload={isSelf || can('referees.manage')} />}
      {tab === 'notes' && <NotesTab id={p.id} initial={p.admin_notes} />}
      {tab === 'activity' && <ActivityTab id={p.id} />}
      <ProfileEditModal open={edit} onClose={() => setEdit(false)} person={p} onSaved={reload} />
    </div>
  );
}

function Overview({ data }: { data: any }) {
  const p = data.person;
  const { can, me } = useAuth();
  const toast = useToast();
  const meta = useApi<any>('/api/meta');
  const [club, setClub] = useState(''); const [reason, setReason] = useState('');
  const canConf = me!.user.id === p.id || can('referees.manage');
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card><CardHeader title="Referee profile" />
        <div className="p-5"><KeyValue items={[
          ['Classification', p.grade_name], ['Years of experience', p.years_experience], ['Preferred travel', p.preferred_travel_miles ? `${p.preferred_travel_miles} miles` : '—'], ['Max games per day', p.max_games_per_day],
          ['Position preferences', p.preferred_positions?.length ? <span className="flex flex-wrap gap-1">{p.preferred_positions.map((x: string) => <PositionTag key={x} p={x} />)}</span> : '—'],
          ['Preferred competitions', data.preferredCompetitions.length ? data.preferredCompetitions.map((c: any) => c.short_name).join(', ') : '—'],
          ...(p.admin_rating !== undefined ? [['Administrative rating', p.admin_rating ? `${p.admin_rating} / 5` : '—'] as [string, any]] : []),
          ['Last sign-in', p.last_login_at ? relative(p.last_login_at) : '—'], ['Account role', p.role_name],
        ]} />{p.bio && <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">{p.bio}</p>}</div>
      </Card>
      <div className="space-y-5">
        <Card><CardHeader title="Current certification" actions={<StatusBadge status={data.cert?.status} />} />
          {data.cert ? <div className="p-5"><KeyValue items={[['Classification', data.cert.classification_name], ['Certificate #', <span className="font-mono">{data.cert.cert_number}</span>], ['Issuing organization', data.cert.issuing_org], ['Expires', fYmd(data.cert.expiration_date)], ['Background screening', humanize(data.cert.background_status)], ['Safeguarding training', humanize(data.cert.safeguarding_status)], ['Fitness test', humanize(data.cert.fitness_status)], ['Verification', data.cert.verification_status === 'simulated' ? 'Simulated (not verified)' : humanize(data.cert.verification_status)]]} /></div> : <EmptyState title="No certification on file" />}
        </Card>
        {(data.conflicts.length > 0 || canConf) && (
          <Card><CardHeader title="Declared conflicts of interest" subtitle="Hard restriction: never assigned to these clubs' games" />
            <ul className="divide-y divide-line dark:divide-white/5">
              {data.conflicts.length === 0 && <li className="px-5 py-3 text-sm text-slate-500">None declared.</li>}
              {data.conflicts.map((c: any) => <li key={c.id} className="flex items-center justify-between px-5 py-2.5 text-sm"><span><b>{c.club_name ?? c.team}</b> <span className="text-slate-500">— {c.reason}</span></span>{canConf && <Button size="sm" variant="ghost" icon={LuX} onClick={async () => { await del(`/api/referees/${p.id}/conflicts/${c.id}`); toast.success('Removed'); location.reload(); }}>Remove</Button>}</li>)}
            </ul>
            {canConf && (
              <div className="flex flex-wrap gap-2 border-t border-line p-4 dark:border-white/8">
                <SearchSelect className="min-w-[200px] flex-1" placeholder="Club" options={[...new Set<string>((meta.data?.teams ?? []).map((t: any) => t.club_name))].sort().map((c) => ({ value: c, label: c }))} value={club} onChange={(v) => setClub(v ?? '')} />
                <Input className="!w-56" placeholder="Reason (e.g. child plays for club)" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button icon={LuPlus} disabled={!club || reason.length < 3} onClick={async () => { try { await post(`/api/referees/${p.id}/conflicts`, { club_name: club, reason }); toast.success('Conflict declared'); location.reload(); } catch (e: any) { toast.error(e); } }}>Declare</Button>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

function AsgTab({ id, when }: { id: number; when: string }) {
  const { data, loading } = useApi<any>(`/api/referees/${id}/assignments?when=${when}`);
  return (
    <Card>
      <DataTable rows={data} loading={loading} columns={[
        { key: 'd', header: 'Date', render: (a: any) => <span className="tabular text-[13px]">{fDateTime(a.starts_at)}</span> },
        { key: 'p', header: 'Position', render: (a: any) => <PositionTag p={a.position} /> },
        { key: 'm', header: 'Match', render: (a: any) => <Link to={`/games/${a.game_id}`} className="font-medium hover:text-brand-700">{a.home_team} vs {a.away_team}</Link> },
        { key: 'c', header: 'Competition', render: (a: any) => <CompetitionChip name={a.competition} color={a.competition_color} /> },
        { key: 'v', header: 'Venue', render: (a: any) => <span className="text-[13px]">{a.venue}</span> },
        ...(when === 'history' ? [{ key: 's', header: 'Score', render: (a: any) => a.home_score != null ? `${a.home_score}–${a.away_score}` : '—' }] : []),
        { key: 'st', header: 'Status', render: (a: any) => <StatusBadge status={a.status} /> },
        { key: 'f', header: 'Fee', render: (a: any) => a.fee_cents != null ? <span className="tabular">{money(a.fee_cents)}</span> : '—' },
      ]} empty={<EmptyState title={when === 'upcoming' ? 'No upcoming assignments' : 'No completed games yet'} />} />
    </Card>
  );
}
function PaymentsTab({ id }: { id: number }) {
  const { data, loading } = useApi<any>(`/api/payments/earnings/${id}?pageSize=50`);
  return (
    <div className="space-y-4">
      {data && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><StatTile label="This week" value={money(data.summary.week_cents)} /><StatTile label="This month" value={money(data.summary.month_cents)} /><StatTile label="This year" value={money(data.summary.year_cents)} /><StatTile label="Pending" value={money(data.summary.pending_cents)} tone="orange" /></div>}
      <Card><CardHeader title="Payment history" actions={<><Button size="sm" icon={LuDownload} onClick={() => download(`/api/payments/statement/${id}.csv`)}>Statement</Button><Link to={`/payments/invoice/${id}`}><Button size="sm" icon={LuFileText}>Invoice</Button></Link></>} />
        <DataTable rows={data?.rows} loading={loading} columns={[
          { key: 'd', header: 'Game date', render: (p: any) => p.starts_at ? fDate(p.starts_at) : fDate(p.created_at) }, { key: 'desc', header: 'Description', render: (p: any) => p.description ?? humanize(p.kind) },
          { key: 'a', header: 'Amount', render: (p: any) => <span className="tabular font-semibold">{money(p.amount_cents)}</span> }, { key: 's', header: 'Status', render: (p: any) => <StatusBadge status={p.status} /> },
          { key: 'r', header: 'Reference', render: (p: any) => <span className="font-mono text-xs">{p.external_ref ?? '—'}</span> },
        ]} />
      </Card>
    </div>
  );
}
function CertTab({ id }: { id: number }) {
  const { data, loading } = useApi<any>(`/api/certifications?user_id=${id}&primary=0`);
  return (
    <Card><CardHeader title="Certification history" subtitle={data?.note} />
      <DataTable rows={data?.rows} loading={loading} columns={[
        { key: 'c', header: 'Classification', render: (c: any) => c.classification_name }, { key: 'n', header: 'Number', render: (c: any) => <span className="font-mono text-xs">{c.cert_number}</span> },
        { key: 'o', header: 'Issuer', render: (c: any) => c.issuing_org }, { key: 'i', header: 'Issued', render: (c: any) => fYmd(c.issue_date) }, { key: 'e', header: 'Expires', render: (c: any) => fYmd(c.expiration_date) },
        { key: 's', header: 'Status', render: (c: any) => <StatusBadge status={c.status} /> }, { key: 'v', header: 'Verification', render: (c: any) => <span className="text-xs">{c.verification_status === 'simulated' ? 'Simulated' : humanize(c.verification_status)}</span> },
        { key: 'p', header: '', render: (c: any) => c.is_primary ? <Badge tone="blue">Current</Badge> : null },
      ]} />
    </Card>
  );
}
function AssessTab({ id }: { id: number }) {
  const { data, loading } = useApi<any>(`/api/assessments?referee_id=${id}&pageSize=50`);
  return (
    <Card><CardHeader title="Assessments" actions={<Link to={`/development/${id}`} className="link text-sm">Development dashboard</Link>} />
      <DataTable rows={data?.rows} loading={loading} onRowClick={(a: any) => (location.href = `/assessments/${a.id}`)} columns={[
        { key: 'd', header: 'Date', render: (a: any) => fDate(a.submitted_at ?? a.created_at) }, { key: 't', header: 'Type', render: (a: any) => a.assessment_type },
        { key: 'g', header: 'Match', render: (a: any) => a.match ?? '—' }, { key: 'as', header: 'Assessor', render: (a: any) => a.assessor_name },
        { key: 'sc', header: 'Score', render: (a: any) => a.overall_score != null ? <b className="tabular">{a.overall_score}</b> : '—' }, { key: 'r', header: 'Result', render: (a: any) => a.result ?? '—' },
        { key: 's', header: 'Status', render: (a: any) => <StatusBadge status={a.status} /> },
      ]} empty={<EmptyState title="No assessments yet" />} />
    </Card>
  );
}
function DocsTab({ id, canUpload }: { id: number; canUpload: boolean }) {
  const { data, loading, reload } = useApi<any>(`/api/documents?owner_user_id=${id}`);
  const toast = useToast();
  return (
    <Card><CardHeader title="Personal documents" subtitle="Visible to this official and authorized administrators only" actions={canUpload && (
      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] font-medium hover:bg-slate-50 dark:border-white/12 dark:bg-navy-850"><LuUpload className="size-3.5" />Upload
        <input type="file" className="sr-only" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { await post('/api/documents', { title: file.name, category: 'Personal', file_name: file.name, mime_type: file.type || 'application/octet-stream', content_base64: await fileToBase64(file), owner_user_id: id }); toast.success('Uploaded'); reload(); } catch (err: any) { toast.error(err); } }} /></label>)} />
      <DataTable rows={data?.rows} loading={loading} columns={[
        { key: 't', header: 'Title', render: (d: any) => <a className="link" href={`/api/documents/${d.id}/download`}>{d.title}</a> }, { key: 'f', header: 'File', render: (d: any) => <span className="text-xs text-slate-500">{d.file_name} · {Math.ceil(d.size_bytes / 1024)} KB</span> },
        { key: 'c', header: 'Uploaded', render: (d: any) => `${fDate(d.created_at)} by ${d.uploaded_by_name}` },
      ]} empty={<EmptyState title="No documents" body="Upload certificates, background-check receipts or other records." />} />
    </Card>
  );
}
function NotesTab({ id, initial }: { id: number; initial: string | null }) {
  const [v, setV] = useState(initial ?? '');
  const toast = useToast();
  return (
    <Card><CardHeader title="Administrative notes" subtitle="Private — visible only to authorized staff. Never shown to the official." actions={<Button size="sm" variant="primary" onClick={async () => { await patch(`/api/referees/${id}/notes`, { admin_notes: v || null }); toast.success('Notes saved'); }}>Save notes</Button>} />
      <div className="p-5"><Textarea rows={10} value={v} onChange={(e) => setV(e.target.value)} placeholder="Observations, scheduling preferences, follow-ups…" /></div>
    </Card>
  );
}
function ActivityTab({ id }: { id: number }) {
  const { data, loading } = useApi<any>(`/api/referees/${id}/activity`);
  if (loading && !data) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card><CardHeader title="Assignment responses" />
        <ul className="max-h-[520px] divide-y divide-line overflow-y-auto dark:divide-white/5">{data.responses.map((r: any, i: number) => <li key={i} className="flex items-center gap-2 px-5 py-2 text-sm"><PositionTag p={r.position} /><span>{humanize(r.action)}</span><Link to={`/games/${r.game_id}`} className="font-mono text-xs text-brand-600">{r.game_number}</Link>{r.reason && <span className="truncate text-xs text-slate-500">“{r.reason}”</span>}<span className="ml-auto text-xs text-slate-400">{relative(r.created_at)}</span></li>)}</ul>
      </Card>
      <Card><CardHeader title="Administrative history" />
        {data.audit.length === 0 ? <EmptyState title="No administrative changes recorded" /> : <ul className="divide-y divide-line dark:divide-white/5">{data.audit.map((a: any, i: number) => <li key={i} className="px-5 py-2.5 text-sm"><p>{a.summary}</p><p className="text-xs text-slate-500">{a.actor_name} · {fDateTime(a.created_at)}{a.reason ? ` · “${a.reason}”` : ''}</p></li>)}</ul>}
      </Card>
    </div>
  );
}

export function AssignorsPage() {
  const { data, loading, error, reload } = useApi<any>('/api/assignors');
  return (
    <div>
      <PageHeader title="Assignors" subtitle="Assignors, their competitions and current workload." />
      {error && <ErrorState error={error} onRetry={reload} />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loading && !data && [1, 2, 3].map((i) => <Skeleton key={i} className="h-48" />)}
        {data?.map((a: any) => (
          <Card key={a.id} className="p-5">
            <div className="flex items-start gap-3">
              <Avatar name={`${a.first_name} ${a.last_name}`} color={a.avatar_color} size={42} />
              <div className="min-w-0 flex-1"><Link to={`/referees/${a.id}`} className="font-display font-semibold hover:text-brand-700">{a.first_name} {a.last_name}</Link><p className="text-sm text-slate-500">{a.title ?? 'Assignor'} · {a.region ?? a.city}</p></div>
              <StatusBadge status={a.status} />
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-slate-50 py-2 dark:bg-white/4"><p className="font-display text-lg font-semibold tabular">{a.upcoming_games}</p><p className="text-[11px] text-slate-500">Upcoming games</p></div>
              <div className={cx('rounded-lg py-2', a.open_positions ? 'bg-red-50 dark:bg-red-500/10' : 'bg-slate-50 dark:bg-white/4')}><p className="font-display text-lg font-semibold tabular">{a.open_positions}</p><p className="text-[11px] text-slate-500">Open positions</p></div>
              <div className="rounded-lg bg-slate-50 py-2 dark:bg-white/4"><p className="font-display text-lg font-semibold tabular">{a.published_30d}</p><p className="text-[11px] text-slate-500">Published (30d)</p></div>
            </div>
            <p className="mt-3 text-xs text-slate-500"><b className="text-slate-700 dark:text-slate-300">{a.competitions} competitions:</b> {a.competition_names ?? 'None assigned'}</p>
            <div className="mt-3 flex gap-2"><Link to={`/games?assignor_id=${a.id}&when=upcoming&coverage=unfilled`}><Button size="sm">Open games</Button></Link><Link to={`/communications?compose=direct&to=${a.id}`}><Button size="sm" variant="ghost" icon={LuMail}>Message</Button></Link></div>
          </Card>
        ))}
      </div>
    </div>
  );
}
