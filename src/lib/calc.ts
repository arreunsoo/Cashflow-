/**
 * Perhitungan finansial MURNI Cashflow (tanpa database) — cermin persis
 * logika RPC PostgreSQL di supabase/migrations/0002_functions.sql,
 * dipakai UI untuk pratinjau dan diuji langsung oleh tests/cashflow.test.mjs.
 *
 * UANG TIDAK DIHITUNG DENGAN FLOAT: semua aritmetika nominal memakai
 * library decimal (decimal.js) — nilai dibangun dari representasi
 * string angka agar tidak mewarisi galat biner floating point, dan
 * hanya dikonversi kembali ke number di batas fungsi. NUMERIC di
 * database tetap menjadi sumber kebenaran server.
 *
 * Kebijakan pembulatan (konsisten dengan server): nominal IDR dibulatkan
 * ke 2 desimal, half away from zero (round() NUMERIC PostgreSQL;
 * Decimal.ROUND_HALF_UP pada nilai absolut yang sama perilakunya).
 * File ini sengaja hanya memakai sintaks TypeScript yang dapat
 * di-strip Node (tanpa enum/namespaces) agar tes Node dapat
 * mengimpornya langsung.
 */
import Decimal from "decimal.js";

/** Bangun Decimal dari number lewat string (hindari galat biner float). */
const D = (n: number): Decimal => new Decimal(String(n));

/** Bulatkan Decimal ke 2 desimal, half away from zero. */
const round2D = (d: Decimal): Decimal =>
  d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export interface AllocationCategory {
  id: string;
  percentage: number;
  priority?: number;
}

export interface AllocationResult {
  categoryId: string;
  percentage: number;
  amount: number;
}

/** Bulatkan ke 2 desimal, half away from zero (meniru round() NUMERIC). */
export function round2(n: number): number {
  return round2D(D(n)).toNumber();
}

/**
 * Jumlahkan nominal uang dengan Decimal (bukan float) — dipakai
 * agregasi tampilan di halaman-halaman atas nilai NUMERIC dari server,
 * agar total bebas galat biner (0.1 + 0.2 dst).
 */
export function sumMoney<T>(items: readonly T[], pick: (item: T) => number): number {
  return round2D(
    items.reduce((acc, it) => acc.plus(D(pick(it) || 0)), new Decimal(0))
  ).toNumber();
}

/** Total persentase pos aktif; mode alokasi penuh mensyaratkan tepat 100. */
export function totalPercentage(categories: AllocationCategory[]): number {
  const sum = categories.reduce(
    (acc, c) => acc.plus(D(Number(c.percentage) || 0)),
    new Decimal(0)
  );
  return round2D(sum).toNumber();
}

export function percentagesValid(categories: AllocationCategory[]): boolean {
  return Math.abs(totalPercentage(categories) - 100) <= 0.005;
}

/**
 * Alokasi pendapatan ke pos berdasarkan persentase. Pos berprioritas
 * TERTINGGI (nilai priority terkecil; seri diputuskan persentase
 * terbesar) menyerap sisa pembulatan, sehingga total alokasi PERSIS
 * sama dengan nominal pendapatan — identik dengan confirm_income di
 * server. (Aturan Phase 2: sisa ke pos prioritas tertinggi, BUKAN pos
 * terbesar seperti build awal.)
 */
export function allocateIncome(
  amount: number,
  categories: AllocationCategory[]
): AllocationResult[] {
  const active = categories.filter((c) => c.percentage > 0);
  if (active.length === 0 || amount <= 0) return [];
  let target0 = active[0];
  for (const c of active) {
    const p = c.priority ?? 0;
    const tp = target0.priority ?? 0;
    if (p < tp || (p === tp && c.percentage > target0.percentage)) {
      target0 = c;
    }
  }
  const biggest = target0;
  const amountD = D(amount);
  const rounded = active.map((c) => ({
    categoryId: c.id,
    percentage: c.percentage,
    amountD: round2D(amountD.times(D(c.percentage)).div(100)),
  }));
  const sumRounded = rounded.reduce((s, r) => s.plus(r.amountD), new Decimal(0));
  const remainder = round2D(amountD.minus(sumRounded));
  const target = rounded.find((r) => r.categoryId === biggest.id);
  if (target) target.amountD = round2D(target.amountD.plus(remainder));
  return rounded.map((r) => ({
    categoryId: r.categoryId,
    percentage: r.percentage,
    amount: r.amountD.toNumber(),
  }));
}

