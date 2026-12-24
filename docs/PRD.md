> **Dokumen sumber kebenaran produk (salinan setia).**
> Diekstrak dari `PRD_Aplikasi_Finansial_Keluarga_Final.docx` (PRD Final v1.0, Desember 2026) — isi tidak diubah, hanya diformat ulang menjadi Markdown.

PRODUCT REQUIREMENTS DOCUMENT

# Aplikasi Finansial Keluarga

Family Finance Management System | PRD Final v1.0

Desember 2026

| Ringkasan keputusan produk | Spesifikasi |
| --- | --- |
| Model keuangan | Pendapatan suami dan istri digabung dalam pool keuangan keluarga |
| Alokasi | Otomatis berdasarkan persentase |
| Transparansi | Terbuka bagi suami dan istri, akses setara |
| Dana darurat | Target default 6 bulan pengeluaran wajib |
| Investasi | Saham, reksa dana, emas, SBN / obligasi dengan harga terkini sesuai ketersediaan data |
| Rekening | Multi-account: rekening personal, bersama, darurat, investasi, tunai/e-wallet |
| Utang | Dikelola dengan nominal, bunga, tenor, cicilan, jatuh tempo, riwayat pembayaran |
| Platform | Website responsive |
| Mata uang | IDR / Rupiah |

# 1. Product Overview

## 1.1 Latar Belakang

Aplikasi Finansial Keluarga adalah sistem pengelolaan keuangan rumah tangga yang mengintegrasikan pendapatan, anggaran, pengeluaran, rekening, dana darurat, investasi, utang, tujuan finansial, dan laporan kekayaan bersih. Produk dirancang untuk suami dan istri dengan pendekatan joint family finance: pendapatan disatukan untuk alokasi keluarga, tetapi sumber pendapatan tetap teridentifikasi.

## 1.2 Tujuan Produk

- Menggabungkan dan melacak pendapatan suami serta istri.

- Mengotomatisasi alokasi anggaran berbasis persentase.

- Menyediakan transparansi finansial keluarga.

- Membangun dana darurat dengan target enam bulan pengeluaran wajib.

- Mencatat dan menilai investasi berdasarkan harga pasar terkini yang tersedia.

- Mengelola multi-rekening, utang, cicilan, tujuan keuangan, dan laporan.

- Menyajikan data yang konsisten untuk pengambilan keputusan.

## 1.3 Pengguna dan akses

Pengguna utama adalah suami dan istri dalam household yang sama. Keduanya memiliki akses setara terhadap dashboard, pendapatan, pengeluaran, anggaran, rekening, investasi, utang, laporan, dan pengaturan. Semua perubahan transaksi harus dapat diaudit.

# 2. Model Keuangan dan Alokasi Anggaran

## 2.1 Model joint finance

Pendapatan gaji suami, gaji istri (jika bekerja), bonus, THR, pendapatan bisnis/freelance, dan pendapatan lainnya dicatat dengan sumber serta penerima, lalu dihitung sebagai pendapatan keluarga.

Alur: Pendapatan terkonfirmasi → pendapatan keluarga → budget allocation engine → pos anggaran → transaksi dan laporan.

## 2.2 Pos anggaran default

| Pos | Contoh cakupan | Persentase ilustratif |
| --- | --- | --- |
| Kebutuhan rumah tangga | Makanan, listrik, air, internet, transportasi | 45% |
| Dana keamanan/darurat | Cadangan darurat keluarga | 15% |
| Investasi | Saham, reksa dana, emas, SBN/obligasi | 15% |
| Tabungan tujuan | Rumah, pendidikan, kendaraan, liburan, pensiun | 10% |
| Utang/cicilan | KPR, kendaraan, pinjaman | 5% |
| Uang pribadi | Suami dan istri sesuai kesepakatan | 5% |
| Hiburan/sosial | Rekreasi, donasi, sosial | 5% |
| TOTAL | Persentase ilustratif, dapat diubah pengguna | 100% |

## 2.3 Aturan alokasi

