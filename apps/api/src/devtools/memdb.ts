import { readFileSync, readdirSync } from 'node:fs';
import { newDb } from 'pg-mem';
import type { Pool } from '../db.js';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

/** Bagian "Up" dari semua migrasi, berurutan (sama seperti node-pg-migrate). */
export function migrationSql(): string[] {
  return readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
    .map((f) => readFileSync(new URL(f, MIGRATIONS), 'utf8').split('-- Down Migration')[0]!);
}

/** PostgreSQL in-memory (pg-mem) dengan migrasi yang sama. Hanya untuk dev & test. */
export function memPool(): Pool {
  const db = newDb();
  for (const sql of migrationSql()) db.public.none(sql);
  const { Pool } = db.adapters.createPg();
  return new Pool() as Pool;
}
