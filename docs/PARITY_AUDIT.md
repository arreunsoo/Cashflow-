# Audit Paritas Fitur — Cashflow versi link vs Library

Tanggal: 2026-12-08 (malam). Perintah owner: "SAMAKAN SEMUA FITUR"
+ penegasan "ikuti seperti di library" — untuk nama menu, struktur/
urutan, istilah, dan perilaku, **Library adalah acuan**; daftar fitur
gabungan (union) adalah cek kelengkapan (fitur di salah satu versi
wajib ada di keduanya). Tidak ada fitur dihapus.

Metode: baca seluruh kode link (16 halaman + API + 11 migrasi) dan
bandingkan dengan daftar union; keadaan Library diambil dari laporan
build terverifikasi + tangkapan layar owner di hari yang sama.
(Inspeksi langsung artifact Library tidak bisa dijalankan saat audit
ini karena ada builder lain yang sedang aktif pada slug `cashflow`.)

## Tabel audit (keadaan SEBELUM perbaikan)

| # | Item | Link | Library (acuan) | Status |
|---|---|---|---|---|
| 1 | Nama menu utama | "Dashboard" / judul "Dashboard Keluarga" | "Ringkasan" | diubah mengikuti Library |
| 2 | Navigasi bawah mobile | Dashboard, Pendapatan, Pengeluaran, Rekening + Lainnya | Ringkasan, Pendapatan, Sampingan, Anggaran + Lainnya | diubah mengikuti Library |
| 3 | Nama menu impor | "Impor Jurnal" | "Import Jurnal" | diubah mengikuti Library |
| 4 | Urutan menu lain (sidebar/Lainnya) | sama | sama | sudah sama |
| 5 | Dashboard: kekayaan bersih, skor 0–100 + rincian, jatah aman, streak & level, sembunyikan saldo persisten, tren, filter periode/pemilik | ada | ada | sudah sama |
| 6 | Dashboard: kartu "Pengeluaran 7 hari terakhir" (mini bar + garis anggaran harian) | belum ada | ada | ditambahkan |
| 7 | Dashboard: rincian pemasukan sampingan per stream | hanya total | per stream | ditambahkan |
| 8 | Pendapatan: CRUD/berulang/draft/konfirmasi/koreksi/batal, penerima suami/istri/bersama | ada | ada | sudah sama |
| 9 | Pendapatan: pencarian | belum ada | ada (pencarian per menu) | ditambahkan |
| 10 | Sampingan: stream bernama; total per stream di laporan | ada | ada | sudah sama |
| 11 | Catat cepat teks & suara (parser ID, multi-transaksi, pendapatan→draf) | ada | ada | sudah sama |
| 12 | Anggaran: pos/subpos, persen+prioritas+limit+status, total 100%, sisa→prioritas tertinggi, alokasi idempoten + status alokasi | ada (server & calc selaras) | ada | sudah sama |
| 13 | Pengeluaran: CRUD/batal, kategori/subkategori, lampiran + OCR konfirmasi, filter, export CSV | ada | ada | sudah sama |
| 14 | Rekening: CRUD/nonaktif, saldo awal, mutasi, transfer netral, rekonsiliasi, valas berkurs + balance_idr | ada | ada | sudah sama |
| 15 | Dana darurat: target 6× wajib terkonfigurasi, setor/tarik beralasan, histori, progress/kekurangan | ada | ada | sudah sama |
| 16 | Investasi: instrumen lengkap, buy/sell/fee/correction (skema+RPC), dividen/kupon terpisah, lot, WA cost basis, harga live berlabel via adapter, target & simulasi + disclaimer, nominal vs pencairan SBN | ada | ada | sudah sama |
| 17 | Investasi: filter jenis & pemilik di Portofolio | belum ada | ada (filter jenis/pemilik di brief Phase 3) | ditambahkan |
| 18 | Investasi: komposisi portofolio per jenis aset | belum ada di halaman Investasi | ada | ditambahkan |
| 19 | Utang: jenis PRD, bunga per utang (anuitas/flat/efektif), jadwal, pokok/bunga, simulasi pelunasan awal | ada | ada | sudah sama |
| 20 | Piutang/talangan + pembayaran kembali + struk WhatsApp | ada | ada | sudah sama |
| 21 | Patungan (rata/persen/custom/per item, pajak & service proporsional, status, ringkasan, penyelesaian) | ada | ada | sudah sama |
| 22 | Tujuan: target/tanggal/prioritas/kontribusi/progress | ada | ada | sudah sama |
| 23 | Tujuan: simulasi | hanya saran Rp/bulan | ada simulasi | ditambahkan (simulasi kontribusi → proyeksi tanggal tercapai) |
| 24 | Kalender keuangan | ada | ada | sudah sama |
| 25 | Laporan: semua jenis PRD 3.10, periode harian–tahunan+custom, export PDF/XLSX/CSV satu sumber hitung | ada | ada | sudah sama |
| 26 | Import Jurnal: CSV/XLSX, pemetaan diingat per format, pratinjau, anti-duplikat, laporan hasil | ada | ada | sudah sama (selain nama, lihat #3) |
| 27 | Notifikasi: limit anggaran, jatuh tempo, harga stale/gagal, dana darurat, berulang; anti dobel (dedupe_key) | ada | ada | sudah sama |
| 28 | Apresiasi ❤️ entri pasangan | ada | ada | sudah sama |
| 29 | Pengaturan: profil household, anggota, undangan, tanggal gajian, audit trail | ada | ada | sudah sama |
| 30 | Pengaturan: nama suami & istri dapat diatur & menjadi label penerima | belum ada (label tetap) | ada ("Atur nama suami & istri") | ditambahkan (migrasi 0012) |
| 31 | Pengaturan: kelola BERULANG terpusat (semua jadwal: toggle/edit/jalankan/hapus) | hanya per modul (tab Berulang di Pendapatan/Pengeluaran/Sampingan) | ada di Pengaturan | ditambahkan (tab Berulang di Pengaturan; tab per modul tetap) |
| 32 | Pengaturan: BACKUP & PULIHKAN di dalam aplikasi (ekspor JSON seluruh data household + pulihkan dengan pratinjau & konfirmasi) | BELUM ADA (hanya teks anjuran backup Supabase) | ada | ditambahkan (migrasi 0012: RPC export/restore atomik) |
| 33 | Pengaturan: bagian Harga pasar | teks statis (menyebut mode manual — sudah tidak akurat) | ada bagian Harga pasar | diubah mengikuti Library (status provider per kelas aset; kunci API tetap di env server — aturan keamanan PRD: secret hanya di server) |
| 34 | Audit trail tidak bisa diubah user | ada (hanya policy SELECT) | ada | sudah sama |

Perbedaan platform yang dipertahankan (bukan fitur): autentikasi —
link memakai akun Supabase Auth asli + undangan pasangan, Library
memakai act-as; penyimpanan kunci API harga — link di env server
(PRD: secret hanya di server), Library ditempel di dalam aplikasi.

## Tabel paritas AKHIR (setelah perbaikan, 2026-12-08 malam)

Semua baris di bawah sudah dikerjakan & terverifikasi (QA penuh di
bawah). Kolom status memakai tanda perintah owner: "diubah mengikuti
Library" / "sudah sama" / "ditambahkan".

| # | Item | Status akhir |
|---|---|---|
| 1 | Nama menu utama "Ringkasan" (judul halaman ikut) | diubah mengikuti Library |
| 2 | Navigasi bawah mobile: Ringkasan, Pendapatan, Sampingan, Anggaran + Lainnya | diubah mengikuti Library |
| 3 | Nama menu "Import Jurnal" | diubah mengikuti Library |
| 4 | Urutan menu lain (sidebar/Lainnya) | sudah sama |
| 5 | Ringkasan: kekayaan bersih, skor 0–100 + rincian, jatah aman, streak & level, sembunyikan saldo persisten, tren, filter periode/pemilik | sudah sama |
| 6 | Ringkasan: kartu "Pengeluaran 7 hari terakhir" (bar amber + garis anggaran harian) | ditambahkan |
| 7 | Ringkasan: rincian pemasukan sampingan per stream | ditambahkan |
| 8 | Pendapatan: CRUD/berulang/draft/konfirmasi/koreksi/batal, penerima suami/istri/bersama | sudah sama |
| 9 | Pendapatan: pencarian daftar | ditambahkan |
| 10 | Sampingan: stream bernama; total per stream di dashboard & laporan | sudah sama (dashboard kini per stream, lihat #7) |
| 11 | Catat cepat teks & suara (parser ID, multi-transaksi, pendapatan→draf) | sudah sama |
| 12 | Anggaran: pos/subpos, persen+prioritas+limit+status, total 100%, sisa→prioritas tertinggi, alokasi idempoten + status alokasi | sudah sama |
| 13 | Pengeluaran: CRUD/batal, kategori/subkategori, lampiran + OCR konfirmasi, filter, export CSV | sudah sama |
| 14 | Rekening: CRUD/nonaktif, saldo awal, mutasi, transfer netral, rekonsiliasi, valas berkurs + balance_idr | sudah sama |
| 15 | Dana darurat: target 6× wajib terkonfigurasi, setor/tarik beralasan, histori, progress/kekurangan | sudah sama |
| 16 | Investasi: instrumen lengkap, buy/sell/fee/correction, dividen/kupon terpisah, lot, WA cost basis, harga live berlabel, target & simulasi + disclaimer, nominal vs pencairan SBN | sudah sama |
| 17 | Investasi: filter jenis aset & pemilik di Portofolio | ditambahkan |
| 18 | Investasi: komposisi portofolio per jenis aset | ditambahkan |
| 19 | Utang: jenis PRD, bunga per utang (anuitas/flat/efektif), jadwal, pokok/bunga, simulasi pelunasan awal | sudah sama |
| 20 | Piutang/talangan + pembayaran kembali + struk WhatsApp | sudah sama |
| 21 | Patungan (rata/persen/custom/per item, pajak & service proporsional, status, ringkasan, penyelesaian) | sudah sama |
| 22 | Tujuan: target/tanggal/prioritas/kontribusi/progress | sudah sama |
| 23 | Tujuan: simulasi kontribusi → proyeksi tanggal tercapai + cek tepat waktu vs target | ditambahkan |
| 24 | Kalender keuangan | sudah sama |
| 25 | Laporan: semua jenis PRD 3.10, periode harian–tahunan+custom, export PDF/XLSX/CSV satu sumber hitung | sudah sama |
| 26 | Import Jurnal: CSV/XLSX, pemetaan diingat per format, pratinjau, anti-duplikat, laporan hasil | sudah sama (nama mengikuti Library, lihat #3) |
| 27 | Notifikasi: limit anggaran, jatuh tempo, harga stale/gagal, dana darurat, berulang; anti dobel (dedupe_key) | sudah sama |
| 28 | Apresiasi ❤️ entri pasangan | sudah sama |
| 29 | Pengaturan: profil household, anggota, undangan, tanggal gajian, audit trail | sudah sama |
| 30 | Pengaturan: nama suami & istri dapat diatur & menjadi label penerima di seluruh aplikasi | ditambahkan (migrasi 0012) |
| 31 | Pengaturan: kelola BERULANG terpusat (semua jadwal: jalankan/edit/nonaktifkan/hapus) | ditambahkan (tab Berulang di Pengaturan; tab per modul tetap) |
| 32 | Pengaturan: BACKUP & PULIHKAN di dalam aplikasi (ekspor JSON seluruh data household + pulihkan dengan pratinjau & konfirmasi ketik "PULIHKAN") | ditambahkan (migrasi 0012: RPC export/restore atomik) |
| 33 | Pengaturan: bagian Harga pasar (status provider per kelas aset) | diubah mengikuti Library (kunci API tetap di env server — aturan keamanan PRD) |
| 34 | Audit trail tidak bisa diubah user | sudah sama |

Perbedaan platform yang dipertahankan (bukan fitur): autentikasi —
link memakai akun Supabase Auth asli + undangan pasangan, Library
memakai act-as; penyimpanan kunci API harga — link di env server
(PRD: secret hanya di server), Library ditempel di dalam aplikasi.

## Perbaikan yang dikerjakan (migrasi 0012 + UI)

1. Migrasi `0012_parity.sql`: kolom `husband_name`/`wife_name` di
   `household_settings`; RPC `export_household_backup` (invoker,
   cek anggota) dan `restore_household_backup` (definer, cek anggota,
   validasi format/versi/household, ganti-atomik satu transaksi,
   trigger audit dimatikan sementara di dalam transaksi, trigger
   guard & FK tetap aktif). Helper internal `restore_table_rows`
   dikunci dari role API; kolom generated (target dana darurat)
   dikecualikan otomatis; `budget_categories.parent_id` dan
   `split_bills.payer_participant_id` dipulihkan dua tahap agar
   FK/guard tidak menolak urutan sisip.
2. Shell: label "Ringkasan" & "Import Jurnal"; navigasi bawah =
   Ringkasan/Pendapatan/Sampingan/Anggaran + Lainnya (tinta per menu).
3. Ringkasan: judul "Ringkasan"; kartu Pengeluaran 7 hari terakhir;
   rincian sampingan per stream.
4. Pendapatan: kolom pencarian.
5. Investasi: filter jenis/pemilik + komposisi per jenis aset.
6. Tujuan: dialog Simulasi kontribusi.
7. Pengaturan: form nama suami & istri (label penerima dinamis),
   tab Berulang terpusat, tab "Backup & Pulihkan" (ekspor JSON +
   pulihkan pratinjau & konfirmasi ketik "PULIHKAN"), bagian
   Harga pasar berisi status provider.

## Hasil QA (2026-12-08 malam)

- TypeScript `tsc --noEmit`: bersih. ESLint: bersih.
- Tes Node: **376 lulus, 0 gagal** (17 asersi paritas baru B5).
- Tes SQL dari DB kosong (migrasi 0001–0012) + konkurensi: **lulus
  semua**, termasuk skenario baru **S31** (13 asersi): ekspor →
  mutasi → pulihkan = jumlah transaksi, total saldo, dan kekayaan
  bersih kembali persis; kolom generated terhitung ulang; trigger
  audit aktif lagi pasca-restore; restore tercatat di audit trail;
  kind salah / file household lain / bukan anggota — semua ditolak.
- Skrip backup/restore pg_dump: **LULUS** (semua tabel kembali utuh).
- Build production Next.js: bersih.
- Migrasi 0012 diterapkan ke production (HTTP 201) dan terverifikasi
  (2 kolom nama, 3 fungsi, helper terkunci dari authenticated).
- Redeploy production: https://cashflow-delta-virid.vercel.app —
  smoke test: `/` → 307 → `/login` 200, judul "Cashflow — Keuangan
  Keluarga", CSS live memuat token Fern (#113a23, #f2f8e9) dan
  `color-scheme: light`; bundle memuat fitur baru (PULIHKAN,
  Pengeluaran 7 hari terakhir, export_household_backup).


## Addendum 2026-12-08 (sore) — paritas VISUAL

Audit paritas fitur di atas dinyatakan owner TIDAK cukup: UI/UX
kedua versi berbeda total secara visual. Koreksi: tampilan link
dirombak MIRROR Library — shell tanpa header bar ikon, nav bawah
Dashboard/Pendapatan/Pengeluaran/Rekening/Lainnya, lembar "Menu"
grid 3 kolom 16 tile urutan & tinta Library tanpa tombol Keluar,
Dashboard berkomposisi hero Library + Catat cepat + Sekilas
periode (bukan grid KPI). Detail & QA: lihat DEPLOY_REPORT.md
bagian "PARITAS VISUAL penuh mirror Library" (tes Node 383 lulus
termasuk 7 asersi B6; deployment cashflow-kpfm1a4em).