- Persentase semua pos aktif harus tepat 100% jika menggunakan alokasi penuh.

- Nominal alokasi = pendapatan tersedia × persentase pos / 100.

- Pendapatan baru yang terkonfirmasi memicu alokasi otomatis.

- Pendapatan yang belum diterima tidak dihitung sebagai saldo tersedia.

- Setiap alokasi memiliki periode anggaran dan idempotency key untuk mencegah alokasi ganda.

- Perubahan persentase berlaku ke depan; histori periode terdahulu tidak dimutasi.

- Sediakan status alokasi: belum dialokasikan, teralokasi, sebagian dipindahkan, atau selesai.

- Budget allocation bukan otomatis cash expense; transaksi pemindahan ke rekening/pos harus dibedakan dari pengeluaran konsumtif.

# 3. Functional Requirements

## 3.1 Dashboard

- Total pendapatan keluarga periode aktif, total pengeluaran, saldo seluruh rekening, dana darurat, nilai pasar investasi, P/L investasi, total utang, kekayaan bersih, anggaran tersisa, dan cashflow.

- Grafik pendapatan vs pengeluaran, alokasi anggaran, net worth, dana darurat, dan performa portofolio.

- Filter periode, rekening, kategori, pemilik, dan pos anggaran.

- Dashboard harus mengambil data dari database, bukan angka statis.

## 3.2 Pendapatan

| Field | Keterangan |
| --- | --- |
| Tanggal | Tanggal penerimaan |
| Nama / sumber | Gaji, bonus, THR, bisnis, freelance, lainnya |
| Penerima | Suami / istri / bersama |
| Nominal | Decimal / IDR |
| Rekening tujuan | Relasi ke account |
| Periode anggaran | Relasi periode |
| Keterangan dan status | Draft / terkonfirmasi / koreksi |

- CRUD pendapatan, recurring income, riwayat, dan pencarian.

- Saat confirmed: tambah saldo rekening, hitung income household, memicu alokasi otomatis, refresh dashboard/report.

- Koreksi harus membalik atau menyesuaikan allocation ledger dan tercatat di audit log.

## 3.3 Pos Anggaran

- CRUD pos, subkategori, warna/ikon, persentase, prioritas, batas pengeluaran, aktif/nonaktif.

- Tampilkan budget awal, realisasi, saldo, persentase penggunaan, dan status normal/mendekati batas/melebihi.

- Mendukung persentase alokasi; nominal alokasi hasil hitung otomatis.

## 3.4 Dana Darurat

Target default: enam bulan pengeluaran wajib. Rumus target dana darurat = pengeluaran wajib bulanan × 6. Pengeluaran wajib harus dapat dikonfigurasi.

- Tampilkan target, saldo saat ini, progress, kekurangan, setoran, penarikan, dan histori.

- Dana darurat terpisah dari tabungan tujuan biasa.

- Penarikan meminta alasan; saldo mengikuti transaksi aktual.

- Notifikasi saat saldo turun dan reminder mengisi ulang.

## 3.5 Investasi dan live market valuation

Instrumen yang didukung: saham, reksa dana, emas, SBN (ORI/SR/SBR/ST), obligasi pemerintah/korporasi, serta instrumen tambahan yang dapat dimasukkan manual.

| Data instrumen/transaksi | Keterangan |
| --- | --- |
| Nama dan kode | Nama aset, ticker/kode |
| Jenis dan pemilik | Saham/reksa dana/emas/SBN/obligasi; suami/istri/bersama |
| Platform | Broker, bank, atau aplikasi |
| Tanggal dan aksi | Buy, sell, top-up, withdrawal, dividend, coupon, fee, correction |
| Harga beli dan jumlah | Harga/unit, unit/lot/gram/nominal |
| Biaya | Fee beli/jual |
| Harga terkini | Provider live/delayed/last available/manual |
| Timestamp dan sumber | Waktu update dan nama sumber/provider |
| Nilai pasar dan P/L | Dihitung sistem |

