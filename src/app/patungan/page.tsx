"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, Dialog, EditButton, EmptyState, ErrorState, Field, FormError,
  PageTitle, StatCard, inputCls,
} from "@/components/ui";
import { Plus } from "lucide-react";
import { formatDate, formatIDR, formatPct, todayJakarta } from "@/lib/format";
import { computeSplitBill, sumMoney } from "@/lib/calc";
import type { Person, SplitBill, SplitParticipant, SplitSettlement } from "@/lib/types";
import { PERSON_LABELS } from "@/lib/helpers";

interface DraftParticipant {
  key: string;
  name: string;
  pct: string;
}
interface DraftItem {
  key: string;
  name: string;
  amount: string;
  assigned: Record<string, boolean>; // participantKey -> ikut
}
interface EditParticipant {
  key: string;
  id?: string;
  name: string;
  person: string;
}
interface EditItem {
  key: string;
  id?: string;
  name: string;
  amount: string;
}
interface SettleTarget {
  bill: SplitBill;
  participant: SplitParticipant;
  remaining: number;
}

let seq = 0;
const nextKey = () => `k${++seq}`;

export default function PatunganPage() {
  const { data, loading, error, reload } = useData();
  const [dialog, setDialog] = useState<"create" | "settle" | "edit" | null>(null);
  const [editingBill, setEditingBill] = useState<SplitBill | null>(null);
  const [editingSettlement, setEditingSettlement] = useState<SplitSettlement | null>(null);
  const [sParticipant, setSParticipant] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [settleTarget, setSettleTarget] = useState<SettleTarget | null>(null);

  // Form penyelesaian
  const [sDate, setSDate] = useState(todayJakarta());
  const [sAmount, setSAmount] = useState("");
  const [sAccount, setSAccount] = useState("");
  const [sNote, setSNote] = useState("");

  // Form buat patungan
  const [title, setTitle] = useState("");
  const [bDate, setBDate] = useState(todayJakarta());
  const [taxPct, setTaxPct] = useState("0");
  const [servicePct, setServicePct] = useState("0");
  const [mode, setMode] = useState<"rata" | "persen" | "peritem">("rata");
  const [participants, setParticipants] = useState<DraftParticipant[]>([
    { key: nextKey(), name: "", pct: "" },
    { key: nextKey(), name: "", pct: "" },
  ]);
  const [payerKey, setPayerKey] = useState<string>("");
  const [items, setItems] = useState<DraftItem[]>([
    { key: nextKey(), name: "", amount: "", assigned: {} },
  ]);
  const [recordExpense, setRecordExpense] = useState(false);
  const [expenseAccount, setExpenseAccount] = useState("");
  const [expenseCategory, setExpenseCategory] = useState("");
  const [payerPerson, setPayerPerson] = useState("");

  // Form edit patungan (bagian persis per peserta/item)
  const [eTitle, setETitle] = useState("");
  const [eDate, setEDate] = useState(todayJakarta());
  const [eTax, setETax] = useState("0");
  const [eService, setEService] = useState("0");
  const [eNote, setENote] = useState("");
  const [eParticipants, setEParticipants] = useState<EditParticipant[]>([]);
  const [eItems, setEItems] = useState<EditItem[]>([]);
  const [eShares, setEShares] = useState<Record<string, string>>({});
  const [eExtras, setEExtras] = useState<Record<string, string>>({});
  const [ePayerKey, setEPayerKey] = useState("");
  const [eExpenseAccount, setEExpenseAccount] = useState("");
  const [eExpenseCategory, setEExpenseCategory] = useState("");
  const [ePayerPerson, setEPayerPerson] = useState("");

  const overview = useMemo(() => {
    if (!data) return { openCount: 0, openTotal: 0, settledCount: 0 };
    const open = data.splitBills.filter((b) => b.status === "open");
    const openTotal = sumMoney(data.splitShares, (s) =>
      open.some((b) => b.id === s.bill_id) ? s.amount : 0
    );
    return {
      openCount: open.length,
      openTotal,
      settledCount: data.splitBills.filter((b) => b.status === "settled").length,
    };
  }, [data]);

  /** Pratinjau hitungan wizard dari computeSplitBill (kunci draf = id sementara). */
  const preview = useMemo(() => {
    const named = participants.filter((p) => p.name.trim());
    const validItems = items.filter((it) => it.name.trim() && Number(it.amount) > 0);
    if (named.length === 0 || validItems.length === 0) return null;
    const assignments: Record<string, Record<string, number>> = {};
    for (const it of validItems) {
      const w: Record<string, number> = {};
      for (const p of named) {
        if (mode === "rata") w[p.key] = 1;
        else if (mode === "persen") w[p.key] = Number(p.pct) || 0;
        else if (it.assigned[p.key]) w[p.key] = 1;
      }
      assignments[it.key] = w;
    }
    return computeSplitBill({
      items: validItems.map((it) => ({ id: it.key, amount: Number(it.amount) })),
      assignments,
      taxPct: Number(taxPct) || 0,
      servicePct: Number(servicePct) || 0,
    });
  }, [participants, items, mode, taxPct, servicePct]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const partsOf = (billId: string) => data.splitParticipants.filter((p) => p.bill_id === billId);
  const itemsOf = (billId: string) => data.splitItems.filter((i) => i.bill_id === billId);
  const sharesOf = (billId: string) => data.splitShares.filter((s) => s.bill_id === billId);
  const settlementsOf = (billId: string) =>
    data.splitSettlements.filter((s) => s.bill_id === billId);
  const shareTotal = (billId: string, participantId: string) =>
    sumMoney(sharesOf(billId).filter((s) => s.participant_id === participantId), (s) => s.amount);
  const paidTotal = (billId: string, participantId: string) =>
    sumMoney(settlementsOf(billId).filter((s) => s.participant_id === participantId), (s) => s.amount);
  const billTotal = (billId: string) => sumMoney(sharesOf(billId), (s) => s.amount);
  const payerOf = (bill: SplitBill) =>
    bill.payer_participant_id
      ? partsOf(bill.id).find((p) => p.id === bill.payer_participant_id) ?? null
      : null;

  function openSettle(bill: SplitBill, participant: SplitParticipant, remaining: number, settlement?: SplitSettlement) {
    const ledger = settlement
      ? data!.transactions.find((x) => x.id === settlement.transaction_id)
      : null;
    setSettleTarget({ bill, participant, remaining });
    setEditingSettlement(settlement ?? null);
    setSParticipant(settlement?.participant_id ?? participant.id);
    setSAmount(settlement ? String(settlement.amount) : String(remaining));
    setSDate(settlement?.date ?? todayJakarta());
    setSAccount(ledger?.account_id ?? "");
    setSNote(settlement?.note ?? "");
    setFormError(null);
    setDialog("settle");
  }

  async function doSettle(e: React.FormEvent) {
    e.preventDefault();
    if (!settleTarget) return;
    setBusy(true);
    setFormError(null);
    const { error } = editingSettlement
      ? await createClient().rpc("edit_split_settlement", {
          p_settlement_id: editingSettlement.id,
          p_participant_id: sParticipant,
          p_date: sDate,
          p_amount: Number(sAmount),
          p_account_id: sAccount || null,
          p_note: sNote || null,
        })
      : await createClient().rpc("settle_split_share", {
          p_bill_id: settleTarget.bill.id,
          p_participant_id: settleTarget.participant.id,
          p_date: sDate,
          p_amount: Number(sAmount),
          p_to_account: sAccount || null,
          p_note: sNote || null,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingSettlement(null);
    setSAmount(""); setSNote(""); setSAccount("");
    reload();
  }

  function openEditBill(bill: SplitBill) {
    const parts = partsOf(bill.id);
    const billItems = itemsOf(bill.id);
    const shares = sharesOf(bill.id);
    const expenseTx = data!.transactions.find((x) => x.id === bill.expense_transaction_id);
    setEditingBill(bill);
    setETitle(bill.title);
    setEDate(bill.date);
    setETax(String(bill.tax_pct));
    setEService(String(bill.service_pct));
    setENote(bill.note ?? "");
    setEParticipants(parts.map((p) => ({
      key: p.id, id: p.id, name: p.name, person: p.person ?? "",
    })));
    setEItems(billItems.map((it) => ({
      key: it.id, id: it.id, name: it.name, amount: String(it.amount),
    })));
    const shareMap: Record<string, string> = {};
    const extrasMap: Record<string, string> = {};
    for (const sh of shares) {
      if (sh.item_id) shareMap[`${sh.participant_id}|${sh.item_id}`] = String(sh.amount);
      else extrasMap[sh.participant_id] = String((Number(extrasMap[sh.participant_id]) || 0) + sh.amount);
    }
    setEShares(shareMap);
    setEExtras(extrasMap);
    setEPayerKey(bill.payer_participant_id ?? parts[0]?.id ?? "");
    setEExpenseAccount(expenseTx?.account_id ?? "");
    setEExpenseCategory(expenseTx?.category_id ?? "");
    setEPayerPerson(bill.payer_person ?? expenseTx?.actor ?? "");
    setFormError(null);
    setDialog("edit");
  }

  async function saveEditBill(e: React.FormEvent) {
    e.preventDefault();
    if (!editingBill) return;
    const payerIndex = eParticipants.findIndex((p) => p.key === ePayerKey);
    if (payerIndex < 0) return setFormError("Pilih pembayar awal.");
    const shares: { participant_index: number; item_index: number | null; amount: number }[] = [];
    eParticipants.forEach((p, pi) => {
      eItems.forEach((it, ii) => {
        shares.push({
          participant_index: pi,
          item_index: ii,
          amount: Number(eShares[`${p.key}|${it.key}`] || 0),
        });
      });
      shares.push({
        participant_index: pi,
        item_index: null,
        amount: Number(eExtras[p.key] || 0),
      });
    });
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_split_bill", {
      p_bill_id: editingBill.id,
      p_payload: {
        title: eTitle,
        date: eDate,
        tax_pct: Number(eTax || 0),
        service_pct: Number(eService || 0),
        payer_index: payerIndex,
        payer_person: ePayerPerson || null,
        note: eNote || null,
        expense_account_id: eExpenseAccount || null,
        expense_category_id: eExpenseCategory || null,
        participants: eParticipants.map((p) => ({
          id: p.id ?? null,
          name: p.name,
          person: p.person || null,
        })),
        items: eItems.map((it) => ({
          id: it.id ?? null,
          name: it.name,
          amount: Number(it.amount || 0),
        })),
        shares,
      },
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingBill(null);
    reload();
  }

  function resetWizard() {
    setTitle("");
    setBDate(todayJakarta());
    setTaxPct("0");
    setServicePct("0");
    setMode("rata");
    setParticipants([
      { key: nextKey(), name: "", pct: "" },
      { key: nextKey(), name: "", pct: "" },
    ]);
    setPayerKey("");
    setItems([{ key: nextKey(), name: "", amount: "", assigned: {} }]);
    setRecordExpense(false);
    setExpenseAccount("");
    setExpenseCategory("");
    setPayerPerson("");
    setFormError(null);
  }

  async function createBill(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const named = participants.filter((p) => p.name.trim());
    const validItems = items.filter((it) => it.name.trim() && Number(it.amount) > 0);
    if (!title.trim()) return setFormError("Judul patungan wajib diisi.");
    if (named.length < 2) return setFormError("Isi minimal 2 peserta.");
    if (validItems.length === 0) return setFormError("Isi minimal 1 item dengan nominal.");
    if (!payerKey || !named.some((p) => p.key === payerKey))
      return setFormError("Pilih satu peserta sebagai pembayar awal.");
    if (mode === "persen") {
      const totalPct = named.reduce((s, p) => s + (Number(p.pct) || 0), 0);
      if (Math.abs(totalPct - 100) > 0.01)
        return setFormError(`Total persentase peserta harus 100% (sekarang ${totalPct}%).`);
    }
    if (mode === "peritem") {
      const unassigned = validItems.find((it) => !named.some((p) => it.assigned[p.key]));
      if (unassigned)
        return setFormError(`Item "${unassigned.name}" belum ditugaskan ke peserta mana pun.`);
    }
    if (!preview || preview.grandTotal <= 0)
      return setFormError("Total patungan masih nol — periksa item & pembagiannya.");
    if (recordExpense && !(expenseAccount || activeAccounts[0]?.id))
      return setFormError("Tidak ada rekening aktif untuk mencatat pengeluaran pembayar.");

    setBusy(true);
    const participantIndex = new Map(named.map((p, i) => [p.key, i]));
    const itemIndex = new Map(validItems.map((it, i) => [it.key, i]));
    const { error } = await createClient().rpc("create_split_bill", {
      p_household: data!.householdId,
      p_payload: {
        title: title.trim(),
        date: bDate,
        tax_pct: Number(taxPct) || 0,
        service_pct: Number(servicePct) || 0,
        payer_index: participantIndex.get(payerKey),
        payer_person: payerPerson || null,
        expense_account_id: recordExpense
          ? expenseAccount || activeAccounts[0]?.id
          : null,
        expense_category_id: recordExpense ? expenseCategory || null : null,
        participants: named.map((p) => ({ name: p.name.trim(), person: null })),
        items: validItems.map((it) => ({
          name: it.name.trim(),
          amount: Number(it.amount),
        })),
        shares: preview.shares.map((sh) => ({
          participant_index: participantIndex.get(sh.participantId),
          item_index: sh.itemId ? itemIndex.get(sh.itemId) : null,
          amount: sh.amount,
        })),
      },
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    resetWizard();
    reload();
  }
  const pctTotal = participants
    .filter((p) => p.name.trim())
    .reduce((s, p) => s + (Number(p.pct) || 0), 0);

  return (
    <div>
      <PageTitle
        title="Patungan"
        right={<Btn onClick={() => { resetWizard(); setDialog("create"); }}><Plus size={16} aria-hidden="true" /> Buat patungan</Btn>}
      />

      <div className="mb-4 grid grid-cols-3 gap-3">
        <StatCard tint="violet" label="Tagihan terbuka" value={String(overview.openCount)} />
        <StatCard tint="amber" label="Total tagihan terbuka" value={formatIDR(overview.openTotal)} />
        <StatCard tint="emerald" label="Tagihan selesai" value={String(overview.settledCount)} />
      </div>

      {data.splitBills.length === 0 ? (
        <EmptyState>Belum ada patungan.</EmptyState>
      ) : (
        <div className="space-y-3">
          {data.splitBills.map((bill) => {
            const parts = partsOf(bill.id);
            const payer = payerOf(bill);
            const total = billTotal(bill.id);
            const settlements = settlementsOf(bill.id);
            const billItems = itemsOf(bill.id);
            const owing = parts
              .filter((p) => p.id !== bill.payer_participant_id)
              .map((p) => ({ p, remaining: shareTotal(bill.id, p.id) - paidTotal(bill.id, p.id) }))
              .filter((x) => x.remaining > 0);
            return (
              <Card key={bill.id} tint={bill.status === "settled" ? "emerald" : "violet"} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold leading-snug text-navy">{bill.title}</div>
                    <div className="text-xs text-slate-500">
                      {formatDate(bill.date)} • {parts.length} peserta
                      {payer ? ` • dibayar dulu oleh ${payer.name}` : ""}
                      {bill.tax_pct > 0 ? ` • pajak ${formatPct(bill.tax_pct, 0)}` : ""}
                      {bill.service_pct > 0 ? ` • service ${formatPct(bill.service_pct, 0)}` : ""}
                    </div>
                  </div>
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={bill.status === "settled" ? "emerald" : "amber"}>
                      {bill.status === "settled" ? "Selesai" : "Open"}
                    </Badge>
                    <EditButton ariaLabel={`Ubah patungan ${bill.title}`} onClick={() => openEditBill(bill)} />
                  </span>
                </div>

                <div className="mt-2 text-sm text-slate-600">
                  Total tagihan: <b className="text-navy">{formatIDR(total)}</b>
                </div>

                <div className="mt-3 space-y-2">
                  {parts.map((p) => {
                    const share = shareTotal(bill.id, p.id);
                    const paid = paidTotal(bill.id, p.id);
                    const isPayer = p.id === bill.payer_participant_id;
                    const remaining = isPayer ? 0 : share - paid;
                    return (
                      <div key={p.id} className="anim-row flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/60 px-3 py-2 text-sm">
                        <span className="min-w-0 leading-snug text-slate-700">
                          <b className="text-navy">{p.name}</b>
                          {isPayer && <span className="text-slate-500"> (pembayar awal)</span>}
                          <br />
                          <span className="text-xs text-slate-500">
                            Bagian {formatIDR(share)}
                            {!isPayer && ` • sudah dibayar ${formatIDR(paid)} • sisa ${formatIDR(Math.max(0, remaining))}`}
                          </span>
                        </span>
                        {!isPayer && remaining > 0 && bill.status === "open" && (
                          <Btn
                            className="min-h-[34px] px-3 text-xs"
                            onClick={() => openSettle(bill, p, remaining)}
                          >
                            Catat penyelesaian
                          </Btn>
                        )}
                      </div>
                    );
                  })}
                </div>

                {owing.length > 0 && (
                  <div className="mt-3 rounded-xl bg-white/60 px-3 py-2 text-sm leading-relaxed text-slate-700">
                    {owing.map(({ p, remaining }) => (
                      <div key={p.id}>
                        <b className="text-navy">{p.name}</b> berutang{" "}
                        <b className="text-navy">{formatIDR(remaining)}</b> ke{" "}
                        {payer ? payer.name : "pembayar awal"}
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-3">
                  <Btn
                    variant="ghost"
                    className="min-h-[34px] px-2 text-xs"
                    onClick={() => setExpanded(expanded === bill.id ? null : bill.id)}
                  >
                    {expanded === bill.id ? "Sembunyikan detail" : "Lihat detail item & riwayat"}
                  </Btn>
                </div>

                {expanded === bill.id && (
                  <div className="mt-2 space-y-3">
                    <div className="anim-row rounded-xl bg-white/60 px-3 py-3">
                      <div className="mb-2 text-xs font-semibold text-navy">Item & bagian per peserta</div>
                      {billItems.length === 0 ? (
                        <p className="text-sm text-slate-500">Tidak ada item tercatat.</p>
                      ) : (
                        <div className="space-y-2">
                          {billItems.map((it) => (
                            <div key={it.id} className="text-sm">
                              <div className="flex flex-wrap justify-between gap-2">
                                <span className="leading-snug text-slate-700">{it.name}</span>
                                <span className="font-semibold text-navy">{formatIDR(it.amount)}</span>
                              </div>
                              <div className="mt-0.5 space-y-0.5 pl-3 text-xs text-slate-500">
                                {sharesOf(bill.id)
                                  .filter((s) => s.item_id === it.id)
                                  .map((s) => (
                                    <div key={s.id} className="flex flex-wrap justify-between gap-2">
                                      <span className="leading-snug">
                                        {parts.find((p) => p.id === s.participant_id)?.name ?? "Peserta"}
                                      </span>
                                      <span>{formatIDR(s.amount)}</span>
                                    </div>
                                  ))}
                              </div>
                            </div>
                          ))}
                          {sharesOf(bill.id).some((s) => s.item_id === null) && (
                            <div className="border-t border-slate-200 pt-2 text-sm">
                              <div className="flex flex-wrap justify-between gap-2">
                                <span className="text-slate-700">Pajak & service (dibagi proporsional)</span>
                                <span className="font-semibold text-navy">
                                  {formatIDR(sumMoney(sharesOf(bill.id).filter((s) => s.item_id === null), (s) => s.amount))}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="anim-row rounded-xl bg-white/60 px-3 py-3">
                      <div className="mb-2 text-xs font-semibold text-navy">Riwayat penyelesaian</div>
                      {settlements.length === 0 ? (
                        <p className="text-sm text-slate-500">Belum ada penyelesaian tercatat.</p>
                      ) : (
                        <div className="space-y-1">
                          {settlements.map((s) => (
                            <div key={s.id} className="flex flex-wrap justify-between gap-2 text-sm">
                              <span className="leading-snug text-slate-600">
                                {formatDate(s.date)} — {parts.find((p) => p.id === s.participant_id)?.name ?? "Peserta"}
                                {s.note ? ` • ${s.note}` : ""}
                              </span>
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-navy">{formatIDR(s.amount)}</span>
                                <EditButton
                                  ariaLabel="Ubah penyelesaian patungan"
                                  onClick={() => {
                                    const participant = parts.find((p) => p.id === s.participant_id);
                                    if (participant) openSettle(bill, participant, shareTotal(bill.id, participant.id), s);
                                  }}
                                />
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={dialog === "settle"} onClose={() => setDialog(null)} title={editingSettlement ? "Ubah penyelesaian patungan" : "Catat penyelesaian patungan"}>
        <form onSubmit={doSettle} className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600">
            <b>{settleTarget?.participant.name}</b> membayar bagiannya pada{" "}
            <b>{settleTarget?.bill.title}</b> — sisa{" "}
            <b>{formatIDR(settleTarget?.remaining ?? 0)}</b>.
          </p>
          {editingSettlement && settleTarget && (
            <Field label="Peserta">
              <select className={inputCls} required value={sParticipant} onChange={(e) => setSParticipant(e.target.value)}>
                {partsOf(settleTarget.bill.id)
                  .filter((p) => p.id !== settleTarget.bill.payer_participant_id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
              </select>
            </Field>
          )}
          <Field label="Tanggal">
            <input className={inputCls} type="date" required value={sDate} onChange={(e) => setSDate(e.target.value)} />
          </Field>
          <Field label="Nominal (Rp)">
            <input className={inputCls} type="number" min={1} required value={sAmount} onChange={(e) => setSAmount(e.target.value)} />
          </Field>
          <Field label="Masuk ke rekening (opsional)" hint="Diisi bila uangnya benar-benar masuk ke rekening Anda.">
            <select className={inputCls} value={sAccount} onChange={(e) => setSAccount(e.target.value)}>
              <option value="">— Tidak dicatat ke rekening —</option>
              {data.accounts.filter((a) => a.currency === "IDR").map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan (opsional)">
            <input className={inputCls} value={sNote} onChange={(e) => setSNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : editingSettlement ? "Simpan perubahan" : "Catat penyelesaian"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "edit"} onClose={() => setDialog(null)} title="Ubah patungan" wide>
        <form onSubmit={saveEditBill} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Judul">
              <input className={inputCls} required value={eTitle} onChange={(e) => setETitle(e.target.value)} />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={eDate} onChange={(e) => setEDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pajak (%)">
              <input className={inputCls} type="number" step="0.01" min={0} max={100} value={eTax} onChange={(e) => setETax(e.target.value)} />
            </Field>
            <Field label="Service (%)">
              <input className={inputCls} type="number" step="0.01" min={0} max={100} value={eService} onChange={(e) => setEService(e.target.value)} />
            </Field>
          </div>
          <div>
            <div className="mb-1 text-sm font-semibold text-navy">Peserta & pembayar awal</div>
            <div className="space-y-2">
              {eParticipants.map((p) => (
                <div key={p.key} className="anim-row flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1 text-xs font-semibold text-slate-600">
                    <input type="radio" name="edit-payer" checked={ePayerKey === p.key} onChange={() => setEPayerKey(p.key)} />
                    Pembayar
                  </label>
                  <input
                    className={`${inputCls} min-w-[120px] flex-1`}
                    required
                    value={p.name}
                    onChange={(e) => setEParticipants(eParticipants.map((x) => x.key === p.key ? { ...x, name: e.target.value } : x))}
                    aria-label="Nama peserta"
                  />
                  <select
                    className={`${inputCls} w-32`}
                    value={p.person}
                    onChange={(e) => setEParticipants(eParticipants.map((x) => x.key === p.key ? { ...x, person: e.target.value } : x))}
                    aria-label={`Orang ${p.name}`}
                  >
                    <option value="">—</option>
                    <option value="suami">{PERSON_LABELS.suami}</option>
                    <option value="istri">{PERSON_LABELS.istri}</option>
                    <option value="bersama">Bersama</option>
                  </select>
                  <Btn
                    type="button"
                    variant="ghost"
                    className="min-h-[34px] px-2 text-xs"
                    disabled={eParticipants.length <= 2}
                    onClick={() => setEParticipants(eParticipants.filter((x) => x.key !== p.key))}
                  >
                    Hapus
                  </Btn>
                </div>
              ))}
            </div>
            <Btn
              type="button"
              variant="secondary"
              className="mt-2 min-h-[34px] px-3 text-xs"
              onClick={() => setEParticipants([...eParticipants, { key: nextKey(), name: "", person: "" }])}
            >
              <Plus size={14} aria-hidden="true" /> Tambah peserta
            </Btn>
          </div>
          <div>
            <div className="mb-1 text-sm font-semibold text-navy">Item & bagian per peserta</div>
            <div className="space-y-3">
              {eItems.map((it) => (
                <div key={it.key} className="anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={`${inputCls} min-w-[120px] flex-1`}
                      required
                      value={it.name}
                      onChange={(e) => setEItems(eItems.map((x) => x.key === it.key ? { ...x, name: e.target.value } : x))}
                      aria-label="Nama item"
                    />
                    <input
                      className={`${inputCls} w-36`}
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={it.amount}
                      onChange={(e) => setEItems(eItems.map((x) => x.key === it.key ? { ...x, amount: e.target.value } : x))}
                      aria-label={`Nominal ${it.name}`}
                    />
                    <Btn
                      type="button"
                      variant="ghost"
                      className="min-h-[34px] px-2 text-xs"
                      disabled={eItems.length <= 1}
                      onClick={() => setEItems(eItems.filter((x) => x.key !== it.key))}
                    >
                      Hapus
                    </Btn>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {eParticipants.map((p) => (
                      <Field key={p.key} label={`Bagian ${p.name || "peserta"}`}>
                        <input
                          className={inputCls}
                          type="number"
                          min={0}
                          step="any"
                          value={eShares[`${p.key}|${it.key}`] ?? ""}
                          onChange={(e) => setEShares({ ...eShares, [`${p.key}|${it.key}`]: e.target.value })}
                        />
                      </Field>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <Btn
              type="button"
              variant="secondary"
              className="mt-2 min-h-[34px] px-3 text-xs"
              onClick={() => setEItems([...eItems, { key: nextKey(), name: "", amount: "" }])}
            >
              <Plus size={14} aria-hidden="true" /> Tambah item
            </Btn>
          </div>
          <div>
            <div className="mb-1 text-sm font-semibold text-navy">Bagian pajak & service</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {eParticipants.map((p) => (
                <Field key={p.key} label={p.name || "Peserta"}>
                  <input
                    className={inputCls}
                    type="number"
                    min={0}
                    step="any"
                    value={eExtras[p.key] ?? ""}
                    onChange={(e) => setEExtras({ ...eExtras, [p.key]: e.target.value })}
                  />
                </Field>
              ))}
            </div>
          </div>
          <div className="anim-row rounded-xl bg-white/70 px-3 py-2 text-sm text-slate-600">
            Total item <b className="text-navy">{formatIDR(sumMoney(eItems, (it) => Number(it.amount) || 0))}</b>
            {" "}• total bagian <b className="text-navy">{formatIDR(
              Object.values(eShares).reduce((sum, v) => sum + (Number(v) || 0), 0) +
              Object.values(eExtras).reduce((sum, v) => sum + (Number(v) || 0), 0)
            )}</b>
          </div>
          <Field label="Pengeluaran pembayar dari rekening">
            <select className={inputCls} value={eExpenseAccount} onChange={(e) => setEExpenseAccount(e.target.value)}>
              <option value="">— Tidak dicatat ke rekening —</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          {eExpenseAccount && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Pos anggaran">
                <select className={inputCls} value={eExpenseCategory} onChange={(e) => setEExpenseCategory(e.target.value)}>
                  <option value="">Tanpa pos</option>
                  {data.categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Pembayar">
                <select className={inputCls} value={ePayerPerson} onChange={(e) => setEPayerPerson(e.target.value as Person | "")}>
                  <option value="">—</option>
                  <option value="suami">{PERSON_LABELS.suami}</option>
                  <option value="istri">{PERSON_LABELS.istri}</option>
                  <option value="bersama">Bersama</option>
                </select>
              </Field>
            </div>
          )}
          <Field label="Catatan">
            <input className={inputCls} value={eNote} onChange={(e) => setENote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "create"} onClose={() => setDialog(null)} title="Buat patungan" wide>
        <form onSubmit={createBill} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Judul">
              <input className={inputCls} required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="cth. Makan malam di Warung X" />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={bDate} onChange={(e) => setBDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pajak (%)">
              <input className={inputCls} type="number" step="0.01" min={0} max={100} value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
            </Field>
            <Field label="Service (%)">
              <input className={inputCls} type="number" step="0.01" min={0} max={100} value={servicePct} onChange={(e) => setServicePct(e.target.value)} />
            </Field>
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-navy">Peserta & pembayar awal</div>
            <div className="space-y-2">
              {participants.map((p, idx) => (
                <div key={p.key} className="anim-row flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1 text-xs font-medium text-slate-600">
                    <input
                      type="radio"
                      name="payer"
                      checked={payerKey === p.key}
                      onChange={() => setPayerKey(p.key)}
                    />
                    Pembayar
                  </label>
                  <input
                    className={`${inputCls} min-w-[120px] flex-1`}
                    value={p.name}
                    onChange={(e) =>
                      setParticipants(participants.map((x) => (x.key === p.key ? { ...x, name: e.target.value } : x)))
                    }
                    placeholder={`Peserta ${idx + 1}`}
                  />
                  {mode === "persen" && (
                    <input
                      className={`${inputCls} w-24`}
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      value={p.pct}
                      onChange={(e) =>
                        setParticipants(participants.map((x) => (x.key === p.key ? { ...x, pct: e.target.value } : x)))
                      }
                      placeholder="%"
                      aria-label={`Persentase ${p.name || `peserta ${idx + 1}`}`}
                    />
                  )}
                  <Btn
                    type="button"
                    variant="ghost"
                    className="min-h-[34px] px-2 text-xs"
                    disabled={participants.length <= 2}
                    onClick={() => setParticipants(participants.filter((x) => x.key !== p.key))}
                  >
                    Hapus
                  </Btn>
                </div>
              ))}
            </div>
            {mode === "persen" && (
              <p className="mt-1 text-xs text-slate-500">Total persentase: {pctTotal}% (harus 100%)</p>
            )}
            <Btn
              type="button"
              variant="secondary"
              className="mt-2 min-h-[34px] px-3 text-xs"
              onClick={() => setParticipants([...participants, { key: nextKey(), name: "", pct: "" }])}
            >
              <Plus size={14} aria-hidden="true" /> Tambah peserta
            </Btn>
          </div>

          <Field label="Mode pembagian">
            <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="rata">Bagi rata semua</option>
              <option value="persen">Persentase per peserta</option>
              <option value="peritem">Per item (pilih peserta per item)</option>
            </select>
          </Field>

          <div>
            <div className="mb-1 text-sm font-medium text-navy">Item tagihan</div>
            <div className="space-y-3">
              {items.map((it, idx) => (
                <div key={it.key} className="anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={`${inputCls} min-w-[120px] flex-1`}
                      value={it.name}
                      onChange={(e) =>
                        setItems(items.map((x) => (x.key === it.key ? { ...x, name: e.target.value } : x)))
                      }
                      placeholder={`Item ${idx + 1} — cth. Nasi goreng`}
                    />
                    <input
                      className={`${inputCls} w-36`}
                      type="number"
                      min={0}
                      value={it.amount}
                      onChange={(e) =>
                        setItems(items.map((x) => (x.key === it.key ? { ...x, amount: e.target.value } : x)))
                      }
                      placeholder="Nominal"
                      aria-label={`Nominal item ${idx + 1}`}
                    />
                    <Btn
                      type="button"
                      variant="ghost"
                      className="min-h-[34px] px-2 text-xs"
                      disabled={items.length <= 1}
                      onClick={() => setItems(items.filter((x) => x.key !== it.key))}
                    >
                      Hapus
                    </Btn>
                  </div>
                  {mode === "peritem" && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {participants.filter((p) => p.name.trim()).length === 0 && (
                        <span className="text-xs text-slate-500">Isi nama peserta dulu untuk memilih pembagian item ini.</span>
                      )}
                      {participants
                        .filter((p) => p.name.trim())
                        .map((p) => (
                          <label key={p.key} className="flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={!!it.assigned[p.key]}
                              onChange={(e) =>
                                setItems(
                                  items.map((x) =>
                                    x.key === it.key
                                      ? { ...x, assigned: { ...x.assigned, [p.key]: e.target.checked } }
                                      : x
                                  )
                                )
                              }
                            />
                            <span className="leading-snug">{p.name}</span>
                          </label>
                        ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <Btn
              type="button"
              variant="secondary"
              className="mt-2 min-h-[34px] px-3 text-xs"
              onClick={() => setItems([...items, { key: nextKey(), name: "", amount: "", assigned: {} }])}
            >
              <Plus size={14} aria-hidden="true" /> Tambah item
            </Btn>
          </div>

          {preview && preview.grandTotal > 0 && (
            <div className="anim-row rounded-xl bg-white/70 px-3 py-3 text-sm">
              <div className="mb-1 font-semibold text-navy">Pratinjau pembagian</div>
              <div className="space-y-0.5 text-slate-600">
                <div className="flex justify-between gap-2"><span>Subtotal</span><span>{formatIDR(preview.subtotal)}</span></div>
                {preview.taxAmount > 0 && (
                  <div className="flex justify-between gap-2"><span>Pajak</span><span>{formatIDR(preview.taxAmount)}</span></div>
                )}
                {preview.serviceAmount > 0 && (
                  <div className="flex justify-between gap-2"><span>Service</span><span>{formatIDR(preview.serviceAmount)}</span></div>
                )}
                <div className="flex justify-between gap-2 font-semibold text-navy">
                  <span>Total</span><span>{formatIDR(preview.grandTotal)}</span>
                </div>
              </div>
              <div className="mt-2 space-y-0.5 border-t border-slate-200 pt-2">
                {preview.perParticipant.map((pp) => (
                  <div key={pp.participantId} className="flex flex-wrap justify-between gap-2">
                    <span className="leading-snug text-slate-700">
                      {participants.find((p) => p.key === pp.participantId)?.name ?? "Peserta"}
                    </span>
                    <span className="font-semibold text-navy">{formatIDR(pp.total)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <label className="flex items-start gap-2 text-sm font-medium text-navy">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={recordExpense}
              onChange={(e) => setRecordExpense(e.target.checked)}
            />
            <span className="leading-snug">Catat juga sebagai pengeluaran pembayar</span>
          </label>
          {recordExpense && (
            <>
              <Field label="Dari rekening pembayar">
                <select className={inputCls} value={expenseAccount} onChange={(e) => setExpenseAccount(e.target.value)}>
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Pos anggaran">
                  <select className={inputCls} value={expenseCategory} onChange={(e) => setExpenseCategory(e.target.value)}>
                    <option value="">Tanpa pos</option>
                    {data.categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Pembayar">
                  <select className={inputCls} value={payerPerson} onChange={(e) => setPayerPerson(e.target.value)}>
                    <option value="">—</option>
                    <option value="suami">{PERSON_LABELS.suami}</option>
                    <option value="istri">{PERSON_LABELS.istri}</option>
                    <option value="bersama">Bersama</option>
                  </select>
                </Field>
              </div>
            </>
          )}

          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan patungan"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
