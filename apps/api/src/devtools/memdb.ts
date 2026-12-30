import { readFileSync } from 'node:fs';
import { newDb } from 'pg-mem';
import type { Pool } from '../db.js';

/** PostgreSQL in-memory (pg-mem) dengan migrasi yang sama. Hanya untuk dev & test. */
export function memPool(): Pool {
  const db = newDb();
  const sql = readFileSync(new URL('../../migrations/1767052800000_init.sql', import.meta.url), 'utf8').split('-- Down Migration')[0]!;
  db.public.none(sql);
  const { Pool } = db.adapters.createPg();
  return new Pool() as Pool;
}
