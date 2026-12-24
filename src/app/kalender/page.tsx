"use client";

import { useMemo, useState } from "react";
import { useData } from "@/components/DataContext";
import {
  Badge, Btn, Card, CardTitle, EmptyState, ErrorState, PageTitle,
} from "@/components/ui";
import { CalendarDays } from "lucide-react";
import {
  currentPeriod, formatDate, formatIDR, periodLabel, shiftPeriod, todayJakarta,
} from "@/lib/format";
import { advanceDate } from "@/lib/helpers";

type EventKind = "cicilan" | "tagihan" | "pemasukan" | "gajian" | "piutang";

interface CalEvent {
  id: string;
  date: string; // 'YYYY-MM-DD'
  label: string;
  amount: number | null;
  kind: EventKind;
}

const KIND_META: Record<
  EventKind,
  { label: string; tone: "emerald" | "rose" | "amber" | "blue" | "violet"; dot: string }
> = {
  cicilan: { label: "Cicilan utang", tone: "rose", dot: "#e11d48" },
  tagihan: { label: "Tagihan rutin", tone: "amber", dot: "#d97706" },
  pemasukan: { label: "Pemasukan rutin", tone: "emerald", dot: "#1e7040" },
  gajian: { label: "Gajian", tone: "blue", dot: "#2563eb" },
  piutang: { label: "Piutang jatuh tempo", tone: "violet", dot: "#7c3aed" },
};

const WEEKDAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

