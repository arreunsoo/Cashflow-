-- =====================================================================
-- 0016 — Sinkronisasi antarmodul (cermin Library, 2026-12-25)
-- 1) Sisihkan otomatis keluarga bisa dimatikan di Pengaturan
--    (household_settings.auto_allocate_family, bawaan aktif supaya
--    perilaku lama tidak berubah). confirm_income menghormatinya:
--    mati = pendapatan tercatat tanpa pembagian pos, dan syarat
--    total persentase 100 tidak menghalangi pencatatan.
-- 2) Bawaan alokasi Pelajar disamakan dengan Library:
--    Tabungan 20, Investasi 10, Jajan 40, Transport 15,
--    Keperluan sekolah 10, Berbagi 5. Pengaturan yang sudah ada
--    tidak diubah.
-- 3) Posisi patungan terbuka masuk kekayaan bersih
--    (household_net_worth.split_outstanding).
-- 4) Perubahan nama sumber pendapatan menyebar ke catatan transaksi
--    "Pendapatan: <nama lama>".
-- Kode aplikasi aman sebelum migrasi ini berjalan.
-- =====================================================================

alter table public.household_settings
  add column if not exists auto_allocate_family boolean not null default true;

alter table public.student_settings
  alter column pct_tabungan set default 20,
  alter column pct_investasi set default 10,
  alter column pct_jajan set default 40,
  alter column pct_transport set default 15,
  alter column pct_sekolah set default 10,
  alter column pct_berbagi set default 5;

create or replace function public.confirm_income(p_income_id uuid)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_income public.incomes%rowtype;
  v_period uuid;
  v_tx uuid;
  v_total_pct numeric;
  v_cat record;
  v_amount numeric(19,2);
  v_allocated numeric(19,2) := 0;
  v_biggest uuid;
  v_sum_rounded numeric(19,2) := 0;
  v_remainder numeric(19,2) := 0;
  v_count int := 0;
  v_auto boolean;
begin
  select * into v_income from public.incomes where id = p_income_id for update;
  if not found then raise exception 'Pendapatan tidak ditemukan'; end if;
  if v_income.status = 'confirmed' then
    return jsonb_build_object('income_id', v_income.id, 'already_confirmed', true);
  end if;
  if v_income.status <> 'draft' then
    raise exception 'Hanya pendapatan draft yang dapat dikonfirmasi';
  end if;

  select coalesce(auto_allocate_family, true) into v_auto
  from public.household_settings where household_id = v_income.household_id;
  v_auto := coalesce(v_auto, true);

  if v_auto then
    select coalesce(sum(percentage), 0) into v_total_pct
    from public.budget_categories
    where household_id = v_income.household_id and is_active;
    if abs(v_total_pct - 100) > 0.005 then
      raise exception 'Total persentase pos aktif harus tepat 100%% (sekarang %)', v_total_pct;
    end if;
  end if;

  insert into public.transactions
    (household_id, account_id, date, type, amount, actor, note, ref_type, ref_id, created_by)
  values
    (v_income.household_id, v_income.account_id, v_income.date, 'income',
     v_income.amount, v_income.recipient,
     'Pendapatan: ' || v_income.source_name, 'income', v_income.id, auth.uid())
  returning id into v_tx;

  if v_auto then
    v_period := public.get_or_create_period(v_income.household_id, v_income.date);
    select id into v_biggest from public.budget_categories
    where household_id = v_income.household_id and is_active and percentage > 0
    order by priority asc, created_at asc limit 1;
    select coalesce(sum(round(v_income.amount * percentage / 100, 2)), 0)
    into v_sum_rounded
    from public.budget_categories
    where household_id = v_income.household_id and is_active and percentage > 0;
    v_remainder := v_income.amount - v_sum_rounded;
    for v_cat in
      select * from public.budget_categories
      where household_id = v_income.household_id and is_active and percentage > 0
      order by priority asc, created_at asc
    loop
      v_amount := round(v_income.amount * v_cat.percentage / 100, 2);
      if v_cat.id = v_biggest then
        v_amount := v_amount + v_remainder;
      end if;
      insert into public.budget_allocations
        (household_id, period_id, category_id, income_id, percentage, amount, idempotency_key)
      values
        (v_income.household_id, v_period, v_cat.id, v_income.id, v_cat.percentage,
         v_amount, 'alloc:' || v_income.id || ':' || v_cat.id)
      on conflict (idempotency_key) do nothing;
      v_allocated := v_allocated + v_amount;
      v_count := v_count + 1;
    end loop;
  end if;

  update public.incomes
  set status = 'confirmed', transaction_id = v_tx, updated_at = now()
  where id = v_income.id;

  return jsonb_build_object('income_id', v_income.id, 'transaction_id', v_tx,
    'allocated_total', v_allocated, 'allocations', v_count,
    'auto_allocate', v_auto);
