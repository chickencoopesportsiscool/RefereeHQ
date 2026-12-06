/**
 * Deterministic demonstration seed.
 *  - Uses a fixed PRNG seed, so structure is identical on every run; dates are generated relative to "today"
 *    in the organization time zone so the demo never goes stale.
 *  - Idempotent: if the organization already exists, nothing is inserted (use --reset to wipe and reseed).
 *  - Everything is fictional. Certifications are marked 'simulated' and never 'verified'.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, insertMany, q } from '../db/index.ts';
import { migrate } from '../db/migrate.ts';
import { config } from '../config.ts';
import { hashPassword } from '../lib/crypto.ts';
import { zonedToUtc, zonedParts, addDays, weekdayOf } from '../lib/time.ts';
import { haversineMiles } from '../lib/formats.ts';
import { availabilityFor, type AvailRule } from '../domain/engine.ts';
import { PERMISSIONS, ROLES, GRADES, DEFAULT_SETTINGS, DEFAULT_FEES, ASSESSMENT_CRITERIA } from '../domain/catalog.ts';
import * as D from './data.ts';
import type { Connection } from '../db/pg.ts';

const TZ = 'America/Phoenix';

// ---------- deterministic PRNG ----------
function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
let rnd = mulberry32(20261205);
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)];
const chance = (p: number) => rnd() < p;
function weighted<T extends { weight: number }>(arr: T[]): T {
  const total = arr.reduce((s, x) => s + x.weight, 0);
  let r = rnd() * total;
  for (const x of arr) { r -= x.weight; if (r <= 0) return x; }
  return arr[arr.length - 1];
}
function shuffle<T>(arr: T[]): T[] { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const AVATAR_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#0891b2', '#4f46e5', '#9333ea', '#475569'];

const TABLES = ['championship_appointments', 'activity_events', 'audit_logs', 'documents', 'announcements', 'outbox', 'messages', 'thread_participants',
  'message_threads', 'notifications', 'assessments', 'match_report_cards', 'match_reports', 'payments', 'payment_batches', 'conflicts', 'availability',
  'assignment_responses', 'assignments', 'auto_assign_batches', 'games', 'tournament_rounds', 'tournaments', 'fields', 'venues', 'referee_conflicts',
  'competition_teams', 'teams', 'divisions', 'fee_schedules', 'competition_positions', 'competitions', 'seasons', 'certifications', 'assignor_profiles',
  'referee_profiles', 'auth_tokens', 'sessions', 'users', 'grade_levels', 'role_permissions', 'permissions', 'roles', 'system_settings', 'organizations'];

export async function resetDatabase(db: { query: Connection['query'] }) {
  await db.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
}

export async function seed(opts: { reset?: boolean; log?: (s: string) => void } = {}) {
  const log = opts.log ?? ((s: string) => console.log(s));
  rnd = mulberry32(20261205);
  if (opts.reset) { await pool.tx((c) => resetDatabase(c)); log('Database reset.'); }
  const existing = await q(`SELECT id FROM organizations WHERE slug = 'refereehq'`);
  if (existing.length) { log('Demo data already present; skipping seed (use --reset to rebuild).'); return { skipped: true }; }

  let adminPassword = 'admin';
  if (config.isProd) {
    if (!config.adminPassword || config.adminPassword.length < 12) throw new Error('Production seeding requires ADMIN_PASSWORD (12+ characters).');
    adminPassword = config.adminPassword;
  } else if (config.adminPassword) adminPassword = config.adminPassword;

  const t0 = Date.now();
  // ---------- people (generated before the transaction so password hashing runs in parallel) ----------
  const people = buildPeople();
  log(`Hashing ${people.length} passwords...`);
  const demoHashes = await Promise.all(people.map((p) => hashPassword(p.username === 'anderson.shimkus' ? adminPassword : config.demoPassword)));
  people.forEach((p, i) => { p.hash = demoHashes[i]; });

  const stats = await pool.tx(async (db) => buildDatabase(db, people, log));
  log(`Seed complete in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  return stats;
}

interface Person {
  key: number; first: string; last: string; username: string; email: string; role: string; city: D.City; lat: number; lng: number;
  status: string; is_minor: boolean; birth_year: number; created: Date; hash?: string; id?: number; grade?: string; years?: number; phone: string | null;
}

function buildPeople(): Person[] {
  const today = new Date();
  const used = new Set<string>();
  const people: Person[] = [];
  const mk = (role: string, first?: string, last?: string, username?: string, extra: Partial<Person> = {}) => {
    const f = first ?? pick(D.FIRST_NAMES), l = last ?? pick(D.LAST_NAMES);
    let u = username ?? `${f}.${l}`.toLowerCase().replace(/[^a-z.]/g, '');
    if (!username) { let n = 2; const base = u; while (used.has(u)) u = `${base}${n++}`; }
    used.add(u);
    const city = extra.city ?? (role === 'referee' ? weighted(D.CITIES) : weighted(D.CITIES.filter((c) => c.state === 'AZ')));
    const daysAgo = int(30, 1100);
    const p: Person = {
      key: people.length, first: f, last: l, username: u, email: `${u}@demo.refereehq.example`, role, city,
      lat: city.lat + (rnd() - 0.5) * 0.12, lng: city.lng + (rnd() - 0.5) * 0.12, status: 'active', is_minor: false,
      birth_year: today.getUTCFullYear() - int(20, 62), created: new Date(today.getTime() - daysAgo * 86400000),
      phone: chance(0.85) ? `(${pick(['480', '602', '623', '520', '928'])}) 555-01${String(int(0, 99)).padStart(2, '0')}` : null, ...extra,
    };
    people.push(p);
    return p;
  };
  const phx = D.CITIES[0], gilbert = D.CITIES[3];
  mk('super_admin', 'Anderson', 'Shimkus', 'anderson.shimkus', { city: phx, lat: 33.45, lng: -112.07, created: new Date(today.getTime() - 1200 * 86400000), birth_year: 1984, email: 'anderson.shimkus@refereehq.example', grade: 'fifa', years: 18 });
  mk('regional_admin', 'Renata', 'Velasquez', 'regional.demo', { city: phx });
  mk('assignor', 'Marcus', 'Whitfield', 'assignor.demo', { city: gilbert });
  mk('league_admin', 'Dana', 'Kessler', 'league.demo', { city: D.CITIES[1] });
  mk('mentor', 'Graham', 'Holloway', 'mentor.demo', { city: D.CITIES[4] });
  mk('referee', 'Jordan', 'Avery', 'referee.demo', { city: gilbert, lat: 33.35, lng: -111.79, grade: 'regional_upgrade', years: 6, birth_year: 1996 });
  for (let i = 0; i < 5; i++) mk('regional_admin');
  for (let i = 0; i < 7; i++) mk('assignor');
  for (let i = 0; i < 19; i++) mk('league_admin');
  for (let i = 0; i < 14; i++) mk('mentor');
  // 399 more referees (400 total)
  const gradePlan: [string, number][] = [['grassroots', 90], ['regional', 130], ['regional_upgrade', 39], ['national', 50], ['national_upgrade', 25], ['professional', 25], ['fifa', 8], ['fifa_ar', 10], ['emeritus', 22]];
  const grades: string[] = [];
  for (const [g, n] of gradePlan) for (let i = 0; i < n; i++) grades.push(g);
  const shuffled = shuffle(grades);
  for (let i = 0; i < 399; i++) {
    const g = shuffled[i];
    const minor = g === 'grassroots' && chance(0.38);
    const yearsBy: Record<string, [number, number]> = { grassroots: [0, 3], regional: [2, 9], regional_upgrade: [4, 10], national: [8, 18], national_upgrade: [9, 16], professional: [10, 22], fifa: [14, 25], fifa_ar: [12, 24], emeritus: [25, 40] };
    const [ya, yb] = yearsBy[g];
    const p = mk('referee', undefined, undefined, undefined, {
      grade: g, years: int(ya, yb), is_minor: minor,
      birth_year: minor ? new Date().getUTCFullYear() - int(14, 17) : g === 'emeritus' ? new Date().getUTCFullYear() - int(55, 72) : new Date().getUTCFullYear() - int(19, 50),
    });
    if (minor) p.phone = null;
  }
  // statuses
  const refs = people.filter((p) => p.role === 'referee' && p.username !== 'referee.demo');
  shuffle(refs).slice(0, 30).forEach((p, i) => { p.status = i < 18 ? 'inactive' : i < 25 ? 'suspended' : 'pending'; });
  return people;
}

async function buildDatabase(db: Connection, people: Person[], log: (s: string) => void) {
  const now = Date.now();
  const today = zonedParts(new Date(), TZ).date;
  const counts: Record<string, number> = {};

  // ---------- org, roles, permissions, grades, settings ----------
  const [org] = await insertMany(db, 'organizations', ['name', 'slug', 'contact_email', 'contact_phone', 'address', 'website', 'timezone', 'currency', 'state'],
    [['RefereeHQ', 'refereehq', 'support@refereehq.example', '(602) 555-0100', '100 N Demo Plaza, Phoenix, AZ 85004', 'https://refereehq.example', TZ, 'USD', 'AZ']], 'id');
  const permRows = await insertMany(db, 'permissions', ['key', 'category', 'description'], PERMISSIONS.map((p) => [p.key, p.category, p.description]), 'id, key');
  const permId = new Map(permRows.map((r) => [r.key, r.id]));
  const roleRows = await insertMany(db, 'roles', ['key', 'name', 'description', 'rank'], ROLES.map((r) => [r.key, r.name, r.description, r.rank]), 'id, key');
  const roleId = new Map(roleRows.map((r) => [r.key, r.id]));
  const rp: unknown[][] = [];
  for (const r of ROLES) for (const p of r.permissions) rp.push([roleId.get(r.key), permId.get(p)]);
  await insertMany(db, 'role_permissions', ['role_id', 'permission_id'], rp);
  await insertMany(db, 'grade_levels', ['key', 'name', 'rank', 'color'], GRADES.map((g) => [g.key, g.name, g.rank, g.color]));
  const gradeRank = new Map(GRADES.map((g) => [g.key, g.rank]));
  await insertMany(db, 'system_settings', ['key', 'value'], Object.entries(DEFAULT_SETTINGS).map(([k, v]) => [k, v]));
  await insertMany(db, 'fee_schedules', ['competition_id', 'position', 'fee_cents'], Object.entries(DEFAULT_FEES).map(([p, f]) => [null, p, f]));

  // ---------- users ----------
  const userRows = await insertMany(db, 'users',
    ['org_id', 'role_id', 'username', 'email', 'password_hash', 'first_name', 'last_name', 'phone', 'city', 'state', 'timezone', 'avatar_color', 'status', 'is_minor',
      'birth_year', 'email_verified_at', 'last_login_at', 'last_activity_at', 'is_demo', 'created_at', 'updated_at'],
    people.map((p) => {
      const lastLogin = p.status === 'active' ? new Date(now - int(0, 30 * 24) * 3600000) : p.status === 'pending' ? null : new Date(now - int(40, 200) * 86400000);
      return [org.id, roleId.get(p.role), p.username, p.email, p.hash, p.first, p.last, p.is_minor ? null : p.phone, p.city.city, p.city.state, TZ,
        AVATAR_COLORS[p.key % AVATAR_COLORS.length], p.status, p.is_minor, p.birth_year, p.status === 'pending' ? null : p.created, lastLogin, lastLogin,
        p.username !== 'anderson.shimkus', p.created, p.created];
    }), 'id, username');
  const idByUser = new Map(userRows.map((r) => [r.username, r.id]));
  people.forEach((p) => { p.id = idByUser.get(p.username); });
  counts.users = userRows.length;
  const admin = people[0];
  const refDemo = people.find((p) => p.username === 'referee.demo')!;
  const staff = people.filter((p) => p.role !== 'referee');
  const assignors = people.filter((p) => p.role === 'assignor');
  const leagueAdmins = people.filter((p) => p.role === 'league_admin');
  const mentors = people.filter((p) => p.role === 'mentor');
  const officials = people.filter((p) => p.role === 'referee' || p.username === 'anderson.shimkus');

  // ---------- referee profiles, certifications ----------
  const compByShort = new Map<string, number>();
  const profileRows: unknown[][] = [];
  const certRows: unknown[][] = [];
  const certInfo = new Map<number, { exp: string; bg: string; sg: string; status: string | null }>();
  let code = 10001;
  for (const p of officials) {
    const g = p.grade!;
    const positions = g === 'fifa_ar' ? ['AR1', 'AR2'] : g === 'grassroots' ? ['REF', 'AR1'] : chance(0.5) ? ['REF'] : ['REF', 'AR1', 'AR2'];
    profileRows.push([p.id, `RHQ-${code++}`, g, p.years ?? 1, pick([15, 20, 25, 30, 40, 50, 75]), p.is_minor ? 2 : int(2, 4), positions, [], [p.city.city],
      p.is_minor ? '08:00' : null, p.is_minor ? '18:00' : null, p.lat, p.lng, chance(0.7) ? (int(25, 50) / 10) : null,
      chance(0.15) ? pick(['Strong communicator; good candidate for mentoring newer officials.', 'Requested fewer early-morning games.', 'Completed advanced positioning clinic.', 'Prefers East Valley venues.', 'Excellent fitness test results this season.']) : null,
      p.created.toISOString().slice(0, 10), p.is_minor ? null : `${pick(D.FIRST_NAMES)} ${p.last} (spouse/family) — (555) 0100`]);
    // certification
    const r = rnd();
    let expDays: number;
    if (p.username === 'referee.demo') expDays = 180;
    else if (p.username === 'anderson.shimkus') expDays = 400;
    else if (r < 0.74) expDays = int(70, 540);
    else if (r < 0.88) expDays = int(1, 59);
    else expDays = -int(5, 200);
    const exp = addDays(today, expDays);
    const issue = addDays(exp, -365);
    const minor = p.is_minor;
    const bg = minor ? 'not_required' : chance(0.94) || p.username === 'referee.demo' || p.username === 'anderson.shimkus' ? 'cleared' : pick(['pending', 'expired']);
    const sg = chance(0.95) || ['referee.demo', 'anderson.shimkus'].includes(p.username) ? 'complete' : pick(['pending', 'expired']);
    const manual = p.status === 'suspended' ? 'Suspended' : p.status === 'pending' ? 'Pending Verification' : chance(0.02) ? 'Pending Verification' : null;
    certInfo.set(p.id!, { exp, bg, sg, status: manual });
    const yr = Number(exp.slice(0, 4));
    const issuer = ['fifa', 'fifa_ar'].includes(g) ? 'Simulated National Federation' : ['professional'].includes(g) ? 'Simulated Professional Referee Org.' : 'Simulated State Referee Committee';
    certRows.push([p.id, g, `SIM-${String(p.id).padStart(4, '0')}-${int(100000, 999999)}`, issuer, issue, exp, yr, chance(0.92), ['fifa', 'fifa_ar', 'professional', 'national', 'national_upgrade'].includes(g) ? (chance(0.9) ? 'passed' : 'pending') : 'not_required',
      bg, sg, ['regional_upgrade', 'national_upgrade'].includes(g) ? chance(0.6) : false, 'simulated', manual, true, 'Simulated demonstration record — not verified with any governing body.']);
  }
  await insertMany(db, 'referee_profiles', ['user_id', 'referee_code', 'grade', 'years_experience', 'preferred_travel_miles', 'max_games_per_day', 'preferred_positions',
    'preferred_competition_ids', 'preferred_cities', 'preferred_start_time', 'preferred_end_time', 'home_lat', 'home_lng', 'admin_rating', 'admin_notes', 'registration_date', 'emergency_contact'], profileRows);
  await insertMany(db, 'certifications', ['user_id', 'classification', 'cert_number', 'issuing_org', 'issue_date', 'expiration_date', 'registration_year', 'training_complete',
    'fitness_status', 'background_status', 'safeguarding_status', 'upgrade_eligible', 'verification_status', 'manual_status', 'is_primary', 'notes'], certRows);
  // a few historical (non-primary) certifications for upgrade history
  const histCerts: unknown[][] = [];
  for (const p of officials.filter((x) => ['national', 'professional', 'fifa', 'regional_upgrade'].includes(x.grade!)).slice(0, 60)) {
    const prev = p.grade === 'regional_upgrade' ? 'regional' : p.grade === 'national' ? 'regional_upgrade' : p.grade === 'professional' ? 'national' : 'professional';
    const exp = addDays(today, -int(200, 500));
    histCerts.push([p.id, prev, `SIM-H${p.id}-${int(10000, 99999)}`, 'Simulated State Referee Committee', addDays(exp, -365), exp, Number(exp.slice(0, 4)), true, 'not_required', 'cleared', 'complete', false, 'simulated', 'Inactive', false, 'Superseded by upgrade (simulated).']);
  }
  await insertMany(db, 'certifications', ['user_id', 'classification', 'cert_number', 'issuing_org', 'issue_date', 'expiration_date', 'registration_year', 'training_complete',
    'fitness_status', 'background_status', 'safeguarding_status', 'upgrade_eligible', 'verification_status', 'manual_status', 'is_primary', 'notes'], histCerts);
  await insertMany(db, 'assignor_profiles', ['user_id', 'title', 'region'], assignors.map((a, i) => [a.id, i === 0 ? 'Lead Assignor — East Valley' : pick(['Assignor', 'Senior Assignor', 'Tournament Assignor']), pick(['East Valley', 'West Valley', 'Central Phoenix', 'Southern Arizona', 'Northern Arizona'])]));
  counts.referees = officials.length;

  // ---------- season & competitions ----------
  const [season] = await insertMany(db, 'seasons', ['org_id', 'name', 'start_date', 'end_date'], [[org.id, '2026–27 Season', addDays(today, -160), addDays(today, 200)]], 'id');
  await insertMany(db, 'seasons', ['org_id', 'name', 'start_date', 'end_date'], [[org.id, 'Spring 2026', addDays(today, -340), addDays(today, -161)]]);
  const compRows = await insertMany(db, 'competitions', ['org_id', 'season_id', 'name', 'short_name', 'category', 'level', 'color', 'icon', 'description', 'admin_user_id', 'assignor_user_id',
    'match_rules', 'scheduling_rules', 'default_duration_min', 'default_halftime_min', 'min_referee_age', 'requires_background', 'requires_safeguarding', 'requires_fitness'],
    D.COMPETITIONS.map((c, i) => {
      const dur = c.duration ?? (c.level === 'recreational' ? 50 : c.ages.some((a) => ['U13', 'U14'].includes(a)) && c.level !== 'elite_youth' ? 70 : 90);
      return [org.id, season.id, c.name, c.short, c.category, c.level, c.color, c.icon,
        `Simulated ${c.category} competition record for demonstration purposes only. Not affiliated with, endorsed by, or sourced from any governing body or league.`,
        leagueAdmins[i % leagueAdmins.length].id, i === 0 || i % 4 === 0 || i === 13 || i === 24 ? assignors[0].id : assignors[i % assignors.length].id,
        c.level === 'recreational' ? 'Small-sided where applicable; no heading for U11 and below; unlimited substitutions.' : 'Laws of the Game apply with competition-specific substitution and roster rules.',
        c.level === 'high_school' ? 'Weekday matches after 3:30 PM; crews must arrive 30 minutes before kickoff.' : 'Crews arrive 45 minutes before kickoff; match card checks 30 minutes prior.',
        dur, c.half ?? (dur >= 80 ? 15 : 10), c.minAge, c.bg, c.sg, c.fit];
    }), 'id, short_name, level, default_duration_min, default_halftime_min, assignor_user_id');
  compRows.forEach((r) => compByShort.set(r.short_name, r.id));
  const compMeta = new Map(compRows.map((r) => [r.id, r]));
  const posRows: unknown[][] = [];
  const feeRows: unknown[][] = [];
  const divRows: unknown[][] = [];
  D.COMPETITIONS.forEach((c) => {
    const id = compByShort.get(c.short)!;
    for (const [p, req, min] of c.positions) posRows.push([id, p, req, min]);
    for (const [p, f] of Object.entries(c.fees)) feeRows.push([id, p, f]);
    for (const a of c.ages) for (const g of c.genders) divRows.push([id, `${a} ${g}`, a, g]);
  });
  await insertMany(db, 'competition_positions', ['competition_id', 'position', 'required', 'min_grade_rank'], posRows);
  await insertMany(db, 'fee_schedules', ['competition_id', 'position', 'fee_cents'], feeRows);
  const divs = await insertMany(db, 'divisions', ['competition_id', 'name', 'age_group', 'gender'], divRows, 'id, competition_id, age_group, gender');
  const divKey = new Map(divs.map((d) => [`${d.competition_id}|${d.age_group}|${d.gender}`, d.id]));
  // referee preferences referencing competitions
  for (const p of officials.filter(() => chance(0.5))) {
    const prefs = shuffle([...compByShort.values()]).slice(0, int(1, 3));
    await db.query('UPDATE referee_profiles SET preferred_competition_ids = $2 WHERE user_id = $1', [p.id, prefs]);
  }
  counts.competitions = compRows.length;

  // ---------- teams ----------
  const youthAges = ['U7', 'U8', 'U9', 'U10', 'U11', 'U12', 'U13', 'U14', 'U15', 'U16', 'U17', 'U19'];
  const combos: [string, string][] = [];
  for (const a of youthAges) for (const g of ['Boys', 'Girls']) combos.push([a, g]);
  const teamSeeds: { name: string; club: string; age: string; gender: string; pool: string; city: D.City }[] = [];
  const azCities = D.CITIES.filter((c) => c.state === 'AZ' && !['Flagstaff', 'Tucson'].includes(c.city));
  for (let i = 0; i < 138; i++) {
    const [age, gender] = combos[i % combos.length];
    const club = D.CLUBS[i % D.CLUBS.length];
    const tier = i >= 120 ? ' Premier' : '';
    teamSeeds.push({ name: `${club} ${age} ${gender}${tier}`, club, age, gender, pool: 'youth', city: azCities[i % azCities.length] });
  }
  for (const s of D.HIGH_SCHOOLS) for (const g of ['Boys', 'Girls']) teamSeeds.push({ name: `${s} ${g} Varsity`, club: s, age: 'High School', gender: g, pool: 'hs', city: pick(azCities) });
  for (const s of D.COLLEGES) for (const g of ['Men', 'Women']) teamSeeds.push({ name: `${s} ${g}`, club: s, age: 'Collegiate', gender: g, pool: 'college', city: pick(azCities) });
  for (const s of D.ADULT_TEAMS) teamSeeds.push({ name: s, club: s, age: 'Adult Amateur', gender: 'Men', pool: 'adult', city: pick(azCities) });
  for (const s of D.PRO_TEAMS) teamSeeds.push({ name: s, club: s, age: 'Professional', gender: 'Men', pool: 'pro', city: pick(azCities) });
  const teamRows = await insertMany(db, 'teams', ['org_id', 'name', 'club_name', 'age_group', 'gender', 'city', 'state', 'coach_name', 'contact_email', 'color'],
    teamSeeds.map((t, i) => [org.id, t.name, t.club, t.age, t.gender, t.city.city, 'AZ', `${pick(D.FIRST_NAMES)} ${pick(D.LAST_NAMES)}`, `team${i + 1}@demo-club.example`, AVATAR_COLORS[i % AVATAR_COLORS.length]]),
    'id, name, club_name, age_group, gender');
  const teams = teamRows.map((r, i) => ({ ...r, pool: teamSeeds[i].pool }));
  counts.teams = teams.length;

  // declared conflicts of interest
  const confRows: unknown[][] = [];
  for (const p of shuffle(officials.filter((o) => o.username !== 'referee.demo' && o.username !== 'anderson.shimkus')).slice(0, 42)) {
    confRows.push([p.id, pick(D.CLUBS), null, pick(['Child plays for club', 'Former coach at club', 'Employed by club', 'Sibling coaches at club', 'Board member'])]);
  }
  confRows.push([refDemo.id, 'Saguaro FC', null, 'Child plays for club']);
  await insertMany(db, 'referee_conflicts', ['referee_id', 'club_name', 'team_id', 'reason'], confRows);
  const conflictClubs = new Map<number, Set<string>>();
  for (const r of confRows) { const id = r[0] as number; if (!conflictClubs.has(id)) conflictClubs.set(id, new Set()); conflictClubs.get(id)!.add(r[1] as string); }

  // ---------- venues & fields ----------
  const venueSeeds: { name: string; city: D.City; fields: number; lat: number; lng: number }[] = [];
  const venueCities: [string, number][] = [['Gilbert', 8], ['Mesa', 8], ['Chandler', 7], ['Tempe', 5], ['Phoenix', 10], ['Scottsdale', 5], ['Glendale', 3], ['Peoria', 2], ['Queen Creek', 3], ['Surprise', 2], ['Goodyear', 2], ['Tucson', 3], ['Casa Grande', 1], ['Maricopa', 1]];
  const usedNames = new Set<string>();
  for (const [cname, n] of venueCities) {
    const city = D.CITIES.find((c) => c.city === cname)!;
    for (let i = 0; i < n; i++) {
      let name = '';
      do { name = `${cname} ${pick(['North', 'South', 'East', 'West', 'Central', 'Desert', 'Mountain View', 'Riverside', 'Sunset', 'Canyon', 'Heritage', 'Legacy'])} ${pick(D.VENUE_PREFIXES)}`; } while (usedNames.has(name));
      usedNames.add(name);
      venueSeeds.push({ name, city, fields: 0, lat: city.lat + (rnd() - 0.5) * 0.09, lng: city.lng + (rnd() - 0.5) * 0.09 });
    }
  }
  // distribute 150 fields over 60 venues (min 1)
  venueSeeds.forEach((v) => { v.fields = 1; });
  for (let k = 0; k < 90; k++) { const v = venueSeeds[int(0, venueSeeds.length - 1)]; if (v.fields < 8) v.fields++; else k--; }
  const venueRows = await insertMany(db, 'venues', ['org_id', 'name', 'address', 'city', 'state', 'postal_code', 'lat', 'lng', 'parking_info', 'checkin_location', 'facilities', 'instructions', 'contact_name', 'contact_phone', 'contact_email'],
    venueSeeds.map((v) => [org.id, v.name, `${int(100, 9800)} ${pick(['E', 'W', 'N', 'S'])} ${pick(D.STREETS)}`, v.city.city, 'AZ', `85${int(100, 399)}`, v.lat, v.lng,
      pick(['Free lot on the north side; overflow on the street.', 'Paved lot by the main entrance. Officials may use staff parking.', 'Large dirt lot; arrive early on tournament weekends.', 'Parking garage adjacent; validation available at check-in.']),
      pick(['Officials tent next to Field 1', 'Main building front desk', 'Concession stand window', 'Tournament HQ trailer by the north lot']),
      pick(['Restrooms, shaded seating, water station', 'Locker room with showers for officials', 'Restrooms only', 'Officials room with lockers, ice, and first aid kit']),
      pick(['Check in 30 minutes before first kickoff. Heat protocol in effect above 100°F.', 'Lightning detector on site; follow the 30-minute rule.', 'No pets allowed on site. Field marshals handle team check-in.', 'Report field issues to the site director before kickoff.']),
      `${pick(D.FIRST_NAMES)} ${pick(D.LAST_NAMES)}`, `(480) 555-01${String(int(0, 99)).padStart(2, '0')}`, `site${int(1, 99)}@demo-venue.example`]), 'id, name, city, lat, lng');
  const fieldRowsIn: unknown[][] = [];
  venueRows.forEach((v, i) => {
    for (let f = 1; f <= venueSeeds[i].fields; f++) fieldRowsIn.push([v.id, venueSeeds[i].fields === 1 ? 'Main Field' : `Field ${f}`, String(f), f % 3 === 0 ? 'Artificial Turf' : f % 7 === 0 ? 'Hybrid' : 'Natural Grass', pick(['Full (110x70)', 'Full (120x75)', '9v9 (80x55)', '7v7 (60x40)']), chance(0.6)]);
  });
  const fieldRows = await insertMany(db, 'fields', ['venue_id', 'name', 'number', 'surface', 'size', 'has_lights'], fieldRowsIn, 'id, venue_id, number');
  const fieldsByVenue = new Map<number, number[]>();
  for (const f of fieldRows) { if (!fieldsByVenue.has(f.venue_id)) fieldsByVenue.set(f.venue_id, []); fieldsByVenue.get(f.venue_id)!.push(f.id); }
  counts.venues = venueRows.length; counts.fields = fieldRows.length;

  // ---------- tournaments ----------
  const tournRows = await insertMany(db, 'tournaments', ['org_id', 'competition_id', 'name', 'format', 'start_date', 'end_date', 'status', 'director_name', 'description', 'bonus_cents', 'age_divisions'],
    D.TOURNAMENTS.map((t) => {
      const start = addDays(today, t.startOffset), end = addDays(start, t.days - 1);
      const status = end < today ? 'completed' : start <= today ? 'in_progress' : 'upcoming';
      const comp = D.COMPETITIONS.find((c) => c.short === t.comp)!;
      return [org.id, compByShort.get(t.comp), t.name, t.format, start, end, status, `${pick(D.FIRST_NAMES)} ${pick(D.LAST_NAMES)}`,
        `Simulated tournament record for demonstration. ${t.format} format across multiple venues.`, t.bonus, comp.ages.slice(-3)];
    }), 'id, name, competition_id, start_date, end_date');
  counts.tournaments = tournRows.length;

  // ---------- games ----------
  const fieldBusy = new Map<number, [number, number][]>();
  const fieldFree = (fid: number, s: number, e: number) => !(fieldBusy.get(fid) ?? []).some(([a, b]) => a < e + 15 * 60000 && b > s - 15 * 60000);
  const occupy = (fid: number, s: number, e: number) => { if (!fieldBusy.has(fid)) fieldBusy.set(fid, []); fieldBusy.get(fid)!.push([s, e]); };
  const venuesAZMetro = venueRows.filter((v) => !['Tucson', 'Casa Grande'].includes(v.city));
  interface G { travel_cents?: number; comp: number; tournament: number | null; round: number | null; age: string; gender: string; home: number; away: number; start: number; dur: number; half: number; venue: number; field: number; status: string; priority: boolean; playoff: boolean; localDate: string }
  const games: G[] = [];
  const compSeedById = new Map(D.COMPETITIONS.map((c) => [compByShort.get(c.short)!, c]));
  const teamPool = (c: D.CompSeed, age: string, gender: string) => teams.filter((t) => t.pool === c.teamPool && (c.teamPool !== 'youth' || t.age_group === age) && (gender === 'Coed' || c.teamPool === 'adult' || c.teamPool === 'pro' || t.gender === gender));
  const placeGame = (compId: number, date: string, times: string[], opts: { tournament?: number; round?: number; age?: string; gender?: string; venues?: any[]; playoff?: boolean } = {}): boolean => {
    const c = compSeedById.get(compId)!;
    const meta = compMeta.get(compId)!;
    let age = opts.age ?? pick(c.ages);
    let gender = opts.gender ?? pick(c.genders);
    let pool = teamPool(c, age, gender);
    for (let tries = 0; pool.length < 2 && tries < 10; tries++) { age = pick(c.ages); gender = pick(c.genders); pool = teamPool(c, age, gender); }
    if (pool.length < 2) return false;
    const [home, away] = shuffle(pool).slice(0, 2);
    for (let attempt = 0; attempt < 14; attempt++) {
      const time = pick(times);
      const start = zonedToUtc(date, time, TZ).getTime();
      const dur = meta.default_duration_min, half = meta.default_halftime_min;
      const end = start + (dur + half) * 60000;
      const venue = pick(opts.venues ?? (chance(0.93) ? venuesAZMetro : venueRows));
      const fid = pick(fieldsByVenue.get(venue.id)!);
      if (!fieldFree(fid, start, end)) continue;
      occupy(fid, start, end);
      games.push({ comp: compId, tournament: opts.tournament ?? null, round: opts.round ?? null, age, gender: gender === 'Coed' ? 'Coed' : gender, home: home.id, away: away.id, start, dur, half, venue: venue.id, field: fid, status: 'Scheduled', priority: false, playoff: !!opts.playoff, localDate: date });
      return true;
    }
    return false;
  };
  const SLOTS = {
    youth: ['08:00', '09:00', '09:30', '10:30', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'],
    rec: ['08:00', '08:30', '09:15', '10:00', '10:45', '11:30'],
    evening: ['17:30', '18:00', '18:30', '19:00', '19:30'],
    hs: ['15:45', '16:00', '18:00', '18:30'], college: ['13:00', '17:00', '19:00'], adult: ['08:00', '10:00', '12:00', '19:30', '20:00'], pro: ['18:00', '19:00', '19:30'],
  };
  // tournament games
  for (let ti = 0; ti < D.TOURNAMENTS.length; ti++) {
    const t = D.TOURNAMENTS[ti], tr = tournRows[ti];
    const comp = D.COMPETITIONS.find((c) => c.short === t.comp)!;
    let stages: [string, string, number][];
    if (t.format === 'Showcase') stages = Array.from({ length: t.days }, (_, d) => [`Showcase Day ${d + 1}`, 'showcase', Math.round(t.games / t.days)] as [string, string, number]);
    else if (t.format === 'Knockout') stages = t.games >= 15 ? [['Round of 16', 'knockout', 8], ['Quarterfinals', 'quarterfinal', 4], ['Semifinals', 'semifinal', 2], ['Final', 'final', 1]] : [['Quarterfinals', 'quarterfinal', 4], ['Semifinals', 'semifinal', 2], ['Final', 'final', 1]];
    else if (t.format === 'Round Robin + Final') stages = [['Round Robin', 'round_robin', t.games - 2], ['Third Place', 'consolation', 1], ['Final', 'final', 1]];
    else stages = [['Group Stage', 'group', t.games - 8], ['Quarterfinals', 'quarterfinal', 4], ['Semifinals', 'semifinal', 2], ['Consolation', 'consolation', 1], ['Final', 'final', 1]];
    const rounds = await insertMany(db, 'tournament_rounds', ['tournament_id', 'name', 'stage', 'sort_order'], stages.map(([n, s], i) => [tr.id, n, s, i]), 'id');
    const tVenues = shuffle(venuesAZMetro).slice(0, 3);
    const age = comp.ages[comp.ages.length - 1], gender = comp.genders[0];
    stages.forEach(([, stage, n], si) => {
      const dayIdx = stage === 'showcase' ? si : stage === 'group' || stage === 'round_robin' || stage === 'knockout' ? 0 : t.days - 1;
      const date = addDays(tr.start_date, Math.min(dayIdx + (stage === 'group' && t.days > 2 ? int(0, 1) : 0), t.days - 1));
      const times = comp.teamPool === 'college' || comp.teamPool === 'pro' ? SLOTS.pro : stage === 'final' ? ['15:00', '16:00', '17:00'] : SLOTS.youth;
      for (let k = 0; k < n; k++) placeGame(tr.competition_id, date, times, { tournament: tr.id, round: rounds[si].id, venues: tVenues, playoff: ['final', 'semifinal'].includes(stage), age: chance(0.6) ? age : undefined, gender: chance(0.6) ? gender : undefined });
    });
  }
  // league games across -120..+60 days
  const compsWeighted = D.COMPETITIONS.map((c) => ({ ...c, id: compByShort.get(c.short)!, weight: c.weight }));
  let safety = 0;
  while (games.length < 1500 && safety++ < 20000) {
    const c = weighted(compsWeighted);
    const future = games.length % 5 === 0;
    let day = future ? int(0, 60) : -int(1, 120);
    let date = addDays(today, day);
    const wd = weekdayOf(date);
    let times = SLOTS.youth;
    if (c.level === 'recreational') { if (wd !== 6) date = addDays(date, 6 - wd); times = SLOTS.rec; }
    else if (c.level === 'high_school') { if (![2, 4].includes(wd)) date = addDays(date, wd < 2 ? 2 - wd : wd < 4 ? 4 - wd : 9 - wd); times = SLOTS.hs; }
    else if (c.level === 'collegiate') { if (![5, 0].includes(wd)) date = addDays(date, (5 - wd + 7) % 7); times = SLOTS.college; }
    else if (c.level === 'adult') { if (![0, 3].includes(wd)) date = addDays(date, (7 - wd) % 7); times = SLOTS.adult; }
    else if (c.level === 'professional') { if (wd !== 6) date = addDays(date, 6 - wd); times = SLOTS.pro; }
    else if (![0, 6].includes(wd)) { if (chance(0.3)) times = SLOTS.evening; else date = addDays(date, 6 - wd); }
    day = 0;
    if (date > addDays(today, 60)) date = addDays(date, -7);
    placeGame(c.id, date, times);
  }
  games.sort((a, b) => a.start - b.start);
  // statuses
  const featured = games.findIndex((g) => g.tournament === tournRows[11].id && g.playoff);
  for (const [i, g] of games.entries()) {
    const end = g.start + (g.dur + g.half) * 60000;
    if (end < now) {
      const r = rnd();
      g.status = g.tournament ? 'Completed' : r < 0.925 ? 'Completed' : r < 0.96 ? 'Canceled' : r < 0.985 ? 'Postponed' : 'Abandoned';
    } else if (g.start <= now) g.status = 'In Progress';
    else if (chance(0.012)) g.status = 'Postponed';
    else if (chance(0.01)) g.status = 'Canceled';
    else if (g.start - now > 40 * 86400000 && chance(0.05)) g.status = 'Draft';
    if (g.playoff || (g.start > now && g.start - now < 10 * 86400000 && chance(0.04))) g.priority = true;
    if (i === featured) { g.priority = true; g.playoff = true; g.status = 'Scheduled'; }
  }
  for (const g of games) g.travel_cents = chance(0.08) ? int(15, 40) * 100 : 0;
  const compCode = new Map(D.COMPETITIONS.map((c) => [compByShort.get(c.short)!, c.short]));
  const gameRows = await insertMany(db, 'games', ['org_id', 'game_number', 'external_id', 'competition_id', 'tournament_id', 'round_id', 'division_id', 'age_group', 'gender', 'home_team_id', 'away_team_id',
    'starts_at', 'duration_min', 'halftime_min', 'venue_id', 'field_id', 'status', 'assignor_id', 'notes', 'special_instructions', 'is_priority', 'is_playoff', 'travel_cents', 'created_by', 'created_at', 'updated_at', 'canceled_at', 'cancel_reason'],
    games.map((g, i) => {
      const created = new Date(Math.min(now, g.start) - int(7, 40) * 86400000);
      const canceled = ['Canceled', 'Postponed'].includes(g.status);
      return [org.id, `RHQ-${100001 + i}`, `${compCode.get(g.comp)}-${int(10000, 99999)}`, g.comp, g.tournament, g.round, divKey.get(`${g.comp}|${g.age}|${g.gender}`) ?? null, g.age, g.gender, g.home, g.away,
        new Date(g.start), g.dur, g.half, g.venue, g.field, g.status, compMeta.get(g.comp)!.assignor_user_id,
        chance(0.12) ? pick(['Rivalry match — crew should be prepared for a high-intensity game.', 'Live-streamed match.', 'College scouts expected.', 'Senior night ceremony before kickoff.']) : null,
        g.playoff ? 'Playoff match: crew arrives 60 minutes before kickoff. Extra time and kicks from the penalty mark if tied.' : chance(0.1) ? pick(['Heat protocol: cooling breaks at the 22nd and 67th minute if WBGT exceeds threshold.', 'Use the north parking lot; south lot closed for construction.', 'Check in with the site director in the blue tent.']) : null,
        g.priority, g.playoff, g.travel_cents, admin.id, created, created, canceled ? new Date(Math.min(g.start, now) - int(1, 72) * 3600000) : null,
        canceled ? pick(['Field closure due to weather', 'Team forfeit', 'Venue double-booked by the city', 'Lightning in the area', 'Heat advisory']) : null];
    }), 'id, starts_at, status, competition_id, venue_id, tournament_id, is_playoff');
  counts.games = gameRows.length;
  const venueById = new Map(venueRows.map((v) => [v.id, v]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const ctRows = new Set<string>();
  games.forEach((g) => { ctRows.add(`${g.comp}|${g.home}`); ctRows.add(`${g.comp}|${g.away}`); });
  await insertMany(db, 'competition_teams', ['competition_id', 'team_id'], [...ctRows].map((s) => s.split('|').map(Number)));

  // ---------- availability ----------
  const availRows: unknown[][] = [];
  const availByRef = new Map<number, AvailRule[]>();
  const addAvail = (uid: number, r: AvailRule) => { availRows.push([uid, r.kind, r.weekday, r.date, r.end_date, r.start_time, r.end_time, r.status, null]); if (!availByRef.has(uid)) availByRef.set(uid, []); availByRef.get(uid)!.push(r); };
  for (const p of officials) {
    if (p.username === 'anderson.shimkus') continue;
    if (p.username === 'referee.demo' || chance(0.75)) {
      if (chance(0.85)) addAvail(p.id!, { kind: 'recurring', weekday: 6, date: null, end_date: null, start_time: '07:00', end_time: '19:00', status: 'available' });
      if (chance(0.65)) addAvail(p.id!, { kind: 'recurring', weekday: 0, date: null, end_date: null, start_time: '08:00', end_time: '18:00', status: 'available' });
      for (const wd of [2, 4]) if (chance(0.45)) addAvail(p.id!, { kind: 'recurring', weekday: wd, date: null, end_date: null, start_time: '15:00', end_time: '21:30', status: 'available' });
      if (chance(0.2)) addAvail(p.id!, { kind: 'recurring', weekday: 5, date: null, end_date: null, start_time: null, end_time: null, status: 'unavailable' });
    }
    if (chance(0.18)) { const d = addDays(today, int(1, 40)); addAvail(p.id!, { kind: 'date', weekday: null, date: d, end_date: null, start_time: null, end_time: null, status: 'unavailable' }); }
    if (chance(0.05)) { const d = addDays(today, int(5, 45)); addAvail(p.id!, { kind: 'vacation', weekday: null, date: d, end_date: addDays(d, int(3, 10)), start_time: null, end_time: null, status: 'unavailable' }); }
  }
  await insertMany(db, 'availability', ['user_id', 'kind', 'weekday', 'date', 'end_date', 'start_time', 'end_time', 'status', 'note'], availRows);

  // ---------- assignments ----------
  const offs = officials.map((p) => ({ p, rank: gradeRank.get(p.grade!)!, cert: certInfo.get(p.id!)!, bookings: [] as [number, number, number][], count: 0 }));
  const mentorPool = mentors.map((p) => ({ p, bookings: [] as [number, number, number][] }));
  const asgRows: unknown[][] = [];
  const asgMeta: { game: number; gi: number; position: string; referee: number | null; status: string; fee: number; published: boolean }[] = [];
  const declineReasons = ['Family commitment', 'Work conflict', 'Already committed to another assignment', 'Injury — recovering', 'Too far to travel', 'Out of town that weekend'];
  const demoTargets = { past: 26, future: 7 };
  let demoPast = 0, demoFuture = 0;
  gameRows.forEach((gr, gi) => {
    const g = games[gi];
    const c = compSeedById.get(g.comp)!;
    const venue = venueById.get(g.venue)!;
    const end = g.start + (g.dur + g.half) * 60000;
    const daysAhead = (g.start - now) / 86400000;
    const gameDate = g.localDate;
    const positions = c.positions.filter(([p, req]) => req || (p === 'AR1' || p === 'AR2' ? (['U11', 'U12'].includes(g.age) ? chance(0.85) : ['U9', 'U10'].includes(g.age) ? chance(0.45) : chance(0.1)) : p === 'ASSESSOR' ? chance(0.2) : p === 'MENTOR' ? chance(0.08) : p === 'RO' ? chance(0.5) : p === '4TH' ? chance(0.22) : false));
    if (gi === featured) { positions.splice(0, positions.length, ['REF', true, 5], ['AR1', true, 4], ['AR2', true, 4], ['4TH', true, 3], ['RO', false, 2]); }
    const usedInGame = new Set<number>();
    for (const [pos, , minRank] of positions) {
      const fee = c.fees[pos] ?? DEFAULT_FEES[pos];
      // fill probability by time
      let fillP = 1;
      if (g.status === 'Draft') fillP = 0;
      else if (daysAhead > 21) fillP = 0.35; else if (daysAhead > 7) fillP = 0.7; else if (daysAhead > 0) fillP = 0.9; else fillP = 0.985;
      let chosen: number | null = null;
      if (gi === featured) {
        if (pos === 'REF') chosen = admin.id!;
        else if (pos === '4TH' || pos === 'RO') chosen = null;
        else fillP = 1;
      }
      if (chosen === null && !(gi === featured && (pos === '4TH' || pos === 'RO')) && chance(fillP)) {
        if (pos === 'MENTOR' || pos === 'ASSESSOR') {
          const m = shuffle(mentorPool).find((x) => !x.bookings.some(([a, b]) => a < end + 30 * 60000 && b > g.start - 30 * 60000));
          if (m) { chosen = m.p.id!; m.bookings.push([g.start, end, g.venue]); }
        } else {
          const minAge = Math.max(c.minAge, ['adult', 'professional', 'collegiate'].includes(c.level) ? 18 : 0);
          const cands = offs.filter((o) => {
            if (o.p.status !== 'active' || usedInGame.has(o.p.id!) || o.p.username === 'anderson.shimkus') return false;
            if (o.rank < minRank || o.rank > minRank + 4) return false;
            if (o.cert.exp < gameDate || o.cert.status) return false;
            if (c.bg && !o.p.is_minor && o.cert.bg !== 'cleared') return false;
            if ((c.sg || g.age.startsWith('U')) && !o.p.is_minor && o.cert.sg !== 'complete') return false;
            if (minAge && (o.p.is_minor || new Date(g.start).getUTCFullYear() - o.p.birth_year < minAge)) return false;
            const clubs = conflictClubs.get(o.p.id!);
            if (clubs && (clubs.has(teamById.get(g.home)!.club_name) || clubs.has(teamById.get(g.away)!.club_name))) return false;
            const dist = haversineMiles(o.p.lat, o.p.lng, venue.lat, venue.lng);
            if (dist > (c.level === 'professional' || c.level === 'showcase' || c.level === 'collegiate' ? 140 : 45)) return false;
            if (o.bookings.some(([a, b]) => a < end + 30 * 60000 && b > g.start - 30 * 60000)) return false;
            if (o.bookings.filter(([a]) => Math.abs(a - g.start) < 14 * 3600000).length >= 3) return false;
            if (daysAhead > 0 && availabilityFor(availByRef.get(o.p.id!) ?? [], { start: g.start, end }, TZ) === 'unavailable') return false;
            return true;
          });
          if (cands.length) {
            let pickO = null as (typeof offs)[number] | null;
            const demo = cands.find((o) => o.p.username === 'referee.demo');
            if (demo && ((daysAhead < 0 && demoPast < demoTargets.past && chance(0.35)) || (daysAhead > 0 && demoFuture < demoTargets.future && chance(0.6)))) pickO = demo;
            if (!pickO) {
              // prefer lighter workload, closer officials
              const sample = shuffle(cands).slice(0, 8).sort((a, b) => a.count - b.count);
              pickO = sample[0];
            }
            chosen = pickO.p.id!;
            pickO.bookings.push([g.start, end, g.venue]);
            pickO.count++;
            if (pickO.p.username === 'referee.demo') { if (daysAhead < 0) demoPast++; else demoFuture++; }
          }
        }
      }
      if (gi === featured && pos === 'REF') { const o = offs.find((x) => x.p.id === admin.id)!; o.bookings.push([g.start, end, g.venue]); }
      if (chosen) usedInGame.add(chosen);
      // status
      let status = 'Unassigned', published = false;
      if (chosen) {
        if (['Completed', 'Abandoned'].includes(g.status)) { status = 'Completed'; published = true; }
        else if (['Canceled', 'Postponed'].includes(g.status)) { status = 'Canceled'; published = true; }
        else if (g.status === 'In Progress') { status = 'Accepted'; published = true; }
        else {
          const pubP = daysAhead <= 7 ? 0.95 : daysAhead <= 21 ? 0.78 : 0.4;
          if (gi === featured) { published = true; status = pos === 'AR2' ? 'Pending' : 'Accepted'; }
          else if (chance(pubP)) {
            published = true;
            const r = rnd();
            const acc = daysAhead <= 7 ? 0.6 : daysAhead <= 21 ? 0.4 : 0.3;
            const dec = daysAhead <= 7 ? 0.08 : 0.05;
            status = r < acc ? 'Accepted' : r < acc + dec ? 'Declined' : 'Pending';
          } else status = 'Draft';
        }
      } else if (['Canceled', 'Postponed'].includes(g.status)) status = 'Canceled';
      asgRows.push([gr.id, pos, chosen, status, fee, g.travel_cents ?? 0, published, published ? new Date(Math.min(now, g.start) - int(3, 14) * 86400000) : null,
        ['Accepted', 'Declined', 'Completed'].includes(status) ? new Date(Math.min(now, g.start) - int(1, 3) * 86400000) : null,
        status === 'Declined' ? pick(declineReasons) : null, chosen ? (gi === featured ? admin.id : pick(assignors).id) : null, chosen ? int(55, 96) : null]);
      asgMeta.push({ game: gr.id, gi, position: pos, referee: chosen, status, fee, published });
    }
  });
  const asgInserted = await insertMany(db, 'assignments', ['game_id', 'position', 'referee_id', 'status', 'fee_cents', 'travel_cents', 'published', 'published_at', 'responded_at', 'decline_reason', 'assigned_by', 'suitability'], asgRows, 'id');
  asgInserted.forEach((r, i) => { (asgMeta[i] as any).id = r.id; });
  counts.assignments = asgInserted.length;
  // fix game statuses for pre-match games
  await db.query(`
    WITH s AS (
      SELECT g.id, count(a.*) AS total,
             count(a.*) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Offered','Pending','Accepted','Completed')) AS filled,
             count(a.*) FILTER (WHERE a.status IN ('Accepted','Completed')) AS accepted,
             count(a.*) FILTER (WHERE a.referee_id IS NOT NULL AND a.status IN ('Draft','Offered','Pending','Accepted') AND a.published) AS pub
        FROM games g JOIN assignments a ON a.game_id = g.id AND a.status <> 'Canceled'
       WHERE g.status = 'Scheduled' GROUP BY g.id)
    UPDATE games g SET status = CASE WHEN s.filled = 0 THEN 'Scheduled' WHEN s.filled < s.total THEN 'Partially Assigned'
                                     WHEN s.accepted = s.total THEN 'Confirmed' WHEN s.pub = s.total THEN 'Published' ELSE 'Fully Assigned' END
      FROM s WHERE s.id = g.id`);
  // response history
  const respRows: unknown[][] = [];
  for (const a of asgMeta as any[]) {
    if (!a.referee) continue;
    const g = games[a.gi];
    respRows.push([a.id, a.referee, 'assigned', null, null, new Date(Math.min(now, g.start) - 16 * 86400000)]);
    if (a.published) respRows.push([a.id, a.referee, 'published', null, null, new Date(Math.min(now, g.start) - 12 * 86400000)]);
    if (['Accepted', 'Completed'].includes(a.status)) respRows.push([a.id, a.referee, 'accepted', null, a.referee, new Date(Math.min(now, g.start) - 10 * 86400000)]);
    if (a.status === 'Declined') respRows.push([a.id, a.referee, 'declined', pick(declineReasons), a.referee, new Date(Math.min(now, g.start) - 9 * 86400000)]);
  }
  await insertMany(db, 'assignment_responses', ['assignment_id', 'referee_id', 'action', 'reason', 'actor_id', 'created_at'], respRows);

  // ---------- match reports ----------
  const repRows: unknown[][] = [];
  const repGame: number[] = [];
  const scores: [number, number, number, number][] = [];
  gameRows.forEach((gr, gi) => {
    const g = games[gi];
    if (!['Completed', 'Abandoned'].includes(g.status)) return;
    const ref = (asgMeta as any[]).find((a) => a.game === gr.id && a.position === 'REF' && a.referee);
    const hs = int(0, 4), as = int(0, 4), hh = Math.min(hs, int(0, 2)), ha = Math.min(as, int(0, 2));
    scores[gi] = [hs, as, hh, ha];
    if (!ref) return;
    const end = g.start + (g.dur + g.half) * 60000;
    const age = (now - end) / 86400000;
    let status = 'Approved';
    if (age < 2) { if (chance(0.55) && ref.referee !== refDemo.id) return; status = chance(0.5) ? 'Submitted' : 'Draft'; }
    else if (age < 7) status = chance(0.4) ? 'Submitted' : chance(0.1) ? 'Correction Requested' : 'Approved';
    else status = chance(0.02) ? 'Returned' : 'Approved';
    if (ref.referee === refDemo.id && age < 3) status = 'Draft';
    const injury = chance(0.05), weatherInt = chance(0.04);
    repRows.push([gr.id, ref.referee, status, hs, as, hh, ha, g.status === 'Abandoned' ? 'Abandoned' : weatherInt ? 'Weather Interrupted' : 'Completed', g.status === 'Abandoned' ? int(30, 70) : g.dur,
      pick(['Clear, 78°F', 'Sunny, 95°F', 'Overcast, 70°F', 'Windy, 82°F', 'Clear, 102°F — heat protocol applied', 'Light rain, 66°F']),
      weatherInt ? 'Lightning delay of 30 minutes in the second half; match resumed.' : null,
      chance(0.06) ? 'Spectator dispute near home bench; resolved by site director.' : null,
      chance(0.05) ? 'Corner flags missing on arrival; field marshal provided replacements.' : null,
      injury ? 'Player (away #7) left the field with a suspected ankle injury in the 54th minute; athletic trainer attended. Parent notified.' : null,
      null, pick(['Good sporting conduct from both teams.', 'Competitive match; both coaches cooperative.', 'Crew worked well together; clear communication.', 'Several dissent cautions in the second half.', 'Excellent field conditions.']),
      injury, new Date(end + 24 * 3600000), status === 'Draft' ? null : new Date(end + int(2, 20) * 3600000), status === 'Approved' ? pick(assignors).id : null,
      status === 'Approved' ? new Date(end + int(22, 60) * 3600000) : null, status === 'Correction Requested' ? 'Please confirm the minute of the second caution for home #4.' : status === 'Returned' ? 'Scores do not match the league portal; please verify.' : null]);
    repGame.push(gi);
  });
  const reps = await insertMany(db, 'match_reports', ['game_id', 'referee_id', 'status', 'home_score', 'away_score', 'ht_home_score', 'ht_away_score', 'completion_status', 'duration_played', 'weather',
    'weather_interruption', 'team_incidents', 'admin_issues', 'injury_notes', 'misconduct_notes', 'comments', 'has_sensitive', 'due_at', 'submitted_at', 'reviewed_by', 'reviewed_at', 'review_notes'], repRows, 'id, status');
  counts.match_reports = reps.length;
  const cardRows: unknown[][] = [];
  reps.forEach((r) => {
    for (let k = int(0, 4); k > 0; k--) cardRows.push([r.id, pick(['home', 'away']), 'yellow', `#${int(2, 23)}`, int(5, 90), pick(['Unsporting behavior', 'Dissent by word or action', 'Persistent infringement', 'Delaying the restart', 'Failure to respect required distance'])]);
    if (chance(0.04)) cardRows.push([r.id, pick(['home', 'away']), pick(['red', 'second_yellow']), `#${int(2, 23)}`, int(20, 89), pick(['Serious foul play', 'Denying an obvious goal-scoring opportunity', 'Violent conduct', 'Second caution'])]);
  });
  await insertMany(db, 'match_report_cards', ['report_id', 'team_side', 'card', 'player', 'minute', 'reason'], cardRows);
  await db.query(`UPDATE match_reports SET misconduct_notes = 'Send-off recorded; supplemental report submitted to the competition disciplinary committee.' WHERE id IN (SELECT report_id FROM match_report_cards WHERE card <> 'yellow')`);
  // game scores
  const scoreParams: unknown[] = [];
  const scoreTuples: string[] = [];
  gameRows.forEach((gr, gi) => { if (scores[gi]) { scoreParams.push(gr.id, scores[gi][0], scores[gi][1]); const n = scoreParams.length; scoreTuples.push(`($${n - 2}::int,$${n - 1}::int,$${n}::int)`); } });
  for (let i = 0; i < scoreTuples.length; i += 5000) {
    const slice = scoreTuples.slice(i, i + 5000);
    const offset = i * 3;
    const paramsSlice = scoreParams.slice(offset, offset + slice.length * 3);
    const renum = slice.map((_, k) => `($${k * 3 + 1}::int,$${k * 3 + 2}::int,$${k * 3 + 3}::int)`);
    await db.query(`UPDATE games g SET home_score = v.h, away_score = v.a FROM (VALUES ${renum.join(',')}) AS v(id, h, a) WHERE g.id = v.id`, paramsSlice);
  }

  // ---------- payments & batches ----------
  const payRows: unknown[][] = [];
  const weekKey = (t: number) => { const d = zonedParts(new Date(t), TZ).date; const wd = weekdayOf(d); return addDays(d, -((wd + 6) % 7)); };
  const batchWeeks = new Map<string, number>();
  const tournBonus = new Map(D.TOURNAMENTS.map((t, i) => [tournRows[i].id, t.bonus]));
  for (const a of asgMeta as any[]) {
    if (!a.referee) continue;
    const g = games[a.gi];
    const end = g.start + (g.dur + g.half) * 60000;
    const ageDays = (now - end) / 86400000;
    const gnum = `RHQ-${100001 + a.gi}`;
    if (a.status === 'Completed') {
      let status = 'Pending Approval';
      let batchWeek: string | null = null;
      if (ageDays > 35) { status = 'Paid'; batchWeek = weekKey(end); }
      else if (ageDays > 21) { status = chance(0.5) ? 'Processing' : 'Approved'; if (status === 'Processing') batchWeek = 'processing'; }
      if (chance(0.01)) status = 'On Hold'; else if (chance(0.012)) status = 'Disputed';
      if (batchWeek && !['On Hold', 'Disputed'].includes(status)) batchWeeks.set(batchWeek, 0);
      const kind = g.status === 'Abandoned' ? 'cancellation' : 'match_fee';
      payRows.push([a.referee, a.id, a.game, kind, a.position, a.fee, status, ['Paid', 'Processing'].includes(status) ? batchWeek : null, status === 'Paid' ? `SIM-ACH-${int(100000, 999999)}` : null,
        `${kind === 'cancellation' ? 'Abandoned match fee' : a.position + ' fee'} — game ${gnum}`, null, status === 'Disputed' ? 'Fee should reflect the tournament rate.' : null,
        ['Approved', 'Processing', 'Paid'].includes(status) ? admin.id : null, ['Approved', 'Processing', 'Paid'].includes(status) ? new Date(end + 5 * 86400000) : null, status === 'Paid' ? new Date(end + 12 * 86400000) : null, new Date(end + 3600000)]);
      if (g.tournament && tournBonus.get(g.tournament)) {
        payRows.push([a.referee, a.id, a.game, 'tournament_bonus', a.position, tournBonus.get(g.tournament), status === 'Paid' ? 'Paid' : 'Pending Approval', status === 'Paid' ? batchWeek : null, null, `Tournament bonus — ${tournRows.find((t) => t.id === g.tournament)!.name}`, null, null, null, null, status === 'Paid' ? new Date(end + 12 * 86400000) : null, new Date(end + 3600000)]);
      }
      if (chance(0.07)) {
        const miles = int(32, 95);
        payRows.push([a.referee, a.id, a.game, 'mileage', a.position, Math.round(miles * 67), status === 'Paid' ? 'Paid' : 'Pending Approval', status === 'Paid' ? batchWeek : null, null, `Mileage reimbursement (${miles} mi @ $0.67) — game ${gnum}`, null, null, null, null, status === 'Paid' ? new Date(end + 12 * 86400000) : null, new Date(end + 3600000)]);
      }
    } else if (a.status === 'Accepted') {
      payRows.push([a.referee, a.id, a.game, 'match_fee', a.position, a.fee, 'Pending Match Completion', null, null, `${a.position} fee — game ${gnum}`, null, null, null, null, null, new Date(now - int(1, 5) * 86400000)]);
    } else if (a.status === 'Canceled' && g.status === 'Canceled' && chance(0.25)) {
      payRows.push([a.referee, a.id, a.game, 'cancellation', a.position, Math.round(a.fee / 2), ageDays > 35 ? 'Paid' : 'Pending Approval', ageDays > 35 ? weekKey(end) : null, null, `Late cancellation compensation — game ${gnum}`, null, null, null, null, ageDays > 35 ? new Date(end + 12 * 86400000) : null, new Date(end)]);
      if (ageDays > 35) batchWeeks.set(weekKey(end), 0);
    }
  }
  // batches
  const weeks = [...batchWeeks.keys()].filter((k) => k !== 'processing').sort();
  const batchInsert = await insertMany(db, 'payment_batches', ['name', 'status', 'created_by', 'approved_by', 'approved_at', 'paid_at', 'external_ref', 'notes', 'created_at'],
    weeks.map((w) => [`Weekly payroll — week of ${w}`, 'Paid', admin.id, admin.id, new Date(zonedToUtc(addDays(w, 9), '10:00', TZ)), new Date(zonedToUtc(addDays(w, 12), '10:00', TZ)), `SIM-BATCH-${w.replace(/-/g, '')}`, 'Simulated payout — no funds moved.', new Date(zonedToUtc(addDays(w, 8), '09:00', TZ))]), 'id');
  weeks.forEach((w, i) => batchWeeks.set(w, batchInsert[i].id));
  if (batchWeeks.has('processing')) {
    const [pb] = await insertMany(db, 'payment_batches', ['name', 'status', 'created_by', 'approved_by', 'approved_at', 'external_ref', 'notes'], [[`Payroll run — ${addDays(today, -3)}`, 'Processing', admin.id, admin.id, new Date(now - 3 * 86400000), 'SIM-BATCH-PROC', 'Simulated — awaiting confirmation.']], 'id');
    batchWeeks.set('processing', pb.id);
  }
  for (const r of payRows) r[7] = r[7] ? batchWeeks.get(r[7] as string) ?? null : null;
  // manual adjustments
  for (let i = 0; i < 24; i++) {
    const o = pick(offs.filter((x) => x.count > 0));
    payRows.push([o.p.id, null, null, 'adjustment', null, pick([1000, 1500, 2500, -1000, 500, 3000]), pick(['Approved', 'Pending Approval', 'Paid']), null, null, 'Manual adjustment',
      pick(['Extra time played in cup match', 'Fee correction — tournament rate', 'Duplicate payment reversal', 'Equipment reimbursement (flags)', 'Parking reimbursement']), null, admin.id, new Date(now - int(1, 60) * 86400000), null, new Date(now - int(1, 60) * 86400000)]);
  }
  await insertMany(db, 'payments', ['referee_id', 'assignment_id', 'game_id', 'kind', 'position', 'amount_cents', 'status', 'batch_id', 'external_ref', 'description', 'adjustment_reason', 'dispute_reason', 'approved_by', 'approved_at', 'paid_at', 'created_at'], payRows);
  // Keep bundled demo records visibly distinct even after live payments default to non-demo.
  await db.query('UPDATE payments SET is_simulated = true');
  counts.payments = payRows.length;

  // ---------- assessments ----------
  const assessRows: unknown[][] = [];
  const completedRefAsg = (asgMeta as any[]).filter((a) => a.position === 'REF' && a.referee && a.status === 'Completed' && a.referee !== admin.id && ['elite_youth', 'competitive', 'showcase', 'high_school', 'collegiate', 'professional'].includes(compSeedById.get(games[a.gi].comp)!.level));
  const demoAsg = completedRefAsg.filter((a) => a.referee === refDemo.id);
  const chosenAsg = [...demoAsg.slice(0, 5), ...shuffle(completedRefAsg.filter((a) => a.referee !== refDemo.id)).slice(0, 270 - Math.min(5, demoAsg.length))];
  for (const a of chosenAsg) {
    const o = offs.find((x) => x.p.id === a.referee)!;
    const base = 5.5 + o.rank * 0.35 + (rnd() - 0.5);
    const sc: Record<string, number> = {};
    for (const c of ASSESSMENT_CRITERIA) sc[c.key] = Math.max(3, Math.min(10, Math.round((base + (rnd() - 0.5) * 2.4) * 2) / 2));
    const avg = Math.round((Object.values(sc).reduce((s, v) => s + v, 0) / ASSESSMENT_CRITERIA.length) * 10) / 10;
    const result = avg >= 8.6 && ['regional_upgrade', 'national_upgrade'].includes(o.p.grade!) ? 'Recommend Upgrade' : avg >= 8.2 ? 'Exceeds Expectations' : avg >= 6.8 ? 'Meets Expectations' : avg >= 5.5 ? 'Needs Improvement' : 'Below Standard';
    const end = games[a.gi].start + (games[a.gi].dur + games[a.gi].half) * 60000;
    const draft = chance(0.05);
    assessRows.push([a.referee, pick(mentors).id, a.game, draft ? 'Draft' : chance(0.3) ? 'Acknowledged' : 'Submitted', pick(['Formal Assessment', 'Formal Assessment', 'Mentoring Session', 'Upgrade Assessment']), sc, avg, draft ? null : result,
      pick(['Excellent positioning in transition; always had a clear angle on challenges.', 'Strong presence and calm communication with captains.', 'Consistent foul recognition and good use of advantage.', 'Outstanding fitness; kept up with play throughout.']),
      pick(['Work on diagonal depth in counter-attacks.', 'Earlier whistle on the persistent infringement pattern.', 'Make eye contact with ARs before restarts.', 'Use body language to sell big decisions.']),
      pick(['Review the misconduct video module before next assignment.', 'Attend the spring advanced positioning clinic.', 'Shadow a senior referee on a high-level match.', 'Continue current development plan.']),
      chance(0.3) ? pick(['Advanced Positioning Clinic', 'Fitness Development Program', 'Laws of the Game Refresher', 'Game Management Workshop']) : null,
      chance(0.2) ? pick(['Assessor discussed coach behavior concerns privately.', 'Potential fast-track candidate — keep confidential.', 'Follow up on fitness test retake.']) : null,
      chance(0.4) ? addDays(today, int(10, 90)) : null, null, draft ? null : new Date(end + int(1, 4) * 86400000), admin.id, new Date(end + 3600000)]);
  }
  // scheduled (upcoming) assessments
  const futureRef = (asgMeta as any[]).filter((a) => a.position === 'REF' && a.referee && ['Accepted', 'Pending'].includes(a.status) && games[a.gi].start > now);
  for (const a of shuffle(futureRef).slice(0, 30)) {
    assessRows.push([a.referee, pick(mentors).id, a.game, 'Assigned', pick(['Formal Assessment', 'Upgrade Assessment', 'Mentoring Session']), {}, null, null, null, null, null, null, null, null, zonedParts(new Date(games[a.gi].start + 3 * 86400000), TZ).date, null, admin.id, new Date(now - int(1, 6) * 86400000)]);
  }
  await insertMany(db, 'assessments', ['referee_id', 'assessor_id', 'game_id', 'status', 'assessment_type', 'scores', 'overall_score', 'result', 'strengths', 'improvements', 'recommendations', 'training_recommended', 'confidential_notes', 'follow_up_date', 'due_date', 'submitted_at', 'created_by', 'created_at'], assessRows);
  counts.assessments = assessRows.length;

  // ---------- announcements ----------
  const annTitles = [
    ['Heat protocol reminder for December weekend matches', 'all', 'high'], ['Spring certification renewal window is open', 'referees', 'high'], ['New match report form fields', 'referees', 'normal'],
    ['Assignor office hours this week', 'all', 'normal'], ['Lightning policy update', 'all', 'urgent'], ['Welcome to RefereeHQ (demonstration environment)', 'all', 'normal'],
    ['Tournament crew briefing schedule', 'tournament', 'high'], ['Competition fee schedule updated', 'competition', 'normal'], ['Field closures: Gilbert venues', 'all', 'high'],
    ['Mentorship program applications', 'referees', 'normal'], ['Safeguarding training deadline', 'referees', 'urgent'], ['Holiday schedule — reduced assigning hours', 'staff', 'normal'],
  ];
  const annRows: unknown[][] = [];
  for (let i = 0; i < 52; i++) {
    const [t, aud, pri] = annTitles[i % annTitles.length];
    const tr = aud === 'tournament' ? pick(tournRows) : null;
    const cp = aud === 'competition' ? pick(compRows) : null;
    annRows.push([org.id, i < annTitles.length ? t : `${t} (${['Week', 'Update', 'Notice'][i % 3]} ${Math.floor(i / annTitles.length) + 1})`,
      `${pick(['All officials should review the attached guidance before their next assignment.', 'Please read carefully and contact your assignor with questions.', 'This is a simulated announcement for demonstration purposes.', 'Details are available in the Documents section.'])}\n\n${pick(['Thank you for your continued service to the game.', 'Questions? Reply through Communications.', 'Stay hydrated and arrive early.'])}`,
      aud, cp?.id ?? null, tr?.id ?? null, pri, i < 3, pick([admin, ...assignors]).id, new Date(now - (i * 2.2 + rnd()) * 86400000)]);
  }
  await insertMany(db, 'announcements', ['org_id', 'title', 'body', 'audience', 'competition_id', 'tournament_id', 'priority', 'pinned', 'author_id', 'published_at'], annRows);
  counts.announcements = annRows.length;

  // ---------- notifications ----------
  const notifRows: unknown[][] = [];
  for (const a of (asgMeta as any[]).filter((x) => x.status === 'Pending')) {
    const g = games[a.gi];
    notifRows.push([a.referee, 'assignment.offered', `New assignment: ${a.position} — ${teamById.get(g.home)!.name} vs ${teamById.get(g.away)!.name}`, 'Please accept or decline within 48 hours.', '/assignments', null, new Date(now - int(1, 72) * 3600000)]);
  }
  for (const p of officials) {
    const c = certInfo.get(p.id!)!;
    if (c.exp >= today && c.exp < addDays(today, 60)) notifRows.push([p.id, 'certification.expiring', 'Your certification expires soon', `Expires on ${c.exp}. Renew to stay eligible for assignments.`, '/certifications', null, new Date(now - int(1, 10) * 86400000)]);
  }
  const staffIds = staff.map((s) => s.id);
  const staffNotes = ['Release requested by an official', 'Match report overdue', 'Payment dispute submitted', 'Certification pending verification', 'New referee registration awaiting approval', 'Unfilled positions for this weekend'];
  for (let i = 0; i < 220; i++) notifRows.push([i < 30 ? admin.id : pick(staffIds), 'system', pick(staffNotes), 'Open RefereeHQ to review.', pick(['/assignments', '/match-reports', '/payments', '/certifications', '/people', '/games?view=coverage']), i % 3 === 0 ? null : new Date(now - int(1, 200) * 3600000), new Date(now - int(1, 400) * 3600000)]);
  for (const p of shuffle(officials).slice(0, 120)) notifRows.push([p.id, 'payment.paid', 'Payment processed', 'Your weekly payroll batch was marked paid (simulated).', '/payments', new Date(now - int(1, 20) * 86400000), new Date(now - int(1, 30) * 86400000)]);
  await insertMany(db, 'notifications', ['user_id', 'type', 'title', 'body', 'link', 'read_at', 'created_at'], notifRows);
  counts.notifications = notifRows.length;

  // ---------- messages ----------
  const threadSubjects = ['Crew for Saturday', 'Question about my fee', 'Availability next weekend', 'Match report correction', 'Field conditions at Gilbert', 'Upgrade assessment scheduling',
    'Tournament check-in time', 'Uniform reminder', 'Travel reimbursement', 'Heat protocol question', 'Swap request', 'Thank you'];
  const msgBodies = ['Thanks — I will be there 45 minutes early.', 'Can you confirm the kickoff time?', 'I updated my availability for next weekend.', 'The field was in great shape, no issues.',
    'Please send the corrected minute for the caution.', 'Sounds good, see you Saturday.', 'Is parking available on the north side?', 'I can cover the AR2 spot if needed.', 'Confirmed. Crew briefing at 7:30.'];
  for (let i = 0; i < 64; i++) {
    const starter = i < 20 ? admin : pick([...assignors, ...staff]);
    const other = pick(officials.filter((o) => !o.is_minor && o.id !== starter.id));
    const created = new Date(now - int(1, 60) * 86400000);
    const [th] = await insertMany(db, 'message_threads', ['subject', 'kind', 'created_by', 'created_at', 'last_message_at'], [[pick(threadSubjects), i % 9 === 0 ? 'crew' : 'direct', starter.id, created, created]], 'id');
    await insertMany(db, 'thread_participants', ['thread_id', 'user_id', 'last_read_at'], [[th.id, starter.id, i % 4 === 0 ? null : new Date(now)], [th.id, other.id, chance(0.5) ? new Date(now) : null]]);
    const msgs: unknown[][] = [];
    const n = int(1, 5);
    for (let k = 0; k < n; k++) msgs.push([th.id, k % 2 === 0 ? starter.id : other.id, pick(msgBodies), new Date(created.getTime() + k * int(1, 10) * 3600000)]);
    await insertMany(db, 'messages', ['thread_id', 'sender_id', 'body', 'created_at'], msgs);
    await db.query('UPDATE message_threads SET last_message_at = $2 WHERE id = $1', [th.id, msgs[msgs.length - 1][3]]);
  }
  // simulated outbox history
  const outRows: unknown[][] = [];
  for (let i = 0; i < 240; i++) {
    const u = pick(people.filter((p) => !p.is_minor));
    outRows.push([chance(0.88) ? 'email' : 'sms', u.id, chance(0.88) ? u.email : '(480) 555-0199', pick(['New assignment', 'Assignment reminder', 'Payment processed', 'Certification expiring', 'Game canceled']), 'Simulated message body (no external delivery).', 'simulated', 'simulated', new Date(now - int(1, 900) * 3600000)]);
  }
  await insertMany(db, 'outbox', ['channel', 'user_id', 'to_address', 'subject', 'body', 'status', 'provider', 'created_at'], outRows);

  // ---------- documents ----------
  const docs: [string, string, string, string][] = [
    ['Referee Code of Conduct (Demo)', 'Policies', 'all', '# Referee Code of Conduct\n\n1. Arrive at least 30 minutes before kickoff.\n2. Wear the approved uniform.\n3. Treat players, coaches and spectators with respect.\n4. Submit match reports within the deadline.\n\n_Demonstration document._'],
    ['Heat & Lightning Protocol (Demo)', 'Safety', 'all', '# Heat & Lightning Protocol\n\n- Cooling breaks when WBGT exceeds the threshold.\n- Suspend play for 30 minutes after lightning within 8 miles.\n\n_Demonstration document._'],
    ['Match Report Guide (Demo)', 'Guides', 'all', '# Match Report Guide\n\nRecord final and halftime scores, all cautions and send-offs with minute and reason, and any incidents.\n\n_Demonstration document._'],
    ['Assignor Handbook (Demo)', 'Guides', 'staff', '# Assignor Handbook\n\nPublishing, release requests, conflict overrides and fee adjustments.\n\n_Demonstration document._'],
    ['Safeguarding Policy for Youth Officials (Demo)', 'Policies', 'all', '# Safeguarding\n\nAll communication with officials under 18 must include a second adult or go through the platform, which automatically copies the safeguarding contact.\n\n_Demonstration document._'],
    ['2026–27 Fee Schedule (Demo)', 'Finance', 'staff', 'position,default_fee\nREF,65.00\nAR1,45.00\nAR2,45.00\n4TH,35.00\nRO,25.00\n'],
    ['Payment Dispute Procedure (Demo)', 'Finance', 'admins', '# Payment Disputes\n\nDisputes are reviewed within 7 days by an administrator.\n\n_Demonstration document._'],
    ['Venue Check-in Map — Gilbert Complex (Demo)', 'Venues', 'all', 'Officials tent is located next to Field 1. Parking on the north side.\n'],
  ];
  await insertMany(db, 'documents', ['org_id', 'title', 'category', 'description', 'file_name', 'mime_type', 'size_bytes', 'content', 'visibility', 'uploaded_by', 'created_at'],
    docs.map(([t, c, v, body], i) => { const csv = body.includes(',default_fee'); const buf = Buffer.from(body); return [org.id, t, c, 'Demonstration document', `${t.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.${csv ? 'csv' : 'md'}`, csv ? 'text/csv' : 'text/markdown', buf.length, buf, v, admin.id, new Date(now - i * 9 * 86400000)]; }));

  // ---------- championship appointments ----------
  const finals = gameRows.filter((g, gi) => games[gi].tournament && games[gi].playoff && D.TOURNAMENTS[tournRows.findIndex((t) => t.id === games[gi].tournament)] && (g.status === 'Completed' || gi === featured));
  const finalOnly = finals.filter((g) => (asgMeta as any[]).some((a) => a.game === g.id && a.position === 'REF' && a.referee));
  const seen = new Set<number>();
  const apptRows: unknown[][] = [];
  for (const g of [...finalOnly].reverse()) { if (seen.has(g.tournament_id)) continue; seen.add(g.tournament_id); apptRows.push([g.id, `${tournRows.find((t) => t.id === g.tournament_id)!.name.replace(' (Simulated)', '')} — Championship Final`, 'Crew to arrive 90 minutes before kickoff. Formal attire for the pre-match ceremony.', admin.id, new Date(Math.min(now, new Date(g.starts_at).getTime() - 5 * 86400000))]); }
  if (apptRows.length) await insertMany(db, 'championship_appointments', ['game_id', 'title', 'notes', 'published_by', 'published_at'], apptRows);

  // ---------- activity feed ----------
  const actRows: unknown[][] = [];
  const recentAccepted = (asgMeta as any[]).filter((a) => ['Accepted', 'Declined'].includes(a.status)).slice(-80);
  const nameOf = new Map(people.map((p) => [p.id, `${p.first} ${p.last}`]));
  for (const a of recentAccepted) {
    const g = games[a.gi];
    actRows.push([`assignment.${a.status.toLowerCase()}`, a.referee, `${nameOf.get(a.referee)} ${a.status.toLowerCase()} ${a.position} for ${teamById.get(g.home)!.name} vs ${teamById.get(g.away)!.name}`, `/games/${a.game}`, new Date(now - int(1, 7 * 24 * 60) * 60000)]);
  }
  for (let i = 0; i < 70; i++) {
    const r = rnd();
    const who = pick(people);
    const [type, msg, link] = r < 0.2 ? ['user.registered', `${who.first} ${who.last} registered as a new referee`, '/referees'] :
      r < 0.4 ? ['assignments.published', `${pick(assignors).first} ${pick(assignors).last} published ${int(4, 40)} assignments`, '/assignments'] :
        r < 0.55 ? ['game.location_changed', `Venue changed for game RHQ-${int(100001, 101500)}`, '/games'] :
          r < 0.7 ? ['report.submitted', `${who.first} ${who.last} submitted a match report`, '/match-reports'] :
            r < 0.85 ? ['payment.approved', `Payment batch approved (${int(20, 140)} payments)`, '/payments'] : ['certification.updated', `Certification updated for ${who.first} ${who.last}`, '/certifications'];
    actRows.push([type, who.id, msg, link, new Date(now - int(1, 7 * 24 * 60) * 60000)]);
  }
  await insertMany(db, 'activity_events', ['type', 'actor_id', 'message', 'link', 'created_at'], actRows);

  // ---------- audit log history ----------
  const auditRows: unknown[][] = [];
  const actors = [admin, ...assignors, ...people.filter((p) => p.role === 'regional_admin')];
  const auditTemplates: [string, string, (i: number) => [string, any, any, string | null]][] = [
    ['assignment.create', 'assignment', (i) => [`Assigned ${pick(D.FIRST_NAMES)} ${pick(D.LAST_NAMES)} as ${pick(['REF', 'AR1', 'AR2', '4TH'])} for game RHQ-${100001 + (i % 1500)}`, null, { status: 'Draft' }, null]],
    ['assignment.publish', 'game', (i) => [`Published ${int(3, 30)} assignment(s) across ${int(1, 10)} game(s)`, null, null, null]],
    ['assignment.remove', 'assignment', (i) => [`Removed AR1 from game RHQ-${100001 + (i % 1500)}`, { status: 'Pending' }, { status: 'Unassigned' }, pick(['Official unavailable', 'Crew change requested by competition'])]],
    ['assignment.override', 'assignment', (i) => [`Overrode 1 warning(s) assigning an official to game RHQ-${100001 + (i % 1500)}`, null, { warnings: ['rest_period'] }, pick(['Official confirmed by phone; venues adjacent', 'Short-notice coverage, assignor approved'])]],
    ['game.create', 'game', (i) => [`Created game RHQ-${100001 + (i % 1500)}`, null, { status: 'Scheduled' }, null]],
    ['game.update', 'game', (i) => [`Rescheduled game RHQ-${100001 + (i % 1500)}`, { starts_at: '10:00' }, { starts_at: '11:30' }, null]],
    ['assignment.fee_change', 'assignment', (i) => [`Changed REF fee for game RHQ-${100001 + (i % 1500)}`, { fee_cents: 6500 }, { fee_cents: 7500 }, 'Tournament rate']],
    ['payment.approve', 'payment', () => [`Approved ${int(5, 120)} payment(s)`, { status: 'Pending Approval' }, { status: 'Approved' }, null]],
    ['certification.update', 'certification', () => [`Updated certification for ${pick(D.FIRST_NAMES)} ${pick(D.LAST_NAMES)}`, { expiration_date: addDays(today, -10) }, { expiration_date: addDays(today, 355) }, null]],
    ['user.create', 'user', () => [`Created account ${pick(D.FIRST_NAMES).toLowerCase()}.${pick(D.LAST_NAMES).toLowerCase()}`, null, { role: 'referee' }, null]],
    ['user.suspend', 'user', () => [`Suspended account ${pick(D.FIRST_NAMES).toLowerCase()}.${pick(D.LAST_NAMES).toLowerCase()}`, { status: 'active' }, { status: 'suspended' }, 'Certification lapsed; pending review']],
    ['user.role_change', 'user', () => [`Changed role for ${pick(D.FIRST_NAMES)} ${pick(D.LAST_NAMES)}`, { role: 'referee' }, { role: 'mentor' }, null]],
    ['report.approve', 'match_report', (i) => [`Approved match report for game RHQ-${100001 + (i % 1500)}`, { status: 'Submitted' }, { status: 'Approved' }, null]],
    ['settings.update', 'settings', () => [`Updated ${pick(['scheduling', 'assignments', 'notifications', 'security'])} settings`, { min_rest_minutes: 20 }, { min_rest_minutes: 30 }, null]],
  ];
  for (let i = 0; i < 1100; i++) {
    const [action, entity, f] = auditTemplates[i < 14 ? i : int(0, auditTemplates.length - 1)];
    const [summary, before, after, reason] = f(i);
    const actor = pick(actors);
    auditRows.push([actor.id, `${actor.first} ${actor.last}`, action, entity, String(int(1, 5000)), summary, before, after, reason, `10.0.${int(0, 255)}.${int(1, 254)}`, new Date(now - int(60, 120 * 24 * 60) * 60000)]);
  }
  auditRows.push([admin.id, 'Anderson Shimkus', 'system.seed', 'system', null, 'Demonstration data generated (simulated records)', null, counts, null, null, new Date()]);
  await insertMany(db, 'audit_logs', ['actor_id', 'actor_name', 'action', 'entity_type', 'entity_id', 'summary', 'before_value', 'after_value', 'reason', 'ip', 'created_at'], auditRows);
  counts.audit_logs = auditRows.length;
  log('Seeded: ' + Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(', '));
  return counts;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  (async () => {
    await migrate(false);
    await seed({ reset: process.argv.includes('--reset') });
    await pool.end();
  })().catch((e) => { console.error(e); process.exit(1); });
}
