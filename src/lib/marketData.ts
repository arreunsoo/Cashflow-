/**
 * Market Data Service — arsitektur provider adapter (PRD §3.5.1).
 *
 *   Investment module -> Market Data Service -> provider adapter
 *     -> validasi -> market_prices (disimpan via RPC set_market_price)
 *     -> portfolio valuation.
 *
 * Provider yang tersedia saat ini: MANUAL (default & selalu aktif).
 * Tanpa provider/API key yang sah, aplikasi TIDAK mengarang harga
 * "live": harga diinput manual dan wajib berlabel status yang jujur
 * (Live / Delayed / Last Available / Manual). Provider berbayar/resmi
 * (IDX, NAB reksa dana, harga emas, SBN) dapat ditambahkan dengan
 * mengimplementasikan interface MarketDataProvider lalu mendaftarkannya
 * di getMarketDataProvider() — kunci API hanya dibaca di server
 * (route handler), tidak pernah di browser.
 */

export type PriceStatus = "live" | "delayed" | "last_available" | "manual";

export interface PriceQuote {
  price: number;
  status: PriceStatus;
  source: string;
  capturedAt: string; // ISO timestamp
}

export interface MarketDataProvider {
  readonly name: string;
  /** Ambil harga terkini untuk satu instrumen; null bila tidak tersedia. */
  fetchPrice(instrument: {
    code: string | null;
    assetType: string;
    name: string;
  }): Promise<PriceQuote | null>;
}

/** Provider manual: tidak mengambil data dari mana pun. */
export class ManualProvider implements MarketDataProvider {
  readonly name = "manual";
  async fetchPrice(): Promise<PriceQuote | null> {
    return null;
  }
}

/**
 * Provider MOCK — khusus pengembangan/uji. Mengembalikan harga contoh
 * yang DETERMINISTIK dari tabel contoh di bawah, SELALU berlabel
 * status "delayed" dan sumber yang menyebut kata Mock secara eksplisit.
 * BUKAN harga pasar nyata dan tidak pernah aktif secara default.
 */
const MOCK_PRICES: Record<string, number> = {
  BBCA: 9750,
  BBRI: 5425,
  BMRI: 7150,
  GOTO: 68,
  XAU: 1350000, // emas per gram (contoh)
};

export class MockProvider implements MarketDataProvider {
  readonly name = "mock";
  async fetchPrice(instrument: {
    code: string | null;
    assetType: string;
    name: string;
  }): Promise<PriceQuote | null> {
    const key = (instrument.code ?? "").toUpperCase();
    const price = MOCK_PRICES[key];
    if (price === undefined) return null;
    return {
      price,
      status: "delayed",
      source: "Mock (data contoh — BUKAN harga pasar nyata)",
      capturedAt: new Date().toISOString(),
    };
  }
}

/** Validasi kutipan harga: angka finite dan > 0. */
export function isValidQuote(q: PriceQuote | null | undefined): q is PriceQuote {
  return !!q && Number.isFinite(q.price) && q.price > 0;
}

export interface PriceServiceOptions {
  /** Masa berlaku cache per instrumen (ms). Default 5 menit. */
  ttlMs?: number;
  /** Jumlah percobaan ulang saat provider gagal. Default 2. */
  retries?: number;
  /** Jam yang dapat disuntik untuk pengujian. */
  now?: () => number;
}

/**
 * Lapisan layanan harga: cache + validasi + retry + fallback.
 * Bila provider gagal/invalid setelah retry, layanan mengembalikan
 * harga valid terakhir yang diketahui dengan status DITURUNKAN secara
 * jujur menjadi "last_available" (kecuali harga manual, yang tetap
 * "manual"). Tanpa harga terakhir, hasilnya null — tidak mengarang.
 */
export class PriceService {
  private cache = new Map<string, { quote: PriceQuote; at: number }>();
  private provider: MarketDataProvider;
  private opts: PriceServiceOptions;

  constructor(provider: MarketDataProvider, opts: PriceServiceOptions = {}) {
    this.provider = provider;
    this.opts = opts;
  }

  private keyOf(instrument: { code: string | null; assetType: string; name: string }): string {
    // Kode dinormalisasi huruf besar: "bbca" dan "BBCA" adalah
    // instrumen yang sama dan berbagi satu entri cache.
    return `${instrument.assetType}:${(instrument.code ?? instrument.name).toUpperCase()}`;
  }

  async getPrice(
    instrument: { code: string | null; assetType: string; name: string },
    lastKnown?: PriceQuote | null
  ): Promise<PriceQuote | null> {
    const now = this.opts.now ?? Date.now;
    const ttl = this.opts.ttlMs ?? 5 * 60_000;
    const key = this.keyOf(instrument);
    const hit = this.cache.get(key);
    if (hit && now() - hit.at < ttl) return hit.quote;

    const retries = this.opts.retries ?? 2;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const quote = await this.provider.fetchPrice(instrument);
        if (isValidQuote(quote)) {
          this.cache.set(key, { quote, at: now() });
          return quote;
        }
      } catch {
        // lanjut ke percobaan berikutnya / fallback
      }
    }

    const fallback = lastKnown ?? hit?.quote ?? null;
    if (fallback) {
      return {
        ...fallback,
        status: fallback.status === "manual" ? "manual" : "last_available",
      };
    }
    return null;
  }
}

