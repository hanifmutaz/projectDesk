import { createHash, randomBytes } from 'node:crypto';
import type { Q } from './db.js';
import type { Account } from './repo.js';

export interface Hasher { hash(pin: string): Promise<string>; verify(hash: string, pin: string): Promise<boolean> }

export async function argonHasher(): Promise<Hasher> {
  const argon2 = await import('argon2');
  return {
    hash: (pin) => argon2.hash(pin, { type: argon2.argon2id }),
    verify: async (hash, pin) => { try { return await argon2.verify(hash, pin); } catch { return false; } },
  };
}

export const SESSION_COOKIE = 'pd_sid';
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(q: Q, accountId: number, hours: number): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + hours * 3600_000);
  await q.query('INSERT INTO sessions (id, account_id, expires_at) VALUES ($1, $2, $3)', [digest(token), accountId, expires]);
  return { token, expires };
}
export async function sessionAccount(q: Q, token: string | undefined): Promise<(Account & { sid: string }) | null> {
  if (!token || token.length > 100) return null;
  const sid = digest(token);
  const s = (await q.query<{ account_id: number; expires_at: Date | string }>('SELECT account_id, expires_at FROM sessions WHERE id = $1', [sid])).rows[0];
  if (!s) return null;
  if (new Date(s.expires_at).getTime() <= Date.now()) { await q.query('DELETE FROM sessions WHERE id = $1', [sid]); return null; }
  const a = (await q.query<Account>('SELECT id, name, role, pin_hash, sort, department FROM accounts WHERE id = $1', [s.account_id])).rows[0];
  return a ? { ...a, sid } : null;
}
export async function dropSession(q: Q, token: string | undefined) {
  if (token) await q.query('DELETE FROM sessions WHERE id = $1', [digest(token)]);
}
export async function purgeExpired(q: Q) { await q.query('DELETE FROM sessions WHERE expires_at < $1', [new Date()]); }

/** Batas percobaan login: 5 gagal per IP+akun dalam 15 menit, 30 gagal per IP. */
export class LoginLimiter {
  private hits = new Map<string, { n: number; until: number }>();
  constructor(private perKey = 5, private perIp = 30, private windowMs = 15 * 60_000) {}
  private get(k: string) { const h = this.hits.get(k); if (h && h.until < Date.now()) { this.hits.delete(k); return undefined; } return h; }
  blocked(ip: string, name: string) { return (this.get(`${ip}|${name}`)?.n ?? 0) >= this.perKey || (this.get(ip)?.n ?? 0) >= this.perIp; }
  fail(ip: string, name: string) {
    for (const k of [`${ip}|${name}`, ip]) { const h = this.get(k) ?? { n: 0, until: Date.now() + this.windowMs }; h.n++; this.hits.set(k, h); }
    if (this.hits.size > 10_000) this.hits.clear();
  }
  ok(ip: string, name: string) { this.hits.delete(`${ip}|${name}`); }
}

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/** Hanya PNG/JPEG/GIF/WEBP ≤ 1 MB, dicek dari isi file (bukan hanya ekstensi). */
export function parseImage(dataUrl: unknown, maxBytes: number): { mime: string; b64: string } | string {
  if (typeof dataUrl !== 'string') return 'Lampiran tidak valid.';
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return 'Format gambar harus PNG, JPG, GIF, atau WEBP.';
  const buf = Buffer.from(m[2]!, 'base64');
  if (!buf.length || buf.length > maxBytes) return 'Ukuran gambar maksimal 1 MB.';
  const hex = buf.subarray(0, 12).toString('hex');
  const sniff = hex.startsWith('89504e47') ? 'image/png' : hex.startsWith('ffd8ff') ? 'image/jpeg' : hex.startsWith('47494638') ? 'image/gif'
    : hex.startsWith('52494646') && buf.subarray(8, 12).toString('ascii') === 'WEBP' ? 'image/webp' : null;
  if (!sniff) return 'Format gambar harus PNG, JPG, GIF, atau WEBP.';
  return { mime: sniff, b64: buf.toString('base64') };
}
