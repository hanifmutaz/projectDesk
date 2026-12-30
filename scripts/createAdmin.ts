/**
 * Membuat akun admin (atau mereset nama/PIN admin bila sudah ada).
 *   npm run db:seed:admin
 * Non-interaktif: ADMIN_NAME="Hanif Mutaz" ADMIN_PIN=xxxxxx npm run db:seed:admin
 */
import { createInterface } from 'node:readline/promises';
import pg from 'pg';
import { LIMITS } from '@pd/shared';
import { readEnv } from '../apps/api/src/env.ts';
import { accounts, adminOf } from '../apps/api/src/repo.ts';
import { argonHasher } from '../apps/api/src/security.ts';
import { bootCheck } from '../apps/api/src/boot.ts';

const env = readEnv();
if (!env.databaseUrl) throw new Error('PROJECTDESK_DATABASE_URL belum diisi');
const pool = new pg.Pool({ connectionString: env.databaseUrl });
const rl = createInterface({ input: process.stdin, output: process.stdout });
const existing = adminOf(await accounts(pool));
const name = (process.env.ADMIN_NAME || (await rl.question(`Nama admin${existing ? ` [${existing.name}]` : ''}: `)) || existing?.name || '').trim();
const pin = (process.env.ADMIN_PIN || (await rl.question('PIN admin (min. 4, disarankan 6+ digit): '))).trim();
rl.close();
if (!name || name.length > LIMITS.adminName) throw new Error('Nama admin tidak valid');
if (pin.length < LIMITS.pinMin || pin.length > LIMITS.pinMax) throw new Error('PIN minimal 4 karakter');
const users = (await accounts(pool)).filter((a) => a.role === 'user');
if (users.some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new Error('Nama sudah dipakai akun user');
const hash = await (await argonHasher()).hash(pin);
if (existing) {
  await pool.query('UPDATE accounts SET name = $2, pin_hash = $3, updated_at = now() WHERE id = $1', [existing.id, name, hash]);
  await pool.query('DELETE FROM sessions WHERE account_id = $1', [existing.id]);
  if (existing.name !== name) await pool.query('UPDATE tickets SET requester = $2 WHERE requester = $1', [existing.name, name]);
  console.log(`Admin diperbarui: ${name}`);
} else {
  await pool.query(`INSERT INTO accounts (name, role, pin_hash) VALUES ($1, 'admin', $2)`, [name, hash]);
  console.log(`Admin dibuat: ${name}`);
}
await bootCheck(pool);
await pool.end();
