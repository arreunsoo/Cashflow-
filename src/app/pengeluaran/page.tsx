"use client";

import { useEffect, useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, FormSuccess, PageTitle, SectionTabs, inputCls,
} from "@/components/ui";
import { Repeat } from "lucide-react";
import { ArrowUpCircle, Camera, Heart, Mic, Plus, X, Zap } from "lucide-react";
import { parseQuickEntries, parseReceiptText } from "@/lib/quickParse";
import { currentPeriod, formatDate, formatIDR, formatSignedIDR, lastPeriods, periodLabel, todayJakarta } from "@/lib/format";
import { PERSON_LABELS, TX_TYPE_LABELS, advanceDate } from "@/lib/helpers";
import { sumMoney } from "@/lib/calc";
import { exportCSV } from "@/lib/export";
import type { RecurringTransaction, Transaction } from "@/lib/types";
import { RecurringEditDialog } from "@/components/EditDialogs";

/** Baris draf catat cepat yang dapat diedit sebelum disimpan. */
interface QuickRow {
  kind: "income" | "expense";
  amount: number;
  note: string;
  accountId: string;
  categoryId: string;
}

export default function PengeluaranPage() {
  const { data, loading, error, reload } = useData();
  const [tab, setTab] = useState("daftar");
  const [dialog, setDialog] = useState<"add" | "recurring" | "quick" | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [editingRec, setEditingRec] = useState<RecurringTransaction | null>(null);
  const [eStatus, setEStatus] = useState<"active" | "voided">("active");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageSuccess, setPageSuccess] = useState<string | null>(null);

  // Catat cepat
  const [quickText, setQuickText] = useState("");
  const [drafts, setDrafts] = useState<QuickRow[]>([]);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechOk, setSpeechOk] = useState(false);
  useEffect(() => {
    setSpeechOk(
      typeof window !== "undefined" &&
        !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
    );
  }, []);

  // Scan struk (OCR)
  const [ocrBusy, setOcrBusy] = useState(false);

  const [period, setPeriod] = useState(currentPeriod());
  const [fCategory, setFCategory] = useState("");
  const [fAccount, setFAccount] = useState("");
  const [fActor, setFActor] = useState("");
  const [search, setSearch] = useState("");

  const [eDate, setEDate] = useState(todayJakarta());
  const [eDesc, setEDesc] = useState("");
  const [eAmount, setEAmount] = useState("");
  const [eCategory, setECategory] = useState("");
  const [eAccount, setEAccount] = useState("");
  const [eActor, setEActor] = useState("bersama");
  const [eMethod, setEMethod] = useState("");
  const [eFile, setEFile] = useState<File | null>(null);

  const [rName, setRName] = useState("");
  const [rAmount, setRAmount] = useState("");
  const [rCategory, setRCategory] = useState("");
  const [rAccount, setRAccount] = useState("");
  const [rFreq, setRFreq] = useState<"weekly" | "monthly" | "yearly">("monthly");
  const [rNext, setRNext] = useState(todayJakarta());

  const expenses = useMemo(() => {
    if (!data) return [];
    return data.transactions.filter((t) => {
      if (t.type !== "expense") return false;
      if (t.date.slice(0, 7) !== period) return false;
      if (fCategory && t.category_id !== fCategory) return false;
      if (fAccount && t.account_id !== fAccount) return false;
      if (fActor && t.actor !== fActor) return false;
      if (search && !(t.note ?? "").toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [data, period, fCategory, fAccount, fActor, search]);

  const recurringExpense = useMemo(
    () => data?.recurring.filter((r) => r.kind === "expense") ?? [],
    [data]
  );

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? "-";
  const categoryName = (id: string | null) =>
    data.categories.find((c) => c.id === id)?.name ?? "Tanpa pos";
  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const total = sumMoney(
    expenses.filter((t) => t.status === "active"),
    (t) => -t.amount
  );
  const myRole = data.memberships.find((m) => m.household_id === data.householdId)?.role;
  const memberName = (userId: string) => {
    const m = data.householdMembers.find((x) => x.user_id === userId);
    return m?.display_name ?? m?.role ?? "Anggota";
  };

  /** Unggah bukti ke bucket privat "receipts" (path diawali household). */
  async function uploadReceipt(): Promise<string | null> {
    if (!eFile) return null;
    const path = `${data!.householdId}/${crypto.randomUUID()}/${eFile.name}`;
    const { error } = await createClient().storage
      .from("receipts")
      .upload(path, eFile, { upsert: false });
    if (error) throw new Error(`Unggah bukti gagal: ${error.message}`);
    return path;
  }

  async function openReceipt(t: Transaction) {
    if (!t.attachment_path) return;
    const { data: signed, error } = await createClient().storage
      .from("receipts")
      .createSignedUrl(t.attachment_path, 120);
    if (error || !signed) return alert("Bukti tidak dapat dibuka saat ini.");
    window.open(signed.signedUrl, "_blank", "noopener");
  }

  async function addExpense(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    let attachmentPath: string | null = null;
    try {
      attachmentPath = await uploadReceipt();
    } catch (err) {
      setBusy(false);
      return setFormError(err instanceof Error ? err.message : "Unggah bukti gagal");
    }
    const { error } = await createClient().from("transactions").insert({
      household_id: data!.householdId,
      account_id: eAccount || activeAccounts[0]?.id,
      date: eDate,
      type: "expense",
      amount: -Math.abs(Number(eAmount)),
      category_id: eCategory || null,
      actor: eActor,
      note: eMethod ? `${eDesc} (${eMethod})` : eDesc,
      ref_type: "expense",
      attachment_path: attachmentPath,
      created_by: data!.userId,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEDesc(""); setEAmount(""); setEFile(null);
    reload();
  }

  function openEdit(t: Transaction) {
    setEditing(t);
    setFormError(null);
    setEDate(t.date);
    setEDesc(t.note ?? "");
    setEAmount(String(Math.abs(t.amount)));
    setECategory(t.category_id ?? "");
    setEAccount(t.account_id);
    setEActor(t.actor ?? "bersama");
    setEStatus(t.status);
    setEMethod("");
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setFormError(null);
    // Saldo & realisasi anggaran diturunkan dari baris transaksi, jadi
    // perubahan nominal langsung tercermin; audit_logs mencatat
    // before/after otomatis lewat trigger.
    let attachmentPath: string | null = null;
    try {
      attachmentPath = await uploadReceipt();
    } catch (err) {
      setBusy(false);
      return setFormError(err instanceof Error ? err.message : "Unggah bukti gagal");
    }
    const { error } = await createClient().rpc("edit_free_transaction", {
      p_transaction_id: editing.id,
      p_date: eDate,
      p_type: "expense",
      p_amount: -Math.abs(Number(eAmount)),
      p_account_id: eAccount,
      p_category_id: eCategory || null,
      p_actor: eActor,
      p_note: eMethod ? `${eDesc} (${eMethod})` : eDesc,
      p_attachment_path: attachmentPath ?? editing.attachment_path,
      p_status: eStatus,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setEditing(null);
    setEFile(null);
    reload();
  }

  async function voidTx(t: Transaction) {
    const reason = prompt("Alasan membatalkan pengeluaran ini? (tercatat di audit log)");
    if (reason === null) return;
    const { error } = await createClient().rpc("void_transaction", {
      p_transaction_id: t.id,
      p_reason: reason || null,
    });
    if (error) alert(error.message);
    reload();
  }

  async function addRecurring(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().from("recurring_transactions").insert({
      household_id: data!.householdId,
      kind: "expense",
      name: rName,
      amount: Number(rAmount),
      category_id: rCategory || null,
      account_id: rAccount || activeAccounts[0]?.id,
      frequency: rFreq,
      next_date: rNext,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setRName(""); setRAmount("");
    reload();
  }

  async function runRecurring(id: string) {
    const r = recurringExpense.find((x) => x.id === id);
    if (!r || !r.account_id) return;
    const supabase = createClient();
    const { error } = await supabase.from("transactions").insert({
      household_id: data!.householdId,
      account_id: r.account_id,
      date: r.next_date,
      type: "expense",
      amount: -Math.abs(r.amount),
      category_id: r.category_id,
      actor: r.person ?? "bersama",
      note: r.name,
      ref_type: "expense",
      created_by: data!.userId,
    });
    if (error) return alert(error.message);
    await supabase.rpc("edit_recurring_transaction", {
      p_recurring_id: r.id,
      p_kind: r.kind,
      p_name: r.name,
      p_amount: Math.abs(r.amount),
      p_category_id: r.category_id,
      p_account_id: r.account_id,
      p_income_source_id: r.income_source_id,
      p_person: r.person,
      p_frequency: r.frequency,
      p_next_date: advanceDate(r.next_date, r.frequency),
      p_is_active: r.is_active,
    });
    reload();
  }

  /* ---- Catat cepat (teks + suara) ---- */

  function toggleListen() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.lang = "id-ID";
    rec.interimResults = false;
    rec.onresult = (ev: any) => {
      const transcript = Array.from(ev.results as any)
        .map((r: any) => r[0].transcript)
        .join(" ");
      setQuickText((prev) => (prev.trim() ? `${prev.trim()}\n${transcript}` : transcript));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  }

  function buildDrafts() {
    setQuickError(null);
    const parsed = parseQuickEntries(quickText);
    if (parsed.length === 0) {
      setDrafts([]);
      return setQuickError("Tidak ada nominal yang terbaca. Cek lagi teksnya, ya.");
    }
    setDrafts(
      parsed.map((d) => {
        const acc = d.accountHint
          ? activeAccounts.find((a) =>
              `${a.name} ${a.bank ?? ""}`.toLowerCase().includes(d.accountHint!.toLowerCase())
            )
          : undefined;
        const cat = d.categoryHint
          ? data!.categories.find((c) => c.name.toLowerCase().includes(d.categoryHint!.toLowerCase()))
          : undefined;
        return {
          kind: d.kind,
          amount: d.amount,
          note: d.note,
          accountId: acc?.id ?? activeAccounts[0]?.id ?? "",
          categoryId: cat?.id ?? "",
        };
      })
    );
  }

  function updateDraft(i: number, patch: Partial<QuickRow>) {
    setDrafts((prev) => prev.map((d, idx) => (idx === i ? { ...d, ...patch } : d)));
  }

  async function saveQuick() {
    setQuickBusy(true);
    setQuickError(null);
    const supabase = createClient();
    const today = todayJakarta();
    for (const d of drafts) {
      if (!d.amount || d.amount <= 0) continue;
      if (d.kind === "expense") {
        const { error } = await supabase.from("transactions").insert({
          household_id: data!.householdId,
          type: "expense",
          amount: -Math.abs(d.amount),
          category_id: d.categoryId || null,
          account_id: d.accountId || activeAccounts[0]?.id,
          date: today,
          actor: "bersama",
          note: d.note,
          ref_type: "expense",
          created_by: data!.userId,
        });
        if (error) {
          setQuickBusy(false);
          return setQuickError(error.message);
        }
      } else {
        // Pendapatan sengaja disimpan sebagai DRAF: alokasi anggaran
        // hanya berjalan saat pendapatan dikonfirmasi.
        const { error } = await supabase.from("incomes").insert({
          household_id: data!.householdId,
          date: today,
          source_name: d.note,
          recipient: "bersama",
          amount: Math.abs(d.amount),
          account_id: d.accountId || activeAccounts[0]?.id,
          status: "draft",
          note: "Catat cepat",
        });
        if (error) {
          setQuickBusy(false);
          return setQuickError(error.message);
        }
      }
    }
    setQuickBusy(false);
    setDialog(null);
    setQuickText("");
    setDrafts([]);
    setPageSuccess("Catat cepat tersimpan. Pendapatan masuk sebagai draf — konfirmasi di halaman Pendapatan agar alokasi berjalan.");
    reload();
  }

  /* ---- Scan struk (OCR di browser) ---- */

  async function scanReceipt(file: File) {
    setEFile(file);
    setFormError(null);
    setOcrBusy(true);
    try {
      const Tesseract = (await import("tesseract.js")).default;
      const { data: ocr } = await Tesseract.recognize(file, "ind");
      const draft = parseReceiptText(ocr.text);
      if (!draft.total) {
        setFormError("Struk tidak terbaca otomatis — silakan isi manual");
      } else {
        setEAmount(String(draft.total));
        if (draft.merchant) setEDesc(draft.merchant);
        if (draft.date) setEDate(draft.date);
      }
    } catch {
      setFormError("Struk tidak terbaca otomatis — silakan isi manual");
    }
    setOcrBusy(false);
  }

  /* ---- Reaksi hati (apresiasi) untuk entri pasangan ---- */

  async function toggleReaction(t: Transaction) {
    const mine = data!.reactions.find((r) => r.ref_id === t.id && r.user_id === data!.userId);
    const supabase = createClient();
    if (mine) {
      await supabase.from("entry_reactions").delete().eq("id", mine.id);
    } else {
      await supabase.from("entry_reactions").insert({
        household_id: data!.householdId,
        ref_type: "transaction",
        ref_id: t.id,
        user_id: data!.userId,
        emoji: "❤️",
      });
    }
    reload();
  }

  function downloadCSV() {
    exportCSV(
      `pengeluaran-${period}.csv`,
      ["Tanggal", "Deskripsi", "Pos", "Rekening", "Pelaku", "Nominal"],
      expenses.map((t) => [
        t.date,
        t.note ?? "",
        categoryName(t.category_id),
        accountName(t.account_id),
        PERSON_LABELS[t.actor ?? "bersama"],
        -t.amount,
      ])
    );
  }

  return (
    <div>
      <PageTitle title="Pengeluaran" />
      {pageSuccess && (
        <div className="mb-4">
          <FormSuccess message={pageSuccess} />
        </div>
      )}
      <SectionTabs
        tabs={[
          { id: "daftar", label: "Daftar pengeluaran" },
          { id: "berulang", label: "Berulang" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "daftar" && (
        <>
          <Card tint="rose" className="mb-4 p-4">
            <div className="grid gap-3 md:grid-cols-5">
              <Field label="Periode">
                <select className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)}>
                  {lastPeriods(currentPeriod(), 12).map((p) => (
                    <option key={p} value={p}>{periodLabel(p)}</option>
                  ))}
                </select>
              </Field>
              <Field label="Pos anggaran">
                <select className={inputCls} value={fCategory} onChange={(e) => setFCategory(e.target.value)}>
                  <option value="">Semua pos</option>
                  {data.categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Rekening">
                <select className={inputCls} value={fAccount} onChange={(e) => setFAccount(e.target.value)}>
                  <option value="">Semua rekening</option>
                  {data.accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Pelaku">
                <select className={inputCls} value={fActor} onChange={(e) => setFActor(e.target.value)}>
                  <option value="">Semua</option>
                  <option value="suami">{PERSON_LABELS.suami}</option>
                  <option value="istri">{PERSON_LABELS.istri}</option>
                  <option value="bersama">Bersama</option>
                </select>
              </Field>
              <Field label="Cari deskripsi">
                <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="cth. listrik" />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-slate-600">
                Total pengeluaran {periodLabel(period)}: <b className="text-navy">{formatIDR(total)}</b>
              </span>
              <Btn variant="secondary" className="min-h-[36px] px-4 text-xs" onClick={downloadCSV}>
                Unduh CSV
              </Btn>
            </div>
          </Card>

          <Card tint="tinted" className="p-5">
            <CardTitle
              icon={ArrowUpCircle}
              right={
                <span className="flex flex-wrap gap-1.5">
                  <Btn variant="secondary" onClick={() => { setQuickError(null); setDialog("quick"); }} disabled={activeAccounts.length === 0}>
                    <Zap size={16} aria-hidden="true" /> Catat cepat
                  </Btn>
                  <Btn onClick={() => setDialog("add")} disabled={activeAccounts.length === 0}>
                    <Plus size={16} aria-hidden="true" /> Pengeluaran
                  </Btn>
                </span>
              }
            >
              Pengeluaran
            </CardTitle>
            {expenses.length === 0 ? (
              <EmptyState>Tidak ada pengeluaran pada filter ini.</EmptyState>
            ) : (
              <div className="space-y-2">
                {expenses.map((t) => {
                  const rowReactions = data.reactions.filter((r) => r.ref_id === t.id);
                  const myReaction = rowReactions.find((r) => r.user_id === data.userId);
                  const otherReactions = rowReactions.filter((r) => r.user_id !== data.userId);
                  const canReact = !!t.actor && t.actor !== "bersama" && t.actor !== myRole;
                  return (
                  <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                    <div className="min-w-0">
                      <div className="min-w-0 break-words font-semibold leading-snug text-navy">
                        {t.note || TX_TYPE_LABELS[t.type]}
                        {t.status === "voided" && <Badge tone="slate"> Dibatalkan</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatDate(t.date)} • {categoryName(t.category_id)} • {accountName(t.account_id)} •{" "}
                        {PERSON_LABELS[t.actor ?? "bersama"]}
                      </div>
                      {otherReactions.length > 0 && (
                        <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-[#a8506a]">
                          <Heart size={12} fill="#d65b7a" className="text-[#d65b7a]" aria-hidden="true" />
                          {otherReactions.map((r) => memberName(r.user_id)).join(", ")}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`font-bold ${t.status === "voided" ? "text-slate-500 line-through" : "text-rose-600"}`}>
                        {formatSignedIDR(t.amount)}
                      </span>
                      {canReact && (
                        <button
                          type="button"
                          onClick={() => toggleReaction(t)}
                          aria-label={myReaction ? "Tarik apresiasi hati" : "Beri apresiasi hati"}
                          title={myReaction ? "Tarik apresiasi" : "Apresiasi catatan pasangan"}
                          className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-2.5 py-1 text-sm font-bold transition active:scale-95 ${
                            myReaction
                              ? "border-[#e5b8c4] bg-[#f7e3e9] text-[#b93a52]"
                              : "border-[#d8e2cf] bg-white/85 text-[#8a6a72]"
                          }`}
                        >
                          <Heart
                            size={15}
                            fill={myReaction ? "#d65b7a" : "none"}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                      {t.attachment_path && (
                        <Btn variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => openReceipt(t)}>
                          Bukti
                        </Btn>
                      )}
                      <EditButton ariaLabel={`Ubah ${t.note || "pengeluaran"}`} onClick={() => openEdit(t)} />
                      {t.status === "active" && (
                        <Btn variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => voidTx(t)}>
                          Batalkan
                        </Btn>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}

      {tab === "berulang" && (
        <Card tint="blue" className="p-5">
          <CardTitle
            icon={Repeat}
            right={
              <Btn onClick={() => setDialog("recurring")}>
                <Plus size={16} aria-hidden="true" /> Jadwal baru
              </Btn>
            }
          >
            Pengeluaran berulang
          </CardTitle>
          {recurringExpense.length === 0 ? (
            <EmptyState>Belum ada jadwal rutin.</EmptyState>
          ) : (
            <div className="space-y-2">
              {recurringExpense.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-semibold leading-snug text-navy">{r.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatIDR(r.amount)} • {categoryName(r.category_id)} •{" "}
                      {r.frequency === "monthly" ? "Bulanan" : r.frequency === "weekly" ? "Mingguan" : "Tahunan"} •
                      berikutnya {formatDate(r.next_date)}
                    </div>
                  </div>
                  <span className="flex flex-wrap gap-2">
                    <EditButton ariaLabel={`Ubah jadwal ${r.name}`} onClick={() => setEditingRec(r)} />
                    <Btn className="min-h-[36px] px-4 text-xs" onClick={() => runRecurring(r.id)}>
                      Jalankan
                    </Btn>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <RecurringEditDialog
        recurring={editingRec}
        accounts={data.accounts}
        categories={data.categories}
        sources={data.incomeSources}
        onClose={() => setEditingRec(null)}
        onSaved={reload}
      />

      <Dialog open={dialog === "add"} onClose={() => setDialog(null)} title="Catat pengeluaran">
        <form onSubmit={addExpense} className="space-y-4">
          <Field label="Tanggal">
            <input className={inputCls} type="date" required value={eDate} onChange={(e) => setEDate(e.target.value)} />
          </Field>
          <Field label="Deskripsi">
            <input className={inputCls} required value={eDesc} onChange={(e) => setEDesc(e.target.value)} placeholder="cth. Belanja groceries mingguan" />
          </Field>
          <Field label="Bukti (opsional)" hint="Privat, hanya anggota household.">
            <input className={inputCls} type="file" accept="image/*,.pdf" onChange={(e) => setEFile(e.target.files?.[0] ?? null)} />
          </Field>
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <Camera size={15} aria-hidden="true" /> Scan struk
              </span>
            }
            hint="Foto dibaca otomatis: nominal, tanggal & nama toko."
          >
            <input
              className={inputCls}
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void scanReceipt(f);
              }}
            />
          </Field>
          {ocrBusy && <p className="text-sm font-medium text-slate-600">Membaca struk…</p>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={eAmount} onChange={(e) => setEAmount(e.target.value)} />
            </Field>
            <Field label="Metode pembayaran (opsional)">
              <input className={inputCls} value={eMethod} onChange={(e) => setEMethod(e.target.value)} placeholder="Tunai / QRIS / Transfer" />
            </Field>
          </div>
          <Field label="Pos anggaran">
            <select className={inputCls} value={eCategory} onChange={(e) => setECategory(e.target.value)}>
              <option value="">Tanpa pos</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rekening sumber">
              <select className={inputCls} value={eAccount} onChange={(e) => setEAccount(e.target.value)}>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Pelaku">
              <select className={inputCls} value={eActor} onChange={(e) => setEActor(e.target.value)}>
                <option value="suami">{PERSON_LABELS.suami}</option>
                <option value="istri">{PERSON_LABELS.istri}</option>
                <option value="bersama">Bersama</option>
              </select>
            </Field>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan pengeluaran"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title="Ubah pengeluaran">
        <form onSubmit={saveEdit} className="space-y-4">
          <Field label="Tanggal">
            <input className={inputCls} type="date" required value={eDate} onChange={(e) => setEDate(e.target.value)} />
          </Field>
          <Field label="Deskripsi">
            <input className={inputCls} required value={eDesc} onChange={(e) => setEDesc(e.target.value)} />
          </Field>
          <Field label="Bukti baru (opsional)" hint="Isi hanya bila mengganti bukti.">
            <input className={inputCls} type="file" accept="image/*,.pdf" onChange={(e) => setEFile(e.target.files?.[0] ?? null)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={eAmount} onChange={(e) => setEAmount(e.target.value)} />
            </Field>
            <Field label="Metode pembayaran (opsional)">
              <input className={inputCls} value={eMethod} onChange={(e) => setEMethod(e.target.value)} placeholder="Tunai / QRIS / Transfer" />
            </Field>
          </div>
          <Field label="Pos anggaran">
            <select className={inputCls} value={eCategory} onChange={(e) => setECategory(e.target.value)}>
              <option value="">Tanpa pos</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rekening sumber">
              <select className={inputCls} value={eAccount} onChange={(e) => setEAccount(e.target.value)}>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Pelaku">
              <select className={inputCls} value={eActor} onChange={(e) => setEActor(e.target.value)}>
                <option value="suami">{PERSON_LABELS.suami}</option>
                <option value="istri">{PERSON_LABELS.istri}</option>
                <option value="bersama">Bersama</option>
              </select>
            </Field>
          </div>
          <Field label="Status">
            <select className={inputCls} value={eStatus} onChange={(e) => setEStatus(e.target.value as typeof eStatus)}>
              <option value="active">Aktif</option>
              <option value="voided">Dibatalkan</option>
            </select>
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "quick"} onClose={() => setDialog(null)} title="Catat cepat" wide>
        <div className="space-y-4">
          <Field label="Tulis atau ucapkan transaksi" hint="Satu per baris. Cth. “45rb”, “8,5 juta”, “50000”.">
            <textarea
              className={`${inputCls} min-h-[96px] py-2`}
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder={"makan siang 45rb pakai BCA\ngajian 8,5 juta"}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {speechOk && (
              <Btn type="button" variant="secondary" onClick={toggleListen} disabled={listening}>
                <Mic size={16} aria-hidden="true" />
                {listening ? "Mendengarkan…" : "Ucapkan"}
              </Btn>
            )}
            <Btn type="button" onClick={buildDrafts} disabled={!quickText.trim()}>
              Ubah jadi draf
            </Btn>
          </div>

          {drafts.length > 0 && (
            <div className="space-y-2">
              {drafts.map((d, i) => (
                <div key={i} className="space-y-2 rounded-xl bg-white/60 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className={`${inputCls} w-auto`}
                      value={d.kind}
                      onChange={(e) => updateDraft(i, { kind: e.target.value as QuickRow["kind"] })}
                      aria-label="Jenis transaksi"
                    >
                      <option value="expense">Keluar</option>
                      <option value="income">Masuk</option>
                    </select>
                    <input
                      className={`${inputCls} w-36`}
                      type="number"
                      min={0}
                      value={d.amount || ""}
                      onChange={(e) => updateDraft(i, { amount: Number(e.target.value) })}
                      aria-label="Nominal"
                    />
                    <button
                      type="button"
                      onClick={() => setDrafts((prev) => prev.filter((_, idx) => idx !== i))}
                      aria-label="Hapus draf ini"
                      className="ml-auto flex h-9 w-9 items-center justify-center rounded-full bg-rose-50 text-rose-600 transition hover:bg-rose-100"
                    >
                      <X size={16} strokeWidth={2.4} aria-hidden="true" />
                    </button>
                  </div>
                  <input
                    className={inputCls}
                    value={d.note}
                    onChange={(e) => updateDraft(i, { note: e.target.value })}
                    placeholder="Catatan"
                    aria-label="Catatan"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    {d.kind === "expense" ? (
                      <select
                        className={inputCls}
                        value={d.categoryId}
                        onChange={(e) => updateDraft(i, { categoryId: e.target.value })}
                        aria-label="Pos anggaran"
                      >
                        <option value="">Tanpa pos</option>
                        {data.categories.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="flex items-center text-xs font-medium text-slate-500">
                        Pendapatan → draf
                      </span>
                    )}
                    <select
                      className={inputCls}
                      value={d.accountId}
                      onChange={(e) => updateDraft(i, { accountId: e.target.value })}
                      aria-label="Rekening"
                    >
                      {activeAccounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="text-xs leading-relaxed text-slate-500">
            Pengeluaran langsung tersimpan. Pendapatan = <b>draf</b>, alokasi berjalan setelah dikonfirmasi.
          </p>
          <FormError message={quickError} />
          <Btn type="button" className="w-full" onClick={saveQuick} disabled={quickBusy || drafts.length === 0}>
            {quickBusy ? "Menyimpan…" : "Simpan semua draf"}
          </Btn>
        </div>
      </Dialog>

      <Dialog open={dialog === "recurring"} onClose={() => setDialog(null)} title="Jadwal pengeluaran berulang">
        <form onSubmit={addRecurring} className="space-y-4">
          <Field label="Nama" hint="cth. Listrik bulanan">
            <input className={inputCls} required value={rName} onChange={(e) => setRName(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={rAmount} onChange={(e) => setRAmount(e.target.value)} />
            </Field>
            <Field label="Frekuensi">
              <select className={inputCls} value={rFreq} onChange={(e) => setRFreq(e.target.value as typeof rFreq)}>
                <option value="weekly">Mingguan</option>
                <option value="monthly">Bulanan</option>
                <option value="yearly">Tahunan</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pos anggaran">
              <select className={inputCls} value={rCategory} onChange={(e) => setRCategory(e.target.value)}>
                <option value="">Tanpa pos</option>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Tanggal berikutnya">
              <input className={inputCls} type="date" required value={rNext} onChange={(e) => setRNext(e.target.value)} />
            </Field>
          </div>
          <Field label="Rekening sumber">
            <select className={inputCls} value={rAccount} onChange={(e) => setRAccount(e.target.value)}>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan jadwal"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
