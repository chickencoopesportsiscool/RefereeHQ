/**
 * Keeps the permission catalog in an existing database in step with the code. New permissions added in a
 * release are inserted and granted to every role whose built-in definition includes them; grants an
 * administrator removed from a role for an existing permission are left untouched.
 */
import { pool, q } from '../db/index.ts';
import { PERMISSIONS, ROLES } from './catalog.ts';

export async function syncPermissionCatalog() {
  const org = await q(`SELECT id FROM organizations LIMIT 1`);
  if (!org.length) return { added: 0 };
  return pool.tx(async (db) => {
    const existing = new Set((await q<{ key: string }>(`SELECT key FROM permissions`, [], db)).map((p) => p.key));
    const missing = PERMISSIONS.filter((p) => !existing.has(p.key));
    for (const p of missing) {
      const { rows } = await db.query(`INSERT INTO permissions (key, category, description) VALUES ($1,$2,$3) RETURNING id`, [p.key, p.category, p.description]);
      const pid = (rows[0] as any).id;
      for (const role of ROLES.filter((r) => r.permissions.includes(p.key))) {
        await db.query(`INSERT INTO role_permissions (role_id, permission_id) SELECT id, $2 FROM roles WHERE key = $1 ON CONFLICT DO NOTHING`, [role.key, pid]);
      }
    }
    return { added: missing.length };
  });
}
