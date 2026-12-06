import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LuPenLine, LuInbox, LuArchive, LuMail, LuMailOpen, LuSend, LuShieldCheck, LuMegaphone, LuPin, LuTrash2, LuPencil, LuDownload, LuPrinter, LuUpload, LuFileText, LuFolderOpen, LuChartColumn, LuArrowLeft, LuTriangleAlert, LuCloudRain, LuMapPin, LuSiren, LuBell } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, patch, del, qs, download, fileToBase64 } from '../lib/api';
import { on } from '../lib/realtime';
import { Link, useNavigate, useQueryState, useQueryParams } from '../lib/router';
import { cx, fDate, fDateTime, relative, humanize, num, money, pct, addDays, todayYmd } from '../lib/format';
import {
  Avatar, Badge, Button, Card, CardHeader, Checkbox, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, Modal, MultiSelect, PageHeader, Pagination,
  SearchInput, SearchSelect, Segmented, Select, Skeleton, StatTile, StatusBadge, Tabs, Textarea, Toggle, useConfirm, useToast,
} from '../ui/core';
import { BarChart, LineChart, DonutChart } from '../ui/charts';
import { refreshBadges } from '../layout/Shell';

const KIND_ICON: Record<string, any> = { emergency: LuSiren, weather: LuCloudRain, venue: LuMapPin, reminder: LuBell, organization: LuMegaphone };

