import pg from 'pg';
import { createApp } from './app.js';
import { bootCheck } from './boot.js';
import { readEnv } from './env.js';
import { argonHasher, purgeExpired } from './security.js';

const env = readEnv();
if (!env.databaseUrl) { console.error('PROJECTDESK_DATABASE_URL belum diisi di .env'); process.exit(1); }

const pool = new pg.Pool({ connectionString: env.databaseUrl, max: 10 });
pool.on('error', (e) => console.error('[db]', e.message));

await bootCheck(pool);
const app = createApp({ pool, env, hasher: await argonHasher() });
const server = app.listen(env.port, env.host, () => console.log(`[projectdesk] http://${env.host}:${env.port} (tz ${env.tz})`));
const timer = setInterval(() => purgeExpired(pool).catch(() => undefined), 3600_000);

const stop = (sig: string) => {
  console.log(`[projectdesk] ${sig}, berhenti...`);
  clearInterval(timer);
  server.close(() => pool.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
