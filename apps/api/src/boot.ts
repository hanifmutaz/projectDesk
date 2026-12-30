import { DEFAULT_SETTINGS } from '@pd/shared';
import type { Pool } from './db.js';
import { accounts, adminOf, putSettings } from './repo.js';
import { purgeExpired } from './security.js';

/** Dipanggil saat server start: pastikan baris pengaturan ada, bersihkan sesi kedaluwarsa. */
export async function bootCheck(pool: Pool) {
  const r = await pool.query('SELECT 1 FROM app_settings WHERE id = 1');
  if (!r.rowCount) await putSettings(pool, DEFAULT_SETTINGS);
  await purgeExpired(pool);
  if (!adminOf(await accounts(pool))) console.warn('[projectdesk] Belum ada akun admin. Jalankan: npm run db:seed:admin');
}
