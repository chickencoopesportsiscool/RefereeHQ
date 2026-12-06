import React, { useState } from 'react';
import { LuCheck, LuDownload, LuLayers, LuPlus, LuPrinter, LuRefreshCw, LuPause, LuBan, LuPencil, LuTriangleAlert, LuWallet, LuBanknote, LuReceipt, LuFileText, LuScale } from 'react-icons/lu';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { post, patch, qs, download } from '../lib/api';
import { Link, useNavigate, useQueryState } from '../lib/router';
import { cx, fDate, fDateTime, fYmd, money, num, toCents, centsToInput, humanize, fFull } from '../lib/format';
import {
  Badge, Button, Card, CardHeader, DataTable, EmptyState, ErrorState, Field, FilterBar, Input, KeyValue, Menu, Modal, PageHeader, Pagination, SearchInput, SearchSelect, Select,
  Skeleton, StatTile, StatusBadge, Tabs, Textarea, useConfirm, useToast, type Column,
} from '../ui/core';
import { BarChart } from '../ui/charts';
import { refreshBadges } from '../layout/Shell';

const STATUSES = ['Estimated', 'Pending Match Completion', 'Pending Approval', 'Approved', 'Processing', 'Paid', 'On Hold', 'Disputed', 'Canceled'];
const KINDS = ['match_fee', 'travel', 'mileage', 'tournament_bonus', 'cancellation', 'adjustment'];
const monthLabel = (m: string) => new Date(m + '-15').toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

