import { DEFAULT_SETTINGS, TICKET_ID, formatTicketId, maxNumber, normalizeSettings, type Settings, type Status } from '@pd/shared';
import type { Q } from './db.js';

export interface Account { id: number; name: string; role: 'admin' | 'user'; pin_hash: string; sort: number; department: string }
export interface TicketRow {
  code: string; project: string; title: string; type: string; requester: string; source: string; status: Status; department: string;
  priority: string; due: string | null; suggested_due: string | null; created: string; description: string;
  resolved_at: string | null; closed_at: string | null; verified_by: string | null; version: number;
}
export interface EventRow { id: number; ticket_code: string; actor: string; body: string; system: boolean; time_label: string | null; at: Date | string }

export interface TicketDto {
  id: string; project: string; title: string; type: string; requester: string; source: string; status: Status; department: string;
  priority: string; due: string; suggestedDue: string; created: string; description: string;
  resolvedAt: string | null; closedAt: string | null; verifiedBy: string | null; version: number; hasImage: boolean;
  comments: { by: string; text: string; system: boolean; at: string; time?: string }[];
}

export async function getSettings(q: Q): Promise<Settings> {
  const r = await q.query<{ data: unknown }>('SELECT data FROM app_settings WHERE id = 1');
  return normalizeSettings(r.rows[0]?.data ?? DEFAULT_SETTINGS);
}
export async function putSettings(q: Q, s: Settings) {
  await q.query(
    `INSERT INTO app_settings (id, data, updated_at) VALUES (1, $1::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [JSON.stringify(s)],
  );
}

export async function accounts(q: Q): Promise<Account[]> {
  const r = await q.query<Account>('SELECT id, name, role, pin_hash, sort, department FROM accounts ORDER BY role, sort, id');
  return r.rows;
}
export const adminOf = (list: Account[]) => list.find((a) => a.role === 'admin');

const COLS = 'code, project, title, type, requester, source, status, department, priority, due, suggested_due, created, description, resolved_at, closed_at, verified_by, version';

/** Tanpa department = semua tiket (admin). Dengan department = hanya tiket departemen itu (user). */
export async function ticketRows(q: Q, department?: string): Promise<TicketRow[]> {
  const r = department === undefined
    ? await q.query<TicketRow>(`SELECT ${COLS} FROM tickets ORDER BY seq DESC`)
    : await q.query<TicketRow>(`SELECT ${COLS} FROM tickets WHERE department = $1 ORDER BY seq DESC`, [department]);
  return r.rows;
}
export async function ticketRow(q: Q, code: string): Promise<TicketRow | undefined> {
  return (await q.query<TicketRow>(`SELECT ${COLS} FROM tickets WHERE code = $1`, [code])).rows[0];
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

export async function toDtos(q: Q, rows: TicketRow[]): Promise<TicketDto[]> {
  if (!rows.length) return [];
  const codes = rows.map((r) => r.code);
  const ev = (await q.query<EventRow>('SELECT id, ticket_code, actor, body, system, time_label, at FROM ticket_events WHERE ticket_code = ANY($1) ORDER BY id', [codes])).rows;
  // Hanya kolom kode (data gambar tidak ikut dibaca).
  const img = new Set((await q.query<{ ticket_code: string }>('SELECT ticket_code FROM ticket_images')).rows.map((r) => r.ticket_code));
  const byCode = new Map<string, TicketDto['comments']>();
  for (const e of ev) {
    const list = byCode.get(e.ticket_code) ?? [];
    list.push({ by: e.actor, text: e.body, system: e.system, at: iso(e.at), ...(e.time_label ? { time: e.time_label } : {}) });
    byCode.set(e.ticket_code, list);
  }
  return rows.map((r) => ({
    id: r.code, project: r.project, title: r.title, type: r.type, requester: r.requester, source: r.source, status: r.status, department: r.department,
    priority: r.priority, due: r.due ?? '', suggestedDue: r.suggested_due ?? '', created: r.created, description: r.description,
    resolvedAt: r.resolved_at, closedAt: r.closed_at, verifiedBy: r.verified_by, version: r.version, hasImage: img.has(r.code),
    comments: byCode.get(r.code) ?? [],
  }));
}

export async function addEvent(q: Q, code: string, actor: string, body: string, system: boolean, timeLabel: string | null = null, at?: string) {
  await q.query(
    'INSERT INTO ticket_events (ticket_code, actor, body, system, time_label, at) VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now()))',
    [code, actor, body, system, timeLabel, at ?? null],
  );
}

export interface NewTicket {
  code: string; project: string; title: string; type: string; requester: string; source: string; status: Status; priority: string;
  department: string; due: string | null; suggestedDue: string | null; created: string; description: string;
  resolvedAt?: string | null; closedAt?: string | null; verifiedBy?: string | null;
}
export async function insertTicket(q: Q, t: NewTicket) {
  await q.query(
    `INSERT INTO tickets (code, project, title, type, requester, source, status, priority, due, suggested_due, created, description, resolved_at, closed_at, verified_by, department)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [t.code, t.project, t.title, t.type, t.requester, t.source, t.status, t.priority, t.due, t.suggestedDue, t.created, t.description,
      t.resolvedAt ?? null, t.closedAt ?? null, t.verifiedBy ?? null, t.department],
  );
}

