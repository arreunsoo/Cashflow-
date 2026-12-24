/**
 * Mode sembunyikan saldo (fitur 0010 no. 10): flag modul yang diatur
 * DataContext dari preferensi pengguna (persisten di user_preferences).
 * Saat aktif, SEMUA formatter uang menampilkan masker — satu sumber
 * kebenaran tampilan untuk seluruh aplikasi. Export file tidak
 * terpengaruh (file memang diminta pengguna secara eksplisit).
 */
let hideBalancesFlag = false;
export function setHideBalancesFlag(v: boolean) {
  hideBalancesFlag = v;
}
export function getHideBalancesFlag(): boolean {
  return hideBalancesFlag;
}
export const MASKED_MONEY = "Rp ••••••";

/** Format Rupiah: "Rp 1.250.000"; negatif memakai tanda minus: "−Rp 30.000". */
export function formatIDR(n: number | null | undefined): string {
  if (hideBalancesFlag) return MASKED_MONEY;
  if (n === null || n === undefined || Number.isNaN(n)) return "Rp 0";
  const rounded = Math.round(n);
  const grouped = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${rounded < 0 ? "−" : ""}Rp ${grouped}`;
}

/** Format bertanda untuk daftar transaksi: "+Rp 100.000" / "−Rp 30.000". */
export function formatSignedIDR(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n) || n === 0) return "Rp 0";
  return n > 0 ? `+${formatIDR(n)}` : formatIDR(n);
}

/** Singkatan sumbu grafik: 1250000 -> "1,25 jt", 500000 -> "500 rb". */
export function formatIDRShort(n: number): string {
  if (hideBalancesFlag) return "Rp ••";
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  const trim = (v: number) =>
    v.toFixed(2).replace(".", ",").replace(/,?0+$/, "");
  if (a >= 1_000_000_000) return `${sign}${trim(a / 1_000_000_000)} M`;
  if (a >= 1_000_000) return `${sign}${trim(a / 1_000_000)} jt`;
  if (a >= 1_000) return `${sign}${Math.round(a / 1_000)} rb`;
  return `${sign}${a}`;
}

/** Angka umum dengan pemisah ribuan Indonesia & desimal opsional. */
export function formatNumber(n: number, decimals = 0): string {
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/** Persentase: 24.8 -> "24,8%". */
export function formatPct(n: number | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `${n.toFixed(decimals).replace(".", ",")}%`;
}

/** Tanggal hari ini di Asia/Jakarta, format 'YYYY-MM-DD'. */
export function todayJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

/** Periode berjalan 'YYYY-MM' di Asia/Jakarta. */
export function currentPeriod(): string {
  return todayJakarta().slice(0, 7);
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return "-";
  const date = new Date(d.length <= 10 ? d + "T00:00:00+07:00" : d);
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function formatDateTime(d: string | null | undefined): string {
  if (!d) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(d));
}

export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const names = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
  ];
  if (!m) return period;
  return `${names[m - 1]} ${y}`;
}

export function shiftPeriod(period: string, delta: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function lastPeriods(period: string, count = 6): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(shiftPeriod(period, -i));
  return out;
}

export function newIdempotencyKey(prefix = "web"): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}-${rand}`;
}
