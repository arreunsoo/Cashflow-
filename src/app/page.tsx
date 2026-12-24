"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid,
  Legend, BarChart, Bar,
} from "recharts";
import {
  BarChart3, Bell, Coins, FileUp, Flame, GraduationCap, Mic, PiggyBank, Plus,
  ShieldCheck, Wallet, Zap,
} from "lucide-react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, BigMoney, Btn, Card, CardTitle, ErrorState, PageTitle, ProgressBar,
  StatCard, inputCls, useCountUp,
} from "@/components/ui";
import {
  currentPeriod, formatDate, formatIDR, formatIDRShort, formatPct, lastPeriods,
  periodLabel, todayJakarta,
} from "@/lib/format";
import {
  WEALTH_LEVELS, activityStreak, budgetStatus, dailyAllowance, healthScore,
  round2, studentDailyAllowance, sumMoney, wealthLevel, weeklySavingStreak,
} from "@/lib/calc";
import { PERSON_LABELS } from "@/lib/helpers";
import { parseQuickEntries, type QuickDraft } from "@/lib/quickParse";

/** Draf catat cepat di Dashboard (alur Library: Periksa → draf
 * yang bisa diubah → Catat N transaksi). */
type DashDraft = QuickDraft & { accountId: string };

export default function DashboardPage() {
  const { data, loading, error, reload } = useData();
  const [period, setPeriod] = useState(currentPeriod());
  const [actorFilter, setActorFilter] = useState("");
  const notifTriggered = useRef(false);
  const [quickText, setQuickText] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickMsg, setQuickMsg] = useState<string | null>(null);
  const [quickDrafts, setQuickDrafts] = useState<DashDraft[] | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOk] = useState(
    () =>
      typeof window !== "undefined" &&
      !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
  );

  useEffect(() => {
    if (data && !notifTriggered.current) {
      notifTriggered.current = true;
      createClient()
        .rpc("refresh_notifications", { p_household: data.householdId })
        .then(() => reload());
    }
  }, [data, reload]);

  const stats = useMemo(() => {
    if (!data) return null;
    const tx = data.transactions.filter(
      (t) => t.status === "active" && (!actorFilter || t.actor === actorFilter)
    );
    const inPeriod = (t: (typeof tx)[number], p: string) => t.date.slice(0, 7) === p;
    const income = sumMoney(tx.filter((t) => t.type === "income" && inPeriod(t, period)), (t) => t.amount);
    const expense = sumMoney(tx.filter((t) => t.type === "expense" && inPeriod(t, period)), (t) => -t.amount);
    const usage = data.usage.filter((u) => u.period === period);
    const allocated = sumMoney(usage, (u) => u.allocated);
    const spent = sumMoney(usage, (u) => u.spent);
    const invValue = sumMoney(data.positions, (p) => p.market_value ?? p.cost_basis);
    const invCost = sumMoney(data.positions, (p) => p.cost_basis);
    const invPl = sumMoney(data.positions, (p) => p.unrealized_pl ?? 0);
    const trend = lastPeriods(period, 6).map((p) => ({
      period: periodLabel(p).split(" ")[0],
      Masuk: sumMoney(tx.filter((t) => t.type === "income" && inPeriod(t, p)), (t) => t.amount),
      Keluar: sumMoney(tx.filter((t) => t.type === "expense" && inPeriod(t, p)), (t) => -t.amount),
    }));
    const sideIncomesPeriod = data.incomes.filter(
      (i) => i.source_kind === "sampingan" && i.status === "confirmed" && i.date.slice(0, 7) === period
    );
    const sideIncome = sumMoney(sideIncomesPeriod, (i) => i.amount);
    // Rincian sampingan per stream (mengikuti Library: dashboard
    // memecah sampingan per stream, bukan hanya total).
    const sideByStream = Object.values(
      sideIncomesPeriod.reduce<Record<string, { name: string; total: number }>>((acc, i) => {
        acc[i.source_name] = {
          name: i.source_name,
          total: round2((acc[i.source_name]?.total ?? 0) + i.amount),
        };
        return acc;
      }, {})
    ).sort((a, b) => b.total - a.total);
    // Pengeluaran 7 hari terakhir (mengikuti Library) + garis
    // anggaran harian = alokasi periode terpilih / hari dalam bulan.
    const today = todayJakarta();
    const last7 = Array.from({ length: 7 }, (_, k) => {
      const d = new Date(today + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - (6 - k));
      const ds = d.toISOString().slice(0, 10);
      return {
        day: d.toLocaleDateString("id-ID", { weekday: "short", timeZone: "UTC" }),
        date: ds,
        Keluar: sumMoney(
          tx.filter((t) => t.type === "expense" && t.date === ds),
          (t) => -t.amount
        ),
      };
    });
    const [py, pm] = period.split("-").map(Number);
    const daysInPeriodMonth = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const dailyBudgetLine = daysInPeriodMonth > 0 ? allocated / daysInPeriodMonth : 0;
    const nwComposition = data.netWorth
      ? [
          { name: "Rekening", Nilai: data.netWorth.accounts_total },
          { name: "Investasi", Nilai: data.netWorth.investments_value },
          ...(data.netWorth.receivables_outstanding > 0
            ? [{ name: "Piutang", Nilai: data.netWorth.receivables_outstanding }]
            : []),
          { name: "Utang", Nilai: -data.netWorth.debts_outstanding },
        ]
      : [];
    const portfolioPerf = data.positions
      .filter((p) => p.unrealized_pl !== null)
      .map((p) => ({ name: p.code ?? p.name, "P/L": p.unrealized_pl ?? 0 }));
    return {
      income, expense, cashflow: round2(income - expense),
      allocated, spent, budgetRemaining: allocated - spent,
      usage, invValue, invCost, invPl, trend, sideIncome, sideByStream,
      last7, dailyBudgetLine,
      nwComposition, portfolioPerf,
    };
  }, [data, period, actorFilter]);

  /* Gamifikasi, skor kesehatan & jatah aman — turunan murni dari data
   * yang sudah dimuat (perhitungan di lib/calc.ts). */
  const extras = useMemo(() => {
    if (!data || !stats) return null;
    const today = todayJakarta();
    const level = wealthLevel(data.netWorth?.net_worth ?? 0);
    const nextName =
      level.nextAt !== null
        ? WEALTH_LEVELS.find((l) => l.min === level.nextAt)?.name ?? null
        : null;
    const activityDates = [
      ...data.transactions.filter((t) => t.status === "active").map((t) => t.date),
      ...data.incomes.filter((i) => i.status === "confirmed").map((i) => i.date),
    ];
    const streak = activityStreak(activityDates, today);

    const income = stats.income;
    const expense = stats.expense;
    const savingsRatePct = income > 0 ? ((income - expense) / income) * 100 : 0;
    const monthlyInstallments = sumMoney(
      data.debts.filter((d) => d.status === "active"),
      (d) => d.monthly_payment ?? 0
    );
    let incomeBasis = income;
    if (incomeBasis <= 0) {
      const recent = lastPeriods(period, 3)
        .map((p) =>
          sumMoney(
            data.transactions.filter(
              (t) => t.status === "active" && t.type === "income" && t.date.slice(0, 7) === p
            ),
            (t) => t.amount
          )
        )
        .filter((v) => v > 0);
      incomeBasis = recent.length > 0 ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    }
    const debtBurdenPct = incomeBasis > 0 ? (monthlyInstallments / incomeBasis) * 100 : 0;
    const health = healthScore({
      savingsRatePct,
      emergencyProgressPct: data.emergency?.progress_pct ?? 0,
      debtBurdenPct,
      cashflow: stats.cashflow,
      income,
    });

    const FLEX_WORDS = ["hiburan", "pribadi", "jajan", "gaya hidup", "makan di luar", "belanja pribadi"];
    const EXCLUDE_WORDS = ["kebutuhan", "darurat", "investasi", "utang", "cicilan", "tabungan"];
    const currentUsage = data.usage.filter((u) => u.period === currentPeriod());
    const flexUsage = currentUsage.filter((u) =>
      FLEX_WORDS.some((w) => u.category_name.toLowerCase().includes(w))
    );
    let flexRemaining = 0;
    let flexNames: string[] = [];
    if (flexUsage.length > 0) {
      flexRemaining = sumMoney(flexUsage, (u) => u.remaining);
      flexNames = flexUsage.map((u) => u.category_name);
    } else {
      const candidates = currentUsage.filter(
        (u) => !EXCLUDE_WORDS.some((w) => u.category_name.toLowerCase().includes(w))
      );
      const biggest = candidates.reduce<(typeof candidates)[number] | null>(
        (best, u) => (best === null || u.remaining > best.remaining ? u : best),
        null
      );
      if (biggest) {
        flexRemaining = biggest.remaining;
        flexNames = [biggest.category_name];
      }
    }
    const paydayAssumed = data.settings?.payday_day === null || data.settings?.payday_day === undefined;
    const paydayDay = data.settings?.payday_day ?? 25;
    const allowance = dailyAllowance(flexRemaining, today, paydayDay);
    return {
      level, nextName, streak, health,
      flexRemaining, flexNames, allowance, paydayAssumed,
    };
  }, [data, stats, period]);


  /* ---- Catat cepat (teks + suara) — persis Library: kartu tepat
   * di bawah hero. Pengeluaran langsung tersimpan; pendapatan
   * masuk sebagai DRAF (alokasi hanya saat dikonfirmasi). ---- */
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

  /* Periksa: teks bebas → draf yang bisa diubah dulu (persis
   * alur Library), bukan langsung tersimpan. */
  function parseQuick() {
    if (!data) return;
    const parsed = parseQuickEntries(quickText);
    if (parsed.length === 0) {
      setQuickMsg("Nominal tidak terbaca — contoh: makan siang 45rb");
      return;
    }
    setQuickMsg(null);
    const activeAccounts = data.accounts.filter((a) => a.is_active);
    setQuickDrafts(
      parsed.map((d) => {
        const acc = d.accountHint
          ? activeAccounts.find((a) =>
              `${a.name} ${a.bank ?? ""}`.toLowerCase().includes(d.accountHint!.toLowerCase())
            )
          : undefined;
        return { ...d, accountId: acc?.id ?? activeAccounts[0]?.id ?? "" };
      })
    );
  }

  async function saveQuickDrafts() {
    if (!data || !quickDrafts) return;
    setQuickBusy(true);
    setQuickMsg(null);
    const supabase = createClient();
    const today = todayJakarta();
    for (const d of quickDrafts) {
      const accountId = d.accountId || undefined;
      if (d.kind === "expense") {
        const cat = d.categoryHint
          ? data.categories.find((c) =>
              c.name.toLowerCase().includes(d.categoryHint!.toLowerCase())
            )
          : undefined;
        const { error } = await supabase.from("transactions").insert({
          household_id: data.householdId,
          type: "expense",
          amount: -Math.abs(d.amount),
          category_id: cat?.id ?? null,
          account_id: accountId,
          date: today,
          actor: "bersama",
          note: d.note,
          ref_type: "expense",
          created_by: data.userId,
        });
        if (error) {
          setQuickBusy(false);
          setQuickMsg(error.message);
          return;
        }
      } else {
        const { error } = await supabase.from("incomes").insert({
          household_id: data.householdId,
          date: today,
          source_name: d.note,
          recipient: "bersama",
          amount: Math.abs(d.amount),
          account_id: accountId,
          status: "draft",
          note: "Catat cepat",
        });
        if (error) {
          setQuickBusy(false);
          setQuickMsg(error.message);
          return;
        }
      }
    }
    setQuickBusy(false);
    setQuickText("");
    setQuickDrafts(null);
    setQuickMsg(`${quickDrafts.length} catatan tersimpan`);
    reload();
  }

  const animatedHealthScore = useCountUp(extras?.health.score ?? 0);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data || !stats || !extras) return null;

  const nw = data.netWorth;
  const assetsTotal = round2(
    (nw?.accounts_total ?? 0) + (nw?.investments_value ?? 0) + (nw?.receivables_outstanding ?? 0)
  );
  const mainIncome = Math.max(0, round2(stats.income - stats.sideIncome));
  /* Nama household untuk label hero (Library: "Kekayaan bersih
   * — {nama household}"). */
  const householdName =
    data.memberships.find((m) => m.household_id === data.householdId)?.households?.name ?? "";
  /* Angka-angka kartu KPI ala Library. */
  const goalsTotal = sumMoney(
    data.goals.filter((g) => g.status !== "archived"),
    (g) => g.contributed
  );
  const incomeByRecipient = (role: string) =>
    sumMoney(
      data.incomes.filter(
        (i) => i.status === "confirmed" && i.recipient === role && i.date.slice(0, 7) === period
      ),
      (i) => i.amount
    );
  const healthDetail: Record<string, string> = {
    savings:
      stats.income > 0
        ? `Menabung ${Math.round(((stats.income - stats.expense) / stats.income) * 100)}% dari pendapatan`
        : "Belum ada pendapatan periode ini",
    emergency: `${Math.round(data.emergency?.progress_pct ?? 0)}% dari target terkumpul`,
    debt: `Sisa utang ${formatIDR(nw?.debts_outstanding ?? 0)}`,
    cashflow:
      stats.cashflow >= 0
        ? `Surplus ${formatIDR(stats.cashflow)}`
        : `Defisit ${formatIDR(-stats.cashflow)}`,
  };
  const last7Max = Math.max(
    ...stats.last7.map((x) => x.Keluar),
    stats.dailyBudgetLine,
    1
  );
  const todayStr = todayJakarta();

  return (
    <div className="grid gap-4">
      <PageTitle
        title="Dashboard"
        right={
          <select
            aria-label="Filter pemilik/pelaku"
            className="min-h-10 rounded-full border border-[#ccdccf] bg-[#f3f0dd] px-3 py-1.5 text-sm font-semibold text-navy"
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
          >
            <option value="">Semua pemilik</option>
            <option value="suami">{PERSON_LABELS.suami}</option>
            <option value="istri">{PERSON_LABELS.istri}</option>
            <option value="bersama">{PERSON_LABELS.bersama}</option>
          </select>
        }
      />

      {/* Hero kekayaan bersih = PERSIS Library: gradasi fern
          #173d2c → #1f5138 → #2e6b4a bingkai #1f5138, label
          "Kekayaan bersih — {household}", angka 44px, baris
          Aset − utang, pemilih Periode (input bulan) di kanan
          atas, dua kartu kaca Masuk/Keluar membulat 18px, bar
          proporsi, arus kas bersih, tombol Impor Jurnal soft. */}
      <section className="fern-card rounded-[28px] border border-[#1f5138] bg-gradient-to-br from-[#173d2c] via-[#1f5138] to-[#2e6b4a] p-5 text-white">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#b9dfc0]">
              Kekayaan bersih{householdName ? ` — ${householdName}` : ""}
            </p>
            <p className="mt-1 break-words text-[44px] font-extrabold leading-none tracking-tight text-white sm:text-5xl">
              <BigMoney value={nw?.net_worth ?? 0} />
            </p>
            <p className="mt-2 text-sm font-semibold text-[#d8e6d2]">
              Aset {formatIDR(assetsTotal)} − utang {formatIDR(nw?.debts_outstanding ?? 0)}
            </p>
          </div>
          <label className="text-sm font-bold text-white">
            Periode
            <input
              aria-label="Pilih periode"
              type="month"
              className="ml-2 rounded-full border border-white/30 bg-white/95 px-3.5 py-2 font-bold text-[#1e3328]"
              value={period}
              onChange={(e) => setPeriod(e.target.value || currentPeriod())}
            />
          </label>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-[18px] border border-white/15 bg-white/10 p-3.5">
            <p className="text-[13px] font-bold text-[#a8d8b0]">Masuk {periodLabel(period)}</p>
            <p className="break-words text-xl font-extrabold tracking-tight text-white">
              <BigMoney value={stats.income} />
            </p>
            <p className="text-[13px] font-semibold text-[#d8e6d2]">
              Gaji &amp; lain {formatIDR(mainIncome)} • Sampingan {formatIDR(stats.sideIncome)}
            </p>
          </div>
          <div className="rounded-[18px] border border-white/15 bg-white/10 p-3.5">
            <p className="text-[13px] font-bold text-[#f0cf8f]">Keluar</p>
            <p className="break-words text-xl font-extrabold tracking-tight text-white">
              <BigMoney value={stats.expense} />
            </p>
          </div>
        </div>
        {stats.income + stats.expense > 0 && (
          <div
            className="mt-3 flex h-2 overflow-hidden rounded-full bg-white/20"
            aria-label="Proporsi masuk dan keluar"
          >
            <div
              className="cf-progress bg-[#86c79b]"
              style={{ width: `${(stats.income / (stats.income + stats.expense)) * 100}%` }}
            />
            <div
              className="cf-progress bg-[#e0aa6e]"
              style={{ width: `${(stats.expense / (stats.income + stats.expense)) * 100}%` }}
            />
          </div>
        )}
        <p className="mt-2 text-sm font-bold text-white">
          Arus kas bersih: {formatIDR(stats.cashflow)}
        </p>
        <div className="mt-3">
          <Link
            href="/impor"
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-[#cfdcbc] bg-[#e9efdb] px-4 py-2 text-sm font-bold text-[#2c4a36]"
          >
            <FileUp size={16} aria-hidden="true" /> Impor Jurnal
          </Link>
        </div>
      </section>

      {/* Catat cepat — tepat di bawah hero, alur Library: Periksa
          → draf yang bisa diubah → Catat N transaksi. Pendapatan
          masuk sebagai DRAF; pengeluaran langsung tersimpan. */}
      <Card tint="lime" className="p-4 sm:p-5">
        <CardTitle icon={Zap}>Catat cepat</CardTitle>
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Teks catat cepat"
            className={`${inputCls} min-w-40 flex-1`}
            placeholder="makan siang 45rb pakai BCA"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") parseQuick();
            }}
          />
          {voiceOk && (
            <button
              type="button"
              onClick={toggleListen}
              disabled={listening}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold ${
                listening
                  ? "bg-[#f3d9dc] text-[#b93a52]"
                  : "border border-[#cfdcbc] bg-[#e9efdb] text-[#2c4a36]"
              }`}
            >
              <Mic size={16} aria-hidden="true" />
              {listening ? "Mendengar…" : "Suara"}
            </button>
          )}
          <Btn type="button" onClick={parseQuick}>
            Periksa
          </Btn>
        </div>
        <p className="mt-1.5 text-sm font-medium text-slate-500">
          Contoh: gajian 8,5 juta • kopi 25rb; bensin 100 ribu. Pendapatan dari catat cepat
          masuk sebagai draft.
        </p>
        {quickMsg && (
          <p className="feedback-in mt-2 text-sm font-semibold text-[#2c4a36]">{quickMsg}</p>
        )}
        {quickDrafts && quickDrafts.length > 0 && (
          <div className="mt-3 grid gap-2">
            {quickDrafts.map((d, i) => (
              <div
                key={i}
                className="cf-row flex flex-wrap items-center gap-1.5 rounded-[18px] border border-[#d8e2cf] bg-white/85 px-3.5 py-3"
              >
                <button
                  type="button"
                  aria-label={`Ubah jenis draf ${i + 1}`}
                  onClick={() =>
                    setQuickDrafts((prev) =>
                      (prev ?? []).map((x, xi) =>
                        xi === i
                          ? { ...x, kind: x.kind === "income" ? "expense" : "income" }
                          : x
                      )
                    )
                  }
                  className={`rounded-full px-2.5 py-1 text-xs font-extrabold ${
                    d.kind === "income"
                      ? "bg-[#d6e8cc] text-[#1d6b4f]"
                      : "bg-[#f2d7d2] text-[#a8503f]"
                  }`}
                >
                  {d.kind === "income" ? "Masuk" : "Keluar"}
                </button>
                <input
                  aria-label={`Keterangan draf ${i + 1}`}
                  value={d.note}
                  onChange={(e) =>
                    setQuickDrafts((prev) =>
                      (prev ?? []).map((x, xi) =>
                        xi === i ? { ...x, note: e.target.value } : x
                      )
                    )
                  }
                  className="min-w-28 flex-1 rounded-xl border border-[#c9d8c2] bg-[#fdfcf7] px-2.5 py-1.5 text-sm font-semibold text-[#22392c]"
                />
                <input
                  aria-label={`Nominal draf ${i + 1}`}
                  type="number"
                  value={d.amount || ""}
                  onChange={(e) =>
                    setQuickDrafts((prev) =>
                      (prev ?? []).map((x, xi) =>
                        xi === i ? { ...x, amount: Number(e.target.value) } : x
                      )
                    )
                  }
                  className="w-28 rounded-xl border border-[#c9d8c2] bg-[#fdfcf7] px-2.5 py-1.5 text-sm font-bold text-[#22392c]"
                />
                <select
                  aria-label={`Rekening draf ${i + 1}`}
                  value={d.accountId}
                  onChange={(e) =>
                    setQuickDrafts((prev) =>
                      (prev ?? []).map((x, xi) =>
                        xi === i ? { ...x, accountId: e.target.value } : x
                      )
                    )
                  }
                  className="rounded-xl border border-[#c9d8c2] bg-[#fdfcf7] px-2 py-1.5 text-sm font-semibold text-[#22392c]"
                >
                  {data.accounts
                    .filter((a) => a.is_active)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
                <span
                  className={`font-extrabold tracking-tight ${
                    d.kind === "income" ? "text-[#2e7d5b]" : "text-[#b93a52]"
                  }`}
                >
                  {formatIDR(d.amount)}
                </span>
              </div>
            ))}
            <div className="flex gap-2">
              <Btn variant="secondary" type="button" onClick={() => setQuickDrafts(null)}>
                Batal
              </Btn>
              <Btn
                type="button"
                className="flex-1"
                onClick={saveQuickDrafts}
                disabled={quickBusy}
              >
                {quickBusy ? "Menyimpan…" : `Catat ${quickDrafts.length} transaksi`}
              </Btn>
            </div>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card tint="amber" className="p-4 sm:p-5">
          <CardTitle icon={Coins}>Jatah aman hari ini</CardTitle>
          <p className="break-words text-3xl font-extrabold tracking-tight text-navy">
            {formatIDR(extras.allowance.amount)}
          </p>
          <p className="mt-1 text-sm font-medium text-slate-500">
            Aman belanja hari ini sampai {formatIDR(extras.allowance.amount)} — sisa pos
            fleksibel {formatIDR(Math.max(0, extras.flexRemaining))}
            {extras.flexNames.length > 0 ? ` (${extras.flexNames.join(", ")})` : ""} dibagi{" "}
            {extras.allowance.days} hari sampai gajian {formatDate(extras.allowance.payday)}.
          </p>
          {extras.flexRemaining <= 0 && (
            <p className="mt-1 text-sm font-bold text-[#b93a52]">
              Pos fleksibel sudah habis bulan ini.
            </p>
          )}
          {extras.paydayAssumed && (
            <p className="mt-1 text-sm font-medium text-slate-500">
              Gajian diasumsikan tgl 25 (ASUMSI).{" "}
              <Link href="/pengaturan" className="font-bold text-[#2e6b4a]">
                Atur di Pengaturan
              </Link>
            </p>
          )}
        </Card>

        <Card tint="emerald" className="p-4 sm:p-5">
          <CardTitle icon={ShieldCheck}>Skor kesehatan keuangan</CardTitle>
          <div className="flex items-center gap-4">
            <p className="text-5xl font-extrabold tracking-tight text-navy">
              {Math.round(animatedHealthScore)}
              <span className="text-lg font-bold text-slate-500">/100</span>
            </p>
            <div className="min-w-0 flex-1">
              <ProgressBar
                pct={extras.health.score}
                tone={
                  extras.health.score >= 70
                    ? "#2e7d5b"
                    : extras.health.score >= 40
                      ? "#d9a05b"
                      : "#c65b72"
                }
              />
              <p className="mt-1 text-sm font-medium text-slate-500">{extras.health.label}</p>
            </div>
          </div>
          <div className="mt-3 grid gap-2">
            {extras.health.components.map((c) => (
              <div key={c.key}>
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <span className="font-semibold text-navy">{c.label}</span>
                  <span className="font-bold text-navy">
                    {Math.round((c.score * c.weight) / 100)}/{c.weight}
                  </span>
                </div>
                <ProgressBar pct={c.score} />
                <p className="text-sm font-medium text-slate-500">{healthDetail[c.key]}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Streak & level — kartu lime Library dengan chip Flame. */}
      <Card tint="lime" className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-[#f0e0ba] text-[#96690f]">
              <Flame size={20} aria-hidden="true" />
            </span>
            <span>
              <span className="font-bold text-navy">
                {extras.streak} hari mencatat beruntun
              </span>
              <span className="block text-sm font-medium text-slate-500">
                {extras.streak > 0
                  ? "Pertahankan ritmenya"
                  : "Catat transaksi hari ini untuk memulai"}
              </span>
            </span>
          </span>
          <span className="min-w-44 flex-1 sm:max-w-64">
            <span className="flex justify-between gap-2 text-sm">
              <span className="font-bold text-navy">
                Level {extras.level.level} · {extras.level.name}
              </span>
              {extras.level.nextAt !== null && extras.nextName && (
                <span className="font-medium text-slate-500">
                  berikutnya {extras.nextName} {formatIDR(extras.level.nextAt)}
                </span>
              )}
            </span>
            <span className="mt-1 block">
              <ProgressBar pct={extras.level.progressPct} tone="#7fae7a" />
            </span>
          </span>
        </div>
      </Card>

      {/* Ringkasan Pelajar (0014): uang jajan periode ini, total
          disisihkan + persennya, jatah harian, streak mingguan. */}
      {(() => {
        const allowances = data.studentAllowances;
        const latest = allowances[0] ?? null;
        const today = todayJakarta();
        const periodIn = latest
          ? sumMoney(allowances.filter((a) => a.date >= latest.date), (a) => a.amount)
          : 0;
        const periodSaved = latest
          ? sumMoney(
              allowances.filter((a) => a.date >= latest.date),
              (a) => a.saved_amount + a.invested_amount
            )
          : 0;
        const spentSince = latest
          ? sumMoney(
              data.transactions.filter(
                (t) => t.status === "active" && t.type === "expense" && t.date >= latest.date
              ),
              (t) => -t.amount
            )
          : 0;
        const remaining = latest ? Math.max(0, latest.spending_amount - spentSince) : 0;
        const daily = studentDailyAllowance(
          remaining, today, data.studentSettings?.next_allowance_date ?? null
        );
        const streak = weeklySavingStreak(
          [
            ...allowances
              .filter((a) => a.saved_amount + a.invested_amount > 0)
              .map((a) => a.date),
            ...data.transfers.filter((t) => t.purpose === "goal").map((t) => t.date),
          ],
          today
        );
        const enabled = data.studentSettings?.enabled || allowances.length > 0;
        return (
          <Card tint="lime" className="p-4 sm:p-5">
            <CardTitle
              icon={GraduationCap}
              right={
                <Link href="/pelajar" className="text-sm font-extrabold text-[#155c44] underline">
                  Buka Pelajar
                </Link>
              }
            >
              Ringkasan Pelajar
            </CardTitle>
            {enabled ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div>
                  <p className="text-sm font-bold text-[#42513f]">Uang jajan periode ini</p>
                  <p className="text-xl font-extrabold text-navy">{formatIDR(periodIn)}</p>
                </div>
                <div>
                  <p className="text-sm font-bold text-[#42513f]">
                    Disisihkan{periodIn > 0 ? ` (${Math.round((periodSaved / periodIn) * 100)}%)` : ""}
                  </p>
                  <p className="text-xl font-extrabold text-navy">{formatIDR(periodSaved)}</p>
                </div>
                <div>
                  <p className="text-sm font-bold text-[#42513f]">Jatah harian tersisa</p>
                  <p className="text-xl font-extrabold text-navy">{formatIDR(daily.amount)}</p>
                </div>
                <div>
                  <p className="text-sm font-bold text-[#42513f]">Streak menabung</p>
                  <p className="text-xl font-extrabold text-navy">{streak} minggu</p>
                </div>
              </div>
            ) : (
              <p className="text-sm font-medium text-slate-500">
                Masih pelajar dan hidup dari uang jajan? Sisihkan tabungan dan
                investasi dulu saat uang masuk, sisanya jadi jatah harian.
              </p>
            )}
          </Card>
        );
      })()}

      {data.accounts.length === 0 && (
        <Card tint="sky" className="p-4 sm:p-5">
          <CardTitle icon={Wallet}>Mulai dari sini</CardTitle>
          <p className="text-sm font-medium text-slate-500">
            Tambah rekening, lalu catat pendapatan — alokasi berjalan otomatis.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/rekening"
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-gradient-to-br from-[#263b2e] to-[#16241b] px-4 py-2 text-sm font-bold text-white"
            >
              <Plus size={16} aria-hidden="true" /> Tambah rekening
            </Link>
            <Link
              href="/pengaturan"
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-[#cfdcbc] bg-[#e9efdb] px-4 py-2 text-sm font-bold text-[#2c4a36]"
            >
              Atur nama suami &amp; istri
            </Link>
          </div>
        </Card>
      )}

      {/* Grid KPI = PERSIS Library (label, tinta, sub sama). */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          tint="sky"
          label="Saldo rekening"
          value={formatIDR(nw?.accounts_total ?? 0)}
          sub={`${data.accounts.filter((a) => a.is_active).length} rekening aktif`}
        />
        <StatCard
          tint="violet"
          label="Sisa anggaran"
          value={formatIDR(stats.budgetRemaining)}
          sub={periodLabel(period)}
        />
        <StatCard
          tint="amber"
          label="Dana darurat"
          value={formatIDR(data.emergency?.balance ?? 0)}
          sub={
            (data.emergency?.target_amount ?? 0) > 0
              ? `${Math.round(data.emergency?.progress_pct ?? 0)}% dari ${formatIDR(data.emergency?.target_amount ?? 0)}`
              : "Target belum diatur"
          }
        />
        <StatCard
          tint="teal"
          label="Portofolio"
          value={formatIDR(stats.invValue)}
          sub={`P/L berjalan ${formatIDR(stats.invPl)}`}
        />
        <StatCard
          tint="rose"
          label="Total utang"
          value={formatIDR(nw?.debts_outstanding ?? 0)}
          sub={`${data.debts.filter((d) => d.outstanding > 0).length} utang berjalan`}
        />
        <StatCard
          tint="pink"
          label="Piutang"
          value={formatIDR(nw?.receivables_outstanding ?? 0)}
          sub={`${data.receivables.filter((r) => r.status === "active" && r.outstanding > 0).length} talangan berjalan`}
        />
        <StatCard
          tint="indigo"
          label="Tabungan tujuan"
          value={formatIDR(goalsTotal)}
          sub={`${data.goals.length} tujuan`}
        />
        <StatCard
          tint="emerald"
          label={`Masuk dari ${PERSON_LABELS.suami}`}
          value={formatIDR(incomeByRecipient("suami"))}
        />
        <StatCard
          tint="pink"
          label={`Masuk dari ${PERSON_LABELS.istri}`}
          value={formatIDR(incomeByRecipient("istri"))}
        />
      </div>

      {data.notifications.length > 0 && (
        <Card tint="amber" className="p-4 sm:p-5">
          <CardTitle icon={Bell}>Pengingat</CardTitle>
          <div className="grid gap-2">
            {data.notifications.slice(0, 6).map((n) => (
              <Link
                key={n.id}
                href="/notifikasi"
                className="rounded-2xl border border-[#eadbb8] bg-[#fdfcf7]/85 px-3.5 py-3 text-left text-sm font-semibold text-navy"
              >
                {n.title}
                {n.body ? ` — ${n.body}` : ""}
              </Link>
            ))}
          </div>
        </Card>
      )}

      {/* Pengeluaran 7 hari terakhir = batang CSS Library
          (cf-bar membulat penuh, hari ini amber #d9a05b, hari
          lain #9dbb96, garis batas putus-putus #c08a4a). */}
      <Card tint="amber" className="p-4 sm:p-5">
        <CardTitle icon={BarChart3}>Pengeluaran 7 hari terakhir</CardTitle>
        <div className="rounded-[18px] bg-[#fdfcf7]/85 p-3.5">
          <div className="relative h-28">
            {stats.dailyBudgetLine > 0 && (
              <div
                className="absolute inset-x-0 border-t-2 border-dashed border-[#c08a4a]"
                style={{ bottom: `${(stats.dailyBudgetLine / last7Max) * 100}%` }}
                aria-hidden="true"
              />
            )}
            <div className="flex h-full items-end gap-2">
              {stats.last7.map((x, xi) => {
                const isToday = x.date === todayStr;
                return (
                  <div
                    key={x.date}
                    className="flex h-full flex-1 items-end justify-center"
                    title={`${x.day} • ${formatIDR(x.Keluar)}`}
                  >
                    <div
                      className={`cf-bar w-full max-w-9 rounded-full ${isToday ? "bg-[#d9a05b]" : "bg-[#9dbb96]"}`}
                      style={{
                        height: `${Math.max(3, (x.Keluar / last7Max) * 100)}%`,
                        animationDelay: `${xi * 55}ms`,
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-2 flex gap-2">
            {stats.last7.map((x) => {
              const isToday = x.date === todayStr;
              return (
                <p
                  key={x.date}
                  className={`flex-1 text-center text-xs ${
                    isToday
                      ? "font-extrabold tracking-tight text-[#a8742c]"
                      : "font-semibold text-slate-500"
                  }`}
                >
                  {x.day}
                </p>
              );
            })}
          </div>
        </div>
        <p className="mt-2 text-sm text-slate-500">
          Hari ini {formatIDR(stats.last7[6]?.Keluar ?? 0)}
          {stats.dailyBudgetLine > 0
            ? ` • batas harian ±${formatIDR(stats.dailyBudgetLine)}`
            : ""}
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Tren = BarChart Library: batang membulat 8px, Masuk
            #4a9a6d, Keluar #d29a63, kisi #bccfb2, panel #fdfcf7. */}
        <Card tint="cyan" className="p-4 sm:p-5">
          <CardTitle icon={BarChart3}>Pendapatan vs pengeluaran</CardTitle>
          <div className="chart-in rounded-2xl bg-[#fdfcf7] p-2">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={stats.trend}>
                <CartesianGrid stroke="#bccfb2" strokeDasharray="3 3" />
                <XAxis
                  dataKey="period"
                  tick={{ fill: "#42584a", fontWeight: 700 }}
                />
                <YAxis
                  tickFormatter={(v: number) => formatIDRShort(v)}
                  width={52}
                  tick={{ fill: "#42584a", fontWeight: 700 }}
                />
                <Tooltip
                  formatter={(v: number) => formatIDR(v)}
                  contentStyle={{
                    borderRadius: 14,
                    border: "1px solid #c9d8c2",
                    background: "#fdfcf7",
                    boxShadow: "0 8px 24px rgba(31,61,44,.10)",
                  }}
                />
                <Legend />
                <Bar dataKey="Masuk" fill="#4a9a6d" radius={[8, 8, 8, 8]} animationDuration={650} />
                <Bar dataKey="Keluar" fill="#d29a63" radius={[8, 8, 8, 8]} animationDuration={650} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card tint="violet" className="p-4 sm:p-5">
          <CardTitle icon={PiggyBank}>Alokasi {periodLabel(period)}</CardTitle>
          {stats.usage.every((u) => u.allocated === 0) ? (
            <p className="rounded-[18px] border border-dashed border-[#bccfb2] bg-white/90 px-4 py-6 text-center text-sm font-semibold text-[#51665a]">
              Belum ada alokasi. Konfirmasi pendapatan dulu.
            </p>
          ) : (
            <>
              <div className="grid gap-2">
                {stats.usage
                  .filter((u) => u.allocated > 0)
                  .map((u) => (
                    <div key={u.category_id}>
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="font-semibold text-navy">{u.category_name}</span>
                        <span className="font-bold text-navy">{formatIDR(u.allocated)}</span>
                      </div>
                      <ProgressBar
                        pct={stats.income > 0 ? (u.allocated / stats.income) * 100 : 0}
                        tone={u.color ?? "#2e7d5b"}
                      />
                    </div>
                  ))}
              </div>
              <div className="mt-3 grid gap-2">
                {stats.usage.map((u) => (
                  <div
                    key={u.category_id}
                    className="cf-row flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-[#d8e2cf] bg-white/85 px-3.5 py-3"
                  >
                    <span className="min-w-0">
                      <span className="font-bold text-navy">{u.category_name}</span>{" "}
                      <Badge>{u.percentage}%</Badge>
                      <span className="block text-sm font-medium text-slate-500">
                        Terpakai {formatIDR(u.spent)} dari {formatIDR(u.allocated)}
                      </span>
                    </span>
                    <span
                      className={`font-extrabold tracking-tight ${
                        u.remaining < 0 ? "text-[#b93a52]" : "text-[#2e7d5b]"
                      }`}
                    >
                      {formatIDR(u.remaining)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
