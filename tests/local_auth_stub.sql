-- =====================================================================
-- STUB LOKAL — BUKAN untuk Supabase production.
-- Meniru potongan skema `auth` Supabase yang dipakai migrasi Priyanida
-- (auth.users + auth.uid()) supaya seluruh migrasi 0001–0009 dan RPC
-- pegawai bisa diuji di PostgreSQL lokal biasa.
-- auth.uid() membaca klaim dari GUC request.jwt.claim.sub /
-- request.jwt.claims, sama seperti implementasi Supabase.
-- =====================================================================

create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  created_at timestamptz not null default now()
);

create or replace function auth.uid()
returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid;
$$;

-- Role-role API Supabase (dipakai GRANT di migrasi 0006).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
end $$;

-- Di Supabase asli, role API boleh memakai schema auth & memanggil
-- auth.uid() secara langsung (RPC SECURITY INVOKER seperti
-- create_transfer di 0001 dan save_reconciliation/save_allocation di
-- 0013 bergantung padanya). Tanpa grant ini, panggilan auth.uid()
-- dari badan fungsi invoker gagal "permission denied for schema
-- auth" walau policy RLS (yang dievaluasi sebagai pemilik tabel)
-- tetap jalan — stub harus meniru Supabase di titik ini.
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
