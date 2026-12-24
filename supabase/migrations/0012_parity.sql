-- =====================================================================
-- Cashflow — Migrasi 0012: Paritas Library (nama pasangan, Backup &
-- Pulihkan di dalam aplikasi).
--
-- 1) household_settings.husband_name / wife_name — nama suami & istri
--    yang dapat diatur (acuan Library: "Atur nama suami & istri") dan
--    menjadi label penerima di seluruh aplikasi.
-- 2) export_household_backup(p_household) — ekspor JSON SELURUH data
--    bisnis satu household (format "cashflow-backup" v1).
-- 3) restore_household_backup(p_household, p_data) — pulihkan backup
--    dengan semantik GANTI PENUH, atomik dalam satu transaksi:
--    validasi format/versi/household dulu; trigger audit dimatikan
--    sementara DI DALAM transaksi (DDL transaksional — kegagalan =
--    rollback total termasuk DDL); trigger guard & seluruh FK tetap
--    aktif sehingga data yang tidak konsisten ditolak.
--    Yang TIDAK disentuh restore: households, household_members,
--    users, household_invites, notifications (diturunkan ulang oleh
--    refresh_notifications), audit_logs (append-only), dan
--    user_preferences. Foto struk di Storage TIDAK ikut di dalam
--    file JSON (sama seperti Library) — hanya path-nya yang kembali.
-- =====================================================================

alter table public.household_settings
  add column if not exists husband_name text,
  add column if not exists wife_name text;

