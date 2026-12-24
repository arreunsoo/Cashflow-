export const PERSON_LABELS: Record<string, string> = {
  suami: "Suami",
  istri: "Istri",
  bersama: "Bersama",
};

/**
 * Nama suami & istri yang diatur household (Pengaturan) menggantikan
 * label bawaan — pola sama seperti setHideBalancesFlag di format.ts:
 * useAppData memanggil ini setiap data termuat, sehingga semua
 * pemakai PERSON_LABELS langsung memakai nama terbaru.
 */
export function setPersonNames(
  husbandName?: string | null,
  wifeName?: string | null
) {
  PERSON_LABELS.suami = husbandName?.trim() ? husbandName.trim() : "Suami";
  PERSON_LABELS.istri = wifeName?.trim() ? wifeName.trim() : "Istri";
}

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  personal: "Personal",
  joint: "Bersama",
  emergency: "Dana Darurat",
  investment: "Investasi",
  cash: "Tunai",
  ewallet: "E-Wallet",
  other: "Lainnya",
};

export const TX_TYPE_LABELS: Record<string, string> = {
  income: "Pendapatan",
  expense: "Pengeluaran",
  transfer: "Transfer internal",
  investment_buy: "Beli investasi",
  investment_sell: "Jual investasi",
  investment_income: "Pendapatan investasi",
  debt_payment: "Bayar cicilan",
  emergency_in: "Setoran dana darurat",
  emergency_out: "Penarikan dana darurat",
  goal_in: "Kontribusi tujuan",
  adjustment: "Penyesuaian saldo",
  receivable_out: "Talangan keluar",
  receivable_in: "Pembayaran piutang",
  split_settlement: "Penyelesaian patungan",
};

export const ASSET_TYPE_LABELS: Record<string, string> = {
  saham: "Saham",
  reksadana: "Reksa Dana",
  emas: "Emas",
  sbn: "SBN",
  obligasi: "Obligasi",
  kripto: "Kripto",
  lainnya: "Lainnya",
};

export const DEBT_TYPE_LABELS: Record<string, string> = {
  kpr: "KPR",
  kendaraan: "Kendaraan",
  bank: "Bank",
  pribadi: "Pribadi",
  kartu_kredit: "Kartu Kredit",
  paylater: "Paylater",
  lainnya: "Lainnya",
};

/** Status alokasi PRD §2.3 (dari v_budget_usage.allocation_status). */
export const ALLOCATION_STATUS: Record<string, { label: string; tone: "emerald" | "amber" | "rose" | "slate" | "blue" | "violet" }> = {
  unallocated: { label: "Belum dialokasikan", tone: "slate" },
  allocated: { label: "Teralokasi", tone: "blue" },
  partially_moved: { label: "Sebagian dipindahkan", tone: "amber" },
  completed: { label: "Selesai", tone: "emerald" },
};

export const INTEREST_METHOD_LABELS: Record<string, string> = {
  flat: "Bunga flat",
  efektif: "Bunga efektif (menurun)",
  anuitas: "Anuitas (angsuran tetap)",
};

export const INCOME_STATUS: Record<string, { label: string; tone: "emerald" | "amber" | "rose" | "slate" }> = {
  draft: { label: "Draft", tone: "amber" },
  confirmed: { label: "Terkonfirmasi", tone: "emerald" },
  corrected: { label: "Dikoreksi", tone: "rose" },
  voided: { label: "Dibatalkan", tone: "slate" },
};

/** Maju satu periode untuk transaksi berulang. */
export function advanceDate(date: string, frequency: "weekly" | "monthly" | "yearly"): string {
  const d = new Date(date + "T00:00:00Z");
  if (frequency === "weekly") {
    d.setUTCDate(d.getUTCDate() + 7);
  } else {
    // Bulanan/tahunan: jepit tanggal ke akhir bulan tujuan agar
    // 31 Jan + 1 bulan = 28/29 Feb (bukan meluap ke Maret).
    const day = d.getUTCDate();
    d.setUTCDate(1);
    if (frequency === "monthly") d.setUTCMonth(d.getUTCMonth() + 1);
    else d.setUTCFullYear(d.getUTCFullYear() + 1);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
  }
  return d.toISOString().slice(0, 10);
}
