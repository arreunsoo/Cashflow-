"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useData } from "@/components/DataContext";
import { Dialog, LoadingState } from "@/components/ui";
import { PERSON_LABELS } from "@/lib/helpers";
import {
  LayoutDashboard,
  ArrowDownCircle,
  ArrowUpCircle,
  Wallet,
  Sprout,
  GraduationCap,
  PiggyBank,
  ShieldCheck,
  TrendingUp,
  HandCoins,
  Users,
  CalendarDays,
  Goal,
  BarChart3,
  FileUp,
  Bell,
  Settings,
  Menu,
  LogOut,
  type LucideIcon,
} from "lucide-react";

/* Set ikon = PERSIS Library (koreksi owner 2026-12-08 22:13):
 * komponen Lucide yang sama persis dengan SECTIONS Library —
 * satu keluarga line-icon, bukan emoji/glyph teks. Pemetaan per
 * menu terkunci oleh asersi B8. */
const NAV: { href: string; label: string; icon: LucideIcon; short: string }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, short: "Dashboard" },
  { href: "/pendapatan", label: "Pendapatan", icon: ArrowDownCircle, short: "Pendapatan" },
  { href: "/pengeluaran", label: "Pengeluaran", icon: ArrowUpCircle, short: "Pengeluaran" },
  { href: "/rekening", label: "Rekening", icon: Wallet, short: "Rekening" },
  { href: "/sampingan", label: "Pemasukan Sampingan", icon: Sprout, short: "Sampingan" },
  { href: "/pelajar", label: "Pelajar", icon: GraduationCap, short: "Pelajar" },
  { href: "/anggaran", label: "Anggaran", icon: PiggyBank, short: "Anggaran" },
  { href: "/dana-darurat", label: "Dana Darurat", icon: ShieldCheck, short: "Darurat" },
  { href: "/investasi", label: "Investasi", icon: TrendingUp, short: "Investasi" },
  { href: "/utang", label: "Utang & Piutang", icon: HandCoins, short: "Utang" },
  { href: "/patungan", label: "Patungan", icon: Users, short: "Patungan" },
  { href: "/kalender", label: "Kalender", icon: CalendarDays, short: "Kalender" },
  { href: "/tujuan", label: "Tujuan Keuangan", icon: Goal, short: "Tujuan" },
  { href: "/laporan", label: "Laporan", icon: BarChart3, short: "Laporan" },
  { href: "/impor", label: "Impor Jurnal", icon: FileUp, short: "Impor" },
  { href: "/notifikasi", label: "Notifikasi", icon: Bell, short: "Notifikasi" },
  { href: "/pengaturan", label: "Pengaturan", icon: Settings, short: "Atur" },
];

const PUBLIC_PATHS = ["/login", "/register", "/setup", "/lupa-sandi", "/reset-sandi"];
/* Empat menu utama navigasi bawah PERSIS versi Library:
 * Dashboard, Pendapatan, Pengeluaran, Rekening (+ Lainnya). */
const MOBILE_MAIN = ["/", "/pendapatan", "/pengeluaran", "/rekening"];

/* Warna per menu = MENU_COLORS Library, nilai hex PERSIS
 * (tile = latar+bingkai tile lembar Menu; chip = chip ikon lebih
 * pekat + warna ikonnya; nav = latar tombol nav bawah nonaktif). */
