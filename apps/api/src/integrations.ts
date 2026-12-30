/**
 * API integrasi: app lain (Production Dashboard, dll.) membuat & memantau tiket atas nama user-nya.
 * Auth: header "Authorization: Bearer pdk_..." (1 key = 1 app + 1 section; proyek & departemen dikunci oleh key).
 * Tidak memakai cookie, jadi tidak lewat pengecekan CSRF x-projectdesk.
 */
import { createHash } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { LIMITS, lifecycleAfter, today, type Settings, type Status } from '@pd/shared';
import { HttpError, tx, type Pool, type Q } from './db.js';
import { addEvent, getSettings, insertTicket, nextCode, ticketRow, toDtos, type TicketDto, type TicketRow } from './repo.js';
import { parseImage } from './security.js';
import type { Env } from './env.js';

interface Integration { id: number; name: string; project_code: string; department: string }
declare module 'express-serve-static-core' { interface Request { integ?: Integration } }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const clip = (v: unknown) => str(v).slice(0, 200);
const bad = (msg: string, status = 422) => new HttpError(status, msg);
const sha256 = (k: string) => createHash('sha256').update(k).digest('hex');
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const INVALID_KEY = 'API key tidak valid.';

const userIdOf = (v: unknown) => {
  const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : str(v);
  if (!s || s.length > 100) throw bad('userId wajib diisi (maks. 100 karakter).');
  return s;
};

/** Dipanggil sebelum pengaturan disimpan: proyek/departemen yang dipakai integrasi aktif tidak boleh hilang. */
export async function assertIntegrations(q: Q, s: Settings) {
  const r = await q.query<Integration>('SELECT id, name, project_code, department FROM integrations WHERE active');
  const codes = new Set(s.projects.map((p) => p.code));
  for (const i of r.rows) {
    if (!codes.has(i.project_code)) throw bad(`Kode proyek "${i.project_code}" masih dipakai integrasi "${i.name}". Nonaktifkan integrasinya dulu.`);
    if (!s.departments.includes(i.department)) throw bad(`Departemen "${i.department}" masih dipakai integrasi "${i.name}". Nonaktifkan integrasinya dulu.`);
  }
}

/** Pasang lagi asal integrasi setelah tiket disisipkan ulang (import backup). Kode + pemohon harus sama. */
export async function restoreLinks(q: Q) {
  const r = await q.query<{ code: string; origin_integration: number; ext_user_id: string; context: unknown; requester: string }>(
    'SELECT code, origin_integration, ext_user_id, context, requester FROM integration_links',
  );
  for (const l of r.rows) {
    await q.query(
      'UPDATE tickets SET origin_integration = $3, ext_user_id = $4, context = $5::jsonb WHERE code = $1 AND requester = $2',
      [l.code, l.requester, l.origin_integration, l.ext_user_id, JSON.stringify(l.context)],
    );
  }
}

/** Batas tulis per integrasi (anti-spam): 60 permintaan / 10 menit. */
class WriteLimiter {
  private hits = new Map<number, number[]>();
  take(id: number, max = 60, windowMs = 10 * 60_000) {
    const now = Date.now();
    const list = (this.hits.get(id) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= max) return false;
    list.push(now);
    this.hits.set(id, list);
    return true;
  }
}

const view = (s: Settings, t: TicketDto) => ({
  id: t.id, title: t.title, project: t.project, type: t.type, status: t.status, statusLabel: s.labels[t.status],
  awaitingConfirmation: t.status === 'Done', created: t.created, due: t.due || null, resolvedAt: t.resolvedAt, closedAt: t.closedAt,
  hasImage: t.hasImage, comments: t.comments.map((c) => ({ by: c.by, text: c.text, system: c.system, at: c.at })),
});

