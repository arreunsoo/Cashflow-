"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field, FormError,
  FormSuccess, PageTitle, SectionTabs, inputCls,
} from "@/components/ui";
import { Coins, Download, FileDown, Repeat, Settings, ShieldCheck, Users } from "lucide-react";
import { formatDate, formatDateTime, formatIDR, newIdempotencyKey } from "@/lib/format";
import { PERSON_LABELS, advanceDate } from "@/lib/helpers";
import type { HouseholdMember, RecurringTransaction } from "@/lib/types";
import { RecurringEditDialog } from "@/components/EditDialogs";

const TABLE_LABEL: Record<string, string> = {
  incomes: "Pendapatan",
  transactions: "Transaksi",
  accounts: "Rekening",
  budget_categories: "Pos anggaran",
  budget_allocations: "Alokasi",
  debts: "Utang",
  debt_payments: "Pembayaran utang",
  investment_instruments: "Instrumen investasi",
  investment_transactions: "Transaksi investasi",
  emergency_fund_transactions: "Dana darurat",
  financial_goals: "Tujuan",
  transfers: "Transfer",
  households: "Household",
  household_members: "Anggota household",
  household_settings: "Pengaturan household",
  budget_periods: "Periode anggaran",
  emergency_funds: "Dana darurat",
  investment_lots: "Lot investasi",
  receivables: "Piutang",
  receivable_payments: "Pembayaran piutang",
  split_bills: "Patungan",
  split_settlements: "Penyelesaian patungan",
  recurring_transactions: "Jadwal berulang",
  income_sources: "Sumber pendapatan",
};