const MENU_COLORS: Record<string, { tile: string; chip: string; nav: string }> = {
  "/": { tile: "bg-[#ddefdc] border-[#b3d6b0]", chip: "bg-[#a3cda0] text-[#1d5c3a]", nav: "bg-[#e2f0db]" },
  "/pendapatan": { tile: "bg-[#d7efe1] border-[#a9d8bf]", chip: "bg-[#96d0b2] text-[#12634a]", nav: "bg-[#ddf2e5]" },
  "/pengeluaran": { tile: "bg-[#f6ded9] border-[#e6b9b0]", chip: "bg-[#e7a99d] text-[#933d2c]", nav: "bg-[#f8e4e0]" },
  "/rekening": { tile: "bg-[#dfe9f2] border-[#b4cadd]", chip: "bg-[#a3bfd8] text-[#33587a]", nav: "bg-[#e6eef6]" },
  "/sampingan": { tile: "bg-[#eef3cf] border-[#d5e09e]", chip: "bg-[#cddd90] text-[#576f22]", nav: "bg-[#f1f5d8]" },
  "/pelajar": { tile: "bg-[#e8f3d8] border-[#c4dda0]", chip: "bg-[#b9d98c] text-[#42631c]", nav: "bg-[#eef6df]" },
  "/anggaran": { tile: "bg-[#e9e3f1] border-[#cec2e0]", chip: "bg-[#c2b3dc] text-[#56467c]", nav: "bg-[#eee9f5]" },
  "/dana-darurat": { tile: "bg-[#f7ead0] border-[#ead29e]", chip: "bg-[#ecc987] text-[#865c0e]", nav: "bg-[#f9efda]" },
  "/investasi": { tile: "bg-[#d2e9de] border-[#a2cdb6]", chip: "bg-[#8ac2a6] text-[#155c44]", nav: "bg-[#dbf0e5]" },
  "/utang": { tile: "bg-[#f3e0d2] border-[#e2bda2]", chip: "bg-[#dda887] text-[#864628]", nav: "bg-[#f6e6da]" },
  "/patungan": { tile: "bg-[#f7e1e8] border-[#eac0cf]", chip: "bg-[#e7a9bf] text-[#8c3a5a]", nav: "bg-[#f9e8ee]" },
  "/kalender": { tile: "bg-[#f5eed4] border-[#e6d8a9]", chip: "bg-[#e2d08f] text-[#75600f]", nav: "bg-[#f7f1dd]" },
  "/tujuan": { tile: "bg-[#e6eed2] border-[#c7d69f]", chip: "bg-[#b5ca85] text-[#50682a]", nav: "bg-[#ecf2dc]" },
  "/laporan": { tile: "bg-[#deecec] border-[#b2d2d2]", chip: "bg-[#9cc6c6] text-[#2f6565]", nav: "bg-[#e5f1f1]" },
  "/impor": { tile: "bg-[#d9efe8] border-[#a9d8c9]", chip: "bg-[#94cdbb] text-[#1d6b56]", nav: "bg-[#e0f2ec]" },
  "/notifikasi": { tile: "bg-[#f7ead0] border-[#ead29e]", chip: "bg-[#ecc987] text-[#865c0e]", nav: "bg-[#f9efda]" },
  "/pengaturan": { tile: "bg-[#eae7d8] border-[#d2cbae]", chip: "bg-[#c8bf9c] text-[#615a36]", nav: "bg-[#efecdf]" },
};
/* Warna tombol "Lainnya" = LAINNYA_COLORS Library. */
const LAINNYA_COLORS = { chip: "bg-[#e8cf95] text-[#7a5c14]", nav: "bg-[#f6ecd2]" };

