import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, addDays, fmtDate, formatTicketId, isIsoDate, lifecycleAfter, maxNumber, planSettings, suggestedDue, transitionError } from '../src/index.js';

describe('workflow', () => {
  it('blocks shortcuts to Done / Closed', () => {
    expect(transitionError('Submitted', 'Done')).toMatch(/Dikerjakan/);
    expect(transitionError('In Progress', 'Closed')).toMatch(/Done sebelum Closed/);
    expect(transitionError('Closed', 'In Progress')).toMatch(/dibuka kembali/);
    expect(transitionError('Testing', 'Done')).toBeNull();
    expect(transitionError('Done', 'Closed')).toBeNull();
    expect(transitionError('Closed', 'Reopened')).toBeNull();
    expect(transitionError('Submitted', 'Rejected')).toBeNull();
  });
  it('separates resolved and closed dates', () => {
    const base = { resolvedAt: null, closedAt: null, verifiedBy: null };
    const done = lifecycleAfter(base, 'Done', 'Hanif', '2026-12-30');
    expect(done).toEqual({ resolvedAt: '2026-12-30', closedAt: null, verifiedBy: null });
    const closed = lifecycleAfter(done, 'Closed', 'Andi', '2026-12-31');
    expect(closed).toEqual({ resolvedAt: '2026-12-30', closedAt: '2026-12-31', verifiedBy: 'Andi' });
    expect(lifecycleAfter(closed, 'Reopened', 'Andi', '2027-01-02')).toEqual(base);
  });
});

describe('dates & ids', () => {
  it('handles month/year rollover', () => expect(addDays('2026-12-30', 3)).toBe('2027-01-02'));
  it('validates real dates', () => { expect(isIsoDate('2026-02-30')).toBe(false); expect(isIsoDate('2026-02-28')).toBe(true); });
  it('formats like the frontend', () => expect(fmtDate('2027-01-05')).toBe('5 Jan 2027'));
  it('suggests due from SLA only', () => {
    expect(suggestedDue(DEFAULT_SETTINGS, 'High', '2026-12-30')).toBe('2027-01-02');
    expect(suggestedDue(DEFAULT_SETTINGS, '', '2026-12-30')).toBeNull();
  });
  it('builds ids', () => { expect(formatTicketId('PD', 7)).toBe('PD-007'); expect(maxNumber('PD', ['PD-019', 'PD-1000', 'KB-5000'])).toBe(1000); });
});

describe('planSettings', () => {
  const lists = () => ({
    departments: [{ old: 'Umum', name: 'Umum' }],
    users: [{ old: 'Andi', name: 'Andi', x: '', d: 'Umum' }],
    projects: DEFAULT_SETTINGS.projects.map((p) => ({ old: p.name, name: p.name, x: p.code })),
    priorities: DEFAULT_SETTINGS.priorities.map((p) => ({ old: p.name, name: p.name, x: String(p.days) })),
    types: DEFAULT_SETTINGS.types.map((x) => ({ old: x, name: x })),
    sources: DEFAULT_SETTINGS.sources.map((x) => ({ old: x, name: x })),
  });
  const input = (l = lists()) => ({ appName: 'ProjectDesk', adminName: 'Hanif Mutaz', adminPin: '', accent: '#003f97', defaultQuick: 'aktif', trendDays: 14, charts: {}, labels: {}, lists: l });
  const cur = () => ({ settings: DEFAULT_SETTINGS, adminName: 'Hanif Mutaz', userNames: ['Andi'], used: { project: new Set(['Kanriban']), requester: new Set(['Andi']) } });
  it('accepts unchanged settings', () => expect(typeof planSettings(input(), cur())).toBe('object'));
  it('refuses removing an in-use project', () => {
    const l = lists(); l.projects = l.projects.filter((p) => p.name !== 'Kanriban');
    expect(planSettings(input(l), cur())).toBe('"Kanriban" masih dipakai tiket, tidak bisa dihapus.');
  });
  it('tracks renames', () => {
    const l = lists(); l.projects[1]!.name = 'Kanriban v2';
    const plan = planSettings(input(l), cur());
    expect(typeof plan === 'object' && plan.renames.project.get('Kanriban')).toBe('Kanriban v2');
  });
  it('requires PIN for new users', () => {
    const l = lists(); l.users.push({ old: '', name: 'Budi', x: '', d: 'Umum' });
    expect(planSettings(input(l), cur())).toBe('PIN minimal 4 karakter.');
  });
  it('user department must exist; renamed department follows', () => {
    const l = lists(); l.users[0]!.d = 'Tidak ada';
    expect(planSettings(input(l), cur())).toBe('Pilih departemen untuk setiap user.');
    const m = lists(); m.departments[0]!.name = 'Production'; m.departments.push({ old: '', name: 'Maintenance' });
    const plan = planSettings(input(m), cur());
    expect(typeof plan === 'object' && plan.users[0]!.department).toBe('Production');
    expect(typeof plan === 'object' && plan.settings.departments).toEqual(['Production', 'Maintenance']);
  });
  it('refuses removing a department still used by tickets', () => {
    const l = lists(); l.departments = [{ old: '', name: 'Baru' }]; l.users[0]!.d = 'Baru';
    expect(planSettings(input(l), { ...cur(), used: { ...cur().used, department: new Set(['Umum']) } })).toBe('"Umum" masih dipakai tiket, tidak bisa dihapus.');
  });
});
