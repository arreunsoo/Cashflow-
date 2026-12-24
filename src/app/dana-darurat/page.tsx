"use client";

import { useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, BigMoney, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, ProgressBar, StatCard, inputCls,
} from "@/components/ui";
import { PartyPopper, ShieldCheck } from "lucide-react";
import { formatDate, formatIDR, formatPct, formatSignedIDR, todayJakarta } from "@/lib/format";
import type { EmergencyFundTransaction } from "@/lib/types";

export default function DanaDaruratPage() {
  const { data, loading, error, reload } = useData();
  const [dialog, setDialog] = useState<"deposit" | "withdraw" | "config" | "edit" | null>(null);
  const [editing, setEditing] = useState<EmergencyFundTransaction | null>(null);
  const [eType, setEType] = useState<"deposit" | "withdrawal">("deposit");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayJakarta());
  const [account, setAccount] = useState("");
  const [reason, setReason] = useState("");

  const [monthly, setMonthly] = useState("");
  const [multiplier, setMultiplier] = useState("6");
  const [efAccount, setEfAccount] = useState("");
  const [components, setComponents] = useState<{ label: string; amount: string }[]>([]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const ef = data.emergency;
  const activeAccounts = data.accounts.filter((a) => a.is_active);

  function openConfig() {
    if (!ef) return;
    setMonthly(String(ef.monthly_mandatory_expenses));
    setMultiplier(String(ef.multiplier));
    setEfAccount(ef.account_id ?? "");
    setComponents(
      (ef.mandatory_components ?? []).map((c) => ({ label: c.label, amount: String(c.amount) }))
    );
    setDialog("config");
  }

  async function saveConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!ef) return;
    setBusy(true);
    setFormError(null);
    // Bila komponen diisi, pengeluaran wajib bulanan = JUMLAH komponen
    // (satu UPDATE atomik: komponen + total selalu sinkron).
    const cleanComponents = components
      .filter((c) => c.label.trim() !== "" && Number(c.amount) > 0)
      .map((c) => ({ label: c.label.trim(), amount: Number(c.amount) }));
    const effectiveMonthly =
      cleanComponents.length > 0
        ? cleanComponents.reduce((s, c) => s + c.amount, 0)
        : Number(monthly);
    const { error } = await createClient().rpc("edit_emergency_config", {
      p_fund_id: ef.id,
      p_monthly_mandatory: effectiveMonthly,
      p_multiplier: Number(multiplier),
      p_account_id: efAccount || null,
      p_components: cleanComponents,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  async function doDeposit(e: React.FormEvent) {
    e.preventDefault();
    if (!ef) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("emergency_deposit", {
      p_fund_id: ef.id,
      p_from_account: account || activeAccounts[0]?.id,
      p_amount: Number(amount),
      p_date: date,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setAmount("");
    reload();
  }

  async function doWithdraw(e: React.FormEvent) {
    e.preventDefault();
    if (!ef) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("emergency_withdraw", {
      p_fund_id: ef.id,
      p_to_account: account || activeAccounts[0]?.id,
      p_amount: Number(amount),
      p_date: date,
      p_reason: reason,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setAmount(""); setReason("");
    reload();
  }

  function openEdit(t: EmergencyFundTransaction) {
    const tr = data!.transfers.find((x) => x.id === t.transfer_id);
    setEditing(t);
    setEType(t.type);
    setAmount(String(t.amount));
    setDate(t.date);
    setReason(t.reason ?? "");
    setAccount(
      (t.type === "deposit" ? tr?.from_account_id : tr?.to_account_id) ??
        activeAccounts.find((a) => a.id !== ef?.account_id)?.id ??
        ""
    );
    setFormError(null);
    setDialog("edit");
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_emergency_transaction", {
      p_transaction_id: editing.id,
      p_type: eType,
      p_amount: Number(amount),
      p_date: date,
      p_reason: reason || null,
      p_counter_account_id: account,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditing(null);
    setAmount(""); setReason("");
    reload();
  }

  if (!ef) {
    return (
      <div>
        <PageTitle title="Dana Darurat" />
        <EmptyState>Baris dana darurat belum tersedia untuk household ini.</EmptyState>
      </div>
    );
  }

  return (
    <div>
      <PageTitle
        title="Dana Darurat"
        right={<Btn variant="secondary" onClick={openConfig}>Pengaturan target</Btn>}
      />

      <div className="hero-gradient mb-4 rounded-hero p-5 text-white shadow-hero">
        <div className="text-xs font-semibold uppercase tracking-wide text-white/70">
          Saldo dana darurat
        </div>
        <div className="mt-1 break-words text-4xl font-extrabold leading-tight tracking-tight">
          <BigMoney value={ef.balance} />
        </div>
        <div className="mt-2 text-sm text-white/80">
          Target {formatIDR(ef.target_amount)} • {formatPct(ef.progress_pct)} tercapai
          {ef.shortfall > 0 ? ` • kurang ${formatIDR(ef.shortfall)}` : (<> • target tercapai <PartyPopper size={14} className="inline-block align-[-2px]" aria-hidden="true" /></>)}
        </div>
        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/25">
          <div
            className="h-full rounded-full bg-emerald-300 transition-all"
            style={{ width: `${Math.min(100, ef.progress_pct)}%` }}
          />
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard tint="blue" label="Pengeluaran wajib / bulan" value={formatIDR(ef.monthly_mandatory_expenses)} />
        <StatCard tint="violet" label="Pengali target" value={`${ef.multiplier}×`} sub="Default 6 bulan" />
        <StatCard
          tint="slate"
          label="Rekening penampung"
          value={data.accounts.find((a) => a.id === ef.account_id)?.name ?? "Belum diatur"}
        />
        <StatCard tint="amber" label="Kekurangan" value={formatIDR(ef.shortfall)} />
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <Btn onClick={() => setDialog("deposit")} disabled={!ef.account_id}>
          + Setor dana darurat
        </Btn>
        <Btn variant="danger" onClick={() => setDialog("withdraw")} disabled={!ef.account_id || ef.balance <= 0}>
          Tarik dana darurat
        </Btn>
        {!ef.account_id && (
          <span className="self-center text-sm text-amber-700">
            Atur dulu rekening penampung lewat “Pengaturan target”.
          </span>
        )}
      </div>

      <Card tint="blue" className="p-5">
        <CardTitle icon={ShieldCheck}>Riwayat setoran &amp; penarikan</CardTitle>
        {data.emergencyTx.length === 0 ? (
          <EmptyState>Belum ada setoran atau penarikan.</EmptyState>
        ) : (
          <div className="space-y-2">
            {data.emergencyTx.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="min-w-0 break-words text-sm font-semibold leading-snug text-navy">
                    {t.type === "deposit" ? "Setoran" : "Penarikan"}
                    {t.reason ? ` — ${t.reason}` : ""}
                  </div>
                  <div className="text-xs text-slate-500">{formatDate(t.date)}</div>
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <span className={`font-bold ${t.type === "deposit" ? "text-emerald-600" : "text-rose-600"}`}>
                    {formatSignedIDR(t.type === "deposit" ? t.amount : -t.amount)}
                  </span>
                  <EditButton ariaLabel={`Ubah ${t.type === "deposit" ? "setoran" : "penarikan"} dana darurat`} onClick={() => openEdit(t)} />
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Dialog open={dialog === "edit"} onClose={() => setDialog(null)} title="Ubah catatan dana darurat">
        <form onSubmit={saveEdit} className="space-y-4">
          <Field label="Jenis">
            <select className={inputCls} value={eType} onChange={(e) => setEType(e.target.value as typeof eType)}>
              <option value="deposit">Setoran</option>
              <option value="withdrawal">Penarikan</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <Field label={eType === "deposit" ? "Dari rekening" : "Ke rekening"}>
            <select className={inputCls} required value={account} onChange={(e) => setAccount(e.target.value)}>
              {data.accounts.filter((a) => a.id !== ef.account_id).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label={eType === "withdrawal" ? "Alasan penarikan (wajib)" : "Catatan"}>
            <input className={inputCls} required={eType === "withdrawal"} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "config"} onClose={() => setDialog(null)} title="Pengaturan dana darurat">
        <form onSubmit={saveConfig} className="space-y-4">
          <div className="space-y-2">
            <div className="text-sm font-semibold text-navy">Komponen pengeluaran wajib</div>
            {components.map((c, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  className={inputCls}
                  placeholder="cth. Listrik & air"
                  value={c.label}
                  onChange={(e) =>
                    setComponents((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                  }
                />
                <input
                  className={`${inputCls} max-w-[150px]`}
                  type="number"
                  min={0}
                  placeholder="Rp / bulan"
                  value={c.amount}
                  onChange={(e) =>
                    setComponents((prev) => prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))
                  }
                />
                <Btn
                  variant="ghost"
                  className="min-h-[40px] shrink-0 px-2 text-xs"
                  onClick={() => setComponents((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Hapus
                </Btn>
              </div>
            ))}
            <Btn
              variant="secondary"
              className="min-h-[36px] px-4 text-xs"
              onClick={() => setComponents((prev) => [...prev, { label: "", amount: "" }])}
            >
              + Komponen
            </Btn>
            <p className="text-xs text-slate-500">
              Total = jumlah komponen bila diisi.
            </p>
          </div>
          <Field label="Pengeluaran wajib per bulan (Rp)" hint="Listrik, air, pokok, transport wajib, cicilan, asuransi.">
            <input
              className={inputCls}
              type="number"
              min={0}
              required
              value={
                components.length > 0
                  ? String(components.reduce((s, c) => s + (Number(c.amount) || 0), 0))
                  : monthly
              }
              onChange={(e) => setMonthly(e.target.value)}
              readOnly={components.length > 0}
            />
          </Field>
          <Field label="Pengali target (bulan)" hint="Default PRD: 6 bulan.">
            <input className={inputCls} type="number" step="0.5" min={0.5} required value={multiplier} onChange={(e) => setMultiplier(e.target.value)} />
          </Field>
          <Field label="Rekening penampung dana darurat">
            <select className={inputCls} value={efAccount} onChange={(e) => setEfAccount(e.target.value)}>
              <option value="">— Belum diatur —</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <div className="anim-row rounded-xl bg-white/70 px-3 py-2 text-sm text-slate-600">
            Target terhitung:{" "}
            <b className="text-navy">
              {formatIDR(
                (components.length > 0
                  ? components.reduce((s, c) => s + (Number(c.amount) || 0), 0)
                  : Number(monthly) || 0) * (Number(multiplier) || 0)
              )}
            </b>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan pengaturan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "deposit"} onClose={() => setDialog(null)} title="Setor dana darurat">
        <form onSubmit={doDeposit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Dari rekening">
            <select className={inputCls} value={account} onChange={(e) => setAccount(e.target.value)}>
              {activeAccounts.filter((a) => a.id !== ef.account_id).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Setor sekarang"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "withdraw"} onClose={() => setDialog(null)} title="Tarik dana darurat">
        <form onSubmit={doWithdraw} className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Saldo saat ini {formatIDR(ef.balance)}. Penarikan menurunkan saldo —
            isi kembali saat kondisi membaik.
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Ke rekening">
            <select className={inputCls} value={account} onChange={(e) => setAccount(e.target.value)}>
              {activeAccounts.filter((a) => a.id !== ef.account_id).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Alasan penarikan (wajib)">
            <input className={inputCls} required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="cth. Biaya rumah sakit" />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" variant="danger" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Tarik dana"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