-- ---------------------------------------------------------------------
-- Helper internal restore: sisipkan baris dari array JSONB ke satu
-- tabel, mengecualikan generated column (mis. emergency_funds.
-- target_amount). HANYA boleh dipanggil oleh restore_household_backup
-- (SECURITY DEFINER) — hak eksekusi dicabut dari semua role API.
-- ---------------------------------------------------------------------
create or replace function public.restore_table_rows(p_table text, p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cols text;
  v_count int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Backup tidak valid: tabel % harus berupa array', p_table;
  end if;
  if jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;
  -- Semua baris wajib milik household yang sama dengan baris pertama;
  -- kesamaan dengan household target diperiksa pemanggil per baris.
  select string_agg(quote_ident(column_name), ', ')
    into v_cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = p_table
     and is_generated = 'NEVER';
  execute format(
    'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)',
    p_table, v_cols, v_cols, p_table)
    using p_rows;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.restore_table_rows(text, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Ekspor backup: satu JSON berisi seluruh tabel bisnis household.
-- SECURITY INVOKER — RLS berlaku; ditambah cek keanggotaan eksplisit.
-- ---------------------------------------------------------------------
create or replace function public.export_household_backup(p_household uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tables jsonb := '{}'::jsonb;
  v_rows jsonb;
  v_table text;
  v_name text;
  v_list text[] := array[
    'household_settings','income_sources','budget_periods','accounts',
    'budget_categories','transactions','transfers','incomes',
    'budget_allocations','emergency_funds','emergency_fund_transactions',
    'investment_instruments','market_prices','investment_transactions',
    'investment_lots','investment_income','debts','debt_payments',
    'financial_goals','recurring_transactions','receivables',
    'receivable_payments','split_bills','split_bill_participants',
    'split_bill_items','split_bill_shares','split_bill_settlements',
    'entry_reactions','import_batches'
  ];
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  select name into v_name from public.households where id = p_household;

  foreach v_table in array v_list loop
    execute format(
      'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb)
         from public.%I x where x.household_id = $1', v_table)
      into v_rows using p_household;
    v_tables := v_tables || jsonb_build_object(v_table, v_rows);
  end loop;

  return jsonb_build_object(
    'app', 'cashflow',
    'kind', 'cashflow-backup',
    'version', 1,
    'household_id', p_household,
    'household_name', v_name,
    'exported_at', now(),
    'tables', v_tables
  );
end $$;

-- ---------------------------------------------------------------------
-- Pulihkan backup (GANTI PENUH, atomik). SECURITY DEFINER agar dapat
-- menonaktifkan trigger audit di dalam transaksi; keanggotaan
-- diperiksa manual dari auth.uid().
-- ---------------------------------------------------------------------
create or replace function public.restore_household_backup(
  p_household uuid,
  p_data jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tables jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_table text;
  v_rows jsonb;
  v_bad int;
  r record;
  -- Urutan sisip: induk sebelum anak (FK aktif selama restore).
  v_insert text[] := array[
    'household_settings','income_sources','budget_periods','accounts',
    'budget_categories','transactions','transfers','incomes',
    'budget_allocations','emergency_funds','emergency_fund_transactions',
    'investment_instruments','market_prices','investment_transactions',
    'investment_lots','investment_income','debts','debt_payments',
    'financial_goals','recurring_transactions','receivables',
    'receivable_payments','split_bills','split_bill_participants',
    'split_bill_items','split_bill_shares','split_bill_settlements',
    'entry_reactions','import_batches'
  ];
  -- Urutan hapus: kebalikan kasar (anak sebelum induk).
  v_delete text[] := array[
    'entry_reactions','import_batches','split_bill_settlements',
    'split_bill_shares','split_bill_items','split_bill_participants',
    'split_bills','receivable_payments','receivables',
    'investment_income','investment_lots','investment_transactions',
    'market_prices','investment_instruments',
    'emergency_fund_transactions','emergency_funds',
    'budget_allocations','incomes','transfers','transactions',
    'financial_goals','recurring_transactions','debt_payments','debts',
    'budget_categories','budget_periods','income_sources','accounts',
    'household_settings'
  ];
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;

  -- ---- Validasi format SEBELUM menyentuh data apa pun.
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'File backup tidak valid (bukan objek JSON)';
  end if;
  if p_data ->> 'kind' is distinct from 'cashflow-backup'
     or (p_data ->> 'version') is distinct from '1' then
    raise exception 'File ini bukan backup Cashflow v1';
  end if;
  if p_data ->> 'household_id' is distinct from p_household::text then
    raise exception 'Backup ini milik household lain — ditolak';
  end if;
  v_tables := p_data -> 'tables';
  if v_tables is null or jsonb_typeof(v_tables) <> 'object' then
    raise exception 'File backup tidak valid (tables hilang)';
  end if;
  foreach v_table in array v_insert loop
    v_rows := v_tables -> v_table;
    if v_rows is not null and jsonb_typeof(v_rows) <> 'array' then
      raise exception 'File backup tidak valid: tabel % bukan array', v_table;
    end if;
    if v_rows is not null then
      select count(*) into v_bad
        from jsonb_array_elements(v_rows) e
       where e ->> 'household_id' is distinct from p_household::text;
      if v_bad > 0 then
        raise exception 'File backup tidak valid: baris asing di tabel %', v_table;
      end if;
    end if;
  end loop;

  -- ---- Matikan trigger audit untuk tabel terkait (di dalam
  -- transaksi ini saja; rollback mengembalikannya bila gagal).
  for r in
    select c.relname as tbl, t.tgname as trg
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and not t.tgisinternal
       and t.tgname like 'audit\_%'
       and c.relname = any (v_insert)
  loop
    execute format('alter table public.%I disable trigger %I', r.tbl, r.trg);
  end loop;

  -- ---- Hapus data lama (anak sebelum induk).
  foreach v_table in array v_delete loop
    if v_table = 'budget_categories' then
      -- FK induk ke diri sendiri bersifat restrict: putuskan dulu.
      update public.budget_categories
         set parent_id = null
       where household_id = p_household;
    end if;
    execute format('delete from public.%I where household_id = $1', v_table)
      using p_household;
  end loop;

  -- ---- Sisipkan data backup (induk sebelum anak).
  foreach v_table in array v_insert loop
    v_rows := coalesce(v_tables -> v_table, '[]'::jsonb);
    if v_table = 'budget_categories' then
      -- Dua tahap: sisipkan tanpa parent_id, lalu pulihkan relasinya
      -- (FK restrict ke baris yang mungkin belum tersisip).
      declare
        v_stripped jsonb;
      begin
        select coalesce(jsonb_agg(e - 'parent_id'), '[]'::jsonb)
          into v_stripped
          from jsonb_array_elements(v_rows) e;
        v_counts := v_counts || jsonb_build_object(
          v_table, public.restore_table_rows(v_table, v_stripped));
        update public.budget_categories c
           set parent_id = (e ->> 'parent_id')::uuid
          from jsonb_array_elements(v_rows) e
         where c.id = (e ->> 'id')::uuid
           and e ->> 'parent_id' is not null;
      end;
    elsif v_table = 'split_bills' then
      -- Dua tahap juga: guard_split_payer (0011) menolak tagihan yang
      -- payer_participant_id-nya belum menjadi peserta — peserta baru
      -- tersisip setelah tagihan. Sisipkan tanpa payer, pulihkan di
      -- akhir setelah peserta ada.
      declare
        v_stripped jsonb;
      begin
        select coalesce(jsonb_agg(e - 'payer_participant_id'), '[]'::jsonb)
          into v_stripped
          from jsonb_array_elements(v_rows) e;
        v_counts := v_counts || jsonb_build_object(
          v_table, public.restore_table_rows(v_table, v_stripped));
      end;
    else
      v_counts := v_counts || jsonb_build_object(
        v_table, public.restore_table_rows(v_table, v_rows));
    end if;
  end loop;

  -- Pulihkan payer awal patungan (pesertanya kini sudah tersisip).
  update public.split_bills b
     set payer_participant_id = (e ->> 'payer_participant_id')::uuid
    from jsonb_array_elements(coalesce(v_tables -> 'split_bills', '[]'::jsonb)) e
   where b.id = (e ->> 'id')::uuid
     and e ->> 'payer_participant_id' is not null;

  -- ---- Hidupkan lagi trigger audit.
  for r in
    select c.relname as tbl, t.tgname as trg
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and not t.tgisinternal
       and t.tgname like 'audit\_%'
       and c.relname = any (v_insert)
  loop
    execute format('alter table public.%I enable trigger %I', r.tbl, r.trg);
  end loop;

  -- ---- Satu baris audit untuk peristiwa restore itu sendiri.
  insert into public.audit_logs (household_id, user_id, table_name, action, new_data)
  values (p_household, auth.uid(), 'backup', 'update',
          jsonb_build_object('event', 'restore', 'counts', v_counts));

  return v_counts;
end $$;

grant execute on function public.export_household_backup(uuid) to authenticated;
grant execute on function public.restore_household_backup(uuid, jsonb) to authenticated;
revoke execute on function public.export_household_backup(uuid) from anon;
revoke execute on function public.restore_household_backup(uuid, jsonb) from anon;