### 3.5.1 Live market data requirements

- Saham: gunakan penyedia data IDX yang sah dan sesuai lisensi; real-time/delayed bergantung provider.

- Reksa dana: NAV/NAB terbaru, umumnya harian.

- Emas: update sesuai provider harga emas.

- SBN dan obligasi: harga pasar sekunder/estimasi hanya jika sumber mendukung; nilai nominal dan nilai pencairan harus dibedakan.

- Market data adapter harus membuat provider dapat diganti tanpa perubahan besar di domain aplikasi.

- Label harga wajib: Live, Delayed, Last Available, atau Manual. Jangan menyebut harga live jika data delayed/closing/last available.

- API keys disimpan server-side. Terapkan caching, validation, timestamp, histori harga, retry, dan fallback harga terakhir yang valid/manual.

- Tanpa provider/API key, fungsi manual input tetap berjalan dan status data jelas.

### 3.5.2 Perhitungan investasi

Modal = total (jumlah unit × harga beli) + biaya pembelian. Nilai pasar = jumlah unit tersisa × harga pasar terkini. Unrealized P/L = nilai pasar − cost basis tersisa. Return % = unrealized P/L / cost basis tersisa × 100%.

Realized P/L penjualan dihitung dari hasil jual dikurangi cost basis unit yang dilepas dan biaya penjualan. Gunakan metode cost basis yang konsisten (misalnya weighted average atau FIFO) dan jadikan konfigurasi domain yang jelas. Dividen, kupon, distribusi, dan bunga dicatat terpisah agar tidak dihitung ganda.

- Dashboard investasi: modal, nilai pasar, unrealized/realized P/L, total return, komposisi, performa per instrumen/jenis/pemilik, histori nilai.

- Input buy/sell dan lot-level tracking; top-up/withdrawal; dividend/coupon; fees; correction.

- Target investasi, progress, kontribusi, dan simulasi return dengan disclaimer bukan jaminan.

## 3.6 Pengeluaran

- Catat tanggal, deskripsi, kategori, pos anggaran, nominal, rekening sumber, pelaku (suami/istri), metode pembayaran, bukti opsional, catatan.

- Kategori default: groceries, makanan, utilitas, transportasi, pendidikan, kesehatan, asuransi, rumah, hiburan, personal suami/istri, cicilan, sosial/donasi, lainnya.

- Recurring transaction, search/filter, edit/cancel, attachment, export.

- Budget monitoring dan peringatan ketika batas mendekati atau terlampaui.

## 3.7 Rekening dan dompet

- Multi-account: rekening suami, istri, bersama, dana darurat, investasi, tunai, e-wallet, lainnya.

- Field: nama, jenis, pemilik, bank, saldo awal, saldo saat ini, status.

- Tambah/edit/nonaktifkan rekening, transfer internal, mutasi, rekonsiliasi, ringkasan saldo.

- Transfer internal bukan income/expense dan tidak mengubah net worth total.

## 3.8 Utang dan cicilan

- Jenis: KPR, kendaraan, bank, pribadi, kartu kredit, paylater, lainnya.

- Field: kreditur, nilai awal, sisa utang, bunga, tenor, cicilan, jatuh tempo, rekening pembayaran, status.

- Jadwal pembayaran, reminder, histori cicilan, bunga, pokok, pelunasan, simulasi pelunasan lebih awal.

- Pokok pembayaran mengurangi liabilitas; bunga adalah biaya. Dashboard menampilkan total awal, sisa, cicilan bulanan, bunga, due date, progress.

## 3.9 Tujuan keuangan

- Target rumah, kendaraan, pendidikan, pensiun, liburan, modal usaha, renovasi, net worth.

- Nama, target nominal, tanggal, prioritas, saldo terkumpul, pos sumber, kontribusi bulanan, progress, simulasi.

- Progress = saldo terkumpul / target × 100%.

## 3.10 Laporan

- Laporan income suami/istri/household; expense; cashflow; budget vs actual; investment; emergency fund; debt; account; net worth; goals.