/** Penggunaan anggaran: status normal / mendekati (>=80%) / melebihi (>100%). */
export function budgetStatus(
  allocated: number,
  spent: number
): "normal" | "mendekati" | "melebihi" | "tanpa_alokasi" {
  if (allocated <= 0) return spent > 0 ? "melebihi" : "tanpa_alokasi";
  const ratio = D(spent).div(D(allocated));
  if (ratio.greaterThan(1)) return "melebihi";
  if (ratio.greaterThanOrEqualTo("0.8")) return "mendekati";
  return "normal";
}

/** Target dana darurat = pengeluaran wajib bulanan x pengali (default 6). */
export function emergencyTarget(monthlyMandatory: number, multiplier = 6): number {
  return round2D(D(Math.max(0, monthlyMandatory)).times(D(multiplier))).toNumber();
}

export function progressPct(current: number, target: number): number {
  if (target <= 0) return 0;
  return round2D(D(current).div(D(target)).times(100)).toNumber();
}

/**
 * Proyeksi nilai investasi (SIMULASI, bukan janji hasil):
 * FV = nilai sekarang x (1+r)^n + setoran bulanan x (((1+rm)^12n - 1)/rm),
 * r = return tahunan asumsi, rm = r/12. Return 0 -> akumulasi linear.
 */
export function projectInvestment(
  currentValue: number,
  monthlyContribution: number,
  annualReturnPct: number,
  years: number
): number {
  const months = Math.max(0, Math.round(years * 12));
  const rm = D(annualReturnPct).div(100).div(12);
  const growth = D(1).plus(rm).pow(months);
  const fvCurrent = D(currentValue).times(growth);
  const fvContrib = rm.isZero()
    ? D(monthlyContribution).times(months)
    : D(monthlyContribution).times(growth.minus(1).div(rm));
  return round2D(fvCurrent.plus(fvContrib)).toNumber();
}

/**
 * Return % = P/L / cost basis x 100. Mengembalikan null bila cost
 * basis nol/kosong (posisi kosong) — tidak pernah membagi dengan nol.
 */
export function returnPct(pl: number, costBasis: number): number | null {
  if (costBasis <= 0) return null;
  return round2D(D(pl).div(D(costBasis)).times(100)).toNumber();
}

export type InterestMethod = "flat" | "efektif" | "anuitas";

/**
 * Default metode bunga per jenis utang (keputusan owner 2026-12-08,
 * standar umum): KPR/kredit bank/kendaraan -> anuitas; paylater
 * (dan koperasi) -> flat; pinjaman lain -> efektif. Tetap dapat
 * diubah per utang oleh pengguna.
 */
export function defaultInterestMethod(debtType: string): InterestMethod {
  if (debtType === "kpr" || debtType === "bank" || debtType === "kendaraan") return "anuitas";
  if (debtType === "paylater") return "flat";
  return "efektif";
}

export interface ScheduleRow {
  period: number;
  payment: number;
  principal: number;
  interest: number;
  balance: number;
}

/**
 * Jadwal angsuran dengan pemisahan pokok/bunga per periode:
 *  - flat    : bunga tetap dari pokok AWAL; pokok rata per bulan.
 *  - efektif : pokok rata per bulan; bunga dari SISA pokok (menurun).
 *  - anuitas : angsuran tetap; bunga dari sisa pokok; pokok sisanya.
 * Baris terakhir menyerap sisa pembulatan sehingga total pokok PERSIS
 * sama dengan pokok awal dan saldo akhir 0. Semua uang via Decimal.
 */
export function amortizationSchedule(
  principal: number,
  annualRatePct: number,
  months: number,
  method: InterestMethod
): ScheduleRow[] {
  const n = Math.max(0, Math.floor(months));
  if (n === 0 || principal <= 0) return [];
  const P = D(principal);
  const r = D(annualRatePct).div(1200); // suku bunga per bulan (desimal)
  const rows: ScheduleRow[] = [];
  let balance = P;

  const annuityPayment = r.isZero()
    ? P.div(n)
    : P.times(r).div(D(1).minus(D(1).plus(r).pow(-n)));

  for (let i = 1; i <= n; i++) {
    const last = i === n;
    let interest: Decimal;
    let principalPart: Decimal;
    if (method === "flat") {
      interest = P.times(r);
      principalPart = last ? balance : P.div(n);
    } else if (method === "efektif") {
      interest = balance.times(r);
      principalPart = last ? balance : P.div(n);
    } else {
      interest = balance.times(r);
      principalPart = last ? balance : annuityPayment.minus(interest);
      if (principalPart.greaterThan(balance)) principalPart = balance;
    }
    const interestR = round2D(interest);
    const principalR = round2D(principalPart);
    balance = balance.minus(principalR);
    if (balance.isNegative()) balance = D(0);
    rows.push({
      period: i,
      payment: round2D(principalR.plus(interestR)).toNumber(),
      principal: principalR.toNumber(),
      interest: interestR.toNumber(),
      balance: round2D(balance).toNumber(),
    });
  }
  return rows;
}

