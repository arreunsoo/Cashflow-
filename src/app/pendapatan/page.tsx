"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, SectionTabs, inputCls,
} from "@/components/ui";
import { ArrowDownCircle, Plus, Repeat } from "lucide-react";
import { formatDate, formatIDR, newIdempotencyKey, todayJakarta } from "@/lib/format";
import { INCOME_STATUS, PERSON_LABELS, advanceDate } from "@/lib/helpers";
import type { Income, RecurringTransaction } from "@/lib/types";
import { IncomeEditDialog, RecurringEditDialog } from "@/components/EditDialogs";

export default function PendapatanPage() {
  const { data, loading, error, reload } = useData();
  const [tab, setTab] = useState("daftar");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<"add" | "correct" | "recurring" | null>(null);
  const [target, setTarget] = useState<Income | null>(null);
  const [editing, setEditing] = useState<Income | null>(null);
  const [editingRec, setEditingRec] = useState<RecurringTransaction | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Form pendapatan
  const [fDate, setFDate] = useState(todayJakarta());
  const [fSource, setFSource] = useState("");
  const [fRecipient, setFRecipient] = useState("suami");
  const [fAmount, setFAmount] = useState("");
  const [fAccount, setFAccount] = useState("");
  const [fNote, setFNote] = useState("");
  const [reason, setReason] = useState("");

  // Form berulang
  const [rName, setRName] = useState("");
  const [rAmount, setRAmount] = useState("");
  const [rPerson, setRPerson] = useState("suami");
  const [rFreq, setRFreq] = useState<"weekly" | "monthly" | "yearly">("monthly");
  const [rNext, setRNext] = useState(todayJakarta());
  const [rAccount, setRAccount] = useState("");

  const recurringIncome = useMemo(
    () => data?.recurring.filter((r) => r.kind === "income") ?? [],
    [data]
  );

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? "-";
  const activeAccounts = data.accounts.filter((a) => a.is_active);

  async function addIncome(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const supabase = createClient();
    const { error } = await supabase.from("incomes").insert({
      household_id: data!.householdId,
      date: fDate,
      source_name: fSource,
      recipient: fRecipient,
      amount: Number(fAmount),
      account_id: fAccount || activeAccounts[0]?.id,
      note: fNote || null,
      idempotency_key: newIdempotencyKey("income"),
      created_by: data!.userId,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setFSource(""); setFAmount(""); setFNote("");
    reload();
  }

  async function confirmIncome(income: Income) {
    setBusy(true);
    const { error } = await createClient().rpc("confirm_income", { p_income_id: income.id });
    setBusy(false);
    if (error) alert(`Konfirmasi gagal: ${error.message}`);
    reload();
  }

  async function correct(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("correct_income", {
      p_income_id: target.id,
      p_reason: reason || null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setReason("");
    reload();
  }

  async function removeDraft(income: Income) {
    if (!confirm(`Hapus draft pendapatan "${income.source_name}"?`)) return;
    await createClient().from("incomes").delete().eq("id", income.id);
    reload();
  }

  async function addRecurring(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().from("recurring_transactions").insert({
      household_id: data!.householdId,
      kind: "income",
      name: rName,
      amount: Number(rAmount),
      account_id: rAccount || activeAccounts[0]?.id,
      person: rPerson,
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
    const r = recurringIncome.find((x) => x.id === id);
    if (!r || !r.account_id) return;
    const supabase = createClient();
    const { error } = await supabase.from("incomes").insert({
      household_id: data!.householdId,
      date: r.next_date,
      source_name: r.name,
      recipient: r.person ?? "bersama",
      amount: r.amount,
      account_id: r.account_id,
      note: "Dari jadwal berulang",
      idempotency_key: newIdempotencyKey("rec"),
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

  return (
    <div>
      <PageTitle title="Pendapatan" />
      <SectionTabs
        tabs={[
          { id: "daftar", label: "Daftar pendapatan" },
          { id: "berulang", label: "Berulang" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "daftar" && (
        <Card tint="emerald" className="p-5">
          <CardTitle
            icon={ArrowDownCircle}
            right={
              <Btn onClick={() => setDialog("add")} disabled={activeAccounts.length === 0}>
                <Plus size={16} aria-hidden="true" /> Pendapatan
              </Btn>
            }
          >
            Pendapatan keluarga
          </CardTitle>
          {data.incomes.length > 0 && (
            <input
              type="search"
              aria-label="Cari pendapatan"
              className="mb-3 min-h-[44px] w-full rounded-full border border-brand-600/30 bg-white/80 px-4 text-sm font-medium text-navy"
              placeholder="Cari sumber, catatan, atau penerima…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          {data.incomes.length === 0 ? (
            <EmptyState>
              Belum ada pendapatan. Konfirmasi = saldo masuk &amp; alokasi otomatis.
            </EmptyState>
          ) : (
            <div className="space-y-2">
              {data.incomes
                .filter((inc) => {
                  const q = search.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    inc.source_name.toLowerCase().includes(q) ||
                    (inc.note ?? "").toLowerCase().includes(q) ||
                    (PERSON_LABELS[inc.recipient] ?? "").toLowerCase().includes(q) ||
                    String(inc.amount).includes(q)
                  );
                })
                .map((inc) => {
                const st = INCOME_STATUS[inc.status];
                return (
                  <div key={inc.id} className="anim-row rounded-xl bg-white/60 px-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="min-w-0 break-words font-semibold leading-snug text-navy">{inc.source_name}</div>
                        <div className="text-xs text-slate-500">
                          {formatDate(inc.date)} • {PERSON_LABELS[inc.recipient]} •{" "}
                          {accountName(inc.account_id)}
                          {inc.note ? ` • ${inc.note}` : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-bold text-navy">{formatIDR(inc.amount)}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <EditButton ariaLabel={`Ubah ${inc.source_name}`} onClick={() => setEditing(inc)} />
                      {inc.status === "draft" && (
                        <>
                          <Btn className="min-h-[36px] px-4 text-xs" disabled={busy} onClick={() => confirmIncome(inc)}>
                            Konfirmasi & alokasikan
                          </Btn>
                          <Btn variant="ghost" className="min-h-[36px] px-3 text-xs" onClick={() => removeDraft(inc)}>
                            Hapus draft
                          </Btn>
                        </>
                      )}
                      {inc.status === "confirmed" && (
                        <Btn
                          variant="secondary"
                          className="min-h-[36px] px-4 text-xs"
                          onClick={() => { setTarget(inc); setDialog("correct"); }}
                        >
                          Koreksi
                        </Btn>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {tab === "berulang" && (
        <Card tint="blue" className="p-5">
          <CardTitle
            icon={Repeat}
            right={<Btn onClick={() => setDialog("recurring")}><Plus size={16} aria-hidden="true" /> Jadwal baru</Btn>}
          >
            Pendapatan berulang
          </CardTitle>
          {recurringIncome.length === 0 ? (
            <EmptyState>
              Belum ada jadwal. “Jalankan” membuat draft di tanggal jadwal.
            </EmptyState>
          ) : (
            <div className="space-y-2">
              {recurringIncome.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-semibold leading-snug text-navy">{r.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatIDR(r.amount)} • {PERSON_LABELS[r.person ?? "bersama"]} •{" "}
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

      <IncomeEditDialog
        income={editing}
        accounts={data.accounts}
        sources={data.incomeSources}
        onClose={() => setEditing(null)}
        onSaved={reload}
      />
      <RecurringEditDialog
        recurring={editingRec}
        accounts={data.accounts}
        categories={data.categories}
        sources={data.incomeSources}
        onClose={() => setEditingRec(null)}
        onSaved={reload}
      />

      <Dialog open={dialog === "add"} onClose={() => setDialog(null)} title="Catat pendapatan">
        <form onSubmit={addIncome} className="space-y-4">
          <Field label="Tanggal diterima">
            <input className={inputCls} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
          </Field>
          <Field label="Sumber / nama" hint="cth. Gaji suami, Bonus, THR, Bisnis, Freelance">
            <input className={inputCls} required value={fSource} onChange={(e) => setFSource(e.target.value)} placeholder="Gaji …" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Penerima">
              <select className={inputCls} value={fRecipient} onChange={(e) => setFRecipient(e.target.value)}>
                <option value="suami">{PERSON_LABELS.suami}</option>
                <option value="istri">{PERSON_LABELS.istri}</option>
                <option value="bersama">Bersama</option>
              </select>
            </Field>
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="0" />
            </Field>
          </div>
          <Field label="Rekening tujuan">
            <select className={inputCls} value={fAccount} onChange={(e) => setFAccount(e.target.value)}>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Keterangan (opsional)">
            <input className={inputCls} value={fNote} onChange={(e) => setFNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <p className="text-xs text-slate-500">
            Tersimpan sebagai <b>draft</b>. Saldo &amp; alokasi berjalan setelah “Konfirmasi &amp; alokasikan”.
          </p>
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan draft"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "correct"} onClose={() => setDialog(null)} title="Koreksi pendapatan">
        <form onSubmit={correct} className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600">
            Koreksi <b>membalik alokasi</b> &amp; saldo ini; tercatat di audit log.
          </p>
          <Field label="Alasan koreksi">
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="cth. Nominal salah input" />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" variant="danger" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Ya, koreksi pendapatan ini"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "recurring"} onClose={() => setDialog(null)} title="Jadwal pendapatan berulang">
        <form onSubmit={addRecurring} className="space-y-4">
          <Field label="Nama" hint="cth. Gaji suami bulanan">
            <input className={inputCls} required value={rName} onChange={(e) => setRName(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={rAmount} onChange={(e) => setRAmount(e.target.value)} />
            </Field>
            <Field label="Penerima">
              <select className={inputCls} value={rPerson} onChange={(e) => setRPerson(e.target.value)}>
                <option value="suami">{PERSON_LABELS.suami}</option>
                <option value="istri">{PERSON_LABELS.istri}</option>
                <option value="bersama">Bersama</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Frekuensi">
              <select className={inputCls} value={rFreq} onChange={(e) => setRFreq(e.target.value as typeof rFreq)}>
                <option value="weekly">Mingguan</option>
                <option value="monthly">Bulanan</option>
                <option value="yearly">Tahunan</option>
              </select>
            </Field>
            <Field label="Tanggal berikutnya">
              <input className={inputCls} type="date" required value={rNext} onChange={(e) => setRNext(e.target.value)} />
            </Field>
          </div>
          <Field label="Rekening tujuan">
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
