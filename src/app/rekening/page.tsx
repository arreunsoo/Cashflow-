"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, inputCls,
} from "@/components/ui";
import { ArrowLeftRight, Plus, RefreshCw, Wallet } from "lucide-react";
import { formatDate, formatIDR, formatNumber, formatSignedIDR, getHideBalancesFlag, todayJakarta } from "@/lib/format";
import { ACCOUNT_TYPE_LABELS, PERSON_LABELS, TX_TYPE_LABELS } from "@/lib/helpers";
import { round2, sumMoney } from "@/lib/calc";
import type { Account, Transaction, TransferRecord } from "@/lib/types";

export default function RekeningPage() {
  const { data, loading, error, reload } = useData();
  const [dialog, setDialog] = useState<"add" | "edit" | "transfer" | "adjust" | "edit-adjustment" | null>(null);
  const [editingTransfer, setEditingTransfer] = useState<TransferRecord | null>(null);
  const [editingAdjustment, setEditingAdjustment] = useState<Transaction | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [adjDate, setAdjDate] = useState(todayJakarta());
  const [adjAmount, setAdjAmount] = useState("");
  const [adjAccount, setAdjAccount] = useState("");
  const [adjNote, setAdjNote] = useState("");
  const [adjStatus, setAdjStatus] = useState<"active" | "voided">("active");
  const [target, setTarget] = useState<Account | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fxBusy, setFxBusy] = useState(false);
  const [fxMsg, setFxMsg] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [type, setType] = useState("joint");
  const [owner, setOwner] = useState("bersama");
  const [bank, setBank] = useState("");
  const [opening, setOpening] = useState("");
  const [currency, setCurrency] = useState("IDR");
  const [fxRate, setFxRate] = useState("1");

  const [tFrom, setTFrom] = useState("");
  const [tTo, setTTo] = useState("");
  const [tAmount, setTAmount] = useState("");
  const [tDate, setTDate] = useState(todayJakarta());
  const [tNote, setTNote] = useState("");

  const [adjTarget, setAdjTarget] = useState("");

  const mutasi = useMemo(() => {
    if (!data || !selected) return [];
    return data.transactions.filter((t) => t.account_id === selected);
  }, [data, selected]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  // Total lintas mata uang selalu dalam IDR (balance_idr = balance x kurs).
  const totalBalance = sumMoney(data.accounts, (a) => a.balance_idr);

  function openAdd() {
    setName(""); setType("joint"); setOwner("bersama"); setBank(""); setOpening("");
    setCurrency("IDR"); setFxRate("1"); setIsActive(true);
    setTarget(null);
    setDialog("add");
  }

  function openEdit(a: Account) {
    setTarget(a);
    setName(a.name); setType(a.type); setOwner(a.owner); setBank(a.bank ?? "");
    setOpening(String(a.opening_balance));
    setCurrency(a.currency || "IDR");
    setFxRate(String(a.fx_rate || 1));
    setIsActive(a.is_active);
    setDialog("edit");
  }

  async function saveAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const supabase = createClient();
    const payload = {
      name, type, owner, bank: bank || null,
      opening_balance: Number(opening || 0),
      currency,
      fx_rate: currency === "IDR" ? 1 : Number(fxRate || 1),
    };
    const { error } =
      dialog === "edit" && target
        ? await supabase.rpc("edit_account", {
            p_account_id: target.id,
            p_name: name,
            p_type: type,
            p_owner: owner,
            p_bank: bank || null,
            p_opening_balance: Number(opening || 0),
            p_currency: currency,
            p_fx_rate: currency === "IDR" ? 1 : Number(fxRate || 1),
            p_is_active: isActive,
          })
        : await supabase.from("accounts").insert({ household_id: data!.householdId, ...payload });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  async function toggleActive(a: Account) {
    await createClient().rpc("edit_account", {
      p_account_id: a.id,
      p_name: a.name,
      p_type: a.type,
      p_owner: a.owner,
      p_bank: a.bank,
      p_opening_balance: a.opening_balance,
      p_currency: a.currency,
      p_fx_rate: a.fx_rate,
      p_is_active: !a.is_active,
    });
    reload();
  }

  function openTransfer(tr?: TransferRecord) {
    setEditingTransfer(tr ?? null);
    setTFrom(tr?.from_account_id ?? "");
    setTTo(tr?.to_account_id ?? "");
    setTAmount(tr ? String(tr.amount) : "");
    setTDate(tr?.date ?? todayJakarta());
    setTNote(tr?.note ?? "");
    setFormError(null);
    setDialog("transfer");
  }

  async function doTransfer(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = editingTransfer
      ? await createClient().rpc("edit_transfer", {
          p_transfer_id: editingTransfer.id,
          p_from_account: tFrom,
          p_to_account: tTo,
          p_amount: Number(tAmount),
          p_date: tDate,
          p_note: tNote || null,
        })
      : await createClient().rpc("create_transfer", {
          p_from_account: tFrom || activeAccounts[0]?.id,
          p_to_account: tTo || activeAccounts[1]?.id,
          p_amount: Number(tAmount),
          p_date: tDate,
          p_note: tNote || null,
          p_purpose: "internal",
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingTransfer(null);
    setTAmount(""); setTNote("");
    reload();
  }

  function openAdjustment(t: Transaction) {
    setEditingAdjustment(t);
    setAdjDate(t.date);
    setAdjAmount(String(t.amount));
    setAdjAccount(t.account_id);
    setAdjNote(t.note ?? "");
    setAdjStatus(t.status);
    setFormError(null);
    setDialog("edit-adjustment");
  }

  async function saveAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAdjustment) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_free_transaction", {
      p_transaction_id: editingAdjustment.id,
      p_date: adjDate,
      p_type: "adjustment",
      p_amount: Number(adjAmount),
      p_account_id: adjAccount,
      p_category_id: null,
      p_actor: editingAdjustment.actor,
      p_note: adjNote || null,
      p_attachment_path: editingAdjustment.attachment_path,
      p_status: adjStatus,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingAdjustment(null);
    reload();
  }

  async function doAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const diff = round2(Number(adjTarget) - target.balance);
    if (diff === 0) {
      setBusy(false);
      setDialog(null);
      return;
    }
    const { error } = await createClient().from("transactions").insert({
      household_id: data!.householdId,
      account_id: target.id,
      date: todayJakarta(),
      type: "adjustment",
      amount: diff,
      note: "Rekonsiliasi: penyesuaian ke saldo fisik",
      created_by: data!.userId,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  // Kurs valas live (Frankfurter/ECB via route server). Saldo mata uang
  // asing TIDAK berubah — hanya fx_rate (nilai tukar ke IDR) yang diperbarui.
  async function refreshFx() {
    const foreign = [...new Set(activeAccounts.map((a) => a.currency).filter((c) => c && c !== "IDR"))];
    if (foreign.length === 0) return;
    setFxBusy(true);
    setFxMsg(null);
    const supabase = createClient();
    let okCount = 0;
    let source = "";
    for (const code of foreign) {
      try {
        const res = await fetch(`/api/market?kind=fx&code=${encodeURIComponent(code)}`);
        if (!res.ok) continue;
        const body = (await res.json()) as { rate?: number; source?: string };
        if (!body.rate || body.rate <= 0) continue;
        let fxError: { message: string } | null = null;
        for (const account of data!.accounts.filter((a) => a.currency === code)) {
          const { error } = await supabase.rpc("edit_account", {
            p_account_id: account.id,
            p_name: account.name,
            p_type: account.type,
            p_owner: account.owner,
            p_bank: account.bank,
            p_opening_balance: account.opening_balance,
            p_currency: account.currency,
            p_fx_rate: body.rate,
            p_is_active: account.is_active,
          });
          if (error) fxError = error;
        }
        if (!fxError) {
          okCount++;
          source = body.source ?? source;
        }
      } catch {
        // kurs lama tetap dipakai
      }
    }
    setFxBusy(false);
    setFxMsg(
      okCount > 0
        ? `Kurs ${okCount} mata uang diperbarui${source ? ` (${source})` : ""}.`
        : "Kurs live tidak tersedia saat ini — kurs manual tetap dipakai."
    );
    if (okCount > 0) reload();
  }

  const hasForeign = activeAccounts.some((a) => a.currency && a.currency !== "IDR");

  return (
    <div>
      <PageTitle
        title="Rekening & Dompet"
        right={
          <div className="flex gap-2">
            {hasForeign && (
              <Btn variant="secondary" onClick={refreshFx} disabled={fxBusy}>
                {fxBusy ? "Mengambil kurs…" : (<><RefreshCw size={16} aria-hidden="true" /> Kurs live</>)}
              </Btn>
            )}
            <Btn variant="secondary" onClick={() => openTransfer()} disabled={activeAccounts.length < 2}>
              <ArrowLeftRight size={16} aria-hidden="true" /> Transfer internal
            </Btn>
            <Btn onClick={openAdd}><Plus size={16} aria-hidden="true" /> Rekening baru</Btn>
          </div>
        }
      />
      {fxMsg && (
        <div className="anim-row mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {fxMsg}
        </div>
      )}

      {data.accounts.length === 0 ? (
        <EmptyState>
          Belum ada rekening. Buat rekening pertama (cth. bersama, tunai, e-wallet).
        </EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {data.accounts.map((a) => (
            <Card key={a.id} tint={a.type === "emergency" ? "blue" : a.type === "investment" ? "violet" : "tinted"} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="min-w-0 break-words font-semibold leading-snug text-navy">{a.name}</div>
                  <div className="text-xs text-slate-500">
                    {ACCOUNT_TYPE_LABELS[a.type]} • {PERSON_LABELS[a.owner]}
                    {a.bank ? ` • ${a.bank}` : ""}
                  </div>
                </div>
                {!a.is_active && <Badge tone="slate">Nonaktif</Badge>}
              </div>
              {a.currency && a.currency !== "IDR" ? (
                <>
                  <div className="mt-2 break-words text-2xl font-bold text-navy">
                    {getHideBalancesFlag() ? "••••••" : `${a.currency} ${formatNumber(a.balance, 2)}`}
                  </div>
                  <div className="text-xs font-medium text-slate-500">≈ {formatIDR(a.balance_idr)}</div>
                  <div className="text-xs text-slate-500">
                    Saldo awal {getHideBalancesFlag() ? "••••••" : `${a.currency} ${formatNumber(a.opening_balance, 2)}`}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-2 text-2xl font-bold text-navy">{formatIDR(a.balance)}</div>
                  <div className="text-xs text-slate-500">Saldo awal {formatIDR(a.opening_balance)}</div>
                </>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn variant="secondary" className="min-h-[34px] px-3 text-xs" onClick={() => setSelected(a.id)}>
                  Mutasi
                </Btn>
                <EditButton ariaLabel={`Ubah rekening ${a.name}`} onClick={() => openEdit(a)} />
                <Btn
                  variant="secondary"
                  className="min-h-[34px] px-3 text-xs"
                  onClick={() => { setTarget(a); setAdjTarget(String(a.balance)); setDialog("adjust"); }}
                >
                  Rekonsiliasi
                </Btn>
                <Btn variant="ghost" className="min-h-[34px] px-2 text-xs" onClick={() => toggleActive(a)}>
                  {a.is_active ? "Nonaktifkan" : "Aktifkan"}
                </Btn>
              </div>
            </Card>
          ))}
        </div>
      )}

      {data.transfers.some((tr) => tr.purpose === "internal") && (
        <Card tint="sky" className="mt-4 p-5">
          <CardTitle icon={ArrowLeftRight}>Transfer internal</CardTitle>
          <div className="space-y-2">
            {data.transfers.filter((tr) => tr.purpose === "internal").slice(0, 50).map((tr) => (
              <div key={tr.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="min-w-0 break-words text-sm font-semibold leading-snug text-navy">
                    {data.accounts.find((a) => a.id === tr.from_account_id)?.name ?? "-"} → {data.accounts.find((a) => a.id === tr.to_account_id)?.name ?? "-"}
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDate(tr.date)}{tr.note ? ` • ${tr.note}` : ""}
                  </div>
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-bold text-navy">{formatIDR(tr.amount)}</span>
                  <EditButton ariaLabel="Ubah transfer internal" onClick={() => openTransfer(tr)} />
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {selected && (
        <Card tint="slate" className="mt-4 p-5">
          <CardTitle
            icon={Wallet}
            right={
              <Btn variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => setSelected("")}>
                Tutup
              </Btn>
            }
          >
            Mutasi — {data.accounts.find((a) => a.id === selected)?.name}
          </CardTitle>
          {mutasi.length === 0 ? (
            <EmptyState>Belum ada mutasi pada rekening ini.</EmptyState>
          ) : (
            <div className="space-y-2">
              {mutasi.slice(0, 50).map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words text-sm font-semibold leading-snug text-navy">
                      {t.note || TX_TYPE_LABELS[t.type]}
                      {t.status === "voided" && <Badge tone="slate"> Dibatalkan</Badge>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDate(t.date)} • {TX_TYPE_LABELS[t.type]}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className={`font-bold ${t.amount >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {formatSignedIDR(t.amount)}
                    </span>
                    {t.type === "adjustment" && (
                      <EditButton ariaLabel="Ubah penyesuaian saldo" onClick={() => openAdjustment(t)} />
                    )}
                    {t.transfer_id && data.transfers.some((tr) => tr.id === t.transfer_id && tr.purpose === "internal") && (
                      <EditButton
                        ariaLabel="Ubah transfer internal"
                        onClick={() => openTransfer(data.transfers.find((tr) => tr.id === t.transfer_id))}
                      />
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Dialog open={dialog === "add" || dialog === "edit"} onClose={() => setDialog(null)} title={dialog === "edit" ? "Ubah rekening" : "Rekening baru"}>
        <form onSubmit={saveAccount} className="space-y-4">
          <Field label="Nama rekening">
            <input className={inputCls} required value={name} onChange={(e) => setName(e.target.value)} placeholder="cth. BCA Bersama / Tunai / GoPay" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Jenis">
              <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
                {Object.entries(ACCOUNT_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Pemilik">
              <select className={inputCls} value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="suami">{PERSON_LABELS.suami}</option>
                <option value="istri">{PERSON_LABELS.istri}</option>
                <option value="bersama">Bersama</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bank / penyedia (opsional)">
              <input className={inputCls} value={bank} onChange={(e) => setBank(e.target.value)} placeholder="cth. BCA" />
            </Field>
            <Field label={`Saldo awal (${currency === "IDR" ? "Rp" : currency})`}>
              <input className={inputCls} type="number" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mata uang">
              <select className={inputCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {["IDR", "USD", "SGD", "EUR", "JPY", "MYR"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </Field>
            {currency !== "IDR" && (
              <Field label={`Kurs manual (1 ${currency} = Rp)`}>
                <input className={inputCls} type="number" min={0} step="any" value={fxRate} onChange={(e) => setFxRate(e.target.value)} placeholder="cth. 16000" />
              </Field>
            )}
          </div>
          {currency !== "IDR" && (
            <p className="text-xs leading-relaxed text-slate-500">
              Kurs berlabel manual; saldo tetap dalam {currency}, nilai IDR mengikuti kurs ini.
            </p>
          )}
          {dialog === "edit" && (
            <label className="flex items-center gap-2 text-sm font-semibold text-navy">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              Rekening aktif
            </label>
          )}
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : dialog === "edit" ? "Simpan perubahan" : "Simpan rekening"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "transfer"} onClose={() => setDialog(null)} title={editingTransfer ? "Ubah transfer internal" : "Transfer internal"}>
        <form onSubmit={doTransfer} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Dari rekening">
              <select className={inputCls} value={tFrom} onChange={(e) => setTFrom(e.target.value)}>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Ke rekening">
              <select className={inputCls} value={tTo} onChange={(e) => setTTo(e.target.value)}>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={tAmount} onChange={(e) => setTAmount(e.target.value)} />
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={tDate} onChange={(e) => setTDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Catatan (opsional)">
            <input className={inputCls} value={tNote} onChange={(e) => setTNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <p className="text-xs text-slate-500">
            Hanya memindahkan saldo — bukan pendapatan/pengeluaran, kekayaan bersih tetap.
          </p>
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : editingTransfer ? "Simpan perubahan" : "Transfer sekarang"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "edit-adjustment"} onClose={() => setDialog(null)} title="Ubah penyesuaian saldo">
        <form onSubmit={saveAdjustment} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={adjDate} onChange={(e) => setAdjDate(e.target.value)} />
            </Field>
            <Field label="Nominal bertanda (Rp)" hint="Positif menambah, negatif mengurangi.">
              <input className={inputCls} type="number" step="any" required value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} />
            </Field>
          </div>
          <Field label="Rekening">
            <select className={inputCls} required value={adjAccount} onChange={(e) => setAdjAccount(e.target.value)}>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan">
            <input className={inputCls} value={adjNote} onChange={(e) => setAdjNote(e.target.value)} />
          </Field>
          <Field label="Status">
            <select className={inputCls} value={adjStatus} onChange={(e) => setAdjStatus(e.target.value as typeof adjStatus)}>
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

      <Dialog open={dialog === "adjust"} onClose={() => setDialog(null)} title="Rekonsiliasi saldo">
        <form onSubmit={doAdjust} className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600">
            Saldo tercatat <b>{target?.name}</b>:{" "}
            <b>{formatIDR(target?.balance ?? 0)}</b>. Selisih dicatat sebagai penyesuaian.
          </p>
          <Field label="Saldo fisik sebenarnya (Rp)">
            <input className={inputCls} type="number" required value={adjTarget} onChange={(e) => setAdjTarget(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Sesuaikan saldo"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
