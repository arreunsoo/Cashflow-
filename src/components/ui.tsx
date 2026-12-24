"use client";

import React, { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Pencil, X, type LucideIcon } from "lucide-react";
import { formatIDR, getHideBalancesFlag, MASKED_MONEY } from "@/lib/format";
import { PERSON_LABELS } from "@/lib/helpers";
import { useData } from "@/components/DataContext";

/* Bahasa warna kartu = PETA TINT Library (hex persis, rata):
 * emerald/rose/violet/sky/amber/teal/indigo/pink/cyan/lime.
 * Nama lama link (blue, slate) dipetakan ke padanan Library. */
export type Tint =
  | "emerald" | "rose" | "amber" | "violet" | "blue" | "pink" | "slate" | "tinted"
  | "sky" | "teal" | "indigo" | "cyan" | "lime";

const TINT_CLASS: Record<Tint, string> = {
  emerald: "card-tint-emerald",
  rose: "card-tint-rose",
  amber: "card-tint-amber",
  violet: "card-tint-violet",
  blue: "card-tint-sky",
  sky: "card-tint-sky",
  teal: "card-tint-teal",
  pink: "card-tint-pink",
  slate: "card-tint-indigo",
  indigo: "card-tint-indigo",
  cyan: "card-tint-cyan",
  lime: "card-tint-lime",
  tinted: "card-tinted",
};

export function Card({
  tint = "tinted",
  className = "",
  children,
  onClick,
}: {
  tint?: Tint;
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={`anim-item rounded-card border border-slate-200 bg-white shadow-card ${TINT_CLASS[tint]} ${onClick ? "cursor-pointer transition duration-200 hover:-translate-y-0.5 hover:shadow-card-hover" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

/* Judul kartu = komponen Title Library: teks 22px ExtraBold
 * rapat + chip ikon gradasi fern (#1e4a34 → #2e6b4a) 40px
 * membulat 14px, ikon putih 20px. Aksi opsional di kanan. */
export function CardTitle({
  children,
  right,
  icon: Icon,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2.5 text-[22px] font-extrabold leading-tight tracking-tight text-navy">
        {Icon && (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-[#1e4a34] to-[#2e6b4a] text-white">
            <Icon size={20} aria-hidden="true" />
          </span>
        )}
        {children}
      </h3>
      {right}
    </div>
  );
}

/* Baris kepala = PERSIS Library: judul halaman 28px ExtraBold di
 * kiri; di kanan pil "Sembunyikan/Tampilkan" dan pil "Sebagai
 * <nama>" (di link: nama pasangan dari akun yang login — akun
 * asli, bukan switcher; perbedaan platform yang dicatat).
 * Tanpa subjudul penjelas di bawah judul (kerampingan Library). */
export function PageTitle({
  title,
  right,
}: {
  title: string;
  right?: React.ReactNode;
}) {
  const { data, hideBalances, toggleHideBalances } = useData();
  const myMembership =
    data?.memberships.find(
      (m) => m.user_id === data.userId && m.household_id === data.householdId
    ) ?? data?.memberships.find((m) => m.user_id === data?.userId);
  const myName =
    myMembership?.display_name?.trim() ||
    (myMembership ? PERSON_LABELS[myMembership.role] : undefined) ||
    "Anggota";
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="min-w-0 text-[28px] font-extrabold leading-tight tracking-tight text-navy">
        {title}
      </h1>
      <span className="flex flex-wrap items-center gap-2">
        {right}
        <button
          type="button"
          onClick={toggleHideBalances}
          aria-pressed={hideBalances}
          aria-label={hideBalances ? "Tampilkan saldo" : "Sembunyikan saldo"}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#ccdccf] bg-[#f3f0dd] px-3 py-1.5 text-sm font-bold text-navy"
        >
          {hideBalances ? (
            <EyeOff size={17} aria-hidden="true" />
          ) : (
            <Eye size={17} aria-hidden="true" />
          )}
          {hideBalances ? "Tampilkan" : "Sembunyikan"}
        </button>
        <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#ccdccf] bg-[#f3f0dd] px-3 py-1.5 text-sm font-semibold text-navy">
          Sebagai
          <span className="rounded-full bg-white px-2 py-1 font-bold text-[#22392c]">
            {myName}
          </span>
        </span>
      </span>
    </div>
  );
}

type BtnVariant = "primary" | "danger" | "secondary" | "ghost" | "wa";

/* Varian tombol = PERSIS Btn Library: primer gradasi gelap
 * #263b2e → #16241b; danger gradasi #cf5b72 → #a83a50; soft
 * (secondary) #e9efdb / teks #2c4a36 / bingkai #cfdcbc; ghost
 * #e4efe0 / teks #16241b. Tanpa bayangan (Library datar). */
const BTN_CLASS: Record<BtnVariant, string> = {
  primary:
    "bg-gradient-to-br from-[#263b2e] to-[#16241b] text-white",
  danger:
    "bg-gradient-to-br from-[#cf5b72] to-[#a83a50] text-white",
  wa: "bg-gradient-to-br from-[#2e9e63] to-[#1e7a49] text-white",
  secondary:
    "bg-[#e9efdb] text-[#2c4a36] border border-[#cfdcbc]",
  ghost: "bg-[#e4efe0] text-[#16241b]",
};

export function Btn({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant }) {
  return (
    <button
      {...props}
      className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${BTN_CLASS[variant]} ${className}`}
    />
  );
}

