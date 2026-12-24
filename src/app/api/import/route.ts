import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { createClient } from "@/lib/supabase/server";
import {
  detectMapping, formatFingerprint, normalizeRows, parseCsvText,
  suggestCategoryName, type ColumnMapping, type NormalizedRow,
} from "@/lib/importParse";

/**
 * Import Jurnal — parsing & validasi SELALU di server.
 * POST multipart: action=preview | commit
 *  - preview: parse file, normalisasi, tandai duplikat/rusak.
 *  - commit : parse ulang dari file yang sama, lalu RPC import_journal
 *             (satu transaksi atomik per batch; RLS berlaku).
 * File tidak pernah dieksekusi/ditulis ke disk; batas 2 MB & 1000 baris.
 */

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 1000;

interface ParsedFile {
  headers: string[];
  rows: string[][];
  fingerprint: string;
}

function parseFile(buf: Buffer, filename: string): ParsedFile | { error: string } {
  const lower = filename.toLowerCase();
  let grid: string[][];
  try {
    if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
      grid = parseCsvText(buf.toString("utf8"));
    } else if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
      const wb = XLSX.read(buf, { type: "buffer" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) return { error: "Sheet pertama tidak ditemukan di file Excel." };
      grid = (XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        raw: false,
        defval: "",
      }) as unknown[][]).map((r) => r.map((c) => String(c ?? "")));
    } else {
      return { error: "Format file harus .csv atau .xlsx." };
    }
  } catch {
    return { error: "File tidak dapat dibaca. Pastikan format CSV/XLSX valid." };
  }
  if (grid.length === 0) return { error: "File kosong." };
  if (grid.length - 1 > MAX_ROWS) {
    return { error: `Baris data melebihi batas ${MAX_ROWS}. Pecah file menjadi beberapa bagian.` };
  }
  const headers = grid[0].map((h) => String(h ?? ""));
  return { headers, rows: grid, fingerprint: formatFingerprint(headers) };
}

export async function POST(req: NextRequest) {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    return NextResponse.json({ error: "Sesi berakhir. Silakan login ulang." }, { status: 401 });
  }

  const form = await req.formData();
  const action = String(form.get("action") ?? "");
  const householdId = String(form.get("household_id") ?? "");
  const accountId = String(form.get("account_id") ?? "");
  const file = form.get("file");
  if (!householdId || !accountId || !(file instanceof File)) {
    return NextResponse.json({ error: "Parameter impor tidak lengkap." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Ukuran file melebihi 2 MB." }, { status: 400 });
  }

  // Pastikan rekening memang milik household pengguna (RLS ikut menjaga).
  const { data: account } = await supabase
    .from("accounts")
    .select("id")
    .eq("id", accountId)
    .eq("household_id", householdId)
    .maybeSingle();
  if (!account) {
    return NextResponse.json({ error: "Rekening tujuan tidak ditemukan." }, { status: 400 });
  }

  const parsed = parseFile(Buffer.from(await file.arrayBuffer()), file.name);
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  let mapping: ColumnMapping;
  try {
    mapping = form.get("mapping")
      ? (JSON.parse(String(form.get("mapping"))) as ColumnMapping)
      : detectMapping(parsed.headers);
  } catch {
    return NextResponse.json({ error: "Pemetaan kolom tidak valid." }, { status: 400 });
  }
  const hasHeader = String(form.get("has_header") ?? "1") !== "0";
  const normalized = normalizeRows(parsed.rows, mapping, hasHeader);

  if (action === "preview") {
    // Tandai duplikat terhadap data yang sudah ada (transaksi aktif di
    // rekening ini + pendapatan draft/terkonfirmasi).
    const dates = normalized.map((r) => r.date).filter(Boolean) as string[];
    const sorted = [...dates].sort();
    const minDate = sorted[0];
    const maxDate = sorted[sorted.length - 1];
    const key = (d: string, amt: number, note: string) =>
      `${d}|${amt}|${note.trim().toLowerCase()}`;
    let dupTx = new Set<string>();
    let dupInc = new Set<string>();
    if (minDate && maxDate) {
      const [{ data: txs }, { data: incs }] = await Promise.all([
        supabase
          .from("transactions")
          .select("date, amount, note")
          .eq("household_id", householdId)
          .eq("account_id", accountId)
          .eq("status", "active")
          .gte("date", minDate)
          .lte("date", maxDate),
        supabase
          .from("incomes")
          .select("date, amount, source_name")
          .eq("household_id", householdId)
          .eq("account_id", accountId)
          .in("status", ["draft", "confirmed"])
          .gte("date", minDate)
          .lte("date", maxDate),
      ]);
      dupTx = new Set((txs ?? []).map((t) => key(t.date, Number(t.amount), t.note ?? "")));
      dupInc = new Set((incs ?? []).map((t) => key(t.date, Number(t.amount), t.source_name ?? "")));
    }
    const isDup = (r: NormalizedRow) => {
      if (!r.date) return false;
      if (r.inAmount > 0) {
        return dupTx.has(key(r.date, r.inAmount, r.note)) || dupInc.has(key(r.date, r.inAmount, r.note));
      }
      return dupTx.has(key(r.date, -r.outAmount, r.note));
    };

    const { data: cats } = await supabase
      .from("budget_categories")
      .select("name")
      .eq("household_id", householdId);
    const catNames = (cats ?? []).map((c) => c.name as string);

    const rows = normalized.map((r) => ({
      ...r,
      duplicate: !r.error && isDup(r),
      suggestedCategory:
        r.outAmount > 0 && !r.categoryName
          ? suggestCategoryName(r.note, catNames)
          : r.categoryName,
    }));
    return NextResponse.json({
      headers: parsed.headers,
      fingerprint: parsed.fingerprint,
      detectedMapping: detectMapping(parsed.headers),
      rows,
      summary: {
        total: rows.length,
        ready: rows.filter((r) => !r.error && !r.duplicate).length,
        duplicates: rows.filter((r) => r.duplicate).length,
        broken: rows.filter((r) => r.error).length,
      },
    });
  }

  if (action === "commit") {
    const incomeMode = String(form.get("income_mode") ?? "draft");
    const defaultCategory = String(form.get("default_category") ?? "");
    const { data: cats } = await supabase
      .from("budget_categories")
      .select("name")
      .eq("household_id", householdId);
    const catNames = (cats ?? []).map((c) => c.name as string);

    // Hanya baris valid yang dikirim; duplikat & rusak diputuskan
    // ulang secara atomik oleh RPC (perlombaan aman).
    const payload = normalized
      .filter((r) => !r.error && r.date)
      .map((r) => ({
        date: r.date,
        note: r.note,
        in_amount: r.inAmount,
        out_amount: r.outAmount,
        category_name:
          r.categoryName ??
          (r.outAmount > 0
            ? suggestCategoryName(r.note, catNames) ?? (defaultCategory || null)
            : null),
      }));
    if (payload.length === 0) {
      return NextResponse.json({ error: "Tidak ada baris valid untuk diimpor." }, { status: 400 });
    }
    const { data, error } = await supabase.rpc("import_journal", {
      p_household: householdId,
      p_account: accountId,
      p_filename: file.name,
      p_format_key: parsed.fingerprint,
      p_income_mode: incomeMode === "confirmed" ? "confirmed" : "draft",
      p_rows: payload,
    });
    if (error) {
      return NextResponse.json({ error: `Impor gagal: ${error.message}` }, { status: 400 });
    }
    return NextResponse.json({ result: data });
  }

  return NextResponse.json({ error: "Aksi tidak dikenal." }, { status: 400 });
}
