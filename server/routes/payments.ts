import { z } from 'zod';
import { Router, HttpError, parse, notFound, forbidden, pageParams, orderBy, Where, FileResponse, type Ctx } from '../core/http.ts';
import { q, one, tx, val, pool } from '../db/index.ts';
import { audit, activity, notify, dataChanged } from '../core/events.ts';
import { toCsv, formatCents } from '../lib/formats.ts';
import { generatePayments } from '../domain/assignments.ts';
import { PAYMENT_STATUSES } from '../domain/catalog.ts';
import { tzBounds } from './dashboard.ts';
import { zonedToUtc, isDateStr, zonedParts } from '../lib/time.ts';

const BASE = `FROM payments p JOIN users u ON u.id = p.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id LEFT JOIN games g ON g.id = p.game_id
  LEFT JOIN competitions c ON c.id = g.competition_id LEFT JOIN payment_batches b ON b.id = p.batch_id`;

async function filters(ctx: Ctx, w: Where) {
  const { tz } = await tzBounds();
  const qy = ctx.query;
  const statuses = qy.getAll('status').flatMap((s) => s.split(',')).filter((s) => (PAYMENT_STATUSES as readonly string[]).includes(s));
  if (statuses.length) w.add('p.status = ANY(?::text[])', statuses);
  if (qy.get('kind')) w.add('p.kind = ?', qy.get('kind'));
  if (qy.get('referee_id')) w.add('p.referee_id = ?', Number(qy.get('referee_id')));
  if (qy.get('batch_id')) w.add('p.batch_id = ?', Number(qy.get('batch_id')));
  if (qy.get('unbatched') === '1') w.add('p.batch_id IS NULL');
  if (qy.get('competition_id')) w.add('g.competition_id = ?', Number(qy.get('competition_id')));
  if (qy.get('tournament_id')) w.add('g.tournament_id = ?', Number(qy.get('tournament_id')));
  const from = qy.get('from'), to = qy.get('to');
  if (from && isDateStr(from)) w.add('coalesce(g.starts_at, p.created_at) >= ?', zonedToUtc(from, '00:00', tz));
  if (to && isDateStr(to)) w.add('coalesce(g.starts_at, p.created_at) < ?', new Date(zonedToUtc(to, '00:00', tz).getTime() + 86400000));
  const s = qy.get('q')?.trim().toLowerCase();
  if (s) w.add(`(lower(u.first_name || ' ' || u.last_name) LIKE ? OR lower(coalesce(g.game_number,'')) LIKE ? OR lower(coalesce(p.external_ref,'')) LIKE ?)`, `%${s}%`, `%${s}%`, `%${s}%`);
  return tz;
}
const SELECT = `p.id, p.kind, p.position, p.amount_cents, p.status, p.description, p.external_ref, p.adjustment_reason, p.dispute_reason, p.approved_at, p.paid_at, p.created_at, p.is_simulated,
  p.referee_id, u.first_name || ' ' || u.last_name AS referee_name, rp.referee_code, g.id AS game_id, g.game_number, g.starts_at, c.short_name AS competition, p.batch_id, b.name AS batch_name`;

async function assertSelfOrAll(ctx: Ctx, refereeId: number) {
  if (ctx.me().id === refereeId && ctx.can('payments.self')) return;
  if (ctx.can('payments.view_all')) return;
  throw forbidden();
}

