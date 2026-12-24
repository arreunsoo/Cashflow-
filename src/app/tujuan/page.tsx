"use client";

import { useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, Dialog, EditButton, EmptyState, ErrorState, Field, FormError,
  PageTitle, ProgressBar, inputCls,
} from "@/components/ui";
import { Check, PartyPopper, Plus } from "lucide-react";
import { formatDate, formatIDR, formatPct, todayJakarta } from "@/lib/format";
import type { GoalProgress, TransferRecord } from "@/lib/types";

export default function TujuanPage() {
  const { data, loading, error, reload } = useData();
  const [dialog, setDialog] = useState<"add" | "contribute" | "edit" | "simulate" | null>(null);
  const [simMonthly, setSimMonthly] = useState("");
  const [target, setTarget] = useState<GoalProgress | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [priority, setPriority] = useState("1");
  const [account, setAccount] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatusValue] = useState("active");

  const [cAmount, setCAmount] = useState("");
  const [cFrom, setCFrom] = useState("");
  const [cDate, setCDate] = useState(todayJakarta());
  const [cGoal, setCGoal] = useState("");
  const [cNote, setCNote] = useState("");
  const [editingContribution, setEditingContribution] = useState<TransferRecord | null>(null);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const accountName = (id: string | null) =>
    data.accounts.find((a) => a.id === id)?.name ?? "Belum diatur";
  const goalIdOfTransfer = (transfer: TransferRecord) =>
    data.transactions.find(
      (x) => x.transfer_id === transfer.id && x.type === "goal_in" && x.ref_type === "goal"
    )?.ref_id ?? null;
  const contributions = data.transfers
    .filter((t) => t.purpose === "goal" && goalIdOfTransfer(t))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));

  async function addGoal(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().from("financial_goals").insert({
      household_id: data!.householdId,
      name,
      target_amount: Number(amount),
      target_date: date || null,
      priority: Number(priority),
      account_id: account || null,
      source_category_id: category || null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setName(""); setAmount(""); setDate("");
    reload();
  }

  function openContribute(g: GoalProgress, transfer?: TransferRecord) {
    setTarget(g);
    setEditingContribution(transfer ?? null);
    setCGoal(transfer ? goalIdOfTransfer(transfer) ?? g.id : g.id);
    setCAmount(transfer ? String(transfer.amount) : "");
    setCFrom(transfer?.from_account_id ?? "");
    setCDate(transfer?.date ?? todayJakarta());
    setCNote(transfer?.note ?? "");
    setFormError(null);
    setDialog("contribute");
  }

  async function doContribute(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = editingContribution
      ? await createClient().rpc("edit_goal_contribution", {
          p_transfer_id: editingContribution.id,
          p_goal_id: cGoal || target.id,
          p_from_account_id: cFrom,
          p_amount: Number(cAmount),
          p_date: cDate,
          p_note: cNote || null,
        })
      : await createClient().rpc("contribute_goal", {
          p_goal_id: target.id,
          p_from_account: cFrom || activeAccounts[0]?.id,
          p_amount: Number(cAmount),
          p_date: cDate,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingContribution(null);
    setCAmount(""); setCNote("");
    reload();
  }

  function openEdit(g: GoalProgress) {
    setTarget(g);
    setName(g.name);
    setAmount(String(g.target_amount));
    setDate(g.target_date ?? "");
    setPriority(String(g.priority));
    setAccount(g.account_id ?? "");
    setCategory(g.source_category_id ?? "");
    setStatusValue(g.status);
    setFormError(null);
    setDialog("edit");
  }

  async function editGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_goal", {
      p_goal_id: target.id,
      p_name: name,
      p_target_amount: Number(amount),
      p_target_date: date || null,
      p_priority: Number(priority),
      p_source_category_id: category || null,
      p_account_id: account || null,
      p_status: status,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  async function setStatus(g: GoalProgress, nextStatus: string) {
    await createClient().rpc("edit_goal", {
      p_goal_id: g.id,
      p_name: g.name,
      p_target_amount: g.target_amount,
      p_target_date: g.target_date,
      p_priority: g.priority,
      p_source_category_id: g.source_category_id,
      p_account_id: g.account_id,
      p_status: nextStatus,
    });
    reload();
  }

  return (
    <div>
      <PageTitle
        title="Tujuan Keuangan"
        right={<Btn onClick={() => setDialog("add")}><Plus size={16} aria-hidden="true" /> Tujuan baru</Btn>}
      />

      {data.goals.length === 0 ? (
        <EmptyState>Belum ada tujuan. Buat tujuan pertama dan mulai kontribusinya.</EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data.goals.map((g) => {
            const remaining = Math.max(0, g.target_amount - g.contributed);
            const monthsLeft = (() => {
              if (!g.target_date) return null;
              const now = new Date();
              const t = new Date(g.target_date + "T00:00:00");
              return Math.max(
                0,
                (t.getFullYear() - now.getFullYear()) * 12 + (t.getMonth() - now.getMonth())
              );
            })();
            const monthlyNeeded =
              monthsLeft && monthsLeft > 0 ? remaining / monthsLeft : null;
            return (
              <Card key={g.id} tint="pink" className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words font-semibold leading-snug text-navy">{g.name}</div>
                    <div className="text-xs text-slate-500">
                      Target {formatDate(g.target_date)} • penampung: {accountName(g.account_id)}
                    </div>
                  </div>
                  <Badge tone={g.status === "achieved" ? "emerald" : g.status === "archived" ? "slate" : "pink"}>
                    {g.status === "achieved" ? "Tercapai" : g.status === "archived" ? "Diarsipkan" : "Aktif"}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <span className="text-2xl font-bold text-navy">{formatIDR(g.contributed)}</span>
                    <span className="text-sm text-slate-500"> / {formatIDR(g.target_amount)}</span>
                  </div>
                  <span className="text-sm font-semibold text-navy">
                    {formatPct(g.progress_pct ?? 0)}
                  </span>
                </div>
                <div className="mt-2">
                  <ProgressBar pct={g.progress_pct ?? 0} tone="#db2777" />
                </div>
                <div className="mt-1 text-xs leading-relaxed text-slate-500">
                  Kurang {formatIDR(remaining)}
                  {monthlyNeeded !== null && remaining > 0
                    ? ` • perlu ±${formatIDR(monthlyNeeded)}/bulan hingga target`
                    : ""}
                  {monthsLeft === 0 && remaining > 0 ? " • tanggal target sudah lewat" : ""}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <EditButton ariaLabel={`Ubah tujuan ${g.name}`} onClick={() => openEdit(g)} />
                  {g.status === "active" && (
                    <>
                    <Btn
                      className="min-h-[34px] px-3 text-xs"
                      disabled={!g.account_id}
                      onClick={() => openContribute(g)}
                    >
                      + Kontribusi
                    </Btn>
                    <Btn
                      variant="ghost"
                      className="min-h-[34px] px-2 text-xs"
                      onClick={() => { setTarget(g); setSimMonthly(""); setDialog("simulate"); }}
                    >
                      Simulasi
                    </Btn>
                    <Btn variant="ghost" className="min-h-[34px] px-2 text-xs" onClick={() => setStatus(g, "achieved")}>
                      Tandai tercapai
                    </Btn>
                    <Btn variant="ghost" className="min-h-[34px] px-2 text-xs" onClick={() => setStatus(g, "archived")}>
                      Arsipkan
                    </Btn>
                    </>
                  )}
                  {g.status !== "active" && (
                    <Btn variant="secondary" className="min-h-[34px] px-3 text-xs" onClick={() => setStatus(g, "active")}>
                      Aktifkan lagi
                    </Btn>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {contributions.length > 0 && (
        <Card tint="pink" className="mt-4 p-4">
          <h2 className="text-lg font-bold text-navy">Riwayat kontribusi</h2>
          <div className="mt-2 divide-y divide-rose-100">
            {contributions.map((t) => {
              const goal = data.goals.find((g) => g.id === goalIdOfTransfer(t));
              if (!goal) return null;
              return (
                <div key={t.id} className="anim-row flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 break-words leading-snug text-slate-600">
                    {formatDate(t.date)} • <b className="text-navy">{goal.name}</b> • dari {accountName(t.from_account_id)}
                    {t.note ? ` • ${t.note}` : ""}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-navy">{formatIDR(t.amount)}</span>
                    <EditButton ariaLabel={`Ubah kontribusi ${goal.name}`} onClick={() => openContribute(goal, t)} />
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Dialog open={dialog === "add"} onClose={() => setDialog(null)} title="Tujuan keuangan baru">
        <form onSubmit={addGoal} className="space-y-4">
          <Field label="Nama tujuan">
            <input className={inputCls} required value={name} onChange={(e) => setName(e.target.value)} placeholder="cth. DP rumah / Pendidikan anak / Liburan" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Target nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal target (opsional)">
              <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rekening penampung">
              <select className={inputCls} value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">— Pilih rekening —</option>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Pos sumber (opsional)">
              <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">— Tanpa pos —</option>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Prioritas (angka kecil = lebih utama)">
            <input className={inputCls} type="number" min={0} value={priority} onChange={(e) => setPriority(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan tujuan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "edit"} onClose={() => setDialog(null)} title="Ubah tujuan">
        <form onSubmit={editGoal} className="space-y-4">
          <Field label="Nama tujuan">
            <input className={inputCls} required value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Target nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal target (opsional)">
              <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rekening penampung">
              <select className={inputCls} value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">— Pilih rekening —</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Pos sumber (opsional)">
              <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">— Tanpa pos —</option>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Prioritas (angka kecil = lebih utama)">
              <input className={inputCls} type="number" min={0} value={priority} onChange={(e) => setPriority(e.target.value)} />
            </Field>
            <Field label="Status">
              <select className={inputCls} value={status} onChange={(e) => setStatusValue(e.target.value)}>
                <option value="active">Aktif</option>
                <option value="achieved">Tercapai</option>
                <option value="archived">Diarsipkan</option>
              </select>
            </Field>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "contribute"} onClose={() => setDialog(null)} title={editingContribution ? "Ubah kontribusi tujuan" : "Kontribusi tujuan"}>
        <form onSubmit={doContribute} className="space-y-4">
          <p className="text-sm text-slate-600">
            Kontribusi ke <b>{target?.name}</b> — ke penampung {accountName(target?.account_id ?? null)}.
          </p>
          {editingContribution && (
            <Field label="Tujuan">
              <select className={inputCls} required value={cGoal} onChange={(e) => setCGoal(e.target.value)}>
                {data.goals.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={cAmount} onChange={(e) => setCAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={cDate} onChange={(e) => setCDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Dari rekening">
            <select className={inputCls} value={cFrom} onChange={(e) => setCFrom(e.target.value)}>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan">
            <input className={inputCls} value={cNote} onChange={(e) => setCNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : editingContribution ? "Simpan perubahan" : "Kontribusi sekarang"}
          </Btn>
        </form>
      </Dialog>
      <Dialog open={dialog === "simulate"} onClose={() => setDialog(null)} title="Simulasi tujuan">
        {target && (() => {
          const remaining = Math.max(0, target.target_amount - target.contributed);
          const monthly = Number(simMonthly) || 0;
          const months = monthly > 0 && remaining > 0 ? Math.ceil(remaining / monthly) : null;
          const projected = months !== null
            ? (() => {
                const d = new Date(todayJakarta() + "T00:00:00Z");
                d.setUTCMonth(d.getUTCMonth() + months);
                return d.toISOString().slice(0, 10);
              })()
            : null;
          const onTime = projected !== null && target.target_date
            ? projected <= target.target_date
            : null;
          return (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                <b>{target.name}</b> — terkumpul {formatIDR(target.contributed)} dari{" "}
                {formatIDR(target.target_amount)}; kurang {formatIDR(remaining)}
                {target.target_date ? `; target ${formatDate(target.target_date)}` : ""}.
              </p>
              <Field label="Kontribusi per bulan (Rp)">
                <input
                  className={inputCls}
                  type="number"
                  min={0}
                  placeholder="cth 500000"
                  value={simMonthly}
                  onChange={(e) => setSimMonthly(e.target.value)}
                />
              </Field>
              {remaining <= 0 ? (
                <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  Target sudah tercapai <PartyPopper size={15} className="inline-block align-[-2px]" aria-hidden="true" />
                </p>
              ) : months !== null && projected ? (
                <div className="space-y-1 text-sm text-slate-700">
                  <p>
                    Dengan {formatIDR(monthly)}/bulan, target tercapai dalam{" "}
                    <b>{months} bulan</b> — sekitar <b>{formatDate(projected)}</b>.
                  </p>
                  {onTime !== null && (
                    <p className={onTime ? "text-emerald-700" : "text-rose-700"}>
                      {onTime
                        ? <>Sesuai jadwal target <Check size={14} strokeWidth={3} className="inline-block align-[-2px]" aria-hidden="true" /></>
                        : `Lewat dari tanggal target ${formatDate(target.target_date!)} — naikkan kontribusi atau geser target.`}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  Isi kontribusi per bulan untuk melihat perkiraan tanggal tercapai.
                </p>
              )}
              <p className="text-xs text-slate-500">
                Simulasi sederhana tanpa bunga/imbal hasil — bukan nasihat keuangan.
              </p>
            </div>
          );
        })()}
      </Dialog>
    </div>
  );
}
