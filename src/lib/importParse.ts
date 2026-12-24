/**
 * Parsing & normalisasi file jurnal untuk Import Jurnal (murni, tanpa
 * DOM/IO — diuji di tests/cashflow.test.mjs). Route handler memakai
 * fungsi ini untuk CSV maupun hasil baca XLSX (keduanya diratakan
 * menjadi string[][] lebih dulu), jadi satu jalur normalisasi.
 */

export interface ColumnMapping {
  date: number;
  note: number;
  inAmount: number; // -1 = tidak ada kolom masuk terpisah
  outAmount: number; // -1 = tidak ada kolom keluar terpisah
  signedAmount: number; // -1 = tidak memakai nominal bertanda tunggal
  category: number; // -1 = tidak ada kolom kategori
}

export interface NormalizedRow {
  rowNumber: number; // nomor baris manusiawi (1 = baris data pertama)
  date: string | null; // ISO yyyy-mm-dd atau null bila tidak terbaca
  note: string;
  inAmount: number;
  outAmount: number;
  categoryName: string | null;
  error: string | null;
}

/** Parser CSV sadar kutip (koma/titik-koma/tab, CRLF, kutip ganda ""). */
export function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  const delim = detectDelimiter(src);
  let i = 0;
  const pushCell = () => {
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delim) {
      pushCell();
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      continue;
    }
    if (ch === "\n") {
      pushRow();
      i++;
      continue;
    }
    cell += ch;
    i++;
  }
  if (cell !== "" || row.length > 0) pushRow();
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/)[0] ?? "";
  const counts: Record<string, number> = {
    ",": (firstLine.match(/,/g) ?? []).length,
    ";": (firstLine.match(/;/g) ?? []).length,
    "\t": (firstLine.match(/\t/g) ?? []).length,
  };
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

const ID_MONTHS: Record<string, number> = {
  jan: 1, januari: 1, feb: 2, februari: 2, mar: 3, maret: 3,
  apr: 4, april: 4, mei: 5, jun: 6, juni: 6, jul: 7, juli: 7,
  agu: 8, agustus: 8, sep: 9, september: 9, okt: 10, oktober: 10,
  nov: 11, november: 11, des: 12, desember: 12,
};

/** Parse tanggal fleksibel -> ISO yyyy-mm-dd (null bila tak terbaca). */
export function parseDateFlexible(raw: string): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (m) {
    const mon = ID_MONTHS[m[2].toLowerCase()];
    if (mon) return iso(+m[3], mon, +m[1]);
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime()) && /\d{4}/.test(s)) {
    return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  return null;
}

function iso(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Parse nominal format Indonesia: "1.500.000", "Rp 25.000",
 * "75.500,00", "-250.000", "(1.000.000)" (kurung = negatif).
 * Mengembalikan number (boleh negatif) atau null.
 */
export function parseAmountID(raw: string): number | null {
  let s = (raw ?? "").trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/rp\.?/gi, "").replace(/\s+/g, "");
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  }
  s = s.replace(/\+$/, "").replace(/^-$/, "");
  if (!s) return null;
  // Format ID: titik = ribuan, koma = desimal.
  if (s.includes(",")) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return negative ? -v : v;
}

const HEADER_HINTS: { key: keyof ColumnMapping; patterns: RegExp }[] = [
  { key: "date", patterns: /tanggal|date|tgl|waktu/i },
  { key: "note", patterns: /keterangan|deskripsi|uraian|berita|memo|description|detail/i },
  { key: "inAmount", patterns: /masuk|kredit|credit|debit masuk|pemasukan|cr\b/i },
  { key: "outAmount", patterns: /keluar|debet|debit|pengeluaran|db\b/i },
  { key: "signedAmount", patterns: /nominal|jumlah|amount|nilai|mutasi/i },
  { key: "category", patterns: /kategori|category|pos/i },
];

