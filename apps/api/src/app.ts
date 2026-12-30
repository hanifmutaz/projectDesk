import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import {
  DEFAULT_SETTINGS, LIMITS, TICKET_ID, fmtDate, isIsoDate, isStatus, lifecycleAfter, normalizeSettings, planSettings,
  suggestedDue, today, transitionError, type SettingsInput, type Status,
} from '@pd/shared';
import { HttpError, tx, type Pool, type Q } from './db.js';
import {
  accounts, addEvent, adminOf, archive, audit, bumpSequences, getSettings, images, insertTicket, nextCode, putSettings, ticketRow,
  ticketRows, toDtos, usage, type Account, type NewTicket, type TicketRow,
} from './repo.js';
import { LoginLimiter, SECURITY_HEADERS, SESSION_COOKIE, createSession, dropSession, parseImage, sessionAccount, type Hasher } from './security.js';
import { sampleTickets } from './sample.js';
import { assertIntegrations, integrationsRouter, restoreLinks } from './integrations.js';
import type { Env } from './env.js';

type Me = Account & { sid: string };
declare module 'express-serve-static-core' { interface Request { me?: Me | null } }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const bad = (msg: string, status = 422) => new HttpError(status, msg);
const LOGIN_FAIL = 'Nama akun atau PIN salah';

export interface Deps { pool: Pool; env: Env; hasher: Hasher }

