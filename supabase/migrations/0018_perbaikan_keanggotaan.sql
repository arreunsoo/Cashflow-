-- =====================================================================
-- 0018 — Perbaikan akses keanggotaan (owner diarahkan ke Siapkan
-- Keluarga padahal rumah tangganya sudah ada, 2026-12-25).
-- Menegaskan ulang fungsi dan policy keanggotaan, memberi grant baca
-- yang benar, dan menambah RPC my_household_memberships sebagai jalur
-- cadangan aplikasi. Idempoten, aman dijalankan ulang.
-- =====================================================================

do $$
begin
  if to_regclass('public.household_members') is null
     or to_regclass('public.households') is null then
    raise exception 'Tabel keanggotaan tidak ditemukan. Pastikan proyek Supabase-nya cashflow.';
  end if;
end $$;

create or replace function public.is_household_member(p_household uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members
    where household_id = p_household and user_id = auth.uid()
  );
$$;

alter table public.households enable row level security;
alter table public.household_members enable row level security;

drop policy if exists households_select on public.households;
create policy households_select on public.households
  for select to authenticated using (public.is_household_member(id));

drop policy if exists members_select on public.household_members;
create policy members_select on public.household_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_household_member(household_id));

grant select on public.households, public.household_members to authenticated;
grant execute on function public.is_household_member(uuid) to authenticated;

-- Jalur cadangan: keanggotaan akun yang masuk, tanpa bergantung policy
-- tabel. Hanya baris milik pemanggil sendiri.
create or replace function public.my_household_memberships()
returns table (
  household_id uuid,
  user_id uuid,
  role text,
  display_name text,
  joined_at timestamptz,
  household_name text
)
language sql stable security definer set search_path = public as $$
  select m.household_id, m.user_id, m.role, m.display_name, m.joined_at,
         h.name
  from public.household_members m
  join public.households h on h.id = m.household_id
  where m.user_id = auth.uid()
  order by m.joined_at asc;
$$;

grant execute on function public.my_household_memberships() to authenticated;
revoke execute on function public.my_household_memberships() from anon;

-- Data lama tidak boleh tersembunyi privasi: rekening lama yang belum
alter table public.accounts
  add column if not exists partner_visibility text not null default 'semua';
alter table public.accounts
  add column if not exists owner_user_id uuid;
-- punya pemilik pengatur dihubungkan ke anggota berperannya, dan
-- visibilitas kosong dikembalikan ke semua.
update public.accounts a
set owner_user_id = m.user_id
from public.household_members m
where a.owner_user_id is null
  and m.household_id = a.household_id
  and a.owner = m.role;

update public.accounts
set partner_visibility = 'semua'
where partner_visibility is null or partner_visibility = '';

select
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'household_members'
      and policyname = 'members_select') as policy_anggota,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'households'
      and policyname = 'households_select') as policy_keluarga,
  (select count(*) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_household_memberships')
    as rpc_keanggotaan;
