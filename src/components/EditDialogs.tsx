"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Btn, Dialog, Field, FormError, inputCls } from "@/components/ui";
import { PERSON_LABELS } from "@/lib/helpers";
import type {
  Account,
  BudgetCategory,
  Income,
  IncomeSource,
  Person,
  RecurringTransaction,
} from "@/lib/types";

/** Dialog edit pendapatan (utama & sampingan) — RPC edit_income
 * membangun ulang ledger + alokasi secara atomik. */
export function IncomeEditDialog({
  income,
  accounts,
  sources,
  title = "Ubah pendapatan",
  onClose,
  onSaved,
}: {
  income: Income | null;
  accounts: Account[];
  sources: IncomeSource[];
  title?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [recipient, setRecipient] = useState<Person>("bersama");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [status, setStatus] = useState<Income["status"]>("draft");
  const [note, setNote] = useState("");
  const [loadedId, setLoadedId] = useState<string | null>(null);

  if (income && loadedId !== income.id) {
    setLoadedId(income.id);
    setDate(income.date);
    setSourceName(income.source_name);
    setSourceId(income.income_source_id ?? "");
    setRecipient(income.recipient);
    setAmount(String(income.amount));
    setAccountId(income.account_id);
    setStatus(income.status);
    setNote(income.note ?? "");
    setFormError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!income) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_income", {
      p_income_id: income.id,
      p_date: date,
      p_source_name: sourceName,
      p_income_source_id: sourceId || null,
      p_recipient: recipient,
      p_amount: Number(amount),
      p_account_id: accountId,
      p_status: status,
      p_note: note || null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    onClose();
    onSaved();
  }

  return (
    <Dialog open={income !== null} onClose={onClose} title={title}>
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Tanggal">
            <input className={inputCls} type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Nominal (Rp)">
            <input className={inputCls} type="number" min={1} step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <Field label="Sumber / nama">
          <input className={inputCls} required value={sourceName} onChange={(e) => setSourceName(e.target.value)} />
        </Field>
        {sources.length > 0 && (
          <Field label="Stream terkait">
            <select
              className={inputCls}
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                const s = sources.find((x) => x.id === e.target.value);
                if (s) setSourceName(s.name);
              }}
            >
              <option value="">— Tanpa stream —</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.kind === "sampingan" ? "Sampingan" : "Utama"})
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Penerima">
            <select className={inputCls} value={recipient} onChange={(e) => setRecipient(e.target.value as Person)}>
              <option value="suami">{PERSON_LABELS.suami}</option>
              <option value="istri">{PERSON_LABELS.istri}</option>
              <option value="bersama">Bersama</option>
            </select>
          </Field>
          <Field label="Status">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as Income["status"])}>
              <option value="draft">Draft</option>
              <option value="confirmed">Terkonfirmasi</option>
              <option value="corrected">Dikoreksi</option>
              <option value="voided">Dibatalkan</option>
            </select>
          </Field>
        </div>
        <Field label="Rekening tujuan">
          <select className={inputCls} required value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Keterangan">
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormError message={formError} />
        <Btn type="submit" className="w-full" disabled={busy}>
          {busy ? "Menyimpan…" : "Simpan perubahan"}
        </Btn>
      </form>
    </Dialog>
  );
}

/** Dialog edit jadwal berulang — dipakai Pendapatan, Sampingan,
 * Pengeluaran, dan Pengaturan agar perilakunya seragam. */
export function RecurringEditDialog({
  recurring,
  accounts,
  categories,
  sources,
  onClose,
  onSaved,
}: {
  recurring: RecurringTransaction | null;
  accounts: Account[];
  categories: BudgetCategory[];
  sources: IncomeSource[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [kind, setKind] = useState<RecurringTransaction["kind"]>("income");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [person, setPerson] = useState<Person>("bersama");
  const [frequency, setFrequency] = useState<RecurringTransaction["frequency"]>("monthly");
  const [nextDate, setNextDate] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  if (recurring && loadedId !== recurring.id) {
    setLoadedId(recurring.id);
    setKind(recurring.kind);
    setName(recurring.name);
    setAmount(String(recurring.amount));
    setCategoryId(recurring.category_id ?? "");
    setAccountId(recurring.account_id ?? "");
    setSourceId(recurring.income_source_id ?? "");
    setPerson(recurring.person ?? "bersama");
    setFrequency(recurring.frequency);
    setNextDate(recurring.next_date);
    setIsActive(recurring.is_active);
    setFormError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!recurring) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_recurring_transaction", {
      p_recurring_id: recurring.id,
      p_kind: kind,
      p_name: name,
      p_amount: Number(amount),
      p_category_id: kind === "expense" ? categoryId || null : null,
      p_account_id: accountId || null,
      p_income_source_id: kind === "expense" ? null : sourceId || null,
      p_person: person,
      p_frequency: frequency,
      p_next_date: nextDate,
      p_is_active: isActive,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    onClose();
    onSaved();
  }

  return (
    <Dialog open={recurring !== null} onClose={onClose} title="Ubah jadwal berulang">
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Jenis">
            <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="income">Pendapatan</option>
              <option value="sampingan">Pemasukan sampingan</option>
              <option value="expense">Pengeluaran</option>
            </select>
          </Field>
          <Field label="Nominal (Rp)">
            <input className={inputCls} type="number" min={1} step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <Field label="Nama">
          <input className={inputCls} required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {kind === "expense" ? (
          <Field label="Kategori">
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">— Tanpa kategori —</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
        ) : (
          sources.length > 0 && (
            <Field label="Stream terkait">
              <select className={inputCls} value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                <option value="">— Tanpa stream —</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
          )
        )}
        <Field label="Rekening">
          <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">— Pilih saat dijalankan —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Orang">
            <select className={inputCls} value={person} onChange={(e) => setPerson(e.target.value as Person)}>
              <option value="suami">{PERSON_LABELS.suami}</option>
              <option value="istri">{PERSON_LABELS.istri}</option>
              <option value="bersama">Bersama</option>
            </select>
          </Field>
          <Field label="Frekuensi">
            <select className={inputCls} value={frequency} onChange={(e) => setFrequency(e.target.value as typeof frequency)}>
              <option value="weekly">Mingguan</option>
              <option value="monthly">Bulanan</option>
              <option value="yearly">Tahunan</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label="Tanggal berikutnya">
            <input className={inputCls} type="date" required value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
          </Field>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-navy">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Aktif
          </label>
        </div>
        <FormError message={formError} />
        <Btn type="submit" className="w-full" disabled={busy}>
          {busy ? "Menyimpan…" : "Simpan perubahan"}
        </Btn>
      </form>
    </Dialog>
  );
}