/** Tebak pemetaan kolom dari baris header (Bahasa Indonesia/Inggris). */
export function detectMapping(headers: string[]): ColumnMapping {
  const map: ColumnMapping = {
    date: -1, note: -1, inAmount: -1, outAmount: -1, signedAmount: -1, category: -1,
  };
  headers.forEach((h, idx) => {
    for (const hint of HEADER_HINTS) {
      if (map[hint.key] === -1 && hint.patterns.test(h)) {
        map[hint.key] = idx;
        break;
      }
    }
  });
  // "Debet" pada mutasi bank Indonesia = uang KELUAR; "Kredit" = masuk.
  // Bila hanya satu kolom nominal bertanda ditemukan, pakai itu.
  if (map.date === -1 && headers.length > 0) map.date = 0;
  if (map.note === -1 && headers.length > 1) map.note = 1;
  return map;
}

/** Sidik jari format = gabungan header ternormalisasi (kunci ingatan pemetaan). */
export function formatFingerprint(headers: string[]): string {
  return headers.map((h) => h.trim().toLowerCase()).join("|");
}

/** Normalisasi baris data menurut pemetaan; baris rusak ber-error, tidak dibuang. */
export function normalizeRows(
  rows: string[][],
  mapping: ColumnMapping,
  hasHeader: boolean
): NormalizedRow[] {
  const dataRows = hasHeader ? rows.slice(1) : rows;
  return dataRows.map((cells, i) => {
    const get = (idx: number) => (idx >= 0 && idx < cells.length ? String(cells[idx] ?? "") : "");
    const date = parseDateFlexible(get(mapping.date));
    const note = get(mapping.note).trim();
    let inAmount = 0;
    let outAmount = 0;
    let error: string | null = null;

    if (mapping.signedAmount >= 0) {
      const v = parseAmountID(get(mapping.signedAmount));
      if (v === null || v === 0) error = "Nominal tidak terbaca";
      else if (v > 0) inAmount = v;
      else outAmount = Math.abs(v);
    } else {
      const vi = mapping.inAmount >= 0 ? parseAmountID(get(mapping.inAmount)) : 0;
      const vo = mapping.outAmount >= 0 ? parseAmountID(get(mapping.outAmount)) : 0;
      inAmount = Math.abs(vi ?? 0);
      outAmount = Math.abs(vo ?? 0);
      if (inAmount === 0 && outAmount === 0) error = "Nominal masuk/keluar kosong";
      if (inAmount > 0 && outAmount > 0) error = "Masuk dan keluar sama-sama terisi";
    }
    if (!date) error = error ?? "Tanggal tidak terbaca";
    if (!note && !error) error = "Keterangan kosong";
    return {
      rowNumber: i + 1,
      date,
      note: note || "Impor jurnal",
      inAmount,
      outAmount,
      categoryName: mapping.category >= 0 ? (get(mapping.category).trim() || null) : null,
      error,
    };
  });
}

/**
 * Saran kategori pengeluaran dari kata kunci keterangan (Bahasa
 * Indonesia umum). Mengembalikan nama kategori yang ADA di daftar
 * household bila cocok kata kuncinya; null bila tidak ada saran.
 */
const CATEGORY_KEYWORDS: [RegExp, string[]][] = [
  [/listrik|pln|token/i, ["kebutuhan"]],
  [/air|pdam/i, ["kebutuhan"]],
  [/belanja|grocer|supermarket|indomaret|alfamart|sembako|pasar/i, ["kebutuhan"]],
  [/bensin|pertamina|transport|ojek|grab|gojek|tol|parkir/i, ["kebutuhan", "transport"]],
  [/sekolah|spp|les|buku|pendidikan/i, ["kebutuhan", "pendidikan"]],
  [/obat|dokter|rumah sakit|apotek|kesehatan/i, ["kebutuhan", "kesehatan"]],
  [/makan|resto|kopi|cafe|jajan|kuliner/i, ["hiburan", "kebutuhan"]],
  [/netflix|spotify|langganan|game|nonton|bioskop/i, ["hiburan"]],
  [/cicilan|angsuran|kredit|pinjaman/i, ["utang"]],
  [/sedekah|donasi|zakat|infaq|sumbangan/i, ["hiburan", "sosial"]],
];

export function suggestCategoryName(note: string, categoryNames: string[]): string | null {
  for (const [pattern, hints] of CATEGORY_KEYWORDS) {
    if (!pattern.test(note)) continue;
    for (const hint of hints) {
      const found = categoryNames.find((n) => n.toLowerCase().includes(hint));
      if (found) return found;
    }
  }
  return null;
}
