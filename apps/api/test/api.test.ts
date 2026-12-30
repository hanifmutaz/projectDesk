import { beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { addDays, today } from '@pd/shared';
import { createApp } from '../src/app.js';
import { bootCheck } from '../src/boot.js';
import { memPool, migrationSql } from '../src/devtools/memdb.js';
import { readEnv } from '../src/env.js';
import { bumpSequences, insertTicket } from '../src/repo.js';
import { sampleTickets } from '../src/sample.js';
import type { Hasher } from '../src/security.js';

const fake: Hasher = { hash: async (p) => 'h:' + p, verify: async (h, p) => h === 'h:' + p };
const H = { 'X-ProjectDesk': '1' };
const TZ = 'Asia/Jakarta';
let app: ReturnType<typeof createApp>;

// Default: pg-mem. Untuk menguji PostgreSQL asli: TEST_DATABASE_URL=postgres://... npm run test
// (skema public DIHAPUS setiap test — pakai database khusus test!)
const TEST_DB = process.env.TEST_DATABASE_URL;
const realPool = TEST_DB ? new pg.Pool({ connectionString: TEST_DB }) : null;
async function freshPool() {
  if (!realPool) return memPool();
  await realPool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  for (const sql of migrationSql()) await realPool.query(sql);
  return realPool;
}

beforeEach(async () => {
  const pool = await freshPool();
  for (const [n, r, p] of [['Hanif Mutaz', 'admin', '1234'], ['Andi', 'user', '1111'], ['Budi', 'user', '2222'], ['Siti', 'user', '3333']])
    await pool.query('INSERT INTO accounts (name, role, pin_hash, department) VALUES ($1, $2, $3, $4)', [n, r, 'h:' + p, r === 'user' ? 'Umum' : '']);
  await bootCheck(pool);
  const seed = sampleTickets(today(TZ));
  for (const t of [...seed].reverse()) await insertTicket(pool, t);
  await bumpSequences(pool, seed.map((t) => t.code));
  app = createApp({ pool, env: { ...readEnv({}), tz: TZ, allowSampleData: false }, hasher: fake });
});

async function as(name: string, pin: string) {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/login').set(H).send({ name, pin });
  expect(r.status).toBe(200);
  return agent;
}
const admin = () => as('Hanif Mutaz', '1234');
const ticket = (body: any, id: string) => body.tickets.find((t: any) => t.id === id);

describe('auth', () => {
  it('state without session exposes no tickets, no account names, no PINs', async () => {
    const r = await request(app).get('/api/state');
    expect(r.body.session).toBeNull();
    expect(r.body.tickets).toEqual([]);
    expect(r.body.cfg.users).toEqual([]);
    expect(r.body.cfg.adminName).toBe('');
    expect(JSON.stringify(r.body)).not.toMatch(/pin|h:1|Andi|Hanif/i);
  });
  it('login by typed name, case-insensitive', async () => {
    const r = await request(app).post('/api/auth/login').set(H).send({ name: '  hanif mutaz ', pin: '1234' });
    expect(r.body.session).toEqual({ role: 'admin', name: 'Hanif Mutaz', department: '' });
    const u = await request(app).post('/api/auth/login').set(H).send({ name: 'ANDI', pin: '1111' });
    expect(u.body.session).toEqual({ role: 'user', name: 'Andi', department: 'Umum' });
  });
  it('same message for unknown name and wrong PIN', async () => {
    const a = await request(app).post('/api/auth/login').set(H).send({ name: 'Tidakada', pin: '1111' });
    const b = await request(app).post('/api/auth/login').set(H).send({ name: 'Andi', pin: '0000' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error).toBe(b.body.error);
  });
  it('rate-limits repeated failures', async () => {
    for (let i = 0; i < 5; i++) expect((await request(app).post('/api/auth/login').set(H).send({ name: 'Andi', pin: '0000' })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').set(H).send({ name: 'andi', pin: '1111' })).status).toBe(429);
  });
  it('sets an httpOnly strict cookie', async () => {
    const r = await request(app).post('/api/auth/login').set(H).send({ name: 'Hanif Mutaz', pin: '1234' });
    expect(r.headers['set-cookie']![0]).toMatch(/HttpOnly/);
    expect(r.headers['set-cookie']![0]).toMatch(/SameSite=Strict/);
  });
  it('requires CSRF header for mutations', async () => {
    const a = await admin();
    expect((await a.post('/api/admin/clear').send({})).status).toBe(403);
  });
  it('logout invalidates the session', async () => {
    const a = await admin();
    await a.post('/api/auth/logout').set(H).send({});
    expect((await a.get('/api/state')).body.session).toBeNull();
    expect((await a.post('/api/tickets').set(H).send({})).status).toBe(401);
  });
});

describe('tickets', () => {
  it('users see all tickets of their department (and only that department)', async () => {
    const u = await as('Andi', '1111');
    const r = await u.get('/api/state');
    expect(r.body.tickets.length).toBe(9);
    expect(r.body.tickets.every((t: any) => t.department === 'Umum')).toBe(true);
    expect((await u.post('/api/tickets/KB-008/comments').set(H).send({ text: 'x' })).status).toBe(200);
  });
  it('user portal ignores priority/due/requester/source', async () => {
    const u = await as('Andi', '1111');
    const r = await u.post('/api/tickets').set(H).send({ project: 'Production Dashboard', type: 'Bug', title: 'A', description: 'B', priority: 'Critical', due: '2030-01-01', requester: 'Siti', source: 'WhatsApp' });
    expect(r.status).toBe(201);
    expect(r.body.created).toBe('PD-025');
    expect(ticket(r.body, 'PD-025')).toMatchObject({ requester: 'Andi', source: 'Portal', priority: '', due: '', status: 'Submitted', department: 'Umum' });
    expect(ticket(r.body, 'PD-025').comments[0]).toMatchObject({ text: 'Tiket dibuat', system: true, by: 'Andi' });
  });
  it('admin create: SLA is only a suggestion, due must not be in the past', async () => {
    const a = await admin();
    const base = { project: 'Kanriban', type: 'Task', title: 'T', description: 'D', requester: 'Budi', source: 'Rapat', priority: 'High', due: '' };
    const r = await a.post('/api/tickets').set(H).send(base);
    const t = ticket(r.body, r.body.created);
    expect(t.due).toBe('');
    expect(t.suggestedDue).toBe(addDays(today(TZ), 3));
    expect((await a.post('/api/tickets').set(H).send({ ...base, due: addDays(today(TZ), -1) })).status).toBe(422);
    expect((await a.post('/api/tickets').set(H).send({ ...base, requester: 'Hacker' })).status).toBe(422);
  });
  it('users cannot change status/priority/due', async () => {
    const u = await as('Andi', '1111');
    expect((await u.patch('/api/tickets/PD-024').set(H).send({ version: 1, status: 'Backlog' })).status).toBe(403);
  });
  it('enforces workflow and logs changes', async () => {
    const a = await admin();
    const bad = await a.patch('/api/tickets/PD-024').set(H).send({ version: 1, status: 'Done' });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toMatch(/Dikerjakan atau Pengujian/);
    const ok = await a.patch('/api/tickets/PD-024').set(H).send({ version: 1, status: 'In Progress', priority: 'High', due: '2027-01-05' });
    const t = ticket(ok.body, 'PD-024');
    expect(t).toMatchObject({ status: 'In Progress', priority: 'High', due: '2027-01-05', version: 2 });
    expect(t.comments.map((c: any) => c.text)).toEqual(['Status: Baru masuk → Dikerjakan', 'Prioritas: High', 'Target: 5 Jan 2027']);
  });
  it('detects concurrent edits (409 with fresh state)', async () => {
    const a = await admin();
    await a.patch('/api/tickets/PD-024').set(H).send({ version: 1, status: 'Under Review' });
    const r = await a.patch('/api/tickets/PD-024').set(H).send({ version: 1, status: 'Backlog' });
    expect(r.status).toBe(409);
    expect(ticket(r.body.state, 'PD-024').status).toBe('Under Review');
  });
  it('Done → user confirms → Closed with verifier', async () => {
    const a = await admin();
    await a.patch('/api/tickets/PD-019').set(H).send({ version: 1, status: 'Done' });
    const u = await as('Andi', '1111');
    expect((await u.post('/api/tickets/PD-024/confirm').set(H).send({ status: 'Closed' })).status).toBe(409);
    await a.patch('/api/tickets/PD-021').set(H).send({ version: 1, status: 'Done' });
    const other = await u.post('/api/tickets/PD-021/confirm').set(H).send({ status: 'Closed' });
    expect(other.status).toBe(403); // PD-021 milik Siti: rekan satu departemen bisa lihat, tapi tidak bisa menutup
    const r = await u.post('/api/tickets/PD-019/confirm').set(H).send({ status: 'Closed' });
    const t = ticket(r.body, 'PD-019');
    expect(t).toMatchObject({ status: 'Closed', verifiedBy: 'Andi', closedAt: today(TZ), resolvedAt: today(TZ) });
    expect((await a.patch('/api/tickets/PD-019').set(H).send({ version: t.version, status: 'In Progress' })).body.error).toMatch(/dibuka kembali/);
  });
  it('validates image content, not just the header', async () => {
    const u = await as('Andi', '1111');
    const base = { project: 'General', type: 'Bug', title: 'img', description: 'd' };
    const fakePng = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
    expect((await u.post('/api/tickets').set(H).send({ ...base, image: fakePng })).status).toBe(422);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const r = await u.post('/api/tickets').set(H).send({ ...base, image: 'data:image/png;base64,' + png.toString('base64') });
    expect(r.status).toBe(201);
    expect(ticket(r.body, r.body.created).hasImage).toBe(true);
    const img = await u.get(`/api/tickets/${r.body.created}/image`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
  });
});

describe('departments', () => {
  const H2 = H;
  async function setup() {
    const a = await admin();
    const s = (await a.get('/api/state')).body;
    const lists: any = {
      departments: [{ old: 'Umum', name: 'Production' }, { old: '', name: 'Maintenance' }],
      users: s.cfg.users.map((u: any) => ({ old: u.name, name: u.name, x: '', d: u.name === 'Budi' ? 'Maintenance' : 'Umum' })),
      projects: s.cfg.projects.map((p: any) => ({ old: p.name, name: p.name, x: p.code })),
      priorities: s.cfg.priorities.map((p: any) => ({ old: p.name, name: p.name, x: String(p.days) })),
      types: s.cfg.types.map((x: string) => ({ old: x, name: x })),
      sources: s.cfg.sources.map((x: string) => ({ old: x, name: x })),
    };
    const r = await a.put('/api/settings').set(H2).send({ appName: s.cfg.appName, adminName: s.cfg.adminName, adminPin: '', accent: s.cfg.accent, defaultQuick: 'aktif', trendDays: 14, charts: s.cfg.charts, labels: s.cfg.labels, lists });
    expect(r.status).toBe(200);
    return { a, r };
  }
  it('rename propagates to tickets and accounts; new department isolates users', async () => {
    const { a, r } = await setup();
    expect(r.body.cfg.departments).toEqual(['Production', 'Maintenance']);
    expect(r.body.tickets.every((t: any) => t.department === 'Production')).toBe(true);
    expect(r.body.cfg.users.find((u: any) => u.name === 'Andi').department).toBe('Production');
    // Admin catat tiket untuk Budi → otomatis departemen Budi (abaikan pilihan form)
    const t = await a.post('/api/tickets').set(H).send({ project: 'Kanriban', type: 'Bug', title: 'Mesin', description: 'x', requester: 'Budi', source: 'Rapat', department: 'Production' });
    expect(ticket(t.body, t.body.created).department).toBe('Maintenance');
    const budi = await as('Budi', '2222');
    const bs = (await budi.get('/api/state')).body;
    expect(bs.session.department).toBe('Maintenance');
    expect(bs.tickets.map((x: any) => x.id)).toEqual([t.body.created]);
    expect((await budi.get('/api/tickets/PD-024/image')).status).toBe(404);
    expect((await budi.post('/api/tickets/PD-024/comments').set(H).send({ text: 'x' })).status).toBe(404);
    const andi = await as('Andi', '1111');
    expect((await andi.get('/api/state')).body.tickets.some((x: any) => x.id === t.body.created)).toBe(false);
    // Tiket buatan user Maintenance masuk Maintenance
    const own = await budi.post('/api/tickets').set(H).send({ project: 'General', type: 'Bug', title: 'B', description: 'B' });
    expect(ticket(own.body, own.body.created).department).toBe('Maintenance');
  });
  it('admin as requester must pick a valid department', async () => {
    const { a } = await setup();
    const base = { project: 'General', type: 'Task', title: 'x', description: 'y', requester: 'Hanif Mutaz', source: 'Internal' };
    expect((await a.post('/api/tickets').set(H).send({ ...base, department: 'Tidak ada' })).status).toBe(422);
    const ok = await a.post('/api/tickets').set(H).send({ ...base, department: 'Maintenance' });
    expect(ticket(ok.body, ok.body.created).department).toBe('Maintenance');
  });
  it('prototype backups without department go to the first department', async () => {
    const { a } = await setup();
    const exp = (await a.get('/api/admin/export')).body;
    const tickets = exp.tickets.map(({ department: _d, ...t }: any) => t);
    const r = await a.post('/api/admin/import').set(H).send({ cfg: exp.cfg, tickets });
    expect(r.body.tickets.every((t: any) => t.department === 'Production')).toBe(true);
  });
});

describe('settings & data', () => {
  const body = (s: any, patch: (l: any) => void = () => {}) => {
    const lists: any = {
      departments: s.cfg.departments.map((x: string) => ({ old: x, name: x })),
      users: s.cfg.users.map((u: any) => ({ old: u.name, name: u.name, x: '', d: u.department })),
      projects: s.cfg.projects.map((p: any) => ({ old: p.name, name: p.name, x: p.code })),
      priorities: s.cfg.priorities.map((p: any) => ({ old: p.name, name: p.name, x: String(p.days) })),
      types: s.cfg.types.map((x: string) => ({ old: x, name: x })),
      sources: s.cfg.sources.map((x: string) => ({ old: x, name: x })),
    };
    patch(lists);
    return { appName: s.cfg.appName, adminName: s.cfg.adminName, adminPin: '', accent: s.cfg.accent, defaultQuick: 'aktif', trendDays: 14, charts: s.cfg.charts, labels: s.cfg.labels, lists };
  };
  it('renames propagate to tickets and accounts; in-use values cannot be removed', async () => {
    const a = await admin();
    const s = (await a.get('/api/state')).body;
    const removed = await a.put('/api/settings').set(H).send(body(s, (l) => { l.projects = l.projects.filter((p: any) => p.name !== 'Kanriban'); }));
    expect(removed.body.error).toBe('"Kanriban" masih dipakai tiket, tidak bisa dihapus.');
    const r = await a.put('/api/settings').set(H).send(body(s, (l) => { l.projects[1].name = 'Kanriban v2'; l.users[0].name = 'Andi P'; l.users.push({ old: '', name: 'Rudi', x: '5555', d: 'Umum' }); }));
    expect(r.status).toBe(200);
    expect(ticket(r.body, 'KB-008').project).toBe('Kanriban v2');
    expect(ticket(r.body, 'PD-024').requester).toBe('Andi P');
    expect(r.body.cfg.users.map((u: any) => u.name)).toEqual(['Andi P', 'Budi', 'Siti', 'Rudi']);
    await as('Andi P', '1111');
    await as('rudi', '5555');
  });
  it('changing a user PIN logs that user out', async () => {
    const u = await as('Budi', '2222');
    const a = await admin();
    const s = (await a.get('/api/state')).body;
    await a.put('/api/settings').set(H).send(body(s, (l) => { l.users[1].x = '9999'; }));
    expect((await u.get('/api/state')).body.session).toBeNull();
    await as('Budi', '9999');
  });
  it('ticket numbers are never reused after clear', async () => {
    const a = await admin();
    await a.post('/api/tickets').set(H).send({ project: 'Production Dashboard', type: 'Bug', title: 'x', description: 'y', requester: 'Andi', source: 'Portal' });
    await a.post('/api/admin/clear').set(H).send({});
    const r = await a.post('/api/tickets').set(H).send({ project: 'Production Dashboard', type: 'Bug', title: 'x', description: 'y', requester: 'Andi', source: 'Portal' });
    expect(r.body.created).toBe('PD-026');
  });
  it('export → import roundtrip (also accepts prototype backups)', async () => {
    const a = await admin();
    const exp = (await a.get('/api/admin/export')).body;
    expect(exp.tickets.length).toBe(9);
    expect(JSON.stringify(exp)).not.toMatch(/pin/i);
    const proto = { cfg: { ...exp.cfg, users: [{ name: 'Andi', pin: '1111' }, { name: 'Baru', pin: '7777' }, { name: 'TanpaPin' }] },
      tickets: [{ id: 'PD-100', project: 'Production Dashboard', title: 'Dari prototype', type: 'Bug', requester: 'Baru', source: 'Portal', status: 'Done', priority: '', due: '', created: '2026-12-01', description: 'x', closedAt: '2026-12-02', comments: [{ by: 'Hanif Mutaz', time: '1 Des 2026, 10.00', text: 'Status: A → B', system: true }] }] };
    const r = await a.post('/api/admin/import').set(H).send(proto);
    expect(r.status).toBe(200);
    expect(r.body.notice).toMatch(/TanpaPin/);
    expect(ticket(r.body, 'PD-100')).toMatchObject({ resolvedAt: '2026-12-02', closedAt: null, comments: [{ time: '1 Des 2026, 10.00' }] });
    await as('Baru', '7777');
    const next = await a.post('/api/tickets').set(H).send({ project: 'Production Dashboard', type: 'Bug', title: 'x', description: 'y', requester: 'Andi', source: 'Portal' });
    expect(next.body.created).toBe('PD-101');
    expect((await a.post('/api/admin/import').set(H).send({ cfg: {}, tickets: [{ id: 'bad' }] })).status).toBe(422);
  });
  it('sample data is disabled unless ALLOW_SAMPLE_DATA', async () => {
    const a = await admin();
    expect((await a.post('/api/admin/sample').set(H).send({})).status).toBe(403);
  });
  it('serves the frontend with security headers', async () => {
    const r = await request(app).get('/');
    expect(r.status).toBe(200);
    expect(r.text).toContain('<script src="app.js?v=');
    expect(r.text).toContain('<script src="theme.js?v=');
    expect(r.headers['content-security-policy']).toContain("script-src 'self'");
  });
});

describe('integrations', () => {
  const key = 'pdk_' + 'a'.repeat(43);
  const auth = { Authorization: `Bearer ${key}` };
  let pool: any;
  beforeEach(async () => {
    pool = await freshPool();
    await pool.query('INSERT INTO accounts (name, role, pin_hash, department) VALUES ($1, $2, $3, $4)', ['Hanif Mutaz', 'admin', 'h:1234', '']);
    await bootCheck(pool);
    const { createHash } = await import('node:crypto');
    const s = (await pool.query('SELECT data FROM app_settings WHERE id = 1')).rows[0].data;
    await pool.query('INSERT INTO integrations (name, key_hash, project_code, department) VALUES ($1, $2, $3, $4)',
      ['PM', createHash('sha256').update(key).digest('hex'), s.projects[0].code, s.departments[0]]);
    app = createApp({ pool, env: { ...readEnv({}), tz: TZ, allowSampleData: false }, hasher: fake });
  });
  const create = () => request(app).post('/api/integrations/tickets').set(auth)
    .send({ user: { id: 7, name: 'Operator' }, title: 'Judul', description: 'Isi' });

  it('rejects requests without a valid key', async () => {
    expect((await request(app).get('/api/integrations/tickets?userId=7')).status).toBe(401);
  });
  it('only shows a ticket to the user who created it', async () => {
    const id = (await create()).body.ticket.id;
    expect((await request(app).get(`/api/integrations/tickets/${id}?userId=7`).set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/integrations/tickets/${id}?userId=8`).set(auth)).status).toBe(404);
  });
  it('keeps the integration origin after a backup import', async () => {
    const id = (await create()).body.ticket.id;
    const a = await admin();
    const exp = (await a.get('/api/admin/export')).body;
    const r = await a.post('/api/admin/import').set(H).send({ cfg: exp.cfg, tickets: exp.tickets });
    expect(r.status).toBe(200);
    expect((await request(app).get(`/api/integrations/tickets/${id}?userId=7`).set(auth)).status).toBe(200);
  });
});
