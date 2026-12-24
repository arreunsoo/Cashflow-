/**
 * Route server data pasar (keputusan owner 2026-12-08): SEMUA
 * panggilan provider pihak ketiga terjadi DI SINI (server-side) —
 * browser tidak pernah memanggil provider langsung dan kunci API
 * tidak pernah meninggalkan server.
 *
 *   GET /api/market?kind=crypto&code=BTC   -> CoinGecko (gratis, tanpa
 *      kunci, jalur resmi) harga IDR per unit, status "live".
 *   GET /api/market?kind=stock&code=BBCA   -> Yahoo Finance (jalur
 *      TIDAK resmi) harga IDX, status SELALU "delayed" + sumber
 *      ditampilkan apa adanya. Tidak pernah diklaim live.
 *   GET /api/market?kind=gold              -> MetalPriceAPI (emas
 *      dunia x kurs USD/IDR) per gram IDR, status "live". Memerlukan
 *      env METALPRICE_API_KEY; tanpa kunci -> 503 "menunggu kunci"
 *      dan UI mempertahankan harga manual berlabel.
 *   GET /api/market?kind=fx&currency=USD   -> Frankfurter (ECB,
 *      gratis tanpa kunci): kurs IDR per 1 unit mata uang. Kurs ECB
 *      adalah kurs referensi harian -> status "delayed" secara jujur.
 *
 * Cache in-memory per jenis (menghormati rate limit provider):
 * kripto 60 dtk, saham 5 mnt, emas 5 mnt, valas 1 jam. Kegagalan
 * provider -> HTTP 502; klien (PriceService) jatuh ke harga valid
 * terakhir dengan status diturunkan secara jujur.
 */
import { NextRequest, NextResponse } from "next/server";
import { goldPerGramIDR } from "@/lib/marketData";

export const dynamic = "force-dynamic";

const cache = new Map<string, { at: number; body: unknown }>();
const TTL: Record<string, number> = {
  crypto: 60_000,
  stock: 5 * 60_000,
  gold: 5 * 60_000,
  fx: 60 * 60_000,
};

function cached(key: string, kind: string): unknown | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (TTL[kind] ?? 60_000)) return hit.body;
  return null;
}
function store(key: string, body: unknown) {
  // Cache dibatasi agar parameter liar tidak menumbuhkan memori tanpa
  // batas; entri tertua dibuang lebih dulu (urutan sisip Map).
  if (cache.size >= 500) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), body });
}

/** Validasi parameter bebas sebelum menyentuh provider/cache. */
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
const STOCK_RE = /^[A-Z0-9]{1,10}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  USDT: "tether",
  BNB: "binancecoin",
  SOL: "solana",
  XRP: "ripple",
  ADA: "cardano",
  DOGE: "dogecoin",
  DOT: "polkadot",
  MATIC: "matic-network",
  LTC: "litecoin",
  AVAX: "avalanche-2",
  LINK: "chainlink",
  UNI: "uniswap",
  ATOM: "cosmos",
  XLM: "stellar",
  TRX: "tron",
  NEAR: "near",
  ARB: "arbitrum",
  OP: "optimism",
};