export default function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data, loading, noHousehold } = useData();
  const [menuOpen, setMenuOpen] = useState(false);
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (!isPublic && noHousehold) router.replace("/setup");
  }, [isPublic, noHousehold, router]);

  if (isPublic) return <>{children}</>;

  const unread = data?.notifications.filter((x) => !x.is_read).length ?? 0;
  const householdName =
    data?.memberships.find((m) => m.household_id === data.householdId)?.households
      ?.name ?? "Cashflow";

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl">
      {/* Sidebar desktop = PERSIS Library: panel gradasi hijau
          fern gelap (#173d2c → #1f5138 → #2e6b4a), nama household
          putih ExtraBold + nama pasangan di bawahnya; item pil
          penuh — aktif putih dengan teks #1e4a34 & chip #e0eee4
          (cf-navpop), nonaktif teks #e2ecd9 dengan chip warna
          menu MENU_COLORS. */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r border-[#1f5138] bg-gradient-to-b from-[#173d2c] via-[#1f5138] to-[#2e6b4a] p-4 md:flex">
        <p className="px-2 pb-1 text-lg font-extrabold tracking-tight text-white">
          {householdName}
        </p>
        <p className="px-2 pb-3 text-sm font-semibold text-[#d8e6d2]">
          {PERSON_LABELS.suami} &amp; {PERSON_LABELS.istri}
        </p>
        <nav className="flex-1 space-y-1" aria-label="Navigasi utama">
          {NAV.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            const colors = MENU_COLORS[item.href];
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2.5 rounded-full px-2.5 py-1.5 text-[15px] transition ${
                  active
                    ? "bg-white font-bold text-[#1e4a34]"
                    : "font-semibold text-[#e2ecd9] hover:bg-white/10"
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] ${
                    active ? "cf-navpop bg-[#e0eee4] text-[#2e6b4a]" : colors?.chip ?? ""
                  }`}
                >
                  <item.icon size={18} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 break-words leading-snug">{item.label}</span>
                {item.href === "/notifikasi" && unread > 0 && (
                  <span className="rounded-full bg-[#cf5b72] px-2 py-0.5 text-[11px] font-bold text-white">
                    {unread}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <button
          onClick={signOut}
          className="mt-2 flex min-h-11 items-center gap-2.5 rounded-full px-2.5 py-1.5 text-left text-[15px] font-semibold text-[#e2ecd9] transition hover:bg-white/10"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/10 text-white">
            <LogOut size={18} aria-hidden="true" />
          </span>
          Keluar
        </button>
      </aside>

      {/* Kolom konten (tanpa header bar mobile — persis Library:
          judul halaman besar + pil Sembunyikan/Sebagai tampil
          dari PageTitle tiap halaman). Clearance bawah mobile
          dihitung dari tinggi nav melayang + safe-area + ruang
          lega: elemen terakhir selalu bisa ter-scroll penuh ke
          atas nav (regresi screenshot owner: kartu tertutup nav). */}
      <main className="min-w-0 flex-1 px-3 pb-[calc(10rem+env(safe-area-inset-bottom))] pt-3 sm:px-5 md:pb-12 md:pt-5">
        {loading && !data ? (
          <LoadingState />
        ) : (
          <div key={pathname} className="page-enter">
            {children}
          </div>
        )}
      </main>

      {/* Navigasi bawah mobile = PERSIS Library: bar melayang
          inset-x-3 (jarak bawah = .75rem + safe-area), membulat
          28px, bingkai #bfcfae, latar #f6f3e2, bayangan fern-float,
          grid 5 kolom gap-1. Tiap tombol membulat 22px min-h-14,
          label 9px ExtraBold rapat, ikon 18px di dalam chip
          LINGKARAN 32px berwarna menu (MENU_COLORS); AKTIF =
          gradasi #17402c → #2e6b4a teks putih dengan chip
          bg-white/25 + cf-navpop. Tombol "Lainnya" berstatus
          aktif bila halaman berjalan bukan 4 menu utama (logika
          Library). Anti-potong (koreksi owner 16:25): grid-cols-5
          + min-w-0 membuat kelima tombol menyusut rata di dalam
          bar yang dibatasi inset-x-3 — tidak ada yang meluber
          keluar tepi. Nav disembunyikan selama lembar Menu
          terbuka (Library melepas nav dari layar). */}
      {!menuOpen && (
        <nav
          aria-label="Navigasi bawah"
          className="fern-float fixed inset-x-3 z-40 rounded-[28px] border border-[#bfcfae] bg-[#f6f3e2] p-1.5 md:hidden"
          style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
        >
          <div className="grid grid-cols-5 gap-1">
            {NAV.filter((i) => MOBILE_MAIN.includes(i.href)).map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              const colors = MENU_COLORS[item.href];
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-[22px] px-0.5 py-1.5 text-center text-[9px] font-extrabold leading-[1.15] tracking-tight ${
                    active
                      ? "bg-gradient-to-br from-[#17402c] to-[#2e6b4a] text-white"
                      : `${colors?.nav ?? ""} text-[#2c4436]`
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      active ? "cf-navpop bg-white/25 text-white" : colors?.chip ?? ""
                    }`}
                  >
                    <item.icon size={18} aria-hidden="true" />
                  </span>
                  <span className="w-full break-words [overflow-wrap:anywhere]">
                    {item.label}
                  </span>
                </Link>
              );
            })}
            {(() => {
              const lainnyaActive = !MOBILE_MAIN.some((h) =>
                h === "/" ? pathname === "/" : pathname.startsWith(h)
              );
              return (
                <button
                  type="button"
                  onClick={() => setMenuOpen(true)}
                  aria-current={lainnyaActive ? "page" : undefined}
                  className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-[22px] px-0.5 py-1.5 text-center text-[9px] font-extrabold leading-[1.15] tracking-tight ${
                    lainnyaActive
                      ? "bg-gradient-to-br from-[#17402c] to-[#2e6b4a] text-white"
                      : `${LAINNYA_COLORS.nav} text-[#2c4436]`
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      lainnyaActive
                        ? "cf-navpop bg-white/25 text-white"
                        : LAINNYA_COLORS.chip
                    }`}
                  >
                    <Menu size={18} aria-hidden="true" />
                  </span>
                  <span className="w-full break-words [overflow-wrap:anywhere]">
                    Lainnya
                  </span>
                </button>
              );
            })()}
          </div>
        </nav>
      )}

      {/* Lembar Menu = PERSIS Library: dialog di tengah berpanel
          gradasi #e0edd2 → #f1f0df → #faf0d7 bingkai #c2d4b2,
          judul "Menu", grid 3 kolom gap-2; tile membulat 2xl
          min-h-[6.5rem] teks 12px ExtraBold #22392c dengan chip
          ikon 44px membulat 14px (ikon 21px) berwarna
          MENU_COLORS, masuk berjenjang cf-tile 30ms; tile aktif
          ring-2 #17402c ring-inset. Label terbungkus penuh.
          TIDAK ada tombol Keluar di sini — Keluar tinggal di
          halaman Pengaturan (seperti Library). */}
      <Dialog
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Menu"
        panelClassName="border-[#c2d4b2] bg-gradient-to-b from-[#e0edd2] via-[#f1f0df] to-[#faf0d7]"
      >
        <div className="grid grid-cols-3 gap-2">
          {NAV.map((item, idx) => {
            const colors = MENU_COLORS[item.href];
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                aria-current={active ? "page" : undefined}
                style={{ animationDelay: `${idx * 30}ms` }}
                className={`cf-tile relative flex min-h-[6.5rem] min-w-0 flex-col items-center justify-center gap-2 rounded-2xl border px-1.5 py-2.5 text-center text-[12px] font-extrabold leading-tight text-[#22392c] sm:text-[13px] ${colors?.tile ?? ""} ${
                  active ? "ring-2 ring-inset ring-[#17402c]" : ""
                }`}
              >
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${colors?.chip ?? ""}`}
                >
                  <item.icon size={21} aria-hidden="true" />
                </span>
                <span className="w-full break-words [overflow-wrap:anywhere]">
                  {item.label}
                </span>
                {item.href === "/notifikasi" && unread > 0 && (
                  <span className="absolute right-2 top-2 rounded-full bg-[#cf5b72] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {unread}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </Dialog>
    </div>
  );
}
