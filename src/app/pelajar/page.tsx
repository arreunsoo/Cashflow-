"use client";

/**
 * MODE PELAJAR (0014) — uang jajan dengan alur "sisihkan dulu":
 * tabungan + investasi dipisah di awal saat uang masuk, sisanya
 * jatah jajan harian. Target memakai Tujuan existing, investasi
 * memakai instrumen existing — satu sumber kebenaran, tanpa
 * mengganggu alokasi keluarga.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Coins, Flame, Goal, GraduationCap, PiggyBank, Plus, Sparkles,
  TrendingUp, Trophy,
} from "lucide-react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, BigMoney, Btn, Card, CardTitle, Dialog, EditButton, EmptyState,
  ErrorState, Field, FormError, FormSuccess, PageTitle, ProgressBar,
  StatCard, inputCls,
} from "@/components/ui";
import { formatDate, formatIDR, formatPct, todayJakarta } from "@/lib/format";
import {
  STUDENT_ALLOCATION_DEFAULT, STUDENT_ALLOCATION_KEYS, compoundWeekly,
  progressPct, savingGoalSimulation, studentAllocationSplit,
  studentAllocationValid, studentDailyAllowance, sumMoney,
  weeklySavingStreak, type StudentAllocation,
} from "@/lib/calc";
import type { StudentAllowance, StudentChallenge, StudentSource } from "@/lib/types";

const SOURCE_LABELS: Record<StudentSource, string> = {
  orang_tua: "Orang tua",
  usaha: "Usaha",
  beasiswa: "Beasiswa",
  lainnya: "Lainnya",
};

const ALLOC_LABELS: Record<keyof StudentAllocation, string> = {
  tabungan: "Tabungan",
  investasi: "Investasi",
  jajan: "Jajan",
  transport: "Transport",
  sekolah: "Keperluan sekolah",
  berbagi: "Berbagi",
};

const CHALLENGE_PRESETS = [
  { key: "sisih-5rb-30hari", title: "Sisihkan Rp5.000/hari selama 30 hari", target: 150000 },
  { key: "tabung-10rb-12minggu", title: "Tabung Rp10.000/minggu selama 12 minggu", target: 120000 },
  { key: "investasi-pertama", title: "Investasi pertama Rp50.000", target: 50000 },
  { key: "dana-darurat-mini", title: "Dana darurat mini Rp200.000", target: 200000 },
];

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function addMonths(iso: string, months: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export default function PelajarPage() {
  const { data, loading, error, reload } = useData();
  const today = todayJakarta();
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    "allowance" | "settings" | "goal" | "contribute" | "editAllowance" | null
  >(null);

  // Form uang jajan
  const [aAmount, setAAmount] = useState("");
  const [aSource, setASource] = useState<StudentSource>("orang_tua");
  const [aDate, setADate] = useState(today);
  const [aAccount, setAAccount] = useState("");
  const [aNote, setANote] = useState("");

  // Form pengaturan
  const [pct, setPct] = useState<StudentAllocation>(STUDENT_ALLOCATION_DEFAULT);
  const [frequency, setFrequency] = useState<"weekly" | "monthly">("weekly");
  const [nextDate, setNextDate] = useState("");
  const [spendAcc, setSpendAcc] = useState("");
  const [saveAcc, setSaveAcc] = useState("");
  const [invAcc, setInvAcc] = useState("");
  const [weeklyTarget, setWeeklyTarget] = useState("");

  // Target & kontribusi
  const [gName, setGName] = useState("");
  const [gAmount, setGAmount] = useState("");
  const [gAccount, setGAccount] = useState("");
  const [cGoalId, setCGoalId] = useState("");
  const [cAmount, setCAmount] = useState("");

  // Simulator investasi pemula
  const [simWeekly, setSimWeekly] = useState("25000");
  const [simReturn, setSimReturn] = useState("8");
  const [simYears, setSimYears] = useState("3");

  // Edit catatan uang jajan (metadata; nominal lewat hapus + catat ulang)
  const [editing, setEditing] = useState<StudentAllowance | null>(null);
  const [eSource, setESource] = useState<StudentSource>("orang_tua");
  const [eDate, setEDate] = useState(today);
  const [eNote, setENote] = useState("");

  const [challengeProgress, setChallengeProgress] = useState<Record<string, string>>({});

  const derived = useMemo(() => {
    if (!data) return null;
    const settings = data.studentSettings;
    const alloc: StudentAllocation = settings
      ? {
          tabungan: settings.pct_tabungan,
          investasi: settings.pct_investasi,
          jajan: settings.pct_jajan,
          transport: settings.pct_transport,
          sekolah: settings.pct_sekolah,
          berbagi: settings.pct_berbagi,
        }
      : STUDENT_ALLOCATION_DEFAULT;
    const allowances = data.studentAllowances;
    const latest = allowances[0] ?? null;
    const periodStart = latest?.date ?? today.slice(0, 8) + "01";
    const periodAllowances = allowances.filter((a) => a.date >= periodStart);
    const periodIn = sumMoney(periodAllowances, (a) => a.amount);
    const periodSaved = sumMoney(
      periodAllowances, (a) => a.saved_amount + a.invested_amount
    );
    const spentSince = latest
      ? sumMoney(
          data.transactions.filter(
            (t) => t.status === "active" && t.type === "expense" && t.date >= latest.date
          ),
          (t) => -t.amount
        )
      : 0;
    const spentToday = sumMoney(
      data.transactions.filter(
        (t) => t.status === "active" && t.type === "expense" && t.date === today
      ),
      (t) => -t.amount
    );
    const remainingSpendable = latest
      ? Math.max(0, latest.spending_amount - spentSince)
      : 0;
    const nextAllowance =
      settings?.next_allowance_date ??
      (latest
        ? settings?.frequency === "monthly"
          ? addMonths(latest.date, 1)
          : addDays(latest.date, 7)
        : null);
    const daily = studentDailyAllowance(remainingSpendable, today, nextAllowance);
    const savingDates = [
      ...allowances.filter((a) => a.saved_amount + a.invested_amount > 0).map((a) => a.date),
      ...data.transfers.filter((t) => t.purpose === "goal").map((t) => t.date),
    ];
    const streak = weeklySavingStreak(savingDates, today);
    const invCost = sumMoney(data.positions, (p) => p.cost_basis);
    const invValue = sumMoney(data.positions, (p) => p.market_value ?? p.cost_basis);
    const invDeposits = sumMoney(
      data.investmentTx.filter((t) => t.action === "buy"),
      (t) => t.quantity * t.price + t.fee
    );
    return {
      settings, alloc, latest, periodIn, periodSaved,
      savedPct: periodIn > 0 ? (periodSaved / periodIn) * 100 : 0,
      remainingSpendable, nextAllowance, daily, spentToday, streak,
      invCost, invValue, invPl: invValue - invCost, invDeposits,
    };
  }, [data, today]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data || !derived) return null;

  const activeAccounts = data.accounts.filter((a) => a.is_active);
  const accountName = (id: string | null) =>
    data.accounts.find((a) => a.id === id)?.name ?? "Belum diatur";
  const preview = studentAllocationSplit(Number(aAmount) || 0, derived.alloc);
  const sim = compoundWeekly(
    Number(simWeekly) || 0, Number(simReturn) || 0, Number(simYears) || 0
  );
  const weekly = Number(derived.settings?.weekly_saving_target ?? 0) || 0;

  function openSettings() {
    const s = derived!.settings;
    setPct(derived!.alloc);
    setFrequency(s?.frequency ?? "weekly");
    setNextDate(s?.next_allowance_date ?? "");
    setSpendAcc(s?.spending_account_id ?? activeAccounts[0]?.id ?? "");
    setSaveAcc(s?.savings_account_id ?? "");
    setInvAcc(s?.investment_account_id ?? "");
    setWeeklyTarget(s?.weekly_saving_target ? String(s.weekly_saving_target) : "");
    setFormError(null);
    setDialog("settings");
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!studentAllocationValid(pct)) {
      return setFormError("Total alokasi harus tepat 100%.");
    }
    setBusy(true); setFormError(null);
    const { error } = await createClient().from("student_settings").upsert({
      household_id: data!.householdId,
      enabled: true,
      frequency,
      next_allowance_date: nextDate || null,
      pct_tabungan: pct.tabungan, pct_investasi: pct.investasi,
      pct_jajan: pct.jajan, pct_transport: pct.transport,
      pct_sekolah: pct.sekolah, pct_berbagi: pct.berbagi,
      spending_account_id: spendAcc || null,
      savings_account_id: saveAcc || null,
      investment_account_id: invAcc || null,
      weekly_saving_target: weeklyTarget ? Number(weeklyTarget) : null,
      updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setMsg("Mode Pelajar aktif. Alokasi tersimpan.");
    reload();
  }

  async function recordAllowance(e: React.FormEvent) {
    e.preventDefault();
    const account = aAccount || derived!.settings?.spending_account_id || activeAccounts[0]?.id;
    if (!account) return setFormError("Buat rekening dulu di menu Rekening.");
    setBusy(true); setFormError(null);
    const supabase = createClient();
    const { error } = await supabase.rpc("record_student_allowance", {
      p_household: data!.householdId,
      p_date: aDate,
      p_source: aSource,
      p_amount: Number(aAmount),
      p_account: account,
      p_savings_account: derived!.settings?.savings_account_id ?? null,
      p_investment_account: derived!.settings?.investment_account_id ?? null,
      p_allocation: derived!.alloc,
      p_note: aNote || null,
    });
    if (!error) {
      // Tanggal uang berikutnya maju otomatis sesuai frekuensi.
      const next =
        derived!.settings?.frequency === "monthly"
          ? addMonths(aDate, 1)
          : addDays(aDate, 7);
      await supabase.from("student_settings").upsert({
        household_id: data!.householdId,
        enabled: true,
        frequency: derived!.settings?.frequency ?? "weekly",
        next_allowance_date: next,
        pct_tabungan: derived!.alloc.tabungan,
        pct_investasi: derived!.alloc.investasi,
        pct_jajan: derived!.alloc.jajan,
        pct_transport: derived!.alloc.transport,
        pct_sekolah: derived!.alloc.sekolah,
        pct_berbagi: derived!.alloc.berbagi,
        spending_account_id: derived!.settings?.spending_account_id ?? account,
        savings_account_id: derived!.settings?.savings_account_id ?? null,
        investment_account_id: derived!.settings?.investment_account_id ?? null,
        weekly_saving_target: derived!.settings?.weekly_saving_target ?? null,
        updated_at: new Date().toISOString(),
      });
    }
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null);
    setAAmount(""); setANote("");
    setMsg(
      `Tercatat. ${formatIDR(preview.disisihkan)} langsung disisihkan, ` +
      `${formatIDR(preview.bolehDipakai)} jadi jatahmu.`
    );
    reload();
  }

  async function addGoal(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setFormError(null);
    const { error } = await createClient().from("financial_goals").insert({
      household_id: data!.householdId,
      name: gName,
      target_amount: Number(gAmount),
      account_id: gAccount || derived!.settings?.savings_account_id || null,
      priority: 1,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null); setGName(""); setGAmount("");
    setMsg("Target tabungan dibuat.");
    reload();
  }

  async function contribute(e: React.FormEvent) {
    e.preventDefault();
    const from =
      derived!.settings?.spending_account_id || activeAccounts[0]?.id;
    if (!from || !cGoalId) return setFormError("Pilih target dan rekening dulu.");
    setBusy(true); setFormError(null);
    const { error } = await createClient().rpc("contribute_goal", {
      p_goal_id: cGoalId,
      p_from_account: from,
      p_amount: Number(cAmount),
      p_date: today,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null); setCAmount("");
    setMsg("Setoran tabungan tercatat. Streak-mu terjaga.");
    reload();
  }

  async function startChallenge(preset: (typeof CHALLENGE_PRESETS)[number]) {
    setBusy(true); setFormError(null);
    const { error } = await createClient().from("student_challenges").insert({
      household_id: data!.householdId,
      challenge_key: preset.key,
      title: preset.title,
      target_amount: preset.target,
      started_at: today,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setMsg("Tantangan dimulai. Pelan-pelan saja, yang penting jalan.");
    reload();
  }

  async function addChallengeProgress(ch: StudentChallenge) {
    const add = Number(challengeProgress[ch.id]) || 0;
    if (add <= 0) return;
    const next = ch.progress_amount + add;
    const done = next >= ch.target_amount;
    const { error } = await createClient()
      .from("student_challenges")
      .update({
        progress_amount: next,
        status: done ? "completed" : "active",
        completed_at: done ? today : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", ch.id);
    if (error) return setFormError(error.message);
    setChallengeProgress((p) => ({ ...p, [ch.id]: "" }));
    setMsg(done ? "Tantangan selesai. Kerja bagus!" : "Progres tantangan tercatat.");
    reload();
  }

  async function abandonChallenge(ch: StudentChallenge) {
    await createClient()
      .from("student_challenges")
      .update({ status: "abandoned", updated_at: new Date().toISOString() })
      .eq("id", ch.id);
    reload();
  }

  async function saveEditAllowance(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true); setFormError(null);
    const { error } = await createClient()
      .from("student_allowances")
      .update({
        source: eSource, date: eDate, note: eNote || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", editing.id);
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(null); setEditing(null);
    reload();
  }

  async function deleteAllowance(a: StudentAllowance) {
    if (!window.confirm("Hapus catatan uang jajan ini? Transaksi dan sisihannya dibalikkan.")) return;
    const { error } = await createClient().rpc("delete_student_allowance", { p_id: a.id });
    if (error) return setFormError(error.message);
    setMsg("Catatan uang jajan dihapus dan saldonya dibalikkan.");
    reload();
  }

  const overDaily = derived.daily.amount > 0 && derived.spentToday > derived.daily.amount;
  const activeChallenges = data.studentChallenges.filter((c) => c.status === "active");
  const doneChallenges = data.studentChallenges.filter((c) => c.status === "completed");

  return (
    <div className="cf-section">
      <PageTitle
        title="Pelajar"
        right={
          <>
            <Btn variant="secondary" onClick={openSettings}>
              <GraduationCap size={16} aria-hidden="true" /> Atur alokasi
            </Btn>
            <Btn onClick={() => { setFormError(null); setDialog("allowance"); }}>
              <Plus size={16} aria-hidden="true" /> Uang jajan masuk
            </Btn>
          </>
        }
      />
      <FormSuccess message={msg} />
      <FormError message={formError} />
      {!data.studentReady && (
        <Card tint="amber" className="mb-4 p-4">
          <p className="text-sm font-bold text-[#6e5410]">
            Mode Pelajar belum aktif di database. Jalankan migrasi
            0014_student_mode.sql sekali di Supabase SQL Editor, lalu muat
            ulang halaman ini — semua fitur di bawah langsung bisa dipakai.
          </p>
        </Card>
      )}

      {/* Jatah jajan harian — angka besar */}
      <Card tint="lime" className="mb-4 p-5">
        <CardTitle icon={Coins}>Jatah jajan hari ini</CardTitle>
        <BigMoney value={derived.daily.amount} className="text-4xl" />
        <p className="mt-1 text-sm font-semibold text-[#42513f]">
          Sisa boleh dipakai {formatIDR(derived.remainingSpendable)} untuk{" "}
          {derived.daily.days} hari
          {derived.nextAllowance
            ? ` · uang berikutnya ${formatDate(derived.nextAllowance)}`
            : ""}
        </p>
        {overDaily ? (
          <p className="mt-2 text-sm font-bold text-[#8c5a10]">
            Hari ini sudah {formatIDR(derived.spentToday)} — lewat jatah sedikit,
            tidak apa-apa. Besok jatahnya menyesuaikan sendiri.
          </p>
        ) : derived.latest ? (
          <p className="mt-2 text-sm font-semibold text-[#42513f]">
            Terpakai hari ini {formatIDR(derived.spentToday)}. Aman.
          </p>
        ) : (
          <p className="mt-2 text-sm font-semibold text-[#42513f]">
            Catat uang jajan pertamamu, tabungan dan investasi langsung
            disisihkan di awal.
          </p>
        )}
      </Card>

      {/* Ringkasan pelajar */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Uang jajan periode ini" value={formatIDR(derived.periodIn)} tint="emerald" />
        <StatCard
          label={`Disisihkan (${formatPct(derived.savedPct, 0)})`}
          value={formatIDR(derived.periodSaved)}
          tint="teal"
        />
        <StatCard label="Jatah harian tersisa" value={formatIDR(derived.daily.amount)} tint="amber" />
        <Card tint="pink" className="p-4">
          <p className="flex items-center gap-1.5 text-sm font-bold text-[#42513f]">
            <Flame size={16} aria-hidden="true" /> Streak menabung
          </p>
          <p className="mt-1 text-3xl font-extrabold text-navy">
            {derived.streak} <span className="text-base font-bold">minggu</span>
          </p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Alokasi pelajar */}
        <Card tint="emerald" className="p-5">
          <CardTitle
            icon={PiggyBank}
            right={<EditButton label="Ubah" onClick={openSettings} />}
          >
            Alokasi uang jajan
          </CardTitle>
          <div className="space-y-2.5">
            {STUDENT_ALLOCATION_KEYS.map((k) => (
              <div key={k}>
                <div className="mb-1 flex justify-between text-sm font-bold text-navy">
                  <span>{ALLOC_LABELS[k]}</span>
                  <span>{formatPct(derived.alloc[k], 0)}</span>
                </div>
                <ProgressBar pct={derived.alloc[k]} />
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm font-semibold text-[#42513f]">
            Tabungan + investasi disisihkan dulu saat uang masuk
            {derived.settings?.savings_account_id
              ? ` ke ${accountName(derived.settings.savings_account_id)}`
              : ""}
            {derived.settings?.investment_account_id
              ? ` dan ${accountName(derived.settings.investment_account_id)}`
              : ""}
            . Pola keluarga tetap jalan terpisah.
          </p>
        </Card>

        {/* Target tabungan pelajar */}
        <Card tint="sky" className="p-5">
          <CardTitle
            icon={Goal}
            right={
              <Btn variant="secondary" onClick={() => { setFormError(null); setDialog("goal"); }}>
                <Plus size={15} aria-hidden="true" /> Target
              </Btn>
            }
          >
            Target tabungan
          </CardTitle>
          {data.goals.filter((g) => g.status === "active").length === 0 ? (
            <EmptyState>Belum ada target. Mulai dari yang kecil dan nyata.</EmptyState>
          ) : (
            <div className="space-y-4">
              {data.goals.filter((g) => g.status === "active").map((g) => {
                const remaining = Math.max(0, g.target_amount - g.contributed);
                const simGoal = weekly > 0
                  ? savingGoalSimulation(remaining, weekly, today)
                  : null;
                return (
                  <div key={g.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-extrabold text-navy">{g.name}</p>
                      <Badge tone="emerald">{formatPct(g.progress_pct ?? progressPct(g.contributed, g.target_amount), 0)}</Badge>
                    </div>
                    <ProgressBar pct={g.progress_pct ?? progressPct(g.contributed, g.target_amount)} />
                    <p className="mt-1 text-sm font-semibold text-[#42513f]">
                      {formatIDR(g.contributed)} dari {formatIDR(g.target_amount)}
                      {simGoal && remaining > 0
                        ? ` · nabung ${formatIDR(weekly)}/minggu, tercapai ${formatDate(simGoal.achievedISO)}`
                        : remaining <= 0
                          ? " · tercapai"
                          : " · atur target mingguan di Atur alokasi"}
                    </p>
                    <Btn
                      variant="secondary"
                      className="mt-2"
                      onClick={() => { setCGoalId(g.id); setFormError(null); setDialog("contribute"); }}
                    >
                      Setor tabungan
                    </Btn>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Investasi pemula */}
        <Card tint="teal" className="p-5">
          <CardTitle
            icon={TrendingUp}
            right={
              <Link href="/investasi" className="text-sm font-extrabold text-[#155c44] underline">
                Buka Investasi
              </Link>
            }
          >
            Investasi pemula
          </CardTitle>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-xs font-bold text-[#42513f]">Total setoran</p>
              <p className="font-extrabold text-navy">{formatIDR(derived.invDeposits)}</p>
            </div>
            <div>
              <p className="text-xs font-bold text-[#42513f]">Nilai sekarang</p>
              <p className="font-extrabold text-navy">{formatIDR(derived.invValue)}</p>
            </div>
            <div>
              <p className="text-xs font-bold text-[#42513f]">Pertumbuhan</p>
              <p className="font-extrabold text-navy">{formatIDR(derived.invPl)}</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Field label="Setor/minggu (Rp)">
              <input className={inputCls} inputMode="numeric" value={simWeekly}
                onChange={(e) => setSimWeekly(e.target.value)} />
            </Field>
            <Field label="Return/tahun % (ASUMSI)">
              <input className={inputCls} inputMode="decimal" value={simReturn}
                onChange={(e) => setSimReturn(e.target.value)} />
            </Field>
            <Field label="Selama (tahun)">
              <input className={inputCls} inputMode="numeric" value={simYears}
                onChange={(e) => setSimYears(e.target.value)} />
            </Field>
          </div>
          <p className="mt-3 text-sm font-semibold text-[#42513f]">
            Setor {formatIDR(Number(simWeekly) || 0)}/minggu selama{" "}
            {Number(simYears) || 0} tahun jadi sekitar{" "}
            <strong className="text-navy">{formatIDR(sim.futureValue)}</strong>{" "}
            (setoran {formatIDR(sim.totalDeposited)}, pertumbuhan ASUMSI{" "}
            {formatIDR(sim.growth)}). Simulasi, bukan janji hasil.
          </p>
        </Card>

        {/* Tantangan menabung */}
        <Card tint="amber" className="p-5">
          <CardTitle icon={Trophy}>Tantangan menabung</CardTitle>
          {activeChallenges.length === 0 && (
            <div className="space-y-2">
              {CHALLENGE_PRESETS.map((p) => (
                <div key={p.key} className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-navy">{p.title}</p>
                  <Btn variant="secondary" disabled={busy} onClick={() => startChallenge(p)}>
                    Mulai
                  </Btn>
                </div>
              ))}
            </div>
          )}
          <div className="space-y-4">
            {activeChallenges.map((ch) => (
              <div key={ch.id}>
                <div className="flex flex-wrap justify-between gap-2">
                  <p className="font-extrabold text-navy">{ch.title}</p>
                  <Badge tone="amber">
                    {formatPct(progressPct(ch.progress_amount, ch.target_amount), 0)}
                  </Badge>
                </div>
                <ProgressBar pct={progressPct(ch.progress_amount, ch.target_amount)} tone="#c98a1b" />
                <p className="mt-1 text-sm font-semibold text-[#42513f]">
                  {formatIDR(ch.progress_amount)} dari {formatIDR(ch.target_amount)} ·
                  sejak {formatDate(ch.started_at)}
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    className={inputCls}
                    inputMode="numeric"
                    placeholder="Tambah progres (Rp)"
                    value={challengeProgress[ch.id] ?? ""}
                    onChange={(e) =>
                      setChallengeProgress((p) => ({ ...p, [ch.id]: e.target.value }))
                    }
                  />
                  <Btn onClick={() => addChallengeProgress(ch)}>Catat</Btn>
                  <Btn variant="ghost" onClick={() => abandonChallenge(ch)}>Berhenti</Btn>
                </div>
              </div>
            ))}
            {doneChallenges.map((ch) => (
              <p key={ch.id} className="flex items-center gap-2 text-sm font-bold text-[#155c44]">
                <Sparkles size={16} aria-hidden="true" /> Selesai: {ch.title}
              </p>
            ))}
          </div>
        </Card>
      </div>

      {/* Riwayat uang jajan */}
      <Card tint="tinted" className="mt-4 p-5">
        <CardTitle icon={GraduationCap}>Riwayat uang jajan</CardTitle>
        {data.studentAllowances.length === 0 ? (
          <EmptyState>Belum ada catatan uang jajan.</EmptyState>
        ) : (
          <div className="divide-y divide-[#e2e8e4]">
            {data.studentAllowances.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold text-navy">
                    {formatIDR(a.amount)} · {SOURCE_LABELS[a.source]}
                  </p>
                  <p className="text-sm font-semibold text-[#42513f]">
                    {formatDate(a.date)} · disisihkan{" "}
                    {formatIDR(a.saved_amount + a.invested_amount)} · jatah{" "}
                    {formatIDR(a.spending_amount)}
                    {a.note ? ` · ${a.note}` : ""}
                  </p>
                </div>
                <EditButton
                  onClick={() => {
                    setEditing(a); setESource(a.source); setEDate(a.date);
                    setENote(a.note ?? ""); setFormError(null);
                    setDialog("editAllowance");
                  }}
                />
                <Btn variant="ghost" onClick={() => deleteAllowance(a)}>Hapus</Btn>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Dialog: uang jajan masuk */}
      <Dialog open={dialog === "allowance"} onClose={() => setDialog(null)} title="Uang jajan masuk">
        <form onSubmit={recordAllowance} className="space-y-3">
          <FormError message={formError} />
          <Field label="Nominal (Rp)">
            <input className={inputCls} inputMode="numeric" required value={aAmount}
              onChange={(e) => setAAmount(e.target.value)} placeholder="500000" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Sumber">
              <select className={inputCls} value={aSource}
                onChange={(e) => setASource(e.target.value as StudentSource)}>
                {Object.entries(SOURCE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Tanggal terima">
              <input className={inputCls} type="date" required value={aDate}
                onChange={(e) => setADate(e.target.value)} />
            </Field>
          </div>
          <Field label="Masuk ke rekening">
            <select className={inputCls} value={aAccount}
              onChange={(e) => setAAccount(e.target.value)}>
              <option value="">
                {derived.settings?.spending_account_id
                  ? accountName(derived.settings.spending_account_id)
                  : "Pilih rekening"}
              </option>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Catatan (opsional)">
            <input className={inputCls} value={aNote}
              onChange={(e) => setANote(e.target.value)} />
          </Field>
          {Number(aAmount) > 0 && (
            <div className="rounded-2xl bg-[#eef6df] p-3 text-sm font-semibold text-[#2c4a36]">
              <p>Sisihkan dulu: tabungan {formatIDR(preview.tabungan)} + investasi{" "}
                {formatIDR(preview.investasi)}</p>
              <p>Jatahmu: {formatIDR(preview.bolehDipakai)} (jajan{" "}
                {formatIDR(preview.jajan)}, transport {formatIDR(preview.transport)},
                sekolah {formatIDR(preview.sekolah)}, berbagi {formatIDR(preview.berbagi)})</p>
            </div>
          )}
          <Btn type="submit" disabled={busy} className="w-full">
            Simpan & sisihkan dulu
          </Btn>
        </form>
      </Dialog>

      {/* Dialog: pengaturan alokasi */}
      <Dialog open={dialog === "settings"} onClose={() => setDialog(null)} title="Atur Mode Pelajar">
        <form onSubmit={saveSettings} className="space-y-3">
          <FormError message={formError} />
          <div className="grid grid-cols-2 gap-2">
            {STUDENT_ALLOCATION_KEYS.map((k) => (
              <Field key={k} label={`${ALLOC_LABELS[k]} (%)`}>
                <input
                  className={inputCls} inputMode="decimal" value={pct[k]}
                  onChange={(e) =>
                    setPct((p) => ({ ...p, [k]: Number(e.target.value) || 0 }))
                  }
                />
              </Field>
            ))}
          </div>
          <p className={`text-sm font-extrabold ${studentAllocationValid(pct) ? "text-[#155c44]" : "text-[#8c2f42]"}`}>
            Total {formatPct(STUDENT_ALLOCATION_KEYS.reduce((s, k) => s + (Number(pct[k]) || 0), 0), 0)}
            {studentAllocationValid(pct) ? " — pas 100%" : " — harus tepat 100%"}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Uang jajan tiap">
              <select className={inputCls} value={frequency}
                onChange={(e) => setFrequency(e.target.value as "weekly" | "monthly")}>
                <option value="weekly">Mingguan</option>
                <option value="monthly">Bulanan</option>
              </select>
            </Field>
            <Field label="Uang berikutnya">
              <input className={inputCls} type="date" value={nextDate}
                onChange={(e) => setNextDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Rekening jajan">
            <select className={inputCls} value={spendAcc}
              onChange={(e) => setSpendAcc(e.target.value)}>
              <option value="">Pilih rekening</option>
              {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Rekening tabungan">
              <select className={inputCls} value={saveAcc}
                onChange={(e) => setSaveAcc(e.target.value)}>
                <option value="">Tetap di rekening jajan</option>
                {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            <Field label="Rekening investasi">
              <select className={inputCls} value={invAcc}
                onChange={(e) => setInvAcc(e.target.value)}>
                <option value="">Tetap di rekening jajan</option>
                {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Target nabung per minggu (Rp, opsional)">
            <input className={inputCls} inputMode="numeric" value={weeklyTarget}
              onChange={(e) => setWeeklyTarget(e.target.value)} placeholder="50000" />
          </Field>
          <Btn type="submit" disabled={busy} className="w-full">Simpan pengaturan</Btn>
        </form>
      </Dialog>

      {/* Dialog: target baru */}
      <Dialog open={dialog === "goal"} onClose={() => setDialog(null)} title="Target tabungan baru">
        <form onSubmit={addGoal} className="space-y-3">
          <FormError message={formError} />
          <Field label="Nama target">
            <input className={inputCls} required value={gName}
              onChange={(e) => setGName(e.target.value)} placeholder="Laptop untuk kuliah" />
          </Field>
          <Field label="Nominal target (Rp)">
            <input className={inputCls} inputMode="numeric" required value={gAmount}
              onChange={(e) => setGAmount(e.target.value)} placeholder="5000000" />
          </Field>
          <Field label="Rekening penampung">
            <select className={inputCls} value={gAccount}
              onChange={(e) => setGAccount(e.target.value)}>
              <option value="">Rekening tabungan pelajar</option>
              {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Btn type="submit" disabled={busy} className="w-full">Buat target</Btn>
        </form>
      </Dialog>

      {/* Dialog: setor tabungan */}
      <Dialog open={dialog === "contribute"} onClose={() => setDialog(null)} title="Setor tabungan">
        <form onSubmit={contribute} className="space-y-3">
          <FormError message={formError} />
          <Field label="Nominal (Rp)">
            <input className={inputCls} inputMode="numeric" required value={cAmount}
              onChange={(e) => setCAmount(e.target.value)} placeholder="50000" />
          </Field>
          <Btn type="submit" disabled={busy} className="w-full">Setor sekarang</Btn>
        </form>
      </Dialog>

      {/* Dialog: ubah catatan */}
      <Dialog open={dialog === "editAllowance"} onClose={() => setDialog(null)} title="Ubah catatan uang jajan">
        <form onSubmit={saveEditAllowance} className="space-y-3">
          <FormError message={formError} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Sumber">
              <select className={inputCls} value={eSource}
                onChange={(e) => setESource(e.target.value as StudentSource)}>
                {Object.entries(SOURCE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Tanggal">
              <input className={inputCls} type="date" required value={eDate}
                onChange={(e) => setEDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Catatan">
            <input className={inputCls} value={eNote}
              onChange={(e) => setENote(e.target.value)} />
          </Field>
          <p className="text-sm font-semibold text-[#42513f]">
            Nominal berubah? Hapus catatan ini lalu catat ulang agar sisihannya tepat.
          </p>
          <Btn type="submit" disabled={busy} className="w-full">Simpan perubahan</Btn>
        </form>
      </Dialog>
    </div>
  );
}
