"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Btn, Card, Field, FormError, FormSuccess, inputCls } from "@/components/ui";

/**
 * Buat kata sandi baru dari tautan email pemulihan. Supabase menukar
 * token di URL menjadi sesi pemulihan (event PASSWORD_RECOVERY /
 * sesi aktif) — halaman ini menunggu sesi itu, lalu memanggil
 * auth.updateUser({ password }). Tanpa sesi pemulihan, formulir
 * tidak ditampilkan dan pengguna diarahkan meminta tautan baru.
 */
export default function ResetSandiPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Konfirmasi kata sandi tidak sama.");
      return;
    }
    setBusy(true);
    const { error } = await createClient().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setError(`Gagal mengubah kata sandi: ${error.message}`);
      return;
    }
    setSuccess("Kata sandi berhasil diubah. Anda akan diarahkan ke halaman masuk…");
    setTimeout(() => {
      router.replace("/login");
      router.refresh();
    }, 1200);
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card tint="tinted" className="w-full max-w-md overflow-hidden">
        <div className="hero-gradient px-6 py-6 text-white">
          <div className="text-2xl font-extrabold tracking-tight">Buat Kata Sandi Baru</div>
          <p className="mt-1 text-sm text-white/80">
            Kata sandi baru ini berlaku untuk login berikutnya.
          </p>
        </div>
        {ready ? (
          <form onSubmit={submit} className="space-y-4 px-6 py-6">
            <Field label="Kata sandi baru" hint="Minimal 6 karakter.">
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
            <Field label="Konfirmasi kata sandi baru">
              <input
                className={inputCls}
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="••••••••"
              />
            </Field>
            <FormError message={error} />
            <FormSuccess message={success} />
            <Btn type="submit" className="w-full" disabled={busy}>
              {busy ? "Memproses…" : "Simpan kata sandi baru"}
            </Btn>
          </form>
        ) : (
          <div className="space-y-4 px-6 py-6">
            <p className="text-sm text-slate-600">
              Aktif hanya dari tautan email. Kedaluwarsa? Minta tautan baru.
            </p>
            <Link
              href="/lupa-sandi"
              className="block text-center text-sm font-semibold text-brand-700"
            >
              Minta tautan atur ulang →
            </Link>
          </div>
        )}
      </Card>
    </div>
  );
}