/** Nomor berikutnya: tidak pernah lebih kecil dari nomor yang pernah dipakai (termasuk tiket yang sudah dihapus). */
export async function nextCode(q: Q, prefix: string): Promise<string> {
  const ids = (await q.query<{ code: string }>('SELECT code FROM tickets WHERE code LIKE $1', [prefix + '-%'])).rows.map((r) => r.code);
  const r = await q.query<{ last: number }>(
    `INSERT INTO ticket_seq (prefix, last) VALUES ($1, $2)
     ON CONFLICT (prefix) DO UPDATE SET last = GREATEST(ticket_seq.last + 1, EXCLUDED.last) RETURNING last`,
    [prefix, maxNumber(prefix, ids) + 1],
  );
  return formatTicketId(prefix, r.rows[0]!.last);
}
/** Setelah import: pastikan urutan tidak mundur. */
export async function bumpSequences(q: Q, codes: string[]) {
  const max = new Map<string, number>();
  for (const c of codes) { const m = TICKET_ID.exec(c); if (m) max.set(m[1]!, Math.max(max.get(m[1]!) ?? 0, Number(m[2]))); }
  for (const [prefix, n] of max) {
    await q.query(
      `INSERT INTO ticket_seq (prefix, last) VALUES ($1, $2) ON CONFLICT (prefix) DO UPDATE SET last = GREATEST(ticket_seq.last, EXCLUDED.last)`,
      [prefix, n],
    );
  }
}

export async function usage(q: Q): Promise<Record<string, Set<string>>> {
  const out: Record<string, Set<string>> = {};
  for (const f of ['department', 'requester', 'project', 'priority', 'type', 'source']) {
    out[f] = new Set((await q.query<{ v: string }>(`SELECT DISTINCT ${f} AS v FROM tickets`)).rows.map((r) => r.v).filter(Boolean));
  }
  return out;
}

export async function images(q: Q): Promise<Map<string, string>> {
  const r = await q.query<{ ticket_code: string; mime: string; data_b64: string }>('SELECT ticket_code, mime, data_b64 FROM ticket_images');
  return new Map(r.rows.map((x) => [x.ticket_code, `data:${x.mime};base64,${x.data_b64}`]));
}

export async function audit(q: Q, actor: string, action: string, detail: unknown = null) {
  await q.query('INSERT INTO audit_log (actor, action, detail) VALUES ($1, $2, $3::jsonb)', [actor, action, JSON.stringify(detail)]);
}

/** Salinan penuh sebelum operasi destruktif. */
export async function archive(q: Q, actor: string, reason: string) {
  const rows = await ticketRows(q);
  const dtos = await toDtos(q, rows);
  const img = await images(q);
  const snapshot = { settings: await getSettings(q), tickets: dtos.map((t) => ({ ...t, image: img.get(t.id) })) };
  await q.query('INSERT INTO archives (actor, reason, snapshot) VALUES ($1, $2, $3::jsonb)', [actor, reason, JSON.stringify(snapshot)]);
  return rows.length;
}
