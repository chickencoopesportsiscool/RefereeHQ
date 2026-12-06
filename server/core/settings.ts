import { q, type Db, pool } from '../db/index.ts';
import { DEFAULT_SETTINGS } from '../domain/catalog.ts';

let cache: Record<string, Record<string, any>> | null = null;
let cacheAt = 0;

export async function loadSettings(force = false): Promise<Record<string, Record<string, any>>> {
  if (cache && !force && Date.now() - cacheAt < 30000) return cache;
  const rows = await q<{ key: string; value: any }>('SELECT key, value FROM system_settings');
  const merged: Record<string, Record<string, any>> = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) merged[k] = { ...v };
  for (const r of rows) merged[r.key] = { ...(merged[r.key] || {}), ...r.value };
  cache = merged;
  cacheAt = Date.now();
  return merged;
}
export async function setting<T = any>(section: string, key: string): Promise<T> {
  const s = await loadSettings();
  return s[section]?.[key] as T;
}
export async function saveSettingSection(section: string, value: Record<string, any>, userId: number | null, db: Db = pool) {
  await db.query(
    `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [section, value, userId]);
  cache = null;
}
export function invalidateSettings() { cache = null; }

export async function orgInfo() {
  const rows = await q('SELECT id, name, slug, contact_email, contact_phone, address, website, logo_data, timezone, currency, state FROM organizations ORDER BY id LIMIT 1');
  return rows[0];
}
