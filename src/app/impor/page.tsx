"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, inputCls,
} from "@/components/ui";
import { FileUp } from "lucide-react";
import { formatDate, formatIDR } from "@/lib/format";
import type { ColumnMapping } from "@/lib/importParse";
import type { ImportBatch } from "@/lib/types";

interface PreviewRow {
  rowNumber: number;
  date: string | null;
  note: string;
  inAmount: number;
  outAmount: number;
  categoryName: string | null;
  suggestedCategory: string | null;
  error: string | null;
  duplicate: boolean;
}

interface Preview {
  headers: string[];
  fingerprint: string;
  detectedMapping: ColumnMapping;
  rows: PreviewRow[];
  summary: { total: number; ready: number; duplicates: number; broken: number };
}

const MAP_FIELDS: { key: keyof ColumnMapping; label: string }[] = [
  { key: "date", label: "Tanggal" },
  { key: "note", label: "Keterangan" },
  { key: "inAmount", label: "Kolom masuk (kredit)" },
  { key: "outAmount", label: "Kolom keluar (debet)" },
  { key: "signedAmount", label: "Kolom nominal bertanda (alternatif)" },
  { key: "category", label: "Kolom kategori (opsional)" },
];

/**
 * Import Jurnal — unggah CSV/XLSX jurnal bulanan/mutasi, petakan
 * kolom (diingat per format), pratinjau dengan tanda duplikat &
 * baris rusak, lalu impor atomik via /api/import -> RPC import_journal.
 */
