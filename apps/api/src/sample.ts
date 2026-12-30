import { addDays, type Status } from '@pd/shared';
import type { NewTicket } from './repo.js';

/** Data contoh — identik dengan seed di prototype (tanggal relatif terhadap hari ini). */
export function sampleTickets(today: string, department = 'Umum'): NewTicket[] {
  const day = (n = 0) => addDays(today, n);
  const mk = (code: string, project: string, title: string, type: string, requester: string, source: string, status: Status, priority: string, due: string, created: string, description: string): NewTicket =>
    ({ code, project, title, type, requester, source, status, priority, due: due || null, suggestedDue: null, created, description, department });
  const seed = [
    mk('PD-024', 'Production Dashboard', 'Grafik shift 2 tidak tampil', 'Bug', 'Andi', 'WhatsApp', 'Submitted', '', '', day(), 'Grafik production tidak menampilkan data ketika filter shift 2 dipilih.'),
    mk('KB-008', 'Kanriban', 'Periksa ketidaksesuaian PO dan CL', 'Bug', 'Budi', 'Portal', 'Under Review', 'High', '', day(-1), 'Nomor PO, CL, dan quantity terlihat tidak sesuai setelah impor.'),
    mk('PD-021', 'Production Dashboard', 'Tambahkan fitur ekspor Excel', 'Feature Request', 'Siti', 'Rapat', 'In Progress', 'Medium', day(6), day(-3), 'Tambahkan ekspor data produksi dalam format Excel.'),
    mk('PD-019', 'Production Dashboard', 'Filter tanggal tidak tersimpan', 'Bug', 'Andi', 'Portal', 'In Progress', 'High', day(-2), day(-4), 'Pilihan tanggal kembali ke nilai awal ketika halaman diperbarui.'),
    mk('CM-003', 'ConMas Integration', 'Riwayat data stoppage time', 'Improvement', 'Hanif', 'Internal', 'Backlog', 'Medium', '', day(-6), 'Membuat tampilan riwayat stoppage time lintas shift.'),
    mk('PD-018', 'Production Dashboard', 'Perbaikan tampilan mobile', 'Improvement', 'Andi', 'Portal', 'Done', 'Low', '', day(-9), 'Optimasi tampilan tabel pada layar kecil.'),
  ];
  Object.assign(seed.find((t) => t.code === 'PD-018')!, { due: day(-3), closedAt: day(-2), resolvedAt: day(-2) });
  for (const [code, p, title, c, d] of [['GN-001', 'General', 'Reset akses akun operator', -12, -11], ['KB-007', 'Kanriban', 'Label kanban salah cetak', -11, -7], ['CM-002', 'ConMas Integration', 'Sinkronisasi form terlambat', -8, -5]] as const) {
    seed.push({ ...mk(code, p, title, 'Support', 'Siti', 'Internal', 'Closed', 'Medium', day(d + 1), day(c), title + '.'), closedAt: day(d), resolvedAt: day(d) });
  }
  return seed;
}
