"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Btn, Card, Field, FormError, inputCls } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const envMissing =
    !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setError("Login gagal: periksa kembali email dan kata sandi Anda.");
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card tint="tinted" className="w-full max-w-md overflow-hidden">
        <div className="hero-gradient px-6 py-6 text-white">
          <div className="text-2xl font-extrabold">Cashflow</div>
          <p className="mt-1 text-sm text-white/80">
            Satu aplikasi keuangan untuk keluarga Anda
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4 px-6 py-6">
          {envMissing && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Konfigurasi Supabase belum diisi. Salin <b>.env.example</b> menjadi{" "}
              <b>.env.local</b> dan isi URL + anon key proyek Anda (lihat README).
            </div>
          )}
          <Field label="Email">
            <input
              className={inputCls}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
            />
          </Field>
          <Field label="Kata sandi">
            <input
              className={inputCls}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </Field>
          <FormError message={error} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Masuk"}
          </Btn>
          <p className="text-center text-sm">
            <Link href="/lupa-sandi" className="font-semibold text-brand-700">
              Lupa kata sandi?
            </Link>
          </p>
          <p className="text-center text-sm text-slate-500">
            Belum punya akun?{" "}
            <Link href="/register" className="font-semibold text-brand-700">
              Daftar
            </Link>
          </p>
        </form>
      </Card>
    </div>
  );
}
