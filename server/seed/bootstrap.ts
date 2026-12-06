/**
 * First-run initializer for a real RefereeHQ organization.
 *
 * Unlike the demo seed, this creates no fictional officials, matches, payments,
 * competitions, or certifications. It is intentionally safe to run on every
 * container start: once an organization exists, it leaves all data untouched.
 */
import { config } from '../config.ts';
import { insertMany, pool } from '../db/index.ts';
import { DEFAULT_FEES, DEFAULT_SETTINGS, GRADES, PERMISSIONS, ROLES } from '../domain/catalog.ts';
import { hashPassword } from '../lib/crypto.ts';

const INITIALIZE_LOCK = 915_204_317;

type BootstrapConfig = {
  organizationName: string;
  organizationSlug: string;
  timezone: string;
  currency: string;
  adminUsername: string;
  adminEmail: string;
  adminFirstName: string;
  adminLastName: string;
  adminPassword: string;
};

function env(name: string, fallback = '') {
  return (process.env[name] ?? fallback).trim();
}

function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

function required(name: string) {
  const value = env(name);
  if (!value) throw new Error(`${name} must be set for the production bootstrap.`);
  return value;
}

function readConfig(): BootstrapConfig {
  if (!config.isProd) throw new Error('The clean bootstrap is only available with NODE_ENV=production.');
  const organizationName = env('ORGANIZATION_NAME', 'RefereeHQ');
  const organizationSlug = env('ORGANIZATION_SLUG', slugify(organizationName));
  const timezone = env('ORGANIZATION_TIMEZONE', 'America/Phoenix');
  const currency = env('ORGANIZATION_CURRENCY', 'USD').toUpperCase();
  const adminUsername = env('ADMIN_USERNAME', 'admin');
  const adminEmail = required('ADMIN_EMAIL').toLowerCase();
  const adminFirstName = env('ADMIN_FIRST_NAME', 'Site');
  const adminLastName = env('ADMIN_LAST_NAME', 'Administrator');
  const adminPassword = config.adminPassword;

  if (organizationName.length < 2 || organizationName.length > 120) throw new Error('ORGANIZATION_NAME must be 2–120 characters.');
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(organizationSlug)) throw new Error('ORGANIZATION_SLUG must use lowercase letters, numbers, and hyphens.');
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(adminUsername)) throw new Error('ADMIN_USERNAME must be 3–40 letters, numbers, dots, dashes, or underscores.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || adminEmail.length > 200) throw new Error('ADMIN_EMAIL must be a valid email address.');
  if (adminFirstName.length < 1 || adminFirstName.length > 60 || adminLastName.length < 1 || adminLastName.length > 60) throw new Error('Administrator names must be 1–60 characters.');
  if (adminPassword.length < 12 || !/[A-Za-z]/.test(adminPassword) || !/\d/.test(adminPassword)) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters and include both letters and numbers.');
  }
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('ORGANIZATION_CURRENCY must be a three-letter currency code.');
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { throw new Error('ORGANIZATION_TIMEZONE is not a valid IANA time zone.'); }

  return { organizationName, organizationSlug, timezone, currency, adminUsername, adminEmail, adminFirstName, adminLastName, adminPassword };
}

/** Create only the catalog and first owner needed for a live installation. */
export async function bootstrapProduction(log: (message: string) => void = console.log) {
  const cfg = readConfig();
  const passwordHash = await hashPassword(cfg.adminPassword);

  return pool.tx(async (db) => {
    // A transaction-scoped lock prevents two first boots from creating duplicate catalog data.
    await db.query('SELECT pg_advisory_xact_lock($1)', [INITIALIZE_LOCK]);
    const existing = await db.query<{ id: number }>('SELECT id FROM organizations ORDER BY id LIMIT 1');
    if (existing.rows.length) {
      log('Database already initialized; preserving existing organization data.');
      return { skipped: true };
    }

    const orgRows = await insertMany(db, 'organizations',
      ['name', 'slug', 'contact_email', 'timezone', 'currency'],
      [[cfg.organizationName, cfg.organizationSlug, cfg.adminEmail, cfg.timezone, cfg.currency]], 'id');
    const org = orgRows[0];

    const permissionRows = await insertMany(db, 'permissions', ['key', 'category', 'description'],
      PERMISSIONS.map((permission) => [permission.key, permission.category, permission.description]), 'id, key');
    const permissionId = new Map(permissionRows.map((permission) => [permission.key, permission.id]));
    const roleRows = await insertMany(db, 'roles', ['key', 'name', 'description', 'rank'],
      ROLES.map((role) => [role.key, role.name, role.description, role.rank]), 'id, key');
    const roleId = new Map(roleRows.map((role) => [role.key, role.id]));
    const grants: unknown[][] = [];
    for (const role of ROLES) {
      for (const permission of role.permissions) grants.push([roleId.get(role.key), permissionId.get(permission)]);
    }
    await insertMany(db, 'role_permissions', ['role_id', 'permission_id'], grants);
    await insertMany(db, 'grade_levels', ['key', 'name', 'rank', 'color'], GRADES.map((grade) => [grade.key, grade.name, grade.rank, grade.color]));

    const settings = {
      ...DEFAULT_SETTINGS,
      registration: { ...DEFAULT_SETTINGS.registration, allow_public_registration: false },
      integrations: { ...DEFAULT_SETTINGS.integrations, email_from: cfg.adminEmail },
      branding: { ...DEFAULT_SETTINGS.branding, show_demo_banner: false },
    };
    for (const [key, value] of Object.entries(settings)) {
      await db.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
    await insertMany(db, 'fee_schedules', ['competition_id', 'position', 'fee_cents'],
      Object.entries(DEFAULT_FEES).map(([position, cents]) => [null, position, cents]));

    const admin = await db.query<{ id: number }>(`INSERT INTO users
      (org_id, role_id, username, email, password_hash, first_name, last_name, timezone, status, email_verified_at, is_demo)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',now(),false) RETURNING id`,
      [org.id, roleId.get('super_admin'), cfg.adminUsername, cfg.adminEmail, passwordHash, cfg.adminFirstName, cfg.adminLastName, cfg.timezone]);
    await db.query(`INSERT INTO audit_logs (actor_id, actor_name, action, entity_type, entity_id, summary, after_value)
      VALUES ($1, $2, 'system.bootstrap', 'system', NULL, 'Initialized a clean production organization', $3)`,
      [admin.rows[0].id, `${cfg.adminFirstName} ${cfg.adminLastName}`, { organization: cfg.organizationName, admin: cfg.adminUsername }]);

    log(`Initialized ${cfg.organizationName} with one administrator and no demonstration data.`);
    return { skipped: false, organizationId: org.id, adminId: admin.rows[0].id };
  });
}
