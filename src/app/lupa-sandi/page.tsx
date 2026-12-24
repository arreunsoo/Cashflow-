"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Btn, Card, Field, FormError, FormSuccess, inputCls } from "@/components/ui";

/**
 * Minta tautan atur ulang kata sandi (Supabase Auth
 * resetPasswordForEmail). Tautan di email menunjuk ke /reset-sandi.
 * Pesan sukses selalu sama agar tidak membocorkan apakah email
 * terdaftar atau tidak.
 */
export default function LupaSandiPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-sandi`,
    });
    setBusy(false);
    if (error) {
      setError(`Permintaan gagal: ${error.message}`);
      return;
    }
    setSuccess(
      "Bila email terdaftar, tautan atur ulang kata sandi sudah dikirim. Periksa kotak masuk (dan folder spam) Anda, lalu buka tautannya."
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card tint="tinted" className="w-full max-w-md overflow-hidden">
        <div className="hero-gradient px-6 py-6 text-white">
          <div className="text-2xl font-extrabold tracking-tight">Lupa Kata Sandi</div>
          <p className="mt-1 text-sm text-white/80">
            Masukkan email — kami kirim tautan sandi baru.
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
          <FormError message={error} />
          <FormSuccess message={success} />
          <Btn type="submit" className="w-full" disabled={busy}>
            {busy ? "Memproses…" : "Kirim tautan atur ulang"}
          </Btn>
          <p className="text-center text-sm text-slate-500">
            Ingat kata sandi Anda?{" "}
            <Link href="/login" className="font-semibold text-brand-700">
              Masuk
            </Link>
          </p>
        </form>
      </Card>
    </div>
  );
}
