import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";
import Shell from "@/components/Shell";
import { DataProvider } from "@/components/DataContext";

/* Arah gaya Fern: tipografi Manrope — judul & angka besar ExtraBold
 * dengan tracking ketat, isi reguler abu gelap. */
const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-manrope",
  fallback: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
});

export const metadata: Metadata = {
  title: "Cashflow — Keuangan Keluarga",
  description:
    "Aplikasi keuangan keluarga bersama: pendapatan suami-istri, alokasi anggaran otomatis, dana darurat, investasi, utang, tujuan, dan kekayaan bersih.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#101613",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={manrope.variable}>
      <body className="font-sans">
        <DataProvider>
          <Shell>{children}</Shell>
        </DataProvider>
      </body>
    </html>
  );
}
