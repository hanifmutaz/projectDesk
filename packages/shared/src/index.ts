/**
 * Aturan domain ProjectDesk. Satu-satunya sumber kebenaran untuk server.
 * Frontend (apps/web) memakai salinan aturan yang sama untuk tampilan, tetapi
 * setiap perubahan data SELALU divalidasi ulang di sini oleh API.
 */

export const STATUSES = [
  'Submitted', 'Under Review', 'Backlog', 'In Progress', 'Testing',
  'Done', 'Closed', 'On Hold', 'Rejected', 'Reopened',
] as const;
export type Status = (typeof STATUSES)[number];

export const DEFAULT_LABELS: Record<Status, string> = {
  Submitted: 'Baru masuk', 'Under Review': 'Ditinjau', Backlog: 'Antrean', 'In Progress': 'Dikerjakan',
  Testing: 'Pengujian', Done: 'Selesai', Closed: 'Ditutup', 'On Hold': 'Ditunda', Rejected: 'Ditolak',
  Reopened: 'Dibuka kembali',
};

export const QUICK_KEYS = ['aktif', 'review', 'kerja', 'telat', 'selesai', 'semua'] as const;
export const TREND_DAYS = [7, 14, 30] as const;
export const CHART_KEYS = ['trend', 'status', 'priority', 'ontime', 'project'] as const;

export interface Project { name: string; code: string }
export interface Priority { name: string; days: number }
export interface Settings {
  appName: string;
  accent: string;
  defaultQuick: (typeof QUICK_KEYS)[number];
  trendDays: number;
  charts: Record<(typeof CHART_KEYS)[number], boolean>;
  projects: Project[];
  priorities: Priority[];
  types: string[];
  sources: string[];
  /** Section/departemen. User hanya melihat tiket departemennya sendiri. */
  departments: string[];
  labels: Record<Status, string>;
}

export const DEFAULT_SETTINGS: Settings = {
  appName: 'ProjectDesk',
  accent: '#003f97',
  defaultQuick: 'aktif',
  trendDays: 14,
  charts: { trend: true, status: true, priority: true, ontime: true, project: true },
  projects: [
    { name: 'Production Dashboard', code: 'PD' }, { name: 'Kanriban', code: 'KB' },
    { name: 'ConMas Integration', code: 'CM' }, { name: 'General', code: 'GN' },
  ],
  priorities: [{ name: 'Critical', days: 1 }, { name: 'High', days: 3 }, { name: 'Medium', days: 7 }, { name: 'Low', days: 14 }],
  types: ['Bug', 'Feature Request', 'Improvement', 'Task', 'Support'],
  sources: ['WhatsApp', 'Rapat', 'Obrolan langsung', 'Portal', 'Internal'],
  departments: ['Umum'],
  labels: { ...DEFAULT_LABELS },
};

export const LIMITS = { title: 120, description: 4000, comment: 4000, listName: 40, appName: 30, adminName: 40, label: 30, pinMin: 4, pinMax: 64, imageBytes: 1024 * 1024 };

export const isStatus = (s: unknown): s is Status => typeof s === 'string' && (STATUSES as readonly string[]).includes(s);
export const isDone = (s: Status) => s === 'Done' || s === 'Closed';
export const isInactive = (s: Status) => isDone(s) || s === 'Rejected';

/* ---------- Tanggal (string YYYY-MM-DD, bebas geser timezone) ---------- */
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_DATE.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export function today(tz: string, now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: tz });
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Format sama persis dengan fmt() di frontend. */
export function fmtDate(d: string | null | undefined): string {
  return d ? new Date(d + 'T12:00:00Z').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
}

/* ---------- Workflow ---------- */
/** null = transisi boleh. String = pesan penolakan (ditampilkan apa adanya ke user). */
export function transitionError(from: Status, to: Status): string | null {
  if (from === to) return null;
  if (to === 'Closed' && from !== 'Done') return 'Tiket harus Done sebelum Closed.';
  if (to === 'Done' && !['In Progress', 'Testing'].includes(from)) return 'Pindahkan ke Dikerjakan atau Pengujian sebelum Done.';
  if (from === 'Closed' && to !== 'Reopened') return 'Tiket Closed harus dibuka kembali terlebih dahulu.';
  return null;
}

export interface Lifecycle { resolvedAt: string | null; closedAt: string | null; verifiedBy: string | null }
/** Efek samping tanggal saat status berubah (resolved = selesai teknis, closed = diverifikasi). */
export function lifecycleAfter(prev: Lifecycle, to: Status, actor: string, day: string): Lifecycle {
  const next = { ...prev };
  if (to === 'Done') next.resolvedAt ||= day;
  if (to === 'Closed') { next.resolvedAt ||= day; next.closedAt ||= day; next.verifiedBy ||= actor; }
  if (to !== 'Closed') { next.closedAt = null; next.verifiedBy = null; }
  if (!isDone(to)) next.resolvedAt = null;
  return next;
}

