# Cashflow — Aplikasi Keuangan Keluarga & Pelajar

Aplikasi keuangan **joint finance** untuk suami-istri: pendapatan digabung
sebagai pendapatan keluarga (sumbernya tetap terlacak per orang),
dialokasikan otomatis berbasis persentase, dengan dana darurat, investasi,
utang, tujuan keuangan, dan kekayaan bersih (net worth) dari satu sumber
kebenaran. Dilengkapi **Mode Pelajar** untuk mengelola uang jajan:
sisihkan tabungan dan investasi dulu, baru belanja. Mata uang IDR, Bahasa
Indonesia, responsif desktop & mobile.

Versi live saat ini: https://cashflow-delta-virid.vercel.app

## Gambaran & fitur utama

### Keuangan keluarga

- **Dashboard & kekayaan bersih** — net worth tanpa hitung ganda, skor
  kesehatan keuangan 0–100, kalender keuangan, dan jatah aman harian
  (sisa fleksibel dibagi hari menuju gajian). Saldo bisa disembunyikan
  per pengguna.
- **Pendapatan** — dicatat per penerima (suami/istri/bersama), status
  draf/terkonfirmasi/koreksi, pendapatan berulang, dan **Pemasukan
  Sampingan** dengan nama aliran sendiri. Hanya pendapatan terkonfirmasi
  yang memicu alokasi.
- **Alokasi anggaran otomatis** — pola bawaan Kebutuhan 45% / Dana darurat
  15% / Investasi 15% / Tabungan tujuan 10% / Utang 5% / Uang pribadi 5% /
  Hiburan 5%; total pos aktif harus 100%, sisa pembulatan masuk pos
  prioritas tertinggi, perubahan berlaku ke depan saja, dan alokasi bukan
  pengeluaran.
- **Pengeluaran** — kategori/subkategori, berulang, filter, ekspor CSV,
  foto struk dengan OCR Bahasa Indonesia (dikonfirmasi manual), serta
  input cepat teks dan suara ("jajan 20rb" dsb.). Pendapatan dari input
  cepat masuk sebagai draf.
- **Rekening** — pribadi/bersama/dana darurat/investasi/tunai/e-wallet,
  termasuk rekening mata uang asing dengan kurs berlabel jelas. Transfer
  antar-rekening bersifat netral.
- **Dana darurat** — target 6× pengeluaran wajib bulanan (bisa diubah),
  setor/tarik dengan alasan, pembatalan dengan penjaga kronologi.
- **Investasi** — saham, reksa dana, emas, SBN/obligasi, kripto, dan
  valuta asing: beli/jual/top-up/penarikan/dividen/kupon/biaya/koreksi,
  pelacakan lot dan harga pokok rata-rata tertimbang. Pembelian investasi
  bukan pengeluaran. Harga pasar berlabel jujur: kripto **Live**
  (CoinGecko), kurs **Delayed** (Frankfurter/ECB), saham IDX **Delayed**
  (Yahoo Finance, tidak resmi), emas live bila kunci MetalPriceAPI diisi;
  tanpa kunci, harga emas/reksa dana/SBN diinput manual dan berlabel
  manual. Aplikasi tidak pernah mengarang harga "live".
- **Utang** — pokok dan bunga dipisah; metode bunga per utang
  (anuitas/flat/efektif), jadwal angsuran, dan simulasi pelunasan
  dipercepat. Ada juga piutang/talangan dan patungan/split bill.
- **Tujuan keuangan** — target tabungan dengan simulasi setoran.
- **Laporan** — arus kas, alokasi vs realisasi, kekayaan bersih, dan
  laporan lain sesuai PRD; ekspor PDF (halaman cetak), Excel, dan CSV.
  Impor jurnal dari file juga tersedia.
- **Lainnya** — notifikasi dalam aplikasi, apresiasi pasangan, jejak audit
  yang tidak bisa diubah, dan hampir semua data bisa diedit langsung.

### Mode Pelajar (menu Pelajar)