- Periode harian, mingguan, bulanan, triwulan, tahunan, custom.

- Export PDF, XLSX, CSV.

## 3.11 Notifikasi

- Budget mendekati/melebihi limit.

- Cicilan mendekati jatuh tempo.

- Harga investasi gagal update atau stale.

- Dana darurat berkurang/di bawah target.

- Reminder pendapatan atau recurring transaction.

# 4. User Roles & Transparency

Suami dan istri adalah household members dengan hak akses setara. Semua data pendapatan, pengeluaran, rekening, investasi, utang, laporan, dan pengaturan dapat dilihat. Tidak boleh ada penghapusan transaksi pasangan secara diam-diam; semua perubahan dicatat dalam audit log.

# 5. Database Architecture

| Tabel | Fungsi utama |
| --- | --- |
| households | Entitas keluarga |
| users | Akun pengguna |
| household_members | Keanggotaan dan akses |
| income_sources | Master sumber pendapatan |
| incomes | Transaksi pendapatan |
| budget_periods | Periode anggaran |
| budget_categories | Pos/subkategori anggaran |
| budget_allocations | Persentase dan nominal alokasi |
| accounts | Rekening/dompet |
| transactions | Transaksi keuangan ledger |
| transfers | Transfer antar rekening |
| emergency_funds | Target dana darurat |
| emergency_fund_transactions | Setoran/penarikan dana darurat |
| investment_instruments | Master instrumen |
| investment_transactions | Buy/sell/fee/dividend/coupon |
| investment_lots | Cost basis dan unit tersisa |
| market_prices | Histori harga, provider, timestamp, status |
| investment_income | Dividen, kupon, distribusi |
| debts | Data utang |
| debt_payments | Pembayaran pokok/bunga |
| financial_goals | Tujuan keuangan |
| recurring_transactions | Transaksi berulang |
| notifications | Notifikasi |
| audit_logs | Audit perubahan |

Semua tabel finansial harus memiliki household_id. Gunakan UUID primary key, NUMERIC/DECIMAL untuk nominal, timestamp untuk transaksi, PostgreSQL transaction untuk operasi saldo, RLS, soft-delete bila diperlukan, dan audit log. Jangan gunakan floating point untuk perhitungan uang.

# 6. Technical Architecture & Stack

| Layer | Rekomendasi |
| --- | --- |
| Frontend | Next.js + React + TypeScript |
| UI | Tailwind CSS + shadcn/ui |
| Backend & Auth | Supabase Auth + server-side services |
| Database | PostgreSQL / Supabase |
| Security | Row Level Security (RLS), server validation |
| Charts | Recharts |
| Deployment | Vercel |
| Exports | ExcelJS / jsPDF |
| Market data | Provider adapter; API keys server-side |

Arsitektur market data: Investment module → Market Data Service → provider adapter (IDX equities, NAV mutual funds, gold, bond/SBN) → validation → market_prices storage → portfolio valuation engine → P/L → dashboard.

# 7. UI/UX Requirements

- Style premium fintech, minimal, clean, mudah dibaca.

- Palet: navy blue, emerald green, off-white/light gray.

- Font: Inter atau Plus Jakarta Sans.

- Responsive desktop/tablet/mobile; sidebar desktop dan navigation mobile.

- Nominal IDR format Indonesia, date locale Indonesia.

- Navigasi: Dashboard, Pendapatan, Anggaran, Pengeluaran, Rekening, Dana Darurat, Investasi, Utang & Cicilan, Tujuan Keuangan, Laporan, Pengaturan.

- Masing-masing halaman harus memiliki loading, empty, error, success states.

- Data display cards/charts harus bersumber dari database.

# 8. Non-Functional Requirements