function MyEarnings() {
  const { me } = useAuth();
  const toast = useToast();
  const [page, setPage] = useQueryState('page', '1');
  const { data, loading, error, reload } = useApi<any>(`/api/payments/earnings/${me!.user.id}?page=${page}`, { keepPrevious: true, live: ['payments'] });
  const [dispute, setDispute] = useState<any>(null);
  const [reason, setReason] = useState('');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const s = data?.summary;
  return (
    <div className="space-y-5">
      <PageHeader title="My earnings" subtitle="Fees, reimbursements and payment history. Payments in this environment are simulated." actions={<><Button icon={LuDownload} onClick={() => download(`/api/payments/statement/${me!.user.id}.csv`)}>Download statement</Button><Link to={`/payments/invoice/${me!.user.id}`}><Button icon={LuReceipt}>Invoice</Button></Link></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile loading={!s} label="This week" value={money(s?.week_cents)} />
        <StatTile loading={!s} label="This month" value={money(s?.month_cents)} />
        <StatTile loading={!s} label="This year" value={money(s?.year_cents)} tone="teal" />
        <StatTile loading={!s} label="Lifetime paid" value={money(s?.lifetime_cents)} tone="green" icon={LuBanknote} />
        <StatTile loading={!s} label="Pending balance" value={money(s?.pending_cents)} tone="orange" icon={LuWallet} />
        <StatTile loading={!s} label="Scheduled (future games)" value={money(s?.scheduled_cents)} tone="slate" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card><CardHeader title="Monthly earnings" subtitle="Last 12 months" /><div className="p-4">{data ? <BarChart height={220} stacked data={data.monthly} x="month" xFormat={monthLabel} format={(v) => money(v, { compact: true })} series={[{ key: 'paid', label: 'Paid', color: '#16a34a' }, { key: 'pending', label: 'Pending', color: '#fbbf24' }]} /> : <Skeleton className="h-56" />}</div></Card>
        <Card><CardHeader title="Annual earnings" /><div className="p-4">{data ? <BarChart height={220} data={data.annual} x="year" format={(v) => money(v, { compact: true })} series={[{ key: 'cents', label: 'Earnings', color: '#2563eb' }]} /> : <Skeleton className="h-56" />}</div></Card>
      </div>
      <Card><CardHeader title="Payment history" />
        <DataTable rows={data?.rows} loading={loading} columns={[
          { key: 'd', header: 'Date', render: (p: any) => p.starts_at ? fDate(p.starts_at) : fDate(p.created_at) },
          { key: 'g', header: 'Game', render: (p: any) => p.game_id ? <Link to={`/games/${p.game_id}`} className="font-mono text-xs text-brand-600">{p.game_number}</Link> : '—' },
          { key: 'desc', header: 'Description', render: (p: any) => <span className="text-[13px]">{p.description ?? humanize(p.kind)}{p.adjustment_reason && <span className="block text-xs text-slate-500">{p.adjustment_reason}</span>}</span> },
          { key: 'a', header: 'Amount', render: (p: any) => <span className={cx('font-semibold tabular', p.amount_cents < 0 && 'text-red-600')}>{money(p.amount_cents)}</span> },
          { key: 's', header: 'Status', render: (p: any) => <StatusBadge status={p.status} /> },
          { key: 'r', header: 'Reference', render: (p: any) => <span className="font-mono text-xs text-slate-500">{p.external_ref ?? '—'}</span> },
          { key: 'x', header: '', render: (p: any) => !['Disputed', 'Canceled'].includes(p.status) && <Button size="sm" variant="ghost" icon={LuScale} onClick={() => { setDispute(p); setReason(''); }}>Dispute</Button> },
        ]} />
        {data && <Pagination page={Number(page)} pageSize={data.pageSize} total={data.total} onPage={(p) => setPage(String(p))} />}
      </Card>
      <Modal open={!!dispute} onClose={() => setDispute(null)} title="Dispute payment" size="sm" footer={<><Button onClick={() => setDispute(null)}>Cancel</Button><Button variant="primary" disabled={reason.trim().length < 10} onClick={async () => { try { await post(`/api/payments/${dispute.id}/dispute`, { reason }); toast.success('Dispute submitted', 'An administrator will review it.'); setDispute(null); reload(); } catch (e: any) { toast.error(e); } }}>Submit dispute</Button></>}>
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">{dispute?.description} · <b>{money(dispute?.amount_cents)}</b></p>
        <Field label="What is wrong with this payment?" hint="At least 10 characters"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}

function AdjustmentModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const refs = useApi<any>(open ? '/api/referees?pageSize=500&sort=name' : null);
  const toast = useToast();
  const [f, setF] = useState<any>({ kind: 'adjustment', amount: '', reason: '' });
  return (
    <Modal open={open} onClose={onClose} title="Create payment adjustment" icon={LuPlus} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.referee_id || toCents(f.amount) == null || f.reason.trim().length < 5} onClick={async () => {
      try { await post('/api/payments/adjustments', { referee_id: f.referee_id, amount_cents: toCents(f.amount), kind: f.kind, reason: f.reason }); toast.success('Adjustment created (pending approval)'); onDone(); onClose(); setF({ kind: 'adjustment', amount: '', reason: '' }); } catch (e: any) { toast.error(e); }
    }}>Create</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Official" className="sm:col-span-2"><SearchSelect options={(refs.data?.rows ?? []).map((r: any) => ({ value: r.id, label: `${r.first_name} ${r.last_name}`, sub: r.referee_code }))} value={f.referee_id} onChange={(v) => setF({ ...f, referee_id: v })} /></Field>
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="adjustment">Manual adjustment</option><option value="mileage">Mileage reimbursement</option><option value="travel">Travel reimbursement</option><option value="tournament_bonus">Tournament bonus</option></Select></Field>
        <Field label="Amount ($)" hint="Use a negative value for deductions"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="25.00" /></Field>
        <Field label="Documented reason (audited)" className="sm:col-span-2"><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function AdminPayments() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const meta = useApi<any>('/api/meta');
  const [tab, setTab] = useQueryState('tab', 'payments');
  const [q, setQ] = useQueryState('q', '');
  const [status, setStatus] = useQueryState('status', '');
  const [kind, setKind] = useQueryState('kind', '');
  const [comp, setComp] = useQueryState('competition_id', '');
  const [from, setFrom] = useQueryState('from', '');
  const [to, setTo] = useQueryState('to', '');
  const [page, setPage] = useQueryState('page', '1');
  const [pageSize, setPageSize] = useQueryState('pageSize', '50');
  const [sort, setSort] = useQueryState('sort', '');
  const [dir, setDir] = useQueryState('dir', '');
  const filters = { q, status, kind, competition_id: comp, from, to };
  const { data, loading, error, reload } = useApi<any>(tab === 'payments' ? `/api/payments${qs({ ...filters, page, pageSize, sort, dir })}` : null, { keepPrevious: true, live: ['payments'] });
  const batches = useApi<any>(tab === 'batches' ? '/api/payment-batches' : null, { live: ['payments'] });
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [adj, setAdj] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchName, setBatchName] = useState(`Payroll — ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`);
  const [resolve, setResolve] = useState<any>(null);
  const manage = can('payments.manage');
  const totals = Object.fromEntries((data?.totals ?? []).map((t: any) => [t.status, t]));
  const approve = async (ids: number[]) => { try { const r = await post('/api/payments/approve', { ids }); toast.success(`Approved ${r.approved} payment(s)`, money(r.total_cents)); setSel(new Set()); reload(); refreshBadges(); } catch (e: any) { toast.error(e); } };
  const setSt = async (ids: number[], st: string) => { const { ok, reason } = await confirm({ title: `Set ${ids.length} payment(s) to ${st}?`, reason: 'required', tone: st === 'Canceled' ? 'danger' : 'primary' }); if (!ok) return; try { const r = await post('/api/payments/status', { ids, status: st, reason }); toast.success(`${r.updated} updated`); setSel(new Set()); reload(); } catch (e: any) { toast.error(e); } };
  const cols: Column<any>[] = [
    { key: 'referee', header: 'Official', sortable: true, render: (p) => <div><Link to={`/referees/${p.referee_id}`} className="font-medium hover:text-brand-700" onClick={(e) => e.stopPropagation()}>{p.referee_name}</Link><p className="font-mono text-[11px] text-slate-500">{p.referee_code}</p></div> },
    { key: 'game', header: 'Game', sortable: true, render: (p) => p.game_id ? <div className="text-[13px]"><Link to={`/games/${p.game_id}`} className="font-mono text-xs text-brand-600">{p.game_number}</Link><p className="text-xs text-slate-500">{fDate(p.starts_at)} · {p.competition}</p></div> : <span className="text-xs text-slate-400">—</span> },
    { key: 'kind', header: 'Type', render: (p) => <div className="text-[13px]">{humanize(p.kind)}{p.position && <span className="ml-1 font-mono text-xs text-slate-500">{p.position}</span>}{(p.adjustment_reason || p.dispute_reason) && <p className={cx('max-w-[260px] truncate text-xs', p.dispute_reason ? 'text-red-600' : 'text-slate-500')} title={p.dispute_reason ?? p.adjustment_reason}>{p.dispute_reason ?? p.adjustment_reason}</p>}</div> },
    { key: 'amount', header: 'Amount', sortable: true, render: (p) => <span className={cx('font-semibold tabular', p.amount_cents < 0 && 'text-red-600')}>{money(p.amount_cents)}</span> },
    { key: 'status', header: 'Status', sortable: true, render: (p) => <StatusBadge status={p.status} /> },
    { key: 'batch', header: 'Batch', render: (p) => p.batch_id ? <Link to={`/payments/batches/${p.batch_id}`} className="text-xs text-brand-600 hover:underline">{p.batch_name}</Link> : <span className="text-xs text-slate-400">—</span> },
    ...(manage ? [{ key: 'a', header: '', render: (p: any) => (
      <Menu trigger={() => <Button size="sm" variant="ghost">Actions</Button>} items={[
        ['Pending Approval', 'On Hold'].includes(p.status) ? { label: 'Approve', icon: LuCheck, onClick: () => approve([p.id]) } : null,
        p.status === 'Disputed' ? { label: 'Resolve dispute', icon: LuScale, onClick: () => setResolve({ ...p, action: 'approve', note: '', amount: centsToInput(p.amount_cents) }) } : null,
        !['Paid', 'Processing', 'Canceled'].includes(p.status) ? { label: 'Adjust amount', icon: LuPencil, onClick: () => setEdit({ ...p, amount: centsToInput(p.amount_cents), reason: '' }) } : null,
        !['Paid', 'Processing', 'On Hold', 'Canceled'].includes(p.status) ? { label: 'Put on hold', icon: LuPause, onClick: () => setSt([p.id], 'On Hold') } : null,
        !['Paid', 'Processing', 'Canceled'].includes(p.status) ? { label: 'Cancel payment', icon: LuBan, danger: true, onClick: () => setSt([p.id], 'Canceled') } : null,
        { label: 'Invoice for official', icon: LuReceipt, to: `/payments/invoice/${p.referee_id}${p.batch_id ? `?batch_id=${p.batch_id}` : ''}` },
      ]} />) }] : []),
  ];
  return (
    <div>
      <PageHeader title="Payments" subtitle="Simulated payment records — no money moves unless a payment provider is configured."
        actions={<>
          <Button icon={LuDownload} onClick={() => download(`/api/payments/export.csv${qs(filters)}`)}>Export report</Button>
          {manage && <Button icon={LuRefreshCw} onClick={async () => { const r = await post('/api/payments/generate'); toast.success(`Generated ${r.created} payment record(s)`, `${r.moved} moved to Pending Approval for completed games.`); reload(); }}>Generate from completed games</Button>}
          {manage && <Button icon={LuPlus} onClick={() => setAdj(true)}>Adjustment</Button>}
          {manage && <Button variant="primary" icon={LuLayers} onClick={() => setBatchOpen(true)}>Create batch</Button>}
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {['Pending Approval', 'Approved', 'Processing', 'Paid', 'Disputed', 'On Hold'].map((s) => (
          <button key={s} onClick={() => { setTab('payments'); setStatus(status === s ? '' : s); }} className={cx('card px-4 py-3 text-left transition hover:shadow-pop', status === s && 'ring-2 ring-brand-500')}>
            <p className="flex items-center justify-between text-xs text-slate-500">{s}<StatusBadge status={s} className="opacity-0" /></p>
            <p className="font-display text-xl font-semibold tabular">{money(totals[s]?.cents ?? 0, { compact: true })}</p>
            <p className="text-xs text-slate-500">{num(totals[s]?.n ?? 0)} records{status && status !== s ? ' (filtered)' : ''}</p>
          </button>
        ))}
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ key: 'payments', label: 'Payment records' }, { key: 'batches', label: 'Payment batches' }]} />
      {tab === 'payments' && (
        <Card>
          <FilterBar>
            <SearchInput value={q} onChange={setQ} placeholder="Official, game #, reference…" className="flex-1" />
            <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
            <Select className="w-44" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type"><option value="">All types</option>{KINDS.map((k) => <option key={k} value={k}>{humanize(k)}</option>)}</Select>
            <SearchSelect className="w-52" placeholder="All competitions" options={(meta.data?.competitions ?? []).map((c: any) => ({ value: c.id, label: c.name }))} value={comp} onChange={(v) => setComp(v ? String(v) : '')} />
            <Input type="date" className="!w-auto" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" className="!w-auto" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
          </FilterBar>
          {sel.size > 0 && manage && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/70 px-4 py-2 dark:border-white/8 dark:bg-brand-500/10">
              <span className="text-sm font-semibold">{sel.size} selected</span>
              <Button size="sm" variant="success" icon={LuCheck} onClick={() => approve([...sel])}>Approve selected</Button>
              <Button size="sm" icon={LuLayers} onClick={() => setBatchOpen(true)}>Add to new batch</Button>
              <Button size="sm" icon={LuPause} onClick={() => setSt([...sel], 'On Hold')}>Hold</Button>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSel(new Set())}>Clear</Button>
            </div>
          )}
          <DataTable columns={cols} rows={data?.rows} loading={loading} error={error} onRetry={reload} selectable={manage} selected={sel} onSelect={setSel} sort={sort} dir={dir} onSort={(k) => { if (sort === k) setDir(dir === 'desc' ? '' : 'desc'); else { setSort(k); setDir('desc'); } }} />
          {data && <Pagination page={Number(page)} pageSize={Number(pageSize)} total={data.total} onPage={(p) => setPage(String(p))} onPageSize={(n) => setPageSize(String(n))} />}
        </Card>
      )}
      {tab === 'batches' && (
        <Card>
          <DataTable rows={batches.data} loading={batches.loading} onRowClick={(b: any) => navigate(`/payments/batches/${b.id}`)} columns={[
            { key: 'name', header: 'Batch', render: (b: any) => <span className="font-medium">{b.name}</span> }, { key: 'status', header: 'Status', render: (b: any) => <StatusBadge status={b.status} /> },
            { key: 'payments', header: 'Payments', className: 'tabular' }, { key: 'referees', header: 'Officials', className: 'tabular' }, { key: 'total', header: 'Total', render: (b: any) => <span className="font-semibold tabular">{money(b.total_cents)}</span> },
            { key: 'ref', header: 'External ref', render: (b: any) => <span className="font-mono text-xs">{b.external_ref ?? '—'}</span> }, { key: 'created', header: 'Created', render: (b: any) => <span className="text-xs">{fDate(b.created_at)} · {b.created_by_name}</span> },
          ]} empty={<EmptyState title="No batches yet" />} />
        </Card>
      )}
      <AdjustmentModal open={adj} onClose={() => setAdj(false)} onDone={reload} />
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Adjust payment amount" size="sm" footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" disabled={toCents(edit?.amount ?? '') == null || (edit?.reason ?? '').trim().length < 5} onClick={async () => { try { await patch(`/api/payments/${edit.id}`, { amount_cents: toCents(edit.amount), reason: edit.reason }); toast.success('Amount updated'); setEdit(null); reload(); } catch (e: any) { toast.error(e); } }}>Save</Button></>}>
        {edit && <div className="space-y-3"><p className="text-sm text-slate-500">{edit.referee_name} · {edit.description}</p><Field label="Amount ($)"><Input inputMode="decimal" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} /></Field><Field label="Reason (audited)"><Textarea value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!resolve} onClose={() => setResolve(null)} title="Resolve payment dispute" size="sm" footer={<><Button onClick={() => setResolve(null)}>Cancel</Button><Button variant="primary" disabled={(resolve?.note ?? '').trim().length < 3} onClick={async () => { try { await post(`/api/payments/${resolve.id}/resolve`, { action: resolve.action, amount_cents: resolve.action === 'adjust' ? toCents(resolve.amount) : undefined, note: resolve.note }); toast.success('Dispute resolved'); setResolve(null); reload(); } catch (e: any) { toast.error(e); } }}>Resolve</Button></>}>
        {resolve && <div className="space-y-3"><div className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-200"><LuTriangleAlert className="mb-1 size-4" />{resolve.dispute_reason}</div>
          <Field label="Decision"><Select value={resolve.action} onChange={(e) => setResolve({ ...resolve, action: e.target.value })}><option value="approve">Approve as is</option><option value="adjust">Adjust amount and approve</option><option value="reject">Reject dispute (back to pending approval)</option></Select></Field>
          {resolve.action === 'adjust' && <Field label="Corrected amount ($)"><Input value={resolve.amount} onChange={(e) => setResolve({ ...resolve, amount: e.target.value })} /></Field>}
          <Field label="Note to the official"><Textarea value={resolve.note} onChange={(e) => setResolve({ ...resolve, note: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={batchOpen} onClose={() => setBatchOpen(false)} title="Create payment batch" icon={LuLayers} footer={<><Button onClick={() => setBatchOpen(false)}>Cancel</Button>
        {sel.size > 0 && <Button variant="primary" onClick={async () => { try { const r = await post('/api/payment-batches', { name: batchName, payment_ids: [...sel] }); toast.success(`Batch created with ${r.payments} payments`); setSel(new Set()); setBatchOpen(false); navigate(`/payments/batches/${r.id}`); } catch (e: any) { toast.error(e); } }}>Batch {sel.size} selected</Button>}
        <Button variant={sel.size ? 'secondary' : 'primary'} onClick={async () => { try { const r = await post('/api/payment-batches', { name: batchName, include: 'approved' }); toast.success(`Batch created with ${r.payments} approved payments`); setBatchOpen(false); navigate(`/payments/batches/${r.id}`); } catch (e: any) { toast.error(e); } }}>All approved, unbatched</Button></>}>
        <Field label="Batch name"><Input value={batchName} onChange={(e) => setBatchName(e.target.value)} /></Field>
        <p className="mt-3 text-sm text-slate-500">Batches move through Draft → Approved → Processing → Paid. Marking paid requires an external payment reference (e.g. ACH batch number). Funds are simulated.</p>
      </Modal>
    </div>
  );
}

export function PaymentsPage() {
  const { can } = useAuth();
  return can('payments.view_all') ? <AdminPayments /> : <MyEarnings />;
}

export function BatchDetailPage({ id }: { id: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAuth();
  const { data, error, loading, reload } = useApi<any>(`/api/payment-batches/${id}`, { live: ['payments'] });
  const [ref, setRef] = useState('');
  const [paidOpen, setPaidOpen] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96" />;
  const b = data.batch;
  const act = async (path: string, body: any = {}) => { try { await post(`/api/payment-batches/${b.id}/${path}`, body); toast.success(`Batch ${path === 'paid' ? 'marked paid' : path + 'd'}`); reload(); refreshBadges(); } catch (e: any) { toast.error(e); } };
  return (
    <div className="space-y-5">
      <PageHeader crumbs={[{ label: 'Payments', to: '/payments?tab=batches' }, { label: b.name }]} title={b.name} badge={<StatusBadge status={b.status} />} subtitle={`${data.rows.length} payments · ${data.byReferee.length} officials · ${money(b.total_cents)}`}
        actions={<>
          <Button icon={LuDownload} onClick={() => download(`/api/payment-batches/${b.id}/export.csv`)}>Download report</Button>
          {can('payments.manage') && b.status === 'Draft' && <Button variant="primary" icon={LuCheck} onClick={async () => { const { ok } = await confirm({ title: 'Approve this batch?', body: `${data.rows.length} payments totaling ${money(b.total_cents)} will be approved.` }); if (ok) act('approve'); }}>Approve batch</Button>}
          {can('payments.manage') && b.status === 'Approved' && <Button icon={LuRefreshCw} onClick={() => act('process')}>Mark processing</Button>}
          {can('payments.manage') && ['Approved', 'Processing'].includes(b.status) && <Button variant="success" icon={LuBanknote} onClick={() => setPaidOpen(true)}>Mark paid</Button>}
          {can('payments.manage') && ['Draft', 'Approved'].includes(b.status) && <Button variant="ghost" className="text-red-600" icon={LuBan} onClick={async () => { const { ok } = await confirm({ title: 'Cancel batch?', body: 'Payments are released back to the unbatched pool.', tone: 'danger' }); if (ok) act('cancel'); }}>Cancel</Button>}
        </>} />
      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <Card><CardHeader title="Line items" />
          <DataTable rows={data.rows} dense columns={[{ key: 'r', header: 'Official', render: (p: any) => p.referee_name }, { key: 'g', header: 'Game', render: (p: any) => p.game_number ?? '—' }, { key: 'd', header: 'Description', render: (p: any) => <span className="text-[13px]">{p.description}</span> }, { key: 'a', header: 'Amount', render: (p: any) => <span className="tabular">{money(p.amount_cents)}</span> }, { key: 's', header: 'Status', render: (p: any) => <StatusBadge status={p.status} /> }]} />
        </Card>
        <div className="space-y-5">
          <Card><CardHeader title="Batch details" /><div className="p-5"><KeyValue cols={1} items={[['Status', <StatusBadge status={b.status} />], ['Total', <b className="font-display text-lg">{money(b.total_cents)}</b>], ['Approved', b.approved_at ? fDateTime(b.approved_at) : '—'], ['Paid', b.paid_at ? fDateTime(b.paid_at) : '—'], ['External reference', <span className="font-mono">{b.external_ref ?? '—'}</span>], ['Notes', b.notes ?? '—']]} /></div></Card>
          <Card><CardHeader title="By official" /><ul className="max-h-[420px] divide-y divide-line overflow-y-auto dark:divide-white/5">{data.byReferee.map((r: any) => <li key={r.referee_id} className="flex items-center justify-between px-5 py-2 text-sm"><Link to={`/payments/invoice/${r.referee_id}?batch_id=${b.id}`} className="hover:text-brand-700">{r.referee_name}</Link><span className="tabular">{r.payments} · <b>{money(r.total_cents)}</b></span></li>)}</ul></Card>
        </div>
      </div>
      <Modal open={paidOpen} onClose={() => setPaidOpen(false)} title="Mark batch as paid" size="sm" footer={<><Button onClick={() => setPaidOpen(false)}>Cancel</Button><Button variant="success" disabled={ref.trim().length < 3} onClick={async () => { await act('paid', { external_ref: ref }); setPaidOpen(false); }}>Mark paid</Button></>}>
        <Field label="External payment reference" hint="ACH batch ID, check run number, or provider transaction reference"><Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="ACH-2026-1205-01" /></Field>
        <p className="mt-3 text-xs text-slate-500">This records a payout made outside RefereeHQ. No funds are transferred by this action.</p>
      </Modal>
    </div>
  );
}

export function InvoicePage({ refereeId }: { refereeId: string }) {
  const params = new URLSearchParams(location.search);
  const { data, error, loading, reload } = useApi<any>(`/api/payments/invoice/${refereeId}${qs({ batch_id: params.get('batch_id'), from: params.get('from'), to: params.get('to') })}`);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading || !data) return <Skeleton className="h-96" />;
  const total = data.rows.reduce((s: number, r: any) => s + r.amount_cents, 0);
  return (
    <div>
      <div className="no-print mb-4 flex justify-between"><Link to="/payments" className="link text-sm">← Payments</Link><Button variant="primary" icon={LuPrinter} onClick={() => window.print()}>Print / Save PDF</Button></div>
      <div className="print-area mx-auto max-w-3xl rounded-2xl border border-line bg-white p-10 text-slate-900 shadow-pop">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3"><img src="/logo.svg" alt="" className="size-11" /><div><p className="font-display text-lg font-semibold">{data.org.name}</p><p className="text-xs text-slate-500">{data.org.address}<br />{data.org.contact_email} · {data.org.contact_phone}</p></div></div>
          <div className="text-right"><p className="font-display text-2xl font-semibold tracking-tight">Officiating statement</p><p className="font-mono text-sm text-slate-500">{data.invoiceNumber}</p><p className="text-sm text-slate-500">Issued {fFull(data.issued)}</p></div>
        </div>
        <div className="mt-8 rounded-xl bg-slate-50 p-4 text-sm"><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Official</p><p className="mt-1 font-semibold">{data.person.name}</p><p className="text-slate-500">{data.person.referee_code} · {data.person.city}, {data.person.state}</p></div>
        <table className="mt-6 w-full text-sm">
          <thead><tr className="border-b-2 border-slate-900 text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="py-2">Date</th><th className="py-2">Game</th><th className="py-2">Description</th><th className="py-2">Status</th><th className="py-2 text-right">Amount</th></tr></thead>
          <tbody>{data.rows.map((r: any) => <tr key={r.id} className="border-b border-slate-200"><td className="py-2">{r.starts_at ? fDate(r.starts_at) : fDate(r.created_at)}</td><td className="py-2 font-mono text-xs">{r.game_number ?? '—'}</td><td className="py-2">{r.description ?? humanize(r.kind)}</td><td className="py-2">{r.status}</td><td className="py-2 text-right tabular">{money(r.amount_cents)}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={4} className="pt-4 text-right font-semibold">Total</td><td className="pt-4 text-right font-display text-lg font-semibold tabular">{money(total)}</td></tr></tfoot>
        </table>
        {data.rows.length === 0 && <p className="py-8 text-center text-sm text-slate-500">No payable items for this period.</p>}
        <p className="mt-10 text-xs text-slate-500">Simulated payments — this statement does not represent a transfer of funds unless your organization has configured a payment provider. Times in {data.tz}.</p>
      </div>
    </div>
  );
}