- Profil uang jajan (sumber: orang tua/usaha sendiri/beasiswa/lainnya;
  mingguan/bulanan) dan alur **"sisihkan dulu"**: tabungan dan investasi
  dipisah lebih dulu, sisanya untuk belanja.
- Pola alokasi pelajar (Tabungan/Investasi/Jajan/Transport/Keperluan
  sekolah/Berbagi) yang bisa diubah, berdampingan dengan pola keluarga.
- Jatah harian besar dan jelas, dengan peringatan lembut bila melewati
  batas.
- Target tabungan dengan simulasi setoran mingguan dan streak menabung.
- Investasi pemula dengan simulasi bunga majemuk berlabel **ASUMSI** dan
  setoran rutin.
- Tantangan menabung (savings challenge) yang bisa dipilih dan di-check-in.
- Ringkasan pelajar tampil di dashboard. Mengoreksi/membatalkan catatan
  uang jajan menyinkronkan ulang alokasi, target, investasi, dan saldo.

Aplikasi mulai **kosong** — tidak ada data keuangan contoh. Satu-satunya
yang dibuat otomatis saat household dibuat adalah konfigurasi bawaan
(7 pos anggaran dan baris dana darurat).

## Arsitektur

- **Next.js** (App Router) + TypeScript + Tailwind CSS + Recharts +
  Lucide icons; ekspor memakai `xlsx` dan `jspdf`; OCR struk memakai
  `tesseract.js` di sisi klien; perhitungan uang memakai `decimal.js`.
- **Supabase** — PostgreSQL, Auth email/kata sandi, Row Level Security
  (RLS) berbasis keanggotaan household, fungsi RPC atomik (alokasi,
  transfer, uang jajan pelajar, backup/restore), dan jejak audit.
- **Vercel** — hosting versi live; route server `/api/market` mengambil
  harga pasar dengan cache dan label status yang jujur.

## Struktur folder

```
src/app/          Halaman (App Router): dashboard, pendapatan, pengeluaran,
                  anggaran, rekening, dana darurat, investasi, utang,
                  tujuan, pelajar, laporan, pengaturan, dll.
src/components/   Komponen UI bersama
src/lib/          Logika inti: perhitungan, format, ekspor, harga pasar,
                  parser input cepat, impor
src/lib/supabase/ Klien Supabase (browser & server)
src/middleware.ts Penjaga sesi login
supabase/migrations/  Migrasi database berurutan 0001–0014
docs/             PRD dan catatan QA/deploy/paritas
tests/            Tes Node dan tes SQL lokal
```

## Prasyarat

- Node.js 18 atau lebih baru dan npm.
- Akun Supabase (gratis) untuk database + auth.
- Akun Vercel (gratis) bila ingin deploy online.
- Opsional: kunci API MetalPriceAPI (gratis) untuk harga emas live.

## Menjalankan lokal

```bash
npm install
cp .env.example .env.local   # lalu isi nilainya (lihat di bawah)
npm run dev                  # buka http://localhost:3000
```

Perintah lain: `npm run build`, `npm run start`, `npm run lint`,
`npm test` (tes Node), `npm run test:sql` (tes SQL lokal).

## Variabel lingkungan

Salin `.env.example` menjadi `.env.local` untuk lokal, dan isi variabel
yang sama di Vercel (Project Settings → Environment Variables). **Nama
variabel saja** — nilai aslinya jangan pernah ditulis di repository:

| Variabel | Keterangan |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL Supabase (Project Settings → API) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon/public key Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key — **rahasia**, hanya dipakai di server |
| `METALPRICE_API_KEY` | Opsional — kunci MetalPriceAPI untuk harga emas live (server saja) |
| `MARKET_DATA_PROVIDER` | Opsional — nama provider data pasar (`manual` adalah bawaan) |
| `MARKET_DATA_API_KEY` | Opsional — kunci provider data pasar (server saja) |