export function createApp({ pool, env, hasher }: Deps) {
  const app = express();
  const limiter = new LoginLimiter();
  const day = () => today(env.tz);
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);
  app.use((_req, res, next) => { for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v); next(); });
  app.use(cookieParser());

  app.get('/healthz', wrap(async (_req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); }));

  /* ---------------- API ---------------- */
  const api = express.Router();
  const small = express.json({ limit: '2mb' }), big = express.json({ limit: '50mb' });
  api.use((req, res, next) => (req.path === '/admin/import' ? big : small)(req, res, next));
  api.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // CSRF: browser lain tidak bisa mengirim header kustom lintas origin tanpa izin CORS.
    if (req.method !== 'GET' && req.get('x-projectdesk') !== '1') return next(bad('Permintaan ditolak.', 403));
    next();
  });
  api.use((req, _res, next) => { sessionAccount(pool, req.cookies?.[SESSION_COOKIE]).then((m) => { req.me = m; next(); }, next); });

  const need = (req: Request, role?: 'admin' | 'user'): Me => {
    if (!req.me) throw new HttpError(401, 'Sesi berakhir. Silakan masuk lagi.');
    if (role && req.me.role !== role) throw new HttpError(403, 'Akses ditolak.');
    return req.me;
  };

  async function state(q: Q, me: Me | null | undefined) {
    const settings = await getSettings(q);
    // Sebelum login: daftar nama akun TIDAK dikirim (nama diketik manual di halaman login).
    if (!me) return { session: null, cfg: { ...settings, adminName: '', users: [] }, tickets: [] };
    const list = await accounts(q);
    const cfg = { ...settings, adminName: adminOf(list)?.name ?? '', users: list.filter((a) => a.role === 'user').map((a) => ({ name: a.name, department: a.department })) };
    const rows = await ticketRows(q, me.role === 'admin' ? undefined : me.department);
    return { session: { role: me.role, name: me.name, department: me.department }, cfg, tickets: await toDtos(q, rows) };
  }
  const visibleRow = async (q: Q, me: Me, code: string): Promise<TicketRow> => {
    const t = await ticketRow(q, code);
    // User hanya boleh mengakses tiket di departemennya sendiri.
    if (!t || (me.role !== 'admin' && t.department !== me.department)) throw new HttpError(404, 'Tiket tidak ditemukan.');
    return t;
  };

  api.get('/state', wrap(async (req, res) => res.json(await state(pool, req.me))));

  /* ---- Auth ---- */
  api.post('/auth/login', wrap(async (req, res) => {
    const name = str(req.body?.name), pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const key = name.toLowerCase(), ip = req.ip ?? 'unknown';
    if (!name || !pin) throw bad('Isi nama akun dan PIN.');
    if (limiter.blocked(ip, key)) throw bad('Terlalu banyak percobaan. Coba lagi dalam 15 menit.', 429);
    // Nama tidak peka huruf besar/kecil: "andi" = "Andi".
    const acc = (await accounts(pool)).find((a) => a.name.toLowerCase() === key);
    const ok = acc && pin.length <= LIMITS.pinMax ? await hasher.verify(acc.pin_hash, pin) : false;
    if (!acc || !ok) { limiter.fail(ip, key); throw bad(LOGIN_FAIL, 401); }
    limiter.ok(ip, key);
    if (req.me) await dropSession(pool, req.cookies?.[SESSION_COOKIE]);
    const s = await createSession(pool, acc.id, env.sessionHours);
    res.cookie(SESSION_COOKIE, s.token, { httpOnly: true, sameSite: 'strict', secure: env.cookieSecure, path: '/', expires: s.expires });
    await audit(pool, acc.name, 'login');
    res.json(await state(pool, { ...acc, sid: '' }));
  }));
  api.post('/auth/logout', wrap(async (req, res) => {
    await dropSession(pool, req.cookies?.[SESSION_COOKIE]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json(await state(pool, null));
  }));

  /* ---- Tiket ---- */
  api.post('/tickets', wrap(async (req, res) => {
    const me = need(req);
    const b = req.body ?? {};
    const s = await getSettings(pool);
    const project = s.projects.find((p) => p.name === str(b.project));
    if (!project) throw bad('Proyek tidak valid.');
    const type = str(b.type);
    if (!s.types.includes(type)) throw bad('Jenis permintaan tidak valid.');
    const title = str(b.title), description = str(b.description);
    if (!title || !description) throw bad('Judul dan deskripsi wajib diisi.');
    if (title.length > LIMITS.title || description.length > LIMITS.description) throw bad('Judul maks. 120 karakter, deskripsi maks. 4000 karakter.');
    const d = day();
    let requester = me.name, source = 'Portal', priority = '', due: string | null = null, department = me.department;
    if (me.role === 'admin') {
      const list = await accounts(pool);
      requester = str(b.requester);
      const who = list.find((a) => a.name === requester);
      if (!who) throw bad('Pemohon tidak valid.');
      // Pemohon user → departemen mengikuti user. Pemohon admin → departemen dipilih.
      department = who.role === 'user' ? who.department : str(b.department);
      if (!s.departments.includes(department)) throw bad('Departemen tidak valid.');
      source = str(b.source);
      if (!s.sources.includes(source)) throw bad('Sumber tidak valid.');
      priority = str(b.priority);
      if (priority && !s.priorities.some((p) => p.name === priority)) throw bad('Prioritas tidak valid.');
      const rawDue = str(b.due);
      if (rawDue && (!isIsoDate(rawDue) || rawDue < d)) throw bad('Target selesai tidak valid.');
      due = rawDue || null;
    }
    const image = b.image === undefined || b.image === null || b.image === '' ? null : parseImage(b.image, LIMITS.imageBytes);
    if (typeof image === 'string') throw bad(image);
    const code = await tx(pool, async (c) => {
      const code = await nextCode(c, project.code);
      await insertTicket(c, { code, project: project.name, title, type, requester, source, status: 'Submitted', priority, due, department,
        suggestedDue: priority ? suggestedDue(s, priority, d) : null, created: d, description });
      await addEvent(c, code, me.name, 'Tiket dibuat', true);
      if (image) await c.query('INSERT INTO ticket_images (ticket_code, mime, data_b64) VALUES ($1, $2, $3)', [code, image.mime, image.b64]);
      return code;
    });
    res.status(201).json({ ...(await state(pool, me)), created: code });
  }));

  api.patch('/tickets/:id', wrap(async (req, res) => {
    const me = need(req, 'admin');
    const b = req.body ?? {};
    const s = await getSettings(pool);
    const t = await visibleRow(pool, me, req.params.id!);
    if (b.version !== t.version) throw new HttpError(409, 'Tiket sudah diubah pengguna lain. Data terbaru dimuat.', { state: await state(pool, me) });
    const logs: string[] = [];
    let status: Status = t.status, life = { resolvedAt: t.resolved_at, closedAt: t.closed_at, verifiedBy: t.verified_by };
    let priority = t.priority, suggested = t.suggested_due, due = t.due;
    if ('status' in b) {
      const to: unknown = b.status;
      if (!isStatus(to)) throw bad('Status tidak valid.');
      if (to !== t.status) {
        const err = transitionError(t.status, to);
        if (err) throw bad(err);
        logs.push(`Status: ${s.labels[t.status]} → ${s.labels[to]}`);
        status = to; life = lifecycleAfter(life, status, me.name, day());
      }
    }
    if ('priority' in b) {
      const p = str(b.priority);
      if (p && !s.priorities.some((x) => x.name === p)) throw bad('Prioritas tidak valid.');
      if (p !== t.priority) { logs.push(`Prioritas: ${p || 'dikosongkan'}`); priority = p; suggested = p ? suggestedDue(s, p, day()) : null; }
    }
    if ('due' in b) {
      const v = str(b.due);
      if (v && !isIsoDate(v)) throw bad('Target selesai tidak valid.');
      if ((v || null) !== t.due) { logs.push(`Target: ${v ? fmtDate(v) : 'dikosongkan'}`); due = v || null; }
    }
    if (logs.length) {
      await tx(pool, async (c) => {
        const r = await c.query(
          `UPDATE tickets SET status=$3, priority=$4, suggested_due=$5, due=$6, resolved_at=$7, closed_at=$8, verified_by=$9, version=version+1, updated_at=now()
           WHERE code=$1 AND version=$2`,
          [t.code, t.version, status, priority, suggested, due, life.resolvedAt, life.closedAt, life.verifiedBy],
        );
        if (r.rowCount !== 1) throw new HttpError(409, 'Tiket sudah diubah pengguna lain. Data terbaru dimuat.');
        for (const l of logs) await addEvent(c, t.code, me.name, l, true);
      }).catch(async (e) => { if (e instanceof HttpError && e.status === 409) e.extra = { state: await state(pool, me) }; throw e; });
    }
    res.json(await state(pool, me));
  }));

  api.post('/tickets/:id/confirm', wrap(async (req, res) => {
    const me = need(req, 'user');
    const t = await visibleRow(pool, me, req.params.id!);
    // Tiket dari integrasi dikonfirmasi lewat aplikasi asalnya, bukan akun ProjectDesk bernama sama.
    if ((await pool.query('SELECT 1 FROM tickets WHERE code = $1 AND origin_integration IS NOT NULL', [t.code])).rowCount)
      throw bad('Tiket ini dikonfirmasi lewat aplikasi asalnya.', 403);
    if (t.requester !== me.name) throw bad('Hanya pemohon yang bisa mengonfirmasi tiket ini.', 403);
    const to = req.body?.status;
    if (to !== 'Closed' && to !== 'Reopened') throw bad('Status tidak valid.');
    if (t.status !== 'Done') throw new HttpError(409, 'Tiket tidak lagi menunggu konfirmasi.', { state: await state(pool, me) });
    const s = await getSettings(pool);
    const life = lifecycleAfter({ resolvedAt: t.resolved_at, closedAt: t.closed_at, verifiedBy: t.verified_by }, to, me.name, day());
    await tx(pool, async (c) => {
      const r = await c.query(
        'UPDATE tickets SET status=$3, resolved_at=$4, closed_at=$5, verified_by=$6, version=version+1, updated_at=now() WHERE code=$1 AND version=$2',
        [t.code, t.version, to, life.resolvedAt, life.closedAt, life.verifiedBy],
      );
      if (r.rowCount !== 1) throw new HttpError(409, 'Tiket sudah diubah pengguna lain. Data terbaru dimuat.');
      await addEvent(c, t.code, me.name, `Status: ${s.labels[t.status]} → ${s.labels[to as Status]}`, true);
    });
    res.json(await state(pool, me));
  }));

  api.post('/tickets/:id/comments', wrap(async (req, res) => {
    const me = need(req);
    const t = await visibleRow(pool, me, req.params.id!);
    const text = str(req.body?.text);
    if (!text) throw bad('Tulis komentar dulu');
    if (text.length > LIMITS.comment) throw bad('Komentar maksimal 4000 karakter.');
    await addEvent(pool, t.code, me.name, text, false);
    res.json(await state(pool, me));
  }));

  api.get('/tickets/:id/image', wrap(async (req, res) => {
    const me = need(req);
    const t = await visibleRow(pool, me, req.params.id!);
    const img = (await pool.query<{ mime: string; data_b64: string }>('SELECT mime, data_b64 FROM ticket_images WHERE ticket_code = $1', [t.code])).rows[0];
    if (!img) throw new HttpError(404, 'Lampiran tidak ditemukan.');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.type(img.mime).send(Buffer.from(img.data_b64, 'base64'));
  }));

  /* ---- Pengaturan ---- */
  api.put('/settings', wrap(async (req, res) => {
    const me = need(req, 'admin');
    const cur = await getSettings(pool);
    const list = await accounts(pool);
    const admin = adminOf(list)!;
    const users = list.filter((a) => a.role === 'user');
    const plan = planSettings(req.body as SettingsInput, { settings: cur, adminName: admin.name, userNames: users.map((u) => u.name), used: await usage(pool) });
    if (typeof plan === 'string') throw bad(plan);
    const hashes = new Map<string, string>();
    for (const u of plan.users) if (u.pin) hashes.set(u.old + '\u0000' + u.name, await hasher.hash(u.pin));
    const adminHash = plan.adminPin ? await hasher.hash(plan.adminPin) : null;

    const tag = randomUUID();
    await tx(pool, async (c) => {
      await putSettings(c, plan.settings);
      // Ganti nama di tiket dua tahap supaya pertukaran nama (A↔B) aman.
      const renames = { ...plan.renames, requester: new Map(plan.renames.requester) };
      // Ganti nama departemen juga berlaku untuk akun (departemen user baru di-set di bawah).
      for (const [from, to] of plan.renames.department) {
        await c.query('UPDATE accounts SET department = $2 WHERE department = $1', [from, to]);
        await c.query('UPDATE integrations SET department = $2 WHERE department = $1', [from, to]);
      }
      if (admin.name !== plan.adminName) renames.requester.set(admin.name, plan.adminName);
      for (const [field, map] of Object.entries(renames)) {
        let i = 0; const tmp: [string, string][] = [];
        // Pemohon eksternal (integrasi) tidak ikut ganti nama akun ProjectDesk yang kebetulan sama.
        const only = field === 'requester' ? ' AND origin_integration IS NULL' : '';
        for (const [from, to] of map) { const k = `__pdtmp_${tag}_${i++}`; tmp.push([k, to]); await c.query(`UPDATE tickets SET ${field} = $2 WHERE ${field} = $1${only}`, [from, k]); }
        for (const [k, to] of tmp) await c.query(`UPDATE tickets SET ${field} = $2 WHERE ${field} = $1`, [k, to]);
      }
      // Akun user: hapus, ganti nama (via nama sementara), ubah PIN, tambah baru.
      const keep = new Set(plan.users.map((u) => u.old).filter(Boolean));
      for (const u of users) if (!keep.has(u.name)) await c.query('DELETE FROM accounts WHERE id = $1', [u.id]);
      for (const u of users) if (keep.has(u.name)) await c.query('UPDATE accounts SET name = $2 WHERE id = $1', [u.id, `__pdtmp_${tag}_u${u.id}`]);
      await c.query('UPDATE accounts SET name = $2, updated_at = now() WHERE id = $1', [admin.id, plan.adminName]);
      if (adminHash) {
        await c.query('UPDATE accounts SET pin_hash = $2 WHERE id = $1', [admin.id, adminHash]);
        await c.query('DELETE FROM sessions WHERE account_id = $1 AND id <> $2', [admin.id, me.sid]);
      }
      let sort = 0;
      for (const u of plan.users) {
        const h = hashes.get(u.old + '\u0000' + u.name) ?? null;
        const existing = users.find((x) => x.name === u.old);
        if (existing) {
          await c.query('UPDATE accounts SET name = $2, sort = $3, department = $4, updated_at = now() WHERE id = $1', [existing.id, u.name, sort, u.department]);
          if (h) { await c.query('UPDATE accounts SET pin_hash = $2 WHERE id = $1', [existing.id, h]); await c.query('DELETE FROM sessions WHERE account_id = $1', [existing.id]); }
        } else {
          await c.query(`INSERT INTO accounts (name, role, pin_hash, sort, department) VALUES ($1, 'user', $2, $3, $4)`, [u.name, h, sort, u.department]);
        }
        sort++;
      }
      await assertIntegrations(c, plan.settings);
      await audit(c, me.name, 'settings.update', { renames: Object.fromEntries(Object.entries(renames).map(([k, m]) => [k, [...m]])) });
    });
    res.json(await state(pool, { ...me, name: plan.adminName }));
  }));

  /* ---- Data (admin) ---- */
  api.get('/admin/export', wrap(async (req, res) => {
    const me = need(req, 'admin');
    const st = await state(pool, me);
    const img = await images(pool);
    await audit(pool, me.name, 'data.export', { tickets: st.tickets.length });
    res.json({
      format: 'projectdesk-backup', version: 1, exportedAt: new Date().toISOString(), cfg: st.cfg,
      tickets: st.tickets.map(({ hasImage: _h, version: _v, ...t }) => ({ ...t, ...(img.has(t.id) ? { image: img.get(t.id) } : {}) })),
    });
  }));

  api.post('/admin/import', wrap(async (req, res) => {
    const me = need(req, 'admin');
    const data = req.body ?? {};
    if (!Array.isArray(data.tickets) || !data.cfg || typeof data.cfg !== 'object' || data.tickets.length > 20000) throw bad('File backup tidak valid.');
    const reqStr = ['id', 'title', 'project', 'status', 'created', 'requester', 'description', 'type', 'source'];
    const ids = new Set<string>();
    const tickets: (NewTicket & { comments: { by: string; text: string; system: boolean; at?: string; time?: string }[]; image: { mime: string; b64: string } | null })[] = [];
    for (const t of data.tickets) {
      if (!t || reqStr.some((k) => typeof t[k] !== 'string') || !TICKET_ID.test(t.id) || ids.has(t.id) || !isStatus(t.status) || !isIsoDate(t.created)
        || !Array.isArray(t.comments) || !t.comments.every((c: any) => typeof c?.text === 'string' && typeof c?.by === 'string')
        || [t.due, t.closedAt, t.resolvedAt, t.suggestedDue].some((v) => v !== undefined && v !== null && v !== '' && !isIsoDate(v)))
        throw bad(`File backup tidak valid${t && typeof t.id === 'string' ? ` (tiket ${t.id.slice(0, 20)})` : ''}.`);
      ids.add(t.id);
      const image = t.image ? parseImage(t.image, LIMITS.imageBytes) : null;
      const status = t.status as Status;
      const resolved = t.resolvedAt || (['Done', 'Closed'].includes(status) ? t.closedAt || null : null);
      tickets.push({
        code: t.id, project: t.project, title: t.title.slice(0, LIMITS.title), type: t.type, requester: t.requester, source: t.source, status,
        priority: typeof t.priority === 'string' ? t.priority : '', department: '', due: t.due || null, suggestedDue: t.suggestedDue || null, created: t.created,
        description: t.description.slice(0, LIMITS.description), resolvedAt: ['Done', 'Closed'].includes(status) ? resolved : null,
        closedAt: status === 'Closed' ? t.closedAt || resolved : null, verifiedBy: status === 'Closed' && typeof t.verifiedBy === 'string' ? t.verifiedBy : null,
        comments: t.comments.map((c: any) => ({ by: c.by, text: c.text.slice(0, LIMITS.comment), system: Boolean(c.system), at: typeof c.at === 'string' && !Number.isNaN(Date.parse(c.at)) ? c.at : undefined, time: typeof c.time === 'string' ? c.time.slice(0, 60) : undefined })),
        image: typeof image === 'object' ? image : null,
      });
    }
    const settings = normalizeSettings(data.cfg);
    // Backup lama (prototype) belum punya departemen → masuk departemen pertama.
    const dep = (v: unknown) => (typeof v === 'string' && settings.departments.includes(v) ? v : settings.departments[0]!);
    for (const t of tickets) t.department = dep(data.tickets.find((x: any) => x.id === t.code)?.department);
    const list = await accounts(pool);
    const newUsers: { name: string; hash: string; department: string }[] = [], skipped: string[] = [];
    if (Array.isArray(data.cfg.users)) {
      for (const u of data.cfg.users) {
        const name = str(u?.name);
        if (!name || name.length > LIMITS.listName || list.some((a) => a.name.toLowerCase() === name.toLowerCase()) || newUsers.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
        const pin = str(u?.pin);
        if (pin.length >= LIMITS.pinMin && pin.length <= LIMITS.pinMax) newUsers.push({ name, hash: await hasher.hash(pin), department: dep(u?.department) });
        else skipped.push(name);
      }
    }
    await tx(pool, async (c) => {
      await archive(c, me.name, 'import');
      await c.query('DELETE FROM ticket_images'); await c.query('DELETE FROM ticket_events'); await c.query('DELETE FROM tickets');
      // Disisipkan terbalik supaya urutan tampil sama dengan urutan di file backup.
      for (const t of [...tickets].reverse()) {
        await insertTicket(c, t);
        for (const cm of t.comments) await addEvent(c, t.code, cm.by, cm.text, cm.system, cm.at ? null : cm.time ?? null, cm.at);
        if (t.image) await c.query('INSERT INTO ticket_images (ticket_code, mime, data_b64) VALUES ($1, $2, $3)', [t.code, t.image.mime, t.image.b64]);
      }
      await restoreLinks(c);
      await bumpSequences(c, tickets.map((t) => t.code));
      await putSettings(c, settings);
      await assertIntegrations(c, settings);
      let sort = list.filter((a) => a.role === 'user').length;
      for (const u of newUsers) await c.query(`INSERT INTO accounts (name, role, pin_hash, sort, department) VALUES ($1, 'user', $2, $3, $4)`, [u.name, u.hash, sort++, u.department]);
      // Akun lama yang departemennya tidak ada di pengaturan hasil import → departemen pertama.
      await c.query('UPDATE accounts SET department = $1 WHERE role = $2 AND NOT (department = ANY($3))', [settings.departments[0], 'user', settings.departments]);
      await audit(c, me.name, 'data.import', { tickets: tickets.length, usersCreated: newUsers.map((u) => u.name), usersSkipped: skipped });
    });
    res.json({ ...(await state(pool, me)), notice: skipped.length ? `Backup diimpor. Akun tanpa PIN tidak dibuat: ${skipped.join(', ')}` : undefined });
  }));

  api.post('/admin/clear', wrap(async (req, res) => {
    const me = need(req, 'admin');
    await tx(pool, async (c) => {
      const n = await archive(c, me.name, 'clear');
      await c.query('DELETE FROM ticket_images'); await c.query('DELETE FROM ticket_events'); await c.query('DELETE FROM tickets');
      await audit(c, me.name, 'data.clear', { tickets: n });
    });
    res.json(await state(pool, me));
  }));

  api.post('/admin/sample', wrap(async (req, res) => {
    const me = need(req, 'admin');
    if (!env.allowSampleData) throw bad('Data contoh dinonaktifkan di server ini.', 403);
    const seed = sampleTickets(day(), (await getSettings(pool)).departments[0]);
    await tx(pool, async (c) => {
      await archive(c, me.name, 'sample');
      await c.query('DELETE FROM ticket_images'); await c.query('DELETE FROM ticket_events'); await c.query('DELETE FROM tickets');
      for (const t of [...seed].reverse()) await insertTicket(c, t);
      await bumpSequences(c, seed.map((t) => t.code));
      await audit(c, me.name, 'data.sample');
    });
    res.json(await state(pool, me));
  }));

  api.post('/admin/settings/default', wrap(async (req, res) => {
    const me = need(req, 'admin');
    // Departemen yang masih dipakai akun/tiket tetap dipertahankan supaya akses user tidak putus.
    const inUse = [...(await usage(pool)).department!, ...(await accounts(pool)).filter((a) => a.role === 'user').map((a) => a.department)];
    const departments = [...new Set([...DEFAULT_SETTINGS.departments, ...inUse.filter(Boolean)])];
    await tx(pool, async (c) => {
      const next = { ...DEFAULT_SETTINGS, departments };
      await assertIntegrations(c, next);
      await putSettings(c, next);
      await audit(c, me.name, 'settings.default');
    });
    res.json(await state(pool, me));
  }));

  api.use(() => { throw new HttpError(404, 'Tidak ditemukan.'); });
  // Harus sebelum /api: integrasi pakai API key, bukan cookie (tidak lewat cek CSRF/sesi).
  app.use('/api/integrations', integrationsRouter({ pool, env }));
  app.use('/api', api);

  /* ---------------- Frontend ---------------- */
  app.use(express.static(env.webDist, { index: 'index.html', setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    const e = err as { type?: string };
    if (e?.type === 'entity.too.large') return res.status(413).json({ error: 'Data terlalu besar.' });
    if (e?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format data tidak valid.' });
    console.error(err);
    res.status(500).json({ error: 'Terjadi kesalahan server.' });
  });
  return app;
}
