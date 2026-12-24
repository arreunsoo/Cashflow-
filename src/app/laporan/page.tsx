"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import {
  Btn, Card, CardTitle, EmptyState, ErrorState, Field, PageTitle, StatCard, inputCls,
} from "@/components/ui";
import { BarChart3, Goal, Landmark, PiggyBank, Sprout, Users } from "lucide-react";
import { currentPeriod, formatIDR, formatPct, shiftPeriod, todayJakarta } from "@/lib/format";
import { PERSON_LABELS } from "@/lib/helpers";
import { round2, sumMoney } from "@/lib/calc";
import { exportCSV, exportPDF, exportXLSX } from "@/lib/export";

type RangeKind = "day" | "week" | "month" | "quarter" | "last3" | "year" | "custom";

export default function LaporanPage() {
  const { data, loading, error, reload } = useData();
  const [kind, setKind] = useState<RangeKind>("month");
  const [from, setFrom] = useState(currentPeriod() + "-01");
  const [to, setTo] = useState(todayJakarta());

  const range = useMemo(() => {
    const now = new Date();
    if (kind === "day") {
      const t = todayJakarta();
      return { from: t, to: t, label: `Hari ini (${t})` };
    }
    if (kind === "week") {
      const d = new Date(now.getTime() - 6 * 24 * 3600 * 1000);
      const f = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return { from: f, to: todayJakarta(), label: "7 hari terakhir (mingguan)" };
    }
    if (kind === "quarter") {
      const q = Math.floor(now.getMonth() / 3);
      const p = `${now.getFullYear()}-${String(q * 3 + 1).padStart(2, "0")}`;
      return { from: `${p}-01`, to: todayJakarta(), label: `Triwulan ini (Q${q + 1} ${now.getFullYear()})` };
    }
    if (kind === "month") {
      const p = currentPeriod();
      return { from: `${p}-01`, to: todayJakarta(), label: `Bulan ini (${p})` };
    }
    if (kind === "last3") {
      const p = shiftPeriod(currentPeriod(), -2);
      return { from: `${p}-01`, to: todayJakarta(), label: "3 bulan terakhir" };
    }
    if (kind === "year") {
      return { from: `${now.getFullYear()}-01-01`, to: todayJakarta(), label: `Tahun ${now.getFullYear()}` };
    }
    return { from, to, label: `${from} s.d. ${to}` };
  }, [kind, from, to]);

  const report = useMemo(() => {
    if (!data) return null;
    const tx = data.transactions.filter(
      (t) => t.status === "active" && t.date >= range.from && t.date <= range.to
    );
    const sum = (fn: (t: (typeof tx)[number]) => boolean, f: (t: (typeof tx)[number]) => number) =>
      sumMoney(tx.filter(fn), f);
    const incomeByPerson = (["suami", "istri", "bersama"] as const).map((p) => ({
      person: p,
      total: sum((t) => t.type === "income" && t.actor === p, (t) => t.amount),
    }));
    const totalIncome = sum((t) => t.type === "income", (t) => t.amount);
    const expenseByCategory = data.categories.map((c) => ({
      name: c.name,
      total: sum((t) => t.type === "expense" && t.category_id === c.id, (t) => -t.amount),
    })).filter((x) => x.total > 0);
    const totalExpense = sum((t) => t.type === "expense", (t) => -t.amount);
    const debtInterest = sumMoney(
      data.debtPayments.filter((p) => p.date >= range.from && p.date <= range.to),
      (p) => p.interest_amount
    );
    const invIncome = sumMoney(
      data.investmentIncome.filter((i) => i.date >= range.from && i.date <= range.to),
      (i) => i.amount
    );
    const realized = sumMoney(
      data.investmentTx.filter((t) => t.date >= range.from && t.date <= range.to),
      (t) => t.realized_pl ?? 0
    );
    // Pemasukan sampingan per stream: dari incomes terkonfirmasi
    // (source_kind='sampingan'), dikelompokkan per nama stream.
    const sideByStream = Object.values(
      data.incomes
        .filter(
          (i) =>
            i.source_kind === "sampingan" && i.status === "confirmed" &&
            i.date >= range.from && i.date <= range.to
        )
        .reduce<Record<string, { name: string; total: number }>>((acc, i) => {
          acc[i.source_name] = {
            name: i.source_name,
            total: round2((acc[i.source_name]?.total ?? 0) + i.amount),
          };
          return acc;
        }, {})
    ).sort((a, b) => b.total - a.total);
    const sideTotal = sumMoney(sideByStream, (x) => x.total);
    return {
      incomeByPerson, totalIncome, expenseByCategory, totalExpense,
      cashflow: totalIncome - totalExpense,
      debtInterest, invIncome, realized,
      sideByStream, sideTotal,
    };
  }, [data, range]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data || !report) return null;

  const usagePeriod = data.usage.filter((u) => u.period === currentPeriod());

  const sheets = [
    {
      name: "Ringkasan",
      headers: ["Item", "Nominal"],
      rows: [
        ["Total pendapatan", report.totalIncome],
        ["Total pengeluaran", report.totalExpense],
        ["Arus kas bersih", report.cashflow],
        ["Bunga utang dibayar", report.debtInterest],
        ["Dividen & kupon diterima", report.invIncome],
        ["Realized P/L investasi", report.realized],
        ["Kekayaan bersih saat ini", data.netWorth?.net_worth ?? 0],
      ] as unknown[][],
    },
    {
      name: "Pendapatan per orang",
      headers: ["Penerima", "Total"],
      rows: report.incomeByPerson.map((x) => [PERSON_LABELS[x.person], x.total]) as unknown[][],
    },
    {
      name: "Sampingan per stream",
      headers: ["Stream", "Total terkonfirmasi"],
      rows: report.sideByStream.map((x) => [x.name, x.total]) as unknown[][],
    },
    {
      name: "Pengeluaran per pos",
      headers: ["Pos anggaran", "Total"],
      rows: report.expenseByCategory.map((x) => [x.name, x.total]) as unknown[][],
    },
    {
      name: "Rekening",
      headers: ["Rekening", "Saldo"],
      rows: data.accounts.map((a) => [a.name, a.balance]) as unknown[][],
    },
    {
      name: "Anggaran vs realisasi",
      headers: ["Pos anggaran", "Teralokasi", "Realisasi", "Sisa"],
      rows: usagePeriod.map((u) => [u.category_name, u.allocated, u.spent, u.remaining]) as unknown[][],
    },
    {
      name: "Investasi & utang",
      headers: ["Item", "Nominal"],
      rows: [
        ["Nilai investasi (pasar/cost basis)", data.netWorth?.investments_value ?? 0],
        ["Dividen & kupon (rentang)", report.invIncome],
        ["Realized P/L (rentang)", report.realized],
        ["Sisa utang", data.netWorth?.debts_outstanding ?? 0],
        ["Bunga utang dibayar (rentang)", report.debtInterest],
        ["Dana darurat", data.emergency?.balance ?? 0],
        ["Target dana darurat", data.emergency?.target_amount ?? 0],
      ] as unknown[][],
    },
    {
      name: "Tujuan",
      headers: ["Tujuan", "Target", "Terkumpul", "Progress %"],
      rows: data.goals.map((g) => [g.name, g.target_amount, g.contributed, g.progress_pct ?? 0]) as unknown[][],
    },
  ];

  return (
    <div>
      <PageTitle
        title="Laporan"
        right={
          <div className="flex flex-wrap gap-2">
            <Btn
              variant="secondary"
              className="min-h-[38px] px-4 text-xs"
              onClick={() =>
                exportCSV("laporan-ringkasan.csv", sheets[0].headers, sheets[0].rows)
              }
            >
              CSV
            </Btn>
            <Btn
              variant="secondary"
              className="min-h-[38px] px-4 text-xs"
              onClick={() => exportXLSX("laporan-cashflow.xlsx", sheets)}
            >
              XLSX
            </Btn>
            <Btn
              variant="secondary"
              className="min-h-[38px] px-4 text-xs"
              onClick={() =>
                exportPDF("laporan-cashflow.pdf", `Laporan Cashflow — ${range.label}`, sheets[0].headers, sheets[0].rows)
              }
            >
              PDF
            </Btn>
          </div>
        }
      />

      <Card tint="tinted" className="mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Rentang laporan">
            <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as RangeKind)}>
              <option value="day">Harian (hari ini)</option>
              <option value="week">Mingguan (7 hari)</option>
              <option value="month">Bulanan (bulan ini)</option>
              <option value="quarter">Triwulan ini</option>
              <option value="last3">3 bulan terakhir</option>
              <option value="year">Tahunan (tahun ini)</option>
              <option value="custom">Kustom</option>
            </select>
          </Field>
          {kind === "custom" && (
            <>
              <Field label="Dari tanggal">
                <input className={inputCls} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </Field>
              <Field label="Sampai tanggal">
                <input className={inputCls} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </>
          )}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard tint="emerald" label="Total pendapatan" value={formatIDR(report.totalIncome)} />
        <StatCard tint="rose" label="Total pengeluaran" value={formatIDR(report.totalExpense)} />
        <StatCard tint="blue" label="Arus kas bersih" value={formatIDR(report.cashflow)} />
        <StatCard tint="violet" label="Kekayaan bersih" value={formatIDR(data.netWorth?.net_worth ?? 0)} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card tint="emerald" className="p-5">
          <CardTitle icon={Users}>Pendapatan per penerima</CardTitle>
          <div className="space-y-2">
            {report.incomeByPerson.map((x) => (
              <div key={x.person} className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                <span className="font-medium text-navy">{PERSON_LABELS[x.person]}</span>
                <span className="font-bold text-navy">{formatIDR(x.total)}</span>
              </div>
            ))}
            <p className="text-xs text-slate-500">
              Total = gabungan ketiganya; sumber tetap per orang.
            </p>
          </div>
        </Card>

        <Card tint="amber" className="p-5">
          <CardTitle icon={Sprout}>Pemasukan sampingan per stream</CardTitle>
          {report.sideByStream.length === 0 ? (
            <p className="text-sm text-slate-500">Belum ada sampingan terkonfirmasi pada rentang ini.</p>
          ) : (
            <div className="space-y-2">
              {report.sideByStream.map((x) => (
                <div key={x.name} className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                  <span className="font-medium text-navy">{x.name}</span>
                  <span className="font-bold text-navy">{formatIDR(x.total)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-amber-900/10 px-3 pt-2 text-sm">
                <span className="font-semibold text-navy">Total sampingan</span>
                <span className="font-bold text-navy">{formatIDR(report.sideTotal)}</span>
              </div>
            </div>
          )}
        </Card>

        <Card tint="rose" className="p-5">
          <CardTitle icon={BarChart3}>Pengeluaran per pos anggaran</CardTitle>
          {report.expenseByCategory.length === 0 ? (
            <EmptyState>Tidak ada pengeluaran pada rentang ini.</EmptyState>
          ) : (
            <div className="space-y-2">
              {report.expenseByCategory.map((x) => (
                <div key={x.name} className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                  <span className="font-medium text-navy">{x.name}</span>
                  <span className="font-bold text-navy">{formatIDR(x.total)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card tint="violet" className="p-5">
          <CardTitle icon={PiggyBank}>Anggaran vs realisasi — periode berjalan</CardTitle>
          {usagePeriod.length === 0 ? (
            <EmptyState>Belum ada data periode berjalan.</EmptyState>
          ) : (
            <div className="space-y-2">
              {usagePeriod.map((u) => (
                <div key={u.category_id} className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                  <span className="font-medium text-navy">{u.category_name}</span>
                  <span className="text-slate-600">
                    {formatIDR(u.spent)} / {formatIDR(u.allocated)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card tint="blue" className="p-5">
          <CardTitle icon={Landmark}>Ringkasan aset, investasi &amp; utang</CardTitle>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Saldo semua rekening</span>
              <b>{formatIDR(data.netWorth?.accounts_total ?? 0)}</b>
            </div>
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Nilai pasar investasi</span>
              <b>{formatIDR(data.netWorth?.investments_value ?? 0)}</b>
            </div>
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Dana darurat (di dalam rekening)</span>
              <b>{formatIDR(data.emergency?.balance ?? 0)} ({formatPct(data.emergency?.progress_pct ?? 0, 0)})</b>
            </div>
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Sisa utang</span>
              <b>{formatIDR(data.netWorth?.debts_outstanding ?? 0)}</b>
            </div>
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Bunga utang dibayar (rentang)</span>
              <b>{formatIDR(report.debtInterest)}</b>
            </div>
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Dividen &amp; kupon (rentang)</span>
              <b>{formatIDR(report.invIncome)}</b>
            </div>
            <div className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5">
              <span>Realized P/L (rentang)</span>
              <b>{formatIDR(report.realized)}</b>
            </div>
          </div>
        </Card>

        <Card tint="emerald" className="p-5">
          <CardTitle icon={Goal}>Tujuan keuangan</CardTitle>
          {data.goals.length === 0 ? (
            <EmptyState>Belum ada tujuan keuangan.</EmptyState>
          ) : (
            <div className="space-y-2">
              {data.goals.map((g) => (
                <div key={g.id} className="flex justify-between anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                  <span className="font-medium text-navy">{g.name}</span>
                  <span className="text-slate-600">
                    {formatIDR(g.contributed)} / {formatIDR(g.target_amount)} ({formatPct(g.progress_pct ?? 0, 0)})
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
