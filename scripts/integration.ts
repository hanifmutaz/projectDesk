/**
 * Kelola API key integrasi (1 key = 1 app + 1 section).
 *   npm run integration -- create --name "PD Assembly" --project PD --department Assembly
 *   npm run integration -- list
 *   npm run integration -- disable --name "PD Assembly"
 *   npm run integration -- enable --name "PD Assembly"
 * Key asli hanya ditampilkan SEKALI saat dibuat; database hanya menyimpan hash SHA-256.
 */
import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { normalizeSettings } from '@pd/shared';

const url = process.env.PROJECTDESK_DATABASE_URL;
if (!url) {
  console.error('PROJECTDESK_DATABASE_URL belum di-set di .env');
  process.exit(1);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { name: { type: 'string' }, project: { type: 'string' }, department: { type: 'string' } },
});
const pool = new pg.Pool({ connectionString: url });
const sha256 = (k: string) => createHash('sha256').update(k).digest('hex');
const audit = (action: string, detail: object) =>
  pool.query(`INSERT INTO audit_log (actor, action, detail) VALUES ('script', $1, $2)`, [action, JSON.stringify(detail)]);

async function create() {
  const name = values.name?.trim() ?? '';
  const code = values.project?.trim().toUpperCase() ?? '';
  const department = values.department?.trim() ?? '';
  if (!name || !code || !department) throw new Error('Wajib isi --name, --project, dan --department.');
  if (name.length > 60) throw new Error('Nama integrasi maksimal 60 karakter.');

  const r = await pool.query<{ data: unknown }>('SELECT data FROM app_settings WHERE id = 1');
  if (!r.rowCount) throw new Error('Pengaturan belum ada. Jalankan server sekali dulu.');
  const s = normalizeSettings(r.rows[0]!.data);
  if (!s.projects.some((p) => p.code === code))
    throw new Error(`Kode proyek "${code}" tidak ada. Pilihan: ${s.projects.map((p) => p.code).join(', ')}`);
  if (!s.departments.includes(department))
    throw new Error(`Departemen "${department}" tidak ada. Pilihan: ${s.departments.join(', ')}`);

  const key = 'pdk_' + randomBytes(32).toString('base64url');
  try {
    await pool.query('INSERT INTO integrations (name, key_hash, project_code, department) VALUES ($1, $2, $3, $4)', [
      name, sha256(key), code, department,
    ]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new Error(`Integrasi "${name}" sudah ada.`);
    throw e;
  }
  await audit('integration.create', { name, project: code, department });
  console.log(`\nIntegrasi "${name}" dibuat → proyek ${code}, departemen ${department}`);
  console.log('\nAPI KEY (simpan sekarang, TIDAK bisa ditampilkan lagi):\n');
  console.log(`  ${key}\n`);
}

async function list() {
  const r = await pool.query(
    'SELECT id, name, project_code, department, active, created_at, last_used_at FROM integrations ORDER BY id',
  );
  if (!r.rowCount) return console.log('Belum ada integrasi.');
  console.table(r.rows);
}

async function setActive(active: boolean) {
  const name = values.name?.trim() ?? '';
  if (!name) throw new Error('Wajib isi --name.');
  const r = await pool.query('UPDATE integrations SET active = $2 WHERE name = $1', [name, active]);
  if (!r.rowCount) throw new Error(`Integrasi "${name}" tidak ditemukan.`);
  await audit(active ? 'integration.enable' : 'integration.disable', { name });
  console.log(`Integrasi "${name}" ${active ? 'diaktifkan' : 'dinonaktifkan'}.`);
}

try {
  const cmd = positionals[0];
  if (cmd === 'create') await create();
  else if (cmd === 'list') await list();
  else if (cmd === 'disable') await setActive(false);
  else if (cmd === 'enable') await setActive(true);
  else console.log('Perintah: create | list | disable | enable  (lihat komentar di atas file)');
} catch (e) {
  console.error('Gagal:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
