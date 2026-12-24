"use client";

import { useState } from "react";
import { useData } from "@/components/DataContext";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Btn, Card, EmptyState, ErrorState, PageTitle,
} from "@/components/ui";
import { formatDateTime } from "@/lib/format";

const TYPE_TONE: Record<string, "emerald" | "rose" | "amber" | "violet" | "blue" | "slate"> = {
  budget: "amber",
  debt: "rose",
  emergency: "blue",
  investment: "violet",
  income: "emerald",
  system: "slate",
};

const TYPE_LABEL: Record<string, string> = {
  budget: "Anggaran",
  debt: "Cicilan",
  emergency: "Dana darurat",
  investment: "Investasi",
  income: "Pendapatan",
  system: "Sistem",
};

export default function NotifikasiPage() {
  const { data, loading, error, reload } = useData();
  const [busy, setBusy] = useState(false);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  async function refresh() {
    setBusy(true);
    await createClient().rpc("refresh_notifications", { p_household: data!.householdId });
    setBusy(false);
    reload();
  }

  async function toggleRead(id: string, isRead: boolean) {
    await createClient().from("notifications").update({ is_read: !isRead }).eq("id", id);
    reload();
  }

  async function markAllRead() {
    await createClient()
      .from("notifications")
      .update({ is_read: true })
      .eq("household_id", data!.householdId)
      .eq("is_read", false);
    reload();
  }

  const unread = data.notifications.filter((x) => !x.is_read).length;

  return (
    <div>
      <PageTitle
        title="Notifikasi"
        right={
          <div className="flex gap-2">
            <Btn variant="secondary" onClick={markAllRead} disabled={unread === 0}>
              Tandai semua dibaca
            </Btn>
            <Btn onClick={refresh} disabled={busy}>
              {busy ? "Memeriksa…" : "Periksa sekarang"}
            </Btn>
          </div>
        }
      />
      <Card tint="amber" className="p-5">
        {data.notifications.length === 0 ? (
          <EmptyState>
            Belum ada notifikasi. Tekan “Periksa sekarang”.
          </EmptyState>
        ) : (
          <div className="space-y-2">
            {data.notifications.map((n) => (
              <div
                key={n.id}
                className={`flex flex-wrap items-start justify-between gap-2 rounded-xl px-3 py-3 ${
                  n.is_read ? "bg-white/40 opacity-75" : "bg-white/70"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={TYPE_TONE[n.type] ?? "slate"}>{TYPE_LABEL[n.type] ?? n.type}</Badge>
                    <span className="font-semibold text-navy">{n.title}</span>
                    {!n.is_read && <Badge tone="rose">Baru</Badge>}
                  </div>
                  {n.body && <p className="mt-1 text-sm text-slate-600">{n.body}</p>}
                  <div className="mt-0.5 text-xs font-medium text-slate-500">{formatDateTime(n.created_at)}</div>
                </div>
                <Btn variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => toggleRead(n.id, n.is_read)}>
                  {n.is_read ? "Tandai belum dibaca" : "Tandai dibaca"}
                </Btn>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