Tanpa variabel opsional, aplikasi berjalan penuh dalam mode manual:
harga investasi diinput manual dan berlabel jelas. Kripto, kurs valas,
dan saham IDX delayed berjalan tanpa kunci.

## Membuat project Supabase baru & menjalankan migrasi

1. Buat project baru di https://supabase.com (pilih region terdekat,
   mis. Singapore). Simpan kata sandi database di tempat aman.
2. Ambil Project URL, anon key, dan service_role key dari
   Project Settings → API, lalu isi ke `.env.local` / Vercel.
3. Jalankan migrasi **berurutan** dari `supabase/migrations/0001_*.sql`
   sampai `0014_*.sql`. Cara termudah: buka SQL Editor di dashboard
   Supabase, buat query tab kosong baru untuk setiap file, tempel isinya,
   lalu Run. SQL Editor hanya menampilkan hasil pernyataan terakhir, jadi
   itu normal. Alternatif: Supabase CLI (`supabase link` lalu
   `supabase db push`).
4. Di Authentication → Providers, aktifkan Email.
5. Daftar akun pertama lewat halaman Register di aplikasi, buat household
   (keluarga), lalu undang pasangan dengan kode undangan household.
   Setelah kedua pasangan terdaftar, **matikan public sign-up**
   (Authentication → Settings) supaya tidak ada orang asing yang bisa
   mendaftar.

## Deploy ke Vercel

1. Import repository ini di https://vercel.com (New Project), framework
   terdeteksi otomatis sebagai Next.js.
2. Isi variabel lingkungan di atas pada Environment Variables (minimal
   tiga variabel Supabase; tambahkan `METALPRICE_API_KEY` bila ingin
   harga emas live).
3. Deploy. Untuk domain sendiri: Project Settings → Domains, lalu arahkan
   DNS sesuai petunjuk Vercel.

Deploy ulang setelah mengubah kode: cukup push ke branch utama bila
repository terhubung ke Vercel, atau jalankan `npx vercel deploy --prod`.

## Akun & peran pengguna

- **Suami dan istri** — akses setara penuh atas household yang sama:
  pendapatan digabung, sumber per orang tetap terlacak, semua angka
  berasal dari satu sumber kebenaran.
- Keanggotaan household diatur lewat kode undangan; RLS memastikan hanya
  anggota household yang bisa membaca/menulis datanya.
- Mode Pelajar memakai household dan akun yang sama — tidak ada akun
  terpisah; aktifkan dari menu Pelajar.

## Backup & restore data

- Di dalam aplikasi: Pengaturan → Backup & Pulihkan → unduh file JSON
  (seluruh tabel household, termasuk data Mode Pelajar).
- Restore: unggah file JSON dari household yang sama; file milik
  household lain ditolak. Backup lama (sebelum Mode Pelajar) tetap bisa
  di-restore, tabel pelajar dianggap kosong.
- Lakukan backup berkala dan simpan file-nya di tempat aman. Ekspor
  Excel/CSV/PDF hanya untuk laporan, bukan backup yang bisa di-restore.

## Menjalankan test

- `npm test` — tes logika Node (`tests/cashflow.test.mjs`).
- `npm run test:sql` — tes SQL lokal (`tests/run_sql_tests.sh`,
  membutuhkan PostgreSQL lokal; menjalankan rantai migrasi dan skenario
  uji termasuk backup/restore dan konkurensi).

## Keamanan

- **Jangan pernah commit `.env.local`** atau file berisi kunci/kata sandi.
  `.gitignore` sudah mengecualikan `.env*` (kecuali `.env.example` yang
  hanya berisi placeholder).
- Service role key dan kunci API pasar hanya boleh ada di server (Vercel
  Environment Variables / `.env.local`), tidak pernah di kode browser.
- RLS aktif di semua tabel berbasis keanggotaan household; jejak audit
  mencatat setiap perubahan.
- Matikan public sign-up di Supabase setelah kedua pasangan terdaftar.
- Repository ini bersifat **private** — jaga tetap private karena berisi
  logika keuangan keluarga.
