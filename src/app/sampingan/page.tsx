"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, SectionTabs, StatCard, inputCls,
} from "@/components/ui";
import { ArrowDownCircle, Plus, Repeat, Sprout } from "lucide-react";
import { currentPeriod, formatDate, formatIDR, lastPeriods, newIdempotencyKey, periodLabel, todayJakarta } from "@/lib/format";
import { INCOME_STATUS, PERSON_LABELS, advanceDate } from "@/lib/helpers";
import { sumMoney } from "@/lib/calc";
import type { Income, IncomeSource, RecurringTransaction } from "@/lib/types";
import { IncomeEditDialog, RecurringEditDialog } from "@/components/EditDialogs";

/**
 * Pemasukan Sampingan — stream pendapatan sampingan (freelance, usaha
 * sampingan, jualan) di dalam model joint finance yang SAMA: entri
 * adalah baris incomes dengan source_kind='sampingan', konfirmasi &
 * koreksi memakai RPC yang sama, alokasi otomatis yang sama.
 */
export default function SampinganPage() {
  const { data, loading, error, reload } = useData();
  const [tab, setTab] = useState("entri");
  const [dialog, setDialog] = useState<"entry" | "stream" | "correct" | "recurring" | null>(null);
  const [target, setTarget] = useState<Income | null>(null);
  const [editing, setEditing] = useState<Income | null>(null);
  const [editingStream, setEditingStream] = useState<IncomeSource | null>(null);
  const [editingRec, setEditingRec] = useState<RecurringTransaction | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState(currentPeriod());
  const [streams, setStreams] = useState<IncomeSource[]>([]);
  const [streamFilter, setStreamFilter] = useState("");

  // Form entri
  const [fStream, setFStream] = useState("");
  const [fDate, setFDate] = useState(todayJakarta());
  const [fAmount, setFAmount] = useState("");
  const [fAccount, setFAccount] = useState("");
  const [fNote, setFNote] = useState("");
  const [reason, setReason] = useState("");

  // Form stream
  const [sName, setSName] = useState("");
  const [sRecipient, setSRecipient] = useState("bersama");

  // Form berulang
  const [rStream, setRStream] = useState("");
  const [rAmount, setRAmount] = useState("");
  const [rFreq, setRFreq] = useState<"weekly" | "monthly" | "yearly">("monthly");
  const [rNext, setRNext] = useState(todayJakarta());
  const [rAccount, setRAccount] = useState("");

  const loadStreams = useCallback(async () => {
    if (!data) return;
    const { data: rows } = await createClient()
      .from("income_sources")
      .select("*")
      .eq("household_id", data.householdId)
      .eq("kind", "sampingan")
      .order("name");
    setStreams((rows ?? []) as IncomeSource[]);
  }, [data]);

  useEffect(() => {
    void loadStreams();
  }, [loadStreams]);

  const entries = useMemo(
    () =>
      (data?.incomes ?? []).filter(
        (i) => i.source_kind === "sampingan" && i.date.slice(0, 7) === period
      ),
    [data, period]
  );
  const visibleEntries = useMemo(
    () => (streamFilter ? entries.filter((i) => i.income_source_id === streamFilter) : entries),
    [entries, streamFilter]
  );
  const totalConfirmed = useMemo(
    () => sumMoney(entries.filter((i) => i.status === "confirmed"), (i) => i.amount),
    [entries]
  );
  const perStream = useMemo(
    () =>
      streams.map((s) => ({
        stream: s,
        total: sumMoney(
          entries.filter((i) => i.income_source_id === s.id && i.status === "confirmed"),
          (i) => i.amount
        ),
      })),
    [streams, entries]
  );
  const recurringSide = useMemo(
    () => (data?.recurring ?? []).filter((r) => r.kind === "sampingan" || (r.kind === "income" && r.income_source_id)),
    [data]
  );

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const activeStreams = streams.filter((s) => s.is_active);
  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? "-";

  function openStream(s?: IncomeSource) {
    setEditingStream(s ?? null);
    setSName(s?.name ?? "");
    setSRecipient(s?.recipient ?? "bersama");
    setFormError(null);
    setDialog("stream");
  }

  async function addStream(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = editingStream
      ? await createClient().rpc("edit_income_source", {
          p_source_id: editingStream.id,
          p_name: sName,
          p_recipient: sRecipient,
          p_kind: "sampingan",
          p_is_active: editingStream.is_active,
        })
      : await createClient().from("income_sources").insert({
          household_id: data!.householdId,
          name: sName,
          recipient: sRecipient,
          kind: "sampingan",
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setSName("");
    setEditingStream(null);
    void loadStreams();
    reload();
  }

  async function toggleStream(s: IncomeSource) {
    await createClient().rpc("edit_income_source", {
      p_source_id: s.id,
      p_name: s.name,
      p_recipient: s.recipient,
      p_kind: s.kind,
      p_is_active: !s.is_active,
    });
    void loadStreams();
    reload();
  }

  async function addEntry(e: React.FormEvent) {
    e.preventDefault();
    const stream = activeStreams.find((s) => s.id === fStream) ?? activeStreams[0];
    if (!stream) return setFormError("Buat stream dulu sebelum mencatat entri.");
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().from("incomes").insert({
      household_id: data!.householdId,
      date: fDate,
      source_name: stream.name,
      income_source_id: stream.id,
      source_kind: "sampingan",
      recipient: stream.recipient,
      amount: Number(fAmount),
      account_id: fAccount || activeAccounts[0]?.id,
      note: fNote || null,
      idempotency_key: newIdempotencyKey("side"),
      created_by: data!.userId,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setFAmount(""); setFNote("");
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
    if (!confirm(`Hapus draft "${income.source_name}"?`)) return;
    await createClient().from("incomes").delete().eq("id", income.id);
    reload();
  }

  async function addRecurring(e: React.FormEvent) {
    e.preventDefault();
    const stream = activeStreams.find((s) => s.id === rStream) ?? activeStreams[0];
    if (!stream) return setFormError("Buat stream dulu sebelum membuat jadwal.");
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().from("recurring_transactions").insert({
      household_id: data!.householdId,
      kind: "sampingan",
      name: stream.name,
      amount: Number(rAmount),
      account_id: rAccount || activeAccounts[0]?.id,
      person: stream.recipient,
      income_source_id: stream.id,
      frequency: rFreq,
      next_date: rNext,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setRAmount("");
    reload();
  }

  async function runRecurring(id: string) {
    const r = recurringSide.find((x) => x.id === id);
    if (!r || !r.account_id || !r.income_source_id) return;
    const stream = streams.find((s) => s.id === r.income_source_id);
    const supabase = createClient();
    const { error } = await supabase.from("incomes").insert({
      household_id: data!.householdId,
      date: r.next_date,
      source_name: r.name,
      income_source_id: r.income_source_id,
      source_kind: "sampingan",
      recipient: r.person ?? stream?.recipient ?? "bersama",
      amount: r.amount,
      account_id: r.account_id,
      note: "Dari jadwal berulang",
      idempotency_key: newIdempotencyKey("side-rec"),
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
      <PageTitle
        title="Pemasukan Sampingan"
        right={
          <div className="flex gap-2">
            <Btn variant="secondary" onClick={() => openStream()}><Plus size={16} aria-hidden="true" /> Stream baru</Btn>
            <Btn onClick={() => setDialog("entry")} disabled={activeStreams.length === 0 || activeAccounts.length === 0}>
              <Plus size={16} aria-hidden="true" /> Catat pemasukan
            </Btn>
          </div>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label={`Sampingan terkonfirmasi ${periodLabel(period)}`} value={formatIDR(totalConfirmed)} tint="amber" />
        <StatCard label="Stream aktif" value={String(activeStreams.length)} tint="emerald" />
        <StatCard label="Entri periode ini" value={String(entries.length)} tint="blue" />
      </div>

      <SectionTabs
        tabs={[
          { id: "entri", label: "Entri" },
          { id: "stream", label: "Stream" },
          { id: "berulang", label: "Berulang" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "entri" && (
        <>
          <Card tint="amber" className="mb-4 p-4">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Periode">
                <select className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)}>
                  {lastPeriods(currentPeriod(), 12).map((p) => (
                    <option key={p} value={p}>{periodLabel(p)}</option>
                  ))}
                </select>
              </Field>
              <Field label="Stream">
                <select className={inputCls} value={streamFilter} onChange={(e) => setStreamFilter(e.target.value)}>
                  <option value="">Semua stream</option>
                  {streams.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </Field>
            </div>
          </Card>

          <Card tint="tinted" className="mb-4 p-5">
            <CardTitle icon={Sprout}>Total per stream — {periodLabel(period)}</CardTitle>
            {perStream.length === 0 ? (
              <EmptyState>Belum ada stream. Cth. “Freelance desain”, “Jualan online”.</EmptyState>
            ) : (
              <div className="space-y-2">
                {perStream.map(({ stream, total }) => (
                  <div key={stream.id} className="flex items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2">
                    <span className="min-w-0 break-words font-semibold leading-snug text-navy">
                      {stream.name}
                      {!stream.is_active && <Badge tone="slate"> Nonaktif</Badge>}
                    </span>
                    <span className="shrink-0 font-bold text-navy">{formatIDR(total)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card tint="tinted" className="p-5">
            <CardTitle icon={ArrowDownCircle}>Entri {periodLabel(period)}</CardTitle>
            {visibleEntries.length === 0 ? (
              <EmptyState>Belum ada entri sampingan pada filter ini.</EmptyState>
            ) : (
              <div className="space-y-2">
                {visibleEntries.map((i) => {
                  const st = INCOME_STATUS[i.status];
                  return (
                    <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                      <div className="min-w-0">
                        <div className="min-w-0 break-words font-semibold leading-snug text-navy">{i.source_name}</div>
                        <div className="text-xs text-slate-500">
                          {formatDate(i.date)} • {PERSON_LABELS[i.recipient]} • {accountName(i.account_id)}
                          {i.note ? ` • ${i.note}` : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-bold text-navy">{formatIDR(i.amount)}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                        <EditButton ariaLabel={`Ubah ${i.source_name}`} onClick={() => setEditing(i)} />
                        {i.status === "draft" && (
                          <>
                            <Btn className="min-h-[32px] px-3 text-xs" disabled={busy} onClick={() => confirmIncome(i)}>
                              Konfirmasi
                            </Btn>
                            <Btn variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => removeDraft(i)}>
                              Hapus
                            </Btn>
                          </>
                        )}
                        {i.status === "confirmed" && (
                          <Btn
                            variant="ghost"
                            className="min-h-[32px] px-2 text-xs"
                            onClick={() => { setTarget(i); setDialog("correct"); }}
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
        </>
      )}

      {tab === "stream" && (
        <Card tint="amber" className="p-5">
          <CardTitle icon={Sprout} right={<Btn onClick={() => openStream()}><Plus size={16} aria-hidden="true" /> Stream baru</Btn>}>
            Stream pemasukan sampingan
          </CardTitle>
          {streams.length === 0 ? (
            <EmptyState>Belum ada stream.</EmptyState>
          ) : (
            <div className="space-y-2">
              {streams.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-semibold leading-snug text-navy">{s.name}</div>
                    <div className="text-xs text-slate-500">Penerima default: {PERSON_LABELS[s.recipient]}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={s.is_active ? "emerald" : "slate"}>{s.is_active ? "Aktif" : "Nonaktif"}</Badge>
                    <EditButton ariaLabel={`Ubah stream ${s.name}`} onClick={() => openStream(s)} />
                    <Btn variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => toggleStream(s)}>
                      {s.is_active ? "Nonaktifkan" : "Aktifkan"}
                    </Btn>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "berulang" && (
        <Card tint="blue" className="p-5">
          <CardTitle icon={Repeat} right={<Btn onClick={() => setDialog("recurring")} disabled={activeStreams.length === 0}><Plus size={16} aria-hidden="true" /> Jadwal baru</Btn>}>
            Pemasukan sampingan berulang
          </CardTitle>
          {recurringSide.length === 0 ? (
            <EmptyState>Belum ada jadwal berulang untuk stream sampingan.</EmptyState>
          ) : (
            <div className="space-y-2">
              {recurringSide.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-semibold leading-snug text-navy">{r.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatIDR(r.amount)} • {r.frequency === "monthly" ? "Bulanan" : r.frequency === "weekly" ? "Mingguan" : "Tahunan"} •
                      berikutnya {formatDate(r.next_date)} (masuk sebagai draft)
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
        title="Ubah pemasukan sampingan"
        onClose={() => setEditing(null)}
        onSaved={() => { reload(); void loadStreams(); }}
      />
      <RecurringEditDialog
        recurring={editingRec}
        accounts={data.accounts}
        categories={data.categories}
        sources={data.incomeSources}
        onClose={() => setEditingRec(null)}
        onSaved={reload}
      />

      <Dialog open={dialog === "stream"} onClose={() => setDialog(null)} title={editingStream ? "Ubah stream" : "Stream sampingan baru"}>
        <form onSubmit={addStream} className="space-y-4">
          <Field label="Nama stream" hint="cth. Freelance desain, Jualan online, Les privat">
            <input className={inputCls} required value={sName} onChange={(e) => setSName(e.target.value)} />
          </Field>
          <Field label="Penerima default">
            <select className={inputCls} value={sRecipient} onChange={(e) => setSRecipient(e.target.value)}>
              <option value="suami">{PERSON_LABELS.suami}</option>
              <option value="istri">{PERSON_LABELS.istri}</option>
              <option value="bersama">Bersama</option>
            </select>
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : editingStream ? "Simpan perubahan" : "Simpan stream"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "entry"} onClose={() => setDialog(null)} title="Catat pemasukan sampingan">
        <form onSubmit={addEntry} className="space-y-4">
          <Field label="Stream">
            <select className={inputCls} required value={fStream} onChange={(e) => setFStream(e.target.value)}>
              <option value="">Pilih stream…</option>
              {activeStreams.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
            </Field>
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={fAmount} onChange={(e) => setFAmount(e.target.value)} />
            </Field>
          </div>
          <Field label="Rekening tujuan">
            <select className={inputCls} value={fAccount} onChange={(e) => setFAccount(e.target.value)}>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan (opsional)">
            <input className={inputCls} value={fNote} onChange={(e) => setFNote(e.target.value)} placeholder="cth. Proyek logo kafe" />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan sebagai draft"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "correct"} onClose={() => setDialog(null)} title="Koreksi pemasukan">
        <form onSubmit={correct} className="space-y-4">
          <p className="text-sm text-slate-600">
            Koreksi membalik alokasi &amp; pemasukan ini; tercatat di audit log.
          </p>
          <Field label="Alasan koreksi">
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="cth. Nominal salah" />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Koreksi pemasukan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "recurring"} onClose={() => setDialog(null)} title="Jadwal sampingan berulang">
        <form onSubmit={addRecurring} className="space-y-4">
          <Field label="Stream">
            <select className={inputCls} required value={rStream} onChange={(e) => setRStream(e.target.value)}>
              <option value="">Pilih stream…</option>
              {activeStreams.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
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
            <Field label="Tanggal berikutnya">
              <input className={inputCls} type="date" required value={rNext} onChange={(e) => setRNext(e.target.value)} />
            </Field>
            <Field label="Rekening tujuan">
              <select className={inputCls} value={rAccount} onChange={(e) => setRAccount(e.target.value)}>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan jadwal"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