/* Tombol Ubah = pola Library: pil soft berisi ikon Pencil 15px.
 * Dipakai di setiap baris catatan agar semua bagian bisa diedit
 * langsung dari daftar/detailnya. */
export function EditButton({
  label = "Ubah",
  ariaLabel,
  onClick,
  className = "",
}: {
  label?: string;
  ariaLabel?: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Btn
      type="button"
      variant="secondary"
      aria-label={ariaLabel ?? label}
      onClick={onClick}
      className={`min-h-[34px] px-3 text-xs ${className}`}
    >
      <Pencil size={15} aria-hidden="true" /> {label}
    </Btn>
  );
}

/* Isian formulir = PERSIS Library: membulat 2xl, bingkai #c9d8c2,
 * latar #fdfcf7, teks 15px semibold #22392c. */
export const inputCls =
  "w-full rounded-2xl border border-[#c9d8c2] bg-[#fdfcf7] px-3.5 py-2.5 text-[15px] font-semibold text-[#22392c] focus:border-[#2e6b4a] focus:outline-none focus:ring-2 focus:ring-[#2e6b4a]/25 disabled:bg-slate-100";

export function Field({
  label,
  children,
  hint,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-navy">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs font-semibold text-slate-500">{hint}</span>}
    </label>
  );
}

/** Dialog TERPUSAT di tengah layar = modal Library: backdrop
 * #22392c/55 dengan cf-fade, panel cf-pop membulat 28px dengan
 * bayangan fern-float dan latar permukaan #f7f6ec; judul 18px
 * ExtraBold; tombol tutup lingkaran putih/90 berisi X 18px.
 * `panelClassName` menimpa latar panel (dipakai lembar Menu
 * dengan gradasi Library-nya sendiri). */