export interface PayoffSimulation {
  months: number;
  totalInterest: number;
  totalPaid: number;
}

/**
 * Simulasi pelunasan dengan cicilan tetap + ekstra per bulan,
 * mengikuti metode bunga utang itu sendiri. Berhenti saat lunas
 * (maks 600 bulan). Bunga flat dihitung dari pokok awal selama
 * pokok belum lunas — sesuai sifat bunga flat.
 */
export function simulatePayoff(
  principal: number,
  annualRatePct: number,
  monthlyPayment: number,
  extraPerMonth: number,
  method: InterestMethod
): PayoffSimulation {
  const r = D(annualRatePct).div(1200);
  const original = D(principal);
  let balance = original;
  let totalInterest = D(0);
  let months = 0;
  const payCapacity = D(monthlyPayment).plus(D(extraPerMonth));
  while (balance.greaterThan(0) && months < 600) {
    const interest = method === "flat" ? original.times(r) : balance.times(r);
    let principalPart = payCapacity.minus(interest);
    if (principalPart.lessThanOrEqualTo(0)) {
      // Cicilan tidak menutup bunga: tidak akan pernah lunas.
      return { months: Number.POSITIVE_INFINITY, totalInterest: Number.POSITIVE_INFINITY, totalPaid: Number.POSITIVE_INFINITY };
    }
    if (principalPart.greaterThan(balance)) principalPart = balance;
    totalInterest = totalInterest.plus(round2D(interest));
    balance = balance.minus(round2D(principalPart));
    months++;
  }
  const totalPaid = round2D(original.plus(totalInterest));
  return {
    months,
    totalInterest: round2D(totalInterest).toNumber(),
    totalPaid: totalPaid.toNumber(),
  };
}

/** Sisa utang = pokok awal - total pembayaran pokok. */
export function debtOutstanding(
  initialAmount: number,
  principalPayments: number[]
): number {
  const paid = principalPayments.reduce((s, p) => s.plus(D(p)), new Decimal(0));
  return round2D(D(initialAmount).minus(paid)).toNumber();
}

export interface Lot {
  quantityRemaining: number;
  costPerUnit: number;
}

/** Posisi portofolio dari lot (weighted average) + harga terakhir. */
export function portfolioPosition(
  lots: Lot[],
  latestPrice: number | null
): {
  units: number;
  costBasis: number;
  avgCost: number | null;
  marketValue: number | null;
  unrealizedPl: number | null;
} {
  const unitsD = lots.reduce((s, l) => s.plus(D(l.quantityRemaining)), new Decimal(0));
  const costBasisD = round2D(
    lots.reduce(
      (s, l) => s.plus(D(l.quantityRemaining).times(D(l.costPerUnit))),
      new Decimal(0)
    )
  );
  const units = unitsD.toNumber();
  const costBasis = costBasisD.toNumber();
  const avgCost = units > 0 ? costBasisD.div(unitsD).toNumber() : null;
  const marketValueD =
    latestPrice === null ? null : round2D(unitsD.times(D(latestPrice)));
  const marketValue = marketValueD === null ? null : marketValueD.toNumber();
  const unrealizedPl =
    marketValueD === null ? null : round2D(marketValueD.minus(costBasisD)).toNumber();
  return { units, costBasis, avgCost, marketValue, unrealizedPl };
}

/**
 * Simulasi penjualan sebagian dengan cost basis WEIGHTED AVERAGE:
 * realized = hasil jual (qty x harga - fee) - cost basis unit terjual.
 * Lot tersisa dikurangi PROPORSIONAL (fraksi sama di semua lot) agar
 * cost basis tersisa selalu persis = cost basis awal - cost_sold,
 * identik dengan investment_sell di server.
 */