/** SLA hanya saran. Target resmi (due) selalu ditetapkan admin. */
export function suggestedDue(settings: Settings, priority: string, day: string): string | null {
  const sla = settings.priorities.find((p) => p.name === priority)?.days;
  return sla ? addDays(day, sla) : null;
}

/* ---------- ID tiket ---------- */
export const TICKET_ID = /^([A-Z0-9]{1,5})-(\d{1,9})$/;
export function formatTicketId(prefix: string, n: number) { return `${prefix}-${String(n).padStart(3, '0')}`; }
export function maxNumber(prefix: string, ids: string[]): number {
  return ids.reduce((m, id) => { const r = TICKET_ID.exec(id); return r && r[1] === prefix ? Math.max(m, Number(r[2])) : m; }, 0);
}

/* ---------- Validasi pengaturan (mirror saveSettings() prototype) ---------- */
export type ListKind = 'departments' | 'users' | 'projects' | 'priorities' | 'types' | 'sources';
export type ListField = 'department' | 'requester' | 'project' | 'priority' | 'type' | 'source';
export const LIST_FIELD: Record<ListKind, ListField> = {
  departments: 'department', users: 'requester', projects: 'project', priorities: 'priority', types: 'type', sources: 'source',
};
/** x = kode/SLA/PIN, d = departemen (khusus baris user). */
export interface Row { old: string; name: string; x?: string; d?: string }
export interface SettingsInput {
  appName: string; adminName: string; adminPin: string; accent: string; defaultQuick: string; trendDays: number;
  charts: Record<string, boolean>; labels: Record<string, string>; lists: Record<ListKind, Row[]>;
}
export interface SettingsPlan {
  settings: Settings;
  adminName: string;
  adminPin: string | null;
  users: { old: string; name: string; pin: string | null; department: string }[];
  renames: Record<ListField, Map<string, string>>;
}
export interface CurrentState { settings: Settings; adminName: string; userNames: string[]; used: Record<string, Set<string>> }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function planSettings(input: SettingsInput, cur: CurrentState): SettingsPlan | string {
  if (!input || typeof input !== 'object' || !input.lists) return 'Data pengaturan tidak valid.';
  const appName = str(input.appName), adminName = str(input.adminName), adminPin = str(input.adminPin);
  if (!appName || appName.length > LIMITS.appName) return 'Nama aplikasi wajib diisi (maks. 30 karakter).';
  if (!adminName || adminName.length > LIMITS.adminName) return 'Nama admin wajib diisi (maks. 40 karakter).';
  if (adminPin && (adminPin.length < LIMITS.pinMin || adminPin.length > LIMITS.pinMax)) return 'PIN minimal 4 karakter.';
  if (!/^#[0-9a-f]{6}$/i.test(str(input.accent))) return 'Warna utama tidak valid.';
  if (!(QUICK_KEYS as readonly string[]).includes(str(input.defaultQuick))) return 'Filter awal tidak valid.';
  if (!(TREND_DAYS as readonly number[]).includes(Number(input.trendDays))) return 'Rentang grafik tidak valid.';

  const renames = { department: new Map(), requester: new Map(), project: new Map(), priority: new Map(), type: new Map(), source: new Map() } as SettingsPlan['renames'];
  const settings: Settings = JSON.parse(JSON.stringify(cur.settings));
  let users: SettingsPlan['users'] = [];
  const currentNames: Record<ListKind, string[]> = {
    departments: cur.settings.departments, users: cur.userNames, projects: cur.settings.projects.map((p) => p.name), priorities: cur.settings.priorities.map((p) => p.name),
    types: cur.settings.types, sources: cur.settings.sources,
  };
  // Departemen diproses lebih dulu supaya pilihan departemen di baris user bisa divalidasi.
  for (const kind of ['departments', 'users', 'projects', 'priorities', 'types', 'sources'] as ListKind[]) {
    const raw = input.lists[kind];
    if (!Array.isArray(raw)) return 'Data pengaturan tidak valid.';
    const rows = raw.map((r) => ({ old: str(r?.old), name: str(r?.name), x: str(r?.x), d: str(r?.d) }));
    const names = rows.map((r) => r.name.toLowerCase());
    if (!rows.length || names.includes('') || new Set(names).size !== names.length) return 'Daftar tidak boleh kosong atau bernama kembar.';
    if (rows.some((r) => r.name.length > LIMITS.listName)) return 'Nama maksimal 40 karakter.';
    const olds = rows.map((r) => r.old);
    if (rows.some((r) => r.old && !currentNames[kind].includes(r.old)) || new Set(olds.filter(Boolean)).size !== olds.filter(Boolean).length)
      return 'Pengaturan sudah berubah di tempat lain. Muat ulang halaman.';
    const field = LIST_FIELD[kind];
    const removed = currentNames[kind].find((n) => !olds.includes(n) && cur.used[field]?.has(n));
    if (removed !== undefined) return `"${removed}" masih dipakai tiket, tidak bisa dihapus.`;
    for (const r of rows) if (r.old && r.old !== r.name) renames[field].set(r.old, r.name);

    if (kind === 'users') {
      if (rows.some((r) => (!r.old && r.x.length < LIMITS.pinMin) || (r.x && (r.x.length < LIMITS.pinMin || r.x.length > LIMITS.pinMax))))
        return 'PIN minimal 4 karakter.';
      if (names.includes(adminName.toLowerCase())) return 'Nama user tidak boleh sama dengan admin.';
      // Pilihan departemen bisa masih nama lama bila departemen diganti nama di penyimpanan yang sama.
      const dep = (d: string) => renames.department.get(d) ?? d;
      if (rows.some((r) => !settings.departments.includes(dep(r.d)))) return 'Pilih departemen untuk setiap user.';
      users = rows.map((r) => ({ old: r.old, name: r.name, pin: r.x || null, department: dep(r.d) }));
    } else if (kind === 'projects') {
      const codes = rows.map((r) => r.x.toUpperCase());
      if (codes.some((c) => !/^[A-Z0-9]{1,5}$/.test(c)) || new Set(codes).size !== codes.length) return 'Kode proyek harus unik, 1–5 huruf/angka.';
      settings.projects = rows.map((r, i) => ({ name: r.name, code: codes[i]! }));
    } else if (kind === 'priorities') {
      settings.priorities = rows.map((r) => ({ name: r.name, days: Math.min(365, Math.max(0, parseInt(r.x, 10) || 0)) }));
    } else settings[kind] = rows.map((r) => r.name);
  }
  settings.appName = appName;
  settings.accent = str(input.accent).toLowerCase();
  settings.defaultQuick = str(input.defaultQuick) as Settings['defaultQuick'];
  settings.trendDays = Number(input.trendDays);
  for (const k of CHART_KEYS) settings.charts[k] = Boolean(input.charts?.[k]);
  for (const k of STATUSES) {
    const v = str(input.labels?.[k]);
    settings.labels[k] = v ? v.slice(0, LIMITS.label) : DEFAULT_LABELS[k];
  }
  return { settings, adminName, adminPin: adminPin || null, users, renames };
}

/** Normalisasi settings dari DB/backup; field yang hilang diisi default. */
export function normalizeSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const d = DEFAULT_SETTINGS;
  const arr = <T>(v: unknown, ok: (x: any) => boolean, fb: T[]): T[] => {
    const good = Array.isArray(v) ? v.filter(ok) : [];
    return good.length ? (good as T[]) : JSON.parse(JSON.stringify(fb));
  };
  return {
    appName: typeof s.appName === 'string' && s.appName.trim() ? s.appName.trim().slice(0, LIMITS.appName) : d.appName,
    accent: typeof s.accent === 'string' && /^#[0-9a-f]{6}$/i.test(s.accent) ? s.accent : d.accent,
    defaultQuick: (QUICK_KEYS as readonly string[]).includes(s.defaultQuick as string) ? s.defaultQuick! : d.defaultQuick,
    trendDays: (TREND_DAYS as readonly number[]).includes(Number(s.trendDays)) ? Number(s.trendDays) : d.trendDays,
    charts: Object.fromEntries(CHART_KEYS.map((k) => [k, typeof s.charts?.[k] === 'boolean' ? s.charts[k] : d.charts[k]])) as Settings['charts'],
    projects: arr(s.projects, (p) => typeof p?.name === 'string' && /^[A-Z0-9]{1,5}$/.test(p?.code), d.projects),
    priorities: arr(s.priorities, (p) => typeof p?.name === 'string' && Number.isInteger(p?.days) && p.days >= 0, d.priorities),
    types: arr(s.types, (x) => typeof x === 'string' && x.trim() !== '', d.types),
    sources: arr(s.sources, (x) => typeof x === 'string' && x.trim() !== '', d.sources),
    departments: arr(s.departments, (x) => typeof x === 'string' && x.trim() !== '', d.departments),
    labels: Object.fromEntries(STATUSES.map((k) => [k, typeof s.labels?.[k] === 'string' && s.labels[k].trim() ? s.labels[k] : DEFAULT_LABELS[k]])) as Settings['labels'],
  };
}
