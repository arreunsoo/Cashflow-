-- =====================================================================
-- 0014 — MODE PELAJAR / UANG JAJAN (perintah owner 2026-12-24)
-- Owner masih pelajar: uang jajan disisihkan dulu untuk tabungan &
-- investasi, sisanya jatah jajan. Fitur keluarga existing TIDAK
-- berubah: alokasi keluarga tetap berjalan dari confirm_income;
-- uang jajan masuk ledger yang sama (transaksi income + transfer
-- sisihan) tanpa memicu alokasi keluarga kedua kali.
-- Idempoten: aman dijalankan ulang.
-- =====================================================================

create table if not exists public.student_settings (
  household_id uuid primary key references public.households(id) on delete cascade,
  enabled boolean not null default false,
  frequency text not null default 'weekly' check (frequency in ('weekly','monthly')),
  next_allowance_date date,
  pct_tabungan numeric(5,2) not null default 30 check (pct_tabungan between 0 and 100),
  pct_investasi numeric(5,2) not null default 20 check (pct_investasi between 0 and 100),
  pct_jajan numeric(5,2) not null default 30 check (pct_jajan between 0 and 100),
  pct_transport numeric(5,2) not null default 10 check (pct_transport between 0 and 100),
  pct_sekolah numeric(5,2) not null default 5 check (pct_sekolah between 0 and 100),
  pct_berbagi numeric(5,2) not null default 5 check (pct_berbagi between 0 and 100),
  spending_account_id uuid references public.accounts(id) on delete set null,
  savings_account_id uuid references public.accounts(id) on delete set null,
  investment_account_id uuid references public.accounts(id) on delete set null,
  weekly_saving_target numeric(19,2) check (weekly_saving_target is null or weekly_saving_target >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (pct_tabungan + pct_investasi + pct_jajan + pct_transport
         + pct_sekolah + pct_berbagi = 100)
);

create table if not exists public.student_allowances (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  date date not null,
  source text not null default 'orang_tua'
    check (source in ('orang_tua','usaha','beasiswa','lainnya')),
  amount numeric(19,2) not null check (amount > 0),
  account_id uuid not null references public.accounts(id) on delete restrict,
  saved_amount numeric(19,2) not null default 0 check (saved_amount >= 0),
  invested_amount numeric(19,2) not null default 0 check (invested_amount >= 0),
  spending_amount numeric(19,2) not null default 0 check (spending_amount >= 0),
  allocation jsonb not null default '{}'::jsonb,
  note text,
  transaction_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_student_allowances_hh_date
  on public.student_allowances(household_id, date desc);

create table if not exists public.student_challenges (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  challenge_key text not null,
  title text not null,
  target_amount numeric(19,2) not null check (target_amount > 0),
  progress_amount numeric(19,2) not null default 0 check (progress_amount >= 0),
  started_at date not null default current_date,
  status text not null default 'active'
    check (status in ('active','completed','abandoned')),
  completed_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_student_challenges_hh
  on public.student_challenges(household_id, status);

-- RLS: hanya anggota household (pola 0010).
alter table public.student_settings enable row level security;
alter table public.student_allowances enable row level security;
alter table public.student_challenges enable row level security;

do $$
declare t text;
begin
  foreach t in array array['student_settings','student_allowances','student_challenges'] loop
    execute format('drop policy if exists member_all on public.%I', t);
    execute format(
      'create policy member_all on public.%I for all to authenticated
       using (public.is_household_member(household_id))
       with check (public.is_household_member(household_id))', t);
  end loop;
end $$;

-- Audit untuk tabel ber-id (settings PK household_id dilewati, pola 0010).
do $$
declare t text;
begin
  foreach t in array array['student_allowances','student_challenges'] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format(
      'create trigger audit_%s after insert or update or delete on public.%I
       for each row execute function public.audit_change()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Catat uang jajan + SISIHKAN DULU, atomik:
-- 1) transaksi income +nominal ke rekening penerima;
-- 2) transfer porsi tabungan -> rekening tabungan (bila beda rekening);
-- 3) transfer porsi investasi -> rekening investasi (bila beda);
-- 4) baris student_allowances dengan snapshot alokasi.
-- Pecahan dihitung server dari persen (sisa pembulatan ke Jajan),
-- cermin studentAllocationSplit di src/lib/calc.ts.
-- ---------------------------------------------------------------------
create or replace function public.record_student_allowance(
  p_household uuid,
  p_date date,
  p_source text,
  p_amount numeric,
  p_account uuid,
  p_savings_account uuid default null,
  p_investment_account uuid default null,
  p_allocation jsonb default null,
  p_note text default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_pct jsonb := coalesce(p_allocation,
    '{"tabungan":30,"investasi":20,"jajan":30,"transport":10,"sekolah":5,"berbagi":5}'::jsonb);
  v_total_pct numeric;
  v_amt numeric := round(coalesce(p_amount, 0), 2);
  v_tab numeric; v_inv numeric; v_jajan numeric;
  v_trans numeric; v_sek numeric; v_ber numeric;
  v_saved numeric; v_invested numeric; v_spending numeric;
  v_tx uuid; v_id uuid; v_sav_transfer uuid; v_inv_transfer uuid;
  v_label text;
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  if v_amt <= 0 then raise exception 'Nominal uang jajan harus positif'; end if;
  if p_source not in ('orang_tua','usaha','beasiswa','lainnya') then
    raise exception 'Sumber uang jajan tidak dikenal';
  end if;
  select coalesce((v_pct->>'tabungan')::numeric,0)
       + coalesce((v_pct->>'investasi')::numeric,0)
       + coalesce((v_pct->>'jajan')::numeric,0)
       + coalesce((v_pct->>'transport')::numeric,0)
       + coalesce((v_pct->>'sekolah')::numeric,0)
       + coalesce((v_pct->>'berbagi')::numeric,0)
    into v_total_pct;
  if abs(v_total_pct - 100) > 0.005 then
    raise exception 'Total alokasi pelajar harus 100%% (sekarang %)', v_total_pct;
  end if;
  if not exists (select 1 from public.accounts
                  where id = p_account and household_id = p_household) then
    raise exception 'Rekening penerima tidak ditemukan';
  end if;

  v_tab   := round(v_amt * coalesce((v_pct->>'tabungan')::numeric,0) / 100, 2);
  v_inv   := round(v_amt * coalesce((v_pct->>'investasi')::numeric,0) / 100, 2);
  v_jajan := round(v_amt * coalesce((v_pct->>'jajan')::numeric,0) / 100, 2);
  v_trans := round(v_amt * coalesce((v_pct->>'transport')::numeric,0) / 100, 2);
  v_sek   := round(v_amt * coalesce((v_pct->>'sekolah')::numeric,0) / 100, 2);
  v_ber   := round(v_amt * coalesce((v_pct->>'berbagi')::numeric,0) / 100, 2);
  v_jajan := v_jajan + (v_amt - (v_tab + v_inv + v_jajan + v_trans + v_sek + v_ber));
  v_saved := v_tab;
  v_invested := v_inv;
  v_spending := v_amt - v_saved - v_invested;

  v_label := 'Uang jajan — ' || case p_source
    when 'orang_tua' then 'Orang tua'
    when 'usaha' then 'Usaha'
    when 'beasiswa' then 'Beasiswa'
    else 'Lainnya' end;

  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, created_by)
  values (p_household, p_account, p_date, 'income', v_amt,
          coalesce(nullif(p_note,''), v_label), 'student_allowance', auth.uid())
  returning id into v_tx;

  insert into public.student_allowances
    (household_id, date, source, amount, account_id, saved_amount,
     invested_amount, spending_amount, allocation, note, transaction_id, created_by)
  values (p_household, p_date, p_source, v_amt, p_account, v_saved,
          v_invested, v_spending,
          jsonb_build_object('tabungan', v_tab, 'investasi', v_inv,
            'jajan', v_jajan, 'transport', v_trans, 'sekolah', v_sek,
            'berbagi', v_ber, 'pct', v_pct),
          p_note, v_tx, auth.uid())
  returning id into v_id;

  update public.transactions set ref_id = v_id where id = v_tx;

  if v_saved > 0 and p_savings_account is not null
     and p_savings_account <> p_account then
    v_sav_transfer := public.create_transfer(p_account, p_savings_account,
      v_saved, p_date, 'Sisihkan tabungan (uang jajan)', 'internal');
  end if;
  if v_invested > 0 and p_investment_account is not null
     and p_investment_account <> p_account then
    v_inv_transfer := public.create_transfer(p_account, p_investment_account,
      v_invested, p_date, 'Sisihkan investasi (uang jajan)', 'internal');
  end if;

  update public.student_allowances
     set allocation = allocation || jsonb_build_object(
           'savings_transfer', v_sav_transfer,
           'investment_transfer', v_inv_transfer)
   where id = v_id;

  return v_id;
end $$;

-- Hapus catatan uang jajan: balikkan transaksi income + transfer
-- sisihan pada tanggal yang sama, lalu hapus barisnya. Atomik.
create or replace function public.delete_student_allowance(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare v_row public.student_allowances%rowtype;
begin
  select * into v_row from public.student_allowances where id = p_id;
  if not found then raise exception 'Catatan uang jajan tidak ditemukan'; end if;
  if not public.is_household_member(v_row.household_id) then
    raise exception 'Bukan anggota household';
  end if;
  delete from public.transactions
   where transfer_id in (
     nullif(v_row.allocation->>'savings_transfer','')::uuid,
     nullif(v_row.allocation->>'investment_transfer','')::uuid);
  delete from public.transfers
   where id in (
     nullif(v_row.allocation->>'savings_transfer','')::uuid,
     nullif(v_row.allocation->>'investment_transfer','')::uuid);
  delete from public.transactions where id = v_row.transaction_id;
  delete from public.student_allowances where id = p_id;
end $$;

grant all on public.student_settings, public.student_allowances,
  public.student_challenges to anon, authenticated, service_role;
grant execute on function public.record_student_allowance(
    uuid, date, text, numeric, uuid, uuid, uuid, jsonb, text),
  public.delete_student_allowance(uuid)
  to anon, authenticated, service_role;

-- Backup/restore: tabel pelajar ikut (backup lama tanpa tabel ini
-- diterima sebagai kosong). Fungsi sama seperti 0012 + 3 tabel.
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
    'entry_reactions','import_batches',
    'student_settings','student_allowances','student_challenges'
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
    'entry_reactions','import_batches',
    'student_settings','student_allowances','student_challenges'
  ];
  -- Urutan hapus: kebalikan kasar (anak sebelum induk).
  v_delete text[] := array[
    'student_challenges','student_allowances','student_settings',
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
