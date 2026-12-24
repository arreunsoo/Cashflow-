# Phase 5 — QA & Kesiapan Deploy (Cashflow versi link)

Tanggal: 2026-12-08. Status: **QA LULUS — DEPLOY SELESAI 2026-12-08:
production live di https://cashflow-delta-virid.vercel.app
(Supabase project "cashflow" ref wkmkssejuhhiunhlijai, ap-southeast-1;
migrasi 0001–0009 terpasang; smoke test lulus). Detail lengkap:
`docs/DEPLOY_REPORT.md`.**

## 1. Tabel Acceptance Criteria PRD §10

| # | Kriteria | Status | Bukti |
|---|----------|--------|-------|
| 1 | Suami & istri login ke household yang sama, akses setara | LULUS | SQL S13/S16 (dua user satu household via kode undangan; hak tulis keduanya) |
| 2 | Pendapatan per orang tercatat; total household dihitung | LULUS | S3, S20, S23; laporan "Pendapatan per orang" |
| 3 | Alokasi otomatis setelah income confirmed & tidak duplikat | LULUS | S3, S3b + tes konkurensi dua sesi (tepat 7 alokasi, total persis) |
| 4 | Persentase divalidasi tepat 100% (mode full) | LULUS | confirm_income menolak total ≠ 100 (S3); UI `percentagesValid` |
| 5 | Pengeluaran terhubung pos & rekening; saldo benar | LULUS | S6, S15, S18 (edit/batal mengembalikan saldo persis) |
| 6 | Dana darurat: target 6 × wajib & progress | LULUS | S8, S21 (target = jumlah komponen × 6) |
| 7 | Investasi: instrumen, buy/sell, price, units, fees, distribusi | LULUS | S9, S21; dividen terpisah (S9) |
| 8 | Portfolio P/L dari cost basis & harga pasar valid | LULUS | S9 (WA 1.550; realized 67.500); Node A5/A6 |
| 9 | Harga: source, timestamp, status; fallback manual jelas | LULUS | Node A6 (PriceService: cache/retry/fallback jujur); label status di UI |
| 10 | Transfer internal tidak mengubah income/expense/net worth | LULUS | S7; S22 identitas net worth |
| 11 | Jadwal utang membedakan pokok & bunga | LULUS | Node A7 (flat/efektif/anuitas; total pokok persis, saldo akhir 0); S10, S22 |
| 12 | Dashboard & laporan dinamis dari database | LULUS | Satu sumber hitung (S23: 10 asersi konsistensi antar permukaan) |
| 13 | Export PDF/XLSX/CSV berfungsi | LULUS (dengan catatan) | XLSX & CSV dibangun dari objek hitung yang sama dengan layar (Laporan); PDF = cetak browser dari halaman laporan (print stylesheet) — bukan generator PDF server |
| 14 | RLS melindungi data household; audit log mencatat perubahan | LULUS | S13, S13c, S17, S25 (semua tabel ber-RLS + policy; tulis lintas household ditolak; audit tak bisa diubah user) |
| 15 | Backup, error handling, provider failure fallback diuji | LULUS | Backup/restore sungguhan lokal (bagian 3); A6 fallback provider |

## 2. Penyisiran bug menyeluruh — per area