| Kategori | Requirement |
| --- | --- |
| Security | Authentication, hashing aman, RLS, API secrets server-only, validation, XSS/SQLi protection, session management |
| Performance | Dashboard target <3 detik pada kondisi normal; pagination; query optimization; caching |
| Reliability | Atomic DB transactions; idempotent allocation; retry provider; fallback price |
| Data integrity | Ledger consistency, no double-counting, audit log, reconciliations |
| Usability | Responsive, simple transaction forms, search/filter, Indonesian IDR format |
| Backup | Database backup berkala dan prosedur restore yang diuji |
| Extensibility | Modular provider adapters, household-ready, new assets/categories support |

# 9. Business Rules

- Income suami dan istri dihimpun sebagai household income tetapi sumber tetap dibedakan.

- Confirmed income memicu automatic allocation.

- Total allocation percentages = 100% saat full allocation aktif.

- Allocation menggunakan income tersedia, bukan income yang belum diterima.

- Allocation harus idempotent dan tidak boleh terduplikasi.

- Target emergency fund default enam bulan pengeluaran wajib.

- Investment valuation menggunakan price dengan status/source/timestamp yang eksplisit.

- Market price unavailable: fallback ke last valid/manual dan beri label.

- Internal transfers bukan income/expense.

- Investasi bukan expense konsumtif; aset dicatat di net worth.

- Debt principal mengurangi liability; interest merupakan expense.

- Net worth = total assets − total liabilities; tidak boleh double-count.

- Historical allocation rules tidak mengubah ledger masa lalu.

- Semua transaksi perubahan dan koreksi tercatat audit log.

- Household data hanya accessible oleh anggota yang authorized.

# 10. Acceptance Criteria

- Suami dan istri dapat login ke household yang sama dengan akses setara.

- Pendapatan masing-masing tercatat dan household total dihitung.

- Alokasi otomatis terjadi setelah income confirmed dan tidak duplikat.

- Persentase alokasi divalidasi menjadi 100% untuk mode full allocation.

- Pengeluaran terhubung ke pos dan rekening serta memengaruhi saldo dengan benar.

- Dana darurat menghitung target 6 × pengeluaran wajib dan progress.

- Investasi dapat input instrument, buy/sell, price, units, fees, income distribution.

- Portfolio P/L dihitung dari cost basis dan market price yang valid.

- Market prices memiliki source, timestamp, status; manual fallback jelas.

- Transfer internal tidak mengubah household income/expense/net worth.

- Debt schedule membedakan pokok dan bunga.

- Dashboard dan laporan dinamis berdasarkan data database.

- Export PDF/XLSX/CSV berfungsi.

- RLS melindungi household data; audit log mencatat perubahan.

- Backup, error handling, dan provider failure fallback diuji.

# 11. MVP & Roadmap

| Phase | Scope | Priority |
| --- | --- | --- |
| Phase 1 — Foundation | Auth, household, DB schema, RLS, audit log | P0 |
| Phase 2 — Core Finance | Income, allocation, categories, expense, accounts, transfers | P0 |
| Phase 3 — Security & Investment | Emergency fund, portfolio, transactions, market price provider adapter/manual fallback | P0 |
| Phase 4 — Planning & Reports | Debt, goals, reports, net worth, exports, notifications | P1 |
| Phase 5 — QA & Deploy | Security tests, calculation tests, backup/restore, production deployment | P0 |

# 12. Explicit Out of Scope / Constraints

- Automatic bank synchronization unless an authorized banking provider and credentials are separately configured.

- Guaranteed live market price for every asset; availability depends on data provider and license.

- Financial advice or guaranteed-return projections.

- Dummy data may be used only in demo/development and must be clearly labeled.

# 13. Final Product Definition

Family Finance Management System adalah website responsive untuk pengelolaan keuangan rumah tangga berbasis joint finance, dengan automatic percentage budget allocation, transparansi suami-istri, multi-account, emergency fund target enam bulan, investment portfolio valuation berdasarkan live/latest available market data, debt management, financial goals, reports, dan household net worth.

Dokumen ini menjadi baseline spesifikasi produk. Keputusan provider harga pasar, lisensi, akses API, dan detail konfigurasi deployment perlu ditentukan saat implementasi.
