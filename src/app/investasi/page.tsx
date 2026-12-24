"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, SectionTabs, StatCard, inputCls,
} from "@/components/ui";
import { Plus, RefreshCw, TrendingUp } from "lucide-react";
import { formatDate, formatDateTime, formatIDR, formatNumber, formatPct, todayJakarta } from "@/lib/format";
import { ASSET_TYPE_LABELS, PERSON_LABELS } from "@/lib/helpers";
import {
  PriceService,
  getProviderForAssetType,
  isPriceStale,
  priceStatusLabel,
  type PriceStatus,
} from "@/lib/marketData";
import { projectInvestment, returnPct, sumMoney } from "@/lib/calc";
import type { InvestmentIncome, InvestmentTransaction, MarketPrice, PortfolioPosition } from "@/lib/types";

type DialogKind = "instrument" | "buy" | "sell" | "price" | "income" | "holding" | "edit-tx" | "edit-income" | "edit-price" | null;

export default function InvestasiPage() {
  const { data, loading, error, reload } = useData();
  const [tab, setTab] = useState("posisi");
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [target, setTarget] = useState<PortfolioPosition | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  // Instrumen
  const [iName, setIName] = useState("");
  const [iCode, setICode] = useState("");
  const [iType, setIType] = useState("saham");
  const [iOwner, setIOwner] = useState("bersama");
  const [iPlatform, setIPlatform] = useState("");
  const [iUnit, setIUnit] = useState("lembar");
  const [iNominal, setINominal] = useState("");
  const [iLotSize, setILotSize] = useState("");
  const [iRedemption, setIRedemption] = useState("");
  const [iActive, setIActive] = useState(true);
  const [editingInstrument, setEditingInstrument] = useState(false);

  // Kepemilikan langsung
  const [hUnits, setHUnits] = useState("");
  const [hAvg, setHAvg] = useState("");
  const [hTotal, setHTotal] = useState("");
  const [hDate, setHDate] = useState(todayJakarta());
  const [hNote, setHNote] = useState("");

  // Edit transaksi / pendapatan / harga
  const [editingTx, setEditingTx] = useState<InvestmentTransaction | null>(null);
  const [eInstrument, setEInstrument] = useState("");
  const [eAction, setEAction] = useState<InvestmentTransaction["action"]>("buy");
  const [eNote, setENote] = useState("");
  const [eTargetCost, setETargetCost] = useState("");
  const [editingIncome, setEditingIncome] = useState<InvestmentIncome | null>(null);
  const [incNote, setIncNote] = useState("");
  const [editingPrice, setEditingPrice] = useState<MarketPrice | null>(null);
  const [pCaptured, setPCaptured] = useState("");

  // Transaksi
  const [tDate, setTDate] = useState(todayJakarta());
  const [tQty, setTQty] = useState("");
  const [tPrice, setTPrice] = useState("");
  const [tFee, setTFee] = useState("0");
  const [tAccount, setTAccount] = useState("");

  // Harga
  const [pPrice, setPPrice] = useState("");
  const [pStatus, setPStatus] = useState<PriceStatus>("manual");
  const [pSource, setPSource] = useState("Input manual");

  // Simulasi
  const [simTarget, setSimTarget] = useState("");
  const [simReturn, setSimReturn] = useState("8");
  const [simYears, setSimYears] = useState("5");
  const [simMonthly, setSimMonthly] = useState("");

  // Pendapatan investasi
  const [incType, setIncType] = useState("dividend");
  const [incAmount, setIncAmount] = useState("");
  const [incDate, setIncDate] = useState(todayJakarta());
  const [incAccount, setIncAccount] = useState("");

  // Filter portofolio (mengikuti Library): jenis aset & pemilik.
  const [fAsset, setFAsset] = useState("");
  const [fOwner, setFOwner] = useState("");

  const totals = useMemo(() => {
    if (!data) return { cost: 0, value: 0, unrealized: 0, realized: 0, income: 0 };
    return {
      cost: sumMoney(data.positions, (p) => p.cost_basis),
      value: sumMoney(data.positions, (p) => p.market_value ?? p.cost_basis),
      unrealized: sumMoney(data.positions, (p) => p.unrealized_pl ?? 0),
      realized: sumMoney(data.investmentTx, (t) => t.realized_pl ?? 0),
      income: sumMoney(data.investmentIncome, (t) => t.amount),
    };
  }, [data]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const instrumentName = (id: string) =>
    data.positions.find((p) => p.instrument_id === id)?.name ?? "-";

  function open(kind: DialogKind, p?: PortfolioPosition) {
    setTarget(p ?? null);
    setFormError(null);
    setTDate(todayJakarta());
    setTQty(""); setTPrice(""); setTFee("0");
    if (p?.latest_price) setPPrice(String(p.latest_price));
    setDialog(kind);
  }

  function openInstrument(p?: PortfolioPosition) {
    setEditingInstrument(Boolean(p));
    setTarget(p ?? null);
    setIName(p?.name ?? "");
    setICode(p?.code ?? "");
    setIType(p?.asset_type ?? "saham");
    setIOwner(p?.owner ?? "bersama");
    setIPlatform(p?.platform ?? "");
    setIUnit(p?.unit_label ?? "lembar");
    setINominal(p?.nominal_value != null ? String(p.nominal_value) : "");
    setILotSize(p?.lot_size != null ? String(p.lot_size) : "");
    setIRedemption(p?.redemption_value != null ? String(p.redemption_value) : "");
    setIActive(p?.is_active ?? true);
    setFormError(null);
    setDialog("instrument");
  }

  function openHolding(p: PortfolioPosition) {
    setTarget(p);
    setHUnits(String(p.units || ""));
    setHAvg(p.avg_cost != null ? String(p.avg_cost) : "");
    setHTotal(p.cost_basis ? String(p.cost_basis) : "");
    setHDate(todayJakarta());
    setHNote("");
    setFormError(null);
    setDialog("holding");
  }

  async function saveHolding(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("set_investment_holding", {
      p_instrument_id: target.instrument_id,
      p_units: Number(hUnits || 0),
      p_avg_price: hAvg ? Number(hAvg) : null,
      p_total_cost: hTotal ? Number(hTotal) : null,
      p_date: hDate,
      p_note: hNote || null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  function openEditTx(t: InvestmentTransaction) {
    const ledger = data!.transactions.find((x) => x.id === t.transaction_id);
    setEditingTx(t);
    setEInstrument(t.instrument_id);
    setEAction(t.action);
    setTDate(t.date);
    setTQty(String(t.quantity));
    setTPrice(String(t.price));
    setTFee(String(t.fee));
    setETargetCost(t.target_cost_basis != null ? String(t.target_cost_basis) : "");
    setTAccount(ledger?.account_id ?? activeAccounts[0]?.id ?? "");
    setENote(t.note ?? "");
    setFormError(null);
    setDialog("edit-tx");
  }

  async function saveEditTx(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTx) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_investment_transaction", {
      p_transaction_id: editingTx.id,
      p_instrument_id: eInstrument,
      p_action: eAction,
      p_date: tDate,
      p_quantity: Number(tQty || 0),
      p_price: Number(tPrice || 0),
      p_fee: Number(tFee || 0),
      p_target_cost_basis: eTargetCost ? Number(eTargetCost) : null,
      p_account_id:
        eAction === "correction" || eAction === "holding_adjustment"
          ? null
          : tAccount || null,
      p_note: eNote || null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingTx(null);
    reload();
  }

  function openEditIncome(t: InvestmentIncome) {
    const ledger = data!.transactions.find((x) => x.id === t.transaction_id);
    setEditingIncome(t);
    setEInstrument(t.instrument_id);
    setIncType(t.type);
    setIncDate(t.date);
    setIncAmount(String(t.amount));
    setIncAccount(ledger?.account_id ?? activeAccounts[0]?.id ?? "");
    setIncNote(t.note ?? "");
    setFormError(null);
    setDialog("edit-income");
  }

  async function saveEditIncome(e: React.FormEvent) {
    e.preventDefault();
    if (!editingIncome) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_investment_income", {
      p_income_id: editingIncome.id,
      p_instrument_id: eInstrument,
      p_type: incType,
      p_date: incDate,
      p_amount: Number(incAmount),
      p_account_id: incAccount,
      p_note: incNote || null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingIncome(null);
    reload();
  }

  function openEditPrice(price: MarketPrice) {
    setEditingPrice(price);
    setPPrice(String(price.price));
    setPStatus(price.status);
    setPSource(price.source);
    setPCaptured(price.captured_at.slice(0, 16));
    setFormError(null);
    setDialog("edit-price");
  }

  async function saveEditPrice(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPrice) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("edit_market_price", {
      p_price_id: editingPrice.id,
      p_price: Number(pPrice),
      p_status: pStatus,
      p_source: pSource,
      p_captured_at: pCaptured ? new Date(pCaptured).toISOString() : null,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setEditingPrice(null);
    reload();
  }

  async function addInstrument(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = editingInstrument && target
      ? await createClient().rpc("edit_investment_instrument", {
          p_instrument_id: target.instrument_id,
          p_name: iName,
          p_code: iCode || null,
          p_asset_type: iType,
          p_owner: iOwner,
          p_platform: iPlatform || null,
          p_unit_label: iUnit || "unit",
          p_nominal_value: iNominal ? Number(iNominal) : null,
          p_lot_size: iLotSize ? Number(iLotSize) : null,
          p_redemption_value: iRedemption ? Number(iRedemption) : null,
          p_is_active: iActive,
        })
      : await createClient().from("investment_instruments").insert({
          household_id: data!.householdId,
          name: iName,
          code: iCode || null,
          asset_type: iType,
          owner: iOwner,
          platform: iPlatform || null,
          unit_label: iUnit || "unit",
          nominal_value: iNominal ? Number(iNominal) : null,
          lot_size: iLotSize ? Number(iLotSize) : null,
          redemption_value: iRedemption ? Number(iRedemption) : null,
          is_active: iActive,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setIName(""); setICode(""); setIPlatform(""); setINominal(""); setILotSize(""); setIRedemption("");
    reload();
  }

  async function doBuy(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("investment_buy", {
      p_instrument_id: target.instrument_id,
      p_date: tDate,
      p_quantity: Number(tQty),
      p_price: Number(tPrice),
      p_fee: Number(tFee || 0),
      p_account_id: tAccount || activeAccounts[0]?.id,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  async function doSell(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { data: res, error } = await createClient().rpc("investment_sell", {
      p_instrument_id: target.instrument_id,
      p_date: tDate,
      p_quantity: Number(tQty),
      p_price: Number(tPrice),
      p_fee: Number(tFee || 0),
      p_account_id: tAccount || activeAccounts[0]?.id,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    const r = res as { realized_pl?: number } | null;
    alert(`Penjualan tercatat. Realized P/L: ${formatIDR(r?.realized_pl ?? 0)}`);
    setDialog(null);
    reload();
  }

  async function doPrice(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("set_market_price", {
      p_instrument_id: target.instrument_id,
      p_price: Number(pPrice),
      p_status: pStatus,
      p_source: pSource,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    reload();
  }

  // Harga otomatis via route server /api/market (CoinGecko/Yahoo/Metal).
  // Provider gagal -> harga terakhir tetap dipakai, pesan jujur ditampilkan.
  async function doAutoPrice(p: PortfolioPosition) {
    setRefreshingId(p.instrument_id);
    setRefreshMsg(null);
    const lastKnown =
      p.latest_price !== null && p.price_at
        ? {
            price: p.latest_price,
            currency: "IDR",
            capturedAt: p.price_at,
            status: (p.price_status ?? "manual") as PriceStatus,
            source: p.price_source ?? "Input manual",
          }
        : null;
    const service = new PriceService(getProviderForAssetType(p.asset_type));
    const quote = await service.getPrice(
      { code: p.code, assetType: p.asset_type, name: p.name },
      lastKnown
    );
    setRefreshingId(null);
    if (!quote || quote.status === "last_available") {
      setRefreshMsg(
        p.asset_type === "emas"
          ? "Harga emas otomatis belum tersedia (menunggu kunci server) — harga terakhir tetap dipakai."
          : `Harga otomatis ${p.name} tidak tersedia saat ini — harga terakhir tetap dipakai.`
      );
      return;
    }
    const { error } = await createClient().rpc("set_market_price", {
      p_instrument_id: p.instrument_id,
      p_price: quote.price,
      p_status: quote.status,
      p_source: quote.source,
    });
    if (error) {
      setRefreshMsg(`Gagal menyimpan harga ${p.name}: ${error.message}`);
      return;
    }
    setRefreshMsg(`Harga ${p.name} diperbarui (${quote.source}).`);
    reload();
  }

  async function doIncome(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setFormError(null);
    const { error } = await createClient().rpc("record_investment_income", {
      p_instrument_id: target.instrument_id,
      p_type: incType,
      p_date: incDate,
      p_amount: Number(incAmount),
      p_account_id: incAccount || activeAccounts[0]?.id,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setIncAmount("");
    reload();
  }

  const txForm = (mode: "buy" | "sell") => (
    <form onSubmit={mode === "buy" ? doBuy : doSell} className="space-y-4">
      <p className="text-sm text-slate-600">
        {mode === "buy" ? "Beli" : "Jual"} <b>{target?.name}</b>
        {mode === "sell" && target ? ` — Anda memiliki ${formatNumber(target.units, 4)} ${target.unit_label} (harga pokok rata-rata ${target.avg_cost ? formatIDR(target.avg_cost) : "—"})` : ""}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Tanggal">
          <input className={inputCls} type="date" required value={tDate} onChange={(e) => setTDate(e.target.value)} />
        </Field>
        <Field label={`Jumlah (${target?.unit_label ?? "unit"})`}>
          <input className={inputCls} type="number" step="any" min={0} required value={tQty} onChange={(e) => setTQty(e.target.value)} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Harga per unit (Rp)">
          <input className={inputCls} type="number" step="any" min={0} required value={tPrice} onChange={(e) => setTPrice(e.target.value)} />
        </Field>
        <Field label="Biaya / fee (Rp)">
          <input className={inputCls} type="number" min={0} value={tFee} onChange={(e) => setTFee(e.target.value)} />
        </Field>
      </div>
      <Field label={mode === "buy" ? "Rekening sumber dana" : "Rekening tujuan hasil jual"}>
        <select className={inputCls} value={tAccount} onChange={(e) => setTAccount(e.target.value)}>
          {activeAccounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </Field>
      <p className="text-xs leading-relaxed text-slate-500">
        {mode === "buy"
          ? "Fee beli masuk cost basis (weighted average)."
          : "P/L terealisasi = hasil jual − fee − cost basis (weighted average)."}
        {" "}Saham IDX: 1 lot = 100 lembar.
      </p>
      <FormError message={formError} />
      <Btn type="submit" className="w-full" disabled={busy}>
        {busy ? "Memproses…" : mode === "buy" ? "Beli sekarang" : "Jual sekarang"}
      </Btn>
    </form>
  );

  return (
    <div>
      <PageTitle
        title="Investasi"
        right={<Btn onClick={() => openInstrument()}><Plus size={16} aria-hidden="true" /> Instrumen baru</Btn>}
      />
      <SectionTabs
        tabs={[
          { id: "posisi", label: "Portofolio" },
          { id: "riwayat", label: "Riwayat transaksi" },
          { id: "simulasi", label: "Simulasi & target" },
        ]}
        active={tab}
        onChange={setTab}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard tint="violet" label="Total modal (cost basis)" value={formatIDR(totals.cost)} />
        <StatCard tint="blue" label="Nilai pasar" value={formatIDR(totals.value)} />
        <StatCard
          tint={totals.unrealized >= 0 ? "emerald" : "rose"}
          label="Unrealized P/L"
          value={formatIDR(totals.unrealized)}
          sub={returnPct(totals.unrealized, totals.cost) !== null ? formatPct(returnPct(totals.unrealized, totals.cost)!) : undefined}
        />
        <StatCard tint="emerald" label="Realized P/L" value={formatIDR(totals.realized)} />
        <StatCard tint="amber" label="Dividen & kupon" value={formatIDR(totals.income)} />
      </div>

      {tab === "posisi" && (
        <>
          {refreshMsg && (
            <div className="anim-row mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              {refreshMsg}
            </div>
          )}
          {data.positions.length > 0 && (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                <select
                  aria-label="Filter jenis aset"
                  className="min-h-[42px] rounded-full border border-brand-600/30 bg-white/80 px-4 text-sm font-semibold text-navy"
                  value={fAsset}
                  onChange={(e) => setFAsset(e.target.value)}
                >
                  <option value="">Semua jenis aset</option>
                  {Object.entries(ASSET_TYPE_LABELS).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter pemilik"
                  className="min-h-[42px] rounded-full border border-brand-600/30 bg-white/80 px-4 text-sm font-semibold text-navy"
                  value={fOwner}
                  onChange={(e) => setFOwner(e.target.value)}
                >
                  <option value="">Semua pemilik</option>
                  {Object.entries(PERSON_LABELS).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </div>
              {/* Komposisi portofolio per jenis aset (mengikuti Library). */}
              <Card tint="violet" className="mb-3 p-4">
                <CardTitle icon={TrendingUp}>Komposisi per jenis aset</CardTitle>
                <div className="space-y-2">
                  {Object.entries(ASSET_TYPE_LABELS)
                    .map(([type, label]) => {
                      const rows = data.positions.filter((p) => p.asset_type === type);
                      const value = sumMoney(rows, (p) => p.market_value ?? p.cost_basis);
                      return { type, label, value, count: rows.length };
                    })
                    .filter((r) => r.count > 0)
                    .sort((a, b) => b.value - a.value)
                    .map((r) => (
                      <div key={r.type} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="font-semibold text-navy">
                          {r.label}{" "}
                          <span className="font-medium text-slate-500">
                            ({r.count} instrumen · {totals.value > 0 ? formatPct((r.value / totals.value) * 100, 1) : "0%"})
                          </span>
                        </span>
                        <span className="font-bold text-navy">{formatIDR(r.value)}</span>
                      </div>
                    ))}
                </div>
              </Card>
            </>
          )}
          {data.positions.length === 0 ? (
            <EmptyState>
              Belum ada instrumen.
            </EmptyState>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {data.positions
                .filter((p) => (!fAsset || p.asset_type === fAsset) && (!fOwner || p.owner === fOwner))
                .map((p) => {
                const stale = p.units > 0 && (p.latest_price === null || isPriceStale(p.price_at));
                return (
                  <Card key={p.instrument_id} tint="violet" className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="min-w-0 break-words font-semibold leading-snug text-navy">
                          {p.name}
                          {p.code ? <span className="text-slate-500"> ({p.code})</span> : null}
                        </div>
                        <div className="text-xs text-slate-500">
                          {ASSET_TYPE_LABELS[p.asset_type]} • {PERSON_LABELS[p.owner]}
                          {p.platform ? ` • ${p.platform}` : ""}
                          {p.nominal_value ? ` • nominal ${formatIDR(p.nominal_value)}` : ""}
                          {p.lot_size && p.units > 0 ? ` • ±${formatNumber(p.units / p.lot_size, 2)} lot (@${p.lot_size})` : ""}
                          {p.redemption_value ? ` • pencairan (manual) ${formatIDR(p.redemption_value)}` : ""}
                        </div>
                      </div>
                      {!p.is_active && <Badge tone="slate">Nonaktif</Badge>}
                      <Badge tone={stale ? "amber" : "blue"}>
                        {priceStatusLabel(p.price_status, p.price_at)}
                        {p.price_source ? ` • ${p.price_source}` : ""}
                      </Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                      <div>
                        <div className="text-xs text-slate-500">Unit dimiliki</div>
                        <div className="font-bold text-navy">
                          {formatNumber(p.units, 4)} {p.unit_label}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Harga terakhir</div>
                        <div className="font-bold text-navy">
                          {p.latest_price !== null ? formatIDR(p.latest_price) : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Nilai pasar</div>
                        <div className="font-bold text-navy">
                          {p.market_value !== null ? formatIDR(p.market_value) : formatIDR(p.cost_basis)}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Cost basis</div>
                        <div className="font-semibold text-navy">{formatIDR(p.cost_basis)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Harga pokok rata-rata</div>
                        <div className="font-semibold text-navy">
                          {p.avg_cost !== null ? formatIDR(p.avg_cost) : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Unrealized P/L</div>
                        <div className={`font-semibold ${(p.unrealized_pl ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                          {p.unrealized_pl !== null ? formatIDR(p.unrealized_pl) : "—"}
                        </div>
                      </div>
                    </div>
                    {p.price_at && (
                      <div className="mt-1 text-xs text-slate-500">
                        Harga per {formatDateTime(p.price_at)}
                        {stale ? " — >7 hari, perbarui." : ""}
                      </div>
                    )}
                    {p.asset_type === "sbn" && (
                      <div className="mt-1 text-xs text-slate-500">
                        SBN: nilai pasar = estimasi harga input; nominal &amp; pencairan tidak dicampur.
                      </div>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Btn variant="secondary" className="min-h-[34px] px-3 text-xs" onClick={() => openHolding(p)}>
                        Ubah kepemilikan
                      </Btn>
                      <EditButton ariaLabel={`Ubah instrumen ${p.name}`} onClick={() => openInstrument(p)} />
                      <Btn className="min-h-[34px] px-3 text-xs" onClick={() => open("buy", p)}>Beli</Btn>
                      <Btn variant="secondary" className="min-h-[34px] px-3 text-xs" onClick={() => open("sell", p)} disabled={p.units <= 0}>
                        Jual
                      </Btn>
                      <Btn variant="secondary" className="min-h-[34px] px-3 text-xs" onClick={() => open("price", p)}>
                        Perbarui harga
                      </Btn>
                      {(p.asset_type === "kripto" || p.asset_type === "saham" || p.asset_type === "emas") && (
                        <Btn
                          variant="secondary"
                          className="min-h-[34px] px-3 text-xs"
                          disabled={refreshingId === p.instrument_id}
                          onClick={() => doAutoPrice(p)}
                        >
                          {refreshingId === p.instrument_id ? (
                            "Mengambil…"
                          ) : (
                            <>
                              <RefreshCw size={14} aria-hidden="true" /> Otomatis
                            </>
                          )}
                        </Btn>
                      )}
                      <Btn variant="ghost" className="min-h-[34px] px-2 text-xs" onClick={() => open("income", p)}>
                        <Plus size={14} aria-hidden="true" /> Dividen/kupon
                      </Btn>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === "simulasi" && (
        <Card tint="violet" className="p-5">
          <CardTitle icon={TrendingUp}>Simulasi return &amp; target investasi</CardTitle>
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="Target nilai (Rp)">
              <input className={inputCls} type="number" min={0} value={simTarget} onChange={(e) => setSimTarget(e.target.value)} placeholder="cth. 100000000" />
            </Field>
            <Field label="Asumsi return / tahun (%)">
              <input className={inputCls} type="number" step="0.1" value={simReturn} onChange={(e) => setSimReturn(e.target.value)} />
            </Field>
            <Field label="Horizon (tahun)">
              <input className={inputCls} type="number" min={0} step="0.5" value={simYears} onChange={(e) => setSimYears(e.target.value)} />
            </Field>
            <Field label="Setoran rutin / bulan (Rp)">
              <input className={inputCls} type="number" min={0} value={simMonthly} onChange={(e) => setSimMonthly(e.target.value)} placeholder="0" />
            </Field>
          </div>
          {(() => {
            const projected = projectInvestment(
              totals.value,
              Number(simMonthly) || 0,
              Number(simReturn) || 0,
              Number(simYears) || 0
            );
            const target = Number(simTarget) || 0;
            return (
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <div className="anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="text-xs text-slate-500">Nilai pasar saat ini</div>
                  <div className="font-bold text-navy">{formatIDR(totals.value)}</div>
                </div>
                <div className="anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="text-xs text-slate-500">Proyeksi akhir horizon</div>
                  <div className="font-bold text-navy">{formatIDR(projected)}</div>
                </div>
                <div className="anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="text-xs text-slate-500">{target > 0 ? "Selisih ke target" : "Target"}</div>
                  <div className={`font-bold ${target > 0 && projected >= target ? "text-emerald-600" : "text-navy"}`}>
                    {target > 0 ? formatIDR(projected - target) : "—"}
                  </div>
                </div>
              </div>
            );
          })()}
          <p className="mt-3 text-xs text-slate-500">
            Simulasi ilustrasi dari asumsi Anda — <b>bukan jaminan</b> hasil investasi.
          </p>
        </Card>
      )}

      {tab === "riwayat" && (
        <Card tint="tinted" className="p-5">
          <CardTitle icon={TrendingUp}>Riwayat beli / jual &amp; pendapatan</CardTitle>
          {data.investmentTx.length === 0 && data.investmentIncome.length === 0 ? (
            <EmptyState>Belum ada transaksi investasi.</EmptyState>
          ) : (
            <div className="space-y-2">
              {data.investmentTx.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words text-sm font-semibold leading-snug text-navy">
                      {t.action === "buy" ? "Beli" : t.action === "sell" ? "Jual" : t.action === "holding_adjustment" ? "Kepemilikan saat ini" : t.action === "correction" ? "Koreksi kepemilikan" : "Biaya"} — {instrumentName(t.instrument_id)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDate(t.date)} • {formatNumber(t.quantity, 4)} unit @ {formatIDR(t.price)} • fee {formatIDR(t.fee)}
                      {t.target_cost_basis != null ? ` • modal ${formatIDR(t.target_cost_basis)}` : ""}
                      {t.note ? ` • ${t.note}` : ""}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    {t.realized_pl !== null && (
                      <Badge tone={t.realized_pl >= 0 ? "emerald" : "rose"}>
                        Realized {formatIDR(t.realized_pl)}
                      </Badge>
                    )}
                    <EditButton ariaLabel={`Ubah transaksi ${instrumentName(t.instrument_id)}`} onClick={() => openEditTx(t)} />
                  </span>
                </div>
              ))}
              {data.investmentIncome.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50/70 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words text-sm font-semibold leading-snug text-navy">
                      {t.type === "dividend" ? "Dividen" : t.type === "coupon" ? "Kupon" : t.type === "distribution" ? "Distribusi" : "Bunga"} — {instrumentName(t.instrument_id)}
                    </div>
                    <div className="text-xs text-slate-500">{formatDate(t.date)}</div>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-bold text-emerald-600">{formatIDR(t.amount)}</span>
                    <EditButton ariaLabel={`Ubah pendapatan ${instrumentName(t.instrument_id)}`} onClick={() => openEditIncome(t)} />
                  </span>
                </div>
              ))}
              {data.marketPrices.map((price) => (
                <div key={price.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="min-w-0 break-words text-sm font-semibold leading-snug text-navy">
                      Harga — {instrumentName(price.instrument_id)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDateTime(price.captured_at)} • {priceStatusLabel(price.status, price.captured_at)} • {price.source}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-bold text-navy">{formatIDR(price.price)}</span>
                    <EditButton ariaLabel={`Ubah harga ${instrumentName(price.instrument_id)}`} onClick={() => openEditPrice(price)} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Dialog open={dialog === "instrument"} onClose={() => setDialog(null)} title={editingInstrument ? "Ubah instrumen" : "Instrumen investasi baru"}>
        <form onSubmit={addInstrument} className="space-y-4">
          <Field label="Nama instrumen">
            <input className={inputCls} required value={iName} onChange={(e) => setIName(e.target.value)} placeholder="cth. Saham BBCA / Emas Antam / ORI025" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Kode / ticker (opsional)">
              <input className={inputCls} value={iCode} onChange={(e) => setICode(e.target.value)} placeholder="BBCA" />
            </Field>
            <Field label="Jenis aset">
              <select
                className={inputCls}
                value={iType}
                onChange={(e) => {
                  setIType(e.target.value);
                  // Saran satuan untuk kripto (tetap bisa diubah bebas).
                  if (e.target.value === "kripto") setIUnit("koin");
                }}
              >
                {Object.entries(ASSET_TYPE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pemilik">
              <select className={inputCls} value={iOwner} onChange={(e) => setIOwner(e.target.value)}>
                <option value="suami">{PERSON_LABELS.suami}</option>
                <option value="istri">{PERSON_LABELS.istri}</option>
                <option value="bersama">Bersama</option>
              </select>
            </Field>
            <Field label="Satuan unit" hint="lembar, unit, gram, atau nominal">
              <input className={inputCls} value={iUnit} onChange={(e) => setIUnit(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Platform (opsional)">
              <input className={inputCls} value={iPlatform} onChange={(e) => setIPlatform(e.target.value)} placeholder="Broker / bank / aplikasi" />
            </Field>
            <Field label="Nilai nominal (Rp, khusus SBN/obligasi)">
              <input className={inputCls} type="number" min={0} value={iNominal} onChange={(e) => setINominal(e.target.value)} placeholder="Opsional" />
            </Field>
          </div>
          {iType === "kripto" && (
            <p className="rounded-xl bg-violet-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              Kripto: harga bisa Live via tombol perbarui. Tanpa ukuran lot.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ukuran lot (khusus saham)" hint="Saham IDX umumnya 100 lembar/lot — konfigurasi per instrumen.">
              <input className={inputCls} type="number" min={1} value={iLotSize} onChange={(e) => setILotSize(e.target.value)} placeholder="cth. 100" />
            </Field>
            <Field label="Nilai pencairan (Rp, manual)" hint="Khusus SBN/obligasi — terpisah dari nominal & nilai pasar.">
              <input className={inputCls} type="number" min={0} value={iRedemption} onChange={(e) => setIRedemption(e.target.value)} placeholder="Opsional" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-navy">
            <input type="checkbox" checked={iActive} onChange={(e) => setIActive(e.target.checked)} />
            Instrumen aktif
          </label>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : editingInstrument ? "Simpan perubahan" : "Simpan instrumen"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "holding"} onClose={() => setDialog(null)} title="Ubah kepemilikan">
        <form onSubmit={saveHolding} className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600">
            Masukkan <b>{target?.name}</b> yang dimiliki saat ini. Saldo rekening tidak berubah; riwayat lama tetap utuh.
          </p>
          <Field label={`Jumlah dimiliki (${target?.unit_label ?? "unit"})`}>
            <input
              className={inputCls}
              type="number"
              step="any"
              min={0}
              required
              value={hUnits}
              onChange={(e) => {
                setHUnits(e.target.value);
                const units = Number(e.target.value);
                if (units > 0 && hAvg) setHTotal(String(Math.round(units * Number(hAvg) * 100) / 100));
              }}
              placeholder={target?.asset_type === "saham" ? "cth. 1000 lembar" : "0"}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Harga beli rata-rata (Rp)">
              <input
                className={inputCls}
                type="number"
                step="any"
                min={0}
                value={hAvg}
                onChange={(e) => {
                  setHAvg(e.target.value);
                  const units = Number(hUnits);
                  if (units > 0 && e.target.value) setHTotal(String(Math.round(units * Number(e.target.value) * 100) / 100));
                }}
                placeholder="cth. 8500"
              />
            </Field>
            <Field label="Total modal (Rp)">
              <input
                className={inputCls}
                type="number"
                step="any"
                min={0}
                value={hTotal}
                onChange={(e) => {
                  setHTotal(e.target.value);
                  const units = Number(hUnits);
                  if (units > 0 && e.target.value) setHAvg(String(Number(e.target.value) / units));
                }}
                placeholder="cth. 8500000"
              />
            </Field>
          </div>
          <div className="anim-row rounded-xl bg-white/70 px-3 py-2 text-sm text-slate-600">
            Modal <b className="text-navy">{formatIDR(Number(hTotal) || 0)}</b>
            {target?.latest_price != null && (
              <>
                {" "}• nilai pasar <b className="text-navy">{formatIDR((Number(hUnits) || 0) * target.latest_price)}</b>
                {" "}• P/L <b className="text-navy">{formatIDR((Number(hUnits) || 0) * target.latest_price - (Number(hTotal) || 0))}</b>
                <span className="block text-xs">
                  Harga {priceStatusLabel(target.price_status, target.price_at)}
                  {target.price_source ? ` • ${target.price_source}` : ""}
                </span>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={hDate} onChange={(e) => setHDate(e.target.value)} />
            </Field>
            <Field label="Catatan">
              <input className={inputCls} value={hNote} onChange={(e) => setHNote(e.target.value)} placeholder="cth. Sudah dimiliki" />
            </Field>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan kepemilikan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "edit-tx"} onClose={() => setDialog(null)} title="Ubah transaksi investasi">
        <form onSubmit={saveEditTx} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Instrumen">
              <select className={inputCls} required value={eInstrument} onChange={(e) => setEInstrument(e.target.value)}>
                {data.positions.map((p) => (
                  <option key={p.instrument_id} value={p.instrument_id}>{p.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Aksi">
              <select className={inputCls} value={eAction} onChange={(e) => setEAction(e.target.value as typeof eAction)}>
                <option value="buy">Beli</option>
                <option value="sell">Jual</option>
                <option value="fee">Biaya</option>
                <option value="correction">Koreksi kepemilikan</option>
                <option value="holding_adjustment">Kepemilikan saat ini</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={tDate} onChange={(e) => setTDate(e.target.value)} />
            </Field>
            <Field label="Jumlah unit">
              <input className={inputCls} type="number" step="any" min={0} required value={tQty} onChange={(e) => setTQty(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Harga per unit (Rp)">
              <input className={inputCls} type="number" step="any" min={0} required value={tPrice} onChange={(e) => setTPrice(e.target.value)} />
            </Field>
            <Field label="Fee (Rp)">
              <input className={inputCls} type="number" step="any" min={0} value={tFee} onChange={(e) => setTFee(e.target.value)} />
            </Field>
          </div>
          {(eAction === "correction" || eAction === "holding_adjustment") && (
            <Field label="Total modal target (Rp)">
              <input className={inputCls} type="number" step="any" min={0} value={eTargetCost} onChange={(e) => setETargetCost(e.target.value)} />
            </Field>
          )}
          {eAction !== "correction" && eAction !== "holding_adjustment" && (
            <Field label="Rekening">
              <select className={inputCls} required={eAction !== "fee"} value={tAccount} onChange={(e) => setTAccount(e.target.value)}>
                <option value="">— Tanpa rekening —</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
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

      <Dialog open={dialog === "edit-income"} onClose={() => setDialog(null)} title="Ubah dividen / kupon">
        <form onSubmit={saveEditIncome} className="space-y-4">
          <Field label="Instrumen">
            <select className={inputCls} required value={eInstrument} onChange={(e) => setEInstrument(e.target.value)}>
              {data.positions.map((p) => (
                <option key={p.instrument_id} value={p.instrument_id}>{p.name}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Jenis">
              <select className={inputCls} value={incType} onChange={(e) => setIncType(e.target.value)}>
                <option value="dividend">Dividen</option>
                <option value="coupon">Kupon</option>
                <option value="distribution">Distribusi</option>
                <option value="interest">Bunga</option>
              </select>
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={incDate} onChange={(e) => setIncDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" step="any" min={1} required value={incAmount} onChange={(e) => setIncAmount(e.target.value)} />
            </Field>
            <Field label="Masuk ke rekening">
              <select className={inputCls} required value={incAccount} onChange={(e) => setIncAccount(e.target.value)}>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Catatan">
            <input className={inputCls} value={incNote} onChange={(e) => setIncNote(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "edit-price"} onClose={() => setDialog(null)} title="Ubah catatan harga">
        <form onSubmit={saveEditPrice} className="space-y-4">
          <Field label="Harga per unit (Rp)">
            <input className={inputCls} type="number" step="any" min={0} required value={pPrice} onChange={(e) => setPPrice(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status harga">
              <select className={inputCls} value={pStatus} onChange={(e) => setPStatus(e.target.value as PriceStatus)}>
                <option value="manual">Manual</option>
                <option value="last_available">Last Available</option>
                <option value="delayed">Delayed</option>
                <option value="live">Live</option>
              </select>
            </Field>
            <Field label="Sumber">
              <input className={inputCls} value={pSource} onChange={(e) => setPSource(e.target.value)} />
            </Field>
          </div>
          <Field label="Waktu harga">
            <input className={inputCls} type="datetime-local" value={pCaptured} onChange={(e) => setPCaptured(e.target.value)} />
          </Field>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "buy"} onClose={() => setDialog(null)} title="Beli investasi">
        {txForm("buy")}
      </Dialog>
      <Dialog open={dialog === "sell"} onClose={() => setDialog(null)} title="Jual investasi">
        {txForm("sell")}
      </Dialog>

      <Dialog open={dialog === "price"} onClose={() => setDialog(null)} title="Perbarui harga pasar">
        <form onSubmit={doPrice} className="space-y-4">
          <p className="text-sm text-slate-600">
            Harga <b>{target?.name}</b> — pilih “Live” hanya untuk data real-time resmi.
          </p>
          <Field label="Harga per unit (Rp)">
            <input className={inputCls} type="number" step="any" min={0} required value={pPrice} onChange={(e) => setPPrice(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status harga">
              <select className={inputCls} value={pStatus} onChange={(e) => setPStatus(e.target.value as PriceStatus)}>
                <option value="manual">Manual</option>
                <option value="last_available">Last Available</option>
                <option value="delayed">Delayed</option>
                <option value="live">Live</option>
              </select>
            </Field>
            <Field label="Sumber">
              <input className={inputCls} value={pSource} onChange={(e) => setPSource(e.target.value)} placeholder="Input manual" />
            </Field>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan harga"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={dialog === "income"} onClose={() => setDialog(null)} title="Catat dividen / kupon">
        <form onSubmit={doIncome} className="space-y-4">
          <p className="text-sm text-slate-600">
            Pendapatan dari <b>{target?.name}</b> — terpisah dari P/L harga.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Jenis pendapatan">
              <select className={inputCls} value={incType} onChange={(e) => setIncType(e.target.value)}>
                <option value="dividend">Dividen</option>
                <option value="coupon">Kupon</option>
                <option value="distribution">Distribusi</option>
                <option value="interest">Bunga</option>
              </select>
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={incDate} onChange={(e) => setIncDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nominal (Rp)">
              <input className={inputCls} type="number" min={1} required value={incAmount} onChange={(e) => setIncAmount(e.target.value)} />
            </Field>
            <Field label="Masuk ke rekening">
              <select className={inputCls} value={incAccount} onChange={(e) => setIncAccount(e.target.value)}>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <FormError message={formError} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan pendapatan"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
