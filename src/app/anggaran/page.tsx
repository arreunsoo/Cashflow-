"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, CardTitle, Dialog, EditButton, EmptyState, ErrorState, Field,
  FormError, PageTitle, ProgressBar, SectionTabs, inputCls,
} from "@/components/ui";
import { Check, PiggyBank, Plus } from "lucide-react";
import { currentPeriod, formatIDR, lastPeriods, periodLabel } from "@/lib/format";
import { budgetStatus, percentagesValid, totalPercentage } from "@/lib/calc";
import { ALLOCATION_STATUS } from "@/lib/helpers";
import type { BudgetCategory } from "@/lib/types";

export default function AnggaranPage() {
  const { data, loading, error, reload } = useData();
  const [tab, setTab] = useState("pakai");
  const [period, setPeriod] = useState(currentPeriod());
  const [dialog, setDialog] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [pct, setPct] = useState("");
  const [limit, setLimit] = useState("");
  const [parentId, setParentId] = useState("");
  const [color, setColor] = useState("#1e7040");
  const [priority, setPriority] = useState("");
  const [icon, setIcon] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [editing, setEditing] = useState<BudgetCategory | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Partial<BudgetCategory>>>({});

  const usage = useMemo(
    () => data?.usage.filter((u) => u.period === period) ?? [],
    [data, period]
  );
  const totalPct = useMemo(
    () => (data ? totalPercentage(data.categories.filter((c) => c.is_active)) : 0),
    [data]
  );

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  function openCategory(cat?: BudgetCategory) {
    setEditing(cat ?? null);
    setName(cat?.name ?? "");
    setPct(cat ? String(cat.percentage) : "");
    setLimit(cat?.spending_limit != null ? String(cat.spending_limit) : "");
    setParentId(cat?.parent_id ?? "");
    setColor(cat?.color ?? "#1e7040");
    setPriority(cat ? String(cat.priority) : String(data!.categories.length + 1));
    setIcon(cat?.icon ?? "");
    setIsActive(cat?.is_active ?? true);
    setFormError(null);
    setDialog(true);
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const { error } = editing
      ? await createClient().rpc("edit_budget_category", {
          p_category_id: editing.id,
          p_name: name,
          p_parent_id: parentId || null,
          p_percentage: Number(pct),
          p_priority: Number(priority || 0),
          p_spending_limit: limit ? Number(limit) : null,
          p_color: color,
          p_icon: icon || null,
          p_is_active: isActive,
        })
      : await createClient().from("budget_categories").insert({
          household_id: data!.householdId,
          name,
          percentage: Number(pct),
          spending_limit: limit ? Number(limit) : null,
          parent_id: parentId || null,
          color,
          icon: icon || null,
          priority: Number(priority || data!.categories.length + 1),
          is_active: isActive,
        });
    setBusy(false);
    if (error) return setFormError(error.message);
    setDialog(false);
    setEditing(null);
    setName(""); setPct(""); setLimit(""); setParentId("");
    reload();
  }

  async function saveCategory(cat: BudgetCategory) {
    const d = drafts[cat.id];
    if (!d) return;
    setBusy(true);
    const { error } = await createClient().rpc("edit_budget_category", {
      p_category_id: cat.id,
      p_name: d.name ?? cat.name,
      p_parent_id: d.parent_id !== undefined ? d.parent_id : cat.parent_id,
      p_percentage: d.percentage !== undefined ? Number(d.percentage) : cat.percentage,
      p_priority: d.priority !== undefined ? Number(d.priority) : cat.priority,
      p_spending_limit:
        d.spending_limit !== undefined
          ? d.spending_limit === null || (d.spending_limit as unknown as string) === ""
            ? null
            : Number(d.spending_limit)
          : cat.spending_limit,
      p_color: d.color ?? cat.color,
      p_icon: d.icon !== undefined ? d.icon : cat.icon,
      p_is_active: d.is_active ?? cat.is_active,
    });
    setBusy(false);
    if (error) alert(`Simpan gagal: ${error.message}`);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[cat.id];
      return next;
    });
    reload();
  }

  async function removeCategory(cat: BudgetCategory) {
    if (!confirm(`Hapus pos "${cat.name}"? Pos yang sudah punya alokasi tidak dapat dihapus — nonaktifkan saja.`)) return;
    const { error } = await createClient().from("budget_categories").delete().eq("id", cat.id);
    if (error) alert(`Hapus gagal: ${error.message}`);
    reload();
  }

  const setDraft = (id: string, patch: Partial<BudgetCategory>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  return (
    <div>
      <PageTitle
        title="Anggaran"
        right={<Btn onClick={() => openCategory()}><Plus size={16} aria-hidden="true" /> Pos baru</Btn>}
      />
      <SectionTabs
        tabs={[
          { id: "pakai", label: "Penggunaan" },
          { id: "atur", label: "Pengaturan pos" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "pakai" && (
        <>
          <div className="mb-4">
            <select
              aria-label="Pilih periode"
              className="min-h-[42px] rounded-full border border-brand-600/30 bg-brand-50 px-4 text-sm font-semibold text-navy"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {lastPeriods(currentPeriod(), 12).map((p) => (
                <option key={p} value={p}>{periodLabel(p)}</option>
              ))}
            </select>
          </div>
          {usage.length === 0 ? (
            <EmptyState>Belum ada periode anggaran {periodLabel(period)}.</EmptyState>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {usage.map((u) => {
                const st = budgetStatus(u.allocated, u.spent);
                const pctUsed = u.allocated > 0 ? (u.spent / u.allocated) * 100 : 0;
                return (
                  <Card key={u.category_id} tint="tinted" className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-navy">{u.category_name}</span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={ALLOCATION_STATUS[u.allocation_status]?.tone ?? "slate"}>
                          {ALLOCATION_STATUS[u.allocation_status]?.label ?? u.allocation_status}
                        </Badge>
                        <EditButton
                          ariaLabel={`Ubah pos ${u.category_name}`}
                          onClick={() => {
                            const cat = data.categories.find((c) => c.id === u.category_id);
                            if (cat) openCategory(cat);
                          }}
                        />
                        <Badge tone={st === "melebihi" ? "rose" : st === "mendekati" ? "amber" : "emerald"}>
                          {st === "melebihi" ? "Melebihi" : st === "mendekati" ? "Mendekati batas" : st === "tanpa_alokasi" ? "Tanpa alokasi" : "Normal"}
                        </Badge>
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
                      <div>
                        <div className="text-xs text-slate-500">Budget awal</div>
                        <div className="font-bold text-navy">{formatIDR(u.allocated)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Realisasi</div>
                        <div className="font-bold text-navy">{formatIDR(u.spent)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Sisa</div>
                        <div className={`font-bold ${u.remaining < 0 ? "text-rose-600" : "text-navy"}`}>
                          {formatIDR(u.remaining)}
                        </div>
                      </div>
                    </div>
                    <div className="mt-3">
                      <ProgressBar pct={pctUsed} tone={u.color ?? "#1e7040"} />
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Alokasi {u.percentage}% dari pendapatan
                      {u.spending_limit ? ` • batas pengeluaran ${formatIDR(u.spending_limit)}` : ""}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === "atur" && (
        <Card tint="violet" className="p-5">
          <CardTitle
            icon={PiggyBank}
            right={
              <Badge tone={percentagesValid(data.categories.filter((c) => c.is_active)) ? "emerald" : "rose"}>
                Total pos aktif: {totalPct}%{" "}{percentagesValid(data.categories.filter((c) => c.is_active)) ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : "— harus 100%"}
              </Badge>
            }
          >
            Pos anggaran &amp; persentase
          </CardTitle>
          <p className="mb-4 text-sm leading-relaxed text-slate-600">
            Alokasi hanya berjalan bila total pos aktif tepat <b>100%</b>. Perubahan tidak mengubah periode lalu.
          </p>
          <div className="space-y-2">
            {data.categories.map((cat) => {
              const d = drafts[cat.id] ?? {};
              const dirty = drafts[cat.id] !== undefined;
              return (
                <div key={cat.id} className="anim-row rounded-xl bg-white/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-[1fr_110px_160px_auto] md:items-end">
                    <Field label="Nama pos">
                      <input
                        className={inputCls}
                        value={d.name ?? cat.name}
                        onChange={(e) => setDraft(cat.id, { name: e.target.value })}
                      />
                    </Field>
                    <Field label="Persentase %">
                      <input
                        className={inputCls}
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={d.percentage ?? cat.percentage}
                        onChange={(e) => setDraft(cat.id, { percentage: Number(e.target.value) })}
                      />
                    </Field>
                    <Field label="Batas pengeluaran (Rp, opsional)">
                      <input
                        className={inputCls}
                        type="number"
                        min={0}
                        value={d.spending_limit ?? cat.spending_limit ?? ""}
                        onChange={(e) =>
                          setDraft(cat.id, { spending_limit: e.target.value === "" ? null : Number(e.target.value) })
                        }
                        placeholder="Tanpa batas"
                      />
                    </Field>
                    <div className="flex items-center gap-2 pb-1">
                      <label className="flex items-center gap-2 text-sm font-medium text-navy">
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-emerald-600"
                          checked={d.is_active ?? cat.is_active}
                          onChange={(e) => setDraft(cat.id, { is_active: e.target.checked })}
                        />
                        Aktif
                      </label>
                      <Btn
                        className="min-h-[38px] px-4 text-xs"
                        disabled={!dirty || busy}
                        onClick={() => saveCategory(cat)}
                      >
                        Simpan
                      </Btn>
                      <Btn variant="ghost" className="min-h-[38px] px-2 text-xs" onClick={() => removeCategory(cat)}>
                        Hapus
                      </Btn>
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span
                      className="inline-block h-3 w-3 rounded-full border border-white shadow"
                      style={{ backgroundColor: cat.color ?? "#1e7040" }}
                    />
                    <label className="flex items-center gap-1">
                      Prioritas
                      <input
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-navy"
                        type="number"
                        value={d.priority ?? cat.priority}
                        onChange={(e) => setDraft(cat.id, { priority: Number(e.target.value) })}
                        aria-label={`Prioritas ${cat.name}`}
                      />
                    </label>
                    <label className="flex items-center gap-1">
                      Warna
                      <input
                        className="h-7 w-10 rounded-lg border border-slate-200 bg-white px-1 py-0.5"
                        type="color"
                        value={d.color ?? cat.color ?? "#1e7040"}
                        onChange={(e) => setDraft(cat.id, { color: e.target.value })}
                        aria-label={`Warna ${cat.name}`}
                      />
                    </label>
                    <EditButton ariaLabel={`Ubah pos ${cat.name}`} onClick={() => openCategory(cat)} />
                    {cat.parent_id ? " • subkategori" : ""}
                    <label className="ml-2 flex items-center gap-1">
                      Induk:
                      <select
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-navy"
                        value={d.parent_id ?? cat.parent_id ?? ""}
                        onChange={(e) => setDraft(cat.id, { parent_id: e.target.value || null })}
                      >
                        <option value="">— bukan subkategori —</option>
                        {data.categories
                          .filter((o) => o.id !== cat.id)
                          .map((o) => (
                            <option key={o.id} value={o.id}>{o.name}</option>
                          ))}
                      </select>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Dialog open={dialog} onClose={() => setDialog(false)} title={editing ? "Ubah pos anggaran" : "Pos anggaran baru"}>
        <form onSubmit={addCategory} className="space-y-4">
          <Field label="Nama pos">
            <input className={inputCls} required value={name} onChange={(e) => setName(e.target.value)} placeholder="cth. Pendidikan anak" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Persentase %">
              <input className={inputCls} type="number" step="0.01" min={0} max={100} required value={pct} onChange={(e) => setPct(e.target.value)} />
            </Field>
            <Field label="Warna">
              <input className={inputCls} type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            </Field>
          </div>
          <Field label="Batas pengeluaran (Rp, opsional)">
            <input className={inputCls} type="number" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Tanpa batas" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Prioritas">
              <input className={inputCls} type="number" required value={priority} onChange={(e) => setPriority(e.target.value)} />
            </Field>
            <Field label="Ikon (opsional)">
              <input className={inputCls} value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="cth. wallet" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-navy">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Pos aktif
          </label>
          <Field label="Induk (opsional — isi bila ini subkategori)">
            <select className={inputCls} value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">— bukan subkategori —</option>
              {data.categories.filter((o) => o.id !== editing?.id).map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </Field>
          <FormError message={formError} />
          <p className="text-xs text-slate-500">
            Sesuaikan pos lain agar total tetap 100%.
          </p>
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Menyimpan…" : editing ? "Simpan perubahan" : "Simpan pos"}
          </Btn>
        </form>
      </Dialog>
    </div>
  );
}
