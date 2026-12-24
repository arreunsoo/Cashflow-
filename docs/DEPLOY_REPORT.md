# Laporan Deploy Production — Cashflow versi link

## Redeploy 2026-12-08 (sore) — NAV BAWAH: perbaiki pemotongan + kotak ala Library

Koreksi owner dari screenshot HP (halaman Pendapatan, 16:25): "ini
kok belom berubah" — tombol "Dashboard" TERPOTONG di tepi kiri
(ikon kepotong, label tampil "Das…ard") dan gaya nav masih pil
pucat ber-chip lingkaran kecil, bukan tombol kotak membulat besar
seperti Library.

| Langkah | Status | Bukti |
|---|---|---|
| Akar masalah | ✅ | Nav lama = `fixed inset-x-3` + flex `justify-between`, tiap item `flex-1` TANPA `min-w-0` dan label `whitespace-nowrap` 10px: item tidak bisa menyusut di bawah lebar kontennya, sehingga bar meluber keluar viewport dan tombol pertama terpotong di tepi kiri |
| Kontainer anti-overflow | ✅ | Kontainer kini `fixed inset-x-0 bottom-0` selebar viewport + `padding-bottom: calc(0.75rem + safe-area)`; di dalamnya pembungkus `px-3` simetris dan bar `mx-auto w-full max-w-md` — bar tidak pernah lebih lebar dari layar |
| Bagi rata grid | ✅ | Bar = `grid grid-cols-5 gap-1.5`; tiap tombol `min-w-0` sehingga kelima tombol menyusut rata; label tanpa `truncate`/`whitespace-nowrap`/`overflow-hidden` — ikon + label selalu utuh |
| Gaya PERSIS Library | ✅ | Tiap tombol kotak membulat `rounded-[20px]` memenuhi tinggi bar (bar `rounded-[26px]`, latar sage `#f0f5e2`, satu `shadow-pop`): ikon 22px di atas + label di bawah; pastel per menu (Dashboard sage `#e9f4e6`, Pendapatan mint `#e3f5ec`, Pengeluaran rose `#fdeef0`, Rekening biru muda `#e9f2fc`, Lainnya honey `#fdf3da`); AKTIF tetap `bg-brand-700` fern pekat + ikon/label putih + `shadow-btn-emerald`. Clearance konten `pb-[calc(10rem+safe-area)]` tidak berubah (konten tidak tertutup nav) |
| Cek shell lain | ✅ | Grep `w-screen`/`100vw`/margin negatif/`inset-x-` di seluruh `src/`: satu-satunya temuan lain `-mx-4` pada bilah tab sticky di `ui.tsx` — terkungkung di dalam padding `<main>` (full-bleed terkendali, bukan overflow viewport); sidebar desktop & tile lembar Menu sudah `min-w-0` |
| QA | ✅ | Lint bersih; typecheck bersih; tes Node **395 lulus 0 gagal** (+12 asersi regresi B7: kontainer `inset-x-0`, bar `max-w-md`+`grid-cols-5`, tombol `min-w-0`, tanpa kelas pemotong label, tanpa `rounded-full` di blok nav, radius 20/26px, Lainnya honey, + uji logika layout lebar kolom ≥ label terpanjang "Pengeluaran" pada viewport 360/375/390/412/430px); build production bersih |
| Redeploy production | ✅ | Deployment `cashflow-io5p2m8se` status **Ready**, target production, alias https://cashflow-delta-virid.vercel.app |
| Smoke test live | ✅ | `/login` → 200, judul "Cashflow — Keuangan Keluarga"; CSS live terbukti memuat aturan nav baru: `.grid-cols-5{repeat(5,minmax(0,1fr))}`, `.rounded-[20px]`, `.rounded-[26px]`, `.max-w-md{28rem}`, `.inset-x-0`, `.min-w-0`. Verifikasi piksel final tetap oleh owner dari HP-nya |

## Redeploy 2026-12-08 (sore) — PARITAS VISUAL penuh mirror Library