| Area | Temuan → Perbaikan → Bukti |
|------|------------------------------|
| Fungsi e2e | Semua alur utama terwakili tes SQL S3–S24 + smoke build production (/login 200, / → 307). Bersih. |
| Perhitungan tepi | **BUG**: `advanceDate` bulanan meluap (31 Jan + 1 bln → 3 Mar). → Dijepit ke akhir bulan tujuan. → Node A9 (5 asersi tanggal + jadwal tenor 1/0 & pokok kecil). |
| Perhitungan tepi | Sisa pembulatan alokasi → pos prioritas tertinggi (Node A1b, SQL S3b). Konkurensi konfirmasi (tes dua sesi). Bersih. |
| Keamanan — upload | **BUG (dependensi)**: `xlsx@0.18.5` terkena CVE-2023-30533 (prototype pollution) & CVE-2024-22363 (ReDoS). → Naik ke **xlsx 0.20.3** dari CDN resmi SheetJS. Route impor: auth wajib, ≤ 2 MB, ≤ 1000 baris, ekstensi dibatasi, file tidak ditulis ke disk/dieksekusi. |
| Keamanan — RLS | S25: SEMUA tabel public ber-RLS + minimal 1 policy; INSERT/UPDATE utang & batch impor lintas household ditolak. Storage `receipts`: policy folder household (migrasi 0004) — belum diuji end-to-end lokal (tidak ada storage schema di cluster lokal); pola sama dengan Priyanida yang terbukti. Risiko tersisa (non-blocker). |
| Keamanan — lain | XSS: 0 `dangerouslySetInnerHTML`. Secret: pindaian repo bersih (hanya nama variabel di `.env.example`). SQL injection: semua akses via supabase-js/RPC berparameter. Session: middleware refresh sesi Supabase. |
| Integritas data | **Hardening 0009**: `transactions.amount <> 0` (S25 membuktikan ditolak); audit diperluas ke income_sources, recurring_transactions, market_prices, investment_income. Constraint investasi (qty > 0, price ≥ 0, fee ≥ 0) & persentase 0–100 sudah ada sejak 0001. |
| Tampilan | Audit floating/bayangan: Node B2 (14 asersi regresi) — latar putih bergradasi, `color-scheme: light` terkunci (mode gelap sistem tidak membalik aplikasi), tanpa backdrop-blur, tanpa bayangan dobel, animasi terpasang & hormati reduced-motion. Verifikasi piksel di perangkat nyata tetap ranah owner (tidak ada perangkat fisik di lingkungan ini). |
| Keadaan kosong/error | Halaman memakai pola loading/empty/error yang sama (useAppData + EmptyState); dialog impor menampilkan baris rusak dengan alasan. Bersih pada tataran kode. |
| Konsistensi antar fitur | S23: ledger = alokasi = sampingan = dana darurat = posisi = utang = tujuan = net worth pada satu skenario. Bersih. |
| Provider harga | A6: provider gagal → fallback harga valid terakhir, status diturunkan jujur ke `last_available`; tanpa harga terakhir → null (UI menampilkan "—"). Bersih. |
| Performa | 20.000 transaksi: account_balances 9,4 ms; v_budget_usage 1,3 ms; total saldo 13,2 ms; portfolio_positions 1,5 ms — jauh di bawah anggaran dashboard 3 detik. Daftar dibatasi (transaksi 300 terbaru per muat) — lihat risiko. |

## 3. Backup & restore (teruji lokal, prosedur production)

Teruji: `tests/backup_restore_check.sh` — cluster disposable → migrasi
0001–0009 + skenario penuh → `pg_dump` → database dihapus → restore →
**jumlah baris semua tabel identik** (termasuk audit_logs 215 baris).

Prosedur production (Supabase):
1. Backup berkala: Dashboard → Database → Backups (PITR bila paket
   mendukung) atau `supabase db dump --db-url <connection string>`
   dari mesin terautentikasi.
2. Restore: buat project baru / reset database, jalankan dump,
   verifikasi jumlah baris tabel inti (accounts, transactions,
   incomes, audit_logs).
3. Lampiran Storage (bucket `receipts`) dicadangkan terpisah lewat
   Storage API — tidak termasuk pg_dump.

## 4. Artefak deploy

- Urutan migrasi production: `0001_init` → `0002_functions` →
  `0003_grants` → `0004_attachments` → `0005_side_income` →
  `0006_phase3` → `0007_debt_interest` → `0008_import` →
  `0009_hardening` (berurutan, tanpa lompatan).