export function simulateSell(
  lots: Lot[],
  quantity: number,
  price: number,
  fee: number
): {
  proceeds: number;
  costSold: number;
  realizedPl: number;
  remainingLots: Lot[];
} {
  const unitsD = lots.reduce((s, l) => s.plus(D(l.quantityRemaining)), new Decimal(0));
  const units = unitsD.toNumber();
  if (D(quantity).greaterThan(unitsD.plus("0.000000001"))) {
    throw new Error("Jumlah jual melebihi unit yang dimiliki");
  }
  const costBasisD = lots.reduce(
    (s, l) => s.plus(D(l.quantityRemaining).times(D(l.costPerUnit))),
    new Decimal(0)
  );
  const wa = units > 0 ? costBasisD.div(unitsD) : new Decimal(0);
  const costSoldD = round2D(D(quantity).times(wa));
  const proceedsD = round2D(round2D(D(quantity).times(D(price))).minus(D(fee)));
  const realizedPlD = round2D(proceedsD.minus(costSoldD));
  const fraction = units > 0 ? D(quantity).div(unitsD) : new Decimal(0);
  const keep = new Decimal(1).minus(fraction);
  const remainingLots = lots.map((l) => ({
    ...l,
    quantityRemaining: D(l.quantityRemaining).times(keep).toNumber(),
  }));
  return {
    proceeds: proceedsD.toNumber(),
    costSold: costSoldD.toNumber(),
    realizedPl: realizedPlD.toNumber(),
    remainingLots,
  };
}

/* =====================================================================
 * Fitur perbandingan SAVVR (0010) — perhitungan murni pendamping.
 * ===================================================================== */

/** Angka finite apa adanya; NaN/Infinity -> 0 (input rusak tidak meracuni hasil). */
const fin = (n: number): number => (Number.isFinite(n) ? n : 0);

/** Konversi nilai mata uang asing ke IDR memakai kurs manual berlabel. */
export function fxToIDR(amount: number, fxRate: number): number {
  if (!(fxRate > 0) || !Number.isFinite(fxRate) || !Number.isFinite(amount)) return 0;
  return round2D(D(amount).times(D(fxRate))).toNumber();
}

export interface SplitItemInput {
  id: string;
  amount: number;
}

export interface SplitShare {
  itemId: string | null; // null = bagian tingkat tagihan (pajak/service/custom)
  participantId: string;
  amount: number;
}

export interface SplitResult {
  subtotal: number;
  taxAmount: number;
  serviceAmount: number;
  grandTotal: number;
  perParticipant: { participantId: string; total: number }[];
  shares: SplitShare[];
}

/**
 * Hitung bagian patungan. Setiap item dibagi ke peserta yang ditugasi
 * menurut BOBOT (bagi rata = bobot sama; persentase = bobot persen;
 * nominal custom diterjemahkan pemanggil menjadi bobot/item sintetis).
 * Pajak & service charge dihitung dari subtotal lalu didistribusikan
 * PROPORSIONAL terhadap subtotal bagian tiap peserta, sebagai shares
 * itemId=null. Sisa pembulatan per item diserap peserta berbobot
 * terbesar pertama agar total shares PERSIS = grand total.
 */
