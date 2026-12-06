import { pool } from '../db/index.ts';
import { migrate } from '../db/migrate.ts';
import { bootstrapProduction } from './bootstrap.ts';
import { seed } from './seed.ts';
(async () => {
  await migrate();
  if (process.argv.includes('--bootstrap-production')) await bootstrapProduction();
  else if (!process.argv.includes('--migrate-only')) await seed({ reset: process.argv.includes('--reset') });
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
