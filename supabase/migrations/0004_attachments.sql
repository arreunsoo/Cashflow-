-- =====================================================================
-- Cashflow — 0004: Lampiran bukti transaksi (PRD §3.3 "bukti opsional")
--
-- Kolom attachment_path pada transactions menyimpan path objek di
-- bucket Storage privat "receipts" dengan konvensi:
--   <household_id>/<uuid>/<nama-file>
-- Policy storage.objects membatasi akses ke anggota household yang
-- id-nya menjadi segmen pertama path. Di lingkungan tanpa skema
-- storage (tes SQL lokal), bagian storage dilewati dengan aman;
-- di Supabase cloud skema storage selalu ada.
-- =====================================================================

alter table public.transactions
  add column if not exists attachment_path text;

do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public)
    values ('receipts', 'receipts', false)
    on conflict (id) do nothing;

    execute 'drop policy if exists receipts_select on storage.objects';
    execute 'drop policy if exists receipts_insert on storage.objects';
    execute 'drop policy if exists receipts_update on storage.objects';
    execute 'drop policy if exists receipts_delete on storage.objects';

    execute $p$create policy receipts_select on storage.objects
      for select to authenticated
      using (bucket_id = 'receipts'
        and public.is_household_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy receipts_insert on storage.objects
      for insert to authenticated
      with check (bucket_id = 'receipts'
        and public.is_household_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy receipts_update on storage.objects
      for update to authenticated
      using (bucket_id = 'receipts'
        and public.is_household_member(((storage.foldername(name))[1])::uuid))
      with check (bucket_id = 'receipts'
        and public.is_household_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy receipts_delete on storage.objects
      for delete to authenticated
      using (bucket_id = 'receipts'
        and public.is_household_member(((storage.foldername(name))[1])::uuid))$p$;
  end if;
end $$;