end $$;

-- Posisi patungan terbuka: bagian peserta selain pembayar awal yang
-- belum dilunasi, hanya patungan yang pengeluaran awalnya tercatat
-- dari rekening keluarga (piutang keluarga).
create or replace view public.household_net_worth with (security_invoker = true) as
select h.id as household_id,
  coalesce(a.accounts_total, 0) as accounts_total,
  coalesce(i.investments_value, 0) as investments_value,
  coalesce(d.debts_outstanding, 0) as debts_outstanding,
  coalesce(a.accounts_total, 0) + coalesce(i.investments_value, 0)
    + coalesce(r.receivables_outstanding, 0)
    + coalesce(s.split_outstanding, 0)
    - coalesce(d.debts_outstanding, 0) as net_worth,
  coalesce(r.receivables_outstanding, 0) as receivables_outstanding,
  coalesce(s.split_outstanding, 0) as split_outstanding
from public.households h
left join (
  select household_id, sum(balance_idr) as accounts_total
  from public.account_balances group by household_id
) a on a.household_id = h.id
left join (
  select household_id, sum(coalesce(market_value, cost_basis)) as investments_value
  from public.portfolio_positions group by household_id
) i on i.household_id = h.id
left join (
  select household_id, sum(outstanding) as debts_outstanding
  from public.debt_overview where status = 'active' group by household_id
) d on d.household_id = h.id
left join (
  select household_id, sum(outstanding) as receivables_outstanding
  from public.receivable_overview where status = 'active' group by household_id
) r on r.household_id = h.id
left join (
  select b.household_id,
    sum(greatest(owed.amount - coalesce(paid.amount, 0), 0)) as split_outstanding
  from public.split_bills b
  join (
    select bill_id, participant_id, sum(amount) as amount
    from public.split_bill_shares group by bill_id, participant_id
  ) owed on owed.bill_id = b.id
    and (b.payer_participant_id is null or owed.participant_id <> b.payer_participant_id)
  left join (
    select bill_id, participant_id, sum(amount) as amount
    from public.split_bill_settlements group by bill_id, participant_id
  ) paid on paid.bill_id = owed.bill_id and paid.participant_id = owed.participant_id
  where b.status = 'open' and b.expense_transaction_id is not null
  group by b.household_id
) s on s.household_id = h.id;

-- Nama sumber pendapatan menyebar ke catatan transaksi.
create or replace function public.edit_income_source(
  p_source_id uuid, p_name text, p_recipient text, p_kind text,
  p_is_active boolean)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_src public.income_sources%rowtype;
begin
  select * into v_src from public.income_sources
  where id = p_source_id for update;
  if not found then raise exception 'Sumber pendapatan tidak ditemukan'; end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama sumber wajib diisi';
  end if;
  if p_recipient not in ('suami','istri','bersama') then
    raise exception 'Penerima tidak valid';
  end if;
  if p_kind not in ('utama','sampingan') then
    raise exception 'Jenis sumber tidak valid';
  end if;
  update public.income_sources
  set name = trim(p_name), recipient = p_recipient, kind = p_kind,
      is_active = coalesce(p_is_active, true)
  where id = p_source_id;
  update public.incomes
  set source_name = trim(p_name), source_kind = p_kind, updated_at = now()
  where income_source_id = p_source_id;
  update public.recurring_transactions
  set name = trim(p_name),
      kind = case when p_kind = 'sampingan' then 'sampingan' else 'income' end
  where income_source_id = p_source_id and name = v_src.name;
  update public.transactions t
  set note = 'Pendapatan: ' || trim(p_name), updated_at = now()
  from public.incomes i
  where i.income_source_id = p_source_id
    and t.id = i.transaction_id
    and t.note = 'Pendapatan: ' || v_src.name;
  return p_source_id;
end $$;

create or replace function public.set_auto_allocate_family(
  p_household uuid, p_enabled boolean)
returns boolean language plpgsql security invoker set search_path = public as $$
begin
  insert into public.household_settings (household_id, auto_allocate_family)
  values (p_household, coalesce(p_enabled, true))
  on conflict (household_id) do update
    set auto_allocate_family = excluded.auto_allocate_family;
  return coalesce(p_enabled, true);
end $$;

-- Verifikasi (jalankan terpisah, hasil grid terakhir):
-- select
--   (select count(*) from information_schema.columns
--     where table_schema='public' and table_name='household_settings'
--       and column_name='auto_allocate_family') as kolom_sisihkan,
--   (select count(*) from information_schema.columns
--     where table_schema='public' and table_name='household_net_worth'
--       and column_name='split_outstanding') as kolom_patungan,
--   (select column_default from information_schema.columns
--     where table_schema='public' and table_name='student_settings'
--       and column_name='pct_jajan') as bawaan_jajan;
