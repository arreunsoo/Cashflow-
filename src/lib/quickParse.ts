/**
 * Catat cepat (fitur SAVVR no. 4) & baca struk (no. 3) — parser MURNI
 * Bahasa Indonesia, tanpa AI/provider berbayar:
 *
 *  - parseQuickEntries: teks bebas seperti "makan siang 45rb pakai
 *    BCA", "gajian 8,5 juta", atau beberapa transaksi dalam satu teks
 *    (dipisah baris baru / ";") menjadi DRAF pendapatan/pengeluaran.
 *    Pengguna SELALU mengonfirmasi/mengoreksi sebelum tersimpan.
 *  - parseReceiptText: teks hasil OCR foto struk (tesseract.js di
 *    browser) -> total, tanggal, nama toko + saran kategori.
 *
 * Nominal dipahami dalam format lisan Indonesia: "45rb"/"45 ribu",
 * "8,5 juta"/"8.5jt", "1,2 M", "Rp 86.350", "50000", "50.000".
 * File ini hanya memakai sintaks TS yang dapat di-strip Node agar
 * dapat diuji langsung oleh tests/cashflow.test.mjs.
 */

export interface QuickDraft {
  kind: "income" | "expense";
  amount: number;
  note: string;
  accountHint: string | null; // nama rekening/bank yang disebut
  categoryHint: string | null; // kata kunci kategori yang dikenali
  raw: string;
}

const INCOME_WORDS = [
  "gajian", "gaji", "pendapatan", "masuk", "terima", "bonus", "thr",
  "honor", "fee masuk", "refund masuk", "jual", "penjualan", "dibayar",
];

/** Kata kunci -> petunjuk kategori (dicocokkan ke nama pos pengguna). */
const CATEGORY_HINTS: Record<string, string[]> = {
  makan: ["makan", "sarapan", "kopi", "ngopi", "jajan", "bakso", "sate", "warteg", "resto", "cafe", "kopi"],
  transport: ["bensin", "bbm", "parkir", "ojek", "grab", "gojek", "tol", "kereta", "bus", "taksi"],
  belanja: ["belanja", "sayur", "sembako", "indomaret", "alfamart", "supermarket", "pasar", "daging", "beras"],
  tagihan: ["listrik", "pln", "air", "pdam", "internet", "wifi", "pulsa", "token", "bpjs", "iuran"],
  kesehatan: ["obat", "dokter", "apotek", "rs ", "rumah sakit", "vitamin"],
  anak: ["sekolah", "spp", "les", "buku", "susu", "popok", "mainan"],
  hiburan: ["nonton", "bioskop", "netflix", "spotify", "game", "liburan", "hotel", "tiket"],
};

/**
 * Ekstrak nominal pertama dari teks. Mengembalikan {amount, rest}
 * dengan `rest` = teks tanpa potongan nominal itu. Mendukung sufiks
 * rb/ribu/jt/juta/m dan format "Rp 86.350" serta "50.000".
 */