export function computeSplitBill(input: {
  items: SplitItemInput[];
  assignments: Record<string, Record<string, number>>; // itemId -> participantId -> weight
  taxPct?: number;
  servicePct?: number;
}): SplitResult {
  // Persen dijepit ke rentang sah skema DB (0–100); non-finite -> 0.
  const clampPct = (n: number | undefined): number =>
    Math.min(100, Math.max(0, fin(n ?? 0)));
  const taxPct = clampPct(input.taxPct);
  const servicePct = clampPct(input.servicePct);
  const shares: SplitShare[] = [];
  const perMap = new Map<string, Decimal>();
  const addShare = (itemId: string | null, pid: string, amt: Decimal) => {
    const r = round2D(amt);
    if (r.isZero() || r.isNegative()) return;
    shares.push({ itemId, participantId: pid, amount: r.toNumber() });
    perMap.set(pid, (perMap.get(pid) ?? new Decimal(0)).plus(r));
  };

  let subtotal = new Decimal(0);
  for (const item of input.items) {
    // Nominal item negatif/non-finite tidak sah (constraint DB >= 0):
    // diperlakukan 0 agar tidak menghasilkan bagian negatif.
    const amt = D(Math.max(0, fin(item.amount)));
    subtotal = subtotal.plus(amt);
    const weights = input.assignments[item.id] ?? {};
    const entries = Object.entries(weights).filter(([, w]) => w > 0);
    if (entries.length === 0 || amt.isZero()) continue;
    const amtR = round2D(amt);
    const totalW = entries.reduce((s, [, w]) => s.plus(D(w)), new Decimal(0));
    const parts = entries.map(([pid, w]) => ({
      pid,
      w: D(w),
      raw: amtR.times(D(w)).div(totalW),
    }));
    let assigned = new Decimal(0);
    parts.forEach((p, i) => {
      // Peserta terakhir menyerap sisa DARI NILAI TERBULAT item, agar
      // jumlah bagian per item persis = nominal item (2 desimal).
      const v = i === parts.length - 1 ? amtR.minus(assigned) : round2D(p.raw);
      assigned = assigned.plus(v);
      addShare(item.id, p.pid, v);
    });
  }
  const subtotalR = round2D(subtotal);
  const taxAmount = round2D(subtotalR.times(D(taxPct)).div(100));
  const serviceAmount = round2D(subtotalR.times(D(servicePct)).div(100));
  const extras = taxAmount.plus(serviceAmount);
  if (!extras.isZero() && subtotalR.greaterThan(0) && perMap.size > 0) {
    // Distribusi proporsional ke subtotal bagian; sisa ke bagian terbesar.
    const pids = [...perMap.entries()].sort((a, b) =>
      b[1].comparedTo(a[1])
    );
    let assigned = new Decimal(0);
    pids.forEach(([pid, sub], i) => {
      const v =
        i === pids.length - 1
          ? extras.minus(assigned)
          : round2D(extras.times(sub).div(subtotalR));
      assigned = assigned.plus(v);
      addShare(null, pid, v);
    });
  }
  const perParticipant = [...perMap.entries()].map(([participantId, total]) => ({
    participantId,
    total: round2D(total).toNumber(),
  }));
  // Invariant: total shares PERSIS = grand total. Bila tidak ada
  // peserta sama sekali, pajak/service tidak dapat didistribusikan,
  // jadi tidak ikut dihitung ke grand total (bukan hilang diam-diam:
  // taxAmount/serviceAmount tetap dilaporkan apa adanya).
  const distributed = shares.reduce((s, x) => s.plus(D(x.amount)), new Decimal(0));
  return {
    subtotal: subtotalR.toNumber(),
    taxAmount: taxAmount.toNumber(),
    serviceAmount: serviceAmount.toNumber(),
    grandTotal: round2D(distributed).toNumber(),
    perParticipant,
    shares,
  };
}

/** Sisa piutang = nominal awal - total pembayaran diterima. */
export function receivableOutstanding(amount: number, payments: number[]): number {
  const paid = payments.reduce((s, p) => s.plus(D(p)), new Decimal(0));
  return round2D(D(amount).minus(paid)).toNumber();
}

export interface HealthComponents {
  savingsRatePct: number; // (masuk - keluar) / masuk x 100 periode berjalan
  emergencyProgressPct: number; // 0..100+ dari target dana darurat
  debtBurdenPct: number; // cicilan bulanan / pendapatan bulanan x 100
  cashflow: number; // arus kas bersih periode berjalan
  income: number; // pendapatan periode berjalan (basis rasio arus kas)
}

export interface HealthScore {
  score: number; // 0..100
  label: string;
  components: { key: string; label: string; score: number; weight: number }[];
}

const clamp100 = (d: Decimal): Decimal =>
  d.lessThan(0) ? new Decimal(0) : d.greaterThan(100) ? new Decimal(100) : d;

/**
 * Skor kesehatan keuangan 0–100 dengan komponen TRANSPARAN (bobot
 * ditampilkan ke pengguna): menabung 30, dana darurat 30, beban utang
 * 25, arus kas 15. Setiap komponen 0–100:
 *  - menabung: rasio tabungan 30% = penuh (linear).
 *  - dana darurat: progress menuju target (jenuh di 100%).
 *  - beban utang: cicilan 0% dari pendapatan = 100; 50% = 0 (linear).
 *  - arus kas: surplus = 100; defisit diskalakan terhadap pendapatan
 *    (defisit 50% dari pendapatan = 0).
 */