function Compose({ open, onClose, onSent, initial }: { open: boolean; onClose: () => void; onSent: (id: number) => void; initial?: any }) {
  const { can } = useAuth();
  const toast = useToast();
  const meta = useApi<any>(open && can('messages.broadcast') ? '/api/meta' : null);
  const [target, setTarget] = useState('direct');
  const [kind, setKind] = useState('direct');
  const [users, setUsers] = useState<any[]>([]);
  const [opts, setOpts] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [f, setF] = useState<any>({ subject: '', body: '', role: 'referee', email: true, sms: false });
  useEffect(() => { if (open) { setTarget(initial?.target ?? 'direct'); setKind(initial?.kind ?? 'direct'); setUsers(initial?.users ?? []); setF({ subject: initial?.subject ?? '', body: '', role: 'referee', email: true, sms: false, game_id: initial?.game_id, competition_id: undefined, tournament_id: undefined }); } }, [open, initial]);
  useEffect(() => { if (!open) return; const t = setTimeout(() => fetch(`/api/messages/recipients?q=${encodeURIComponent(search)}`).then((r) => r.json()).then((rows) => setOpts((prev) => { const m = new Map(prev.map((x: any) => [x.id, x])); rows.forEach((x: any) => m.set(x.id, x)); return [...m.values()]; })), 200); return () => clearTimeout(t); }, [search, open]);
  useEffect(() => { if (initial?.users?.length) fetch(`/api/referees/${initial.users[0]}`).then((r) => r.json()).then((d) => d.person && setOpts((p) => [...p, { id: d.person.id, name: `${d.person.first_name} ${d.person.last_name}`, role: d.person.role_name }])); }, [initial]);
  const send = async () => {
    const body: any = { subject: f.subject, body: f.body, kind: target === 'direct' ? (users.length > 1 ? 'group' : 'direct') : kind, email: f.email, sms: f.sms };
    if (target === 'direct') body.user_ids = users;
    if (target === 'role') body.role = f.role;
    if (target === 'all') body.all = true;
    if (target === 'competition') body.competition_id = Number(f.competition_id);
    if (target === 'tournament') body.tournament_id = Number(f.tournament_id);
    if (target === 'crew') body.game_id = Number(f.game_id);
    if (target === 'support') body.kind = 'support';
    try { const r = await post('/api/messages/threads', body); toast.success(`Message sent to ${r.recipients} recipient(s)`, r.safeguardingCopy ? 'A safeguarding contact was copied because a youth official is included.' : undefined); onSent(r.id); } catch (e: any) { toast.error(e); }
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="New message" icon={LuPenLine} footer={<><span className="mr-auto text-xs text-slate-500">Email/SMS are simulated unless a provider is configured.</span><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={LuSend} disabled={f.subject.trim().length < 2 || !f.body.trim() || (target === 'direct' && !users.length)} onClick={send}>Send</Button></>}>
      <div className="space-y-4">
        <Segmented size="sm" value={target} onChange={setTarget} options={[{ value: 'direct', label: 'People' }, ...(can('messages.broadcast') ? [{ value: 'crew', label: 'Match crew' }, { value: 'tournament', label: 'Tournament' }, { value: 'competition', label: 'Competition' }, { value: 'role', label: 'Role' }, { value: 'all', label: 'Organization' }] : [{ value: 'support', label: 'Admin support' }])]} />
        {target === 'direct' && <Field label="Recipients"><MultiSelect options={opts.map((o: any) => ({ value: o.id, label: `${o.name}${o.is_minor ? ' (U18)' : ''}`, sub: o.role }))} values={users} onChange={setUsers} placeholder="Search people…" onSearch={setSearch} /></Field>}
        {target === 'crew' && <Field label="Game ID" hint="Message the published crew of a game (open a game and choose “Message crew” to prefill)"><Input type="number" value={f.game_id ?? ''} onChange={(e) => setF({ ...f, game_id: e.target.value })} /></Field>}
        {target === 'tournament' && <Field label="Tournament"><SearchSelect options={(meta.data?.tournaments ?? []).map((t: any) => ({ value: t.id, label: t.name }))} value={f.tournament_id} onChange={(v) => setF({ ...f, tournament_id: v })} /></Field>}
        {target === 'competition' && <Field label="Competition" hint="Officials assigned in this competition during the last 30 days and upcoming"><SearchSelect options={(meta.data?.competitions ?? []).map((t: any) => ({ value: t.id, label: t.name }))} value={f.competition_id} onChange={(v) => setF({ ...f, competition_id: v })} /></Field>}
        {target === 'role' && <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{['referee', 'assignor', 'mentor', 'league_admin', 'regional_admin'].map((r) => <option key={r} value={r}>{humanize(r)}s</option>)}</Select></Field>}
        {target !== 'direct' && target !== 'support' && can('messages.broadcast') && <Field label="Message type"><Select value={kind} onChange={(e) => setKind(e.target.value)}><option value="group">General</option><option value="reminder">Assignment reminder</option><option value="weather">Weather update</option><option value="venue">Venue change</option><option value="emergency">Emergency cancellation notice</option>{target === 'all' && <option value="organization">Organization-wide announcement</option>}{target === 'crew' && <option value="crew">Crew message</option>}{target === 'tournament' && <option value="tournament">Tournament announcement</option>}{target === 'competition' && <option value="competition">Competition announcement</option>}</Select></Field>}
        <Field label="Subject"><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <Field label="Message"><Textarea rows={7} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <div className="flex flex-wrap gap-6"><Checkbox checked={f.email} onChange={(v) => setF({ ...f, email: v })} label="Also email (per recipient preferences)" /><Checkbox checked={f.sms} onChange={(v) => setF({ ...f, sms: v })} label="Also SMS (urgent types always try SMS)" /></div>
        <p className="flex items-start gap-2 rounded-lg bg-blue-50 p-3 text-xs text-blue-900 dark:bg-blue-500/10 dark:text-blue-200"><LuShieldCheck className="mt-0.5 size-4 shrink-0" />Safeguarding: conversations that include an official under 18 are automatically copied to the organization's safeguarding contacts, and minors' contact details are never exposed.</p>
      </div>
    </Modal>
  );
}

