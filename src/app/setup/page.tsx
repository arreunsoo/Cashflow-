"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  Btn, Card, Field, FormError, SectionTabs, inputCls,
} from "@/components/ui";

const ROLE_OPTIONS = [
  { value: "suami", label: "Suami" },
  { value: "istri", label: "Istri" },
  { value: "anggota", label: "Anggota keluarga lain" },
];

export default function SetupPage() {
  const router = useRouter();
  const [tab, setTab] = useState("buat");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [role, setRole] = useState("suami");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function createHousehold(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await createClient().rpc("create_household", {
      p_name: name,
      p_role: role,
      p_display_name: displayName || null,
    });
    setBusy(false);
    if (error) {
      setError(error.message);
      return;
    }
    if (data) localStorage.setItem("cashflow_household_id", data as string);
    router.replace("/");
    router.refresh();
  }

  async function joinHousehold(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await createClient().rpc("join_household_by_code", {
      p_code: code,
      p_role: role,
      p_display_name: displayName || null,
    });
    setBusy(false);
    if (error) {
      setError(error.message);
      return;
    }
    if (data) localStorage.setItem("cashflow_household_id", data as string);
    router.replace("/");
    router.refresh();
  }

  const roleField = (
    <>
      <Field label="Peran Anda">
        <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Nama panggilan (opsional)">
        <input
          className={inputCls}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="cth. Ayah / Bunda"
        />
      </Field>
    </>
  );

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card tint="tinted" className="w-full max-w-md overflow-hidden">
        <div className="hero-gradient px-6 py-6 text-white">
          <div className="text-2xl font-extrabold">Siapkan Household</div>
          <p className="mt-1 text-sm text-white/80">
            Ruang keuangan bersama suami-istri, akses setara. Mulai kosong.
          </p>
        </div>
        <div className="px-6 py-5">
          <SectionTabs
            tabs={[
              { id: "buat", label: "Buat baru" },
              { id: "gabung", label: "Gabung kode undangan" },
            ]}
            active={tab}
            onChange={setTab}
          />
          {tab === "buat" ? (
            <form onSubmit={createHousehold} className="space-y-4">
              <Field label="Nama household" hint="cth. Keluarga Pratama">
                <input
                  className={inputCls}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Keluarga …"
                />
              </Field>
              {roleField}
              <FormError message={error} />
              <Btn type="submit" className="w-full" disabled={busy}>
                {busy ? "Memproses…" : "Buat household"}
              </Btn>
              <p className="text-xs leading-relaxed text-slate-500">
                Pos default 45/15/15/10/5/5/5 &amp; dana darurat dibuat sebagai awal. Undang pasangan dari Pengaturan.
              </p>
            </form>
          ) : (
            <form onSubmit={joinHousehold} className="space-y-4">
              <Field label="Kode undangan" hint="8 karakter dari pasangan (Pengaturan).">
                <input
                  className={inputCls}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="cth. A1B2C3D4"
                />
              </Field>
              {roleField}
              <FormError message={error} />
              <Btn type="submit" className="w-full" disabled={busy}>
                {busy ? "Memproses…" : "Gabung household"}
              </Btn>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
}
