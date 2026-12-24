"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, Dialog, EditButton, EmptyState, ErrorState, Field, FormError,
  PageTitle, ProgressBar, SectionTabs, StatCard, inputCls,
} from "@/components/ui";
import { Plus } from "lucide-react";
import { formatDate, formatIDR, formatPct, todayJakarta } from "@/lib/format";
import { DEBT_TYPE_LABELS, INTEREST_METHOD_LABELS } from "@/lib/helpers";
import {
  amortizationSchedule, defaultInterestMethod, simulatePayoff, sumMoney,
  type InterestMethod,
} from "@/lib/calc";
import type { DebtOverview, DebtPayment, ReceivableOverview, ReceivablePayment } from "@/lib/types";

export default function UtangPage() {
  const { data, loading, error, reload } = useData();
  const [tab, setTab] = useState("utang");
  const [dialog, setDialog] = useState<"add" | "pay" | "simulate" | "lend" | "receive" | null>(null);
  const [target, setTarget] = useState<DebtOverview | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [creditor, setCreditor] = useState("");
  const [dtype, setDtype] = useState("bank");
  const [method, setMethod] = useState<InterestMethod>("anuitas");
  const [initial, setInitial] = useState("");
  const [rate, setRate] = useState("0");
  const [tenor, setTenor] = useState("");
  const [monthly, setMonthly] = useState("");
  const [dueDay, setDueDay] = useState("");
  const [startDate, setStartDate] = useState(todayJakarta());
  const [payAccount, setPayAccount] = useState("");
  const [debtNote, setDebtNote] = useState("");
  const [editingDebt, setEditingDebt] = useState<DebtOverview | null>(null);
  const [editingDebtPayment, setEditingDebtPayment] = useState<DebtPayment | null>(null);
  const [payDebtId, setPayDebtId] = useState("");
  const [payNote, setPayNote] = useState("");

  const [pDate, setPDate] = useState(todayJakarta());
  const [pPrincipal, setPPrincipal] = useState("");
  const [pInterest, setPInterest] = useState("0");
  const [pAccount, setPAccount] = useState("");

  const [extra, setExtra] = useState("");

  // --- Piutang ---
  const [rTarget, setRTarget] = useState<ReceivableOverview | null>(null);
  const [rExpanded, setRExpanded] = useState<string | null>(null);
  const [borrower, setBorrower] = useState("");
  const [rAmount, setRAmount] = useState("");
  const [rDate, setRDate] = useState(todayJakarta());
  const [rDue, setRDue] = useState("");
  const [rFrom, setRFrom] = useState("");
  const [rNote, setRNote] = useState("");
  const [rcDate, setRcDate] = useState(todayJakarta());
  const [rcAmount, setRcAmount] = useState("");
  const [rcAccount, setRcAccount] = useState("");
  const [rcNote, setRcNote] = useState("");
  const [editingReceivable, setEditingReceivable] = useState<ReceivableOverview | null>(null);
  const [editingReceivablePayment, setEditingReceivablePayment] = useState<ReceivablePayment | null>(null);
  const [rcReceivableId, setRcReceivableId] = useState("");

  const totals = useMemo(() => {
    if (!data) return { outstanding: 0, monthlyTotal: 0, interestPaid: 0 };
    const active = data.debts.filter((d) => d.status === "active");
    return {
      outstanding: sumMoney(active, (d) => d.outstanding),
      monthlyTotal: sumMoney(active, (d) => d.monthly_payment ?? 0),
      interestPaid: sumMoney(data.debts, (d) => d.paid_interest),
    };
  }, [data]);

  const rTotals = useMemo(() => {
    if (!data) return { outstanding: 0, borrowers: 0, received: 0 };
    const active = data.receivables.filter((r) => r.status === "active");
    return {
      outstanding: sumMoney(active, (r) => r.outstanding),
      borrowers: new Set(active.map((r) => r.borrower_name.trim().toLowerCase())).size,
      received: sumMoney(data.receivables, (r) => r.received),
    };
  }, [data]);

  /** Jadwal estimasi dari SISA utang & sisa tenor menurut metode bunga utang. */
  const scheduleFor = (d: DebtOverview) => {
    if (d.outstanding <= 0) return [];
    const paidCount = data ? data.debtPayments.filter((p) => p.debt_id === d.id).length : 0;
    const remaining = d.tenor_months
      ? Math.max(1, d.tenor_months - paidCount)
      : d.monthly_payment && d.monthly_payment > 0
        ? Math.ceil(d.outstanding / d.monthly_payment)
        : 0;
    if (remaining <= 0) return [];
    return amortizationSchedule(d.outstanding, d.interest_rate, remaining, d.interest_method);
  };

  const simulation = useMemo(() => {
    if (!target || target.outstanding <= 0) return null;
    const schedule = scheduleFor(target);
    const baseMonthly = target.monthly_payment ?? schedule[0]?.payment ?? 0;
    if (baseMonthly <= 0) return null;
    const extraAmt = Number(extra) || 0;
    const base = simulatePayoff(target.outstanding, target.interest_rate, baseMonthly, 0, target.interest_method);
    const withExtra = simulatePayoff(target.outstanding, target.interest_rate, baseMonthly, extraAmt, target.interest_method);
    if (!Number.isFinite(base.months)) return null;
    return { base, withExtra, baseMonthly };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, extra, data]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const paymentsFor = (debtId: string) => data.debtPayments.filter((p) => p.debt_id === debtId);
  const rPaymentsFor = (recvId: string) => data.receivablePayments.filter((p) => p.receivable_id === recvId);
  const accountName = (id: string | null | undefined) =>
    data.accounts.find((a) => a.id === id)?.name ?? "—";
  const isOverdue = (r: ReceivableOverview) =>
    r.status === "active" && r.outstanding > 0 && !!r.due_date && r.due_date < todayJakarta();

  function waLink(r: ReceivableOverview) {
    const lines = [
      "Struk Talangan — Cashflow",
      `Nama: ${r.borrower_name}`,
      `Nominal awal: ${formatIDR(r.amount)}`,
      `Sudah dibayar: ${formatIDR(r.received)}`,
      `Sisa: ${formatIDR(r.outstanding)}`,
      r.due_date ? `Jatuh tempo: ${formatDate(r.due_date)}` : null,
      r.note ? `Catatan: ${r.note}` : null,
    ].filter(Boolean);
    return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
  }

  function openDebt(d?: DebtOverview) {
    setEditingDebt(d ?? null);
    setCreditor(d?.creditor ?? "");
    setDtype(d?.debt_type ?? "bank");
    setMethod(d?.interest_method ?? "anuitas");
    setInitial(d ? String(d.initial_amount) : "");
    setRate(d ? String(d.interest_rate) : "0");
    setTenor(d?.tenor_months != null ? String(d.tenor_months) : "");
    setMonthly(d?.monthly_payment != null ? String(d.monthly_payment) : "");
    setDueDay(d?.due_day != null ? String(d.due_day) : "");
    setStartDate(d?.start_date ?? todayJakarta());
    setPayAccount(d?.payment_account_id ?? "");
    setDebtNote(d?.note ?? "");
    setFormError(null);
    setDialog("add");
  }

  async function addDebt(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = editingDebt
      ? await createClient().rpc("edit_debt", {
          p_debt_id: editingDebt.id,
          p_creditor: creditor,
          p_debt_type: dtype,
          p_initial_amount: Number(initial),
          p_interest_rate: Number(rate || 0),
          p_interest_method: method,
          p_tenor_months: tenor ? Number(tenor) : null,
          p_monthly_payment: monthly ? Number(monthly) : null,
          p_due_day: dueDay ? Number(dueDay) : null,
          p_start_date: startDate || null,
          p_payment_account_id: payAccount || null,
          p_note: debtNote || null,
        })
      : await createClient().from("debts").insert({
          household_id: data!.householdId,
          creditor,
          debt_type: dtype,
          interest_method: method,
          initial_amount: Number(initial),
          interest_rate: Number(rate || 0),
          tenor_months: tenor ? Number(tenor) : null,
          monthly_payment: monthly ? Number(monthly) : null,
          due_day: dueDay ? Number(dueDay) : null,
          start_date: startDate || null,
          payment_account_id: payAccount || null,
          note: debtNote || null,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingDebt(null);
    setCreditor(""); setInitial(""); setTenor(""); setMonthly(""); setDueDay("");
    reload();
  }

  function openDebtPayment(d: DebtOverview, payment?: DebtPayment) {
    const ledger = payment
      ? data!.transactions.find((x) => x.id === payment.transaction_id)
      : null;
    setTarget(d);
    setEditingDebtPayment(payment ?? null);
    setPayDebtId(payment?.debt_id ?? d.id);
    setPDate(payment?.date ?? todayJakarta());
    setPPrincipal(payment ? String(payment.principal_amount) : d.monthly_payment ? String(d.monthly_payment) : "");
    setPInterest(payment ? String(payment.interest_amount) : "0");
    setPAccount(ledger?.account_id ?? d.payment_account_id ?? activeAccounts[0]?.id ?? "");
    setPayNote(payment?.note ?? "");
    setFormError(null);
    setDialog("pay");
  }

  async function doPay(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = editingDebtPayment
      ? await createClient().rpc("edit_debt_payment", {
          p_payment_id: editingDebtPayment.id,
          p_debt_id: payDebtId || target.id,
          p_date: pDate,
          p_principal: Number(pPrincipal || 0),
          p_interest: Number(pInterest || 0),
          p_account_id: pAccount,
          p_note: payNote || null,
        })
      : await createClient().rpc("pay_debt", {
          p_debt_id: target.id,
          p_date: pDate,
          p_principal: Number(pPrincipal || 0),
          p_interest: Number(pInterest || 0),
          p_account_id: pAccount || target.payment_account_id || activeAccounts[0]?.id,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingDebtPayment(null);
    setPPrincipal(""); setPInterest("0"); setPayNote("");
    reload();
  }

  function openReceivable(r?: ReceivableOverview) {
    setEditingReceivable(r ?? null);
    setBorrower(r?.borrower_name ?? "");
    setRAmount(r ? String(r.amount) : "");
    setRDate(r?.date ?? todayJakarta());
    setRDue(r?.due_date ?? "");
    setRFrom(r?.from_account_id ?? "");
    setRNote(r?.note ?? "");
    setFormError(null);
    setDialog("lend");
  }

  async function lendMoney(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = editingReceivable
      ? await createClient().rpc("edit_receivable", {
          p_receivable_id: editingReceivable.id,
          p_borrower_name: borrower,
          p_amount: Number(rAmount),
          p_date: rDate,
          p_due_date: rDue || null,
          p_from_account_id: rFrom,
          p_note: rNote || null,
        })
      : await createClient().rpc("lend_money", {
          p_borrower: borrower,
          p_amount: Number(rAmount),
          p_date: rDate,
          p_due_date: rDue || null,
          p_from_account: rFrom || activeAccounts[0]?.id,
          p_note: rNote || null,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingReceivable(null);
    setBorrower(""); setRAmount(""); setRDue(""); setRNote("");
    reload();
  }

  function openReceivablePayment(r: ReceivableOverview, payment?: ReceivablePayment) {
    const ledger = payment
      ? data!.transactions.find((x) => x.id === payment.transaction_id)
      : null;
    setRTarget(r);
    setEditingReceivablePayment(payment ?? null);
    setRcReceivableId(payment?.receivable_id ?? r.id);
    setRcDate(payment?.date ?? todayJakarta());
    setRcAmount(payment ? String(payment.amount) : String(r.outstanding));
    setRcAccount(ledger?.account_id ?? r.from_account_id);
    setRcNote(payment?.note ?? "");
    setFormError(null);
    setDialog("receive");
  }

  async function receivePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!rTarget) return;
    setBusy(true);
    setFormError(null);
    const { error } = editingReceivablePayment
      ? await createClient().rpc("edit_receivable_payment", {
          p_payment_id: editingReceivablePayment.id,
          p_receivable_id: rcReceivableId || rTarget.id,
          p_date: rcDate,
          p_amount: Number(rcAmount),
          p_account_id: rcAccount,
          p_note: rcNote || null,
        })
      : await createClient().rpc("receive_receivable_payment", {
          p_receivable_id: rTarget.id,
          p_date: rcDate,
          p_amount: Number(rcAmount),
          p_to_account: rcAccount || rTarget.from_account_id,
          p_note: rcNote || null,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingReceivablePayment(null);
    setRcAmount(""); setRcNote("");
    reload();
  }

  return (
    <div>
      <PageTitle
        title="Utang & Piutang"
        right={
          tab === "utang" ? (
            <Btn onClick={() => openDebt()}><Plus size={16} aria-hidden="true" /> Catat utang</Btn>
          ) : (
            <Btn onClick={() => openReceivable()}><Plus size={16} aria-hidden="true" /> Pinjamkan / talangan</Btn>
          )
        }
      />

      <SectionTabs
        tabs={[
          { id: "utang", label: "Utang" },
          { id: "piutang", label: "Piutang" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "utang" && (
        <>
      <div className="mb-4 grid grid-cols-3 gap-3">
        <StatCard tint="rose" label="Total sisa utang" value={formatIDR(totals.outstanding)} />
        <StatCard tint="amber" label="Cicilan per bulan" value={formatIDR(totals.monthlyTotal)} />
        <StatCard tint="slate" label="Total bunga terbayar" value={formatIDR(totals.interestPaid)} />
      </div>

      {data.debts.length === 0 ? (
        <EmptyState>Belum ada utang tercatat.</EmptyState>
      ) : (
        <div className="space-y-3">
          {data.debts.map((d) => {
            const pctPaid = d.initial_amount > 0 ? (d.paid_principal / d.initial_amount) * 100 : 0;
            const payments = paymentsFor(d.id);
            return (
              <Card key={d.id} tint={d.status === "paid_off" ? "emerald" : "rose"} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-semibold leading-snug text-navy">{d.creditor}</div>
                    <div className="text-xs text-slate-500">
                      {DEBT_TYPE_LABELS[d.debt_type]} • bunga {d.interest_rate}%/thn
                      {` • ${INTEREST_METHOD_LABELS[d.interest_method] ?? d.interest_method}`}
                      {d.due_day ? ` • jatuh tempo tgl ${d.due_day}` : ""}
                      {d.tenor_months ? ` • tenor ${d.tenor_months} bulan` : ""}
                    </div>
                  </div>
                  <Badge tone={d.status === "paid_off" ? "emerald" : "amber"}>
                    {d.status === "paid_off" ? "Lunas" : "Aktif"}
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">Nilai awal</div>
                    <div className="font-semibold text-navy">{formatIDR(d.initial_amount)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Sudah dibayar (pokok)</div>
                    <div className="font-semibold text-navy">{formatIDR(d.paid_principal)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Sisa utang</div>
                    <div className="font-bold text-navy">{formatIDR(d.outstanding)}</div>
                  </div>
                </div>
                <div className="mt-3">
                  <ProgressBar pct={pctPaid} tone={d.status === "paid_off" ? "#059669" : "#e11d48"} />
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {formatPct(pctPaid)} pokok terbayar
                  {d.monthly_payment ? ` • cicilan ${formatIDR(d.monthly_payment)}/bulan` : ""}
                  {d.paid_interest > 0 ? ` • bunga terbayar ${formatIDR(d.paid_interest)}` : ""}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <EditButton ariaLabel={`Ubah utang ${d.creditor}`} onClick={() => openDebt(d)} />
                  {d.status === "active" && (
                    <>
                      <Btn
                        className="min-h-[34px] px-3 text-xs"
                        onClick={() => openDebtPayment(d)}
                      >
                        Bayar cicilan
                      </Btn>
                      <Btn
                        variant="secondary"
                        className="min-h-[34px] px-3 text-xs"
                        onClick={() => { setTarget(d); setExtra(""); setDialog("simulate"); }}
                      >
                        Simulasi pelunasan lebih awal
                      </Btn>
                    </>
                  )}
                  <Btn
                    variant="ghost"
                    className="min-h-[34px] px-2 text-xs"
                    onClick={() => setExpanded(expanded === d.id ? null : d.id)}
                  >
                    {expanded === d.id ? "Sembunyikan riwayat" : `Riwayat (${payments.length})`}
                  </Btn>
                </div>
                {expanded === d.id && (
                  <div className="mt-3 space-y-2">
                    {d.status === "active" && scheduleFor(d).length > 0 && (
                      <div className="anim-row rounded-xl bg-white/60 px-3 py-3">
                        <div className="mb-2 text-xs font-semibold text-navy">
                          Jadwal angsuran estimasi — {INTEREST_METHOD_LABELS[d.interest_method]} (dari sisa utang &amp; sisa tenor)
                        </div>
                        <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                          {scheduleFor(d).slice(0, 36).map((r) => (
                            <div key={r.period} className="flex flex-wrap justify-between gap-2 text-xs text-slate-600">
                              <span>Ke-{r.period}</span>
                              <span>
                                Pokok {formatIDR(r.principal)} • Bunga {formatIDR(r.interest)} • Sisa {formatIDR(r.balance)}
                              </span>
                            </div>
                          ))}
                          {scheduleFor(d).length > 36 && (
                            <div className="text-xs font-medium text-slate-500">… {scheduleFor(d).length - 36} baris berikutnya</div>
                          )}
                        </div>
                        <p className="mt-2 text-xs font-medium leading-snug text-slate-500">
                          Estimasi dari rumus metode — angka pasti mengikuti kreditur.
                        </p>
                      </div>
                    )}
                    {payments.length === 0 ? (
                      <p className="text-sm text-slate-500">Belum ada pembayaran.</p>
                    ) : (
                      payments.map((p) => (
                        <div key={p.id} className="flex flex-wrap justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2 text-sm">
                          <span className="text-slate-600">{formatDate(p.date)}</span>
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-navy">
                              Pokok {formatIDR(p.principal_amount)} • Bunga {formatIDR(p.interest_amount)}
                              {p.note ? ` • ${p.note}` : ""}
                            </span>
                            <EditButton ariaLabel={`Ubah pembayaran ${d.creditor}`} onClick={() => openDebtPayment(d, p)} />
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
        </>
      )}

      {tab === "piutang" && (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            <StatCard tint="emerald" label="Total piutang aktif" value={formatIDR(rTotals.outstanding)} />
            <StatCard tint="blue" label="Peminjam aktif" value={String(rTotals.borrowers)} />
            <StatCard tint="slate" label="Total sudah kembali" value={formatIDR(rTotals.received)} />
          </div>

          {data.receivables.length === 0 ? (
            <EmptyState>Belum ada piutang tercatat.</EmptyState>
          ) : (
            <div className="space-y-3">
              {data.receivables.map((r) => {
                const pctReceived = r.amount > 0 ? (r.received / r.amount) * 100 : 0;
                const payments = rPaymentsFor(r.id);
                const overdue = isOverdue(r);
                return (
                  <Card key={r.id} tint={r.status === "paid_off" ? "emerald" : overdue ? "rose" : "blue"} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold leading-snug text-navy">{r.borrower_name}</div>
                        <div className="text-xs text-slate-500">
                          Dipinjamkan {formatDate(r.date)} • dari {accountName(r.from_account_id)}
                          {r.due_date ? ` • jatuh tempo ${formatDate(r.due_date)}` : ""}
                          {r.note ? ` • ${r.note}` : ""}
                        </div>
                      </div>
                      <Badge tone={r.status === "paid_off" ? "emerald" : overdue ? "rose" : "amber"}>
                        {r.status === "paid_off" ? "Lunas" : overdue ? "Jatuh tempo" : "Aktif"}
                      </Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                      <div>
                        <div className="text-xs text-slate-500">Nominal awal</div>
                        <div className="font-semibold text-navy">{formatIDR(r.amount)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Sudah kembali</div>
                        <div className="font-semibold text-navy">{formatIDR(r.received)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Sisa piutang</div>
                        <div className="font-bold text-navy">{formatIDR(r.outstanding)}</div>
                      </div>
                    </div>
                    <div className="mt-3">
                      <ProgressBar pct={pctReceived} tone={r.status === "paid_off" ? "#059669" : "#2563eb"} />
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{formatPct(pctReceived)} sudah kembali</div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <EditButton ariaLabel={`Ubah piutang ${r.borrower_name}`} onClick={() => openReceivable(r)} />
                      {r.status === "active" && (
                        <>
                          <Btn
                            className="min-h-[34px] px-3 text-xs"
                            onClick={() => openReceivablePayment(r)}
                          >
                            Terima pembayaran
                          </Btn>
                          <Btn
                            variant="wa"
                            className="min-h-[34px] px-3 text-xs"
                            onClick={() => window.open(waLink(r), "_blank", "noopener")}
                          >
                            Kirim struk via WhatsApp
                          </Btn>
                        </>
                      )}
                      <Btn
                        variant="ghost"
                        className="min-h-[34px] px-2 text-xs"
                        onClick={() => setRExpanded(rExpanded === r.id ? null : r.id)}
                      >
                        {rExpanded === r.id ? "Sembunyikan riwayat" : `Riwayat (${payments.length})`}
                      </Btn>
                    </div>
                    {rExpanded === r.id && (
                      <div className="mt-3 space-y-2">
                        {payments.length === 0 ? (
                          <p className="text-sm text-slate-500">Belum ada pembayaran diterima.</p>
                        ) : (
                          payments.map((p) => (
                            <div key={p.id} className="anim-row flex flex-wrap justify-between gap-2 rounded-xl bg-white/60 px-3 py-2 text-sm">
                              <span className="text-slate-600">
                                {formatDate(p.date)}
                                {p.note ? ` • ${p.note}` : ""}
                              </span>
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-navy">{formatIDR(p.amount)}</span>
                                <EditButton ariaLabel={`Ubah pembayaran piutang ${r.borrower_name}`} onClick={() => openReceivablePayment(r, p)} />
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Dialog open={dialog === "add"} onClose={() => setDialog(null)} title={editingDebt ? "Ubah utang" : "Catat utang baru"}>
        <form onSubmit={addDebt} className="space-y-4">
          <Field label="Kreditur / pemberi pinjaman">
            <input className={inputCls} required value={creditor} onChange={(e) => setCreditor(e.target.value)} placeholder="cth. Bank X / Leasing Y / Keluarga" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Jenis utang">
              <select
                className={inputCls}
                value={dtype}
                onChange={(e) => {
                  setDtype(e.target.value);
                  setMethod(defaultInterestMethod(e.target.value));
                }}
              >
                {Object.entries(DEBT_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Nilai awal (Rp)">
              <input className={inputCls} type="number" min={1} required value={initial} onChange={(e) => setInitial(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bunga (% per tahun)">
              <input className={inputCls} type="number" step="0.001" min={0} value={rate} onChange={(e) => setRate(e.target.value)} />
            </Field>
            <Field label="Tenor (bulan, opsional)">
              <input className={inputCls} type="number" min={1} value={tenor} onChange={(e) => setTenor(e.target.value)} />
            </Field>
          </div>
          <Field label="Metode bunga" hint="Default mengikuti jenis utang; dapat diubah per utang.">
            <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as InterestMethod)}>
              {Object.entries(INTEREST_METHOD_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cicilan per bulan (Rp, opsional)">
              <input className={inputCls} type="number" min={0} value={monthly} onChange={(e) => setMonthly(e.target.value)} />
            </Field>
            <Field label="Tanggal jatuh tempo (1–31)">
              <input className={inputCls} type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal mulai">
              <input className={inputCls} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </Field>
            <Field label="Rekening pembayaran">
              <select className={inputCls} value={payAccount} onChange={(e) => setPayAccount(e.target.value)}>
                <option value="">— Belum diatur —</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Catatan">
            <input className={inputCls} value={debtNote} onChange={(e) => setDebtNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : editingDebt ? "Simpan perubahan" : "Simpan utang"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "pay"} onClose={() => setDialog(null)} title={editingDebtPayment ? "Ubah pembayaran cicilan" : "Bayar cicilan"}>
        <form onSubmit={doPay} className="space-y-4">
          <p className="text-sm text-slate-600">
            Utang ke <b>{target?.creditor}</b> — sisa <b>{formatIDR(target?.outstanding ?? 0)}</b>. Pisahkan pokok &amp; bunga sesuai bukti.
          </p>
          {editingDebtPayment && (
            <Field label="Utang">
              <select className={inputCls} required value={payDebtId} onChange={(e) => setPayDebtId(e.target.value)}>
                {data.debts.map((d) => (
                  <option key={d.id} value={d.id}>{d.creditor}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Tanggal">
            <input className={inputCls} type="date" required value={pDate} onChange={(e) => setPDate(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Porsi pokok (Rp)" hint="Mengurangi sisa utang">
              <input className={inputCls} type="number" min={0} value={pPrincipal} onChange={(e) => setPPrincipal(e.target.value)} />
            </Field>
            <Field label="Porsi bunga (Rp)" hint="Biaya, bukan pengurang utang">
              <input className={inputCls} type="number" min={0} value={pInterest} onChange={(e) => setPInterest(e.target.value)} />
            </Field>
          </div>
          <Field label="Dari rekening">
            <select className={inputCls} value={pAccount} onChange={(e) => setPAccount(e.target.value)}>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan">
            <input className={inputCls} value={payNote} onChange={(e) => setPayNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : editingDebtPayment ? "Simpan perubahan" : "Catat pembayaran"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "lend"} onClose={() => setDialog(null)} title={editingReceivable ? "Ubah piutang" : "Pinjamkan / talangan"}>
        <form onSubmit={lendMoney} className="space-y-4">
          <Field label="Nama peminjam">
            <input className={inputCls} required value={borrower} onChange={(e) => setBorrower(e.target.value)} placeholder="cth. Budi / Tetangga / Keluarga" />
          </Field>
          <Field label="Nominal (Rp)">
            <input className={inputCls} type="number" min={1} required value={rAmount} onChange={(e) => setRAmount(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={rDate} onChange={(e) => setRDate(e.target.value)} />
            </Field>
            <Field label="Jatuh tempo (opsional)">
              <input className={inputCls} type="date" value={rDue} onChange={(e) => setRDue(e.target.value)} />
            </Field>
          </div>
          <Field label="Dari rekening">
            <select className={inputCls} value={rFrom} onChange={(e) => setRFrom(e.target.value)}>
              {data.accounts.filter((a) => a.currency === "IDR").map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan (opsional)">
            <input className={inputCls} value={rNote} onChange={(e) => setRNote(e.target.value)} placeholder="cth. Talangan biaya sekolah" />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : editingReceivable ? "Simpan perubahan" : "Simpan piutang"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "receive"} onClose={() => setDialog(null)} title={editingReceivablePayment ? "Ubah pembayaran piutang" : "Terima pembayaran piutang"}>
        <form onSubmit={receivePayment} className="space-y-4">
          <p className="text-sm text-slate-600">
            Piutang dari <b>{rTarget?.borrower_name}</b> — sisa saat ini{" "}
            <b>{formatIDR(rTarget?.outstanding ?? 0)}</b>.
          </p>
          {editingReceivablePayment && (
            <Field label="Piutang">
              <select className={inputCls} required value={rcReceivableId} onChange={(e) => setRcReceivableId(e.target.value)}>
                {data.receivables.map((r) => (
                  <option key={r.id} value={r.id}>{r.borrower_name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Tanggal">
            <input className={inputCls} type="date" required value={rcDate} onChange={(e) => setRcDate(e.target.value)} />
          </Field>
          <Field label="Nominal diterima (Rp)">
            <input className={inputCls} type="number" min={1} required value={rcAmount} onChange={(e) => setRcAmount(e.target.value)} />
          </Field>
          <Field label="Masuk ke rekening">
            <select className={inputCls} value={rcAccount} onChange={(e) => setRcAccount(e.target.value)}>
              {data.accounts.filter((a) => a.currency === "IDR").map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan (opsional)">
            <input className={inputCls} value={rcNote} onChange={(e) => setRcNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : editingReceivablePayment ? "Simpan perubahan" : "Catat penerimaan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "simulate"} onClose={() => setDialog(null)} title="Simulasi pelunasan lebih awal">
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600">
            Estimasi metode {target ? INTEREST_METHOD_LABELS[target.interest_method] : ""} untuk <b>{target?.creditor}</b> — angka pasti mengikuti kreditur.
          </p>
          <Field label="Ekstra per bulan (Rp)">
            <input className={inputCls} type="number" min={0} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="cth. 500000" />
          </Field>
          {simulation ? (
            <div className="anim-row rounded-xl bg-white/70 px-3 py-3 text-sm leading-relaxed text-slate-700">
              Cicilan {formatIDR(simulation.baseMonthly)}/bulan: lunas dalam ≈{" "}
              <b>{simulation.base.months} bulan</b>, total bunga ≈{" "}
              <b>{formatIDR(simulation.base.totalInterest)}</b>.
              {Number(extra) > 0 && Number.isFinite(simulation.withExtra.months) && (
                <>
                  <br />
                  Dengan ekstra {formatIDR(Number(extra))}/bulan: lunas dalam ≈{" "}
                  <b>{simulation.withExtra.months} bulan</b> (lebih cepat{" "}
                  <b>{simulation.base.months - simulation.withExtra.months} bulan</b>),
                  total bunga ≈ <b>{formatIDR(simulation.withExtra.totalInterest)}</b>{" "}
                  (hemat ≈ <b>{formatIDR(simulation.base.totalInterest - simulation.withExtra.totalInterest)}</b>).
                </>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              Isi cicilan/bulan atau tenor dulu.
            </p>
          )}
          <Btn variant="secondary" className="w-full" onClick={() => setDialog(null)}>
            Tutup
          </Btn>
        </div>
      </Dialog>
    </div>
  );
}