export function CommunicationsPage() {
  const { me, can } = useAuth();
  const toast = useToast();
  const params = useQueryParams();
  const navigate = useNavigate();
  const [folder, setFolder] = useQueryState('folder', 'inbox');
  const [q, setQ] = useQueryState('q', '');
  const [threadId, setThreadId] = useQueryState('thread', '');
  const [tab, setTab] = useQueryState('tab', 'inbox');
  const list = useApi<any>(tab === 'inbox' ? `/api/messages/threads${qs({ folder, q, pageSize: 50 })}` : null, { keepPrevious: true, live: ['messages'] });
  const thread = useApi<any>(threadId ? `/api/messages/threads/${threadId}` : null, { live: ['messages'] });
  const outbox = useApi<any>(tab === 'outbox' ? '/api/outbox?pageSize=100' : null);
  const [compose, setCompose] = useState<any>(null);
  const [reply, setReply] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { const c = params.get('compose'); if (c) setCompose({ target: c === 'crew' ? 'crew' : 'direct', kind: c === 'crew' ? 'crew' : 'direct', users: params.get('to') ? [Number(params.get('to'))] : [], game_id: params.get('game_id') ?? undefined }); }, []); // eslint-disable-line
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); if (thread.data) { refreshBadges(); list.reload(); } }, [thread.data]); // eslint-disable-line
  useEffect(() => on('notification', () => list.reload()), []); // eslint-disable-line
  const t = thread.data;
  return (
    <div>
      <PageHeader title="Communications" subtitle="Messages, crew notices and delivery status." actions={<Button variant="primary" icon={LuPenLine} onClick={() => setCompose({})}>New message</Button>} />
      {can('messages.broadcast') && <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ key: 'inbox', label: 'Inbox', icon: LuInbox }, { key: 'outbox', label: 'Email & SMS outbox', icon: LuSend }]} />}
      {tab === 'inbox' && (
        <Card className="grid min-h-[620px] overflow-hidden lg:grid-cols-[380px_1fr]">
          <div className={cx('flex flex-col border-r border-line dark:border-white/8', threadId && 'hidden lg:flex')}>
            <div className="space-y-2 border-b border-line p-3 dark:border-white/8">
              <SearchInput value={q} onChange={setQ} placeholder="Search messages…" />
              <Segmented size="sm" value={folder} onChange={setFolder} options={[{ value: 'inbox', label: 'Inbox' }, { value: 'unread', label: 'Unread' }, { value: 'sent', label: 'Started by me' }, { value: 'archived', label: 'Archived' }]} />
            </div>
            <ul className="flex-1 divide-y divide-line overflow-y-auto dark:divide-white/5">
              {list.loading && !list.data && <li className="p-3"><Skeleton className="h-40" /></li>}
              {list.data?.rows.length === 0 && <li><EmptyState icon={LuInbox} title="No conversations" /></li>}
              {list.data?.rows.map((th: any) => { const I = KIND_ICON[th.kind]; return (
                <li key={th.id}>
                  <button onClick={() => setThreadId(String(th.id))} className={cx('flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/3', String(th.id) === threadId && 'bg-brand-50 dark:bg-brand-500/10')}>
                    <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', th.unread ? 'bg-brand-600' : 'bg-transparent')} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2"><span className={cx('truncate text-sm', th.unread ? 'font-semibold' : 'font-medium')}>{I && <I className="mr-1 inline size-3.5 text-orange-500" />}{th.subject}</span><span className="shrink-0 text-[11px] text-slate-400">{relative(th.last_message_at)}</span></span>
                      <span className="block truncate text-xs text-slate-500">{th.names ?? 'You'}{th.participants > 4 ? ` +${th.participants - 4}` : ''}</span>
                      <span className="mt-0.5 block truncate text-xs text-slate-400">{th.last_sender}: {th.preview}</span>
                    </span>
                  </button>
                </li>); })}
            </ul>
          </div>
          <div className={cx('flex min-w-0 flex-col', !threadId && 'hidden lg:flex')}>
            {!threadId ? <EmptyState className="m-auto" icon={LuMail} title="Select a conversation" body="Or start a new message." /> : thread.error ? <ErrorState error={thread.error} className="m-4" /> : !t ? <Skeleton className="m-4 h-64" /> : (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 dark:border-white/8">
                  <button className="lg:hidden" onClick={() => setThreadId('')} aria-label="Back"><LuArrowLeft className="size-5" /></button>
                  <div className="min-w-0 flex-1"><h2 className="truncate font-display font-semibold">{t.thread.subject}</h2><p className="truncate text-xs text-slate-500">{humanize(t.thread.kind)} · {t.participants.length} participants{t.thread.game_number && <> · <Link className="link" to={`/games/${t.thread.game_id}`}>{t.thread.game_number}</Link></>}</p></div>
                  {t.thread.safeguarding_copy && <Badge tone="blue" icon={LuShieldCheck}>Safeguarding copy</Badge>}
                  <Button size="sm" variant="ghost" icon={LuMailOpen} onClick={async () => { await post(`/api/messages/threads/${threadId}/state`, { unread: true }); setThreadId(''); list.reload(); refreshBadges(); }}>Mark unread</Button>
                  <Button size="sm" variant="ghost" icon={LuArchive} onClick={async () => { await post(`/api/messages/threads/${threadId}/state`, { archived: folder !== 'archived' }); toast.success(folder === 'archived' ? 'Moved to inbox' : 'Archived'); setThreadId(''); list.reload(); }}>{folder === 'archived' ? 'Unarchive' : 'Archive'}</Button>
                </div>
                <div className="flex-1 space-y-4 overflow-y-auto bg-slate-50/50 px-5 py-4 dark:bg-white/2">
                  {t.messages.map((m: any) => { const mine = m.sender_id === me!.user.id; return (
                    <div key={m.id} className={cx('flex gap-2.5', mine && 'flex-row-reverse')}>
                      <Avatar name={m.sender_name} color={m.avatar_color} size={30} />
                      <div className={cx('max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs', mine ? 'rounded-tr-sm bg-brand-600 text-white' : 'rounded-tl-sm border border-line bg-white dark:border-white/10 dark:bg-navy-850')}>
                        <p className={cx('mb-0.5 text-[11px] font-semibold', mine ? 'text-brand-100' : 'text-slate-500')}>{m.sender_name} · {fDateTime(m.created_at)}</p>
                        <p className="whitespace-pre-wrap">{m.body}</p>
                      </div>
                    </div>); })}
                  <div ref={endRef} />
                </div>
                {t.delivery.length > 0 && <p className="border-t border-line px-5 py-1.5 text-[11px] text-slate-500 dark:border-white/8">Delivery: {t.delivery.map((d: any) => `${d.n} ${d.channel} ${d.status}`).join(' · ')}</p>}
                <form className="flex items-end gap-2 border-t border-line p-3 dark:border-white/8" onSubmit={async (e) => { e.preventDefault(); if (!reply.trim()) return; try { await post(`/api/messages/threads/${threadId}/reply`, { body: reply }); setReply(''); thread.reload(); } catch (err: any) { toast.error(err); } }}>
                  <Textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply…" aria-label="Reply" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
                  <Button type="submit" variant="primary" icon={LuSend} disabled={!reply.trim()}>Send</Button>
                </form>
              </>
            )}
          </div>
        </Card>
      )}
      {tab === 'outbox' && (
        <Card><CardHeader title="Email & SMS outbox" subtitle={outbox.data?.note} />
          <DataTable rows={outbox.data?.rows} loading={outbox.loading} dense columns={[
            { key: 'c', header: 'When', render: (o: any) => <span className="text-xs">{fDateTime(o.created_at)}</span> }, { key: 'ch', header: 'Channel', render: (o: any) => <Badge tone={o.channel === 'sms' ? 'purple' : 'blue'}>{o.channel.toUpperCase()}</Badge> },
            { key: 'to', header: 'Recipient', render: (o: any) => <div className="text-[13px]">{o.recipient}<p className="font-mono text-[11px] text-slate-500">{o.to_masked}</p></div> }, { key: 's', header: 'Subject', render: (o: any) => <span className="text-[13px]">{o.subject ?? '—'}</span> },
            { key: 'st', header: 'Delivery', render: (o: any) => <Badge tone={o.status === 'sent' ? 'green' : o.status === 'failed' ? 'red' : o.status === 'simulated' ? 'gray' : 'orange'}>{o.status === 'simulated' ? 'Simulated (not sent)' : o.status}</Badge> },
            { key: 'p', header: 'Provider', render: (o: any) => <span className="text-xs">{o.provider}{o.error && <span className="block text-red-600">{o.error}</span>}</span> },
          ]} />
        </Card>
      )}
      <Compose open={!!compose} initial={compose} onClose={() => setCompose(null)} onSent={(id) => { setCompose(null); setTab('inbox'); setFolder('inbox'); setThreadId(String(id)); list.reload(); }} />
    </div>
  );
}