export function healthScore(h: HealthComponents): HealthScore {
  // Input non-finite (NaN/Infinity dari data rusak) diperlakukan 0 agar
  // skor tidak ikut menjadi NaN; pendapatan 0 + defisit -> arus kas 0.
  const savingsRatePct = fin(h.savingsRatePct);
  const emergencyProgressPct = fin(h.emergencyProgressPct);
  const debtBurdenPct = fin(h.debtBurdenPct);
  const cashflow = fin(h.cashflow);
  const income = fin(h.income);
  const savings = clamp100(D(Math.max(0, savingsRatePct)).div(30).times(100));
  const emergency = clamp100(D(emergencyProgressPct));
  const debt = clamp100(new Decimal(100).minus(D(Math.max(0, debtBurdenPct)).times(2)));
  const cf =
    cashflow >= 0
      ? new Decimal(100)
      : income > 0
        ? clamp100(new Decimal(100).plus(D(cashflow).div(D(income)).times(200)))
        : new Decimal(0);
  const parts = [
    { key: "savings", label: "Rasio menabung", score: savings, weight: 30 },
    { key: "emergency", label: "Dana darurat", score: emergency, weight: 30 },
    { key: "debt", label: "Beban utang", score: debt, weight: 25 },
    { key: "cashflow", label: "Arus kas", score: cf, weight: 15 },
  ];
  const total = parts.reduce(
    (s, p) => s.plus(p.score.times(p.weight).div(100)),
    new Decimal(0)
  );
  const score = Math.round(total.toNumber());
  const label =
    score >= 85 ? "Sangat sehat" :
    score >= 70 ? "Sehat" :
    score >= 50 ? "Cukup" :
    score >= 30 ? "Perlu perhatian" : "Kritis";
  return {
    score,
    label,
    components: parts.map((p) => ({
      key: p.key,
      label: p.label,
      score: Math.round(p.score.toNumber()),
      weight: p.weight,
    })),
  };
}