export function extractAmount(text: string): { amount: number; rest: string } | null {
  const patterns: { re: RegExp; scale: (m: RegExpExecArray) => number }[] = [
    {
      // Desimal 1–2 digit (koma ATAU titik Inggris) + sufiks besar:
      // "8.5jt" / "8,5 juta" / "1,2 miliar" / "250,5rb". Pecahan 3 digit
      // TIDAK cocok di sini (itu pemisah ribuan: "1.500rb" = 1500 ribu),
      // sehingga pola ini aman didahulukan.
      re: /(?:rp\s*)?(\d+)[.,](\d{1,2})\s*(miliar|milyar|juta|jt|ribu|rb|rbu)\b/i,
      scale: (m) => {
        const base = parseFloat(`${m[1]}.${m[2]}`);
        const unit = m[3].toLowerCase();
        const mult = unit.startsWith("m") ? 1_000_000_000
          : unit.startsWith("j") ? 1_000_000 : 1_000;
        return base * mult;
      },
    },
    {
      // Miliar bilangan bulat: "2 miliar" (sebelumnya tidak terbaca sama sekali).
      re: /(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d+)\s*(miliar|milyar)\b/i,
      scale: (m) => parseFloat(m[1].replace(/\./g, "")) * 1_000_000_000,
    },
    {
      re: /(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(juta|jt|m)\b/i,
      scale: (m) => parseFloat(`${m[1].replace(/\./g, "")}.${m[2] ?? "0"}`) * 1_000_000,
    },
    {
      re: /(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(ribu|rb|rbu)\b/i,
      scale: (m) => parseFloat(`${m[1].replace(/\./g, "")}.${m[2] ?? "0"}`) * 1_000,
    },
    {
      re: /(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?\b/,
      scale: (m) => parseFloat(`${m[1].replace(/\./g, "")}.${m[2] ?? "0"}`),
    },
    {
      re: /(?:rp\s*)(\d[\d.]*)/i,
      scale: (m) => parseFloat(m[1].replace(/\./g, "")),
    },
    {
      re: /\b(\d{4,})\b/,
      scale: (m) => parseFloat(m[1]),
    },
  ];
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (m) {
      const amount = Math.round(p.scale(m));
      if (amount > 0) {
        const rest = (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length))
          .replace(/\s+/g, " ")
          .trim();
        return { amount, rest };
      }
    }
  }
  return null;
}

/**
 * Bersihkan teks bebas sebelum menjadi catatan tersimpan: buang tag
 * HTML & karakter kontrol agar draf tidak membawa markup mentah
 * (pertahanan berlapis — UI tetap wajib me-render sebagai teks).
 */
export function sanitizeFreeText(text: string): string {
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/[<>]/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cocok frasa/kata utuh (batas kata), bukan substring: "masuk" tidak
 *  boleh cocok di dalam "termasuk", "jual" tidak di dalam kata lain. */
function containsPhrase(lower: string, phrase: string): boolean {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${esc}\\b`, "i").test(lower);
}

function guessCategoryHint(noteLower: string): string | null {
  for (const [hint, words] of Object.entries(CATEGORY_HINTS)) {
    if (words.some((w) => noteLower.includes(w))) return hint;
  }
  return null;
}

/**
 * Parse teks bebas menjadi draf transaksi. Satu teks dapat berisi
 * beberapa transaksi (pisah baris baru atau ";"). Baris tanpa nominal
 * yang terbaca dilewati.
 */
export function parseQuickEntries(text: string): QuickDraft[] {
  const chunks = text
    .split(/[\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const drafts: QuickDraft[] = [];
  for (const chunk of chunks) {
    const found = extractAmount(chunk);
    if (!found) continue;
    let rest = found.rest;
    // Petunjuk rekening: "pakai BCA", "dari GoPay", "ke BRI", "via OVO".
    let accountHint: string | null = null;
    const accMatch = rest.match(/\b(?:pakai|dari|ke|via|lewat)\s+([a-zA-Z][a-zA-Z0-9 ]{1,20})/i);
    if (accMatch) {
      accountHint = accMatch[1].trim();
      rest = rest.replace(accMatch[0], " ").replace(/\s+/g, " ").trim();
    }
    const lower = chunk.toLowerCase();
    const kind: "income" | "expense" = INCOME_WORDS.some((w) => containsPhrase(lower, w))
      ? "income"
      : "expense";
    const cleanedRest = sanitizeFreeText(rest);
    const note = cleanedRest.replace(/^(catat|beli|bayar)\s+/i, "").trim()
      || sanitizeFreeText(chunk);
    drafts.push({
      kind,
      amount: found.amount,
      note: note.charAt(0).toUpperCase() + note.slice(1),
      accountHint,
      categoryHint: kind === "expense" ? guessCategoryHint(lower) : null,
      raw: chunk,
    });
  }
  return drafts;
}

export interface ReceiptDraft {
  total: number | null;
  date: string | null; // 'YYYY-MM-DD'
  merchant: string | null;
  categoryHint: string | null;
}

const MONTHS_ID: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, jun: 6, jul: 7,
  agu: 8, ags: 8, sep: 9, okt: 10, nov: 11, des: 12,
};

/** Bangun 'YYYY-MM-DD' HANYA bila tanggal itu benar-benar ada di
 *  kalender (31 Feb ditolak, bukan diteruskan sebagai string rusak). */
function validDateISO(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseReceiptDate(text: string): string | null {
  const iso = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) {
    const v = validDateISO(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (v) return v;
  }
  const num = text.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/);
  if (num) {
    let [, d, m, y] = num;
    if (y.length === 2) y = "20" + y;
    const v = validDateISO(Number(y), Number(m), Number(d));
    if (v) return v;
  }
  const named = text.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|mei|jun|jul|agu|ags|sep|okt|nov|des)[a-z]*\s+(\d{4})\b/i);
  if (named) {
    const mm = MONTHS_ID[named[2].toLowerCase().slice(0, 3)];
    if (mm) return validDateISO(Number(named[3]), mm, Number(named[1]));
  }
  return null;
}

/**
 * Parse teks OCR struk: total diprioritaskan dari baris TOTAL /
 * GRAND TOTAL / TOTAL BAYAR; fallback = nominal "Rp" terbesar.
 * Merchant = baris teks pertama yang masuk akal (bukan angka/tanggal).
 */
export function parseReceiptText(text: string): ReceiptDraft {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let total: number | null = null;
  const totalLine = lines.find((l) => /(grand\s*total|total\s*bayar|total\s*belanja|^total\b)/i.test(l));
  const amountsIn = (l: string): number[] => {
    const out: number[] = [];
    const re = /(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d{4,})(?:,\d{2})?/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(l)) !== null) out.push(parseFloat(m[1].replace(/\./g, "")));
    return out.filter((v) => v > 0);
  };
  if (totalLine) {
    const amts = amountsIn(totalLine);
    if (amts.length) total = Math.max(...amts);
  }
  if (total === null) {
    const all = lines.flatMap(amountsIn);
    if (all.length) total = Math.max(...all);
  }
  let merchant: string | null = null;
  for (const l of lines.slice(0, 6)) {
    // Baris berisi markup (sisa HTML dari OCR/teks tempelan) bukan nama toko.
    if (/[<>]/.test(l)) continue;
    const cleaned = l.replace(/[^a-zA-Z0-9 .&'-]/g, "").trim();
    if (cleaned.length >= 3 && /[a-zA-Z]{3,}/.test(cleaned) && !/total|terima kasih|struk|kasir/i.test(cleaned)) {
      merchant = cleaned;
      break;
    }
  }
  return {
    total,
    date: parseReceiptDate(text),
    merchant,
    categoryHint: guessCategoryHint(text.toLowerCase()),
  };
}