// ================= Announcements =================
export function AnnouncementsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const meta = useApi<any>(can('announcements.manage') ? '/api/meta' : null);
  const [q, setQ] = useQueryState('q', '');
  const [aud, setAud] = useQueryState('audience', '');
  const [page, setPage] = useQueryState('page', '1');
  const { data, loading, error, reload } = useApi<any>(`/api/announcements${qs({ q, audience: aud, page })}`, { keepPrevious: true, live: ['announcements'] });
  const [form, setForm] = useState<any>(null);
  const save = async () => {
    const body = { title: form.title, body: form.body, audience: form.audience, competition_id: form.audience === 'competition' ? Number(form.competition_id) : null, tournament_id: form.audience === 'tournament' ? Number(form.tournament_id) : null, priority: form.priority, pinned: !!form.pinned, expires_at: form.expires_at || null, notify: !!form.notify };
    try { if (form.id) { const { notify, ...rest } = body; await patch(`/api/announcements/${form.id}`, rest); toast.success('Announcement updated'); } else { const r = await post('/api/announcements', body); toast.success('Announcement published', `${r.notified} people notified.`); } setForm(null); reload(); } catch (e: any) { toast.error(e); }
  };
  return (
    <div>
      <PageHeader title="Announcements" subtitle="Organization, competition and tournament announcements." actions={can('announcements.manage') && <Button variant="primary" icon={LuMegaphone} onClick={() => setForm({ audience: 'all', priority: 'normal', notify: true, title: '', body: '' })}>New announcement</Button>} />
      <div className="mb-4 flex flex-wrap gap-2"><SearchInput value={q} onChange={setQ} placeholder="Search announcements…" className="w-72" /><Select className="w-48" value={aud} onChange={(e) => setAud(e.target.value)} aria-label="Audience"><option value="">All audiences</option>{['all', 'referees', 'staff', 'competition', 'tournament'].map((a) => <option key={a} value={a}>{humanize(a)}</option>)}</Select></div>
      {error && <ErrorState error={error} onRetry={reload} />}
      <div className="space-y-3">
        {loading && !data && [1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}
        {data?.rows.length === 0 && <Card><EmptyState icon={LuMegaphone} title="No announcements" /></Card>}
        {data?.rows.map((a: any) => (
          <Card key={a.id} className={cx('p-5', a.priority === 'urgent' && 'border-red-300 dark:border-red-500/30', a.pinned && 'ring-1 ring-brand-300')}>
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="flex flex-wrap items-center gap-2 font-display text-[15px] font-semibold">{a.pinned && <LuPin className="size-4 text-brand-600" />}{a.title}{a.priority !== 'normal' && <Badge tone={a.priority === 'urgent' ? 'red' : 'orange'}>{humanize(a.priority)}</Badge>}<Badge>{a.audience === 'competition' ? a.competition : a.audience === 'tournament' ? a.tournament : humanize(a.audience)}</Badge></h3>
                <p className="mt-1 text-xs text-slate-500">{a.author} · {fDateTime(a.published_at)}{a.expires_at && ` · expires ${fDate(a.expires_at)}`}</p>
              </div>
              {can('announcements.manage') && <div className="flex gap-1"><Button size="sm" variant="ghost" icon={LuPin} onClick={async () => { await patch(`/api/announcements/${a.id}`, { pinned: !a.pinned }); reload(); }}>{a.pinned ? 'Unpin' : 'Pin'}</Button><Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setForm({ ...a, expires_at: a.expires_at?.slice(0, 10) ?? '' })}>Edit</Button><Button size="sm" variant="ghost" icon={LuTrash2} className="text-red-600" onClick={async () => { const { ok } = await confirm({ title: 'Delete announcement?', tone: 'danger' }); if (ok) { await del(`/api/announcements/${a.id}`); reload(); } }} /></div>}
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{a.body}</p>
          </Card>
        ))}
      </div>
      {data && data.total > 20 && <Card className="mt-3"><Pagination page={Number(page)} pageSize={20} total={data.total} onPage={(p) => setPage(String(p))} /></Card>}
      <Modal open={!!form} onClose={() => setForm(null)} size="lg" title={form?.id ? 'Edit announcement' : 'New announcement'} icon={LuMegaphone} footer={<><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="primary" disabled={!form?.title || form.title.length < 3 || !form.body || form.body.length < 3} onClick={save}>{form?.id ? 'Save' : 'Publish'}</Button></>}>
        {form && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Audience"><Select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}><option value="all">Entire organization</option><option value="referees">Referees</option><option value="staff">Staff</option><option value="competition">Competition officials</option><option value="tournament">Tournament officials</option></Select></Field>
          <Field label="Priority"><Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></Select></Field>
          {form.audience === 'competition' && <Field label="Competition" className="sm:col-span-2"><SearchSelect options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name }))} value={form.competition_id} onChange={(v) => setForm({ ...form, competition_id: v })} /></Field>}
          {form.audience === 'tournament' && <Field label="Tournament" className="sm:col-span-2"><SearchSelect options={(meta.data?.tournaments ?? []).map((c: any) => ({ value: c.id, label: c.name }))} value={form.tournament_id} onChange={(v) => setForm({ ...form, tournament_id: v })} /></Field>}
          <Field label="Message" className="sm:col-span-2"><Textarea rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
          <Field label="Expires (optional)"><Input type="date" value={form.expires_at ?? ''} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} /></Field>
          <div className="flex flex-col justify-end gap-2"><Toggle checked={!!form.pinned} onChange={(v) => setForm({ ...form, pinned: v })} label="Pin to top" />{!form.id && <Toggle checked={!!form.notify} onChange={(v) => setForm({ ...form, notify: v })} label="Notify audience" />}</div>
        </div>}
      </Modal>
    </div>
  );
}

