import http from 'node:http';
import { config } from './config.ts';
import { Router } from './core/http.ts';
import { createHandler } from './core/app.ts';
import { attachRealtime } from './core/realtime.ts';
import { loadSession } from './core/auth.ts';
import { pool } from './db/index.ts';
import { migrate } from './db/migrate.ts';
import { flushOutbox } from './core/events.ts';
import { syncPermissionCatalog } from './domain/sync.ts';
import { authRoutes } from './routes/auth.ts';
import { dashboardRoutes } from './routes/dashboard.ts';
import { gameRoutes } from './routes/games.ts';
import { assignmentRoutes } from './routes/assignments.ts';
import { peopleRoutes } from './routes/people.ts';
import { availabilityRoutes } from './routes/availability.ts';
import { catalogRoutes } from './routes/catalog.ts';
import { paymentRoutes } from './routes/payments.ts';
import { reportRoutes } from './routes/reports.ts';
import { developmentRoutes, certExpiryJob } from './routes/development.ts';
import { commsRoutes } from './routes/comms.ts';
import { analyticsRoutes } from './routes/analytics.ts';
import { adminRoutes } from './routes/admin.ts';

export function buildRouter() {
  const r = new Router();
  r.get('/api/health', { auth: false }, async () => {
    await pool.query('SELECT 1');
    return { ok: true, time: new Date().toISOString() };
  });
  authRoutes(r); dashboardRoutes(r); gameRoutes(r); assignmentRoutes(r); peopleRoutes(r); availabilityRoutes(r);
  catalogRoutes(r); paymentRoutes(r); reportRoutes(r); developmentRoutes(r); commsRoutes(r); analyticsRoutes(r); adminRoutes(r);
  return r;
}

export async function start(port = config.port) {
  await migrate(false);
  const synced = await syncPermissionCatalog();
  if (synced.added) console.log(`Permission catalog: added ${synced.added} new permission(s).`);
  const server = http.createServer(createHandler(buildRouter()));
  server.headersTimeout = 30000;
  server.requestTimeout = 60000;
  attachRealtime(server, async (req) => {
    const s = await loadSession(req);
    return s && !s.mfaPending ? { userId: s.user.id, perms: s.perms } : null;
  });
  // Background jobs: outbox delivery every minute, certification expiry notices every 6 hours.
  const t1 = setInterval(() => flushOutbox().catch((e) => console.error('[outbox]', e.message)), 60000);
  const t2 = setInterval(() => pool.tx((db) => certExpiryJob(db, null)).catch((e) => console.error('[cert-expiry]', e.message)), 6 * 3600000);
  t1.unref(); t2.unref();
  await new Promise<void>((res) => server.listen(port, config.host, () => res()));
  console.log(`RefereeHQ listening on http://localhost:${port} (${config.isProd ? 'production' : 'development'})`);
  const shutdown = async () => {
    console.log('Shutting down...');
    server.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

if (process.argv[1] && /server[\\/]index\.ts$/.test(process.argv[1])) {
  start().catch((e) => { console.error(e); process.exit(1); });
}