export default function PengaturanPage() {
  const { data, loading, error, reload, setHousehold } = useData();
  const router = useRouter();
  const [tab, setTab] = useState("household");
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Tanggal gajian (household_settings.payday_day)
  const [paydayDay, setPaydayDay] = useState("");
  const [paydayInit, setPaydayInit] = useState(false);
  const [paydayError, setPaydayError] = useState<string | null>(null);
  const [paydaySuccess, setPaydaySuccess] = useState<string | null>(null);
  const [paydayBusy, setPaydayBusy] = useState(false);
  useEffect(() => {
    if (data && !paydayInit) {
      setPaydayDay(data.settings?.payday_day ? String(data.settings.payday_day) : "");
      setPaydayInit(true);
    }
  }, [data, paydayInit]);

  // Nama suami & istri (household_settings, migrasi 0012)
  const [husbandName, setHusbandName] = useState("");
  const [wifeName, setWifeName] = useState("");
  const [namesInit, setNamesInit] = useState(false);
  const [namesError, setNamesError] = useState<string | null>(null);
  const [namesSuccess, setNamesSuccess] = useState<string | null>(null);
  const [namesBusy, setNamesBusy] = useState(false);
  useEffect(() => {
    if (data && !namesInit) {
      setHusbandName(data.settings?.husband_name ?? "");
      setWifeName(data.settings?.wife_name ?? "");
      setNamesInit(true);
    }
  }, [data, namesInit]);

  // Backup & Pulihkan (RPC 0012)
  const fileRef = useRef<HTMLInputElement>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupSuccess, setBackupSuccess] = useState<string | null>(null);
  const [restoreData, setRestoreData] = useState<Record<string, unknown> | null>(null);
  const [restorePreview, setRestorePreview] = useState<{
    householdName: string;
    exportedAt: string;
    totalRows: number;
    tables: number;
  } | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState("");

  const [editRec, setEditRec] = useState<RecurringTransaction | null>(null);
  const [householdDialog, setHouseholdDialog] = useState(false);
  const [householdNameInput, setHouseholdNameInput] = useState("");
  const [householdError, setHouseholdError] = useState<string | null>(null);
  const [householdBusy, setHouseholdBusy] = useState(false);
  const [editingMember, setEditingMember] = useState<HouseholdMember | null>(null);
  const [memberName, setMemberName] = useState("");
  const [memberRole, setMemberRole] = useState("member");
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberBusy, setMemberBusy] = useState(false);
  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const myMembership = data.memberships.find((m) => m.household_id === data.householdId);
  const householdName = myMembership?.households?.name ?? "-";
  const members = data.householdMembers;

  async function makeInvite() {
    setBusy(true);
    setFormError(null);
    const { data: code, error } = await createClient().rpc("create_invite", {
      p_household: data!.householdId,
    });
    setBusy(false);
    if (error) return setFormError(error.message);
    setInviteCode(code as string);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    setSuccess(null);
    const supabase = createClient();
    const { error } = await supabase
      .from("users")
      .upsert({ id: data!.userId, display_name: displayName || null });
    if (!error && myMembership) {
      await supabase.rpc("edit_household_member", {
        p_member_id: myMembership.id,
        p_role: myMembership.role,
        p_display_name: displayName || null,
      });
    }
    setBusy(false);
    if (error) return setFormError(error.message);
    setSuccess("Profil tersimpan.");
    reload();
  }

  async function savePayday(e: React.FormEvent) {
    e.preventDefault();
    setPaydayError(null);
    setPaydaySuccess(null);
    const day = Number(paydayDay);
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      return setPaydayError("Tanggal gajian harus angka 1–31.");
    }
    setPaydayBusy(true);
    const { error } = await createClient().rpc("edit_household_settings", {
      p_household: data!.householdId,
      p_payday_day: day,
      p_husband_name: data!.settings?.husband_name ?? null,
      p_wife_name: data!.settings?.wife_name ?? null,
    });
    setPaydayBusy(false);
    if (error) return setPaydayError(error.message);
    setPaydaySuccess("Tanggal gajian tersimpan.");
    reload();
  }

  async function saveNames(e: React.FormEvent) {
    e.preventDefault();
    setNamesError(null);
    setNamesSuccess(null);
    const h = husbandName.trim();
    const w = wifeName.trim();
    if (h && w && h.toLowerCase() === w.toLowerCase()) {
      return setNamesError("Nama suami dan istri harus berbeda.");
    }
    if (h.toLowerCase() === "bersama" || w.toLowerCase() === "bersama") {
      return setNamesError("Nama tidak boleh “Bersama” — itu label untuk transaksi bersama.");
    }
    setNamesBusy(true);
    const { error } = await createClient().rpc("edit_household_settings", {
      p_household: data!.householdId,
      p_payday_day: data!.settings?.payday_day ?? null,
      p_husband_name: h || null,
      p_wife_name: w || null,
    });
    setNamesBusy(false);
    if (error) return setNamesError(error.message);
    setNamesSuccess("Nama pasangan tersimpan — label penerima mengikuti nama ini.");
    reload();
  }

  function openHouseholdEdit() {
    setHouseholdNameInput(householdName === "-" ? "" : householdName);
    setHouseholdError(null);
    setHouseholdDialog(true);
  }

  async function saveHousehold(e: React.FormEvent) {
    e.preventDefault();
    setHouseholdBusy(true);
    setHouseholdError(null);
    const { error } = await createClient().rpc("edit_household", {
      p_household: data!.householdId,
      p_name: householdNameInput,
    });
    setHouseholdBusy(false);
    if (error) return setHouseholdError(error.message);
    setHouseholdDialog(false);
    reload();
  }

  function openMemberEdit(member: HouseholdMember) {
    setEditingMember(member);
    setMemberName(member.display_name ?? "");
    setMemberRole(member.role);
    setMemberError(null);
  }

  async function saveMember(e: React.FormEvent) {
    e.preventDefault();
    if (!editingMember) return;
    setMemberBusy(true);
    setMemberError(null);
    const { error } = await createClient().rpc("edit_household_member", {
      p_member_id: editingMember.id,
      p_role: memberRole,
      p_display_name: memberName || null,
    });
    setMemberBusy(false);
    if (error) return setMemberError(error.message);
    setEditingMember(null);
    reload();
  }

  async function exportBackup() {
    setBackupBusy(true);
    setBackupError(null);
    setBackupSuccess(null);
    const { data: payload, error } = await createClient().rpc("export_household_backup", {
      p_household: data!.householdId,
    });
    setBackupBusy(false);
    if (error) return setBackupError(error.message);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cashflow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupSuccess("File backup terunduh. Simpan di tempat aman.");
  }

  function pickRestoreFile(file: File) {
    setBackupError(null);
    setBackupSuccess(null);
    setRestoreData(null);
    setRestorePreview(null);
    setRestoreConfirm("");
    file
      .text()
      .then((text) => {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed.kind !== "cashflow-backup" || String(parsed.version) !== "1") {
          throw new Error("File ini bukan backup Cashflow v1.");
        }
        const tables = (parsed.tables ?? {}) as Record<string, unknown[]>;
        const names = Object.keys(tables);
        const totalRows = names.reduce(
          (s, k) => s + (Array.isArray(tables[k]) ? tables[k].length : 0),
          0
        );
        setRestoreData(parsed);
        setRestorePreview({
          householdName: String(parsed.household_name ?? "-"),
          exportedAt: String(parsed.exported_at ?? ""),
          totalRows,
          tables: names.length,
        });
      })
      .catch((e) => setBackupError(e instanceof Error ? e.message : "File tidak terbaca."));
  }

  async function doRestore() {
    if (!restoreData || restoreConfirm !== "PULIHKAN") return;
    setBackupBusy(true);
    setBackupError(null);
    const { error } = await createClient().rpc("restore_household_backup", {
      p_household: data!.householdId,
      p_data: restoreData,
    });
    setBackupBusy(false);
    if (error) return setBackupError(error.message);
    setRestoreData(null);
    setRestorePreview(null);
    setRestoreConfirm("");
    setBackupSuccess("Backup berhasil dipulihkan — seluruh data household diganti isi file.");
    reload();
  }

  /* ---- Kelola berulang (semua jenis, satu tempat — mengikuti Library) */
  const accountName = (id: string | null) =>
    data!.accounts.find((a) => a.id === id)?.name ?? "-";
  const categoryName = (id: string | null) =>
    data!.categories.find((c) => c.id === id)?.name ?? "";

  async function toggleRecurring(r: RecurringTransaction) {
    const { error } = await createClient().rpc("edit_recurring_transaction", {
      p_recurring_id: r.id,
      p_kind: r.kind,
      p_name: r.name,
      p_amount: Math.abs(r.amount),
      p_category_id: r.category_id,
      p_account_id: r.account_id,
      p_income_source_id: r.income_source_id,
      p_person: r.person,
      p_frequency: r.frequency,
      p_next_date: r.next_date,
      p_is_active: !r.is_active,
    });
    if (error) return alert(error.message);
    reload();
  }

  async function runRecurring(r: RecurringTransaction) {
    if (!r.account_id) return alert("Jadwal ini belum punya rekening tujuan.");
    if (r.kind === "sampingan" && !r.income_source_id) {
      return alert("Jadwal sampingan ini belum terhubung ke stream-nya.");
    }
    const supabase = createClient();
    let error: { message: string } | null = null;
    if (r.kind === "expense") {
      ({ error } = await supabase.from("transactions").insert({
        household_id: data!.householdId,
        account_id: r.account_id,
        date: r.next_date,
        type: "expense",
        amount: -Math.abs(r.amount),
        category_id: r.category_id,
        actor: r.person ?? "bersama",
        note: r.name,
        ref_type: "expense",
        created_by: data!.userId,
      }));
    } else {
      ({ error } = await supabase.from("incomes").insert({
        household_id: data!.householdId,
        date: r.next_date,
        source_name: r.name,
        income_source_id: r.income_source_id,
        source_kind: r.kind === "sampingan" ? "sampingan" : "utama",
        recipient: r.person ?? "bersama",
        amount: r.amount,
        account_id: r.account_id,
        note: "Dari jadwal berulang",
        idempotency_key: newIdempotencyKey(r.kind === "sampingan" ? "side-rec" : "rec"),
        created_by: data!.userId,
      }));
    }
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

  async function deleteRecurring(r: RecurringTransaction) {
    if (!confirm(`Hapus jadwal berulang “${r.name}”? Riwayat yang sudah tercatat tidak ikut terhapus.`)) return;
    const { error } = await createClient()
      .from("recurring_transactions")
      .delete()
      .eq("id", r.id);
    if (error) return alert(error.message);
    reload();
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
  }

  return (
    <div>
      <PageTitle title="Pengaturan" />
      <SectionTabs
        tabs={[
          { id: "household", label: "Household & anggota" },
          { id: "profil", label: "Profil saya" },
          { id: "berulang", label: "Berulang" },
          { id: "backup", label: "Backup & Pulihkan" },
          { id: "audit", label: "Audit trail" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "household" && (
        <div className="space-y-4">
          <Card tint="violet" className="p-5">
            <CardTitle icon={Settings}>Nama suami &amp; istri</CardTitle>
            <form onSubmit={saveNames} className="max-w-md space-y-4">
              <Field label="Nama suami" hint="Menjadi label penerima “suami” di seluruh aplikasi. Kosongkan untuk label bawaan.">
                <input
                  className={inputCls}
                  value={husbandName}
                  onChange={(e) => setHusbandName(e.target.value)}
                  placeholder="cth. Budi"
                />
              </Field>
              <Field label="Nama istri" hint="Menjadi label penerima “istri” di seluruh aplikasi.">
                <input
                  className={inputCls}
                  value={wifeName}
                  onChange={(e) => setWifeName(e.target.value)}
                  placeholder="cth. Sari"
                />
              </Field>
              <FormError message={namesError} />
              <FormSuccess message={namesSuccess} />
              <Btn type="submit" disabled={namesBusy}>
                {namesBusy ? "Menyimpan…" : "Simpan nama"}
              </Btn>
            </form>
          </Card>

          <Card tint="emerald" className="p-5">
            <CardTitle icon={Coins}>Tanggal gajian</CardTitle>
            <form onSubmit={savePayday} className="max-w-md space-y-4">
              <Field label="Tanggal gajian setiap bulan" hint="Untuk jatah aman harian di Dashboard.">
                <input
                  className={inputCls}
                  type="number"
                  min={1}
                  max={31}
                  step={1}
                  value={paydayDay}
                  onChange={(e) => setPaydayDay(e.target.value)}
                  placeholder="cth. 25"
                />
              </Field>
              <FormError message={paydayError} />
              <FormSuccess message={paydaySuccess} />
              <Btn type="submit" disabled={paydayBusy}>
                {paydayBusy ? "Menyimpan…" : "Simpan tanggal gajian"}
              </Btn>
            </form>
          </Card>

          <Card tint="tinted" className="p-5">
            <CardTitle icon={Users}>Household aktif</CardTitle>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-3">
                <div>
                  <div className="font-semibold text-navy">{householdName}</div>
                  <div className="text-xs text-slate-500">
                    Peran Anda: {myMembership?.role}
                    {myMembership?.display_name ? ` • ${myMembership.display_name}` : ""}
                  </div>
                </div>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone="emerald">Akses setara</Badge>
                  <EditButton ariaLabel={`Ubah household ${householdName}`} onClick={openHouseholdEdit} />
                </span>
              </div>
              {data.memberships.length > 1 && (
                <Field label="Pindah household">
                  <select
                    className={inputCls}
                    value={data.householdId}
                    onChange={(e) => setHousehold(e.target.value)}
                  >
                    {data.memberships.map((m) => (
                      <option key={m.household_id} value={m.household_id}>
                        {m.households?.name ?? m.household_id}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <div>
                <div className="mb-2 text-sm font-semibold text-navy">
                  Anggota household ({members.length})
                </div>
                <div className="space-y-2">
                  {members.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                      <span className="font-medium text-navy">
                        {m.display_name || (m.user_id === data.userId ? "Anda" : "Anggota")}
                        {m.user_id === data.userId ? " (Anda)" : ""}
                      </span>
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge tone="blue">{m.role}</Badge>
                        <EditButton
                          ariaLabel={`Ubah anggota ${m.display_name || "household"}`}
                          onClick={() => openMemberEdit(m)}
                        />
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          <Card tint="blue" className="p-5">
            <CardTitle icon={Users}>Undang pasangan</CardTitle>
            <p className="mb-3 text-sm leading-relaxed text-slate-600">
              Pasangan daftar &amp; pilih “Gabung kode undangan” (berlaku 7 hari, sekali pakai). Aksesnya setara.
            </p>
            {inviteCode ? (
              <div className="anim-row rounded-xl bg-white/70 px-4 py-3 text-center">
                <div className="text-xs text-slate-500">Kode undangan (berlaku 7 hari)</div>
                <div className="mt-1 text-3xl font-extrabold tracking-[0.3em] text-navy">
                  {inviteCode}
                </div>
              </div>
            ) : (
              <Btn onClick={makeInvite} disabled={busy}>
                {busy ? "Membuat…" : "Buat kode undangan"}
              </Btn>
            )}
            <FormError message={formError} />
          </Card>
        </div>
      )}

      {tab === "profil" && (
        <Card tint="slate" className="p-5">
          <CardTitle icon={Settings}>Profil saya</CardTitle>
          <form onSubmit={saveProfile} className="max-w-md space-y-4">
            <Field label="Nama panggilan">
              <input
                className={inputCls}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={myMembership?.display_name ?? "cth. Ayah / Bunda"}
              />
            </Field>
            <FormError message={formError} />
            <FormSuccess message={success} />
            <div className="flex gap-2">
              <Btn type="submit" disabled={busy}>
                {busy ? "Menyimpan…" : "Simpan profil"}
              </Btn>
              <Btn type="button" variant="danger" onClick={signOut}>
                Keluar
              </Btn>
            </div>
          </form>
        </Card>
      )}

      {tab === "audit" && (
        <Card tint="slate" className="p-5">
          <CardTitle icon={Settings}>Jejak audit (100 perubahan terakhir)</CardTitle>
          {data.auditLogs.length === 0 ? (
            <EmptyState>Belum ada perubahan tercatat.</EmptyState>
          ) : (
            <div className="space-y-2">
              {data.auditLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5 text-sm">
                  <span className="font-medium text-navy">
                    {TABLE_LABEL[log.table_name] ?? log.table_name}
                  </span>
                  <span className="flex items-center gap-2 text-slate-500">
                    <Badge
                      tone={log.action === "insert" ? "emerald" : log.action === "delete" ? "rose" : "amber"}
                    >
                      {log.action === "insert" ? "Tambah" : log.action === "delete" ? "Hapus" : "Ubah"}
                    </Badge>
                    {formatDateTime(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "berulang" && (
        <Card tint="blue" className="p-5">
          <CardTitle icon={Repeat}>Semua transaksi berulang</CardTitle>
          <p className="mb-3 text-sm text-slate-600">
            “Jalankan” mencatat entri di tanggal jadwal lalu memajukan jadwalnya
            (pendapatan masuk sebagai draft).
          </p>
          {data.recurring.length === 0 ? (
            <EmptyState>Belum ada jadwal berulang.</EmptyState>
          ) : (
            <div className="space-y-2">
              {[...data.recurring]
                .sort((a, b) => a.next_date.localeCompare(b.next_date))
                .map((r) => (
                  <div key={r.id} className="anim-row rounded-xl bg-white/60 px-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="min-w-0 break-words font-semibold leading-snug text-navy">{r.name}</div>
                        <div className="text-xs text-slate-500">
                          {r.kind === "expense"
                            ? `Pengeluaran${categoryName(r.category_id) ? ` • ${categoryName(r.category_id)}` : ""}`
                            : r.kind === "sampingan"
                              ? "Pemasukan sampingan"
                              : "Pendapatan"}
                          {" • "}
                          {r.frequency === "weekly" ? "Mingguan" : r.frequency === "yearly" ? "Tahunan" : "Bulanan"}
                          {" • berikutnya "}
                          {formatDate(r.next_date)}
                          {" • "}
                          {accountName(r.account_id)}
                          {" • "}
                          {PERSON_LABELS[r.person ?? "bersama"] ?? r.person}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className={`font-bold ${r.kind === "expense" ? "text-rose-700" : "text-navy"}`}>
                          {r.kind === "expense" ? "−" : "+"}
                          {formatIDR(Math.abs(r.amount))}
                        </span>
                        <Badge tone={r.is_active ? "emerald" : "slate"}>
                          {r.is_active ? "Aktif" : "Nonaktif"}
                        </Badge>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Btn
                        className="min-h-[34px] px-3 text-xs"
                        disabled={!r.is_active}
                        onClick={() => runRecurring(r)}
                      >
                        Jalankan
                      </Btn>
                      <EditButton ariaLabel={`Ubah jadwal berulang ${r.name}`} onClick={() => setEditRec(r)} />
                      <Btn variant="ghost" className="min-h-[34px] px-2 text-xs" onClick={() => toggleRecurring(r)}>
                        {r.is_active ? "Nonaktifkan" : "Aktifkan"}
                      </Btn>
                      <Btn variant="ghost" className="min-h-[34px] px-2 text-xs" onClick={() => deleteRecurring(r)}>
                        Hapus
                      </Btn>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </Card>
      )}

      {tab === "backup" && (
        <div className="space-y-4">
          <Card tint="amber" className="p-5">
            <CardTitle icon={FileDown}>Backup &amp; Pulihkan</CardTitle>
            <div className="space-y-4 text-sm leading-relaxed text-slate-700">
              <p>
                Satu file JSON berisi <b>seluruh data household</b> (rekening, transaksi,
                pendapatan, anggaran, investasi, utang, patungan, tujuan, jadwal berulang,
                dan pengaturan). Pulihkan mengganti seluruh isi household dengan isi file —
                divalidasi dulu, dan berjalan atomik: gagal di tengah = tidak ada yang berubah.
              </p>
              <Btn onClick={exportBackup} disabled={backupBusy}>
                {backupBusy ? "Memproses…" : (<><Download size={16} aria-hidden="true" /> Unduh backup (.json)</>)}
              </Btn>
              <div className="border-t border-amber-900/10 pt-4">
                <div className="mb-2 font-semibold text-navy">Pulihkan dari file backup</div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) pickRestoreFile(f);
                    e.target.value = "";
                  }}
                />
                <Btn variant="secondary" onClick={() => fileRef.current?.click()} disabled={backupBusy}>
                  Pilih file backup…
                </Btn>
                {restorePreview && (
                  <div className="anim-row mt-3 space-y-3 rounded-xl bg-white/70 px-4 py-3">
                    <div className="text-sm">
                      <div>
                        Household: <b>{restorePreview.householdName}</b>
                      </div>
                      <div>
                        Diekspor: {restorePreview.exportedAt ? formatDateTime(restorePreview.exportedAt) : "-"}
                      </div>
                      <div>
                        Isi: {restorePreview.totalRows} baris dari {restorePreview.tables} tabel
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-rose-700">
                      PERINGATAN: seluruh data household saat ini akan DIGANTI isi file ini.
                      Tindakan ini tidak bisa dibatalkan.
                    </p>
                    <Field label="Ketik PULIHKAN untuk konfirmasi">
                      <input
                        className={inputCls}
                        value={restoreConfirm}
                        onChange={(e) => setRestoreConfirm(e.target.value)}
                        placeholder="PULIHKAN"
                      />
                    </Field>
                    <Btn
                      variant="danger"
                      disabled={backupBusy || restoreConfirm !== "PULIHKAN"}
                      onClick={doRestore}
                    >
                      {backupBusy ? "Memulihkan…" : "Pulihkan sekarang"}
                    </Btn>
                  </div>
                )}
              </div>
              <FormError message={backupError} />
              <FormSuccess message={backupSuccess} />
              <p className="text-xs text-slate-500">
                Foto struk yang tersimpan di Storage TIDAK ikut di dalam file JSON (hanya
                catatannya) — sama seperti versi Library. Akun login, anggota household,
                notifikasi, dan jejak audit tidak ditimpa oleh restore.
              </p>
            </div>
          </Card>

          <Card tint="blue" className="p-5">
            <CardTitle icon={Coins}>Harga pasar</CardTitle>
            <div className="space-y-2 text-sm leading-relaxed text-slate-700">
              {[
                ["Kripto", "CoinGecko — Live (tanpa kunci API)"],
                ["Valas / kurs", "Frankfurter (ECB) — Delayed"],
                ["Saham IDX", "Yahoo Finance (tidak resmi) — Delayed, selalu berlabel"],
                ["Emas", "MetalPriceAPI — Live bila kunci server terpasang; selain itu Manual"],
                ["Reksa dana & SBN", "Manual — belum ada API terbuka"],
              ].map(([asset, status]) => (
                <div key={asset} className="flex flex-wrap items-center justify-between gap-2 anim-row rounded-xl bg-white/60 px-3 py-2.5">
                  <span className="font-semibold text-navy">{asset}</span>
                  <span>{status}</span>
                </div>
              ))}
              <p className="text-xs text-slate-500">
                Kunci API hanya tersimpan di server (variabel lingkungan) dan tidak pernah
                tampil di browser — sesuai aturan keamanan PRD. Perbarui harga dari halaman
                Investasi (tombol Perbarui harga).
              </p>
            </div>
          </Card>

          <Card tint="slate" className="p-5">
            <CardTitle icon={ShieldCheck}>Keamanan data</CardTitle>
            <p className="text-sm leading-relaxed text-slate-700">
              Row Level Security aktif: hanya anggota household yang bisa membaca/menulis
              datanya, dan jejak audit tidak dapat diubah dari aplikasi. Backup berkala
              Supabase (Database → Backups) tetap dianjurkan sebagai lapis kedua.
            </p>
          </Card>
        </div>
      )}

      <RecurringEditDialog
        recurring={editRec}
        accounts={data.accounts}
        categories={data.categories}
        sources={data.incomeSources}
        onClose={() => setEditRec(null)}
        onSaved={reload}
      />

      <Dialog open={householdDialog} onClose={() => setHouseholdDialog(false)} title="Ubah household">
        <form onSubmit={saveHousehold} className="space-y-4">
          <Field label="Nama household">
            <input
              className={inputCls}
              required
              value={householdNameInput}
              onChange={(e) => setHouseholdNameInput(e.target.value)}
            />
          </Field>
          <FormError message={householdError} />
          <Btn type="submit" className="w-full" disabled={householdBusy}>
            {householdBusy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>

      <Dialog open={editingMember !== null} onClose={() => setEditingMember(null)} title="Ubah anggota">
        <form onSubmit={saveMember} className="space-y-4">
          <Field label="Nama tampilan">
            <input
              className={inputCls}
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
            />
          </Field>
          <Field label="Peran">
            <select className={inputCls} value={memberRole} onChange={(e) => setMemberRole(e.target.value)}>
              <option value="owner">Owner</option>
              <option value="member">Member</option>
            </select>
          </Field>
          <FormError message={memberError} />
          <Btn type="submit" className="w-full" disabled={memberBusy}>
            {memberBusy ? "Menyimpan…" : "Simpan perubahan"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
