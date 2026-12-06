import React, { useEffect, useMemo, useState } from 'react';
import {
  LuDownload, LuEye, LuSave, LuBuilding2, LuCalendarClock, LuClipboardList, LuFileText, LuBell, LuUserPlus, LuShield, LuScale, LuArchive, LuPlug, LuPalette, LuWallet, LuGraduationCap,
  LuDatabase, LuActivity, LuUsers, LuKeyRound, LuPlay, LuTriangleAlert, LuServer, LuLogOut, LuSearch, LuLifeBuoy, LuBookOpen, LuSend, LuSmartphone, LuMonitor, LuCopy, LuCheck, LuChevronDown,
} from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, put, patch, del, qs, download } from '../lib/api';
import { Link, useNavigate, useQueryState } from '../lib/router';
import { cx, fDate, fDateTime, relative, humanize, money, toCents, centsToInput, num } from '../lib/format';
import {
  Avatar, Badge, Button, Card, CardHeader, Checkbox, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, KeyValue, Modal, PageHeader, Pagination, SearchInput, Section, Select,
  Skeleton, StatTile, StatusBadge, Tabs, Textarea, Toggle, useConfirm, useToast,
} from '../ui/core';

// ================= Audit logs =================
function Diff({ before, after }: { before: any; after: any }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (!keys.length) return <p className="text-sm text-slate-500">No field-level changes recorded.</p>;
  return (
    <table className="w-full text-xs"><thead><tr className="text-left text-slate-500"><th className="py-1">Field</th><th className="py-1">Previous</th><th className="py-1">New</th></tr></thead>
      <tbody>{keys.map((k) => <tr key={k} className="border-t border-line align-top dark:border-white/8"><td className="py-1.5 pr-2 font-mono font-semibold">{k}</td><td className="py-1.5 pr-2 font-mono text-red-700 dark:text-red-300">{before?.[k] === undefined ? '—' : JSON.stringify(before[k])}</td><td className="py-1.5 font-mono text-emerald-700 dark:text-emerald-300">{after?.[k] === undefined ? '—' : JSON.stringify(after[k])}</td></tr>)}</tbody></table>
  );
}
export function AuditLogsPage() {
  const [q, setQ] = useQueryState('q', '');
  const [action, setAction] = useQueryState('action', '');
  const [entity, setEntity] = useQueryState('entity', '');
  const [from, setFrom] = useQueryState('from', '');
  const [to, setTo] = useQueryState('to', '');
  const [reason, setReason] = useQueryState('with_reason', '');
  const [page, setPage] = useQueryState('page', '1');
  const filters = { q, action, entity, from, to, with_reason: reason };
  const { data, loading, error, reload } = useApi<any>(`/api/audit-logs${qs({ ...filters, page, pageSize: 50 })}`, { keepPrevious: true });
  const [open, setOpen] = useState<any>(null);
  return (
    <div>
      <PageHeader title="Audit logs" subtitle="Append-only record of administrative actions. Records cannot be edited or deleted — the database rejects changes." actions={<Button icon={LuDownload} onClick={() => download(`/api/audit-logs/export.csv${qs(filters)}`)}>Export CSV</Button>} />
      {data?.actions && <div className="mb-4 flex flex-wrap gap-2">{data.actions.slice(0, 12).map((a: any) => <button key={a.category} onClick={() => setAction(action === a.category ? '' : a.category)} className={cx('rounded-full border px-3 py-1 text-xs font-medium', action === a.category ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white dark:border-white/10 dark:bg-navy-900')}>{a.category} <span className="opacity-60">{num(a.n)}</span></button>)}</div>}
      <Card>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Search summary, actor, reason…" className="flex-1" />
          <Select className="w-44" value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Entity"><option value="">All records</option>{['user', 'referee', 'game', 'assignment', 'payment', 'payment_batch', 'certification', 'competition', 'match_report', 'settings', 'role', 'system', 'message_thread', 'announcement', 'document', 'auto_assign_batch'].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</Select>
          <Input type="date" className="!w-auto" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" className="!w-auto" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
          <Checkbox checked={reason === '1'} onChange={(v) => setReason(v ? '1' : '')} label="With documented reason" className="!min-w-0" />
        </FilterBar>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} dense onRowClick={setOpen} columns={[
          { key: 'created_at', header: 'Timestamp', render: (a: any) => <span className="whitespace-nowrap text-xs tabular">{fDateTime(a.created_at)}</span> },
          { key: 'actor', header: 'Acting user', render: (a: any) => <span className="text-[13px]">{a.actor_name ?? 'System'}</span> },
          { key: 'action', header: 'Action', render: (a: any) => <span className="font-mono text-xs">{a.action}</span> },
          { key: 'entity', header: 'Affected record', render: (a: any) => <span className="text-xs">{humanize(a.entity_type)}{a.entity_id ? ` #${a.entity_id}` : ''}</span> },
          { key: 'summary', header: 'Summary', render: (a: any) => <span className="text-[13px]">{a.summary}</span> },
          { key: 'reason', header: 'Reason', render: (a: any) => a.reason ? <span className="text-xs text-amber-700 dark:text-amber-300">“{a.reason}”</span> : '' },
          { key: 'v', header: '', render: () => <LuEye className="size-4 text-slate-400" /> },
        ]} />
        {data && <Pagination page={Number(page)} pageSize={50} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <Modal open={!!open} onClose={() => setOpen(null)} title="Audit record" size="lg">
        {open && <div className="space-y-4"><KeyValue items={[['Timestamp', fDateTime(open.created_at)], ['Acting user', open.actor_name ?? 'System'], ['Action', <span className="font-mono">{open.action}</span>], ['Affected record', `${humanize(open.entity_type)} ${open.entity_id ?? ''}`], ['IP address', open.ip ?? '—'], ['Reason', open.reason ?? '—']]} /><p className="text-sm">{open.summary}</p><Diff before={open.before_value} after={open.after_value} /></div>}
      </Modal>
    </div>
  );
}

// ================= Settings =================
const SECTIONS: { key: string; title: string; icon: any; desc: string; fields: { key: string; label: string; type: 'number' | 'bool' | 'text' | 'select' | 'positions' | 'color'; options?: string[]; hint?: string }[] }[] = [
  { key: 'scheduling', title: 'Scheduling', icon: LuCalendarClock, desc: 'Defaults for new games and rest-period conflict checks.', fields: [
    { key: 'default_duration_min', label: 'Default match duration (minutes)', type: 'number' }, { key: 'default_halftime_min', label: 'Default halftime (minutes)', type: 'number' },
    { key: 'min_rest_minutes', label: 'Minimum rest between matches (minutes)', type: 'number', hint: 'Gaps shorter than this raise a rest-period warning' },
    { key: 'travel_buffer_minutes', label: 'Travel buffer added to estimated drive time', type: 'number' }, { key: 'max_games_per_day_default', label: 'Default maximum games per day', type: 'number' }, { key: 'game_number_prefix', label: 'Game number prefix', type: 'text' }] },
  { key: 'assignments', title: 'Assignments', icon: LuClipboardList, desc: 'Acceptance deadlines, default positions and release rules.', fields: [
    { key: 'acceptance_deadline_hours', label: 'Acceptance deadline (hours after publishing)', type: 'number' }, { key: 'default_positions', label: 'Default referee positions (when a competition defines none)', type: 'positions' },
    { key: 'allow_release_requests', label: 'Allow officials to request release from accepted assignments', type: 'bool' }, { key: 'release_cutoff_hours', label: 'Release request cutoff before kickoff (hours)', type: 'number' },
    { key: 'notify_on_publish', label: 'Notify officials when assignments are published', type: 'bool' }, { key: 'reminder_hours_before', label: 'Assignment reminder lead time (hours)', type: 'number' }] },
  { key: 'reports', title: 'Match reports', icon: LuFileText, desc: 'Submission deadline and required fields.', fields: [
    { key: 'deadline_hours', label: 'Report deadline (hours after the final whistle)', type: 'number' }, { key: 'require_halftime_score', label: 'Require halftime score', type: 'bool' }, { key: 'sensitive_requires_permission', label: 'Restrict incident details to authorized roles', type: 'bool' }] },
  { key: 'notifications', title: 'Notifications', icon: LuBell, desc: 'Organization-wide delivery channels and certification reminders.', fields: [
    { key: 'email_enabled', label: 'Email notifications', type: 'bool' }, { key: 'sms_enabled', label: 'SMS notifications', type: 'bool' }, { key: 'cert_expiry_warn_days', label: 'Certification "expiring soon" window (days)', type: 'number' }, { key: 'digest_hour', label: 'Daily digest hour (0–23)', type: 'number' }] },
  { key: 'registration', title: 'Registration', icon: LuUserPlus, desc: 'Public self-registration for new officials.', fields: [
    { key: 'allow_public_registration', label: 'Allow public registration', type: 'bool' }, { key: 'require_email_verification', label: 'Require email verification', type: 'bool' }, { key: 'require_admin_approval', label: 'Require administrator approval', type: 'bool' }, { key: 'minimum_age', label: 'Minimum age', type: 'number' }] },
  { key: 'security', title: 'Security', icon: LuShield, desc: 'Sessions, lockouts, password policy and rate limits.', fields: [
    { key: 'session_ttl_hours', label: 'Session idle timeout (hours)', type: 'number' }, { key: 'max_failed_logins', label: 'Failed sign-ins before lockout', type: 'number' }, { key: 'lockout_minutes', label: 'Lockout duration (minutes)', type: 'number' },
    { key: 'password_min_length', label: 'Minimum password length', type: 'number' }, { key: 'require_2fa_for_admins', label: 'Require two-factor authentication for administrators', type: 'bool' }, { key: 'rate_limit_per_minute', label: 'API rate limit (requests per minute per IP)', type: 'number' }] },
  { key: 'eligibility', title: 'Competition eligibility rules', icon: LuScale, desc: 'Hard restrictions enforced for every assignment. Per-competition requirements live on each competition.', fields: [
    { key: 'block_expired_certifications', label: 'Block officials whose certification expires before the match', type: 'bool' }, { key: 'enforce_minimum_age', label: 'Enforce minimum referee age', type: 'bool' },
    { key: 'youth_requires_safeguarding', label: 'Adult officials on youth matches must have completed safeguarding', type: 'bool' }, { key: 'adult_competitions_min_age', label: 'Minimum age for adult, collegiate and professional matches', type: 'number' }] },
  { key: 'cancellation', title: 'Fees & cancellations', icon: LuWallet, desc: 'Compensation when games are canceled late.', fields: [
    { key: 'compensation_window_hours', label: 'Late cancellation window (hours before kickoff)', type: 'number' }, { key: 'compensation_percent', label: 'Compensation (% of match fee)', type: 'number' }] },
  { key: 'travel', title: 'Travel', icon: LuWallet, desc: 'Mileage reimbursement defaults.', fields: [{ key: 'mileage_rate_cents', label: 'Mileage rate (cents per mile)', type: 'number' }, { key: 'reimburse_over_miles', label: 'Reimburse trips longer than (miles)', type: 'number' }] },
  { key: 'assessments', title: 'Assessments', icon: LuGraduationCap, desc: 'Numerical scoring scale.', fields: [{ key: 'scale_max', label: 'Maximum score per criterion', type: 'number' }, { key: 'pass_threshold', label: 'Meets-expectations threshold', type: 'number' }] },
  { key: 'retention', title: 'Data retention', icon: LuArchive, desc: 'Applied by the retention maintenance job. Audit logs are never purged early.', fields: [
    { key: 'notifications_days', label: 'Keep read notifications (days)', type: 'number' }, { key: 'outbox_days', label: 'Keep email/SMS outbox (days)', type: 'number' }, { key: 'audit_days', label: 'Audit log retention (days)', type: 'number' }, { key: 'session_days', label: 'Maximum session age (days)', type: 'number' }] },
  { key: 'integrations', title: 'Integrations', icon: LuPlug, desc: 'Email/SMS providers and mapping. Without a configured provider, messages go to a simulated outbox and are never sent.', fields: [
    { key: 'email_provider', label: 'Email provider', type: 'select', options: ['simulated', 'webhook'] }, { key: 'sms_provider', label: 'SMS provider', type: 'select', options: ['simulated', 'webhook'] },
    { key: 'maps_provider', label: 'Map links', type: 'select', options: ['openstreetmap', 'google'] }, { key: 'routing_provider', label: 'Travel time source', type: 'select', options: ['estimate'], hint: 'Estimated from straight-line distance; real routing requires a provider' }, { key: 'email_from', label: 'From address', type: 'text' }] },
  { key: 'branding', title: 'Branding', icon: LuPalette, desc: 'Product name and colors.', fields: [{ key: 'product_name', label: 'Product name', type: 'text' }, { key: 'primary_color', label: 'Primary color', type: 'color' }, { key: 'sidebar_color', label: 'Sidebar color', type: 'color' }, { key: 'show_demo_banner', label: 'Show demonstration banner', type: 'bool' }] },
];

function SettingsSection({ s, values, onSaved, disabled }: { s: (typeof SECTIONS)[number]; values: any; onSaved: () => void; disabled?: boolean }) {
  const [v, setV] = useState<any>(values);
  const toast = useToast();
  useEffect(() => setV(values), [values]);
  const dirty = JSON.stringify(v) !== JSON.stringify(values);
  return (
    <Section title={s.title} description={s.desc} actions={<Button size="sm" variant={dirty ? 'primary' : 'secondary'} icon={LuSave} disabled={!dirty || disabled} onClick={async () => { try { await put(`/api/settings/${s.key}`, v); toast.success(`${s.title} settings saved`); onSaved(); } catch (e: any) { toast.error(e); } }}>Save</Button>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {s.fields.map((f) => f.type === 'bool' ? (
          <div key={f.key} className="sm:col-span-2"><Toggle disabled={disabled} checked={!!v[f.key]} onChange={(x) => setV({ ...v, [f.key]: x })} label={f.label} description={f.hint} /></div>
        ) : f.type === 'positions' ? (
          <Field key={f.key} label={f.label} className="sm:col-span-2"><div className="flex flex-wrap gap-3">{['REF', 'AR1', 'AR2', '4TH', 'RO', 'VAR', 'AVAR'].map((p) => <Checkbox key={p} disabled={disabled} label={p} checked={(v[f.key] ?? []).includes(p)} onChange={(c) => setV({ ...v, [f.key]: c ? [...(v[f.key] ?? []), p] : (v[f.key] ?? []).filter((x: string) => x !== p) })} />)}</div></Field>
        ) : (
          <Field key={f.key} label={f.label} hint={f.hint}>
            {f.type === 'select' ? <Select disabled={disabled} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>{f.options!.map((o) => <option key={o} value={o}>{humanize(o)}</option>)}</Select>
              : f.type === 'color' ? <Input disabled={disabled} type="color" className="!h-10 !w-24 !p-1" value={v[f.key] ?? '#2563eb'} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
                : <Input disabled={disabled} type={f.type === 'number' ? 'number' : 'text'} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} />}
          </Field>
        ))}
      </div>
    </Section>
  );
}

export function SettingsPage() {
  const { can, refresh } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>('/api/settings');
  const [org, setOrg] = useState<any>(null);
  const [fees, setFees] = useState<any[]>([]);
  const [section, setSection] = useQueryState('section', 'organization');
  useEffect(() => { if (data) { setOrg({ ...data.org }); setFees(data.fees.map((f: any) => ({ ...f, v: centsToInput(f.fee_cents) }))); } }, [data]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data || !org) return <Skeleton className="h-96" />;
  const nav = [{ key: 'organization', title: 'Organization', icon: LuBuilding2 }, { key: 'fees', title: 'Default match fees', icon: LuWallet }, ...SECTIONS.map((s) => ({ key: s.key, title: s.title, icon: s.icon })), { key: 'permissions', title: 'User permissions', icon: LuKeyRound }];
  const sec = SECTIONS.find((s) => s.key === section);
  return (
    <div>
      <PageHeader title="Organization settings" subtitle="Changes take effect immediately and are recorded in the audit log." />
      <div className="grid gap-5 lg:grid-cols-[230px_1fr]">
        <nav className="space-y-0.5">{nav.map((n) => <button key={n.key} onClick={() => setSection(n.key)} className={cx('flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm', section === n.key ? 'bg-white font-medium text-brand-700 shadow-card dark:bg-navy-850 dark:text-brand-200' : 'text-slate-600 hover:bg-white/60 dark:text-slate-300 dark:hover:bg-white/5')}><n.icon className="size-4 opacity-70" />{n.title}</button>)}</nav>
        <Card className="px-6">
          {section === 'organization' && (
            <Section title="Organization profile" description="Name, contact information, default time zone and currency." actions={<Button size="sm" variant="primary" icon={LuSave} onClick={async () => { try { await put('/api/organization', { name: org.name, contact_email: org.contact_email || null, contact_phone: org.contact_phone || null, address: org.address || null, website: org.website || null, timezone: org.timezone, currency: org.currency, logo_data: org.newLogo ?? null }); toast.success('Organization saved'); refresh(); reload(); } catch (e: any) { toast.error(e); } }}>Save</Button>}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Organization name" className="sm:col-span-2"><Input value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} /></Field>
                <Field label="Contact email"><Input type="email" value={org.contact_email ?? ''} onChange={(e) => setOrg({ ...org, contact_email: e.target.value })} /></Field>
                <Field label="Contact phone"><Input value={org.contact_phone ?? ''} onChange={(e) => setOrg({ ...org, contact_phone: e.target.value })} /></Field>
                <Field label="Address" className="sm:col-span-2"><Input value={org.address ?? ''} onChange={(e) => setOrg({ ...org, address: e.target.value })} /></Field>
                <Field label="Website"><Input value={org.website ?? ''} onChange={(e) => setOrg({ ...org, website: e.target.value })} /></Field>
                <Field label="Default time zone" hint="America/Phoenix does not observe daylight saving time"><Select value={org.timezone} onChange={(e) => setOrg({ ...org, timezone: e.target.value })}>{['America/Phoenix', 'America/Denver', 'America/Los_Angeles', 'America/Chicago', 'America/New_York', 'Pacific/Honolulu', 'America/Anchorage'].map((t) => <option key={t}>{t}</option>)}</Select></Field>
                <Field label="Default currency"><Select value={org.currency} onChange={(e) => setOrg({ ...org, currency: e.target.value })}>{['USD', 'CAD', 'MXN', 'EUR', 'GBP'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
                <Field label="Organization logo" hint="PNG, SVG, JPEG or WebP under 300 KB">
                  <div className="flex items-center gap-3">{(org.newLogo || org.logo_data) && <img src={org.newLogo || org.logo_data} alt="" className="size-10 rounded-lg border border-line object-contain" />}<input type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 300000) { toast.error('Logo must be under 300 KB'); return; } const r = new FileReader(); r.onload = () => setOrg({ ...org, newLogo: String(r.result) }); r.readAsDataURL(f); }} className="text-xs" /></div>
                </Field>
              </div>
            </Section>
          )}
          {section === 'fees' && (
            <Section title="Default match fees" description="Used when a competition does not define its own fee for a position." actions={<Button size="sm" variant="primary" icon={LuSave} onClick={async () => { const bad = fees.find((f) => toCents(f.v) == null); if (bad) { toast.error(`Invalid amount for ${bad.position}`); return; } try { await put('/api/fees/defaults', { fees: fees.map((f) => ({ position: f.position, fee_cents: toCents(f.v) })) }); toast.success('Default fees saved'); reload(); } catch (e: any) { toast.error(e); } }}>Save</Button>}>
              <div className="grid gap-3 sm:grid-cols-3">{fees.map((f, i) => <Field key={f.position} label={f.position}><div className="relative"><span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400">$</span><Input className="pl-6 tabular" value={f.v} onChange={(e) => setFees(fees.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} /></div></Field>)}</div>
            </Section>
          )}
          {sec && <SettingsSection s={sec} values={data.settings[sec.key] ?? {}} onSaved={() => { reload(); if (sec.key === 'branding') refresh(); }} disabled={sec.key === 'security' && !can('system.manage')} />}
          {sec?.key === 'integrations' && <p className="pb-6 text-xs text-slate-500">Server configuration: email provider <b>{data.providers.email}</b> ({data.providers.emailConfigured ? 'webhook URL configured' : 'no webhook URL'}), SMS provider <b>{data.providers.sms}</b> ({data.providers.smsConfigured ? 'webhook URL configured' : 'no webhook URL'}). Set EMAIL_PROVIDER=webhook and EMAIL_WEBHOOK_URL in the environment to deliver real email through a relay (e.g. SendGrid, Postmark, Twilio).</p>}
          {section === 'permissions' && <PermissionMatrix />}
        </Card>
      </div>
    </div>
  );
}

function PermissionMatrix() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, loading, reload } = useApi<any>('/api/permissions/matrix');
  const [grants, setGrants] = useState<Record<string, Set<string>>>({});
  useEffect(() => { if (data) { const g: Record<string, Set<string>> = {}; for (const r of data.roles) g[r.key] = new Set(); for (const x of data.grants) g[x.role].add(x.permission); setGrants(g); } }, [data]);
  if (loading || !data) return <Skeleton className="my-6 h-96" />;
  const editable = can('permissions.manage');
  const cats = [...new Set(data.permissions.map((p: any) => p.category))] as string[];
  const changed = (role: string) => { const orig = new Set(data.grants.filter((g: any) => g.role === role).map((g: any) => g.permission)); const cur = grants[role]; return orig.size !== cur?.size || [...orig].some((x) => !cur.has(x as string)); };
  return (
    <div className="py-6">
      <h3 className="font-semibold">Roles & permissions</h3>
      <p className="mb-4 mt-1 text-sm text-slate-500">Permissions are enforced on the server for every request. {editable ? 'Changes require a documented reason.' : 'Only super administrators can change permissions.'}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="table-head"><tr><th className="border-b border-line px-3 py-2 dark:border-white/8">Permission</th>{data.roles.map((r: any) => <th key={r.key} className="border-b border-line px-2 py-2 text-center dark:border-white/8">{r.name}<div className="text-[10px] font-normal normal-case text-slate-400">{r.users} users</div>{editable && changed(r.key) && <Button size="sm" variant="primary" className="mt-1" onClick={async () => { const { ok, reason } = await confirm({ title: `Save permissions for ${r.name}?`, reason: 'required', body: 'Affects every user with this role immediately.' }); if (!ok) return; try { const res = await put(`/api/permissions/matrix/${r.key}`, { permissions: [...grants[r.key]], reason }); toast.success('Permissions updated', `+${res.added.length} / -${res.removed.length}`); reload(); } catch (e: any) { toast.error(e); } }}>Save</Button>}</th>)}</tr></thead>
          <tbody>
            {cats.map((c) => (
              <React.Fragment key={c}>
                <tr><td colSpan={data.roles.length + 1} className="bg-slate-50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:bg-white/3">{c}</td></tr>
                {data.permissions.filter((p: any) => p.category === c).map((p: any) => (
                  <tr key={p.key} className="border-b border-line/60 dark:border-white/5">
                    <td className="px-3 py-1.5"><p className="text-[13px]">{p.description}</p><p className="font-mono text-[10.5px] text-slate-400">{p.key}</p></td>
                    {data.roles.map((r: any) => <td key={r.key} className="px-2 py-1.5 text-center"><input type="checkbox" aria-label={`${r.name}: ${p.key}`} disabled={!editable || (r.key === 'super_admin' && ['permissions.manage', 'system.manage'].includes(p.key))} checked={!!grants[r.key]?.has(p.key)} onChange={(e) => { const s = new Set(grants[r.key]); e.target.checked ? s.add(p.key) : s.delete(p.key); setGrants({ ...grants, [r.key]: s }); }} className="size-4 accent-brand-600" /></td>)}
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ================= System administration =================
export function SystemPage() {
  const { can, logout, me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useQueryState('tab', 'health');
  const health = useApi<any>(tab === 'health' && can('system.manage') ? '/api/system/health' : null);
  const sessions = useApi<any>(tab === 'sessions' && can('system.manage') ? '/api/system/sessions' : null);
  const [busy, setBusy] = useState<string | null>(null);
  const runJob = async (job: string, label: string) => { setBusy(job); try { const r = await post(`/api/system/jobs/${job}`); toast.success(`${label} complete`, JSON.stringify(r)); } catch (e: any) { toast.error(e); } finally { setBusy(null); } };
  if (!can('system.manage')) return <div><PageHeader title="System administration" /><Card className="px-6"><PermissionMatrix /></Card></div>;
  const h = health.data;
  return (
    <div>
      <PageHeader title="System administration" subtitle={me?.demo ? 'Health, sessions, maintenance jobs, permissions and the demonstration environment.' : 'Health, sessions, maintenance jobs and permissions.'} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ key: 'health', label: 'System health', icon: LuActivity }, { key: 'sessions', label: 'Active sessions', icon: LuUsers }, { key: 'jobs', label: 'Maintenance jobs', icon: LuPlay }, { key: 'permissions', label: 'Permissions', icon: LuKeyRound }, ...(me?.demo ? [{ key: 'demo', label: 'Demo environment', icon: LuDatabase }] : [])]} />
      {tab === 'health' && (h ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Database" value={h.database.size} sub={h.database.version.split(' ').slice(0, 2).join(' ')} icon={LuDatabase} />
            <StatTile label="Uptime" value={`${Math.floor(h.process.uptimeSec / 3600)}h ${Math.floor((h.process.uptimeSec % 3600) / 60)}m`} sub={`Node ${h.process.node}`} icon={LuServer} tone="green" />
            <StatTile label="Live connections" value={h.websocketClients} sub={`${h.dbPoolConnections} DB pool connections`} icon={LuActivity} tone="purple" />
            <StatTile label="Memory" value={`${h.process.rssMb} MB`} sub={`heap ${h.process.heapMb} MB · ${h.host.cpus} CPUs`} icon={LuMonitor} tone="teal" />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card><CardHeader title="Record counts" /><div className="grid grid-cols-2 gap-x-6 gap-y-1 p-5 text-sm sm:grid-cols-3">{Object.entries(h.counts).map(([k, v]) => <div key={k} className="flex justify-between border-b border-line/60 py-1 dark:border-white/5"><span className="text-slate-500">{humanize(k)}</span><b className="tabular">{num(v as number)}</b></div>)}</div></Card>
            <Card><CardHeader title="Environment" /><div className="p-5"><KeyValue items={[['Mode', h.environment.production ? 'Production' : 'Development'], ['Demo credentials', h.environment.demoCredentialsEnabled ? 'Enabled (dev only)' : 'Disabled'], ['Email provider', h.environment.emailProvider], ['SMS provider', h.environment.smsProvider], ['Public URL', h.environment.publicUrl], ['Load average', h.host.loadavg.join(' / ')]]} />
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Migrations</p>{h.migrations.map((m: any) => <p key={m.name} className="font-mono text-xs">{m.name} · {fDateTime(m.applied_at)}</p>)}</div></Card>
          </div>
        </div>
      ) : <Skeleton className="h-64" />)}
      {tab === 'sessions' && (
        <Card><CardHeader title="Active sessions" subtitle="Sessions expire after the configured idle timeout." />
          <DataTable rows={sessions.data} loading={sessions.loading} rowKey="id" dense columns={[
            { key: 'u', header: 'User', render: (s: any) => <div><p className="font-medium">{s.name}</p><p className="text-xs text-slate-500">@{s.username} · {s.role}</p></div> },
            { key: 'ip', header: 'IP', render: (s: any) => <span className="font-mono text-xs">{s.ip}</span> }, { key: 'ua', header: 'Device', render: (s: any) => <span className="line-clamp-1 max-w-[280px] text-xs text-slate-500">{s.user_agent}</span> },
            { key: 'seen', header: 'Last seen', render: (s: any) => <span className="text-xs">{relative(s.last_seen_at)}</span> }, { key: 'exp', header: 'Expires', render: (s: any) => <span className="text-xs">{fDateTime(s.expires_at)}</span> },
            { key: 'a', header: '', render: (s: any) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={async () => { await del(`/api/system/sessions/${s.id}`); toast.success('Session revoked'); sessions.reload(); }}>Revoke</Button><Button size="sm" variant="ghost" icon={LuLogOut} className="text-red-600" onClick={async () => { const r = await post(`/api/system/users/${s.user_id}/signout`); toast.success(`Signed out ${r.revoked} session(s)`); sessions.reload(); }}>Sign out everywhere</Button></div> },
          ]} />
        </Card>
      )}
      {tab === 'jobs' && (
        <div className="grid gap-4 md:grid-cols-2">
          {[['certification-expiry', 'Certification expiry notices', 'Notify officials whose certification expires within the warning window (also runs automatically every 6 hours).'],
            ['assignment-reminders', 'Upcoming assignment reminders', 'Remind officials with accepted assignments within the reminder lead time.'],
            ['report-reminders', 'Match report reminders', 'Remind center referees with due or overdue reports.'],
            ['outbox-flush', 'Deliver outbox', 'Process queued email/SMS (simulated unless a provider is configured; runs every minute).'],
            ['retention-purge', 'Apply data retention', 'Delete read notifications, old outbox entries and expired sessions per retention settings. Audit logs are kept.']].map(([k, t, d]) => (
            <Card key={k} className="flex items-start justify-between gap-4 p-5"><div><p className="font-semibold">{t}</p><p className="mt-1 text-sm text-slate-500">{d}</p></div><Button icon={LuPlay} loading={busy === k} onClick={() => runJob(k, t)}>Run</Button></Card>
          ))}
        </div>
      )}
      {tab === 'permissions' && <Card className="px-6"><PermissionMatrix /></Card>}
      {me?.demo && tab === 'demo' && (
        <Card className="p-6">
          <div className="flex items-start gap-4"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 dark:bg-red-500/15"><LuTriangleAlert className="size-5" /></span>
            <div className="flex-1">
              <h3 className="font-display text-lg font-semibold">Reset demonstration environment</h3>
              <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-300">Deletes <b>all</b> data and regenerates the deterministic demonstration dataset (450 accounts, 1,500 games, 5,000+ assignments, payments, reports and more) with dates relative to today. All users — including you — are signed out. This is only available to super administrators and is disabled in production unless explicitly allowed.</p>
              <Button className="mt-4" variant="danger" icon={LuDatabase} loading={busy === 'reset'} onClick={async () => {
                const { ok, reason } = await confirm({ title: 'Reset all demonstration data?', body: 'This cannot be undone.', tone: 'danger', typeToConfirm: 'RESET DEMO DATA', confirmLabel: 'Reset everything' });
                if (!ok) return;
                setBusy('reset');
                try { const r = await post('/api/system/reset-demo', { confirm: 'RESET DEMO DATA' }); toast.success('Demonstration data rebuilt', r.message); setTimeout(() => logout(), 1500); } catch (e: any) { toast.error(e); setBusy(null); }
              }}>Reset demonstration data</Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

// ================= Help Center =================
const ARTICLES: { cat: string; title: string; body: string; roles?: string[] }[] = [
  { cat: 'Getting started', title: 'Signing in and securing your account', body: 'Sign in with your username or email. Enable two-factor authentication under My profile → Security using any authenticator app (Google Authenticator, 1Password, Authy). After 5 failed attempts your account is locked for 15 minutes.' },
  { cat: 'Getting started', title: 'Understanding roles', body: 'Super Administrators manage everything. Regional Administrators manage people, competitions and payments. Assignors build and publish crews for their competitions. League Administrators manage schedules, teams and venues. Mentors/Assessors evaluate referees. Referees manage availability, respond to assignments and file match reports.' },
  { cat: 'Referees', title: 'Accepting or declining an assignment', body: 'Published assignments appear on your dashboard and under Assignments → Awaiting response. Accept to confirm, or Decline with an optional reason. After accepting, you can request a release; your assignor must approve it.', roles: ['referee'] },
  { cat: 'Referees', title: 'Setting availability', body: 'Open Availability. Set a recurring weekly pattern (e.g. Saturdays 07:00–19:00), click any day on the calendar to override it, and add vacation periods. Automatic assigning never proposes you when you are unavailable.' },
  { cat: 'Referees', title: 'Filing a match report', body: 'After the match, open Match Reports (or the game) and complete the result, halftime score, cards, and any incidents. Save a draft at any time and submit before the deadline (24 hours by default). Send-offs require a misconduct report.' },
  { cat: 'Referees', title: 'Adding the schedule to your calendar', body: 'Use “Add to calendar (.ics)” on My assignments or the Calendar page. Import the file into Google Calendar, Apple Calendar or Outlook. Times are exported in UTC so they appear correctly in any time zone.' },
  { cat: 'Assigning', title: 'Assigning a crew', body: 'Open a game and click Assign on a position to search every official with suitability scores and conflict checks, or use the Assignments board to drag officials onto open positions. New assignments are drafts and stay private until you publish them.' },
  { cat: 'Assigning', title: 'Conflict warnings and hard restrictions', body: 'Hard restrictions (expired or suspended certification, missing safeguarding or background screening, age limits, declared conflicts of interest, overlapping matches, multiple positions in one match) can never be overridden. Warnings (rest period, travel time, daily workload, below-minimum classification, marked unavailable) can be overridden by authorized users with a documented reason that is stored in the audit log.' },
  { cat: 'Assigning', title: 'Automatic assigning', body: 'Assignments → Auto-assign previews the best conflict-free official for every open position in a date range, tournament, competition or game. Each proposal has a 0–100 suitability score with an explanation. Applying creates drafts you can review, publish, or undo from the history list.' },
  { cat: 'Assigning', title: 'Publishing and release requests', body: 'Publish drafts per game, per day on the board, or all at once. Officials are notified in-app (and by email/SMS when configured). Release requests appear under Assignments → Release requests.' },
  { cat: 'Payments', title: 'How payments are generated', body: 'Accepting an assignment creates a fee record (Pending Match Completion). When a game is completed (report approved or status set), fees move to Pending Approval. Approve individually or in bulk, group them into batches, then mark the batch paid with the external payment reference. RefereeHQ tracks the workflow; fund transfers are completed through your organization’s payment process.' },
  { cat: 'Payments', title: 'Disputing a payment', body: 'Referees can dispute any payment from My earnings. Administrators resolve disputes by approving, adjusting the amount, or rejecting with a note.' },
  { cat: 'Safeguarding', title: 'Youth officials (under 18)', body: 'Contact details of officials under 18 are hidden from everyone except administrators. Any message thread that includes a youth official automatically copies the organization’s safeguarding contacts. Adult officials on youth matches must have completed safeguarding training when the eligibility rule is enabled.' },
  { cat: 'Administration', title: 'Time zones and daylight saving', body: 'All times are stored in UTC and displayed in the organization time zone (America/Phoenix by default). Arizona does not observe daylight saving time, so kickoff times never shift in March or November.' },
  { cat: 'Administration', title: 'Audit trail', body: 'Every administrative change — assignments, overrides, fee changes, payments, certifications, permissions and settings — is written to an append-only audit log with the acting user, timestamp, before/after values and reason.' },
];
export function HelpPage() {
  const { me } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(ARTICLES[0].title);
  const [msg, setMsg] = useState({ subject: '', body: '' });
  const list = ARTICLES.filter((a) => !q || (a.title + a.body + a.cat).toLowerCase().includes(q.toLowerCase()));
  const cats = [...new Set(list.map((a) => a.cat))];
  return (
    <div>
      <PageHeader title="Help Center" subtitle="Guides for officials, assignors and administrators." />
      <div className="relative mb-6 overflow-hidden rounded-2xl bg-navy-900 px-6 py-8 text-white">
        <div className="absolute -right-12 -top-20 size-72 rounded-full bg-brand-600/30 blur-3xl" />
        <p className="relative font-display text-xl font-semibold">How can we help, {me!.user.first_name}?</p>
        <div className="relative mt-4 max-w-xl"><SearchInput value={q} onChange={setQ} placeholder="Search help articles…" /></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          {list.length === 0 && <Card><EmptyState icon={LuBookOpen} title="No articles match" body="Try different words, or contact support." /></Card>}
          {cats.map((c) => (
            <Card key={c}><CardHeader title={c} icon={LuBookOpen} />
              <ul className="divide-y divide-line dark:divide-white/5">{list.filter((a) => a.cat === c).map((a) => (
                <li key={a.title}>
                  <button className="flex w-full items-center justify-between px-5 py-3 text-left text-sm font-medium hover:bg-slate-50 dark:hover:bg-white/3" aria-expanded={open === a.title} onClick={() => setOpen(open === a.title ? null : a.title)}>{a.title}<LuChevronDown className={cx('size-4 text-slate-400 transition', open === a.title && 'rotate-180')} /></button>
                  {open === a.title && <p className="px-5 pb-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{a.body}</p>}
                </li>
              ))}</ul>
            </Card>
          ))}
        </div>
        <div className="space-y-5">
          <Card><CardHeader title="Contact support" icon={LuLifeBuoy} subtitle="Sends a message to your organization's administrators" />
            <div className="space-y-3 p-5">
              <Field label="Subject"><Input value={msg.subject} onChange={(e) => setMsg({ ...msg, subject: e.target.value })} /></Field>
              <Field label="How can we help?"><Textarea rows={5} value={msg.body} onChange={(e) => setMsg({ ...msg, body: e.target.value })} /></Field>
              <Button variant="primary" icon={LuSend} disabled={msg.subject.length < 2 || !msg.body.trim()} onClick={async () => { try { await post('/api/messages/threads', { subject: msg.subject, body: msg.body, kind: 'support' }); toast.success('Support request sent', 'You will find replies under Communications.'); setMsg({ subject: '', body: '' }); } catch (e: any) { toast.error(e); } }}>Send request</Button>
            </div>
          </Card>
          <Card className="p-5 text-sm"><p className="font-semibold">Keyboard shortcuts</p><p className="mt-2 text-slate-500"><kbd className="rounded border px-1">⌘/Ctrl K</kbd> Search · <kbd className="rounded border px-1">Esc</kbd> Close dialogs · <kbd className="rounded border px-1">⌘/Ctrl Enter</kbd> Send a reply</p></Card>
        </div>
      </div>
    </div>
  );
}

// ================= My profile =================
export function ProfilePage() {
  const { me, refresh, logout } = useAuth();
  const toast = useToast();
  const u = me!.user;
  const [f, setF] = useState<any>({ first_name: u.first_name, last_name: u.last_name, email: u.email, phone: u.phone ?? '', city: u.city ?? '', state: u.state ?? '', avatar_color: u.avatar_color });
  const [prefs, setPrefs] = useState<any>(u.notification_prefs ?? {});
  const [pw, setPw] = useState({ current: '', password: '', confirm: '' });
  const [tfa, setTfa] = useState<any>(null);
  const [code, setCode] = useState('');
  const [disablePw, setDisablePw] = useState('');
  const sessions = useApi<any>('/api/me/sessions');
  return (
    <div>
      <PageHeader title="My profile" subtitle="Personal details, notification preferences and account security." actions={u.referee_code && <Link to={`/referees/${u.id}`}><Button>Referee record</Button></Link>} />
      <Card className="px-6">
        <Section title="Personal information" description={u.is_minor ? 'As an official under 18, your contact details are visible only to administrators.' : 'Visible to administrators and assignors.'} actions={<Button size="sm" variant="primary" icon={LuSave} onClick={async () => { try { await patch('/api/me', { ...f, phone: f.phone || null, city: f.city || null, state: f.state || null }); toast.success('Profile saved'); refresh(); } catch (e: any) { toast.error(e); } }}>Save</Button>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="First name"><Input value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} /></Field>
            <Field label="Last name"><Input value={f.last_name} onChange={(e) => setF({ ...f, last_name: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <Field label="City"><Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
            <Field label="State"><Input maxLength={2} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value.toUpperCase() })} /></Field>
            <Field label="Avatar color"><div className="flex items-center gap-3"><Avatar name={`${f.first_name} ${f.last_name}`} color={f.avatar_color} /><Input type="color" className="!h-10 !w-20 !p-1" value={f.avatar_color} onChange={(e) => setF({ ...f, avatar_color: e.target.value })} /></div></Field>
            <Field label="Role"><Input disabled value={u.role_name} /></Field>
          </div>
        </Section>
        <Section title="Notification preferences" description="Choose how you hear about activity. Urgent cancellations may still be sent." actions={<Button size="sm" variant="primary" icon={LuSave} onClick={async () => { try { await patch('/api/me', { notification_prefs: prefs }); toast.success('Preferences saved'); refresh(); } catch (e: any) { toast.error(e); } }}>Save</Button>}>
          <div className="space-y-4">
            <Toggle checked={prefs.email !== false} onChange={(v) => setPrefs({ ...prefs, email: v })} label="Email" description="Simulated unless your organization configured a provider" />
            <Toggle checked={!!prefs.sms} onChange={(v) => setPrefs({ ...prefs, sms: v })} label="SMS" description="Requires a phone number" />
            <Toggle checked={prefs.assignment !== false} onChange={(v) => setPrefs({ ...prefs, assignment: v })} label="Assignment offers and changes" />
            <Toggle checked={prefs.reminders !== false} onChange={(v) => setPrefs({ ...prefs, reminders: v })} label="Reminders" />
            <Toggle checked={prefs.announcements !== false} onChange={(v) => setPrefs({ ...prefs, announcements: v })} label="Announcements" />
          </div>
        </Section>
        <Section title="Password" description="Changing your password signs out your other sessions.">
          <div className="grid max-w-md gap-3">
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password"><Input type="password" autoComplete="new-password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} /></Field>
            <Field label="Confirm new password" error={pw.confirm && pw.confirm !== pw.password ? 'Passwords do not match' : null}><Input type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            <Button variant="primary" className="justify-self-start" disabled={!pw.current || !pw.password || pw.password !== pw.confirm} onClick={async () => { try { await post('/api/auth/change-password', { current: pw.current, password: pw.password }); toast.success('Password changed'); setPw({ current: '', password: '', confirm: '' }); } catch (e: any) { toast.error(e); } }}>Change password</Button>
          </div>
        </Section>
        <Section title="Two-factor authentication" description="Require a 6-digit code from an authenticator app at sign-in.">
          {u.totp_enabled ? (
            <div className="max-w-md space-y-3"><Badge tone="green" icon={LuCheck}>Enabled</Badge><Field label="Confirm with your password to disable"><Input type="password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></Field><Button variant="danger" disabled={!disablePw} onClick={async () => { try { await post('/api/auth/2fa/disable', { password: disablePw }); toast.success('Two-factor disabled'); refresh(); } catch (e: any) { toast.error(e); } }}>Disable two-factor</Button></div>
          ) : tfa ? (
            <div className="max-w-md space-y-3">
              <p className="text-sm">Add this key to your authenticator app, then enter the current code.</p>
              <div className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 font-mono text-sm tracking-wider dark:bg-white/8"><span className="flex-1 break-all">{tfa.secret}</span><button aria-label="Copy" onClick={() => { navigator.clipboard?.writeText(tfa.secret); toast.success('Copied'); }}><LuCopy className="size-4" /></button></div>
              <p className="break-all text-xs text-slate-500">{tfa.otpauth}</p>
              <Field label="Verification code"><Input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" /></Field>
              <Button variant="primary" onClick={async () => { try { await post('/api/auth/2fa/enable', { code }); toast.success('Two-factor enabled'); setTfa(null); refresh(); } catch (e: any) { toast.error(e); } }}>Verify & enable</Button>
            </div>
          ) : <Button icon={LuSmartphone} onClick={async () => setTfa(await post('/api/auth/2fa/setup'))}>Set up two-factor</Button>}
        </Section>
        <Section title="Active sessions" description="Devices currently signed in to your account." actions={<Button size="sm" onClick={async () => { const r = await post('/api/me/sessions/revoke-others'); toast.success(`Signed out ${r.revoked} other session(s)`); sessions.reload(); }}>Sign out other sessions</Button>}>
          <ul className="divide-y divide-line rounded-xl border border-line dark:divide-white/8 dark:border-white/8">{(sessions.data ?? []).map((s: any, i: number) => <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"><span className="min-w-0"><span className="block truncate">{s.user_agent}</span><span className="text-xs text-slate-500">{s.ip} · last active {relative(s.last_seen_at)}</span></span>{s.current && <Badge tone="green">This device</Badge>}</li>)}</ul>
          <Button className="mt-4" variant="ghost" icon={LuLogOut} onClick={logout}>Sign out</Button>
        </Section>
      </Card>
    </div>
  );
}
