import type { Config } from "tailwindcss";

/**
 * Bahasa desain: register warna FERN (panduan Figma pilihan owner;
 * perintah owner FINAL 2026-12-08 sore: "warnanya sesuai yang
 * panduan figma, jgn samain warnanya kyk Priyanida" — BUKAN
 * navy→teal Priyanida, BUKAN tinta pekat jenuh):
 * - Latar halaman gradasi pastel LEMBUT sage-green → krem/kuning
 *   pucat ala preview Fern. Tetap tema terang, BUKAN mode gelap.
 * - Hijau fern/emerald ("brand") = warna utama & makna positif;
 *   aksen amber/kuning hangat untuk grafik mini & penanda.
 * - Kartu putih/krem lembut sangat bulat, bertinta pastel halus;
 *   SEMUA permukaan berwarna (aturan owner) dengan saturasi lembut
 *   — tenang, premium, tidak neon, tidak ramai, tanpa navigasi
 *   pelangi (navigasi & tile menu satu keluarga sage/fern).
 * - Tombol primer pil nyaris hitam (khas Fern); badge status
 *   bertinta lembut.
 * - Teks judul & angka: tinta nyaris hitam kehijauan ("navy"
 *   dipertahankan namanya agar kelas lama tetap berlaku); teks
 *   sekunder abu kehijauan yang dipergelap agar kontrasnya lolos
 *   (font jelas — perintah owner).
 */
const config: Config = {
  /* Aplikasi selalu terang: varian dark: hanya aktif dengan kelas
   * .dark manual yang tidak pernah dipasang — mode gelap sistem
   * tidak dapat membalik aplikasi (keputusan owner). */
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        /* "brand" = hijau FERN/emerald (panduan Figma Fern): warna
         * utama aplikasi & makna positif. Dipakai chip, fokus,
         * aksen navigasi, dan hero. */
        /* Skala "brand" diselaraskan PERSIS ke token Library
         * (mirror penuh 2026-12-08 malam): fern-soft #dde9d2,
         * hijau progres #2e7d5b, fern/accent #2e6b4a, fern-deep
         * #1e4a34, hijau sidebar #1f5138, hijau terdalam #173d2c. */
        brand: {
          50: "#f0f5e6",
          100: "#dde9d2",
          200: "#c8dfc0",
          300: "#9cc49a",
          400: "#5da377",
          500: "#2e7d5b",
          600: "#2e6b4a",
          700: "#1e4a34",
          800: "#1f5138",
          900: "#173d2c",
        },
        /* Tinta teks mengikuti token Library: --text #1e3328 untuk
         * judul/angka; #22392c (teks tombol/input & scrim Library). */
        navy: {
          DEFAULT: "#1e3328",
          dark: "#22392c",
          soft: "#2c4436",
        },
        paper: "#eef4e0",
        /* Pastel latar halaman Fern: sage → krem/kuning pucat,
         * lembut saturasi rendah. */
        pastel: {
          mint: "#d8edd2",
          sky: "#e9efd6",
          cream: "#faf0cd",
        },
        /* Abu teks dipergelap dari slate bawaan Tailwind agar teks
         * sekunder (slate-500/600) tetap lolos kontras ≥4.5:1 di atas
         * latar gradasi & tinta kartu yang kini lebih pekat. Nada
         * kehijauan agar menyatu dengan tema fern. Hanya 500/600 yang
         * diganti; shade lain tetap slate bawaan. */
        slate: {
          50: "#f8fafc",
          100: "#f1f5f9",
          200: "#e2e8f0",
          300: "#cbd5e1",
          400: "#94a3b8",
          500: "#4d6355",
          600: "#42584a",
          700: "#334155",
          800: "#1e293b",
          900: "#0f172a",
          950: "#020617",
        },
      },
      fontFamily: {
        /* Font utama: Manrope (variabel dari next/font di layout.tsx),
         * fallback sans-serif sistem. */
        sans: ["var(--font-manrope)", '"Manrope"', "system-ui", "-apple-system", '"Segoe UI"', "Roboto", "sans-serif"],
      },
      /* Token desain terpusat = PERSIS Library: radius kartu &
       * hero 28px (--radius Library); bayangan SATU lapis Library
       * (.fern-card / .fern-float). */
      borderRadius: {
        card: "28px",
        hero: "28px",
      },
      /* Bayangan Library: .fern-card 0 6px 20px rgba(31,61,44,.10)
       * untuk kartu & hero; .fern-float 0 10px 28px
       * rgba(31,61,44,.16) untuk elemen melayang (nav, dialog). */
      boxShadow: {
        card: "0 6px 20px rgba(31, 61, 44, 0.10)",
        "card-hover": "0 10px 28px rgba(31, 61, 44, 0.16)",
        hero: "0 6px 20px rgba(31, 61, 44, 0.10)",
        pop: "0 10px 28px rgba(31, 61, 44, 0.16)",
        fab: "0 10px 26px -6px rgba(16, 22, 19, 0.55), 0 3px 8px -2px rgba(16, 22, 19, 0.25)",
        btn: "0 10px 22px -8px rgba(16, 22, 19, 0.55), 0 2px 6px -2px rgba(16, 22, 19, 0.3)",
        "btn-danger": "0 7px 18px -4px rgba(225,29,72,0.45), 0 2px 5px -1px rgba(225,29,72,0.28)",
        "btn-wa": "0 7px 18px -4px rgba(30,184,90,0.5), 0 2px 5px -1px rgba(30,184,90,0.3)",
        /* Bayangan berwarna per menu untuk item navigasi aktif (warna
         * menunya sendiri). */
        "btn-blue": "0 7px 18px -4px rgba(37,99,235,0.5), 0 2px 5px -1px rgba(37,99,235,0.3)",
        "btn-emerald": "0 7px 18px -4px rgba(30,112,64,0.5), 0 2px 5px -1px rgba(30,112,64,0.3)",
        "btn-amber": "0 7px 18px -4px rgba(217,119,6,0.5), 0 2px 5px -1px rgba(217,119,6,0.3)",
        "btn-violet": "0 7px 18px -4px rgba(124,58,237,0.5), 0 2px 5px -1px rgba(124,58,237,0.3)",
        "btn-slate": "0 7px 18px -4px rgba(71,85,105,0.5), 0 2px 5px -1px rgba(71,85,105,0.3)",
      },
    },
  },
  plugins: [],
};

export default config;
