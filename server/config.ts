import fs from 'node:fs';
import path from 'node:path';

/** Load .env (if present) without overriding variables already set in the environment. */
function loadDotEnv() {
  const file = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadDotEnv();

const env = process.env;
const isProd = env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  databaseUrl: env.DATABASE_URL || 'postgres://refereehq:refereehq@127.0.0.1:5432/refereehq',
  dbPoolSize: Number(env.DB_POOL_SIZE || 10),
  /** Secret used to sign nothing sensitive client-side; reserved for token hashing pepper. */
  appSecret: env.APP_SECRET || (isProd ? '' : 'dev-only-insecure-secret-change-me'),
  publicUrl: env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`,
  sessionTtlHours: Number(env.SESSION_TTL_HOURS || 12),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
  /** Allows the documented development credentials (anderson.shimkus / admin). Never true in production. */
  allowDemoCredentials: !isProd && env.ALLOW_DEMO_CREDENTIALS !== 'false',
  adminPassword: env.ADMIN_PASSWORD || '',
  demoPassword: env.DEMO_PASSWORD || 'referee123',
  emailProvider: (env.EMAIL_PROVIDER || 'simulated') as 'simulated' | 'webhook',
  emailWebhookUrl: env.EMAIL_WEBHOOK_URL || '',
  smsProvider: (env.SMS_PROVIDER || 'simulated') as 'simulated' | 'webhook',
  smsWebhookUrl: env.SMS_WEBHOOK_URL || '',
  routingProvider: env.ROUTING_PROVIDER || 'estimate',
  maxUploadBytes: Number(env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024),
  staticDir: path.resolve(process.cwd(), env.STATIC_DIR || 'dist/public'),
};

if (isProd && (!config.appSecret || config.appSecret.length < 32)) {
  throw new Error('APP_SECRET must be set to a random value of at least 32 characters in production.');
}