export function Dialog({
  open,
  onClose,
  title,
  children,
  wide = false,
  panelClassName = "",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
  panelClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="cf-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[#22392c]/55 p-3"
      onClick={(e) => {
        if (ref.current && !ref.current.contains(e.target as Node)) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        ref={ref}
        className={`dialog-pop fern-float max-h-[92dvh] w-full ${wide ? "max-w-2xl" : "max-w-lg"} overflow-y-auto rounded-[28px] border border-[#c9d8c2] bg-[#f7f6ec] p-5 ${panelClassName}`}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-lg font-extrabold tracking-tight text-navy">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Tutup dialog"
            className="shrink-0 rounded-full bg-white/90 p-2 text-navy transition hover:bg-white"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* Lencana = Chip Library: pil teks 12px ExtraBold #22392c di
 * atas tinta lembut, masuk dengan cf-chip. */
export function Badge({
  children,
  tone = "slate",
}: {
  children: React.ReactNode;
  tone?: "emerald" | "rose" | "amber" | "violet" | "blue" | "pink" | "slate";
}) {
  const tones: Record<string, string> = {
    emerald: "bg-[#dde9d2] text-[#22392c]",
    rose: "bg-[#f3d9dc] text-[#8c2f42]",
    amber: "bg-[#f0e0ba] text-[#6e5410]",
    violet: "bg-[#e6ddcb] text-[#4c4630]",
    blue: "bg-[#d8e6d2] text-[#22392c]",
    pink: "bg-[#f7e3e9] text-[#8c3a5a]",
    slate: "bg-[#dde9d2] text-[#22392c]",
  };
  return (
    <span
      className={`cf-chip inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-extrabold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

/* Bar progres = PERSIS Library: rel h-1.5 bg #e2e8e4; isian
 * .cf-progress (transisi lebar .65s + kilau shine sekali jalan).
 * Warna bawaan hijau progres Library #2e7d5b. */
export function ProgressBar({
  pct,
  tone = "#2e7d5b",
}: {
  pct: number;
  tone?: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setShown(clamped);
      return;
    }
    const raf = requestAnimationFrame(() => setShown(clamped));
    return () => cancelAnimationFrame(raf);
  }, [clamped]);
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8e4]"
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="cf-progress h-full rounded-full"
        style={{ width: `${shown}%`, backgroundColor: tone }}
      />
    </div>
  );
}

/** Count-up halus (600ms, ease-out kubik) saat nilai berubah; langsung
 * tampil penuh bila prefers-reduced-motion. Dipakai BigMoney & StatCard. */
export function useCountUp(value: number, duration = 600) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  useEffect(() => {
    const from = prevRef.current;
    const to = value;
    prevRef.current = value;
    if (from === to) {
      setDisplay(to);
      return;
    }
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setDisplay(to);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(from + (to - from) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return display;
}

/* Nilai StatCard yang berbentuk angka murni / Rupiah / angka+akhiran
 * (mis. "75%") dianimasikan count-up; teks bebas tampil apa adanya. */
function parseAnimatable(value: string): { num: number; render: (n: number) => string } | null {
  const rp = value.match(/^Rp\s?([\d.]+)$/);
  if (rp) {
    const num = Number(rp[1].replace(/\./g, ""));
    if (!Number.isFinite(num)) return null;
    return { num, render: (n) => formatIDR(Math.round(n)) };
  }
  const m = value.match(/^(-?[\d.]+(?:,\d+)?)(\s?\D.*)?$/);
  if (m) {
    const num = Number(m[1].replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(num)) return null;
    const decimals = m[1].includes(",") ? (m[1].split(",")[1]?.length ?? 0) : 0;
    const suffix = m[2] ?? "";
    return {
      num,
      render: (n) =>
        n.toLocaleString("id-ID", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }) + suffix,
    };
  }
  return null;
}

/* Kartu angka ringkas = Kpi Library: label 13px bold redup,
 * nilai ExtraBold rapat (ukuran menyusut bila teks panjang),
 * sub 14px semibold redup. Count-up dipertahankan (550ms ala
 * Money Library lewat useCountUp di BigMoney/parse di sini). */
export function StatCard({
  tint,
  label,
  value,
  sub,
}: {
  tint: Tint;
  label: string;
  value: string;
  sub?: string;
}) {
  const parsed = parseAnimatable(value);
  const animated = useCountUp(parsed?.num ?? 0);
  const text = parsed ? parsed.render(animated) : value;
  const size =
    text.length >= 17
      ? "text-sm"
      : text.length >= 15
        ? "text-base"
        : text.length >= 13
          ? "text-lg"
          : text.length >= 11
            ? "text-[21px]"
            : "text-[26px]";
  return (
    <Card tint={tint} className="p-4">
      <div className="text-[13px] font-bold text-slate-500">{label}</div>
      <div className={`mt-1 whitespace-nowrap font-extrabold leading-tight tracking-tight text-navy ${size}`}>
        {text}
      </div>
      {sub && <div className="mt-0.5 text-sm font-semibold text-slate-500">{sub}</div>}
    </Card>
  );
}

/**
 * Angka uang besar = komponen Money Library: awalan "Rp" tampil
 * 0.55em ExtraBold opacity-85 di depan nominal (TANPA akhiran
 * ",00"), tanda minus − di depan "Rp", count-up 550ms ease-out
 * kubik. Ukuran relatif terhadap font-size induk (em) — bungkus
 * dengan kelas ukuran + font-extrabold di tempat pemakaian.
 */
export function BigMoney({
  value,
  className = "",
}: {
  value: number;
  className?: string;
}) {
  // Count-up 550ms saat nilai berubah (durasi Money Library).
  const display = useCountUp(value, 550);
  if (getHideBalancesFlag()) {
    return <span className={className}>{MASKED_MONEY}</span>;
  }
  const negative = display < 0;
  const digits = formatIDR(Math.abs(display)).replace(/^Rp\s*/, "");
  return (
    <span className={className}>
      <span className="mr-1 text-[0.55em] font-extrabold opacity-85">
        {negative ? "−" : ""}Rp
      </span>
      {digits}
    </span>
  );
}

/* Keadaan kosong = Empty Library: kotak putus-putus #bccfb2 di
 * atas putih/90, teks 14px semibold #51665a. */
export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[18px] border border-dashed border-[#bccfb2] bg-white/90 px-4 py-6 text-center text-sm font-semibold text-[#51665a]">
      {children}
    </div>
  );
}

/* Memuat = kerangka shimmer Library: blok hero bertinta + dua
 * kartu berkedip lembut (cf-shimmer), bukan pemutar. */
export function LoadingState() {
  return (
    <div className="mx-auto max-w-md pt-10" role="status" aria-label="Memuat">
      <div className="cf-shimmer h-40 rounded-[28px] bg-[#dde9d2]" />
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="cf-shimmer h-24 rounded-[28px] bg-[#f0e6c8]" style={{ animationDelay: ".12s" }} />
        <div className="cf-shimmer h-24 rounded-[28px] bg-[#faf1dd]" style={{ animationDelay: ".24s" }} />
      </div>
      <p className="mt-4 text-center font-bold text-navy">Memuat Cashflow…</p>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card tint="rose" className="p-5 text-center">
      <p className="font-semibold text-rose-700">Gagal memuat data</p>
      <p className="mt-1 break-words text-sm text-slate-600">{message}</p>
      {onRetry && (
        <Btn variant="secondary" className="mt-3" onClick={onRetry}>
          Coba lagi
        </Btn>
      )}
    </Card>
  );
}

/** Baris pil tab seksi: hanya seksi terpilih yang tampil (pola Priyanida). */
export function SectionTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: string; label: string }[];
  active: string;
  onChange: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("[data-active='true']");
    el?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [active]);
  return (
    <div className="sticky top-0 z-30 -mx-4 mb-4 bg-[#e9f2da] px-4 py-2">
      <div
        ref={ref}
        className="no-scrollbar fade-x-edges flex snap-x gap-2 overflow-x-auto py-1"
        role="tablist"
      >
        {tabs.map((t) => {
          const isActive = t.id === active;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={isActive}
              data-active={isActive}
              onClick={() => onChange(t.id)}
              className={`shrink-0 snap-start whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition ${
                isActive
                  ? "bg-gradient-to-br from-[#263b2e] to-[#16241b] text-white"
                  : "border border-[#c9d8c2] bg-white/80 text-navy hover:bg-white"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="feedback-in rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
      {message}
    </div>
  );
}

export function FormSuccess({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="feedback-in rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
      {message}
    </div>
  );
}
