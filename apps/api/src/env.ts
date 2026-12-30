import { fileURLToPath } from 'node:url';

export interface Env {
  databaseUrl: string;
  port: number;
  host: string;
  cookieSecure: boolean;
  trustProxy: boolean | number | string;
  sessionHours: number;
  tz: string;
  allowSampleData: boolean;
  webDist: string;
}

const bool = (v: string | undefined, d: boolean) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));

export function readEnv(e: NodeJS.ProcessEnv = process.env): Env {
  const tz = e.APP_TZ || 'Asia/Jakarta';
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); } catch { throw new Error(`APP_TZ tidak valid: ${tz}`); }
  const tp = e.TRUST_PROXY;
  return {
    databaseUrl: e.PROJECTDESK_DATABASE_URL || '',
    port: Number(e.PORT) || 3020,
    host: e.HOST || '0.0.0.0',
    cookieSecure: bool(e.COOKIE_SECURE, false),
    trustProxy: tp === undefined || tp === '' || tp === 'false' ? false : tp === 'true' ? true : /^\d+$/.test(tp) ? Number(tp) : tp,
    sessionHours: Math.min(24 * 30, Math.max(1, Number(e.SESSION_HOURS) || 12)),
    tz,
    allowSampleData: bool(e.ALLOW_SAMPLE_DATA, false),
    webDist: e.WEB_DIST || fileURLToPath(new URL('../../web/dist/', import.meta.url)),
  };
}