export default function ImporPage() {
  const { data, loading, error, reload } = useData();
  const [file, setFile] = useState<File | null>(null);
  const [accountId, setAccountId] = useState("");
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [incomeMode, setIncomeMode] = useState<"draft" | "confirmed">("draft");
  const [defaultCategory, setDefaultCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<{ inserted: number; skipped: number; failed: number } | null>(null);
  const [editingBatch, setEditingBatch] = useState<ImportBatch | null>(null);
  const [batchFilename, setBatchFilename] = useState("");
  const [batchFormat, setBatchFormat] = useState("");
  const [batchAccount, setBatchAccount] = useState("");
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  const activeAccounts = useMemo(() => data?.accounts.filter((a) => a.is_active) ?? [], [data]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  async function postImport(action: "preview" | "commit", withMapping: ColumnMapping | null) {
    if (!file) return null;
    const fd = new FormData();
    fd.append("action", action);
    fd.append("household_id", data!.householdId);
    fd.append("account_id", accountId || activeAccounts[0]?.id || "");
    fd.append("file", file);
    if (withMapping) fd.append("mapping", JSON.stringify(withMapping));
    if (action === "commit") {
      fd.append("income_mode", incomeMode);
      fd.append("default_category", defaultCategory);
    }
    const res = await fetch("/api/import", { method: "POST", body: fd });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Permintaan gagal");
    return json;
  }

  async function doPreview(nextMapping?: ColumnMapping) {
    if (!file) return setMessage("Pilih file CSV/XLSX dulu.");
    setBusy(true);
    setMessage(null);
    setResult(null);
    try {
      const json = (await postImport("preview", nextMapping ?? mapping)) as Preview;
      setPreview(json);
      if (!nextMapping) {
        // Pemetaan tersimpan untuk sidik jari format ini menang atas deteksi.
        const saved = localStorage.getItem(`cf-import-map:${json.fingerprint}`);
        if (saved) {
          const parsed = JSON.parse(saved) as ColumnMapping;
          setMapping(parsed);
          const again = (await postImport("preview", parsed)) as Preview;
          setPreview(again);
        } else {
          setMapping(json.detectedMapping);
        }
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Pratinjau gagal");
    }
    setBusy(false);
  }

  async function applyMapping() {
    if (!mapping || !preview) return;
    localStorage.setItem(`cf-import-map:${preview.fingerprint}`, JSON.stringify(mapping));
    await doPreview(mapping);
  }

  async function doCommit() {
    if (!file || !mapping) return;
    setBusy(true);
    setMessage(null);
    try {
      const json = await postImport("commit", mapping);
      setResult(json.result);
      setPreview(null);
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Impor gagal");
    }
    setBusy(false);
  }

  function openBatchEdit(batch: ImportBatch) {
    setEditingBatch(batch);
    setBatchFilename(batch.filename);
    setBatchFormat(batch.format_key ?? "");
    setBatchAccount(batch.account_id ?? "");
    setBatchError(null);
  }

  async function saveBatchEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingBatch) return;
    setBatchBusy(true);
    setBatchError(null);
    const { error } = await createClient().rpc("edit_import_batch", {
      p_batch_id: editingBatch.id,
      p_filename: batchFilename,
      p_format_key: batchFormat || null,
      p_account_id: batchAccount || null,
    });
    setBatchBusy(false);
    if (error) return setBatchError(error.message);
    setEditingBatch(null);
    reload();
  }

  const batches = data.importBatches;

  return (
    <div>
      <PageTitle
        title="Import Jurnal"
      />

      <Card tint="blue" className="mb-4 p-5">
        <CardTitle icon={FileUp}>Langkah 1 — File &amp; rekening tujuan</CardTitle>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="File jurnal (.csv / .xlsx, maks 2 MB / 1.000 baris)">
            <input
              className={inputCls}
              type="file"
              accept=".csv,.xlsx,.xls,.txt"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setPreview(null);
                setMapping(null);
                setResult(null);
              }}
            />
          </Field>
          <Field label="Rekening tujuan">
            <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-3">
          <Btn onClick={() => doPreview()} disabled={busy || !file || activeAccounts.length === 0}>
            {busy ? "Memproses…" : "Pratinjau"}
          </Btn>
        </div>
        {message && <p className="mt-3 text-sm font-medium text-rose-600">{message}</p>}
        {result && (
          <div className="mt-3 rounded-xl bg-emerald-50 px-3 py-3 text-sm text-emerald-900">
            Impor selesai: <b>{result.inserted} tercatat</b>, {result.skipped} dilewati
            (duplikat), {result.failed} gagal. Tercatat di audit log sebagai impor.
          </div>
        )}
      </Card>

      {preview && mapping && (
        <>
          <Card tint="amber" className="mb-4 p-5">
            <CardTitle icon={FileUp}>Langkah 2 — Pemetaan kolom (diingat untuk format ini)</CardTitle>
            <div className="grid gap-3 md:grid-cols-3">
              {MAP_FIELDS.map((f) => (
                <Field key={f.key} label={f.label}>
                  <select
                    className={inputCls}
                    value={mapping[f.key]}
                    onChange={(e) =>
                      setMapping((m) => (m ? { ...m, [f.key]: Number(e.target.value) } : m))
                    }
                  >
                    <option value={-1}>— tidak ada —</option>
                    {preview.headers.map((h, idx) => (
                      <option key={idx} value={idx}>{h || `Kolom ${idx + 1}`}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <Field label="Baris masuk menjadi pendapatan">
                <select
                  className={inputCls}
                  value={incomeMode}
                  onChange={(e) => setIncomeMode(e.target.value as typeof incomeMode)}
                >
                  <option value="draft">Draft (konfirmasi manual nanti)</option>
                  <option value="confirmed">Langsung terkonfirmasi + alokasi otomatis</option>
                </select>
              </Field>
              <Field label="Kategori pengeluaran bawaan (bila tak ada saran)">
                <select className={inputCls} value={defaultCategory} onChange={(e) => setDefaultCategory(e.target.value)}>
                  <option value="">— tanpa pos —</option>
                  {data.categories.map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="mt-3">
              <Btn variant="secondary" onClick={applyMapping} disabled={busy}>
                Terapkan pemetaan &amp; segarkan pratinjau
              </Btn>
            </div>
          </Card>

          <Card tint="tinted" className="mb-4 p-5">
            <CardTitle
              icon={FileUp}
              right={
                <Btn onClick={doCommit} disabled={busy || preview.summary.ready === 0}>
                  {busy ? "Mengimpor…" : `Impor ${preview.summary.ready} baris`}
                </Btn>
              }
            >
              Langkah 3 — Pratinjau ({preview.summary.total} baris: {preview.summary.ready} siap,{" "}
              {preview.summary.duplicates} duplikat, {preview.summary.broken} rusak)
            </CardTitle>
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {preview.rows.map((r) => (
                <div key={r.rowNumber} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-medium leading-snug text-navy">{r.note}</div>
                    <div className="text-xs text-slate-500">
                      {r.date ? formatDate(r.date) : "tanggal?"} •{" "}
                      {r.categoryName ?? r.suggestedCategory ?? "tanpa pos"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`font-bold ${r.inAmount > 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {r.inAmount > 0 ? formatIDR(r.inAmount) : `−${formatIDR(r.outAmount)}`}
                    </span>
                    {r.error ? (
                      <Badge tone="rose">Rusak: {r.error}</Badge>
                    ) : r.duplicate ? (
                      <Badge tone="amber">Duplikat — dilewati</Badge>
                    ) : (
                      <Badge tone="emerald">Siap</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      <Card tint="slate" className="p-5">
        <CardTitle icon={FileUp}>Riwayat impor</CardTitle>
        {batches.length === 0 ? (
          <EmptyState>Belum ada impor.</EmptyState>
        ) : (
          <div className="space-y-2">
            {batches.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="min-w-0 break-words font-medium leading-snug text-navy">{b.filename}</div>
                  <div className="text-xs text-slate-500">{formatDate(b.created_at.slice(0, 10))}</div>
                </div>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-600">
                    {b.inserted_count} tercatat • {b.skipped_count} dilewati • {b.failed_count} gagal
                    dari {b.total_rows} baris
                  </span>
                  <EditButton ariaLabel={`Ubah riwayat impor ${b.filename}`} onClick={() => openBatchEdit(b)} />
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Dialog open={editingBatch !== null} onClose={() => setEditingBatch(null)} title="Ubah riwayat impor">
        <form onSubmit={saveBatchEdit} className="space-y-4">
          <Field label="Nama file">
            <input className={inputCls} required value={batchFilename} onChange={(e) => setBatchFilename(e.target.value)} />
          </Field>
          <Field label="Kunci format">
            <input className={inputCls} value={batchFormat} onChange={(e) => setBatchFormat(e.target.value)} />
          </Field>
          <Field label="Rekening tujuan">
            <select className={inputCls} value={batchAccount} onChange={(e) => setBatchAccount(e.target.value)}>
              <option value="">— Tidak tercatat —</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <FormError message={batchError} />
          <Btn type="submit" className="w-full" disabled={batchBusy}>
            {batchBusy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