Perintah owner (marah, dari 4 screenshot berdampingan Library vs
link): "UI UX NYA AJA BEDA, FITURNYA JUGA BEDA" + "ikuti seperti di
library". Audit paritas sebelumnya hanya menyamakan daftar fitur di
kode; kali ini TAMPILAN link dirombak agar MIRROR Library:

| Area | Perubahan mengikuti Library |
|---|---|
| Shell/header | Header bar mobile (ikon mata + ikon "♪" salah render sebagai not musik) DIHAPUS total. Judul halaman besar dari PageTitle tiap halaman, persis Library |
| Navigasi bawah | Dashboard, Pendapatan, Pengeluaran, Rekening, Lainnya (bukan Ringkasan/Sampingan/Anggaran); gaya tombol pil berwarna dipertahankan |
| Lembar menu | Judul "Menu" (bukan "Menu lainnya"), grid 3 KOLOM tile persegi besar (chip ikon di atas, label di bawah), 16 tile urutan persis Library, tinta per tile mengikuti Library (sage/mint/rose/biru muda/lime/ungu muda/amber/peach/pink/krem/teal). Tombol "Keluar" DIHAPUS dari lembar — Keluar tinggal di Pengaturan (sudah ada di sana) |
| Dashboard | Judul "Dashboard"; pil "Sembunyikan" + pil "Sebagai <nama pasangan akun login>" (dari membership role/display_name, bukan switcher); hero Library: "Kekayaan bersih" + angka raksasa + "Aset RpX – utang RpY" + dropdown Periode di dalam hero + dua kartu kaca "Masuk <bulan>" (rincian Gaji & lain • Sampingan) dan "Keluar" + "Arus kas bersih: RpX" + pil "Impor Jurnal"; kartu "Catat cepat" (teks + Suara, parser bersama dengan Pengeluaran; pendapatan masuk draf) tepat di bawah hero; grid kartu KPI kecil DIGANTI kartu daftar "Sekilas periode" (semua angka lama tetap tampil sebagai baris); seksi lanjutan (skor kesehatan, jatah aman, tren, alokasi, pengeluaran 7 hari, sampingan per stream, komposisi, performa, anggaran per pos, dana darurat) dipertahankan |
| Halaman lain | Semua sudah memakai pola bersama (PageTitle besar, kartu pastel Fern radius besar, SectionTabs, tombol pil) — diverifikasi konsisten; label "Impor Jurnal" diseragamkan (bukan "Import Jurnal") |

| QA | Status | Bukti |
|---|---|---|
| Lint & typecheck | ✅ bersih | `next lint` tanpa peringatan; `tsc --noEmit` bersih |
| Tes Node | ✅ **383 lulus, 0 gagal** | 6 asersi B2/B5 lama ditulis ulang ke acuan visual Library terbaru + 7 asersi B6 baru (judul "Menu", tanpa header bar ikon, hero Library, Catat cepat di dashboard, pil Sebagai/Sembunyikan, tanpa grid KPI, Sekilas periode) |
| Tes SQL dari DB kosong | ✅ lulus semua | Termasuk konkurensi; tanpa migrasi baru (perubahan tampilan murni) |
| Build production | ✅ bersih | Bundle production memuat komposisi baru ("Catat cepat", "Sekilas periode", grid-cols-3, `title:"Menu"`) dan URL Supabase production (bukan URL mock QA) |
| Redeploy production | ✅ | Deployment `cashflow-kpfm1a4em` status **Ready**, alias https://cashflow-delta-virid.vercel.app |
| Smoke test live | ✅ | `/` → 307 ke `/login`; `/login` → 200, judul "Cashflow — Keuangan Keluarga"; CSS live memuat tinta tile Library baru (`#e9f4e6`, `#f2f8dd`, `#fdeef6`, `#e5f5f1`) + hero fern `#113a23` |