/** Geser tanggal 'YYYY-MM-DD' mundur satu periode (kebalikan advanceDate). */
function retreatDate(date: string, frequency: "weekly" | "monthly" | "yearly"): string {
  const d = new Date(date + "T00:00:00Z");
  if (frequency === "weekly") {
    d.setUTCDate(d.getUTCDate() - 7);
  } else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    if (frequency === "monthly") d.setUTCMonth(d.getUTCMonth() - 1);
    else d.setUTCFullYear(d.getUTCFullYear() - 1);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
  }
  return d.toISOString().slice(0, 10);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toISO(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export default function KalenderPage() {
  const { data, loading, error, reload } = useData();
  const [month, setMonth] = useState(currentPeriod()); // 'YYYY-MM'
  const [selected, setSelected] = useState(todayJakarta());

  const events = useMemo<CalEvent[]>(() => {
    if (!data) return [];
    const out: CalEvent[] = [];
    const [y, m] = month.split("-").map(Number);
    const last = daysInMonth(y, m);
    const monthStart = toISO(y, m, 1);
    const monthEnd = toISO(y, m, last);

    // Cicilan utang aktif: jatuh tempo bulanan pada due_day (dijepit).
    for (const d of data.debts) {
      if (d.status !== "active" || !d.due_day) continue;
      const day = Math.min(d.due_day, last);
      out.push({
        id: `debt-${d.id}`,
        date: toISO(y, m, day),
        label: `Cicilan ${d.creditor}`,
        amount: d.monthly_payment,
        kind: "cicilan",
      });
    }

    // Tagihan/pemasukan berulang: proyeksikan next_date ke bulan terpilih.
    for (const r of data.recurring) {
      if (!r.is_active) continue;
      const kind: EventKind = r.kind === "income" ? "pemasukan" : "tagihan";
      const seen = new Set<string>();
      let back = r.next_date;
      for (let i = 0; i < 24 && back >= monthStart; i++) {
        if (back <= monthEnd && !seen.has(back)) {
          seen.add(back);
          out.push({ id: `rec-${r.id}-${back}`, date: back, label: r.name, amount: r.amount, kind });
        }
        back = retreatDate(back, r.frequency);
      }
      let fwd = r.next_date;
      for (let i = 0; i < 24 && fwd <= monthEnd; i++) {
        if (fwd >= monthStart && !seen.has(fwd)) {
          seen.add(fwd);
          out.push({ id: `rec-${r.id}-${fwd}`, date: fwd, label: r.name, amount: r.amount, kind });
        }
        fwd = advanceDate(fwd, r.frequency);
      }
    }

    // Perkiraan gajian.
    if (data.settings?.payday_day) {
      const day = Math.min(data.settings.payday_day, last);
      out.push({
        id: "payday",
        date: toISO(y, m, day),
        label: "Perkiraan gajian",
        amount: null,
        kind: "gajian",
      });
    }

    // Piutang aktif yang jatuh tempo bulan ini.
    for (const r of data.receivables) {
      if (r.status !== "active" || !r.due_date) continue;
      if (r.due_date.slice(0, 7) !== month) continue;
      out.push({
        id: `recv-${r.id}`,
        date: r.due_date,
        label: `Piutang ${r.borrower_name}`,
        amount: r.outstanding,
        kind: "piutang",
      });
    }

    return out.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
  }, [data, month]);

  if (loading && !data) return null;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const today = todayJakarta();
  const [y, m] = month.split("-").map(Number);
  const last = daysInMonth(y, m);
  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Minggu
  const prevLast = daysInMonth(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1);

  interface Cell { iso: string; day: number; inMonth: boolean }
  const cells: Cell[] = [];
  for (let i = firstWeekday - 1; i >= 0; i--) {
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    cells.push({ iso: toISO(py, pm, prevLast - i), day: prevLast - i, inMonth: false });
  }
  for (let d = 1; d <= last; d++) cells.push({ iso: toISO(y, m, d), day: d, inMonth: true });
  while (cells.length % 7 !== 0) {
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    const d = cells.length - (firstWeekday + last) + 1;
    cells.push({ iso: toISO(ny, nm, d), day: d, inMonth: false });
  }

  const byDate = new Map<string, CalEvent[]>();
  for (const e of events) {
    const arr = byDate.get(e.date) ?? [];
    arr.push(e);
    byDate.set(e.date, arr);
  }
  const selectedEvents = byDate.get(selected) ?? [];

  const goMonth = (delta: number) => {
    const next = shiftPeriod(month, delta);
    setMonth(next);
    if (selected.slice(0, 7) !== next) setSelected(`${next}-01`);
  };

  return (
    <div>
      <PageTitle
        title="Kalender Keuangan"
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Btn variant="secondary" onClick={() => goMonth(-1)} aria-label="Bulan sebelumnya">
              ←
            </Btn>
            <Btn
              variant="secondary"
              onClick={() => {
                const cur = currentPeriod();
                setMonth(cur);
                setSelected(today);
              }}
            >
              Bulan ini
            </Btn>
            <Btn variant="secondary" onClick={() => goMonth(1)} aria-label="Bulan berikutnya">
              →
            </Btn>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-x-4 gap-y-1.5">
        {(Object.keys(KIND_META) as EventKind[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: KIND_META[k].dot }} />
            {KIND_META[k].label}
          </span>
        ))}
      </div>

      <Card tint="tinted" className="p-4 sm:p-5">
        <div className="grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map((w) => (
            <div key={w} className="pb-1 text-center text-xs font-bold uppercase tracking-wide text-slate-500">
              {w}
            </div>
          ))}
          {cells.map((c) => {
            const dayEvents = byDate.get(c.iso) ?? [];
            const isToday = c.iso === today;
            const isSelected = c.iso === selected;
            return (
              <button
                key={c.iso}
                onClick={() => setSelected(c.iso)}
                aria-label={`${formatDate(c.iso)}${dayEvents.length ? `, ${dayEvents.length} kejadian` : ""}`}
                className={`anim-row flex min-h-[64px] flex-col items-stretch gap-1 rounded-xl border p-1.5 text-left transition sm:min-h-[84px] ${
                  isSelected
                    ? "border-brand-600 bg-brand-100/80 shadow-sm"
                    : "border-brand-600/10 bg-white/60 hover:bg-white"
                } ${c.inMonth ? "" : "opacity-40"}`}
              >
                <span
                  className={`inline-flex h-6 w-6 items-center justify-center self-start rounded-full text-xs font-bold ${
                    isToday ? "bg-[#161c19] text-white" : "text-navy"
                  }`}
                >
                  {c.day}
                </span>
                {dayEvents.length > 0 && (
                  <>
                    <span className="flex gap-1 px-0.5 sm:hidden">
                      {dayEvents.slice(0, 3).map((e) => (
                        <span
                          key={e.id}
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: KIND_META[e.kind].dot }}
                        />
                      ))}
                    </span>
                    <span className="hidden space-y-0.5 sm:block">
                      {dayEvents.slice(0, 2).map((e) => (
                        <span
                          key={e.id}
                          className="block break-words rounded-md px-1 py-0.5 text-[11px] font-semibold leading-snug text-white"
                          style={{ backgroundColor: KIND_META[e.kind].dot }}
                        >
                          {e.label}
                        </span>
                      ))}
                      {dayEvents.length > 2 && (
                        <span className="block px-1 text-[11px] font-semibold text-slate-500">
                          +{dayEvents.length - 2} lainnya
                        </span>
                      )}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      <Card tint="blue" className="mt-4 p-5">
        <CardTitle icon={CalendarDays}>Kejadian — {formatDate(selected)}</CardTitle>
        {selectedEvents.length === 0 ? (
          <EmptyState>Tidak ada kejadian pada tanggal ini.</EmptyState>
        ) : (
          <div className="space-y-2">
            {selectedEvents.map((e) => (
              <div
                key={e.id}
                className="anim-row flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/60 px-3 py-2.5"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: KIND_META[e.kind].dot }}
                  />
                  <span className="font-semibold text-navy">{e.label}</span>
                  <Badge tone={KIND_META[e.kind].tone}>{KIND_META[e.kind].label}</Badge>
                </span>
                {e.amount !== null && (
                  <span className="font-bold text-navy">{formatIDR(e.amount)}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