export function integrationsRouter({ pool, env }: { pool: Pool; env: Env }) {
  const r = express.Router();
  const limiter = new WriteLimiter();
  const day = () => today(env.tz);

  r.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  // Auth dulu, baru baca body (request tanpa key tidak diproses sama sekali).
  r.use((req, _res, next) => {
    const m = /^Bearer\s+(pdk_[A-Za-z0-9_-]{20,})$/.exec(req.get('authorization') ?? '');
    if (!m) return next(new HttpError(401, INVALID_KEY));
    pool.query<Integration>(
      'UPDATE integrations SET last_used_at = now() WHERE key_hash = $1 AND active RETURNING id, name, project_code, department',
      [sha256(m[1]!)],
    ).then((x) => {
      if (!x.rows[0]) return next(new HttpError(401, INVALID_KEY));
      req.integ = x.rows[0];
      next();
    }, next);
  });
  r.use(express.json({ limit: '2mb' }));

  const target = async (q: Q, i: Integration) => {
    const s = await getSettings(q);
    const project = s.projects.find((p) => p.code === i.project_code);
    if (!project || !s.departments.includes(i.department))
      throw new HttpError(409, `Integrasi "${i.name}" tidak cocok dengan pengaturan ProjectDesk (proyek/departemen berubah). Hubungi admin.`);
    return { s, project };
  };
  const own = async (q: Q, i: Integration, code: string, userId: string): Promise<TicketRow> => {
    const x = await q.query('SELECT 1 FROM tickets WHERE code = $1 AND origin_integration = $2 AND ext_user_id = $3', [code, i.id, userId]);
    const t = x.rowCount ? await ticketRow(q, code) : undefined;
    if (!t) throw new HttpError(404, 'Tiket tidak ditemukan.');
    return t;
  };
  const fresh = async (code: string) => (await toDtos(pool, [(await ticketRow(pool, code))!]))[0]!;
  const writeGuard = (i: Integration) => { if (!limiter.take(i.id)) throw bad('Terlalu banyak permintaan. Coba lagi beberapa menit lagi.', 429); };

  /* Buat tiket (tombol Bantuan). */
  r.post('/tickets', wrap(async (req, res) => {
    const i = req.integ!, b = req.body ?? {};
    writeGuard(i);
    const userId = userIdOf(b.user?.id);
    const userName = str(b.user?.name);
    if (!userName || userName.length > LIMITS.listName) throw bad('Nama user wajib diisi (maks. 40 karakter).');
    const { s, project } = await target(pool, i);
    const type = str(b.type) || (s.types.includes('Support') ? 'Support' : s.types[0]!);
    if (!s.types.includes(type)) throw bad(`Jenis tidak valid. Pilihan: ${s.types.join(', ')}`);
    const title = str(b.title), desc = str(b.description);
    if (!title || !desc) throw bad('Judul dan deskripsi wajib diisi.');
    if (title.length > LIMITS.title) throw bad('Judul maks. 120 karakter.');
    const ctx = { app: i.name, page: clip(b.context?.page), appVersion: clip(b.context?.appVersion), browser: clip(b.context?.browser) };
    const lines = [`App: ${ctx.app}`, ctx.page && `Halaman: ${ctx.page}`, ctx.appVersion && `Versi: ${ctx.appVersion}`, ctx.browser && `Browser: ${ctx.browser}`].filter(Boolean);
    // Konteks ditempel di deskripsi supaya langsung terlihat di layar admin tanpa ubah frontend.
    const description = `${desc}\n\n— Konteks (otomatis) —\n${lines.join('\n')}`;
    if (description.length > LIMITS.description) throw bad('Deskripsi terlalu panjang.');
    const image = b.image === undefined || b.image === null || b.image === '' ? null : parseImage(b.image, LIMITS.imageBytes);
    if (typeof image === 'string') throw bad(image);
    const source = s.sources.includes('Portal') ? 'Portal' : s.sources[0]!;
    const d = day();
    const code = await tx(pool, async (c) => {
      const code = await nextCode(c, project.code);
      await insertTicket(c, { code, project: project.name, title, type, requester: userName, source, status: 'Submitted', priority: '',
        due: null, suggestedDue: null, created: d, description, department: i.department });
      await c.query('UPDATE tickets SET origin_integration = $2, ext_user_id = $3, context = $4::jsonb WHERE code = $1', [code, i.id, userId, JSON.stringify(ctx)]);
      await c.query('INSERT INTO integration_links (code, origin_integration, ext_user_id, context, requester) VALUES ($1, $2, $3, $4::jsonb, $5)',
        [code, i.id, userId, JSON.stringify(ctx), userName]);
      await addEvent(c, code, userName, `Tiket dibuat via ${i.name}`, true);
      if (image) await c.query('INSERT INTO ticket_images (ticket_code, mime, data_b64) VALUES ($1, $2, $3)', [code, image.mime, image.b64]);
      return code;
    });
    res.status(201).json({ ticket: view(s, await fresh(code)) });
  }));

  /* Daftar tiket milik user ini (dari integrasi ini saja). */
  r.get('/tickets', wrap(async (req, res) => {
    const i = req.integ!, userId = userIdOf(req.query.userId);
    const codes = (await pool.query<{ code: string }>(
      'SELECT code FROM tickets WHERE origin_integration = $1 AND ext_user_id = $2 ORDER BY seq DESC LIMIT 100', [i.id, userId],
    )).rows.map((x) => x.code);
    const rows = (await Promise.all(codes.map((c) => ticketRow(pool, c)))).filter((t): t is TicketRow => Boolean(t));
    const s = await getSettings(pool);
    res.json({ tickets: (await toDtos(pool, rows)).map((t) => view(s, t)) });
  }));

  r.get('/tickets/:id', wrap(async (req, res) => {
    const i = req.integ!;
    const t = await own(pool, i, req.params.id!, userIdOf(req.query.userId));
    res.json({ ticket: view(await getSettings(pool), await fresh(t.code)) });
  }));

  r.post('/tickets/:id/comments', wrap(async (req, res) => {
    const i = req.integ!, b = req.body ?? {};
    writeGuard(i);
    const t = await own(pool, i, req.params.id!, userIdOf(b.userId));
    const text = str(b.text);
    if (!text) throw bad('Tulis komentar dulu');
    if (text.length > LIMITS.comment) throw bad('Komentar maksimal 4000 karakter.');
    await addEvent(pool, t.code, t.requester, text, false);
    res.json({ ticket: view(await getSettings(pool), await fresh(t.code)) });
  }));

  /* Konfirmasi pemohon: Closed (selesai sesuai) atau Reopened (belum sesuai). */
  r.post('/tickets/:id/confirm', wrap(async (req, res) => {
    const i = req.integ!, b = req.body ?? {};
    writeGuard(i);
    const t = await own(pool, i, req.params.id!, userIdOf(b.userId));
    const to = b.status;
    if (to !== 'Closed' && to !== 'Reopened') throw bad('Status harus Closed atau Reopened.');
    if (t.status !== 'Done') throw new HttpError(409, 'Tiket tidak sedang menunggu konfirmasi.');
    const s = await getSettings(pool);
    const life = lifecycleAfter({ resolvedAt: t.resolved_at, closedAt: t.closed_at, verifiedBy: t.verified_by }, to, t.requester, day());
    await tx(pool, async (c) => {
      const u = await c.query(
        'UPDATE tickets SET status=$3, resolved_at=$4, closed_at=$5, verified_by=$6, version=version+1, updated_at=now() WHERE code=$1 AND version=$2',
        [t.code, t.version, to, life.resolvedAt, life.closedAt, life.verifiedBy],
      );
      if (u.rowCount !== 1) throw new HttpError(409, 'Tiket sudah diubah. Muat ulang.');
      await addEvent(c, t.code, t.requester, `Status: ${s.labels[t.status]} → ${s.labels[to as Status]}`, true);
    });
    res.json({ ticket: view(s, await fresh(t.code)) });
  }));

  r.use(() => { throw new HttpError(404, 'Tidak ditemukan.'); });
  return r;
}
