import { today } from '@pd/shared';
import { createApp } from '../app.js';
import { bootCheck } from '../boot.js';
import { readEnv } from '../env.js';
import { bumpSequences, insertTicket } from '../repo.js';
import { sampleTickets } from '../sample.js';
import { argonHasher } from '../security.js';
import { memPool } from './memdb.js';

// Server dev tanpa PostgreSQL. Data hilang saat dimatikan.
// Akun: admin "Hanif Mutaz" PIN 1234, Andi 1111, Budi 2222, Siti 3333 (semua departemen "Umum").
const env = { ...readEnv(), allowSampleData: true, port: Number(process.env.PORT) || 3020 };
const pool = memPool();
const hasher = await argonHasher();
for (const [name, role, pin, sort] of [['Hanif Mutaz', 'admin', '1234', 0], ['Andi', 'user', '1111', 0], ['Budi', 'user', '2222', 1], ['Siti', 'user', '3333', 2]] as const)
  await pool.query('INSERT INTO accounts (name, role, pin_hash, sort, department) VALUES ($1, $2, $3, $4, $5)', [name, role, await hasher.hash(pin), sort, role === 'user' ? 'Umum' : '']);
await bootCheck(pool);
const seed = sampleTickets(today(env.tz));
for (const t of [...seed].reverse()) await insertTicket(pool, t);
await bumpSequences(pool, seed.map((t) => t.code));
createApp({ pool, env, hasher }).listen(env.port, env.host, () => console.log(`[projectdesk:mem] http://localhost:${env.port}`));