Catatan jujur QA visual: tangkapan layar piksel dari browser di VM
ini TIDAK bisa diambil — Chromium image VM menolak navigasi ke
alamat lokal (ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS, kebijakan
Local Network Access build hardened) dan unduhan Chromium pengganti
diblokir kebijakan runtime; server mock Supabase lokal sempat
disiapkan untuk login uji tetapi perambannya yang terblokir.
Verifikasi visual dilakukan pada level struktur & bundle (asersi
B6 + CSS live), dan verifikasi piksel final tetap oleh owner dari
HP-nya seperti biasa — bila masih ada selisih tampilan, kirim
screenshot-nya dan akan disamakan lagi titik itu juga.

## Redeploy 2026-12-08 (malam) — PARITAS FITUR mengikuti Library

Perintah owner: "SAMAKAN SEMUA FITUR" + penegasan "ikuti seperti di
library" (Library = acuan nama/struktur/perilaku; daftar union =
cek kelengkapan). Audit lengkap: `docs/PARITY_AUDIT.md` (34 item).

| Langkah | Status | Bukti |
|---|---|---|
| Migrasi 0012 (`0012_parity.sql`): nama suami/istri + RPC Backup & Pulihkan | ✅ | Diterapkan ke production via Management API (HTTP 201); terverifikasi: 2 kolom baru, 3 fungsi, helper restore terkunci dari role API |
| Diubah mengikuti Library | ✅ | Menu "Dashboard"→"Ringkasan" (+ judul halaman), "Impor Jurnal"→"Import Jurnal", nav bawah mobile = Ringkasan/Pendapatan/Sampingan/Anggaran + Lainnya, bagian Harga pasar berisi status provider per kelas aset |
| Ditambahkan ke link | ✅ | Backup & Pulihkan in-app (ekspor JSON seluruh household + pulihkan pratinjau & konfirmasi ketik "PULIHKAN", atomik), nama suami & istri (label penerima dinamis), tab Berulang terpusat di Pengaturan, pencarian Pendapatan, filter + komposisi per jenis aset di Investasi, dialog Simulasi Tujuan, kartu Pengeluaran 7 hari terakhir + rincian sampingan per stream di Ringkasan |
| QA penuh | ✅ | Lint bersih; typecheck bersih; tes Node **376 lulus 0 gagal** (+17 asersi B5); tes SQL dari DB kosong (migrasi 0001–0012) lulus semua termasuk skenario baru S31 backup/restore (13 asersi) + konkurensi; skrip backup/restore pg_dump LULUS; build production bersih |
| Redeploy production | ✅ | Deployment `cashflow-ois8kwk1e` target production, alias https://cashflow-delta-virid.vercel.app |
| Smoke test live | ✅ | `/` → 307 ke `/login`; judul "Cashflow — Keuangan Keluarga"; CSS live memuat token Fern (#113a23, #f2f8e9) + `color-scheme:light` (terkunci terang); bundle memuat fitur baru. Verifikasi visual final tetap oleh owner dari HP-nya |

Catatan jujur: foto struk di Storage TIDAK ikut file backup JSON
(hanya path-nya) — sama seperti Library; akun/anggota/notifikasi/
audit tidak ditimpa restore. Kunci API harga tetap di env server
(aturan keamanan PRD), bukan ditempel di aplikasi seperti Library.

## Redeploy 2026-12-08 (malam) — "rapihkan, beri warna, ubah tombolnya"

Perintah owner dari tangkapan layar production (Dashboard + lembar
Menu lainnya versi link):

| Langkah | Status | Bukti |
|---|---|---|
| Rapihkan: nav bawah melayang menutupi kartu konten | ✅ | Clearance bawah `<main>` mobile kini `pb-[calc(10rem+env(safe-area-inset-bottom))]` (tinggi pil nav + jarak + safe-area + ruang lega) — elemen terakhir tiap halaman selalu bisa ter-scroll penuh ke atas nav; nav juga disembunyikan selama lembar Menu lainnya terbuka |
| Beri warna: tile Menu lainnya seragam pucat | ✅ | `MENU_TINT` kini peta eksplisit per menu: pastel lembut berbeda (amber sampingan, violet anggaran, sky dana darurat/rekening, fern investasi, rose utang, blue patungan, teal kalender, pink tujuan, indigo laporan, lime impor, orange notifikasi, clay pengaturan) + chip ikon lebih pekat serasi; tombol Keluar rose tetap |
| Ubah tombolnya + label terpotong | ✅ | Nav bawah = tombol pil berwarna: nonaktif chip ikon pastel per menu, aktif pil PENUH `bg-brand-700` + ikon/label putih + `shadow-btn-emerald`; label nav `whitespace-nowrap` 10px agar muat; tile menu seragam `min-h-[68px]`, label `break-words` terbungkus penuh ("Pengaturan" tidak lagi terpotong di tepi); 0 `truncate` di seluruh src |
| QA | ✅ | Lint bersih; typecheck bersih; tes Node **359 lulus 0 gagal** (5 asersi regresi B2 baru: tinta tile per menu, aktif nav pekat, clearance calc, nav tersembunyi saat lembar terbuka, tile seragam+break-words); build bersih |
| Verifikasi env Production | ✅ | 3 env var tetap terpasang (nama terverifikasi via `vercel env ls production`; nilai tidak ditampilkan) |
| Redeploy production | ✅ | Deployment `cashflow-nl7zix3k3` status **Ready**, target production, alias https://cashflow-delta-virid.vercel.app |
| Smoke test live | ✅ | `/` → 307 ke `/login`; `/login` → 200, judul "Cashflow — Keuangan Keluarga"; CSS live memuat hex tile baru (`#fdf6e0`, `#f4f1fd`, `#edf6fc`, `#f6f0e8`) + `padding-bottom:calc(10rem + env(safe-area-inset-bottom))`. Verifikasi visual piksel final tetap oleh owner dari HP-nya |


Tanggal: 2026-12-08. Dilaksanakan atas persetujuan penuh owner
(token Supabase via Secure Vault; instruksi "langsung deploy saja").

## Redeploy 2026-12-08 (sore) — register warna final FERN + font + animasi

Perintah owner dari tangkapan layar production, disusul dua koreksi
arah (tinta pekat → Priyanida) hingga ketetapan FINAL: **register
warna FERN** sesuai panduan Figma pilihan owner ("jgn samain
warnanya kyk Priyanida") — elegan, saturasi lembut, tidak over.

| Langkah | Status | Bukti |
|---|---|---|
| Token warna di sumbernya (tailwind.config + globals.css + ui.tsx + Shell.tsx) | ✅ | Palet brand = hijau fern; latar gradasi pastel sage `#f2f8e9` → `#e4efce` → krem `#faf0cd`; hero hijau fern dalam `#0a1f13→#113a23→#1e7040` + cahaya amber; kartu putih/krem bertinta pastel lembut; tombol primer & tab aktif pil nyaris hitam `#161c19`; badge bertinta lembut; navigasi & tile menu SATU keluarga sage/fern (tanpa pelangi); label tile menu terbungkus penuh (tanpa truncate) |
| Font diperjelas | ✅ | Bobot isi bawaan medium 500; slate-500/600 dipergelap (`#4b5a51`/`#3e4c45`); teks kecil slate-400 dihilangkan dari teks isi; verifikasi kontras WCAG 29/29 pasangan teks/latar lulus (teks utama 13–15:1, sekunder 6,1–8,7:1, badge & chip ≥4,5:1) |
| Animasi diperluas | ✅ | Baris daftar & tile menu stagger `.anim-row` (38 baris), angka StatCard count-up (`useCountUp`), bar progres animasi transform scaleX, umpan balik sukses/gagal `.feedback-in`, hover-lift kartu klikabel, kilau skeleton; semua transform/opacity & mati pada prefers-reduced-motion |
| QA | ✅ | Lint bersih; typecheck bersih; tes Node 228 lulus 0 gagal (asersi B2 diperbarui ke register Fern); build bersih 23/23 halaman |
| Verifikasi env Production | ✅ | 3 env var tetap terpasang (nama terverifikasi via `vercel env ls production`; nilai tidak ditampilkan) |
| Redeploy production | ✅ | Deployment `cashflow-p8312zisz` status **Ready**, target production, alias https://cashflow-delta-virid.vercel.app |
| Smoke test live | ✅ | `/` → 307 ke `/login`; `/login` → 200, judul "Cashflow — Keuangan Keluarga", form kata sandi tampil; CSS live mengandung token Fern baru (`#e4efce`, `#113a23`, `#f0f5e2`, `.anim-row`) dan 0 sisa hex teal/Priyanida. Verifikasi visual piksel final tetap oleh owner dari HP-nya |

## Hasil per langkah

| Langkah | Status | Bukti |
|---|---|---|
| Verifikasi access token Supabase | ✅ | Management API `GET /v1/organizations` → HTTP 200; organisasi "arreunsoo's Org" |
| Buat project Supabase "cashflow" | ✅ | HTTP 201; ref `wkmkssejuhhiunhlijai`; region ap-southeast-1 (Singapore); status ACTIVE_HEALTHY. Password DB dibuat acak kuat dan disimpan HANYA di `.env.production.local` lokal (gitignore, mode 600) |
| Migrasi 0001–0009 berurutan | ✅ | Semua HTTP 201 via Management API SQL endpoint |
| Verifikasi skema | ✅ | 26 tabel public, **26/26 RLS aktif**, 21 fungsi, bucket storage `receipts` ada; households/accounts/transactions/incomes/budget_categories = 0 baris (tanpa data dummy) |
| API keys & env Vercel | ✅ | anon + service_role diambil via API; 3 env var Production terpasang & terverifikasi via Vercel REST API (`NEXT_PUBLIC_SUPABASE_URL` menunjuk project baru; anon "plain", service_role "sensitive") |
| Project Vercel "cashflow" + deploy | ✅ | Build bersih; Production: https://cashflow-delta-virid.vercel.app |
| Konfigurasi Auth | ✅ | `site_url` + redirect allow-list diarahkan ke URL production; email sign-in aktif; konfirmasi email wajib; `disable_signup=false` sesuai desain (owner mendaftar pertama kali; akun nyata "nanti saja" per owner — setelah akun owner + pasangan dibuat, nonaktifkan sign-up publik di Supabase Auth) |
| Smoke test production | ✅ | `/` → 307 ke `/login`; `/login` → 200, judul "Cashflow — Keuangan Keluarga", form Email/Kata sandi/Masuk + tautan Daftar & Lupa kata sandi tampil; Auth service Supabase merespons (401 tanpa apikey, sesuai harapan) |

Catatan smoke test: satu probe REST langsung dari VM (root REST
dengan anon key) mengalami timeout baca di jaringan VM; bukan
kegagalan aplikasi — halaman production, Management API, dan skema
terverifikasi normal. Verifikasi visual piksel di perangkat tetap
ranah owner seperti catatan Phase 5.

## URL production

**https://cashflow-delta-virid.vercel.app**

## Risiko / catatan tersisa

1. Sign-up publik masih TERBUKA sampai owner membuat akun pertama
   (by design, pola Priyanida). Segera setelah akun owner + pasangan
   dibuat: matikan sign-up publik di Supabase Dashboard → Auth.
2. Storage lampiran (`receipts`) — policy terpasang dari migrasi
   0004; uji upload pertama dilakukan setelah akun owner aktif
   (risiko lama Phase 5, kini bisa diuji begitu ada akun).
3. Access token Supabase yang dipakai bersifat legacy/full-access —
   owner dapat mencabutnya dari Supabase → Account → Access Tokens
   setelah deploy ini; pencabutan tidak memengaruhi aplikasi yang
   sudah berjalan.
4. Risiko non-blocker Phase 5 lainnya tetap berlaku (PDF via cetak
   browser; jendela 300 transaksi di `useAppData`; kode undangan
   tanpa rate-limit aplikasi).

---

## Update 2026-12-08 — 9 fitur SAVVR + harga live + penyisiran bug

Atas persetujuan owner (daftar perbandingan SAVVR; #5 asisten AI TIDAK
dipilih):

**Fitur baru (migrasi 0010 + 0011):** (1) Piutang/talangan di menu
"Utang & Piutang" (RPC lend_money/receive_receivable_payment; piutang =
aset di household_net_worth tanpa dobel hitung); (2) Split bill
"Patungan" (bagi rata/persen/per-item, pajak & service proporsional,
RPC settle_split_share); (3) Scan struk OCR tesseract.js (ind) client-
side + foto terlampir; (4) Catat cepat teks (parser Bahasa Indonesia)
& suara (Web Speech id-ID) — pengeluaran langsung, pendapatan jadi
DRAF; (6) Skor kesehatan 0–100 (komponen transparan) + Kalender
keuangan; (7) Jatah aman harian (tanggal gajian di Pengaturan);
(8) Instrumen kripto + rekening valas (kurs manual/live, balance_idr);
(9) Reaksi ❤️ pasangan + tombol WhatsApp struk talangan (wa.me);
(10) Sembunyikan saldo persisten per pengguna + gamifikasi
(streak mencatat & level kekayaan bersih).

**Harga live (route server /api/market, semua panggilan server-side):**
- Kripto: CoinGecko gratis tanpa kunci — status Live. Terverifikasi
  production (BTC/IDR terambil).
- Valas: Frankfurter (ECB) — status Delayed + sumber/tanggal.
  Terverifikasi production (USD & EUR).
- Saham IDX: Yahoo Finance (jalur TIDAK resmi) — SELALU Delayed,
  sumber ditampilkan. Terverifikasi production (BBCA).
- Emas: MetalPriceAPI — integrasi tertanam; route menjawab 503
  "menunggu kunci" sampai env METALPRICE_API_KEY terisi. Kunci owner
  TERVERIFIKASI VALID lewat connector Secure Vault custom.metalpriceapi
  (panggilan uji HTTP 200, rates XAU+IDR kembali), TETAPI vault hanya
  mengeluarkan surrogate (nilai asli tidak pernah terbuka), sehingga
  env Vercel tidak dapat diisi dari sisi asisten. Owner cukup menempel
  kunci yang sama di Vercel → cashflow → Settings → Environment
  Variables → METALPRICE_API_KEY; harga emas otomatis Live tanpa
  perubahan kode. (Catatan: endpoint MetalPriceAPI di balik Cloudflare
  menolak UA non-peramban/Error 1010 — route sudah memakai UA peramban.)
- Reksa dana & SBN: tetap manual berlabel (tidak ada API terbuka).

**Penyisiran bug menyeluruh (sebelum redeploy ini):** migrasi 0011
menutup celah serius — RPC pembayaran piutang/penyelesaian patungan
kini memvalidasi rekening tujuan (satu household, aktif, IDR;
sebelumnya uang bisa "teleport" ke rekening household lain), piutang
hanya dari rekening IDR, trigger integritas antar-baris split bill &
piutang, policy entry_reactions hanya milik sendiri. calc/quickParse/
marketData diperkeras (NaN/rounding/parser nominal "8.5jt" & "1,2
miliar", sanitasi teks bebas, validasi tanggal kalender, validasi
parameter route + pesan error generik agar kunci tak bocor). UI:
semua `truncate` pada nama dihapus, kebocoran masking saldo valas
diperbaiki, pratinjau patungan disamakan dengan validasi simpan, teks
aplikasi dipangkas app-wide (angka/status/peringatan dipertahankan).
Bukti: 354 tes Node + 167 asersi SQL + backup/restore + build lulus;
smoke production: / → /login 200, /api/market crypto=live,
fx=delayed(ECB), stock=delayed(Yahoo tidak resmi), gold=503 menunggu
kunci. Migrasi production: 0010 & 0011 diterapkan via Management API.
Deployment terakhir: cashflow-8jr0f8ff6 (alias cashflow-delta-virid).

## Mirror penuh Library (2026-12-08 malam)

Perintah owner: "SELURUH KOMPONEN YANG BERADA DI LIBRARY HARUS SAMA
DI LINK LIVE, MULAI DARI IKON, FITUR, FONT, TAMPILAN, ANIMASI DSB"
+ "kurangi tulisan yg tidak perlu". Versi link kini mirror Library:

- Ikon: seluruh ikon = set Lucide Library (LayoutDashboard,
  ArrowDownCircle, ArrowUpCircle, Wallet, Sprout, PiggyBank,
  ShieldCheck, TrendingUp, HandCoins, Users, CalendarDays, Goal,
  BarChart3, FileUp, Bell, Settings + Eye/EyeOff, Zap, Mic, Plus, X,
  Heart, Camera, RefreshCw, dst.). Tidak ada lagi glyph/emoji
  sebagai ikon (dikunci asersi B8; nilai data reaksi tersimpan
  dikecualikan).
- Font: Manrope 400–800; judul 28px extrabold; angka count-up 550ms;
  format "Rp" 0,55em tanpa ",00" (persis komponen Money Library).
- Tampilan: token hex Library persis (gradasi halaman
  #e6efe0→#f1f0df→#faf0d7; hero #173d2c→#1f5138→#2e6b4a; MENU_COLORS
  tile/chip/nav per menu; radius 28px; bayangan satu lapis
  fern-card/fern-float); PageTitle memuat pil Sembunyikan + Sebagai
  seperti Library; Dashboard disusun ulang mengikuti urutan Library
  (hero → Catat cepat draft → Jatah aman + Skor kesehatan → streak →
  Mulai dari sini → grid KPI → Pengingat → Pengeluaran 7 hari
  (batang CSS) → Pendapatan vs pengeluaran (BarChart) + Alokasi);
  tombol aksi pindah dari header ke judul kartu (Pendapatan &
  Pengeluaran); subtitle halaman dihapus semua.
- Animasi: sistem cf-* Library (cf-rise/cf-section/cf-pop/cf-fade/
  cf-bar/cf-progress/cf-navpop/cf-chip/cf-tile + skeleton shimmer),
  reduced-motion menyeluruh.
- Teks dipangkas: 15 subtitle halaman, paragraf penjelas Pengaturan
  (berulang dipersingkat, paragraf household dihapus), sub StatCard
  investasi, beberapa EmptyState dipendekkan. Label/angka/status/
  sumber harga/peringatan 100%/ASUMSI/teks keamanan dipertahankan.
- Deviasi jujur: pil "Sebagai" menampilkan nama akun login (akun
  Supabase nyata, bukan act-as Library); Dashboard mempertahankan
  select filter aktor di header; umpan balik memakai pesan inline
  (bukan toast melayang Library); PDF tetap cetak peramban.
- Bukti: 441 tes Node lulus (B8 baru: pemetaan ikon terkunci +
  larangan glyph), lint bersih, typecheck bersih, build lulus.
  Smoke production: / → 307 → /login 200, judul benar; CSS live
  memuat token Library & sistem cf-*; chunk layout live memuat hex
  MENU_COLORS Library.
- Deployment: cashflow-gy4zkmklv (alias cashflow-delta-virid).
  Tanpa migrasi (murni UI).

## Redeploy 2026-12-11 — SEMUA BAGIAN BISA DIEDIT + kepemilikan investasi langsung

Perintah owner: buat semua bagian Cashflow bisa diedit, termasuk
instrumen saham yang sudah dibeli agar jumlah saham yang dimiliki
bisa langsung dimasukkan. Mirror Library dipertahankan (ikon Pencil
Lucide, Fern lembut, selalu terang, dialog tengah, teks ramping,
nama tidak terpotong).

| Area | Kini bisa diedit langsung |
|---|---|
| Pendapatan & Pemasukan Sampingan | Setiap entri draft/terkonfirmasi/terkoreksi/dibatalkan (tanggal, nominal, sumber/stream, penerima, rekening, status, catatan); stream (nama/penerima/aktif, snapshot entri ikut); jadwal berulang dari tab modul |
| Pengeluaran | Entri aktif/dibatalkan (nominal/rekening/pos/pelaku/status/lampiran) + jadwal berulang |
| Rekening | Rekening (nama/jenis/pemilik/bank/saldo awal/mata uang/kurs/aktif), transfer internal (dua baris ledger berpasangan), penyesuaian saldo |
| Anggaran | Pos/subpos: nama, induk, persen, prioritas, limit, warna, ikon, aktif; siklus induk ditolak |
| Dana Darurat | Konfigurasi (komponen wajib, pengali, rekening penampung) + setiap setoran/penarikan; saldo kronologis tidak boleh negatif |
| Investasi | Instrumen semua jenis; **Ubah kepemilikan**: jumlah unit dimiliki + harga beli rata-rata + total modal (ketiganya sinkron) tanpa mencatat beli satu per satu dan tanpa mengubah saldo rekening; transaksi beli/jual/biaya/koreksi/kepemilikan, dividen/kupon, catatan harga. Riwayat lama dipertahankan, posisi dihitung ulang weighted-average, oversell lewat edit ditolak |
| Utang & Piutang | Utang/piutang + setiap pembayaran (termasuk pindah induk, rekening, catatan); status lunas diturunkan ulang; pembayaran berlebih ditolak |
| Patungan | Tagihan utuh (peserta, item, bagian persis per peserta/item, pajak/service, pembayar, pengeluaran pembayar) + penyelesaian; buat patungan kini atomik satu RPC |
| Tujuan | Tujuan aktif/tercapai/diarsipkan (termasuk aktifkan lagi) + riwayat kontribusi |
| Berulang & Pengaturan | Semua jadwal dari modul dan tab terpusat; nama household, anggota/peran/nama tampilan, nama suami-istri, tanggal gajian, profil |
| Impor Jurnal | Metadata riwayat impor (nama file/format/rekening); catatan hasil impor diedit di Pendapatan/Pengeluaran |
| Notifikasi | Tandai dibaca/belum dibaca (notifikasi bersifat turunan, tidak diedit manual) |

Konsistensi: migrasi `0013_edit_everything.sql` menambah 28 RPC edit
atomik (ledger, alokasi, lot investasi, status lunas, dan audit
berubah dalam satu transaksi), validasi referensi satu household,
audit sebelum/sesudah diperluas (household, anggota, pengaturan,
periode anggaran, dana darurat, lot, reaksi). Edit pendapatan
terkonfirmasi membangun ulang alokasi persis totalnya; penetapan
kepemilikan dicatat sebagai `holding_adjustment` (bukan beli palsu),
penetapan ulang konvergen ke target tanpa menggandakan.

QA: lint bersih; typecheck bersih; tes Node **524 lulus, 0 gagal**
(asersi B9 baru per halaman/RPC); tes SQL dari DB kosong migrasi
0001–0013 lulus semua (skenario S32: edit per jenis catatan +
hitungan manual kepemilikan 1.000 lembar × Rp8.500 = modal
Rp8.500.000, nilai pasar Rp10.000.000, P/L Rp1.500.000; edit beli
lama dan oversell ditolak) + konkurensi confirm_income lulus;
backup/restore pg_dump lulus (35 tabel kembali utuh; skrip
diperbaiki agar memuat migrasi 0010–0013); build production bersih
25 halaman.

Production: migrasi 0013 diterapkan SEBELUM deploy kode via
Management API (HTTP 201) dan terverifikasi baca-saja: 28 RPC edit
ada, kolom `target_cost_basis` + aksi `holding_adjustment` ada,
`portfolio_positions.is_active` ada, RLS 36/36 tabel, anon tidak
bisa execute RPC edit, authenticated bisa. Deployment
`cashflow-q8iftj6qw` status Ready, alias
https://cashflow-delta-virid.vercel.app. Smoke live: /login dan
/investasi (belum login) menampilkan judul "Cashflow — Keuangan
Keluarga" tanpa error. Data owner tidak diubah untuk smoke test;
verifikasi visual final tetap oleh owner dari HP-nya.
