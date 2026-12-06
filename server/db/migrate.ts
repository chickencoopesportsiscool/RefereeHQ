import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
function migrationsDir() {
  const candidates = [path.resolve(process.cwd(), 'db/migrations'), path.resolve(here, '../../db/migrations')];
  return candidates.find((d) => fs.existsSync(d))!;
}

export async function migrate(log = true) {
  await pool.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await pool.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const dir = migrationsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let applied = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await pool.tx(async (c) => {
      await c.exec(sql);
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
    });
    applied++;
    if (log) console.log(`  applied ${f}`);
  }
  if (log) console.log(applied ? `Migrations complete (${applied} applied).` : 'Database schema is up to date.');
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  migrate().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}
