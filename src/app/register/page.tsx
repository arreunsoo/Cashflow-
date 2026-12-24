"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Btn, Card, Field, FormError, FormSuccess, inputCls } from "@/components/ui";

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await createClient().auth.signUp({ email, password });
    setBusy(false);
    if (error) {
      setError(`Pendaftaran gagal: ${error.message}`);
      return;
    }
    if (data.session) {
      router.replace("/setup");
      router.refresh();
    } else {
      setSuccess(
        "Pendaftaran berhasil. Periksa email Anda untuk konfirmasi, lalu masuk dan lanjutkan penyiapan household."
      );
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card tint="tinted" className="w-full max-w-md overflow-hidden">
        <div className="hero-gradient px-6 py-6 text-white">
          <div className="text-2xl font-extrabold">Daftar Cashflow</div>
          <p className="mt-1 text-sm text-white/80">
            Buat akun, lalu buat/gabung household keluarga.
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4 px-6 py-6">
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
          <Field label="Kata sandi" hint="Minimal 6 karakter.">
            <input
              className={inputCls}
              type="password"
              autoComplete="new-password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </Field>
          <FormError message={error} />
          <FormSuccess message={success} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Daftar"}
          </Btn>
          <p className="text-center text-sm text-slate-500">
            Sudah punya akun?{" "}
            <Link href="/login" className="font-semibold text-brand-700">
              Masuk
            </Link>
          </p>
        </form>
      </Card>
    </div>
  );
}
