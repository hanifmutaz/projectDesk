# ProjectDesk — Hybrid Ticketing (production)

Versi production dari prototype `ProjectDesk_prototype.html` (baseline: versi *logic fixed*).
**Mode terang 1:1 dengan prototype** — dibuktikan dengan uji piksel (`scripts/e2e/style_parity.py`):
13 dari 15 layar identik 0,000%. Perbedaan yang disengaja:
- **Login**: kolom *Akun* diketik (bukan dropdown). Nama tidak peka huruf besar/kecil.
- **Pengaturan**: kolom PIN tidak menampilkan PIN asli (PIN disimpan ter-hash, kosongkan = tidak diubah).
- **Mode gelap** (hitam netral) — tombol di kanan atas, pilihan tersimpan per browser;
  tanpa pilihan, mengikuti pengaturan perangkat.
- **Departemen/section** — lihat bagian di bawah. Selama hanya ada 1 departemen, tampilan admin tetap identik.

## Departemen / section
- Atur di **Pengaturan → Departemen**, lalu pilih departemen tiap user di **Akun user**.
- **User** melihat *semua* tiket di departemennya (termasuk milik rekan) dan tidak bisa melihat departemen lain
  (dijaga di server, bukan cuma disembunyikan). Konfirmasi tutup/buka lagi tetap hanya oleh pemohon.
- Tiket dari user otomatis masuk departemen user itu. Admin yang mencatat tiket untuk user → departemen ikut user;
  bila admin sendiri pemohonnya → admin memilih departemen.
- Admin melihat semua departemen + filter departemen di daftar tiket (muncul bila departemen > 1).
- Ganti nama departemen ikut ke tiket & akun. Departemen yang masih dipakai tiket tidak bisa dihapus.
- Memindahkan user ke departemen lain **tidak** memindahkan tiket lamanya (tiket tetap milik departemen asal).
- Data lama otomatis masuk departemen **"Umum"** (migrasi `1767139200000_departments`); ganti namanya sesuai kebutuhan.

## Arsitektur

```
packages/shared   Aturan domain (workflow status, SLA, validasi pengaturan, ID tiket) + unit test
apps/api          Express 4 + PostgreSQL (pg) + argon2 — API, sesi, dan penyaji frontend
apps/web          Frontend prototype (HTML/CSS sama; data dari API, bukan localStorage) + theme.js
scripts/          Buat admin, data dev, uji e2e (paritas tampilan & alur)
```

| Prototype | Production |
|---|---|
| Data di `localStorage` browser | PostgreSQL terpusat — semua perangkat melihat data yang sama |
| PIN tertulis di JavaScript, daftar akun terlihat | PIN di-hash argon2id, nama akun tidak dikirim sebelum login, 5x gagal = kunci 15 menit |
| Sesi di `sessionStorage` | Cookie `HttpOnly` + `SameSite=Strict`, sesi disimpan di DB |
| Aturan hanya di browser | Semua aturan divalidasi ulang di server (workflow, hak akses, input) |
| User bisa lihat semua data via DevTools | User hanya menerima tiket departemennya dari server |
| Screenshot base64 di localStorage | Disimpan di DB, dicek isi file-nya (PNG/JPG/GIF/WEBP ≤ 1 MB) |
| Edit bersamaan saling timpa | Versi tiket: konflik terdeteksi, data terbaru dimuat |
| Hapus/import langsung hilang | Snapshot otomatis ke tabel `archives` + `audit_log` |
| Nomor tiket bisa dipakai ulang | Tabel `ticket_seq`: nomor tidak pernah mundur |
| — | Sinkron otomatis tiap 60 detik & saat tab aktif kembali |

## Instalasi di server

Prasyarat: Node.js ≥ 20.6, PostgreSQL ≥ 13.

```bash
# 1. Database (sekali)
psql -U postgres -c "CREATE USER projectdesk WITH PASSWORD 'GANTI_PASSWORD';"
psql -U postgres -c "CREATE DATABASE projectdesk OWNER projectdesk;"

# 2. Aplikasi
npm ci
copy .env.example .env        # Linux: cp .env.example .env  → lalu isi
npm run db:migrate
npm run db:seed:admin         # tanya nama & PIN admin (pakai 6+ digit)
npm start                     # build lalu jalan di http://0.0.0.0:3020
```

Cek: `http://localhost:3020/healthz` → `{"ok":true}`.
Akun user ditambahkan admin lewat **Pengaturan → Akun user**. Login: ketik nama akun + PIN.

### Windows Scheduled Task (seperti dashboard lain)
Jalankan `npm run build` sekali, lalu task dengan working directory folder proyek:
`node --env-file=.env apps/api/dist/server.js`. Server menangani `SIGINT/SIGTERM` dengan rapi.

### Cloudflare Tunnel / HTTPS
Arahkan subdomain ke `http://localhost:3020`, lalu di `.env`: `COOKIE_SECURE=true`, `TRUST_PROXY=loopback`.

### Pindah data dari prototype
Di prototype: **Pengaturan → Export backup (JSON)** → di production: **Import backup**.
Tiket, komentar, lampiran, dan pengaturan ikut. Akun user dari backup prototype dibuat dengan PIN-nya
(langsung ter-hash). Backup dari production tidak berisi PIN.

### Backup rutin
`pg_dump -U projectdesk -Fc projectdesk > projectdesk.dump`

Reset PIN admin yang lupa: jalankan lagi `npm run db:seed:admin`.

## Pengujian

```bash
npm run verify                 # typecheck + 37 unit/integration test (pg-mem) + build
TEST_DATABASE_URL=postgres://.../projectdesk_test npm test   # di PostgreSQL asli (skema DIHAPUS!)

# E2E (Python + Playwright + Pillow), server dev harus jalan:
npm run dev:mem                # in-memory + data contoh (Hanif Mutaz/1234, Andi/1111, Budi/2222, Siti/3333)
npm run test:e2e               # paritas piksel vs prototype + 20 alur end-to-end (termasuk departemen & mode gelap)
```

## Batasan yang perlu diketahui
- Login memakai **nama + PIN** sesuai prototype. Untuk LAN internal cukup; jika dibuka ke internet,
  pakai PIN 6+ digit dan pertimbangkan Cloudflare Access di depan aplikasi.
- Satu akun admin (sesuai prototype). Pembatas percobaan login disimpan di memori proses.
- `dev:mem` & pengujian default memakai pg-mem (tidak mendukung rollback sungguhan);
  karena itu suite juga dijalankan di PostgreSQL asli via `TEST_DATABASE_URL`.