/**
 * Pilih provider aktif. Saat ini selalu ManualProvider — provider lain
 * hanya boleh diaktifkan bila kredensial resminya sudah dikonfigurasi
 * di server (MARKET_DATA_PROVIDER / MARKET_DATA_API_KEY) DAN adapter-nya
 * sudah diimplementasikan + diverifikasi. Mengembalikan manual secara
 * eksplisit lebih jujur daripada berpura-pura live.
 */
export function getMarketDataProvider(): MarketDataProvider {
  return new ManualProvider();
}

/* =====================================================================
 * Provider LIVE (keputusan owner 2026-12-08) — semua panggilan lewat
 * route server /api/market (API pihak ketiga tidak pernah dipanggil
 * langsung dari browser; kunci MetalPriceAPI hanya hidup di server).
 * Label status JUJUR per kelas aset:
 *  - Kripto (CoinGecko, gratis resmi tanpa kunci): "live" saat fetch
 *    segar berhasil; fallback PriceService menurunkannya sendiri.
 *  - Saham IDX (Yahoo Finance, jalur TIDAK resmi): SELALU "delayed",
 *    sumber selalu ditampilkan; tidak pernah diklaim live.
 *  - Emas (MetalPriceAPI, kunci env server): "live" saat tersedia;
 *    tanpa kunci route menjawab 503 dan provider mengembalikan null
 *    (harga tetap manual berlabel — integrasi menunggu kunci).
 *  - Reksa dana & SBN: tetap manual (tidak ada API terbuka).
 * ===================================================================== */

async function fetchMarketQuote(params: Record<string, string>): Promise<PriceQuote | null> {
  const qs = new URLSearchParams(params).toString();
  // Timeout sisi klien: route yang menggantung tidak boleh menggantung
  // UI; kegagalan/timeout dilempar ke PriceService -> retry/fallback.
  const res = await fetch(`/api/market?${qs}`, {
    method: "GET",
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as PriceQuote;
  return isValidQuote(body) ? body : null;
}

/** Kripto via CoinGecko (lewat server). Kode = simbol (BTC, ETH, …). */
export class CoinGeckoProvider implements MarketDataProvider {
  readonly name = "coingecko";
  async fetchPrice(instrument: { code: string | null; assetType: string }): Promise<PriceQuote | null> {
    if (instrument.assetType !== "kripto" || !instrument.code) return null;
    return fetchMarketQuote({ kind: "crypto", code: instrument.code.toUpperCase() });
  }
}

/** Saham IDX via Yahoo Finance (tidak resmi) — selalu Delayed. */
export class YahooIDXProvider implements MarketDataProvider {
  readonly name = "yahoo-idx";
  async fetchPrice(instrument: { code: string | null; assetType: string }): Promise<PriceQuote | null> {
    if (instrument.assetType !== "saham" || !instrument.code) return null;
    return fetchMarketQuote({ kind: "stock", code: instrument.code.toUpperCase() });
  }
}

/** Emas (per gram, IDR) via MetalPriceAPI (lewat server, perlu kunci). */
export class MetalGoldProvider implements MarketDataProvider {
  readonly name = "metalpriceapi";
  async fetchPrice(instrument: { assetType: string }): Promise<PriceQuote | null> {
    if (instrument.assetType !== "emas") return null;
    return fetchMarketQuote({ kind: "gold" });
  }
}

/**
 * Provider yang tepat per kelas aset untuk tombol "perbarui harga":
 * kripto -> CoinGecko, saham -> Yahoo (delayed), emas -> MetalPriceAPI,
 * selain itu manual (reksa dana/SBN/obligasi/lainnya tetap manual).
 */
export function getProviderForAssetType(assetType: string): MarketDataProvider {
  if (assetType === "kripto") return new CoinGeckoProvider();
  if (assetType === "saham") return new YahooIDXProvider();
  if (assetType === "emas") return new MetalGoldProvider();
  return new ManualProvider();
}

/**
 * Konversi MetalPriceAPI -> harga emas per gram IDR (fungsi murni,
 * teruji): rates berbasis USD — rates.XAU = troy ounce per 1 USD,
 * rates.IDR = rupiah per 1 USD. Harga/gram = (1/XAU) x IDR / 31,1035.
 */
export function goldPerGramIDR(rates: { XAU?: number; IDR?: number }): number | null {
  const xau = rates.XAU;
  const idr = rates.IDR;
  if (!xau || !idr || !Number.isFinite(xau) || !Number.isFinite(idr) || xau <= 0 || idr <= 0) return null;
  const perGram = (1 / xau) * idr / 31.1034768;
  if (!Number.isFinite(perGram) || perGram <= 0) return null;
  return Math.round(perGram * 100) / 100;
}

export const PRICE_STATUS_LABELS: Record<PriceStatus, string> = {
  live: "Live",
  delayed: "Delayed",
  last_available: "Last Available",
  manual: "Manual",
};

/** Harga dianggap basi bila lebih dari 7 hari (selaras refresh_notifications). */
export function isPriceStale(capturedAt: string | null, now = new Date()): boolean {
  if (!capturedAt) return true;
  const t = new Date(capturedAt).getTime();
  if (!Number.isFinite(t)) return true; // stempel waktu rusak = tidak bisa dipercaya segar
  return now.getTime() - t > 7 * 24 * 3600 * 1000;
}

/** Label status harga yang aman ditampilkan: tidak pernah mengklaim Live untuk data lama. */
export function priceStatusLabel(
  status: PriceStatus | null,
  capturedAt: string | null
): string {
  if (!status || !capturedAt) return "Belum ada harga";
  if (status === "live" && isPriceStale(capturedAt)) return "Last Available";
  return PRICE_STATUS_LABELS[status];
}
