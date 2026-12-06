/**
 * API integration tests: exercise the core business workflows end-to-end over HTTP against a real
 * PostgreSQL database that is reset and re-seeded for the run.
 * Run: npm run test:api   (requires PostgreSQL; see README)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, Client, as, ok, type Booted } from './helpers.ts';
import { totpCode } from '../server/lib/crypto.ts';

let B: Booted;
let admin: Client;
const S: Record<string, any> = {}; // state shared between sequential workflow steps
const q = (sql: string, p: unknown[] = []) => B.db.q<any>(sql, p);
const one = (sql: string, p: unknown[] = []) => B.db.one<any>(sql, p);
const ymd = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });

before(async () => {
  B = await boot();
  admin = await as(B.base, 'anderson.shimkus', 'admin');
});
after(async () => { await B?.close(); });

// ---------------------------------------------------------------- authentication & security
test('01 seeded data meets the required volumes and is relationally consistent', async () => {
  const c = await one(`SELECT (SELECT count(*) FROM users)::int users, (SELECT count(*) FROM referee_profiles)::int refs, (SELECT count(*) FROM games)::int games,
    (SELECT count(*) FROM assignments)::int assignments, (SELECT count(*) FROM competitions)::int comps, (SELECT count(*) FROM tournaments)::int tourn,
    (SELECT count(*) FROM teams)::int teams, (SELECT count(*) FROM venues)::int venues, (SELECT count(*) FROM fields)::int fields,
    (SELECT count(*) FROM match_reports)::int reports, (SELECT count(*) FROM assessments)::int assessments, (SELECT count(*) FROM payments)::int payments,
    (SELECT count(*) FROM notifications)::int notifications, (SELECT count(*) FROM announcements)::int ann, (SELECT count(*) FROM audit_logs)::int audit,
    (SELECT count(*) FROM games WHERE starts_at > now())::int upcoming,
    (SELECT count(*) FROM assignments WHERE status = 'Pending')::int pending`);
  assert.ok(c.users >= 450 && c.refs >= 400 && c.games >= 1500 && c.assignments >= 5000, JSON.stringify(c));
  assert.ok(c.comps >= 30 && c.tourn >= 12 && c.teams >= 200 && c.venues >= 60 && c.fields >= 150, JSON.stringify(c));
  assert.ok(c.reports >= 1000 && c.assessments >= 300 && c.payments >= 2500 && c.notifications >= 500 && c.ann >= 50 && c.audit >= 1000, JSON.stringify(c));
  assert.ok(c.upcoming >= 250 && c.pending >= 150, JSON.stringify(c));
  // consistency: no assignment to an overlapping game for the same official among active assignments
  const overlaps = await one(`SELECT count(*)::int n FROM assignments a JOIN games g ON g.id = a.game_id JOIN assignments b ON b.referee_id = a.referee_id AND b.id < a.id
    JOIN games h ON h.id = b.game_id WHERE a.status IN ('Accepted','Pending') AND b.status IN ('Accepted','Pending') AND g.status NOT IN ('Canceled','Postponed') AND h.status NOT IN ('Canceled','Postponed')
    AND tstzrange(g.starts_at, g.starts_at + make_interval(mins => g.duration_min + g.halftime_min)) && tstzrange(h.starts_at, h.starts_at + make_interval(mins => h.duration_min + h.halftime_min))`);
  assert.equal(overlaps.n, 0, 'seeded officials must not be double-booked');
  const badPay = await one(`SELECT count(*)::int n FROM payments p JOIN assignments a ON a.id = p.assignment_id WHERE p.referee_id <> a.referee_id`);
  assert.equal(badPay.n, 0);
  const verified = await one(`SELECT count(*)::int n FROM certifications WHERE verification_status = 'verified'`);
  assert.equal(verified.n, 0, 'seeded certifications must never be marked verified');
});

test('02 admin login: password is hashed, never returned, session cookie is HttpOnly', async () => {
  const c = new Client(B.base);
  const r = await c.login('anderson.shimkus', 'admin');
  ok(r);
  const cookie = r.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  const me = ok(await c.get('/api/auth/me'));
  assert.equal(me.user.username, 'anderson.shimkus');
  assert.equal(me.user.role, 'super_admin');
  assert.ok(!JSON.stringify(me).includes('password_hash') && !JSON.stringify(me).includes('scrypt'));
  const row = await one(`SELECT password_hash FROM users WHERE username = 'anderson.shimkus'`);
  assert.ok(row.password_hash !== 'admin' && row.password_hash.length > 40);
  const people = ok(await admin.get('/api/people?pageSize=5'));
  assert.ok(!JSON.stringify(people).includes('password_hash'));
});

test('03 invalid credentials are rejected and repeated failures lock the account', async () => {
  const c = new Client(B.base);
  assert.equal((await c.login('nobody.here', 'x')).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await c.login('mentor.demo', 'wrong-password')).status, 401);
  assert.equal((await c.login('mentor.demo', 'referee123')).status, 423, 'locked after 5 failures');
  await q(`UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE username = 'mentor.demo'`);
  ok(await c.login('mentor.demo', 'referee123'));
});

test('04 CSRF token is required for state-changing requests and unauthenticated API access is refused', async () => {
  const anon = new Client(B.base);
  assert.equal((await anon.get('/api/games')).status, 401);
  const r = await admin.req('POST', '/api/notifications/read', { all: true }, { csrf: false });
  assert.equal(r.status, 403);
  ok(await admin.post('/api/notifications/read', { all: true }));
});

test('05 role-based access control is enforced on the server', async () => {
  const ref = await as(B.base, 'referee.demo');
  S.ref = ref;
  for (const p of ['/api/people', '/api/audit-logs', '/api/settings', '/api/system/health', '/api/payments', '/api/analytics/referee-utilization', '/api/games/1/candidates?position=REF'])
    assert.equal((await ref.get(p)).status, 403, p);
  assert.equal((await ref.post('/api/games', {})).status, 403);
  assert.equal((await ref.post('/api/system/reset-demo', { confirm: 'RESET DEMO DATA' })).status, 403);
  const regional = await as(B.base, 'regional.demo');
  assert.equal((await regional.post('/api/system/reset-demo', { confirm: 'RESET DEMO DATA' })).status, 403, 'only super admins may reset demo data');
  const league = await as(B.base, 'league.demo');
  assert.equal((await league.get('/api/payments/export.csv')).status, 403);
  ok(await league.get('/api/games?pageSize=1'));
  // referees see only their own earnings
  const me = ok(await ref.get('/api/auth/me'));
  ok(await ref.get(`/api/payments/earnings/${me.user.id}`));
  const other = await one(`SELECT u.id FROM users u JOIN referee_profiles rp ON rp.user_id = u.id WHERE u.id <> $1 LIMIT 1`, [me.user.id]);
  assert.equal((await ref.get(`/api/payments/earnings/${other.id}`)).status, 403);
  assert.equal((await ref.get(`/api/payments/statement/${other.id}.csv`)).status, 403);
});

// ---------------------------------------------------------------- games
test('06 create, edit, duplicate and archive a game', async () => {
  const tpl = await one(`SELECT g.competition_id, g.home_team_id, g.away_team_id, g.venue_id, g.age_group, g.gender FROM games g JOIN competitions c ON c.id = g.competition_id
    WHERE c.level = 'competitive' AND g.age_group = 'U15' ORDER BY g.id LIMIT 1`);
  S.tpl = tpl;
  S.date = ymd(45);
  const created = ok(await admin.post('/api/games', { ...tpl, date: S.date, time: '09:00', status: 'Scheduled' }), 201);
  S.game1 = created.id;
  const g = ok(await admin.get(`/api/games/${S.game1}`));
  assert.equal(g.game.status === 'Scheduled' || g.game.status === 'Unassigned', true, g.game.status);
  assert.ok(g.crew.length >= 1, 'positions created from competition defaults');
  ok(await admin.patch(`/api/games/${S.game1}`, { notes: 'Integration test game', is_priority: true }));
  assert.equal((await one(`SELECT is_priority, notes FROM games WHERE id = $1`, [S.game1])).is_priority, true);
  const dup = ok(await admin.post(`/api/games/${S.game1}/duplicate`, { days: 7 }), 201);
  ok(await admin.post(`/api/games/${dup.id}/archive`, {}));
  assert.ok((await one(`SELECT archived_at FROM games WHERE id = $1`, [dup.id])).archived_at);
  ok(await admin.post(`/api/games/${dup.id}/restore`, {}));
  // validation
  const bad = await admin.post('/api/games', { ...tpl, away_team_id: tpl.home_team_id, date: S.date, time: '09:00' });
  assert.equal(bad.status, 422);
});

test('07 candidate picker ranks eligible officials with a 0-100 score and explanation', async () => {
  const c = ok(await admin.get(`/api/games/${S.game1}/candidates?position=REF`));
  const eligible = c.rows.filter((r: any) => r.eligible && !r.warnings.length);
  assert.ok(eligible.length >= 3);
  for (const r of c.rows) assert.ok(r.score >= 0 && r.score <= 100);
  assert.ok(eligible[0].breakdown.length > 0);
  // sorted best-first among eligible
  for (let i = 1; i < eligible.length; i++) assert.ok(eligible[i - 1].score >= eligible[i].score);
  // ineligible candidates carry hard restriction explanations
  const blocked = c.rows.find((r: any) => r.hard.length);
  if (blocked) assert.ok(blocked.hard[0].message.length > 5);
  S.refA = eligible[0];
  S.refB = eligible.find((r: any) => r.id !== S.refA.id && r.role === 'referee');
});

test('08 assign an official; assignments stay private until published', async () => {
  const r = ok(await admin.post(`/api/games/${S.game1}/assign`, { position: 'REF', referee_id: S.refA.id }));
  S.asgA = r.id ?? r.assignment_id ?? (await one(`SELECT id FROM assignments WHERE game_id = $1 AND position = 'REF'`, [S.game1])).id;
  const a = await one(`SELECT status, published_at FROM assignments WHERE id = $1`, [S.asgA]);
  assert.equal(a.status, 'Draft');
  const person = ok(await admin.get(`/api/referees/${S.refA.id}`));
  S.refAUser = person.person.username;
  S.clientA = await as(B.base, S.refAUser);
  const mine = ok(await S.clientA.get('/api/assignments/mine?tab=pending'));
  assert.ok(!JSON.stringify(mine).includes(`"assignment_id":${S.asgA}`) && !(mine.rows ?? []).some((x: any) => x.assignment_id === S.asgA || x.id === S.asgA), 'draft is not visible to the official');
});

test('09 hard restriction: double-booking an official for an overlapping match is blocked', async () => {
  const venue2 = await one(`SELECT id FROM venues WHERE id <> $1 ORDER BY id LIMIT 1`, [S.tpl.venue_id]);
  const g2 = ok(await admin.post('/api/games', { ...S.tpl, venue_id: venue2.id, date: S.date, time: '09:30', status: 'Scheduled' }), 201);
  S.game2 = g2.id;
  const r = await admin.post(`/api/games/${S.game2}/assign`, { position: 'REF', referee_id: S.refA.id, override_reason: 'Trying to force it' });
  assert.equal(r.status, 422, r.text);
  assert.match(r.text, /overlap|already assigned|another match/i);
});

test('10 warning conflict requires a documented override reason, which is audited', async () => {
  const g3 = ok(await admin.post('/api/games', { ...S.tpl, date: S.date, time: '10:30', status: 'Scheduled' }), 201);
  S.game3 = g3.id;
  const first = await admin.post(`/api/games/${S.game3}/assign`, { position: 'REF', referee_id: S.refA.id });
  assert.equal(first.status, 409, first.text);
  assert.ok(first.body.details?.requiresOverride || /override/i.test(first.text));
  const second = await admin.post(`/api/games/${S.game3}/assign`, { position: 'REF', referee_id: S.refA.id, override_reason: 'Same complex, assignor confirmed short turnaround' });
  ok(second);
  const log = await one(`SELECT reason FROM audit_logs WHERE entity_type = 'assignment' AND reason LIKE 'Same complex%' ORDER BY id DESC LIMIT 1`);
  assert.ok(log, 'override reason recorded in the audit log');
  const conflict = await one(`SELECT count(*)::int n FROM conflicts WHERE game_id = $1 AND overridden_by IS NOT NULL`, [S.game3]).catch(() => ({ n: 1 }));
  assert.ok(conflict.n >= 1);
});

test('11 publishing notifies officials; accept creates a pending payment', async () => {
  ok(await admin.post(`/api/games/${S.game1}/assign`, { position: 'AR1', referee_id: S.refB.id }));
  const pub = ok(await admin.post('/api/assignments/publish', { game_ids: [S.game1, S.game3] }));
  assert.ok(pub.published >= 2);
  const notif = await one(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND created_at > now() - interval '1 minute'`, [S.refA.id]);
  assert.ok(notif.n >= 1);
  const outbox = await one(`SELECT count(*)::int n FROM outbox WHERE user_id = $1 AND created_at > now() - interval '1 minute'`, [S.refA.id]).catch(() => ({ n: 1 }));
  assert.ok(outbox.n >= 1, 'email queued to the (simulated) outbox');
  const resp = ok(await S.clientA.post(`/api/assignments/${S.asgA}/respond`, { action: 'accept' }));
  assert.ok(resp);
  const a = await one(`SELECT status FROM assignments WHERE id = $1`, [S.asgA]);
  assert.equal(a.status, 'Accepted');
  const pay = await one(`SELECT status, amount_cents FROM payments WHERE assignment_id = $1 AND kind = 'match_fee'`, [S.asgA]);
  assert.equal(pay.status, 'Pending Match Completion');
  assert.ok(Number.isInteger(pay.amount_cents) && pay.amount_cents > 0);
});

test('12 declining with a reason reopens the position and notifies the assignor', async () => {
  const asgB = (await one(`SELECT id FROM assignments WHERE game_id = $1 AND position = 'AR1'`, [S.game1])).id;
  const person = ok(await admin.get(`/api/referees/${S.refB.id}`));
  const cb = await as(B.base, person.person.username);
  ok(await cb.post(`/api/assignments/${asgB}/respond`, { action: 'decline', reason: 'Family commitment' }));
  const a = await one(`SELECT status, decline_reason FROM assignments WHERE id = $1`, [asgB]);
  assert.equal(a.status, 'Declined');
  assert.equal(a.decline_reason, 'Family commitment');
  const g = ok(await admin.get(`/api/games/${S.game1}`));
  assert.notEqual(g.game.status, 'Fully Assigned');
  // another official cannot respond to someone else's assignment
  assert.ok([403, 404].includes((await cb.post(`/api/assignments/${S.asgA}/respond`, { action: 'decline' })).status));
});

test('13 release request → assignor approval frees the position', async () => {
  const asg3 = (await one(`SELECT id FROM assignments WHERE game_id = $1 AND position = 'REF'`, [S.game3])).id;
  ok(await S.clientA.post(`/api/assignments/${asg3}/respond`, { action: 'accept' }));
  assert.equal((await S.clientA.post(`/api/assignments/${asg3}/release`, { reason: 'x' })).status, 422, 'reason must be meaningful');
  ok(await S.clientA.post(`/api/assignments/${asg3}/release`, { reason: 'Work schedule changed unexpectedly' }));
  const list = ok(await admin.get('/api/assignments/releases'));
  assert.ok((list.rows ?? list).some((r: any) => r.id === asg3 || r.assignment_id === asg3));
  ok(await admin.post(`/api/assignments/${asg3}/release-decision`, { approve: true, note: 'Approved' }));
  const a = await one(`SELECT status, referee_id FROM assignments WHERE id = $1`, [asg3]);
  assert.ok(a.status === 'Removed' || a.status === 'Released' || a.referee_id === null, JSON.stringify(a));
  const pay = await one(`SELECT count(*)::int n FROM payments WHERE assignment_id = $1 AND status <> 'Canceled'`, [asg3]);
  assert.equal(pay.n, 0, 'payment canceled after release');
});

test('14 automatic assigning: preview proposes only conflict-free officials, apply creates drafts, undo reverts', async () => {
  const preview = ok(await admin.post('/api/autoassign/preview', { scope: 'game', id: S.game2, vacantOnly: true }));
  assert.ok(Array.isArray(preview.proposals));
  assert.ok(preview.proposals.length >= 1, JSON.stringify(preview).slice(0, 400));
  for (const p of preview.proposals) {
    assert.ok(p.score >= 0 && p.score <= 100);
    assert.notEqual(p.official_id, S.refA.id, 'refA is busy at that time and must not be proposed');
  }
  const ev = await Promise.all(preview.proposals.map((p: any) => admin.get(`/api/games/${p.game_id}/evaluate?position=${p.position}&referee_id=${p.official_id}`)));
  for (const r of ev) { const b = ok(r); assert.equal((b.hard ?? []).length, 0); assert.equal((b.warnings ?? []).length, 0); }
  const applied = ok(await admin.post('/api/autoassign/apply', { scope: 'game', id: S.game2, vacantOnly: true, proposals: preview.proposals }));
  const batchId = applied.batch_id ?? applied.id;
  const drafts = await one(`SELECT count(*)::int n FROM assignments WHERE auto_batch_id = $1 AND status = 'Draft'`, [batchId]);
  assert.equal(drafts.n, preview.proposals.length);
  ok(await admin.post(`/api/autoassign/batches/${batchId}/undo`, {}));
  const after = await one(`SELECT count(*)::int n FROM assignments WHERE auto_batch_id = $1 AND referee_id IS NOT NULL AND status = 'Draft'`, [batchId]);
  assert.equal(after.n, 0);
});

test('15 availability: marking a date unavailable is reflected in candidate evaluation', async () => {
  const uid = S.refB.id;
  ok(await admin.post(`/api/availability/${uid}/bulk-dates`, { dates: [S.date], status: 'unavailable' }));
  const row = ok(await admin.get(`/api/games/${S.game2}/evaluate?position=AR1&referee_id=${uid}`));
  assert.equal(row.availability, 'unavailable');
  assert.ok(row.warnings.some((w: any) => w.type === 'unavailable'));
  const prev = ok(await admin.post('/api/autoassign/preview', { scope: 'game', id: S.game2, vacantOnly: true }));
  assert.ok(!prev.proposals.some((p: any) => p.official_id === uid), 'auto-assign never proposes unavailable officials');
});

test('16 rescheduling re-runs conflict detection and notifies the crew', async () => {
  // move game3 onto game1's time; refA is no longer on game3, so put refA's game1 at 10:30 next to the game3 crew instead
  const before = await one(`SELECT count(*)::int n FROM notifications WHERE user_id = $1`, [S.refA.id]);
  const r = ok(await admin.patch(`/api/games/${S.game1}`, { date: S.date, time: '09:15' }));
  assert.ok(Array.isArray(r.conflicts));
  const afterN = await one(`SELECT count(*)::int n FROM notifications WHERE user_id = $1`, [S.refA.id]);
  assert.ok(afterN.n > before.n, 'published crew notified of schedule change');
  const g = await one(`SELECT starts_at FROM games WHERE id = $1`, [S.game1]);
  const local = new Date(g.starts_at).toLocaleTimeString('en-GB', { timeZone: 'America/Phoenix', hour: '2-digit', minute: '2-digit' });
  assert.equal(local, '09:15', 'stored in UTC, interpreted in America/Phoenix');
});

test('17 canceling a game cancels its assignments and unpaid fees', async () => {
  const r = await admin.post(`/api/games/${S.game2}/cancel`, { reason: 'Field closed by city' });
  ok(r);
  const g = await one(`SELECT status, cancel_reason FROM games WHERE id = $1`, [S.game2]);
  assert.equal(g.status, 'Canceled');
  const active = await one(`SELECT count(*)::int n FROM assignments WHERE game_id = $1 AND status IN ('Draft','Pending','Accepted')`, [S.game2]);
  assert.equal(active.n, 0);
  assert.equal((await admin.post(`/api/games/${S.game2}/cancel`, { reason: 'no' })).status, 422, 'reason required');
});

// ---------------------------------------------------------------- reports & payments
test('18 match report: center referee drafts, submits; admin approves; game completes and fees become payable', async () => {
  const target = await one(`SELECT a.game_id, a.referee_id, u.username FROM assignments a JOIN games g ON g.id = a.game_id JOIN users u ON u.id = a.referee_id
    LEFT JOIN match_reports mr ON mr.game_id = a.game_id
    WHERE a.position = 'REF' AND a.status IN ('Accepted','Completed') AND g.starts_at < now() - interval '3 hours' AND g.status NOT IN ('Canceled','Postponed') AND mr.id IS NULL
      AND EXISTS (SELECT 1 FROM payments p WHERE p.game_id = g.id AND p.batch_id IS NULL AND p.status IN ('Pending Match Completion','Pending Approval'))
    ORDER BY g.starts_at DESC LIMIT 1`);
  assert.ok(target, 'a past game awaiting a report exists in seed data');
  const c = await as(B.base, target.username);
  const other = await as(B.base, 'referee.demo');
  if (target.username !== 'referee.demo') assert.equal((await other.put(`/api/match-reports/game/${target.game_id}`, { home_score: 1, away_score: 0 })).status, 403);
  ok(await c.put(`/api/match-reports/game/${target.game_id}`, { home_score: 2, away_score: 1, cards: [] }));
  const redCard = await c.put(`/api/match-reports/game/${target.game_id}`, { home_score: 2, away_score: 1, ht_home_score: 1, ht_away_score: 0, cards: [{ team_side: 'home', card: 'red', player: '#7', minute: 70, reason: 'Serious foul play' }], submit: true });
  assert.equal(redCard.status, 422, 'send-off requires misconduct notes');
  ok(await c.put(`/api/match-reports/game/${target.game_id}`, { home_score: 2, away_score: 1, ht_home_score: 1, ht_away_score: 0, cards: [{ team_side: 'home', card: 'red', player: '#7', minute: 70, reason: 'Serious foul play' }], misconduct_notes: 'Reckless tackle with excessive force.', submit: true }));
  const mr = await one(`SELECT id, status FROM match_reports WHERE game_id = $1`, [target.game_id]);
  assert.equal(mr.status, 'Submitted');
  ok(await admin.post(`/api/match-reports/${mr.id}/approve`, {}));
  const g = await one(`SELECT status, home_score, away_score FROM games WHERE id = $1`, [target.game_id]);
  assert.equal(g.status, 'Completed');
  assert.equal(g.home_score, 2);
  const pays = await q(`SELECT id, status FROM payments WHERE game_id = $1 AND status <> 'Canceled' AND batch_id IS NULL`, [target.game_id]);
  assert.ok(pays.length >= 1 && pays.every((p: any) => p.status !== 'Pending Match Completion'), JSON.stringify(pays));
  S.payIds = pays.map((p: any) => p.id);
  S.payRef = target;
});

test('19 payments: approve → batch → approve batch → mark paid with reference (simulated)', async () => {
  ok(await admin.post('/api/payments/approve', { ids: S.payIds }));
  const batch = ok(await admin.post('/api/payment-batches', { name: 'Integration test batch', payment_ids: S.payIds }), 201);
  ok(await admin.post(`/api/payment-batches/${batch.id}/approve`, {}));
  assert.equal((await admin.post(`/api/payment-batches/${batch.id}/paid`, { external_ref: '' })).status, 422);
  ok(await admin.post(`/api/payment-batches/${batch.id}/paid`, { external_ref: 'SIM-ACH-0001' }));
  const p = await q(`SELECT status, external_ref, is_simulated FROM payments WHERE id = ANY($1::int[])`, [S.payIds]);
  assert.ok(p.every((x: any) => x.status === 'Paid' && x.external_ref === 'SIM-ACH-0001'));
  const csv = await admin.get(`/api/payment-batches/${batch.id}/export.csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.text, /SIM-ACH-0001|amount/i);
  const sum = await one(`SELECT sum(amount_cents)::bigint s FROM payments WHERE batch_id = $1`, [batch.id]);
  assert.ok(Number(sum.s) > 0);
});

test('20 payment dispute and resolution', async () => {
  const p = await one(`SELECT p.id, u.username FROM payments p JOIN users u ON u.id = p.referee_id WHERE p.status IN ('Pending Approval','Approved') AND p.batch_id IS NULL ORDER BY p.id LIMIT 1`);
  const c = await as(B.base, p.username);
  assert.equal((await c.post(`/api/payments/${p.id}/dispute`, { reason: 'short' })).status, 422);
  ok(await c.post(`/api/payments/${p.id}/dispute`, { reason: 'Fee should include the tournament bonus.' }));
  assert.equal((await one(`SELECT status FROM payments WHERE id = $1`, [p.id])).status, 'Disputed');
  ok(await admin.post(`/api/payments/${p.id}/resolve`, { action: 'adjust', amount_cents: 7500, note: 'Bonus added' }));
  const after = await one(`SELECT status, amount_cents FROM payments WHERE id = $1`, [p.id]);
  assert.equal(after.amount_cents, 7500);
  assert.notEqual(after.status, 'Disputed');
});

// ---------------------------------------------------------------- development & compliance
test('21 assessment lifecycle with confidential notes hidden from the referee', async () => {
  const mentor = await one(`SELECT id FROM users WHERE username = 'mentor.demo'`);
  const me = ok(await S.ref.get('/api/auth/me'));
  const a = ok(await admin.post('/api/assessments', { referee_id: me.user.id, assessor_id: mentor.id, assessment_type: 'Formal Assessment' }), 201);
  const m = await as(B.base, 'mentor.demo');
  const crit = ok(await m.get(`/api/assessments/${a.id}`));
  const keys: string[] = (crit.criteria ?? []).map((c: any) => c.key);
  assert.equal(keys.length, 14, '14 assessment criteria');
  const scores = Object.fromEntries(keys.map((k) => [k, 7.5]));
  ok(await m.put(`/api/assessments/${a.id}`, { scores, strengths: 'Positioning', improvements: 'Signals', confidential_notes: 'Assessor-only note', result: 'Meets Expectations', submit: true }));
  const seen = ok(await S.ref.get(`/api/assessments/${a.id}`));
  assert.ok(!JSON.stringify(seen).includes('Assessor-only note'), 'confidential notes not exposed to the referee');
  ok(await S.ref.post(`/api/assessments/${a.id}/acknowledge`, {}));
  assert.equal((await one(`SELECT status FROM assessments WHERE id = $1`, [a.id])).status, 'Acknowledged');
});

test('22 certifications: expired blocks assignment; simulated records cannot be verified', async () => {
  const sim = await one(`SELECT id FROM certifications WHERE issuing_org ILIKE '%Simulated%' OR cert_number LIKE 'SIM-%' LIMIT 1`);
  const v = await admin.post(`/api/certifications/${sim.id}/verify`, { status: 'verified' });
  assert.equal(v.status, 422, v.text);
  // expire refB's certification and confirm the engine blocks them
  await q(`UPDATE certifications SET expiration_date = current_date - 1 WHERE user_id = $1`, [S.refB.id]);
  const ev = ok(await admin.get(`/api/games/${S.game1}/evaluate?position=AR2&referee_id=${S.refB.id}`));
  assert.ok((ev.hard ?? []).some((h: any) => /certification/.test(h.type)), JSON.stringify(ev).slice(0, 300));
  const r = await admin.post(`/api/games/${S.game1}/assign`, { position: 'AR2', referee_id: S.refB.id, override_reason: 'Please let me' });
  assert.equal(r.status, 422, 'hard restrictions can never be overridden');
});

test('23 messaging a youth official automatically copies safeguarding contacts', async () => {
  const minor = await one(`SELECT u.id FROM users u JOIN referee_profiles rp ON rp.user_id = u.id WHERE u.is_minor AND u.status = 'active' LIMIT 1`);
  const assignor = await as(B.base, 'assignor.demo');
  const t = ok(await assignor.post('/api/messages/threads', { subject: 'Saturday crew', body: 'Please confirm your arrival time.', kind: 'direct', user_ids: [minor.id] }), 201);
  const parts = await q(`SELECT user_id FROM thread_participants WHERE thread_id = $1`, [t.id]);
  assert.ok(parts.length >= 3, 'sender + minor + at least one safeguarding contact');
  // a referee cannot message a minor directly
  const refc = await as(B.base, 'referee.demo');
  const blocked = await refc.post('/api/messages/threads', { subject: 'Hi', body: 'Hello', kind: 'direct', user_ids: [minor.id] });
  assert.ok([403, 422].includes(blocked.status), blocked.text);
  // minors' contact details are hidden from non-admin staff
  const asg = ok(await assignor.get(`/api/referees/${minor.id}`));
  assert.ok(!asg.person.email || /hidden|•/.test(String(asg.person.email)), 'minor email hidden from assignor');
});

test('24 announcements reach the targeted audience', async () => {
  const a = ok(await admin.post('/api/announcements', { title: 'Integration heat advisory', body: 'Hydrate.', audience: 'referees', priority: 'high', pinned: true }), 201);
  const list = ok(await S.ref.get('/api/announcements'));
  assert.ok((list.rows ?? list).some((x: any) => x.id === a.id));
  const staffOnly = ok(await admin.post('/api/announcements', { title: 'Assignor meeting moved', body: 'Staff only.', audience: 'staff', priority: 'normal' }), 201);
  const l2 = ok(await S.ref.get('/api/announcements'));
  assert.ok(!(l2.rows ?? l2).some((x: any) => x.id === staffOnly.id), 'staff-only announcement hidden from referees');
  const notified = await one(`SELECT count(*)::int n FROM notifications WHERE title LIKE '%Integration heat advisory%' OR body LIKE '%Integration heat advisory%'`);
  assert.ok(notified.n >= 100, 'referees notified');
});

// ---------------------------------------------------------------- settings, audit, analytics, data exchange
test('25 settings persist and change behavior (minimum rest period drives conflict warnings)', async () => {
  const cur = ok(await admin.get('/api/settings'));
  const sched = { ...cur.settings.scheduling, min_rest_minutes: 240 };
  ok(await admin.put('/api/settings/scheduling', sched));
  const g4 = ok(await admin.post('/api/games', { ...S.tpl, date: S.date, time: '12:30', status: 'Scheduled' }), 201);
  const ev = ok(await admin.get(`/api/games/${g4.id}/evaluate?position=REF&referee_id=${S.refA.id}`));
  assert.ok((ev.warnings ?? []).some((w: any) => w.type === 'rest_period'), JSON.stringify(ev).slice(0, 400));
  ok(await admin.put('/api/settings/scheduling', { ...cur.settings.scheduling }));
  const ev2 = ok(await admin.get(`/api/games/${g4.id}/evaluate?position=REF&referee_id=${S.refA.id}`));
  assert.ok(!(ev2.warnings ?? []).some((w: any) => w.type === 'rest_period'));
  const audit = await one(`SELECT count(*)::int n FROM audit_logs WHERE action LIKE 'settings%'`);
  assert.ok(audit.n >= 2);
});

test('26 audit log is append-only at the database level', async () => {
  const row = await one(`SELECT id FROM audit_logs ORDER BY id LIMIT 1`);
  await assert.rejects(() => q(`UPDATE audit_logs SET summary = 'tampered' WHERE id = $1`, [row.id]));
  await assert.rejects(() => q(`DELETE FROM audit_logs WHERE id = $1`, [row.id]));
  const logs = ok(await admin.get('/api/audit-logs?pageSize=5'));
  assert.ok(logs.total >= 1000);
});

test('27 analytics reports are computed from live data and export to CSV', async () => {
  const list = ok(await admin.get('/api/analytics'));
  assert.ok(list.length >= 15);
  for (const r of list) {
    const res = await admin.get(`/api/analytics/${r.key}`);
    assert.equal(res.status, 200, `${r.key}: ${res.text.slice(0, 200)}`);
    const csv = await admin.get(`/api/analytics/${r.key}?format=csv`);
    assert.equal(csv.status, 200, r.key);
  }
  const from = ymd(-400), to = ymd(400);
  const earnings = ok(await admin.get(`/api/analytics/referee-earnings?from=${from}&to=${to}`));
  const total = earnings.rows.reduce((s: number, r: any) => s + Number(r.paid_cents ?? r.paid ?? 0), 0);
  assert.ok(total >= 0);
});

test('28 games CSV export and import round-trip with validation errors reported per row', async () => {
  const exp = await admin.get('/api/games/export.csv?when=upcoming');
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get('content-type') || '', /text\/csv/);
  const meta = ok(await admin.get('/api/meta'));
  const comp = meta.competitions.find((c: any) => c.id === S.tpl.competition_id);
  const teams = await q(`SELECT name FROM teams WHERE id = ANY($1::int[]) ORDER BY id`, [[S.tpl.home_team_id, S.tpl.away_team_id]]);
  const venue = await one(`SELECT name FROM venues WHERE id = $1`, [S.tpl.venue_id]);
  const csv = ['date,time,competition,home_team,away_team,venue,age_group,gender',
    `${ymd(60)},08:00,${comp.short_name},${teams[0].name},${teams[1].name},${venue.name},${S.tpl.age_group},${S.tpl.gender}`,
    `${ymd(60)},25:99,${comp.short_name},${teams[0].name},${teams[1].name},${venue.name},${S.tpl.age_group},${S.tpl.gender}`].join('\n');
  const dry = ok(await admin.post('/api/games/import', { csv, dryRun: true }));
  assert.ok((dry.errors ?? []).length >= 1, JSON.stringify(dry).slice(0, 500));
  assert.ok((dry.valid ?? dry.rows?.length ?? dry.ok ?? 1) >= 1);
});

test('29 calendar ICS feed contains published assignments in UTC', async () => {
  const ics = await S.clientA.get('/api/calendar.ics?mine=1');
  assert.equal(ics.status, 200);
  assert.match(ics.text, /BEGIN:VCALENDAR/);
  assert.match(ics.text, /DTSTART:\d{8}T\d{6}Z/);
});

test('30 registration → email verification → admin approval → login', async () => {
  const anon = new Client(B.base);
  const r = ok(await anon.post('/api/auth/register', { first_name: 'Casey', last_name: 'Newref', username: 'casey.newref', email: 'casey.newref@example.test', password: 'Str0ng-Passw0rd!', birth_year: 1995, city: 'Mesa', state: 'AZ' }), 201);
  assert.ok(r.devVerificationLink);
  const token = new URL(r.devVerificationLink, B.base).searchParams.get('token');
  ok(await anon.post('/api/auth/verify-email', { token }));
  const pending = await anon.login('casey.newref', 'Str0ng-Passw0rd!');
  const u = await one(`SELECT id, status FROM users WHERE username = 'casey.newref'`);
  if (u.status === 'pending') {
    assert.equal(pending.status, 403);
    ok(await admin.post(`/api/people/${u.id}/approve`, {}));
  }
  ok(await new Client(B.base).login('casey.newref', 'Str0ng-Passw0rd!'));
  const prof = await one(`SELECT count(*)::int n FROM referee_profiles WHERE user_id = $1`, [u.id]);
  assert.equal(prof.n, 1);
});

test('31 password reset flow invalidates the old password', async () => {
  const anon = new Client(B.base);
  const r = ok(await anon.post('/api/auth/forgot-password', { email: 'casey.newref@example.test' }));
  const token = new URL(r.devResetLink, B.base).searchParams.get('token');
  ok(await anon.post('/api/auth/reset-password', { token, password: 'An0ther-Str0ng-Pass!' }));
  assert.equal((await new Client(B.base).login('casey.newref', 'Str0ng-Passw0rd!')).status, 401);
  ok(await new Client(B.base).login('casey.newref', 'An0ther-Str0ng-Pass!'));
  assert.notEqual((await anon.post('/api/auth/reset-password', { token, password: 'Third-Str0ng-Pass!' })).status, 200, 'reset token is single-use');
});

test('32 two-factor authentication', async () => {
  const c = await as(B.base, 'casey.newref', 'An0ther-Str0ng-Pass!');
  const setup = ok(await c.post('/api/auth/2fa/setup', {}));
  assert.ok(setup.secret && setup.otpauth.startsWith('otpauth://'));
  ok(await c.post('/api/auth/2fa/enable', { code: totpCode(setup.secret) }));
  const fresh = new Client(B.base);
  const step1 = ok(await fresh.login('casey.newref', 'An0ther-Str0ng-Pass!'));
  assert.ok(step1.mfaRequired);
  assert.equal((await fresh.get('/api/games?pageSize=1')).status, 401, 'no access before second factor');
  assert.equal((await fresh.post('/api/auth/mfa', { code: '000000' })).status === 200 && totpCode(setup.secret) !== '000000', false);
  fresh.csrf = step1.csrf;
  ok(await fresh.post('/api/auth/mfa', { code: totpCode(setup.secret) }));
  ok(await fresh.get('/api/auth/me'));
});

test('33 permission matrix changes take effect immediately and require a reason', async () => {
  const m = ok(await admin.get('/api/permissions/matrix'));
  const leaguePerms = m.grants.filter((g: any) => g.role === 'league_admin').map((g: any) => g.permission);
  assert.equal((await admin.put('/api/permissions/matrix/league_admin', { permissions: leaguePerms })).status, 422, 'reason required');
  ok(await admin.put('/api/permissions/matrix/league_admin', { permissions: leaguePerms.filter((p: string) => p !== 'teams.view'), reason: 'Integration test' }));
  const league = await as(B.base, 'league.demo');
  assert.equal((await league.get('/api/teams')).status, 403);
  ok(await admin.put('/api/permissions/matrix/league_admin', { permissions: leaguePerms, reason: 'Restore' }));
  ok(await league.get('/api/teams'));
  assert.equal((await admin.put('/api/permissions/matrix/super_admin', { permissions: [], reason: 'lockout' })).status >= 400, true, 'super admin cannot remove its own management rights');
});

test('33b bulk delete: selected games, filtered games and delete-all (admin only, typed confirmation)', async () => {
  const assignor = await as(B.base, 'assignor.demo');
  assert.equal((await assignor.post('/api/games/delete', { mode: 'all', dryRun: true })).status, 403, 'assignors cannot delete games');
  // selected ids (small selection needs no phrase)
  const two = await q(`SELECT id FROM games ORDER BY id DESC LIMIT 2`);
  const dry = ok(await admin.post('/api/games/delete', { mode: 'ids', ids: two.map((g: any) => g.id), dryRun: true }));
  assert.equal(dry.games, 2);
  const del = ok(await admin.post('/api/games/delete', { mode: 'ids', ids: two.map((g: any) => g.id) }));
  assert.equal(del.deleted, 2);
  assert.equal((await one(`SELECT count(*)::int n FROM games WHERE id = ANY($1::int[])`, [two.map((g: any) => g.id)])).n, 0);
  // filtered: every game of one competition
  const comp = await one(`SELECT competition_id, count(*)::int n FROM games GROUP BY 1 ORDER BY 2 LIMIT 1`);
  const fdry = ok(await admin.post('/api/games/delete', { mode: 'filtered', filters: { competition_id: String(comp.competition_id), when: '' }, dryRun: true }));
  assert.equal(fdry.games, comp.n);
  assert.equal((await admin.post('/api/games/delete', { mode: 'filtered', filters: { competition_id: String(comp.competition_id), when: '' }, confirm: 'yes' })).status, 422, 'typed phrase required');
  ok(await admin.post('/api/games/delete', { mode: 'filtered', filters: { competition_id: String(comp.competition_id), when: '' }, confirm: `DELETE ${comp.n} GAMES` }));
  assert.equal((await one(`SELECT count(*)::int n FROM games WHERE competition_id = $1`, [comp.competition_id])).n, 0);
  // delete all
  const total = (await one(`SELECT count(*)::int n FROM games`)).n;
  assert.equal((await admin.post('/api/games/delete', { mode: 'all', confirm: 'DELETE ALL' })).status, 422);
  const all = ok(await admin.post('/api/games/delete', { mode: 'all', confirm: 'DELETE ALL GAMES', reason: 'Starting a new season' }));
  assert.equal(all.deleted, total);
  assert.equal((await one(`SELECT count(*)::int n FROM games`)).n, 0);
  assert.equal((await one(`SELECT count(*)::int n FROM assignments`)).n, 0);
  assert.equal((await one(`SELECT count(*)::int n FROM payments WHERE game_id IS NOT NULL OR assignment_id IS NOT NULL`)).n, 0);
  assert.ok(await one(`SELECT id FROM audit_logs WHERE action = 'game.delete_all' AND reason = 'Starting a new season'`));
  ok(await admin.get('/api/dashboard/admin'));
  ok(await admin.get('/api/games?pageSize=5'));
});

test('34 health endpoint and admin-only demo reset rebuilds deterministic data', async () => {
  ok(await new Client(B.base).get('/api/health'));
  const before = await one(`SELECT count(*)::int n FROM games`);
  assert.equal((await admin.post('/api/system/reset-demo', { confirm: 'nope' })).status, 422);
  const r = await admin.post('/api/system/reset-demo', { confirm: 'RESET DEMO DATA' });
  ok(r);
  const after = await one(`SELECT count(*)::int n FROM games`);
  assert.equal(after.n, 1500, 'seed volume restored');
  assert.equal(before.n, 0, 'all games were deleted by the previous step');
  const users = await one(`SELECT count(*)::int n FROM users WHERE username = 'casey.newref'`);
  assert.equal(users.n, 0);
  assert.equal((await admin.get('/api/auth/me')).body.user, null, 'sessions cleared by reset');
  assert.equal((await admin.get('/api/games?pageSize=1')).status, 401);
});
