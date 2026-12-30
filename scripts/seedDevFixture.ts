/**
 * Data contoh untuk server DEV/UAT (bukan production):
 * akun Andi/Budi/Siti (PIN 1111/2222/3333, departemen pertama) + 9 tiket contoh seperti prototype.
 * Wajib ALLOW_SAMPLE_DATA=true. Hanya mengisi tiket bila tabel tiket masih kosong.
 */
import pg from 'pg';
import { today } from '@pd/shared';
import { readEnv } from '../apps/api/src/env.ts';
import { accounts, bumpSequences, getSettings, insertTicket } from '../apps/api/src/repo.ts';
import { sampleTickets } from '../apps/api/src/sample.ts';
import { argonHasher } from '../apps/api/src/security.ts';
import { bootCheck } from '../apps/api/src/boot.ts';

const env = readEnv();
if (!env.allowSampleData) throw new Error('Set ALLOW_SAMPLE_DATA=true untuk memakai data contoh (jangan di production).');
const pool = new pg.Pool({ connectionString: env.databaseUrl });
await bootCheck(pool);
const hasher = await argonHasher();
const names = new Set((await accounts(pool)).map((a) => a.name));
const dept = (await getSettings(pool)).departments[0]!;
let sort = 0;
for (const [name, pin] of [['Andi', '1111'], ['Budi', '2222'], ['Siti', '3333']] as const) {
  if (!names.has(name)) await pool.query(`INSERT INTO accounts (name, role, pin_hash, sort, department) VALUES ($1, 'user', $2, $3, $4)`, [name, await hasher.hash(pin), sort, dept]);
  sort++;
}
const n = Number((await pool.query<{ n: string }>('SELECT count(*) AS n FROM tickets')).rows[0]!.n);
if (n === 0) {
  const seed = sampleTickets(today(env.tz), dept);
  for (const t of [...seed].reverse()) await insertTicket(pool, t);
  await bumpSequences(pool, seed.map((t) => t.code));
  console.log(`${seed.length} tiket contoh dibuat`);
} else console.log('Tabel tiket tidak kosong — tiket contoh dilewati');
await pool.end();