/** Tanggal gajian berikutnya (inklusif hari ini) untuk tanggal gajian 1–31. */
export function nextPayday(fromISO: string, paydayDay: number): string {
  const day = Math.min(31, Math.max(1, Math.floor(paydayDay) || 1));
  const [y, m, d] = fromISO.split("-").map(Number);
  // Tanggal sumber tidak valid -> kembalikan apa adanya (jangan mengarang).
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d) ||
      m < 1 || m > 12 || d < 1 || d > 31) {
    return fromISO;
  }
  const lastThis = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const thisMonthPayday = Math.min(day, lastThis);
  if (d <= thisMonthPayday) {
    return `${y}-${String(m).padStart(2, "0")}-${String(thisMonthPayday).padStart(2, "0")}`;
  }
  const nm = m === 12 ? 1 : m + 1;
  const ny = m === 12 ? y + 1 : y;
  const lastNext = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(day, lastNext)).padStart(2, "0")}`;
}

/** Jumlah hari dari `fromISO` sampai `toISO` (selisih tanggal UTC). */
export function daysBetween(fromISO: string, toISO: string): number {
  const a = Date.parse(fromISO + "T00:00:00Z");
  const b = Date.parse(toISO + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000);
}

/**
 * Jatah aman belanja harian = sisa pos fleksibel / sisa hari sampai
 * gajian (termasuk hari ini). Sisa negatif -> 0. Dibulatkan ke bawah
 * ke ratusan agar tidak melebihi sisa sebenarnya.
 */
export function dailyAllowance(
  remainingFlexible: number,
  todayISO: string,
  paydayDay: number
): { amount: number; days: number; payday: string } {
  const payday = nextPayday(todayISO, paydayDay);
  const rawDays = daysBetween(todayISO, payday) + 1;
  const days = Number.isFinite(rawDays) ? Math.max(1, rawDays) : 1;
  // !(x > 0) juga menangkap NaN: sisa negatif/nol/rusak -> jatah 0.
  if (!(remainingFlexible > 0)) return { amount: 0, days, payday };
  const raw = D(remainingFlexible).div(days);
  const floored = raw.div(100).floor().times(100);
  return { amount: floored.toNumber(), days, payday };
}

/** Level kekayaan bersih (gamifikasi) — ambang & nama tampil di UI. */
export const WEALTH_LEVELS: { min: number; name: string }[] = [
  { min: 0, name: "Benih" },
  { min: 10_000_000, name: "Tunas" },
  { min: 50_000_000, name: "Tumbuh" },
  { min: 100_000_000, name: "Subur" },
  { min: 250_000_000, name: "Lebat" },
  { min: 500_000_000, name: "Rimbun" },
  { min: 1_000_000_000, name: "Hutan" },
];

export function wealthLevel(netWorthInput: number): {
  level: number;
  name: string;
  nextAt: number | null;
  progressPct: number;
} {
  const netWorthValue = fin(netWorthInput);
  let idx = 0;
  for (let i = 0; i < WEALTH_LEVELS.length; i++) {
    if (netWorthValue >= WEALTH_LEVELS[i].min) idx = i;
  }
  const cur = WEALTH_LEVELS[idx];
  const next = WEALTH_LEVELS[idx + 1] ?? null;
  const progressPct = next
    ? Math.min(
        100,
        Math.max(
          0,
          ((netWorthValue - cur.min) / (next.min - cur.min)) * 100
        )
      )
    : 100;
  return {
    level: idx + 1,
    name: cur.name,
    nextAt: next ? next.min : null,
    progressPct: Math.round(progressPct * 10) / 10,
  };
}

/**
 * Streak hari mencatat BERUNTUN yang berakhir hari ini (atau kemarin,
 * sebagai toleransi sebelum hari ini berakhir). Tanggal = 'YYYY-MM-DD'.
 */
export function activityStreak(dates: string[], todayISO: string): number {
  const set = new Set(dates);
  const cursor = new Date(todayISO + "T00:00:00Z");
  if (Number.isNaN(cursor.getTime())) return 0;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (!set.has(iso(cursor))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    if (!set.has(iso(cursor))) return 0;
  }
  let streak = 0;
  while (set.has(iso(cursor))) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

/**
 * Kekayaan bersih tanpa double counting:
 * aset = saldo semua rekening (termasuk rekening dana darurat, rekening
 * tujuan, dan kas di rekening investasi) + nilai pasar posisi investasi;
 * liabilitas = sisa utang (pokok). Dana darurat/tujuan TIDAK ditambah
 * lagi karena sudah termasuk dalam saldo rekeningnya.
 */
export function netWorth(
  accountsTotal: number,
  investmentsMarketValue: number,
  debtsOutstandingTotal: number
): number {
  return round2D(
    D(accountsTotal).plus(D(investmentsMarketValue)).minus(D(debtsOutstandingTotal))
  ).toNumber();
}

/* =====================================================================
 * MODE PELAJAR (0014) — uang jajan, sisihkan dulu, jatah harian,
 * target tabungan, investasi pemula, tantangan, streak mingguan.
 * Cermin logika RPC record_student_allowance di migrasi 0014.
 * ===================================================================== */

export interface StudentAllocation {
  tabungan: number;
  investasi: number;
  jajan: number;
  transport: number;
  sekolah: number;
  berbagi: number;
}

/** Pola alokasi pelajar siap pakai (total 100%). */
export const STUDENT_ALLOCATION_DEFAULT: StudentAllocation = {
  tabungan: 30,
  investasi: 20,
  jajan: 30,
  transport: 10,
  sekolah: 5,
  berbagi: 5,
};

export const STUDENT_ALLOCATION_KEYS: (keyof StudentAllocation)[] = [
  "tabungan", "investasi", "jajan", "transport", "sekolah", "berbagi",
];

export function studentAllocationValid(a: StudentAllocation): boolean {
  const vals = STUDENT_ALLOCATION_KEYS.map((k) => Number(a[k]) || 0);
  if (vals.some((v) => v < 0 || v > 100)) return false;
  return Math.abs(vals.reduce((s, v) => s + v, 0) - 100) <= 0.005;
}

export interface StudentSplit extends StudentAllocation {
  /** Tabungan + investasi yang disisihkan di awal. */
  disisihkan: number;
  /** Jajan + transport + sekolah + berbagi (uang yang boleh dipakai). */
  bolehDipakai: number;
}

/**
 * Pecah uang jajan menurut persen alokasi pelajar. Sisa pembulatan
 * masuk ke pos Jajan agar total PERSIS sama dengan nominal masuk —
 * identik dengan RPC record_student_allowance.
 */
export function studentAllocationSplit(
  amount: number,
  pct: StudentAllocation
): StudentSplit {
  const zero: StudentSplit = {
    tabungan: 0, investasi: 0, jajan: 0, transport: 0, sekolah: 0,
    berbagi: 0, disisihkan: 0, bolehDipakai: 0,
  };
  if (!(amount > 0) || !studentAllocationValid(pct)) return zero;
  const amt = D(amount);
  const parts = {} as Record<keyof StudentAllocation, Decimal>;
  let sum = new Decimal(0);
  for (const k of STUDENT_ALLOCATION_KEYS) {
    parts[k] = round2D(amt.times(D(Number(pct[k]) || 0)).div(100));
    sum = sum.plus(parts[k]);
  }
  parts.jajan = round2D(parts.jajan.plus(round2D(amt.minus(sum))));
  const out = {} as Record<keyof StudentAllocation, number>;
  for (const k of STUDENT_ALLOCATION_KEYS) out[k] = parts[k].toNumber();
  return {
    ...out,
    disisihkan: round2D(parts.tabungan.plus(parts.investasi)).toNumber(),
    bolehDipakai: round2D(
      parts.jajan.plus(parts.transport).plus(parts.sekolah).plus(parts.berbagi)
    ).toNumber(),
  };
}

/**
 * Jatah jajan harian pelajar = sisa uang boleh dipakai / hari sampai
 * uang berikutnya (termasuk hari ini). Dibulatkan ke bawah ke
 * ratusan agar tidak melebihi sisa sebenarnya.
 */
export function studentDailyAllowance(
  remainingSpendable: number,
  todayISO: string,
  nextAllowanceISO: string | null
): { amount: number; days: number } {
  const rawDays = nextAllowanceISO
    ? daysBetween(todayISO, nextAllowanceISO) + 1
    : 7;
  const days = Number.isFinite(rawDays) ? Math.max(1, rawDays) : 7;
  if (!(remainingSpendable > 0)) return { amount: 0, days };
  const floored = D(remainingSpendable).div(days).div(100).floor().times(100);
  return { amount: floored.toNumber(), days };
}

/**
 * Simulasi target tabungan: menabung `weekly` per minggu, sisa
 * `remaining` tercapai dalam berapa minggu dan tanggal berapa
 * (setoran pertama minggu ini). weekly <= 0 -> null.
 */
export function savingGoalSimulation(
  remaining: number,
  weekly: number,
  fromISO: string
): { weeks: number; achievedISO: string } | null {
  if (!(weekly > 0)) return null;
  if (!(remaining > 0)) return { weeks: 0, achievedISO: fromISO };
  const weeks = Math.ceil(D(remaining).div(D(weekly)).toNumber());
  const d = new Date(fromISO + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + (weeks - 1) * 7);
  return { weeks, achievedISO: d.toISOString().slice(0, 10) };
}

/**
 * Simulasi bunga majemuk setoran mingguan (ASUMSI, bukan janji):
 * FV = mingguan x (((1+rm)^n - 1)/rm), rm = return tahunan/52,
 * n = 52 x tahun. Return 0 -> akumulasi linear.
 */
export function compoundWeekly(
  weekly: number,
  annualReturnPct: number,
  years: number
): { futureValue: number; totalDeposited: number; growth: number } {
  const weeks = Math.max(0, Math.round(years * 52));
  const deposited = round2D(D(Math.max(0, weekly)).times(weeks));
  const rm = D(annualReturnPct).div(100).div(52);
  const fv = rm.isZero()
    ? deposited
    : D(Math.max(0, weekly)).times(
        D(1).plus(rm).pow(weeks).minus(1).div(rm)
      );
  const fvR = round2D(fv);
  return {
    futureValue: fvR.toNumber(),
    totalDeposited: deposited.toNumber(),
    growth: round2D(fvR.minus(deposited)).toNumber(),
  };
}

/** Senin (awal minggu) dari tanggal ISO, sebagai ISO. */
function mondayOf(iso: string): string | null {
  const d = new Date(iso + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return null;
  const dow = (d.getUTCDay() + 6) % 7; // Senin=0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/**
 * Streak menabung mingguan: minggu beruntun (Senin–Minggu) yang
 * berakhir minggu ini (atau minggu lalu sebagai toleransi) dan
 * masing-masing punya minimal satu tanggal menabung.
 */
export function weeklySavingStreak(dates: string[], todayISO: string): number {
  const weeks = new Set<string>();
  for (const dt of dates) {
    const m = mondayOf(dt);
    if (m) weeks.add(m);
  }
  let cursor = mondayOf(todayISO);
  if (!cursor) return 0;
  if (!weeks.has(cursor)) {
    const d = new Date(cursor + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - 7);
    cursor = d.toISOString().slice(0, 10);
    if (!weeks.has(cursor)) return 0;
  }
  let streak = 0;
  const d = new Date(cursor + "T00:00:00Z");
  while (weeks.has(d.toISOString().slice(0, 10))) {
    streak++;
    d.setUTCDate(d.getUTCDate() - 7);
  }
  return streak;
}