// ================= Analytics =================
function fmtCell(v: any, type?: string) {
  if (v == null) return '—';
  if (type === 'money') return money(v);
  if (type === 'pct') return pct(v);
  if (type === 'number') return num(v);
  if (type === 'date') return String(v).length > 10 ? fDate(v) : v;
  return String(v);
}
export function AnalyticsPage({ reportKey }: { reportKey?: string }) {
  const navigate = useNavigate();
  const list = useApi<any>('/api/analytics');
  const meta = useApi<any>('/api/meta');
  const key = reportKey || 'referee-utilization';
  const [from, setFrom] = useQueryState('from', addDays(todayYmd(), -90));
  const [to, setTo] = useQueryState('to', addDays(todayYmd(), 30));
  const [comp, setComp] = useQueryState('competition_id', '');
  const [grade, setGrade] = useQueryState('grade', '');
  const [state, setState] = useQueryState('state', '');
  const [city, setCity] = useQueryState('city', '');
  const filters = { from, to, competition_id: comp, grade, state, city };
  const { data, loading, error, reload } = useApi<any>(`/api/analytics/${key}${qs(filters)}`, { keepPrevious: true });
  const groups = useMemo(() => { const m = new Map<string, any[]>(); for (const r of list.data ?? []) { if (!m.has(r.group)) m.set(r.group, []); m.get(r.group)!.push(r); } return [...m.entries()]; }, [list.data]);
  const chartRows = data?.rows?.slice(0, data.chart?.type === 'bar' || data.chart?.type === 'stacked' ? 25 : 200) ?? [];
  const isMoney = data?.columns?.find((c: any) => c.key === data?.chart?.series?.[0]?.key)?.type === 'money';
  return (
    <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
      <aside className="no-print">
        <h1 className="mb-3 font-display text-[22px] font-semibold tracking-tight">Analytics</h1>
        <nav className="space-y-4">{groups.map(([g, items]) => <div key={g}><p className="mb-1 px-2 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">{g}</p><ul>{items.map((r: any) => <li key={r.key}><Link to={`/analytics/${r.key}${location.search}`} className={cx('block rounded-lg px-2 py-1.5 text-sm', r.key === key ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5')}>{r.title}</Link></li>)}</ul></div>)}</nav>
      </aside>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-display text-xl font-semibold">{data?.title ?? '…'}</h2><p className="text-sm text-slate-500">{data?.description} All figures are calculated from live database records.</p></div>
          <div className="no-print flex gap-2"><Button icon={LuDownload} onClick={() => download(`/api/analytics/${key}${qs({ ...filters, format: 'csv' })}`)}>CSV</Button><Button icon={LuPrinter} onClick={() => window.print()}>Print</Button></div>
        </div>
        <Card className="no-print">
          <FilterBar>
            <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            <Field label="Competition"><SearchSelect className="w-56" placeholder="All" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} /></Field>
            <Field label="Classification"><Select className="w-48" value={grade} onChange={(e) => setGrade(e.target.value)}><option value="">All</option>{(meta.data?.grades ?? []).map((g: any) => <option key={g.key} value={g.key}>{g.name}</option>)}</Select></Field>
            <Field label="State"><Select className="w-24" value={state} onChange={(e) => setState(e.target.value)}><option value="">All</option>{['AZ', 'CA', 'NV', 'CO', 'TX', 'UT', 'NM', 'WA', 'OR', 'FL'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
            <Field label="Venue city"><Input className="!w-32" value={city} onChange={(e) => setCity(e.target.value)} /></Field>
          </FilterBar>
        </Card>
        {error ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            {data?.summary && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{data.summary.map((s: any) => <StatTile key={s.label} label={s.label} value={s.value} />)}</div>}
            <Card><div className="p-4">{loading && !data ? <Skeleton className="h-64" /> : data?.chart?.type === 'line' ? <LineChart height={280} data={chartRows} x={data.chart.x} series={data.chart.series} /> : <BarChart height={280} stacked={data?.chart?.type === 'stacked'} data={chartRows} x={data?.chart?.x} series={data?.chart?.series ?? []} format={isMoney ? (v: number) => money(v, { compact: true }) : undefined} />}</div></Card>
            <Card><DataTable rows={(data?.rows ?? []).map((r: any, i: number) => ({ ...r, __k: i }))} rowKey="__k" loading={loading} dense columns={(data?.columns ?? []).map((c: any) => ({ key: c.key, header: c.label, className: ['money', 'number', 'pct'].includes(c.type) ? 'tabular text-right' : '', headerClassName: ['money', 'number', 'pct'].includes(c.type) ? 'text-right' : '', render: (r: any) => fmtCell(r[c.key], c.type) }))} empty={<EmptyState icon={LuChartColumn} title="No data for these filters" />} /></Card>
          </>
        )}
      </div>
    </div>
  );
}

// ================= Documents =================
export function DocumentsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useQueryState('q', '');
  const [cat, setCat] = useQueryState('category', '');
  const [page, setPage] = useQueryState('page', '1');
  const { data, loading, error, reload } = useApi<any>(`/api/documents${qs({ q, category: cat, page })}`, { keepPrevious: true, live: ['documents'] });
  const [up, setUp] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <PageHeader title="Documents" subtitle="Policies, guides and forms shared with your officials." actions={can('documents.manage') && <Button variant="primary" icon={LuUpload} onClick={() => setUp({ category: 'General', visibility: 'all' })}>Upload document</Button>} />
      <Card>
        <FilterBar><SearchInput value={q} onChange={setQ} placeholder="Search documents…" className="flex-1" /><Select className="w-48" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{(data?.categories ?? []).map((c: any) => <option key={c.category} value={c.category}>{c.category} ({c.n})</option>)}</Select></FilterBar>
        <DataTable rows={data?.rows} loading={loading} error={error} onRetry={reload} columns={[
          { key: 't', header: 'Document', render: (d: any) => <div className="flex items-center gap-3"><span className="flex size-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15"><LuFileText className="size-4" /></span><div><a href={`/api/documents/${d.id}/download?inline=1`} target="_blank" rel="noreferrer" className="font-medium hover:text-brand-700">{d.title}</a><p className="text-xs text-slate-500">{d.file_name} · {Math.max(1, Math.ceil(d.size_bytes / 1024))} KB</p></div></div> },
          { key: 'c', header: 'Category', render: (d: any) => <Badge>{d.category}</Badge> }, { key: 'v', header: 'Visible to', render: (d: any) => <span className="text-xs">{d.visibility === 'all' ? 'Everyone' : d.visibility === 'staff' ? 'Staff' : d.visibility === 'admins' ? 'Administrators' : 'Owner'}</span> },
          { key: 'u', header: 'Uploaded', render: (d: any) => <span className="text-xs text-slate-500">{fDate(d.created_at)} · {d.uploaded_by_name}</span> },
          { key: 'a', header: '', render: (d: any) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" icon={LuDownload} onClick={() => download(`/api/documents/${d.id}/download`)}>Download</Button>{can('documents.manage') && <Button size="sm" variant="ghost" className="text-red-600" icon={LuTrash2} onClick={async () => { const { ok } = await confirm({ title: `Delete “${d.title}”?`, tone: 'danger' }); if (ok) { await del(`/api/documents/${d.id}`); toast.success('Deleted'); reload(); } }} />}</div> },
        ]} empty={<EmptyState icon={LuFolderOpen} title="No documents" />} />
        {data && <Pagination page={Number(page)} pageSize={25} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <Modal open={!!up} onClose={() => setUp(null)} title="Upload document" icon={LuUpload} footer={<><Button onClick={() => setUp(null)}>Cancel</Button><Button variant="primary" loading={busy} disabled={!up?.file || !up?.title} onClick={async () => {
        setBusy(true);
        try { await post('/api/documents', { title: up.title, category: up.category, description: up.description || null, file_name: up.file.name, mime_type: up.file.type || 'application/octet-stream', content_base64: await fileToBase64(up.file), visibility: up.visibility }); toast.success('Document uploaded'); setUp(null); reload(); } catch (e: any) { toast.error(e); } finally { setBusy(false); }
      }}>Upload</Button></>}>
        {up && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="File" hint="PDF, Office, image, text or CSV · max 5 MB" className="sm:col-span-2"><input type="file" onChange={(e) => { const file = e.target.files?.[0]; if (file) setUp({ ...up, file, title: up.title || file.name.replace(/\.[^.]+$/, '') }); }} className="block text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-700" /></Field>
          <Field label="Title" className="sm:col-span-2"><Input value={up.title ?? ''} onChange={(e) => setUp({ ...up, title: e.target.value })} /></Field>
          <Field label="Category"><Input value={up.category} onChange={(e) => setUp({ ...up, category: e.target.value })} list="doc-cats" /><datalist id="doc-cats">{['Policies', 'Guides', 'Safety', 'Finance', 'Venues', 'Forms', 'General'].map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Visible to"><Select value={up.visibility} onChange={(e) => setUp({ ...up, visibility: e.target.value })}><option value="all">Everyone</option><option value="staff">Staff only</option><option value="admins">Administrators only</option></Select></Field>
          <Field label="Description" className="sm:col-span-2"><Textarea value={up.description ?? ''} onChange={(e) => setUp({ ...up, description: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