export function paymentRoutes(r: Router) {
  r.get('/api/payments', { perm: 'payments.view_all' }, async (ctx) => {
    const w = new Where();
    await filters(ctx, w);
    const { page, pageSize, offset } = pageParams(ctx.query, 50, 500);
    const order = orderBy(ctx.query, { created_at: 'p.created_at', amount: 'p.amount_cents', status: 'p.status', referee: 'u.last_name', game: 'g.starts_at', paid_at: 'p.paid_at' }, 'coalesce(g.starts_at, p.created_at) DESC');
    const total = await val<number>(`SELECT count(*)::int ${BASE} ${w.sql}`, w.params);
    const rows = await q(`SELECT ${SELECT} ${BASE} ${w.sql} ORDER BY ${order}, p.id DESC LIMIT ${pageSize} OFFSET ${offset}`, w.params);
    const totals = await q(`SELECT p.status, count(*)::int AS n, coalesce(sum(p.amount_cents),0)::bigint AS cents ${BASE} ${w.sql} GROUP BY p.status`, w.params);
    return { rows, total, page, pageSize, totals };
  });

  r.get('/api/payments/export.csv', { perm: 'payments.view_all' }, async (ctx) => {
    const w = new Where();
    const tz = await filters(ctx, w);
    const rows = await q<any>(`SELECT ${SELECT} ${BASE} ${w.sql} ORDER BY coalesce(g.starts_at, p.created_at) DESC LIMIT 50000`, w.params);
    const out = rows.map((x) => ({ id: x.id, referee: x.referee_name, referee_code: x.referee_code, game: x.game_number, date: x.starts_at ? zonedParts(x.starts_at, tz).date : '', competition: x.competition,
      kind: x.kind, position: x.position, amount: (x.amount_cents / 100).toFixed(2), status: x.status, batch: x.batch_name, external_ref: x.external_ref, paid_at: x.paid_at, simulated: x.is_simulated ? 'yes' : 'no' }));
    await audit(pool, ctx, { action: 'export.payments', entity: 'payment', summary: `Exported ${rows.length} payment records` });
    return new FileResponse(toCsv(out), 'text/csv; charset=utf-8', `refereehq-payments-${new Date().toISOString().slice(0, 10)}.csv`);
  });

  // ---------- referee earnings ----------
  r.get('/api/payments/earnings/:refereeId', async (ctx) => {
    const rid = Number(ctx.params.refereeId);
    await assertSelfOrAll(ctx, rid);
    const { tz } = await tzBounds();
    const summary = await one(`SELECT
        coalesce(sum(amount_cents) FILTER (WHERE status = 'Paid'),0)::bigint AS lifetime_cents,
        coalesce(sum(amount_cents) FILTER (WHERE status IN ('Pending Approval','Approved','Processing','On Hold','Disputed')),0)::bigint AS pending_cents,
        coalesce(sum(amount_cents) FILTER (WHERE status = 'Pending Match Completion'),0)::bigint AS scheduled_cents,
        coalesce(sum(amount_cents) FILTER (WHERE status <> 'Canceled' AND date_trunc('year', coalesce(paid_at, created_at) AT TIME ZONE $2) = date_trunc('year', now() AT TIME ZONE $2)),0)::bigint AS year_cents,
        coalesce(sum(amount_cents) FILTER (WHERE status <> 'Canceled' AND date_trunc('month', coalesce(paid_at, created_at) AT TIME ZONE $2) = date_trunc('month', now() AT TIME ZONE $2)),0)::bigint AS month_cents,
        coalesce(sum(amount_cents) FILTER (WHERE status <> 'Canceled' AND date_trunc('week', coalesce(paid_at, created_at) AT TIME ZONE $2) = date_trunc('week', now() AT TIME ZONE $2)),0)::bigint AS week_cents,
        count(*) FILTER (WHERE kind = 'match_fee' AND status <> 'Canceled')::int AS games_paid
      FROM payments WHERE referee_id = $1`, [rid, tz]);
    const monthly = await q(`SELECT to_char(date_trunc('month', coalesce(g.starts_at, p.created_at) AT TIME ZONE $2), 'YYYY-MM') AS month,
        coalesce(sum(p.amount_cents) FILTER (WHERE p.status = 'Paid'),0)::bigint AS paid, coalesce(sum(p.amount_cents) FILTER (WHERE p.status NOT IN ('Paid','Canceled')),0)::bigint AS pending
      FROM payments p LEFT JOIN games g ON g.id = p.game_id WHERE p.referee_id = $1 AND p.status <> 'Canceled' AND coalesce(g.starts_at, p.created_at) > now() - interval '12 months' GROUP BY 1 ORDER BY 1`, [rid, tz]);
    const weekly = await q(`SELECT to_char(date_trunc('week', coalesce(g.starts_at, p.created_at) AT TIME ZONE $2), 'YYYY-MM-DD') AS week, coalesce(sum(p.amount_cents),0)::bigint AS cents
      FROM payments p LEFT JOIN games g ON g.id = p.game_id WHERE p.referee_id = $1 AND p.status <> 'Canceled' AND coalesce(g.starts_at, p.created_at) > now() - interval '12 weeks' GROUP BY 1 ORDER BY 1`, [rid, tz]);
    const annual = await q(`SELECT extract(year FROM coalesce(g.starts_at, p.created_at) AT TIME ZONE $2)::int AS year, coalesce(sum(p.amount_cents),0)::bigint AS cents
      FROM payments p LEFT JOIN games g ON g.id = p.game_id WHERE p.referee_id = $1 AND p.status <> 'Canceled' GROUP BY 1 ORDER BY 1`, [rid, tz]);
    const { page, pageSize, offset } = pageParams(ctx.query, 25, 200);
    const total = await val<number>(`SELECT count(*)::int FROM payments WHERE referee_id = $1`, [rid]);
    const rows = await q(`SELECT ${SELECT} ${BASE} WHERE p.referee_id = $1 ORDER BY coalesce(g.starts_at, p.created_at) DESC, p.id DESC LIMIT ${pageSize} OFFSET ${offset}`, [rid]);
    return { summary, monthly, weekly, annual, rows, total, page, pageSize };
  });

  r.get('/api/payments/statement/:refereeId.csv', async (ctx) => {
    const rid = Number(ctx.params.refereeId);
    await assertSelfOrAll(ctx, rid);
    const { tz } = await tzBounds();
    const w = new Where([rid]);
    const from = ctx.query.get('from'), to = ctx.query.get('to');
    if (from && isDateStr(from)) w.add('coalesce(g.starts_at, p.created_at) >= ?', zonedToUtc(from, '00:00', tz));
    if (to && isDateStr(to)) w.add('coalesce(g.starts_at, p.created_at) < ?', new Date(zonedToUtc(to, '00:00', tz).getTime() + 86400000));
    const rows = await q<any>(`SELECT ${SELECT} ${BASE} WHERE p.referee_id = $1 ${w.and} AND p.status <> 'Canceled' ORDER BY coalesce(g.starts_at, p.created_at)`, w.params);
    const person = await one<any>(`SELECT first_name || ' ' || last_name AS name FROM users WHERE id = $1`, [rid]);
    const out = rows.map((x) => ({ date: x.starts_at ? zonedParts(x.starts_at, tz).date : zonedParts(x.created_at, tz).date, game: x.game_number ?? '', competition: x.competition ?? '', description: x.description ?? x.kind,
      position: x.position ?? '', amount: (x.amount_cents / 100).toFixed(2), status: x.status, paid_on: x.paid_at ? zonedParts(x.paid_at, tz).date : '', reference: x.external_ref ?? '' }));
    const totalPaid = rows.filter((x) => x.status === 'Paid').reduce((s, x) => s + x.amount_cents, 0);
    out.push({ date: '', game: '', competition: '', description: 'TOTAL PAID', position: '', amount: (totalPaid / 100).toFixed(2), status: '', paid_on: '', reference: '' });
    out.push({ date: '', game: '', competition: '', description: 'Simulated payments — no real funds were transferred unless a payment provider is configured.', position: '', amount: '', status: '', paid_on: '', reference: '' });
    return new FileResponse(toCsv(out), 'text/csv; charset=utf-8', `statement-${person?.name?.replace(/\s+/g, '-').toLowerCase() ?? rid}.csv`);
  });

  r.get('/api/payments/invoice/:refereeId', async (ctx) => {
    const rid = Number(ctx.params.refereeId);
    await assertSelfOrAll(ctx, rid);
    const batchId = ctx.query.get('batch_id');
    const w = new Where([rid]);
    if (batchId) w.add('p.batch_id = ?', Number(batchId)); else w.add(`p.status IN ('Pending Approval','Approved','Processing','Paid')`);
    const { tz } = await tzBounds();
    const from = ctx.query.get('from'), to = ctx.query.get('to');
    if (from && isDateStr(from)) w.add('coalesce(g.starts_at, p.created_at) >= ?', zonedToUtc(from, '00:00', tz));
    if (to && isDateStr(to)) w.add('coalesce(g.starts_at, p.created_at) < ?', new Date(zonedToUtc(to, '00:00', tz).getTime() + 86400000));
    const rows = await q(`SELECT ${SELECT} ${BASE} WHERE p.referee_id = $1 ${w.and} ORDER BY coalesce(g.starts_at, p.created_at) LIMIT 500`, w.params);
    const person = await one(`SELECT u.first_name || ' ' || u.last_name AS name, u.city, u.state, rp.referee_code FROM users u LEFT JOIN referee_profiles rp ON rp.user_id = u.id WHERE u.id = $1`, [rid]);
    const org = await one(`SELECT name, address, contact_email, contact_phone FROM organizations ORDER BY id LIMIT 1`);
    return { invoiceNumber: `INV-${rid}-${batchId ?? new Date().toISOString().slice(0, 10).replace(/-/g, '')}`, issued: new Date().toISOString(), person, org, rows, tz };
  });

  // ---------- admin actions ----------
  r.post('/api/payments/approve', { perm: 'payments.manage' }, async (ctx) => {
    const { ids } = parse(z.object({ ids: z.array(z.number().int()).min(1).max(5000) }), ctx.body);
    return tx(async (db) => {
      const res = await db.query(`UPDATE payments SET status = 'Approved', approved_by = $2, approved_at = now(), updated_at = now() WHERE id = ANY($1::int[]) AND status IN ('Pending Approval','On Hold','Disputed') RETURNING referee_id, amount_cents`, [ids, ctx.me().id]);
      const total = res.rows.reduce((s: number, x: any) => s + x.amount_cents, 0);
      await audit(db, ctx, { action: 'payment.approve', entity: 'payment', summary: `Approved ${res.rowCount} payment(s) totaling ${formatCents(total)}`, after: { ids: ids.slice(0, 500) } });
      if (res.rowCount) await activity(db, ctx, 'payment.approved', `${ctx.me().first_name} ${ctx.me().last_name} approved ${res.rowCount} payment${res.rowCount === 1 ? '' : 's'}`, '/payments');
      dataChanged(ctx, 'payments');
      return { approved: res.rowCount, total_cents: total };
    });
  });
  r.post('/api/payments/status', { perm: 'payments.manage' }, async (ctx) => {
    const b = parse(z.object({ ids: z.array(z.number().int()).min(1).max(5000), status: z.enum(['On Hold', 'Pending Approval', 'Canceled']), reason: z.string().trim().min(3).max(500) }), ctx.body);
    return tx(async (db) => {
      const res = await db.query(`UPDATE payments SET status = $2, updated_at = now() WHERE id = ANY($1::int[]) AND status NOT IN ('Paid','Processing') RETURNING id`, [b.ids, b.status]);
      await audit(db, ctx, { action: 'payment.status', entity: 'payment', summary: `Set ${res.rowCount} payment(s) to ${b.status}`, after: { ids: b.ids.slice(0, 500), status: b.status }, reason: b.reason });
      dataChanged(ctx, 'payments');
      return { updated: res.rowCount };
    });
  });
  r.post('/api/payments/generate', { perm: 'payments.manage' }, async (ctx) => tx(async (db) => { const out = await generatePayments(db, ctx); dataChanged(ctx, 'payments'); return out; }));

  r.post('/api/payments/adjustments', { perm: 'payments.manage' }, async (ctx) => {
    const b = parse(z.object({ referee_id: z.number().int(), amount_cents: z.number().int().min(-1_000_000).max(1_000_000).refine((x) => x !== 0, 'Amount cannot be zero'), kind: z.enum(['adjustment', 'mileage', 'travel', 'tournament_bonus']).default('adjustment'),
      reason: z.string().trim().min(5).max(500), game_id: z.number().int().nullable().optional() }), ctx.body);
    return tx(async (db) => {
      const p = await one<any>(`INSERT INTO payments (referee_id, game_id, kind, amount_cents, status, description, adjustment_reason) VALUES ($1,$2,$3,$4,'Pending Approval',$5,$6) RETURNING id`,
        [b.referee_id, b.game_id ?? null, b.kind, b.amount_cents, b.kind === 'adjustment' ? 'Manual adjustment' : b.kind.replace('_', ' '), b.reason], db);
      await audit(db, ctx, { action: 'payment.adjust', entity: 'payment', entityId: p.id, summary: `Created ${b.kind} of ${formatCents(b.amount_cents)} for referee #${b.referee_id}`, after: b, reason: b.reason });
      await notify(db, ctx, [b.referee_id], { type: 'payment.adjustment', title: `Payment adjustment: ${formatCents(b.amount_cents)}`, body: b.reason, link: '/payments' });
      dataChanged(ctx, 'payments');
      return { id: p.id };
    });
  });
  r.patch('/api/payments/:id', { perm: 'payments.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(z.object({ amount_cents: z.number().int().min(-1_000_000).max(1_000_000), reason: z.string().trim().min(5).max(500) }), ctx.body);
    return tx(async (db) => {
      const before = await one<any>(`SELECT * FROM payments WHERE id = $1 FOR UPDATE`, [id], db);
      if (!before) throw notFound();
      if (['Paid', 'Processing'].includes(before.status)) throw new HttpError(409, 'Paid or processing payments cannot be changed. Create an adjustment instead.');
      await db.query(`UPDATE payments SET amount_cents = $2, adjustment_reason = $3, updated_at = now() WHERE id = $1`, [id, b.amount_cents, b.reason]);
      await audit(db, ctx, { action: 'payment.fee_change', entity: 'payment', entityId: id, summary: `Changed payment #${id} from ${formatCents(before.amount_cents)} to ${formatCents(b.amount_cents)}`, before: { amount_cents: before.amount_cents }, after: { amount_cents: b.amount_cents }, reason: b.reason });
      dataChanged(ctx, 'payments');
      return { ok: true };
    });
  });
  r.post('/api/payments/:id/dispute', async (ctx) => {
    const id = Number(ctx.params.id);
    const { reason } = parse(z.object({ reason: z.string().trim().min(10, 'Please describe the issue (10+ characters)').max(1000) }), ctx.body);
    return tx(async (db) => {
      const p = await one<any>(`SELECT * FROM payments WHERE id = $1 FOR UPDATE`, [id], db);
      if (!p || p.referee_id !== ctx.me().id) throw notFound();
      if (['Paid', 'Canceled', 'Disputed'].includes(p.status) && p.status !== 'Paid') throw new HttpError(409, `Payment is ${p.status.toLowerCase()}.`);
      await db.query(`UPDATE payments SET status = 'Disputed', dispute_reason = $2, updated_at = now() WHERE id = $1`, [id, reason]);
      const managers = await q<any>(`SELECT DISTINCT u.id FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id JOIN permissions pe ON pe.id = rp.permission_id WHERE pe.key = 'payments.manage' AND u.status = 'active' AND u.deleted_at IS NULL LIMIT 50`, [], db);
      await notify(db, ctx, managers.map((m) => m.id), { type: 'payment.disputed', title: `Payment dispute from ${ctx.me().first_name} ${ctx.me().last_name}`, body: reason, link: `/payments?status=Disputed`, email: false });
      await audit(db, ctx, { action: 'payment.dispute', entity: 'payment', entityId: id, summary: `Referee disputed payment #${id}`, reason });
      dataChanged(ctx, 'payments');
      return { ok: true };
    });
  });
  r.post('/api/payments/:id/resolve', { perm: 'payments.manage' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = parse(z.object({ action: z.enum(['approve', 'adjust', 'reject']), amount_cents: z.number().int().optional(), note: z.string().trim().min(3).max(500) }), ctx.body);
    return tx(async (db) => {
      const p = await one<any>(`SELECT * FROM payments WHERE id = $1 FOR UPDATE`, [id], db);
      if (!p || p.status !== 'Disputed') throw new HttpError(409, 'Payment is not in dispute.');
      if (b.action === 'adjust' && b.amount_cents == null) throw new HttpError(422, 'Provide the corrected amount.');
      const amount = b.action === 'adjust' ? b.amount_cents! : p.amount_cents;
      const status = b.action === 'reject' ? 'Pending Approval' : 'Approved';
      await db.query(`UPDATE payments SET status = $2, amount_cents = $3, adjustment_reason = coalesce($4, adjustment_reason), approved_by = CASE WHEN $2 = 'Approved' THEN $5 ELSE approved_by END,
          approved_at = CASE WHEN $2 = 'Approved' THEN now() ELSE approved_at END, updated_at = now() WHERE id = $1`, [id, status, amount, b.action === 'adjust' ? b.note : null, ctx.me().id]);
      await notify(db, ctx, [p.referee_id], { type: 'payment.dispute_resolved', title: `Payment dispute ${b.action === 'reject' ? 'reviewed' : 'resolved'}`, body: b.note, link: '/payments' });
      await audit(db, ctx, { action: 'payment.dispute_resolve', entity: 'payment', entityId: id, summary: `Resolved dispute on payment #${id} (${b.action})`, before: { amount_cents: p.amount_cents, status: p.status }, after: { amount_cents: amount, status }, reason: b.note });
      dataChanged(ctx, 'payments');
      return { ok: true };
    });
  });

  // ---------- batches ----------
  r.get('/api/payment-batches', { perm: 'payments.view_all' }, async () => q(`SELECT b.*, u.first_name || ' ' || u.last_name AS created_by_name, a.first_name || ' ' || a.last_name AS approved_by_name,
      (SELECT count(*) FROM payments p WHERE p.batch_id = b.id)::int AS payments, (SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.batch_id = b.id)::bigint AS total_cents,
      (SELECT count(DISTINCT referee_id) FROM payments p WHERE p.batch_id = b.id)::int AS referees
    FROM payment_batches b LEFT JOIN users u ON u.id = b.created_by LEFT JOIN users a ON a.id = b.approved_by ORDER BY b.created_at DESC LIMIT 200`));
  r.get('/api/payment-batches/:id', { perm: 'payments.view_all' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const b = await one(`SELECT b.*, (SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.batch_id = b.id)::bigint AS total_cents FROM payment_batches b WHERE b.id = $1`, [id]);
    if (!b) throw notFound();
    const byRef = await q(`SELECT p.referee_id, u.first_name || ' ' || u.last_name AS referee_name, count(*)::int AS payments, sum(p.amount_cents)::bigint AS total_cents FROM payments p JOIN users u ON u.id = p.referee_id WHERE p.batch_id = $1 GROUP BY 1, 2 ORDER BY 2`, [id]);
    const rows = await q(`SELECT ${SELECT} ${BASE} WHERE p.batch_id = $1 ORDER BY u.last_name, g.starts_at`, [id]);
    return { batch: b, byReferee: byRef, rows };
  });
  r.get('/api/payment-batches/:id/export.csv', { perm: 'payments.view_all' }, async (ctx) => {
    const id = Number(ctx.params.id);
    const rows = await q<any>(`SELECT u.first_name || ' ' || u.last_name AS referee, rp.referee_code, count(*)::int AS line_items, (sum(p.amount_cents) / 100.0)::numeric(12,2) AS amount
      FROM payments p JOIN users u ON u.id = p.referee_id LEFT JOIN referee_profiles rp ON rp.user_id = u.id WHERE p.batch_id = $1 GROUP BY 1, 2 ORDER BY 1`, [id]);
    await audit(pool, ctx, { action: 'export.payment_batch', entity: 'payment_batch', entityId: id, summary: `Downloaded payment batch #${id} report` });
    return new FileResponse(toCsv(rows), 'text/csv; charset=utf-8', `payment-batch-${id}.csv`);
  });
  r.post('/api/payment-batches', { perm: 'payments.manage' }, async (ctx) => {
    const b = parse(z.object({ name: z.string().trim().min(3).max(120), payment_ids: z.array(z.number().int()).max(10000).optional(), include: z.enum(['approved', 'pending_and_approved']).optional(), notes: z.string().max(1000).optional() }), ctx.body);
    return tx(async (db) => {
      let ids = b.payment_ids ?? [];
      if (!ids.length && b.include) ids = (await q<any>(`SELECT id FROM payments WHERE batch_id IS NULL AND status = ANY($1::text[])`, [b.include === 'approved' ? ['Approved'] : ['Approved', 'Pending Approval']], db)).map((x) => x.id);
      if (!ids.length) throw new HttpError(422, 'No eligible payments to include in a batch.');
      const batch = await one<any>(`INSERT INTO payment_batches (name, status, created_by, notes) VALUES ($1,'Draft',$2,$3) RETURNING id`, [b.name, ctx.me().id, b.notes ?? null], db);
      const res = await db.query(`UPDATE payments SET batch_id = $2, updated_at = now() WHERE id = ANY($1::int[]) AND batch_id IS NULL AND status IN ('Pending Approval','Approved')`, [ids, batch.id]);
      if (!res.rowCount) throw new HttpError(422, 'None of the selected payments are eligible (they must be unbatched and pending approval or approved).');
      await audit(db, ctx, { action: 'payment_batch.create', entity: 'payment_batch', entityId: batch.id, summary: `Created payment batch "${b.name}" with ${res.rowCount} payment(s)` });
      dataChanged(ctx, 'payments');
      return { __created: true, id: batch.id, payments: res.rowCount };
    });
  });
  const batchTransition = (path: string, from: string[], to: string, payStatus: string | null, extra?: (db: any, ctx: Ctx, id: number, body: any) => Promise<void>) =>
    r.post(`/api/payment-batches/:id/${path}`, { perm: 'payments.manage' }, async (ctx) => {
      const id = Number(ctx.params.id);
      const body = ctx.body ?? {};
      return tx(async (db) => {
        const b = await one<any>(`SELECT * FROM payment_batches WHERE id = $1 FOR UPDATE`, [id], db);
        if (!b) throw notFound();
        if (!from.includes(b.status)) throw new HttpError(409, `Batch is ${b.status}; cannot ${path}.`);
        await db.query(`UPDATE payment_batches SET status = $2 WHERE id = $1`, [id, to]);
        if (payStatus) await db.query(`UPDATE payments SET status = $2, updated_at = now() WHERE batch_id = $1 AND status NOT IN ('Canceled','On Hold','Disputed')`, [id, payStatus]);
        if (extra) await extra(db, ctx, id, body);
        const tot = await one<any>(`SELECT count(*)::int AS n, coalesce(sum(amount_cents),0)::bigint AS cents FROM payments WHERE batch_id = $1`, [id], db);
        await audit(db, ctx, { action: `payment_batch.${path}`, entity: 'payment_batch', entityId: id, summary: `Batch "${b.name}" ${b.status} → ${to} (${tot.n} payments, ${formatCents(Number(tot.cents))})`, before: { status: b.status }, after: { status: to, external_ref: body.external_ref } });
        if (path === 'approve') await activity(db, ctx, 'payment.approved', `Payment batch "${b.name}" approved (${tot.n} payments)`, '/payments?tab=batches');
        dataChanged(ctx, 'payments');
        return { ok: true };
      });
    });
  batchTransition('approve', ['Draft'], 'Approved', 'Approved', async (db, ctx, id) => { await db.query(`UPDATE payment_batches SET approved_by = $2, approved_at = now() WHERE id = $1`, [id, ctx.me().id]); await db.query(`UPDATE payments SET approved_by = $2, approved_at = coalesce(approved_at, now()) WHERE batch_id = $1`, [id, ctx.me().id]); });
  batchTransition('process', ['Approved'], 'Processing', 'Processing');
  batchTransition('paid', ['Approved', 'Processing'], 'Paid', 'Paid', async (db, ctx, id, body) => {
    const ref = String(body.external_ref || '').trim();
    if (ref.length < 3) throw new HttpError(422, 'Enter the external payment reference (e.g. ACH batch or check run number).');
    await db.query(`UPDATE payment_batches SET paid_at = now(), external_ref = $2 WHERE id = $1`, [id, ref.slice(0, 120)]);
    await db.query(`UPDATE payments SET paid_at = now(), external_ref = $2 WHERE batch_id = $1 AND status = 'Paid'`, [id, ref.slice(0, 120)]);
    const refs = await q<any>(`SELECT DISTINCT referee_id FROM payments WHERE batch_id = $1 AND status = 'Paid'`, [id], db);
    await notify(db, ctx, refs.map((x) => x.referee_id), { type: 'payment.paid', title: 'Payment processed', body: `Your payment was marked paid (reference ${ref}). Fund transfers are handled through your organization's payment workflow.`, link: '/payments' });
  });
  batchTransition('cancel', ['Draft', 'Approved'], 'Canceled', null, async (db, _ctx, id) => { await db.query(`UPDATE payments SET batch_id = NULL WHERE batch_id = $1`, [id]); });
}
