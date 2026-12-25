-- =====================================================================
-- 0019 — Fitur umum (perintah owner Ava 2026-12-25, versi link)
-- Jalankan SETELAH 0018_perbaikan_keanggotaan.sql.
--
-- Yang ditambah hanya penyimpanan langganan Web Push dan catatan
-- kirim harian. Fitur lain pada gelombang ini tidak memerlukan
-- tabel baru:
--   * passkey memakai Supabase Auth bila diaktifkan di proyek,
--     selain itu kunci perangkat lokal WebAuthn di peramban;
--   * cadangan terenkripsi dan cadangan otomatis berkala berjalan
--     sepenuhnya di perangkat (WebCrypto + IndexedDB);
--   * pencarian transaksi dan pengingat catatan harian membaca
--     data yang sudah ada.
--
-- Keamanan:
--   * push_subscriptions hanya dapat diakses pemilik barisnya dan
--     hanya untuk rumah tangga yang ia ikuti;
--   * push_send_log hanya untuk service_role (route cron server),
--     tidak ada policy untuk authenticated atau anon;
--   * endpoint dan kunci langganan tidak pernah ditampilkan ke
--     pengguna lain.
-- Idempoten, aman dijalankan ulang. Kode aplikasi aman sebelum
-- migrasi ini berjalan: pengaktifan notifikasi menampilkan pesan
-- menunggu migrasi dan tidak mengklaim pengingat terkirim.
-- =====================================================================

do $$
begin
  if to_regclass('public.households') is null
     or to_regclass('public.household_members') is null then
    raise exception 'Tabel rumah tangga tidak ditemukan. Pastikan proyek Supabase-nya cashflow.';
  end if;
end $$;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  household_id uuid not null references public.households(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 20 and 2000),
  p256dh text not null check (length(p256dh) between 20 and 500),
  auth text not null check (length(auth) between 10 and 500),
  user_agent text check (user_agent is null or length(user_agent) <= 300),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions(user_id);
create index if not exists idx_push_subscriptions_household
  on public.push_subscriptions(household_id);

create table if not exists public.push_send_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  household_id uuid not null references public.households(id) on delete cascade,
  sent_date date not null,
  reason text check (reason is null or length(reason) <= 300),
  created_at timestamptz not null default now(),
  unique (user_id, sent_date)
);
create index if not exists idx_push_send_log_household
  on public.push_send_log(household_id, sent_date);

alter table public.push_subscriptions enable row level security;
alter table public.push_send_log enable row level security;

drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions
  for all to authenticated
  using (
    user_id = auth.uid()
    and public.is_household_member(household_id)
  )
  with check (
    user_id = auth.uid()
    and public.is_household_member(household_id)
  );

-- push_send_log sengaja tanpa policy authenticated/anon: hanya
-- service_role pada route cron yang menulis dan membacanya.
revoke all on public.push_subscriptions from anon;
revoke all on public.push_send_log from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions, public.push_send_log to service_role;

-- Verifikasi akhir (satu SELECT, hasil tampil di SQL Editor).
select
  (select count(*) from pg_tables
    where schemaname = 'public' and tablename = 'push_subscriptions')
    as tabel_langganan_push,
  (select count(*) from pg_tables
    where schemaname = 'public' and tablename = 'push_send_log')
    as tabel_catatan_kirim,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'push_subscriptions'
      and policyname = 'push_subscriptions_own')
    as policy_langganan_sendiri,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'push_send_log')
    as policy_catatan_kirim_harus_nol,
  (select relrowsecurity from pg_class
    where oid = 'public.push_subscriptions'::regclass)
    as rls_langganan_aktif,
  (select relrowsecurity from pg_class
    where oid = 'public.push_send_log'::regclass)
    as rls_catatan_kirim_aktif;
