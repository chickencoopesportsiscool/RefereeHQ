/**
 * Browser end-to-end tests (Playwright, Chromium) against the built SPA served by the real server.
 * Prerequisite: `npm run build` (the server serves dist/public). Run: npm run test:e2e
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, Client, as, ok, type Booted } from './helpers.ts';

const { chromium } = await import('playwright');
let B: Booted;
let browser: any;
let api: Client;
const errors: string[] = [];
const ymd = (d: number) => new Date(Date.now() + d * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });

async function newPage(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, baseURL: B.base });
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => errors.push(`${page.url()} ${e.message}`));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/Failed to load resource.*40[13]/.test(m.text())) errors.push(`${page.url()} ${m.text()}`); });
  return page;
}
async function login(page: any, username: string, password = 'referee123') {
  await page.goto('/login');
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((u: URL) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

before(async () => {
  B = await boot();
  api = await as(B.base, 'anderson.shimkus', 'admin');
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await B?.close(); });

test('login: bad password shows an error; good password opens the dashboard', async () => {
  const page = await newPage();
  await page.goto('/games');
  await page.waitForURL(/\/login\?next=/);
  await page.locator('input[autocomplete="username"]').fill('anderson.shimkus');
  await page.locator('input[type="password"]').fill('wrong');
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.getByRole('alert').waitFor();
  assert.match(await page.getByRole('alert').innerText(), /invalid/i);
  await page.locator('input[type="password"]').fill('admin');
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(/\/games/);
  await page.getByRole('heading', { name: 'Games', exact: true }).waitFor();
  await page.context().close();
});

test('every sidebar page renders for the super administrator without runtime errors', async () => {
  const page = await newPage();
  await login(page, 'anderson.shimkus', 'admin');
  const paths = ['/', '/games', '/assignments', '/calendar', '/people', '/referees', '/assignors', '/availability', '/competitions', '/tournaments', '/teams', '/venues',
    '/payments', '/match-reports', '/assessments', '/certifications', '/communications', '/announcements', '/analytics', '/documents', '/audit-logs', '/settings', '/system', '/help'];
  const before = errors.length;
  for (const p of paths) {
    await page.goto(p);
    await page.locator('main h1, h1').first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(400);
    assert.equal(await page.getByText('Something went wrong').count(), 0, p);
  }
  assert.deepEqual(errors.slice(before), []);
  await page.context().close();
});

test('assignor workflow in the UI: assign from the candidate picker and publish', async () => {
  const tpl = await B.db.one<any>(`SELECT competition_id, home_team_id, away_team_id, venue_id, age_group, gender FROM games WHERE age_group = 'U15' ORDER BY id LIMIT 1`);
  const g = ok(await api.post('/api/games', { ...tpl, date: ymd(50), time: '08:30', status: 'Scheduled' }), 201);
  const page = await newPage();
  await login(page, 'anderson.shimkus', 'admin');
  await page.goto(`/games/${g.id}`);
  await page.getByRole('button', { name: 'Assign', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Assign', exact: true }).first().click();
  await page.getByText(/assigned|added/i).first().waitFor({ timeout: 10000 });
  const draft = await B.db.one<any>(`SELECT id, referee_id, status FROM assignments WHERE game_id = $1 AND referee_id IS NOT NULL`, [g.id]);
  assert.equal(draft.status, 'Draft');
  await page.getByRole('button', { name: /^Publish/ }).first().click();
  await page.waitForTimeout(1500);
  const pub = await B.db.one<any>(`SELECT status, published FROM assignments WHERE id = $1`, [draft.id]);
  assert.equal(pub.published, true);
  assert.equal(pub.status, 'Pending');
  (globalThis as any).__e2e = { gameId: g.id, asgId: draft.id, refId: draft.referee_id };
  await page.context().close();
});

test('referee workflow in the UI: accept the published assignment (mobile viewport)', async () => {
  const { gameId, asgId, refId } = (globalThis as any).__e2e;
  const u = await B.db.one<any>(`SELECT username FROM users WHERE id = $1`, [refId]);
  const page = await newPage({ width: 390, height: 844 });
  await login(page, u.username);
  await page.goto('/assignments');
  const card = page.locator(`a[href="/games/${gameId}"]`).first().locator('xpath=ancestor::div[.//button[normalize-space()="Accept"]][1]');
  await card.getByRole('button', { name: 'Accept' }).click();
  await page.waitForTimeout(1500);
  const a = await B.db.one<any>(`SELECT status FROM assignments WHERE id = $1`, [asgId]);
  assert.equal(a.status, 'Accepted');
  // the mobile navigation drawer opens
  await page.getByRole('button', { name: /menu|navigation/i }).first().click();
  await page.getByRole('link', { name: /Availability/ }).first().waitFor();
  await page.context().close();
});

test('referees cannot open administrative pages', async () => {
  const page = await newPage();
  await login(page, 'referee.demo');
  await page.goto('/audit-logs');
  await page.getByText('Access restricted').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Audit Logs' }).count(), 0, 'not in the sidebar');
  await page.context().close();
});

test('organization settings persist after reload', async () => {
  const page = await newPage();
  await login(page, 'anderson.shimkus', 'admin');
  await page.goto('/settings?section=scheduling');
  const input = page.getByLabel('Minimum rest between matches (minutes)');
  await input.fill('45');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await page.waitForTimeout(800);
  await page.reload();
  assert.equal(await page.getByLabel('Minimum rest between matches (minutes)').inputValue(), '45');
  const s = await B.db.one<any>(`SELECT value FROM system_settings WHERE key = 'scheduling'`);
  assert.equal(s.value.min_rest_minutes, 45);
  await page.context().close();
});

test('mass delete: delete selected games and then ALL games from the Games page', async () => {
  const page = await newPage();
  await login(page, 'anderson.shimkus', 'admin');
  await page.goto('/games');
  await page.locator('tbody input[type="checkbox"]').nth(0).check();
  await page.locator('tbody input[type="checkbox"]').nth(1).check();
  const before = (await B.db.one<any>(`SELECT count(*)::int n FROM games`)).n;
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await page.waitForTimeout(1500);
  assert.equal((await B.db.one<any>(`SELECT count(*)::int n FROM games`)).n, before - 2);

  await page.getByRole('button', { name: /Delete…/ }).click();
  await page.getByText('Delete ALL games (erase everything)').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(/Delete ALL/).first().waitFor();
  const confirmBtn = dialog.getByRole('button', { name: 'Delete permanently' });
  assert.equal(await confirmBtn.isDisabled(), true, 'requires typing the phrase');
  await dialog.locator('input').last().fill('DELETE ALL GAMES');
  await confirmBtn.click();
  await page.waitForTimeout(2500);
  assert.equal((await B.db.one<any>(`SELECT count(*)::int n FROM games`)).n, 0);
  await page.getByText(/No games/i).first().waitFor();
  await page.context().close();
});

test('no uncaught browser errors during the run', () => {
  assert.deepEqual(errors, []);
});