- Env var production (nama saja, per `.env.example`):
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY` (server-side saja).
- Langkah: (1) buat project Supabase "cashflow" (region Singapore,
  sama seperti Priyanida); (2) jalankan migrasi berurutan via SQL
  Editor/CLI; (3) buat project Vercel "cashflow" dari folder ini,
  set env di atas; (4) deploy production; (5) owner mendaftar pertama
  kali (pola Priyanida), lalu nonaktifkan sign-up publik di Supabase
  Auth setelah akun owner + pasangan siap (keputusan owner: akun
  nyata "nanti saja"); (6) smoke test: halaman login tampil, tidak
  ada data dummy.
- Checklist tanpa data dummy: database production mulai KOSONG kecuali
  7 kategori anggaran default PRD (45/15/15/10/5/5/5) yang dibuat per
  household saat setup; tidak ada seed transaksi/akun contoh.

## 5. Status deploy — SELESAI (riwayat hambatan di bawah)

Deploy tuntas 2026-12-08 setelah owner memberikan access token
Supabase lewat Secure Vault (opsi 1 di bawah). Lihat
`docs/DEPLOY_REPORT.md`. Catatan di bawah adalah kondisi SEBELUM
token diberikan, disimpan sebagai riwayat.

- Vercel CLI: **terautentikasi** sebagai `arreunsoo` (akun yang sama
  dengan Priyanida) — siap.
- Supabase CLI: **TIDAK terautentikasi** ("Access token not provided").
  Membuat project Supabase baru butuh salah satu dari owner:
  1. **Access token Supabase** (supabase.com → Account → Access
     Tokens) disampaikan lewat Secure Vault — agent menjalankan
     `supabase login`, membuat project, migrasi, dan deploy end-to-end; ATAU
  2. Owner membuat sendiri project **"cashflow"** (region Singapore)
     di dashboard Supabase dari HP-nya, lalu agent mengirim file
     migrasi 0001–0009 untuk dijalankan di SQL Editor (pola Priyanida
     yang terbukti), dan owner membagikan URL + anon key + service
     role key project itu lewat Secure Vault agar deploy Vercel bisa
     diselesaikan agent.
- Tidak ada project cloud yang dibuat/disentuh pada fase ini selain
  pemeriksaan status autentikasi di atas.

## 6. Bug & risiko tersisa (non-blocker)

1. Storage lampiran belum diuji end-to-end di lokal (tak ada storage
   schema di cluster uji) — policy mengikuti pola standar Supabase;
   verifikasi pertama setelah deploy (upload bukti kecil).
2. `useAppData` memuat maksimal 300 transaksi/200 pendapatan terbaru
   per halaman — household sangat besar akan melihat agregat jendela
   terbaru di dashboard/laporan (konsisten antar permukaan karena
   sumbernya sama); agregasi server-side penuh adalah peningkatan
   lanjutan bila volume menuntut.
3. PDF export memakai cetak browser (bukan file PDF server-side).
4. Kode undangan 8 karakter tanpa rate-limit khusus di lapisan
   aplikasi (mengandalkan Supabase/Postgres); risiko tebak rendah,
   undangan kedaluwarsa 7 hari & sekali pakai.
5. Harga pasar hanya Manual/Mock berlabel — provider nyata menunggu
   persetujuan & lisensi owner (sesuai PRD).

---

## Update QA 2026-12-08 — fitur SAVVR + harga live

- Tes Node: 354 lulus / 0 gagal (termasuk A10/A11: split bill
  proporsional & invariant total, skor kesehatan, jatah harian,
  nextPayday Feb/31, streak lintas bulan, parser teks cepat & struk,
  konversi emas, fallback provider gagal -> last_available, validasi
  parameter route B4).
- Tes SQL: 167 asersi lulus (S26 piutang<->net worth netral & overpay
  ditolak; S27 settle guards; S28 valas balance_idr & kripto; S29 RLS
  lintas household tabel baru; S30 hardening 0011: rekening household
  lain ditolak, plafon trigger integritas, reaksi hanya milik sendiri)
  + uji konkurensi lulus.
- Backup/restore pg_dump: LULUS (semua tabel termasuk tabel baru).
- Build production: sukses (25 halaman). Lint & typecheck bersih.
- Smoke production pasca-deploy: lihat DEPLOY_REPORT.md bagian update
  2026-12-08 (crypto live, fx delayed ECB, saham delayed Yahoo, emas
  503 menunggu kunci env).
- Catatan tersisa: (a) env METALPRICE_API_KEY menunggu ditempel owner
  di Vercel (kunci terverifikasi valid via vault; nilai asli tidak
  dapat dikeluarkan dari Secure Vault oleh asisten); (b) /api/market
  tanpa autentikasi sesi (proxy publik terbatas ke URL provider tetap,
  data pasar publik) — dapat diperketat bila kuota provider menuntut;
  (c) catatan draf catat cepat dirender sebagai teks React (aman);
  jangan pernah dialihkan ke dangerouslySetInnerHTML.
