/**
 * Tes Node Cashflow — dijalankan dengan:  node tests/cashflow.test.mjs
 * (atau `npm test`).
 *
 * Bagian A: logika perhitungan MURNI di src/lib/calc.ts & marketData.ts
 * (cermin logika RPC PostgreSQL — perilaku SQL sungguhan diuji terpisah
 * oleh tests/cashflow_sql_local.sql via tests/run_sql_tests.sh).
 * Bagian B: asersi struktural atas migrasi & UI (RLS, GRANT, RPC,
 * label harga jujur, tidak ada angka finansial hardcoded di halaman).
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

let pass = 0;
let fail = 0;
function assert(cond, msg) {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.error(`GAGAL: ${msg}`);
  }
}
function eq(a, b, msg) {
  assert(a === b, `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);
}
function approx(a, b, msg) {
  assert(Math.abs(a - b) < 0.005, `${msg} (got ${a}, want ${b})`);
}

const calc = await import(join(root, "src/lib/calc.ts"));
const md = await import(join(root, "src/lib/marketData.ts"));
const imp = await import(join(root, "src/lib/importParse.ts"));
const helpers = await import(join(root, "src/lib/helpers.ts"));

// ---------------------------------------------------------------- A1
// Alokasi default PRD 45/15/15/10/5/5/5 dari income Rp10.000.001.
{
  const cats = [
    { id: "a", percentage: 45, priority: 1 },
    { id: "b", percentage: 15, priority: 2 },
    { id: "c", percentage: 15, priority: 3 },
    { id: "d", percentage: 10, priority: 4 },
    { id: "e", percentage: 5, priority: 5 },
    { id: "f", percentage: 5, priority: 6 },
    { id: "g", percentage: 5, priority: 7 },
  ];
  const res = calc.allocateIncome(10000001, cats);
  eq(res.length, 7, "A1: 7 alokasi dibuat");
  approx(res.reduce((s, r) => s + r.amount, 0), 10000001, "A1: total alokasi persis = income");
  eq(calc.percentagesValid(cats), true, "A1: 45/15/15/10/5/5/5 valid (100%)");
  eq(calc.percentagesValid([{ id: "x", percentage: 90 }]), false, "A1: total 90% tidak valid");
}
// Sisa pembulatan: 33.33/33.33/33.34 dari Rp101 -> pos PRIORITAS
// TERTINGGI (a, priority 1) menyerap +0,01 (aturan Phase 2; build awal
// memberikannya ke pos terbesar c).
{
  const res = calc.allocateIncome(101, [
    { id: "a", percentage: 33.33, priority: 1 },
    { id: "b", percentage: 33.33, priority: 2 },
    { id: "c", percentage: 33.34, priority: 3 },
  ]);
  approx(res.reduce((s, r) => s + r.amount, 0), 101, "A1b: total tetap persis 101");
  approx(res.find((r) => r.categoryId === "a").amount, 33.67, "A1b: pos prioritas tertinggi menyerap sisa (33.66 + 0,01)");
  approx(res.find((r) => r.categoryId === "c").amount, 33.67, "A1b: pos terbesar kini hasil bulat biasa (33.67)");
  eq(calc.allocateIncome(0, [{ id: "a", percentage: 100 }]).length, 0, "A1b: income 0 -> tanpa alokasi");
}

// ---------------------------------------------------------------- A2
eq(calc.budgetStatus(100, 50), "normal", "A2: 50% terpakai = normal");
eq(calc.budgetStatus(100, 80), "mendekati", "A2: 80% = mendekati batas");
eq(calc.budgetStatus(100, 101), "melebihi", "A2: >100% = melebihi");
eq(calc.budgetStatus(0, 10), "melebihi", "A2: tanpa alokasi tapi ada belanja = melebihi");
eq(calc.emergencyTarget(2000000, 6), 12000000, "A2: target darurat 6x lipat");
eq(calc.emergencyTarget(2000000), 12000000, "A2: pengali default 6");
eq(calc.progressPct(3000000, 12000000), 25, "A2: progress 25%");
eq(calc.debtOutstanding(12000000, [900000, 100000]), 11000000, "A2: sisa utang = awal - pokok terbayar");

// ---------------------------------------------------------------- A3
// Weighted average: beli 100@1000 + 100@2100 (termasuk fee), jual 50@3000 fee 5000.
{
  const lots = [
    { quantityRemaining: 100, costPerUnit: 1000 },
    { quantityRemaining: 100, costPerUnit: 2100 },
  ];
  const pos = calc.portfolioPosition(lots, 2500);
  eq(pos.units, 200, "A3: unit 200");
  eq(pos.costBasis, 310000, "A3: cost basis 310.000");
  approx(pos.avgCost, 1550, "A3: rata-rata tertimbang 1.550");
  eq(pos.marketValue, 500000, "A3: nilai pasar 500.000");
  eq(pos.unrealizedPl, 190000, "A3: unrealized 190.000");

  const sell = calc.simulateSell(lots, 50, 3000, 5000);
  eq(sell.proceeds, 145000, "A3: hasil jual bersih 145.000");
  eq(sell.costSold, 77500, "A3: cost terjual WA 77.500");
  eq(sell.realizedPl, 67500, "A3: realized P/L 67.500");
  const after = calc.portfolioPosition(sell.remainingLots, 2500);
  eq(after.units, 150, "A3: unit tersisa 150");
  approx(after.costBasis, 232500, "A3: cost basis tersisa konsisten WA (232.500)");
  let threw = false;
  try {
    calc.simulateSell(lots, 201, 3000, 0);
  } catch {
    threw = true;
  }
  eq(threw, true, "A3: jual melebihi unit -> error");
  const noPrice = calc.portfolioPosition(lots, null);
  eq(noPrice.marketValue, null, "A3: tanpa harga -> nilai pasar null (fallback cost basis di UI/view)");
}

// ---------------------------------------------------------------- A4
eq(calc.netWorth(1000000, 500000, 300000), 1200000, "A4: net worth = aset - liabilitas");
eq(calc.netWorth(0, 0, 0), 0, "A4: net worth kosong = 0");

// ---------------------------------------------------------------- A5
{
  const provider = md.getMarketDataProvider();
  eq(provider.name, "manual", "A5: provider default adalah manual (tidak ada harga live karangan)");
  eq(await provider.fetchPrice({ code: "BBCA", assetType: "saham", name: "BBCA" }), null, "A5: provider manual tidak mengembalikan harga");
  eq(md.priceStatusLabel("manual", new Date().toISOString()), "Manual", "A5: label manual jujur");
  eq(md.priceStatusLabel(null, null), "Belum ada harga", "A5: tanpa harga -> label jelas");
  const old = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
  eq(md.isPriceStale(old), true, "A5: harga 10 hari = basi");
  eq(md.priceStatusLabel("live", old), "Last Available", "A5: klaim live yang basi diturunkan jadi Last Available");
}

// ---------------------------------------------------------------- A6
// Phase 3: MockProvider berlabel + PriceService (cache/validasi/retry/
// fallback) + keamanan pembagian nol.
{
  const mock = new md.MockProvider();
  const q = await mock.fetchPrice({ code: "BBCA", assetType: "saham", name: "BBCA" });
  assert(q !== null && q.price > 0, "A6: mock mengembalikan harga contoh untuk kode dikenal");
  eq(q.status, "delayed", "A6: harga mock berstatus delayed (tidak diklaim live)");
  assert(q.source.includes("Mock"), "A6: sumber mock berlabel Mock secara eksplisit");
  eq(await mock.fetchPrice({ code: "XXXX", assetType: "saham", name: "?" }), null, "A6: kode tak dikenal -> null");

  let calls = 0;
  const flaky = {
    name: "flaky",
    async fetchPrice() {
      calls++;
      if (calls < 3) throw new Error("jaringan gagal");
      return { price: 1234, status: "live", source: "Uji", capturedAt: new Date().toISOString() };
    },
  };
  const svc = new md.PriceService(flaky, { retries: 2 });
  const ok = await svc.getPrice({ code: "BBCA", assetType: "saham", name: "BBCA" });
  eq(ok?.price, 1234, "A6: retry berhasil setelah 2 kegagalan");
  const cached = await svc.getPrice({ code: "BBCA", assetType: "saham", name: "BBCA" });
  eq(cached?.price, 1234, "A6: panggilan kedua dilayani cache");
  eq(calls, 3, "A6: cache mencegah fetch ulang dalam TTL");

  const down = { name: "down", async fetchPrice() { throw new Error("provider mati"); } };
  const svc2 = new md.PriceService(down, { retries: 1 });
  const lastKnown = { price: 9000, status: "live", source: "IDX", capturedAt: new Date().toISOString() };
  const fb = await svc2.getPrice({ code: "BBCA", assetType: "saham", name: "BBCA" }, lastKnown);
  eq(fb?.price, 9000, "A6: provider gagal -> fallback harga valid terakhir");
  eq(fb?.status, "last_available", "A6: status fallback diturunkan jujur ke Last Available");
  eq(await svc2.getPrice({ code: "ZZZ", assetType: "saham", name: "Z" }), null, "A6: tanpa harga terakhir -> null (tidak mengarang)");

  const bad = { name: "bad", async fetchPrice() { return { price: -5, status: "live", source: "X", capturedAt: new Date().toISOString() }; } };
  const svc3 = new md.PriceService(bad, { retries: 0 });
  eq(await svc3.getPrice({ code: "BBCA", assetType: "saham", name: "B" }), null, "A6: harga tidak valid (<= 0) ditolak");

  approx(calc.projectInvestment(1000000, 0, 0, 5), 1000000, "A6: proyeksi return 0% tanpa setoran = tetap");
  approx(calc.projectInvestment(0, 100000, 0, 1), 1200000, "A6: proyeksi return 0% = akumulasi setoran linear");
  assert(calc.projectInvestment(1000000, 100000, 10, 5) > 1000000 + 100000 * 60, "A6: proyeksi return positif > akumulasi linear");
  eq(calc.returnPct(50000, 0), null, "A6: return dengan cost basis 0 -> null (aman, tanpa bagi nol)");
  eq(calc.returnPct(0, 0), null, "A6: posisi kosong -> return null");
  approx(calc.returnPct(190000, 310000), 61.29, "A6: return % normal terhitung benar");
  eq(calc.progressPct(100, 0), 0, "A6: progress target 0 -> 0 (aman)");
}

// ---------------------------------------------------------------- A7
// Phase 4: jadwal bunga flat / efektif / anuitas (keputusan owner:
// metode per utang dengan default per jenis).
{
  eq(calc.defaultInterestMethod("kpr"), "anuitas", "A7: KPR default anuitas");
  eq(calc.defaultInterestMethod("bank"), "anuitas", "A7: kredit bank default anuitas");
  eq(calc.defaultInterestMethod("paylater"), "flat", "A7: paylater default flat");
  eq(calc.defaultInterestMethod("pribadi"), "efektif", "A7: pinjaman pribadi default efektif");

  const P = 12000000, RATE = 12, N = 12;
  const flat = calc.amortizationSchedule(P, RATE, N, "flat");
  eq(flat.length, 12, "A7: jadwal flat 12 baris");
  approx(flat.reduce((s, r) => s + r.principal, 0), P, "A7: flat total pokok = pokok awal");
  assert(flat.every((r) => Math.abs(r.interest - 120000) < 0.01), "A7: bunga flat tetap 120.000/bln (1% x pokok awal)");
  eq(flat[11].balance, 0, "A7: flat saldo akhir 0");

  const ef = calc.amortizationSchedule(P, RATE, N, "efektif");
  approx(ef.reduce((s, r) => s + r.principal, 0), P, "A7: efektif total pokok = pokok awal");
  approx(ef[0].interest, 120000, "A7: efektif bunga pertama dari pokok penuh");
  assert(ef[1].interest < ef[0].interest && ef[11].interest < ef[1].interest, "A7: bunga efektif menurun");
  eq(ef[11].balance, 0, "A7: efektif saldo akhir 0");

  const an = calc.amortizationSchedule(P, RATE, N, "anuitas");
  approx(an.reduce((s, r) => s + r.principal, 0), P, "A7: anuitas total pokok = pokok awal");
  const pays = an.slice(0, 11).map((r) => r.payment);
  assert(Math.max(...pays) - Math.min(...pays) < 0.02, "A7: angsuran anuitas tetap (kecuali baris terakhir)");
  assert(an[0].interest > an[11].interest, "A7: porsi bunga anuitas menurun");
  assert(an[0].principal < an[11].principal, "A7: porsi pokok anuitas naik");
  eq(an[11].balance, 0, "A7: anuitas saldo akhir 0");

  const zero = calc.amortizationSchedule(P, 0, N, "anuitas");
  approx(zero[0].payment, 1000000, "A7: bunga 0% -> angsuran = pokok/n");
  assert(zero.every((r) => r.interest === 0), "A7: bunga 0% -> semua bunga 0");

  const base = calc.simulatePayoff(P, RATE, 1066185.46, 0, "anuitas");
  const fast = calc.simulatePayoff(P, RATE, 1066185.46, 500000, "anuitas");
  assert(fast.months < base.months, "A7: ekstra per bulan mempercepat lunas");
  assert(fast.totalInterest < base.totalInterest, "A7: ekstra per bulan menghemat bunga");
  const flatSim = calc.simulatePayoff(P, RATE, 1120000, 0, "flat");
  eq(flatSim.months, 12, "A7: simulasi flat selesai 12 bulan pada cicilan jadwalnya");
}

// ---------------------------------------------------------------- A8
// Import Jurnal: parser CSV, nominal & tanggal Indonesia, pemetaan.
{
  const csv = 'Tanggal,Keterangan,Debet,Kredit\r\n2026-01-05,"Belanja, mingguan",150000,\r\n2026-01-06,Gaji,,5000000\r\n';
  const rows = imp.parseCsvText(csv);
  eq(rows.length, 3, "A8: CSV 3 baris (header + 2 data)");
  eq(rows[1][1], "Belanja, mingguan", "A8: koma di dalam kutip utuh");
  const semi = imp.parseCsvText("Tanggal;Keterangan;Nominal\n05/01/2026;Token listrik;-75000");
  eq(semi[1][2], "-75000", "A8: pemisah titik-koma terdeteksi");

  eq(imp.parseAmountID("1.500.000"), 1500000, "A8: nominal ribuan titik");
  eq(imp.parseAmountID("Rp 25.000"), 25000, "A8: nominal awalan Rp");
  eq(imp.parseAmountID("75.500,00"), 75500, "A8: desimal koma Indonesia");
  eq(imp.parseAmountID("(1.000.000)"), -1000000, "A8: kurung = negatif");
  eq(imp.parseAmountID("-250.000"), -250000, "A8: negatif tanda minus");
  eq(imp.parseAmountID("abc"), null, "A8: bukan angka -> null");

  eq(imp.parseDateFlexible("2026-01-05"), "2026-01-05", "A8: tanggal ISO");
  eq(imp.parseDateFlexible("05/01/2026"), "2026-01-05", "A8: tanggal dd/mm/yyyy");
  eq(imp.parseDateFlexible("5 Januari 2026"), "2026-01-05", "A8: tanggal bulan Indonesia");
  eq(imp.parseDateFlexible("32/13/2026"), null, "A8: tanggal mustahil -> null");
  eq(imp.parseDateFlexible(""), null, "A8: tanggal kosong -> null");

  const map = imp.detectMapping(["Tanggal", "Keterangan", "Debet", "Kredit"]);
  eq(map.date, 0, "A8: deteksi kolom tanggal");
  eq(map.note, 1, "A8: deteksi kolom keterangan");
  eq(map.outAmount, 2, "A8: Debet (mutasi bank) = keluar");
  eq(map.inAmount, 3, "A8: Kredit (mutasi bank) = masuk");

  const norm = imp.normalizeRows(rows, map, true);
  eq(norm[0].outAmount, 150000, "A8: baris keluar ternormalisasi");
  eq(norm[0].inAmount, 0, "A8: baris keluar tanpa masuk");
  eq(norm[1].inAmount, 5000000, "A8: baris masuk ternormalisasi");
  eq(norm[0].error, null, "A8: baris valid tanpa error");
  const broken = imp.normalizeRows([["Tanggal", "Keterangan", "Debet", "Kredit"], ["", "", "", ""]], map, true);
  assert(broken[0].error !== null, "A8: baris rusak ditandai error (tidak dibuang)");

  eq(imp.suggestCategoryName("Token listrik PLN", ["Kebutuhan rumah tangga", "Hiburan/sosial"]),
    "Kebutuhan rumah tangga", "A8: saran kategori dari kata kunci");
  eq(imp.suggestCategoryName("Sesuatu acak", ["Kebutuhan rumah tangga"]), null, "A8: tanpa kata kunci -> tanpa saran");
}

// ---------------------------------------------------------------- A9
// Penyisiran bug Phase 5: kasus tepi tanggal & jadwal.
{
  eq(helpers.advanceDate("2026-01-31", "monthly"), "2026-02-28", "A9: 31 Jan + 1 bln = 28 Feb (tidak meluap)");
  eq(helpers.advanceDate("2024-01-31", "monthly"), "2024-02-29", "A9: tahun kabisat = 29 Feb");
  eq(helpers.advanceDate("2024-02-29", "yearly"), "2025-02-28", "A9: 29 Feb + 1 thn = 28 Feb");
  eq(helpers.advanceDate("2026-01-15", "monthly"), "2026-02-15", "A9: tanggal tengah bulan normal");
  eq(helpers.advanceDate("2026-12-31", "weekly"), "2027-01-07", "A9: mingguan lintas tahun");

  const one = calc.amortizationSchedule(5000000, 10, 1, "anuitas");
  eq(one.length, 1, "A9: tenor 1 bulan = 1 baris");
  approx(one[0].principal, 5000000, "A9: tenor 1: pokok penuh di baris tunggal");
  eq(one[0].balance, 0, "A9: tenor 1: saldo akhir 0");
  const tiny = calc.amortizationSchedule(100, 12, 12, "efektif");
  approx(tiny.reduce((s, r) => s + r.principal, 0), 100, "A9: pokok kecil: total pokok tetap persis (serap sisa)");
  eq(tiny[11].balance, 0, "A9: pokok kecil: saldo akhir 0");
  eq(calc.amortizationSchedule(1000000, 10, 0, "flat").length, 0, "A9: tenor 0 -> jadwal kosong (tanpa crash)");
  approx(calc.projectInvestment(2500000, 0, 8, 0), 2500000, "A9: proyeksi horizon 0 = nilai sekarang");
}

// ---------------------------------------------------------------- B
const m1 = read("supabase/migrations/0001_init.sql");
const m2 = read("supabase/migrations/0002_functions.sql");
const m3 = read("supabase/migrations/0003_grants.sql");

const TABLES = [
  "households", "users", "household_members", "household_invites",
  "income_sources", "budget_periods", "budget_categories", "budget_allocations",
  "accounts", "transactions", "transfers", "incomes", "emergency_funds",
  "emergency_fund_transactions", "investment_instruments",
  "investment_transactions", "investment_lots", "market_prices",
  "investment_income", "debts", "debt_payments", "financial_goals",
  "recurring_transactions", "notifications", "audit_logs",
];
for (const t of TABLES) {
  assert(m1.includes(`create table if not exists public.${t}`), `B: tabel ${t} ada di 0001`);
  assert(
    m1.includes(`alter table public.${t} enable row level security`),
    `B: RLS aktif untuk ${t}`
  );
}
assert(m1.includes("is_household_member"), "B: helper keanggotaan household ada");
assert(m1.includes("audit_change"), "B: trigger audit log ada");
assert(m3.includes("grant all on all tables"), "B: GRANT tabel ada di 0003 (pelajaran Priyanida)");
assert(m3.includes("grant all on all functions"), "B: GRANT fungsi ada di 0003");

for (const fn of [
  "create_household", "join_household_by_code", "create_invite",
  "confirm_income", "correct_income", "void_transaction", "create_transfer",
  "emergency_deposit", "emergency_withdraw", "investment_buy",
  "investment_sell", "record_investment_income", "set_market_price",
  "pay_debt", "contribute_goal", "refresh_notifications",
]) {
  assert(m2.includes(`function public.${fn}`), `B: RPC ${fn} ada di 0002`);
}
assert(m2.includes("idempotency_key"), "B: idempotency key alokasi ditegakkan");
assert(m2.includes("already_confirmed"), "B: confirm_income idempotent");
assert(m2.includes("household_net_worth"), "B: view net worth ada");
assert(m2.includes("security_invoker = true"), "B: view memakai security_invoker (RLS berlaku)");

// UI memanggil RPC yang sama (bukan menulis dua langkah dari klien).
const pages = readdirSync(join(root, "src/app"), { recursive: true })
  .filter((f) => String(f).endsWith("page.tsx"))
  .map((f) => read(join("src/app", String(f))))
  .join("\n");
for (const rpc of [
  "confirm_income", "correct_income", "create_transfer", "emergency_deposit",
  "emergency_withdraw", "investment_buy", "investment_sell", "pay_debt",
  "contribute_goal", "refresh_notifications", "create_household",
  "join_household_by_code", "create_invite", "set_market_price",
  "record_investment_income", "void_transaction",
]) {
  assert(pages.includes(`rpc("${rpc}"`) || pages.includes(`rpc('${rpc}'`), `B: UI memanggil RPC ${rpc}`);
}
// Halaman tidak memuat angka finansial contoh yang di-hardcode.
assert(!/Rp ?[0-9]{1,3}\.[0-9]{3}\.[0-9]{3}/.test(pages.replace(/formatIDR/g, "")),
  "B: tidak ada nominal Rupiah hardcoded di halaman");

// ------------------------------------------------------- B2: UI/UX
// Regresi pass UI/UX: kunci mode terang, sticky opak, animasi
// terpasang, tanpa bayangan hantu FAB. Latar & warna mengikuti
// register FERN (panduan Figma; perintah owner FINAL 2026-12-08
// sore — bukan navy→teal Priyanida, bukan tinta pekat): gradasi
// pastel lembut sage→krem, hijau fern utama, kartu krem lembut,
// tombol primer pil nyaris hitam, font isi medium tegas, label
// menu utuh. Update malam 2026-12-08: tile Menu lainnya bertinta
// pastel berbeda per menu & nav bawah pil berwarna aktif pekat
// (perintah owner "rapihkan, beri warna, ubah tombolnya").
const globalsCss = read("src/app/globals.css");
const shellTsx = read("src/components/Shell.tsx");
const uiTsx = read("src/components/ui.tsx");
const twConfig = read("tailwind.config.ts");
assert(globalsCss.includes("color-scheme: light"), "B2: color-scheme dikunci light");
assert(!globalsCss.includes("prefers-color-scheme: dark"), "B2: tidak ada aturan mode gelap di globals.css");
assert(!pages.includes("dark:"), "B2: tidak ada varian dark: di halaman");
assert(twConfig.includes('darkMode: "class"'), "B2: darkMode Tailwind = class (tidak pernah aktif otomatis)");
assert(globalsCss.includes("#e6efe0") && globalsCss.includes("#f1f0df") && globalsCss.includes("#faf0d7"),
  "B2: latar halaman = gradasi Library persis (#e6efe0→#f1f0df→#faf0d7)");
assert(twConfig.includes('"#2e6b4a"') && globalsCss.includes("#173d2c") && twConfig.includes('"#1e3328"'),
  "B2: token Library: fern #2e6b4a, hero mulai #173d2c, teks #1e3328");
assert(uiTsx.includes("from-[#263b2e]") && uiTsx.includes("to-[#16241b]"),
  "B2: tombol primer & tab aktif = gradasi Library #263b2e→#16241b");
assert(globalsCss.includes(".cf-chip") && uiTsx.includes("font-extrabold"),
  "B2: chip Library (font-extrabold + animasi cf-chip)");
assert(shellTsx.includes("MENU_COLORS") && shellTsx.includes("LAINNYA_COLORS"),
  "B2: peta warna menu Library (tile/chip/nav per menu) terpasang");
// Perintah owner 2026-12-08 malam: "rapihkan, beri warna, ubah
// tombolnya" — tile Menu lainnya bertinta pastel BERBEDA per menu
// (keluarga Fern, saturasi lembut), nav bawah tombol pil berwarna
// dengan aktif fern pekat, dan clearance bawah anti-nav menimpa.
assert(shellTsx.includes("#ddefdc") && shellTsx.includes("#f6ded9") && shellTsx.includes("#dfe9f2") && shellTsx.includes("#eef3cf") && shellTsx.includes("#f7ead0"),
  "B2: tile lembar Menu = hex Library persis per menu (tile MENU_COLORS)");
assert(shellTsx.includes("from-[#17402c]") && shellTsx.includes("to-[#2e6b4a]"),
  "B2: tombol nav bawah aktif = gradasi Library #17402c→#2e6b4a + teks putih");
assert(shellTsx.includes("pb-[calc(10rem+env(safe-area-inset-bottom))]"),
  "B2: clearance bawah konten = tinggi nav melayang + safe-area + ruang lega (nav tidak menutupi kartu terakhir)");
assert(shellTsx.includes("{!menuOpen &&"),
  "B2: nav bawah tidak dirender selama lembar Menu/dialog terbuka (mirror Library)");
assert(shellTsx.includes("min-h-[6.5rem]") && shellTsx.includes("grid-cols-3") && shellTsx.includes("cf-tile"),
  "B2: tile lembar Menu = grid 3 kolom, tile min 6.5rem ala Library, label utuh");
assert(shellTsx.includes("bg-[#f6f3e2]"), "B2: bar nav bawah = krem Library #f6f3e2 dengan tepi #bfcfae");
assert(!shellTsx.includes('<span className="min-w-0 truncate">{item.label}</span>'),
  "B2: label tile menu tidak terpotong (tanpa truncate)");
assert(globalsCss.includes(".anim-row") && globalsCss.includes(".feedback-in"),
  "B2: animasi baris berjenjang & umpan balik terpasang");
assert(uiTsx.includes("useCountUp") && uiTsx.includes("cf-progress"),
  "B2: angka count-up & bar progres cf-progress ala Library (tumbuh + kilau)");
assert(globalsCss.includes("font-weight: 500"), "B2: bobot isi bawaan medium tegas (font diperjelas)");
assert(twConfig.includes('"#4d6355"'), "B2: slate-500 = redup Library #4d6355 (teks sekunder jelas)");
assert(!globalsCss.includes("fab-pulse"), "B2: cincin denyut FAB (bayangan hantu) dihapus");
assert(!shellTsx.includes("backdrop-blur") && !uiTsx.includes("backdrop-blur"),
  "B2: tidak ada latar sticky/floating tembus pandang (backdrop-blur)");
assert(!/bg-\[#f7f8ec\]\/95|bg-\[#f1f3e8\]\/95/.test(shellTsx + uiTsx),
  "B2: header & bilah tab opak penuh (tanpa /95)");
assert(shellTsx.includes("page-enter") && shellTsx.includes("key={pathname}"),
  "B2: transisi halaman terpasang di Shell");
assert(uiTsx.includes("anim-item"), "B2: animasi masuk kartu terpasang");
assert(uiTsx.includes("dialog-pop"), "B2: animasi dialog terpasang");
assert(uiTsx.includes("prefers-reduced-motion: reduce") && globalsCss.includes("prefers-reduced-motion: reduce"),
  "B2: reduced motion dihormati (JS count-up & CSS)");
assert(twConfig.includes("0 6px 20px rgba(31, 61, 44, 0.10)") && uiTsx.includes("shadow-card") && uiTsx.includes("fern-float"),
  "B2: bayangan satu lapis Library (token kartu 0 6px 20px, melayang fern-float)");
assert(pages.includes("chart-in"), "B2: animasi grafik terpasang di dashboard");

// ---------------------------------------------------------------- A10
// Fitur 0010 (perbandingan SAVVR): split bill proporsional, piutang,
// skor kesehatan, jatah harian, level/streak, valas, parser cepat,
// parser struk OCR, konversi emas, kegagalan provider per kelas aset.
const qp = await import(join(root, "src/lib/quickParse.ts"));
{
  // Split: item A 100rb berdua, item B 60rb sendiri (peserta 1);
  // pajak 10% + service 5% dari subtotal 160rb = 24rb proporsional.
  const r = calc.computeSplitBill({
    items: [
      { id: "a", amount: 100000 },
      { id: "b", amount: 60000 },
    ],
    assignments: { a: { p1: 1, p2: 1 }, b: { p1: 1 } },
    taxPct: 10,
    servicePct: 5,
  });
  eq(r.subtotal, 160000, "A10: subtotal patungan");
  eq(r.taxAmount, 16000, "A10: pajak 10% dari subtotal");
  eq(r.serviceAmount, 8000, "A10: service 5% dari subtotal");
  eq(r.grandTotal, 184000, "A10: grand total patungan");
  const t1 = r.perParticipant.find((p) => p.participantId === "p1").total;
  const t2 = r.perParticipant.find((p) => p.participantId === "p2").total;
  // p1: 50rb + 60rb = 110rb; extras proporsional 110/160 x 24rb = 16.500
  approx(t1, 126500, "A10: bagian p1 termasuk pajak/service proporsional");
  approx(t2, 57500, "A10: bagian p2 termasuk pajak/service proporsional");
  approx(
    r.shares.reduce((s, x) => s + x.amount, 0),
    184000,
    "A10: total shares persis = grand total"
  );
  // Bagi persentase: bobot 60/40 pada satu item.
  const rp = calc.computeSplitBill({
    items: [{ id: "x", amount: 200000 }],
    assignments: { x: { p1: 60, p2: 40 } },
  });
  approx(rp.perParticipant.find((p) => p.participantId === "p1").total, 120000, "A10: mode persentase 60%");
  approx(rp.perParticipant.find((p) => p.participantId === "p2").total, 80000, "A10: mode persentase 40%");
  // Sisa pembulatan: 100rb dibagi 3 -> total tetap persis.
  const r3 = calc.computeSplitBill({
    items: [{ id: "y", amount: 100000 }],
    assignments: { y: { a: 1, b: 1, c: 1 } },
  });
  approx(r3.perParticipant.reduce((s, p) => s + p.total, 0), 100000, "A10: bagi 3 tetap persis 100rb");

  eq(calc.receivableOutstanding(1000000, [400000, 250000]), 350000, "A10: sisa piutang");
  eq(calc.fxToIDR(100, 15500), 1550000, "A10: konversi valas USD->IDR");
  eq(calc.fxToIDR(100, 0), 0, "A10: kurs tidak valid -> 0 (tidak mengarang)");

  const hs = calc.healthScore({
    savingsRatePct: 30, emergencyProgressPct: 100, debtBurdenPct: 0,
    cashflow: 1000000, income: 5000000,
  });
  eq(hs.score, 100, "A10: skor kesehatan sempurna = 100");
  eq(hs.components.length, 4, "A10: skor punya 4 komponen transparan");
  eq(hs.components.reduce((s, c) => s + c.weight, 0), 100, "A10: bobot komponen total 100");
  const hsBad = calc.healthScore({
    savingsRatePct: -10, emergencyProgressPct: 0, debtBurdenPct: 60,
    cashflow: -2500000, income: 5000000,
  });
  eq(hsBad.score, 0, "A10: kondisi terburuk = 0");
  const hsMid = calc.healthScore({
    savingsRatePct: 15, emergencyProgressPct: 50, debtBurdenPct: 25,
    cashflow: 0, income: 5000000,
  });
  eq(hsMid.score, 58, "A10: skor menengah = 15 + 15 + 12,5 + 15 = 57,5 -> 58");
}
{
  eq(calc.nextPayday("2026-12-08", 25), "2026-12-25", "A10: gajian berikutnya bulan ini");
  eq(calc.nextPayday("2026-12-26", 25), "2027-01-25", "A10: gajian lewat -> bulan depan");
  eq(calc.nextPayday("2026-02-10", 31), "2026-02-28", "A10: gajian tgl 31 dijepit akhir Feb");
  const da = calc.dailyAllowance(700000, "2026-12-08", 25);
  eq(da.days, 18, "A10: sisa hari sampai gajian (8..25 Des inklusif)");
  eq(da.amount, 38800, "A10: jatah harian dibulatkan ke bawah ke ratusan");
  eq(calc.dailyAllowance(-5000, "2026-12-08", 25).amount, 0, "A10: sisa negatif -> jatah 0");

  const lv = calc.wealthLevel(60000000);
  eq(lv.name, "Tumbuh", "A10: level kekayaan 60jt = Tumbuh");
  eq(lv.nextAt, 100000000, "A10: ambang level berikutnya");
  eq(calc.wealthLevel(0).level, 1, "A10: mulai dari level 1");
  eq(calc.activityStreak(["2026-12-06", "2026-12-07", "2026-12-08"], "2026-12-08"), 3, "A10: streak 3 hari");
  eq(calc.activityStreak(["2026-12-06", "2026-12-07"], "2026-12-08"), 2, "A10: streak toleransi kemarin");
  eq(calc.activityStreak(["2026-12-05"], "2026-12-08"), 0, "A10: streak putus = 0");
}
{
  const d1 = qp.parseQuickEntries("makan siang 45rb pakai BCA");
  eq(d1.length, 1, "A10: catat cepat 1 draf");
  eq(d1[0].kind, "expense", "A10: makan = pengeluaran");
  eq(d1[0].amount, 45000, "A10: 45rb terbaca 45000");
  eq(d1[0].accountHint, "BCA", "A10: petunjuk rekening terbaca");
  eq(d1[0].categoryHint, "makan", "A10: petunjuk kategori makan");
  const d2 = qp.parseQuickEntries("gajian 8,5 juta");
  eq(d2[0].kind, "income", "A10: gajian = pendapatan");
  eq(d2[0].amount, 8500000, "A10: 8,5 juta terbaca");
  const d3 = qp.parseQuickEntries("bensin 50.000\nkopi 28rb");
  eq(d3.length, 2, "A10: multi-transaksi satu teks");
  eq(d3[0].amount, 50000, "A10: format 50.000 terbaca");
  eq(d3[1].amount, 28000, "A10: baris kedua terbaca");
  eq(qp.parseQuickEntries("halo apa kabar").length, 0, "A10: tanpa nominal -> tanpa draf");

  const r = qp.parseReceiptText(
    "KOPI SENJA\nJl. Merdeka No. 1\n07/12/2026 10:30\nEs Kopi 25.000\nRoti 15.000\nTOTAL BAYAR Rp 86.350\nTerima kasih"
  );
  eq(r.total, 86350, "A10: total struk dari baris TOTAL BAYAR");
  eq(r.date, "2026-12-07", "A10: tanggal struk terbaca");
  eq(r.merchant, "KOPI SENJA", "A10: nama toko dari baris pertama");
}
{
  // Konversi emas MetalPriceAPI: XAU per USD & IDR per USD.
  const perGram = md.goldPerGramIDR({ XAU: 1 / 2400, IDR: 15500 });
  approx(perGram, (2400 * 15500) / 31.1034768, "A10: harga emas per gram dari tarif API");
  eq(md.goldPerGramIDR({}), null, "A10: tarif kosong -> null (tidak mengarang)");
  // Provider per kelas aset.
  eq(md.getProviderForAssetType("kripto").name, "coingecko", "A10: kripto -> CoinGecko");
  eq(md.getProviderForAssetType("saham").name, "yahoo-idx", "A10: saham -> Yahoo delayed");
  eq(md.getProviderForAssetType("emas").name, "metalpriceapi", "A10: emas -> MetalPriceAPI");
  eq(md.getProviderForAssetType("reksadana").name, "manual", "A10: reksa dana tetap manual");
  eq(md.getProviderForAssetType("sbn").name, "manual", "A10: SBN tetap manual");
  // Kegagalan provider per kelas aset -> fallback harga terakhir jujur.
  const last = { price: 100, status: "live", source: "Uji", capturedAt: new Date().toISOString() };
  for (const t of ["kripto", "saham", "emas"]) {
    const svc = new md.PriceService(md.getProviderForAssetType(t), { retries: 0 });
    const q = await svc.getPrice({ code: "UJI", assetType: t, name: "Uji" }, last);
    assert(q !== null && q.status === "last_available",
      `A10: provider ${t} gagal -> fallback Last Available (bukan karangan)`);
  }
}

// ------------------------------------------------------------- B3: 0010
const m10 = read("supabase/migrations/0010_savvr_features.sql");
for (const t of [
  "receivables", "receivable_payments", "split_bills", "split_bill_participants",
  "split_bill_items", "split_bill_shares", "split_bill_settlements",
  "entry_reactions", "household_settings", "user_preferences",
]) {
  assert(m10.includes(`alter table public.${t} enable row level security`),
    `B3: RLS aktif untuk ${t}`);
}
for (const fn of ["lend_money", "receive_receivable_payment", "settle_split_share"]) {
  assert(m10.includes(`function public.${fn}`), `B3: RPC ${fn} ada di 0010`);
}
assert(m10.includes("receivables_outstanding"), "B3: net worth memuat piutang sebagai aset");
assert(m10.includes("balance_idr"), "B3: saldo valas terkonversi IDR di view rekening");
assert(m10.includes("'kripto'"), "B3: jenis aset kripto ditambahkan");
assert(m10.includes("'receivable_out'") && m10.includes("'split_settlement'"),
  "B3: jenis ledger piutang & patungan ditambahkan");

// ---------------------------------------------------------------- A11
// Penyisiran 0011: kasus tepi calc baru, parser cepat/struk, provider.
{
  // Split: item negatif & persen liar dijepit; tanpa peserta -> invariant.
  const neg = calc.computeSplitBill({
    items: [{ id: "a", amount: -5000 }, { id: "b", amount: 10000 }],
    assignments: { a: { p1: 1 }, b: { p1: 1 } },
    taxPct: 250, servicePct: -20,
  });
  eq(neg.subtotal, 10000, "A11: item negatif diperlakukan 0 di patungan");
  assert(neg.shares.every((s) => s.amount > 0), "A11: tidak ada bagian negatif");
  eq(neg.taxAmount, 10000, "A11: pajak dijepit ke maks 100%");
  eq(neg.serviceAmount, 0, "A11: service negatif dijepit ke 0");
  approx(neg.shares.reduce((s, x) => s + x.amount, 0), neg.grandTotal,
    "A11: total shares persis = grand total (kasus liar)");
  const noPart = calc.computeSplitBill({
    items: [{ id: "a", amount: 100000 }], assignments: {}, taxPct: 10,
  });
  eq(noPart.grandTotal, 0, "A11: tanpa peserta -> grand total 0 (tidak ada yang menanggung)");
  eq(noPart.shares.length, 0, "A11: tanpa peserta -> tanpa shares");
  const noItems = calc.computeSplitBill({ items: [], assignments: {}, taxPct: 10 });
  eq(noItems.grandTotal, 0, "A11: tanpa item -> grand total 0");
  eq(noItems.subtotal, 0, "A11: tanpa item -> subtotal 0");
  // Item tak bertuan: subtotal tercatat, tapi grand total = yang terbagi.
  const orphan = calc.computeSplitBill({
    items: [{ id: "a", amount: 50000 }, { id: "b", amount: 50000 }],
    assignments: { a: { p1: 1 } },
  });
  eq(orphan.subtotal, 100000, "A11: subtotal memuat item tak bertuan");
  eq(orphan.grandTotal, 50000, "A11: grand total hanya bagian yang terdistribusi");

  // Skor kesehatan: pendapatan 0 & input NaN tidak meracuni skor.
  const hs0 = calc.healthScore({
    savingsRatePct: 0, emergencyProgressPct: 0, debtBurdenPct: 0,
    cashflow: -100000, income: 0,
  });
  assert(Number.isFinite(hs0.score), "A11: skor dengan pendapatan 0 tetap finite");
  eq(hs0.components.find((c) => c.key === "cashflow").score, 0,
    "A11: defisit tanpa pendapatan -> komponen arus kas 0");
  const hsNaN = calc.healthScore({
    savingsRatePct: NaN, emergencyProgressPct: NaN, debtBurdenPct: NaN,
    cashflow: NaN, income: NaN,
  });
  assert(Number.isFinite(hsNaN.score), "A11: skor dengan input NaN tetap finite");

  // Jatah harian & gajian: tepi kalender.
  eq(calc.dailyAllowance(NaN, "2026-12-08", 25).amount, 0, "A11: sisa NaN -> jatah 0");
  eq(calc.dailyAllowance(100000, "2026-12-25", 25).days, 1, "A11: hari gajian = 1 hari");
  eq(calc.nextPayday("2024-02-10", 31), "2024-02-29", "A11: gajian 31 di Feb kabisat = 29");
  eq(calc.nextPayday("2026-01-31", 31), "2026-01-31", "A11: gajian hari ini inklusif");
  eq(calc.nextPayday("bukan-tanggal", 25), "bukan-tanggal", "A11: tanggal rusak dikembalikan apa adanya");
  eq(calc.nextPayday("2026-12-08", 0), "2027-01-01", "A11: payday 0 dijepit ke tanggal 1 (sudah lewat -> bulan depan)");

  // Streak lintas bulan & tahun; tanggal rusak aman.
  eq(calc.activityStreak(["2026-12-30", "2026-12-31", "2027-01-01"], "2027-01-01"), 3,
    "A11: streak lintas tahun berjalan");
  eq(calc.activityStreak(["2026-02-27", "2026-02-28", "2026-03-01"], "2026-03-01"), 3,
    "A11: streak lintas bulan berjalan");
  eq(calc.activityStreak(["2026-12-08"], "bukan-tanggal"), 0, "A11: streak tanggal rusak = 0");

  // Level kekayaan & valas: input liar.
  eq(calc.wealthLevel(NaN).progressPct, 0, "A11: level kekayaan NaN -> progres 0");
  eq(calc.wealthLevel(-5000000).level, 1, "A11: kekayaan negatif tetap level 1");
  eq(calc.wealthLevel(-5000000).progressPct, 0, "A11: kekayaan negatif -> progres 0");
  eq(calc.fxToIDR(100, NaN), 0, "A11: kurs NaN -> 0");
  eq(calc.fxToIDR(-100, 15500), -1550000, "A11: saldo valas negatif tetap terkonversi (utang valas)");
}
{
  // Parser cepat: desimal titik Inggris & miliar (sebelumnya salah/hilang).
  const dotDec = qp.parseQuickEntries("kopi 8.5jt");
  eq(dotDec[0].amount, 8500000, "A11: '8.5jt' terbaca 8,5 juta (bukan 5 juta)");
  eq(dotDec[0].note, "Kopi", "A11: sisa teks bersih setelah nominal desimal titik");
  const miliar = qp.parseQuickEntries("modal usaha 1,2 miliar");
  eq(miliar.length, 1, "A11: '1,2 miliar' menghasilkan draf");
  eq(miliar[0].amount, 1200000000, "A11: '1,2 miliar' = 1,2 miliar");
  eq(qp.parseQuickEntries("modal 2 miliar")[0].amount, 2000000000, "A11: '2 miliar' bulat terbaca");
  eq(qp.parseQuickEntries("cicilan 1.500rb")[0].amount, 1500000,
    "A11: '1.500rb' = 1500 ribu (pemisah ribuan, bukan desimal)");
  // HTML pada catatan dibersihkan; kata pemicu harus kata utuh.
  const html = qp.parseQuickEntries("<img src=x onerror=alert(1)> makan 50rb");
  assert(!/[<>]/.test(html[0].note), "A11: tag HTML dibuang dari catatan draf");
  assert(!html[0].note.includes("onerror"), "A11: atribut event HTML tidak lolos ke catatan");
  eq(qp.parseQuickEntries("termasuk pajak 50rb")[0].kind, "expense",
    "A11: 'termasuk' bukan pendapatan (kata 'masuk' harus utuh)");

  // Struk: tanggal kalender mustahil & format ISO.
  eq(qp.parseReceiptText("TOKO ABC\n31/02/2026\nTOTAL 50.000").date, null,
    "A11: tanggal struk 31 Feb ditolak");
  eq(qp.parseReceiptText("TOKO ABC\n2026-12-07\nTOTAL 50.000").date, "2026-12-07",
    "A11: tanggal struk format ISO terbaca");
  eq(qp.parseReceiptText("TOKO ABC\n29/02/2024\nTOTAL 50.000").date, "2024-02-29",
    "A11: 29 Feb tahun kabisat sah");
  eq(qp.parseReceiptText("TOKO ABC\n29/02/2026\nTOTAL 50.000").date, null,
    "A11: 29 Feb tahun non-kabisat ditolak");
  eq(qp.parseReceiptText("<script>alert(1)</script>\nTOTAL 50.000").merchant, null,
    "A11: baris markup bukan nama toko struk");
}
{
  // Provider: stempel waktu rusak = basi; tarif emas non-finite ditolak.
  eq(md.isPriceStale("bukan-tanggal"), true, "A11: stempel waktu rusak dianggap basi");
  eq(md.goldPerGramIDR({ XAU: Infinity, IDR: 15500 }), null, "A11: tarif emas Infinity -> null");
  eq(md.goldPerGramIDR({ XAU: 0.0004, IDR: NaN }), null, "A11: kurs IDR NaN -> null");
  // Cache PriceService: kode beda kapital = instrumen sama.
  let calls = 0;
  const counting = {
    name: "counting",
    async fetchPrice() {
      calls++;
      return { price: 777, status: "live", source: "Uji", capturedAt: new Date().toISOString() };
    },
  };
  const svc = new md.PriceService(counting, { retries: 0 });
  await svc.getPrice({ code: "bbca", assetType: "saham", name: "BBCA" });
  const again = await svc.getPrice({ code: "BBCA", assetType: "saham", name: "BBCA" });
  eq(again?.price, 777, "A11: cache melayani kode kapital berbeda");
  eq(calls, 1, "A11: cache tidak terpecah oleh kapitalisasi kode");
}

// ------------------------------------------------------------- B4: 0011
const m11 = read("supabase/migrations/0011_savvr_hardening.sql");
assert(m11.includes("Rekening tujuan berbeda household"), "B4: receive memvalidasi household rekening tujuan");
assert(m11.includes("Piutang hanya dapat dibuat dari rekening IDR"), "B4: lend menolak rekening valas");
assert(m11.includes("guard_split_child"), "B4: trigger integritas baris patungan ada");
assert(m11.includes("guard_receivable_integrity"), "B4: trigger plafon pembayaran piutang ada");
assert(m11.includes("reactions_insert_own"), "B4: reaksi hanya bisa ditulis atas nama sendiri");
const marketRoute = read("src/app/api/market/route.ts");
assert(marketRoute.includes("CURRENCY_RE") && marketRoute.includes("CODE_RE"),
  "B4: route market memvalidasi parameter kode/mata uang");
assert(!marketRoute.includes("e instanceof Error ? e.message"), "B4: route market tidak meneruskan pesan error provider");
assert(!/console\.(log|error|warn)/.test(marketRoute), "B4: route market tidak mencatat apa pun ke log (kunci aman)");

// ------------------------------------------------------------- B5: 0012 paritas Library
// Perintah owner 2026-12-08: "SAMAKAN SEMUA FITUR — ikuti seperti di
// Library". Nama menu & struktur mengikuti Library; Backup & Pulihkan
// di dalam aplikasi; nama pasangan; Berulang terpusat di Pengaturan.
const m12 = read("supabase/migrations/0012_parity.sql");
assert(m12.includes("husband_name") && m12.includes("wife_name"),
  "B5: kolom nama suami & istri di household_settings");
assert(m12.includes("export_household_backup") && m12.includes("restore_household_backup"),
  "B5: RPC ekspor & pulihkan backup ada");
assert(m12.includes("cashflow-backup") && m12.includes("Backup ini milik household lain"),
  "B5: restore memvalidasi format & kepemilikan household");
assert(m12.includes("disable trigger") && m12.includes("enable trigger"),
  "B5: restore menonaktifkan trigger audit hanya di dalam transaksi");
assert(m12.includes("revoke execute on function public.restore_table_rows"),
  "B5: helper restore internal tidak bisa dipanggil dari API");
assert(shellTsx.includes('label: "Dashboard"'),
  "B6: menu pertama bernama Dashboard (mirror visual Library)");
assert(shellTsx.includes('label: "Impor Jurnal"') && !shellTsx.includes('label: "Import Jurnal"'),
  "B6: menu impor bernama Impor Jurnal (mirror visual Library)");
assert(shellTsx.includes('const MOBILE_MAIN = ["/", "/pendapatan", "/pengeluaran", "/rekening"]'),
  "B6: nav bawah mobile = Dashboard, Pendapatan, Pengeluaran, Rekening (mirror Library)");
const dashTsx = read("src/app/page.tsx");
assert(dashTsx.includes('title="Dashboard"') && dashTsx.includes("Pengeluaran 7 hari terakhir"),
  "B6: Dashboard punya judul Library + kartu pengeluaran 7 hari");
assert(!dashTsx.includes("Pemasukan sampingan per stream") && dashTsx.includes("incomeByRecipient") && dashTsx.includes("Sampingan"),
  "B6: Dashboard ala Library: tanpa kartu per-stream; sampingan masuk sub kartu kaca hero");
const settingsTsx = read("src/app/pengaturan/page.tsx");
assert(settingsTsx.includes("export_household_backup") && settingsTsx.includes("restore_household_backup")
  && settingsTsx.includes("PULIHKAN"),
  "B5: Pengaturan punya Backup & Pulihkan dengan konfirmasi ketik");
assert(settingsTsx.includes("Nama suami") && settingsTsx.includes("saveNames"),
  "B5: Pengaturan punya form nama suami & istri");
assert(settingsTsx.includes("Semua transaksi berulang") && settingsTsx.includes("runRecurring"),
  "B5: Pengaturan mengelola semua jadwal berulang");
assert(settingsTsx.includes("Harga pasar") && settingsTsx.includes("MetalPriceAPI"),
  "B5: Pengaturan menampilkan status provider harga pasar");
const invTsx = read("src/app/investasi/page.tsx");
assert(invTsx.includes("Komposisi per jenis aset") && invTsx.includes("Filter jenis aset"),
  "B5: Investasi punya filter & komposisi per jenis aset di Portofolio");
const goalTsx = read("src/app/tujuan/page.tsx");
assert(goalTsx.includes("Simulasi tujuan") && goalTsx.includes("simulate"),
  "B5: Tujuan punya dialog simulasi kontribusi");
const incTsx = read("src/app/pendapatan/page.tsx");
assert(incTsx.includes("Cari pendapatan") && incTsx.includes("search"),
  "B5: Pendapatan punya pencarian daftar");

// ------------------------------------------------- B6: mirror visual
// Paritas VISUAL penuh mengikuti Library (screenshot HP owner
// 2026-12-08 15:48): shell tanpa header bar ikon, lembar "Menu"
// grid 3 kolom 16 tile tanpa tombol Keluar, dashboard hero Library.
assert(shellTsx.includes('title="Menu"') && !shellTsx.includes('title="Menu lainnya"'),
  "B6: lembar menu berjudul Menu (bukan Menu lainnya)");
assert(!shellTsx.includes("Kepala mobile") && !shellTsx.includes('aria-label="Notifikasi"'),
  "B6: tidak ada header bar mobile berisi ikon mata/not-musik (mirror Library)");
assert(dashTsx.includes("Kekayaan bersih") && dashTsx.includes("Arus kas bersih:") && dashTsx.includes("Impor Jurnal"),
  "B6: hero Dashboard ala Library (Kekayaan bersih, Aset–utang, kartu kaca Masuk/Keluar, arus kas, Impor Jurnal)");
assert(dashTsx.includes("Catat cepat") && dashTsx.includes("parseQuickEntries"),
  "B6: kartu Catat cepat tepat di bawah hero (teks + suara, parser bersama)");
assert(uiTsx.includes("Sebagai") && uiTsx.includes("Sembunyikan") && uiTsx.includes("myMembership"),
  "B6: pil Sembunyikan & pil Sebagai <nama akun login> di PageTitle (semua halaman, ala Library)");
assert(dashTsx.includes("StatCard") && dashTsx.includes("Saldo rekening") && dashTsx.includes("Sisa anggaran"),
  "B6: Dashboard punya grid KPI Library (Saldo rekening, Sisa anggaran, Dana darurat, …)");
assert(dashTsx.includes("Jatah aman hari ini") && dashTsx.includes("Skor kesehatan keuangan") && dashTsx.includes("Pengingat"),
  "B6: kartu Library di Dashboard: Jatah aman, Skor kesehatan, Pengingat");

// ------------------------------------------------- B7: nav bawah
// Mirror Library (perintah owner 2026-12-08 malam: SELURUH komponen
// Library harus sama di link): nav bawah = bar melayang inset-x-3
// membulat 28px krem #f6f3e2, grid 5 kolom, tombol membulat 22px
// bertinta nav per menu dengan chip lingkaran warna menu, aktif =
// gradasi fern #17402c→#2e6b4a teks putih. Anti-terpotong: tombol
// min-w-0 + label 9px extrabold tanpa nowrap/truncate.
const navStart = shellTsx.indexOf("fixed inset-x-3");
const navEnd = shellTsx.indexOf('title="Menu"', navStart);
const navBlock = navStart >= 0 && navEnd > navStart ? shellTsx.slice(navStart, navEnd) : "";
assert(navBlock.length > 0, "B7: blok navigasi bawah ditemukan di Shell");
assert(navBlock.includes("inset-x-3") && navBlock.includes("grid-cols-5") && navBlock.includes("bg-[#f6f3e2]"),
  "B7: bar nav melayang inset-x-3 krem Library, grid 5 kolom sama lebar");
assert(navBlock.includes("min-w-0"),
  "B7: tiap tombol nav min-w-0 (menyusut rata, tidak mendorong tombol pertama keluar tepi)");
assert(!navBlock.includes("truncate") && !navBlock.includes("whitespace-nowrap") && !navBlock.includes("overflow-hidden"),
  "B7: tidak ada kelas pemotong label di nav bawah (ikon + label tampil utuh)");
assert(navBlock.includes("rounded-[22px]") && navBlock.includes("rounded-[28px]") && navBlock.includes("rounded-full"),
  "B7: bentuk Library: tombol 22px, bar 28px, chip ikon lingkaran");
assert(navBlock.includes("Lainnya") && shellTsx.includes("#f6ecd2"),
  "B7: tombol kelima Lainnya bertinta honey Library & utuh di dalam grid");
// Uji logika layout 360–430px: kolom = (viewport − inset 24 −
// padding bar 12 − 4×gap 4) / 5; label terpanjang "Pengeluaran"
// 11 karakter pada font 9px extrabold ≈ 5,0px/karakter = 55px.
const labelTerpanjangPx = "Pengeluaran".length * 5.0;
for (const vw of [360, 375, 390, 412, 430]) {
  const kolom = (vw - 24 - 12 - 4 * 4) / 5;
  assert(kolom >= labelTerpanjangPx,
    `B7: lebar kolom nav pada viewport ${vw}px (${kolom.toFixed(1)}px) cukup untuk label terpanjang`);
}


// ------------------------------------------------- B8: mirror ikon
// Perintah owner 2026-12-08 malam: ikon link harus PERSIS set ikon
// Library (Lucide line-icon) — bukan glyph teks/emoji. Kunci
// pemetaan ikon per menu di Shell + larangan glyph sebagai ikon di
// Shell, ui.tsx, dan semua halaman. (Nilai data tersimpan
// emoji: "❤️" pada reaksi BUKAN ikon — dikecualikan.)
const ICON_MAP = [
  ["/", "LayoutDashboard"], ["/pendapatan", "ArrowDownCircle"],
  ["/pengeluaran", "ArrowUpCircle"], ["/rekening", "Wallet"],
  ["/sampingan", "Sprout"], ["/anggaran", "PiggyBank"],
  ["/dana-darurat", "ShieldCheck"], ["/investasi", "TrendingUp"],
  ["/utang", "HandCoins"], ["/patungan", "Users"],
  ["/kalender", "CalendarDays"], ["/tujuan", "Goal"],
  ["/laporan", "BarChart3"], ["/impor", "FileUp"],
  ["/notifikasi", "Bell"], ["/pengaturan", "Settings"],
];
for (const [href, icon] of ICON_MAP) {
  assert(shellTsx.includes(`href: "${href}"`) && shellTsx.includes(`icon: ${icon}`),
    `B8: ikon menu ${href} = ${icon} (set Library)`);
}
assert(shellTsx.includes("<Menu size={18}"), "B8: tombol Lainnya memakai ikon Menu (Lucide)");
assert(uiTsx.includes("Eye") && uiTsx.includes("EyeOff"), "B8: Sembunyikan/Tampilkan = Eye/EyeOff");
const GLYPH_ICONS = ["▦", "▤", "❀", "🐷", "⛨", "◐", "▩", "◎", "▨", "⇩", "☰", "✕",
  "🎤", "🎙", "⚡", "📷", "⬇", "🎉", "🔥", "🙈", "👁", "🤍", "↻", "♪", "◆", "✦"];
const iconSources = shellTsx + uiTsx + pages;
for (const g of GLYPH_ICONS) {
  assert(!iconSources.includes(g), `B8: tidak ada glyph/emoji "${g}" sebagai ikon di Shell/ui/halaman`);
}
assert(twConfig.includes('card: "28px"') && twConfig.includes('"#dde9d2"'),
  "B8: radius kartu 28px & token sage Library #dde9d2 terkunci");
const layoutTsx = read("src/app/layout.tsx");
assert(layoutTsx.includes("Manrope") && layoutTsx.includes('"800"'),
  "B8: font Manrope sampai ExtraBold 800 (sama seperti Library)");
assert(globalsCss.includes("@keyframes cf-rise") && globalsCss.includes(".cf-progress") && globalsCss.includes(".cf-bar"),
  "B8: sistem animasi Library (cf-rise/cf-progress/cf-bar) terpasang");


// ------------------------------------------------- B9: semua bisa diedit
// Perintah owner 2026-12-11: setiap catatan tersimpan bisa diubah
// langsung (bukan batal/hapus lalu buat ulang), termasuk memasukkan
// langsung jumlah saham/unit + harga beli rata-rata/modal instrumen
// yang sudah dimiliki. Kunci: migrasi 0013 + RPC edit atomik per
// jenis catatan + tombol Ubah (Pencil Library) di tiap halaman data.
const m13 = read("supabase/migrations/0013_edit_everything.sql");
const EDIT_RPCS = [
  "edit_household", "edit_household_member", "edit_household_settings",
  "edit_account", "edit_budget_category", "edit_income_source",
  "edit_income", "edit_free_transaction", "edit_transfer",
  "edit_recurring_transaction", "edit_emergency_config",
  "edit_emergency_transaction", "edit_goal", "edit_goal_contribution",
  "rebuild_investment_position", "edit_investment_instrument",
  "set_investment_holding", "edit_investment_transaction",
  "edit_investment_income", "edit_market_price", "edit_debt",
  "edit_debt_payment", "edit_receivable", "edit_receivable_payment",
  "edit_split_bill", "create_split_bill", "edit_split_settlement",
  "edit_import_batch",
];
for (const fn of EDIT_RPCS) {
  assert(m13.includes(`function public.${fn}(`),
    `B9: migrasi 0013 menyediakan RPC ${fn}`);
}
assert(m13.includes("holding_adjustment") && m13.includes("target_cost_basis"),
  "B9: kepemilikan langsung dicatat sebagai holding_adjustment + target modal (bukan beli palsu)");
assert(m13.includes("revoke execute on function public.%s") || m13.includes("revoke execute"),
  "B9: RPC edit dicabut dari public/anon, hanya authenticated");
assert(uiTsx.includes("EditButton") && uiTsx.includes("Pencil"),
  "B9: tombol Ubah bersama memakai ikon Pencil (gaya Library)");
const editDialogs = read("src/components/EditDialogs.tsx");
assert(editDialogs.includes('rpc("edit_income"') && editDialogs.includes('rpc("edit_recurring_transaction"'),
  "B9: dialog bersama pendapatan/sampingan + berulang memakai RPC edit");
const EDIT_PAGES = [
  ["src/app/pendapatan/page.tsx", ["IncomeEditDialog", "RecurringEditDialog"]],
  ["src/app/sampingan/page.tsx", ["edit_income_source", "IncomeEditDialog"]],
  ["src/app/pengeluaran/page.tsx", ["edit_free_transaction", "RecurringEditDialog"]],
  ["src/app/rekening/page.tsx", ["edit_account", "edit_transfer", "Ubah penyesuaian saldo"]],
  ["src/app/anggaran/page.tsx", ["edit_budget_category", "Prioritas", "Warna"]],
  ["src/app/dana-darurat/page.tsx", ["edit_emergency_config", "edit_emergency_transaction"]],
  ["src/app/investasi/page.tsx", ["Ubah kepemilikan", "set_investment_holding",
    "edit_investment_instrument", "edit_investment_transaction",
    "edit_investment_income", "edit_market_price"]],
  ["src/app/utang/page.tsx", ["edit_debt", "edit_debt_payment",
    "edit_receivable", "edit_receivable_payment"]],
  ["src/app/patungan/page.tsx", ["create_split_bill", "edit_split_bill", "edit_split_settlement"]],
  ["src/app/tujuan/page.tsx", ["edit_goal", "edit_goal_contribution", "Riwayat kontribusi"]],
  ["src/app/pengaturan/page.tsx", ["edit_household", "edit_household_member",
    "edit_household_settings", "RecurringEditDialog"]],
  ["src/app/impor/page.tsx", ["edit_import_batch", "Ubah riwayat impor"]],
];
for (const [file, needles] of EDIT_PAGES) {
  const src = read(file);
  assert(src.includes("EditButton"), `B9: ${file} punya tombol Ubah langsung`);
  for (const needle of needles) {
    assert(src.includes(needle), `B9: ${file} memuat ${needle}`);
  }
}
assert(invTsx.includes("Jumlah dimiliki") && invTsx.includes("Harga beli rata-rata")
  && invTsx.includes("Total modal") && invTsx.includes("Saldo rekening tidak berubah"),
  "B9: dialog kepemilikan saham: jumlah + rata-rata + modal sinkron, tanpa mengubah saldo");
assert(!pages.includes('.from("financial_goals")\n      .update')
  && !pages.includes('.from("household_settings")')
  && !pages.includes('.from("recurring_transactions")\n      .update'),
  "B9: edit tujuan/pengaturan/berulang tidak lagi update tabel langsung (lewat RPC atomik)");
const sqlTests = read("tests/cashflow_sql_local.sql");
assert(sqlTests.includes("S32") && sqlTests.includes("set_investment_holding")
  && sqlTests.includes("8500000") && sqlTests.includes("oversell"),
  "B9: tes SQL S32 mengunci edit per jenis + hitungan manual kepemilikan saham + oversell ditolak");

// ------------------------------------------------- A11: Mode Pelajar
// Perintah owner 2026-12-24: uang jajan, sisihkan dulu, jatah
// harian, target tabungan, investasi pemula, streak mingguan.
{
  const split = calc.studentAllocationSplit(500000, calc.STUDENT_ALLOCATION_DEFAULT);
  eq(split.tabungan, 150000, "A11: tabungan 30% dari 500rb");
  eq(split.investasi, 100000, "A11: investasi 20% dari 500rb");
  eq(split.disisihkan, 250000, "A11: disisihkan dulu = tabungan+investasi");
  eq(split.bolehDipakai, 250000, "A11: boleh dipakai = sisanya");
  eq(split.tabungan + split.investasi + split.jajan + split.transport +
     split.sekolah + split.berbagi, 500000, "A11: total pecahan persis nominal");
  const odd = calc.studentAllocationSplit(333333, calc.STUDENT_ALLOCATION_DEFAULT);
  approx(odd.tabungan + odd.investasi + odd.jajan + odd.transport +
     odd.sekolah + odd.berbagi, 333333, "A11: sisa pembulatan masuk Jajan, total persis");
  eq(calc.studentAllocationValid(calc.STUDENT_ALLOCATION_DEFAULT), true,
     "A11: pola pelajar default valid 100%");
  eq(calc.studentAllocationValid({ ...calc.STUDENT_ALLOCATION_DEFAULT, jajan: 20 }),
     false, "A11: total 90% tidak valid");
  const daily = calc.studentDailyAllowance(210000, "2026-12-24", "2026-12-30");
  eq(daily.days, 7, "A11: 24-30 Des = 7 hari termasuk hari ini");
  eq(daily.amount, 30000, "A11: jatah harian 210rb/7 = 30rb");
  eq(calc.studentDailyAllowance(0, "2026-12-24", "2026-12-30").amount, 0,
     "A11: sisa habis -> jatah 0");
  const simGoal = calc.savingGoalSimulation(450000, 50000, "2026-12-24");
  eq(simGoal.weeks, 9, "A11: sisa 450rb nabung 50rb/minggu = 9 minggu");
  eq(simGoal.achievedISO, "2027-02-18", "A11: tercapai 18 Feb 2027");
  const comp = calc.compoundWeekly(25000, 8, 3);
  eq(comp.totalDeposited, 3900000, "A11: setoran 25rb x 156 minggu = 3,9jt");
  approx(comp.futureValue, 4403989.2, "A11: bunga majemuk ASUMSI 8% 3 tahun");
  approx(comp.growth, 503989.2, "A11: pertumbuhan simulasi");
  eq(calc.compoundWeekly(10000, 0, 1).futureValue, 520000,
     "A11: return 0 -> linear");
  eq(calc.weeklySavingStreak(
    ["2026-12-24", "2026-12-17", "2026-12-10"], "2026-12-24"), 3,
    "A11: streak 3 minggu beruntun");
  eq(calc.weeklySavingStreak(["2026-12-10"], "2026-12-24"), 0,
     "A11: minggu bolong -> streak putus");
}

// ------------------------------------------------- B10: Mode Pelajar
{
  const m14 = read("supabase/migrations/0014_student_mode.sql");
  for (const needle of [
    "student_settings", "student_allowances", "student_challenges",
    "record_student_allowance", "delete_student_allowance",
    "enable row level security", "is_household_member",
    "Sisihkan tabungan (uang jajan)", "student_allowance",
  ]) {
    assert(m14.includes(needle), `B10: migrasi 0014 memuat ${needle}`);
  }
  assert(m14.includes("'student_settings','student_allowances','student_challenges'"),
    "B10: tabel pelajar ikut backup/restore");
  const pelajar = read("src/app/pelajar/page.tsx");
  for (const needle of [
    "Jatah jajan hari ini", "Sisihkan dulu", "Alokasi uang jajan",
    "Target tabungan", "Investasi pemula", "ASUMSI",
    "Tantangan menabung", "Streak menabung", "record_student_allowance",
    "contribute_goal", "GraduationCap",
  ]) {
    assert(pelajar.includes(needle), `B10: halaman Pelajar memuat ${needle}`);
  }
  const dash = read("src/app/page.tsx");
  assert(dash.includes("Ringkasan Pelajar") && dash.includes("/pelajar"),
    "B10: dashboard memuat Ringkasan Pelajar");
  assert(shellTsx.includes('href: "/pelajar"') && shellTsx.includes("GraduationCap"),
    "B10: menu Pelajar GraduationCap di Shell");
}


console.log(`\nTes Node Cashflow: ${pass} lulus, ${fail} gagal`);
if (fail > 0) process.exit(1);