async function fetchJSON(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      // UA peramban: MetalPriceAPI di balik Cloudflare menolak tanda
      // tangan klien non-peramban (Error 1010) — terbukti saat uji kunci.
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      ...headers,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Provider menjawab ${res.status}`);
  return res.json();
}

function quote(price: number, status: string, source: string) {
  return { price, status, source, capturedAt: new Date().toISOString() };
}

export async function GET(req: NextRequest) {
  const kind = req.nextUrl.searchParams.get("kind") ?? "";
  try {
    if (kind === "crypto") {
      const code = (req.nextUrl.searchParams.get("code") ?? "").toUpperCase();
      if (!CODE_RE.test(code)) {
        return NextResponse.json({ error: "Kode kripto tidak valid" }, { status: 400 });
      }
      const id = COINGECKO_IDS[code] ?? code.toLowerCase();
      const key = `crypto:${id}`;
      const hit = cached(key, kind);
      if (hit) return NextResponse.json(hit);
      const data = await fetchJSON(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=idr`
      );
      const price = data?.[id]?.idr;
      if (!Number.isFinite(price) || price <= 0) {
        return NextResponse.json({ error: "Harga kripto tidak tersedia" }, { status: 502 });
      }
      const body = quote(price, "live", "CoinGecko");
      store(key, body);
      return NextResponse.json(body);
    }

    if (kind === "stock") {
      const code = (req.nextUrl.searchParams.get("code") ?? "").toUpperCase().replace(/\.JK$/, "");
      if (!STOCK_RE.test(code)) {
        return NextResponse.json({ error: "Kode saham tidak valid" }, { status: 400 });
      }
      const key = `stock:${code}`;
      const hit = cached(key, kind);
      if (hit) return NextResponse.json(hit);
      const data = await fetchJSON(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}.JK?interval=1d&range=1d`,
        { "User-Agent": "Mozilla/5.0 (compatible; CashflowApp/1.0)" }
      );
      const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
      if (!Number.isFinite(price) || price <= 0) {
        return NextResponse.json({ error: "Harga saham tidak tersedia" }, { status: 502 });
      }
      // Jalur tidak resmi: status TIDAK PERNAH di atas "delayed".
      const body = quote(price, "delayed", "Yahoo Finance (tidak resmi)");
      store(key, body);
      return NextResponse.json(body);
    }

    if (kind === "gold") {
      const key = "gold:xau";
      const hit = cached(key, kind);
      if (hit) return NextResponse.json(hit);
      const apiKey = process.env.METALPRICE_API_KEY;
      if (!apiKey) {
        return NextResponse.json(
          { error: "menunggu kunci", detail: "METALPRICE_API_KEY belum diatur di server; harga emas tetap manual berlabel." },
          { status: 503 }
        );
      }
      const data = await fetchJSON(
        `https://api.metalpriceapi.com/v1/latest?api_key=${encodeURIComponent(apiKey)}&base=USD&currencies=XAU,IDR`
      );
      const perGram = goldPerGramIDR(data?.rates ?? {});
      if (perGram === null || !Number.isFinite(perGram) || perGram <= 0) {
        return NextResponse.json({ error: "Harga emas tidak tersedia" }, { status: 502 });
      }
      const body = quote(perGram, "live", "MetalPriceAPI (emas dunia × USD/IDR)");
      store(key, body);
      return NextResponse.json(body);
    }

    if (kind === "fx") {
      const currency = (
        req.nextUrl.searchParams.get("currency") ??
        req.nextUrl.searchParams.get("code") ??
        ""
      ).toUpperCase();
      if (!CURRENCY_RE.test(currency) || currency === "IDR") {
        return NextResponse.json({ error: "Mata uang tidak valid" }, { status: 400 });
      }
      const key = `fx:${currency}`;
      const hit = cached(key, kind);
      if (hit) return NextResponse.json(hit);
      const data = await fetchJSON(
        `https://api.frankfurter.app/latest?from=${encodeURIComponent(currency)}&to=IDR`
      );
      const rate = data?.rates?.IDR;
      if (!Number.isFinite(rate) || rate <= 0) {
        return NextResponse.json({ error: "Kurs tidak tersedia" }, { status: 502 });
      }
      const body = {
        rate,
        status: "delayed",
        source: `Frankfurter (ECB, ${data?.date ?? "harian"})`,
        capturedAt: new Date().toISOString(),
      };
      store(key, body);
      return NextResponse.json(body);
    }

    return NextResponse.json({ error: "kind tidak dikenal" }, { status: 400 });
  } catch {
    // Pesan generik: detail error provider/transport TIDAK diteruskan
    // ke klien (dapat memuat URL berkunci API atau intern server) dan
    // tidak dicatat ke log di sini.
    return NextResponse.json({ error: "Provider gagal" }, { status: 502 });
  }
}
