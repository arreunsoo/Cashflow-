-- =====================================================================
-- Cashflow — Migrasi 0013: SEMUA BAGIAN BISA DIEDIT.
--
-- Setiap catatan tersimpan dapat diubah langsung (bukan batal/hapus
-- lalu buat ulang) lewat RPC atomik SECURITY INVOKER: RLS household
-- tetap berlaku, dan setiap RPC memvalidasi ulang bahwa rekening/
-- kategori/sumber/instrumen rujukan milik household yang sama.
-- Ledger, alokasi anggaran, lot investasi, status lunas, dan audit
-- trail berubah dalam SATU transaksi database.
--
-- Kepemilikan investasi yang sudah dimiliki dapat ditetapkan langsung
-- (set_investment_holding): dicatat sebagai peristiwa
-- 'holding_adjustment' bertarget unit + modal, BUKAN pembelian palsu
-- dan tanpa menyentuh saldo rekening. Riwayat beli/jual lama tetap
-- utuh; replay kronologis (rebuild_investment_position) menghitung
-- ulang unit/modal/realized P/L dari seluruh peristiwa, sehingga
-- edit transaksi lama pun konsisten dan oversell tetap ditolak.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) Audit generik yang aman untuk tabel tanpa kolom id/household_id
--    (households, household_settings) + cakupan audit dilengkapi.
-- ---------------------------------------------------------------------
create or replace function public.audit_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_household uuid;
  v_id uuid;
begin
  v_household := nullif(v_row ->> 'household_id', '')::uuid;
  if v_household is null and tg_table_name = 'households' then
    v_household := nullif(v_row ->> 'id', '')::uuid;
  end if;
  v_id := coalesce(
    nullif(v_row ->> 'id', '')::uuid,
    nullif(v_row ->> 'household_id', '')::uuid
  );
  insert into public.audit_logs
    (household_id, user_id, table_name, record_id, action, old_data, new_data)
  values (
    v_household, auth.uid(), tg_table_name, v_id,
    case tg_op when 'INSERT' then 'insert'
               when 'UPDATE' then 'update' else 'delete' end,
    v_old, v_new
  );
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'households','household_members','household_settings','budget_periods',
    'emergency_funds','investment_lots','entry_reactions'
  ] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format(
      'create trigger audit_%s after insert or update or delete on public.%I
       for each row execute function public.audit_change()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 1) Investasi: peristiwa penyesuaian kepemilikan + presisi unit/harga
--    yang cukup untuk kripto (8+ desimal) dan modal persis.
-- ---------------------------------------------------------------------
alter table public.investment_transactions
  add column if not exists target_cost_basis numeric(19,2)
  check (target_cost_basis is null or target_cost_basis >= 0);

alter table public.investment_transactions
  drop constraint if exists investment_transactions_action_check;
alter table public.investment_transactions
  add constraint investment_transactions_action_check
  check (action in ('buy','sell','fee','correction','holding_adjustment'));
alter table public.investment_transactions
  drop constraint if exists investment_transactions_quantity_check;
alter table public.investment_transactions
  add constraint investment_transactions_quantity_check
  check (
    (action in ('holding_adjustment','correction') and quantity >= 0)
    or (action in ('buy','sell','fee') and quantity > 0)
  );

-- View bergantung pada tipe kolom di bawah: jatuhkan, ubah tipe,
-- buat ulang dengan definisi terakhir (0006/0010) + is_active.
drop view if exists public.household_net_worth;
drop view if exists public.portfolio_positions;

alter table public.investment_transactions
  alter column quantity type numeric(24,10),
  alter column price type numeric(24,10);
alter table public.investment_lots
  alter column quantity_initial type numeric(24,10),
  alter column quantity_remaining type numeric(24,10),
  alter column cost_per_unit type numeric(24,10);
alter table public.market_prices
  alter column price type numeric(24,10);
-- Urutan peristiwa dalam satu hari harus urutan catat sebenarnya,
-- bukan timestamp transaksi yang sama untuk semua baris.
alter table public.investment_transactions
  alter column created_at set default clock_timestamp();
alter table public.emergency_fund_transactions
  alter column created_at set default clock_timestamp();

create or replace view public.portfolio_positions with (security_invoker = true) as
select i.household_id, i.id as instrument_id, i.name, i.code, i.asset_type,
  i.owner, i.platform, i.unit_label, i.nominal_value,
  coalesce(l.units, 0) as units,
  coalesce(l.cost_basis, 0) as cost_basis,
  case when coalesce(l.units, 0) > 0 then l.cost_basis / l.units end as avg_cost,
  p.price as latest_price, p.status as price_status, p.source as price_source,
  p.captured_at as price_at,
  case when p.price is not null then coalesce(l.units, 0) * p.price end as market_value,
  case when p.price is not null then coalesce(l.units, 0) * p.price - coalesce(l.cost_basis, 0) end as unrealized_pl,
  i.lot_size, i.redemption_value, i.is_active
from public.investment_instruments i
left join (
  select instrument_id,
    sum(quantity_remaining) as units,
    round(sum(quantity_remaining * cost_per_unit), 2) as cost_basis
  from public.investment_lots group by instrument_id
) l on l.instrument_id = i.id
left join lateral (
  select price, status, source, captured_at from public.market_prices
  where instrument_id = i.id order by captured_at desc, created_at desc limit 1
) p on true;

create or replace view public.household_net_worth with (security_invoker = true) as
select h.id as household_id,
  coalesce(a.accounts_total, 0) as accounts_total,
  coalesce(i.investments_value, 0) as investments_value,
  coalesce(d.debts_outstanding, 0) as debts_outstanding,
  coalesce(a.accounts_total, 0) + coalesce(i.investments_value, 0)
    + coalesce(r.receivables_outstanding, 0)
    - coalesce(d.debts_outstanding, 0) as net_worth,
  coalesce(r.receivables_outstanding, 0) as receivables_outstanding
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
) r on r.household_id = h.id;

-- Jadwal sampingan selama ini tersimpan sebagai kind='income' + stream
-- karena constraint 0001 belum mengenal 'sampingan' (padahal UI dan
-- tipe aplikasi sudah memakainya). Normalkan agar satu sumber kebenaran.
alter table public.recurring_transactions
  drop constraint if exists recurring_transactions_kind_check;
alter table public.recurring_transactions
  add constraint recurring_transactions_kind_check
  check (kind in ('income','expense','sampingan'));
update public.recurring_transactions r
set kind = 'sampingan'
from public.income_sources s
where r.income_source_id = s.id and s.kind = 'sampingan'
  and r.kind = 'income';

-- ---------------------------------------------------------------------
-- 2) Pengaturan: nama household, anggota, nama pasangan & hari gajian.
--    households/household_members hanya bisa ditulis lewat RPC
--    SECURITY DEFINER dengan cek keanggotaan eksplisit.
-- ---------------------------------------------------------------------
create or replace function public.edit_household(p_household uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama household wajib diisi';
  end if;
  update public.households set name = trim(p_name) where id = p_household;
  return p_household;
end $$;

create or replace function public.edit_household_member(
  p_member_id uuid, p_role text, p_display_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_member public.household_members%rowtype;
begin
  select * into v_member from public.household_members where id = p_member_id;
  if not found then raise exception 'Anggota tidak ditemukan'; end if;
  if not public.is_household_member(v_member.household_id) then
    raise exception 'Bukan anggota household';
  end if;
  if p_role not in ('suami','istri','anggota') then
    raise exception 'Peran tidak valid';
  end if;
  update public.household_members
  set role = p_role,
      display_name = nullif(trim(coalesce(p_display_name, '')), '')
  where id = p_member_id;
  return p_member_id;
end $$;

create or replace function public.edit_household_settings(
  p_household uuid, p_payday_day int,
  p_husband_name text default null, p_wife_name text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  if p_payday_day is not null and (p_payday_day < 1 or p_payday_day > 31) then
    raise exception 'Hari gajian harus 1–31';
  end if;
  insert into public.household_settings
    (household_id, payday_day, husband_name, wife_name, updated_at)
  values (p_household, p_payday_day,
          nullif(trim(coalesce(p_husband_name, '')), ''),
          nullif(trim(coalesce(p_wife_name, '')), ''), now())
  on conflict (household_id) do update
    set payday_day = excluded.payday_day,
        husband_name = excluded.husband_name,
        wife_name = excluded.wife_name,
        updated_at = now();
  return p_household;
end $$;

-- ---------------------------------------------------------------------
-- 3) Rekening & pos anggaran (termasuk prioritas, warna, induk/subpos).
-- ---------------------------------------------------------------------
create or replace function public.edit_account(
  p_account_id uuid, p_name text, p_type text, p_owner text, p_bank text,
  p_opening_balance numeric, p_currency text, p_fx_rate numeric,
  p_is_active boolean)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_acc public.accounts%rowtype;
begin
  select * into v_acc from public.accounts where id = p_account_id for update;
  if not found then raise exception 'Rekening tidak ditemukan'; end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama rekening wajib diisi';
  end if;
  if p_type not in ('personal','joint','emergency','investment','cash','ewallet','other') then
    raise exception 'Jenis rekening tidak valid';
  end if;
  if p_owner not in ('suami','istri','bersama') then
    raise exception 'Pemilik rekening tidak valid';
  end if;
  if coalesce(nullif(trim(coalesce(p_currency, '')), ''), 'IDR') !~ '^[A-Za-z]{3}$' then
    raise exception 'Kode mata uang harus 3 huruf';
  end if;
  if coalesce(p_fx_rate, 0) <= 0 then
    raise exception 'Kurs harus positif';
  end if;
  update public.accounts
  set name = trim(p_name), type = p_type, owner = p_owner,
      bank = nullif(trim(coalesce(p_bank, '')), ''),
      opening_balance = round(coalesce(p_opening_balance, 0), 2),
      currency = upper(coalesce(nullif(trim(coalesce(p_currency, '')), ''), 'IDR')),
      fx_rate = case when upper(coalesce(nullif(trim(coalesce(p_currency, '')), ''), 'IDR')) = 'IDR'
                     then 1 else p_fx_rate end,
      is_active = coalesce(p_is_active, true),
      updated_at = now()
  where id = p_account_id;
  return p_account_id;
end $$;

create or replace function public.edit_budget_category(
  p_category_id uuid, p_name text, p_parent_id uuid, p_percentage numeric,
  p_priority int, p_spending_limit numeric, p_color text, p_icon text,
  p_is_active boolean)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_cat public.budget_categories%rowtype;
  v_parent public.budget_categories%rowtype;
  v_cursor uuid;
  v_depth int := 0;
begin
  select * into v_cat from public.budget_categories
  where id = p_category_id for update;
  if not found then raise exception 'Pos anggaran tidak ditemukan'; end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama pos wajib diisi';
  end if;
  if p_percentage is null or p_percentage < 0 or p_percentage > 100 then
    raise exception 'Persentase harus 0–100';
  end if;
  if p_spending_limit is not null and p_spending_limit < 0 then
    raise exception 'Limit tidak boleh negatif';
  end if;
  if p_parent_id is not null then
    if p_parent_id = p_category_id then
      raise exception 'Pos tidak boleh menjadi induk dirinya sendiri';
    end if;
    select * into v_parent from public.budget_categories where id = p_parent_id;
    if not found or v_parent.household_id <> v_cat.household_id then
      raise exception 'Pos induk berbeda household';
    end if;
    -- Tolak siklus: telusuri rantai induk dari calon induk ke atas.
    v_cursor := p_parent_id;
    while v_cursor is not null and v_depth < 100 loop
      if v_cursor = p_category_id then
        raise exception 'Pos induk menimbulkan siklus';
      end if;
      select parent_id into v_cursor from public.budget_categories
      where id = v_cursor;
      v_depth := v_depth + 1;
    end loop;
  end if;
  update public.budget_categories
  set name = trim(p_name), parent_id = p_parent_id,
      percentage = round(p_percentage, 2),
      priority = coalesce(p_priority, 0),
      spending_limit = case when p_spending_limit is null then null
                            else round(p_spending_limit, 2) end,
      color = nullif(trim(coalesce(p_color, '')), ''),
      icon = nullif(trim(coalesce(p_icon, '')), ''),
      is_active = coalesce(p_is_active, true),
      updated_at = now()
  where id = p_category_id;
  return p_category_id;
end $$;

-- ---------------------------------------------------------------------
-- 4) Sumber/stream pendapatan & pendapatan (utama + sampingan).
--    Edit pendapatan terkonfirmasi membangun ulang transaksi ledger
--    DAN alokasi anggaran secara atomik (sisa pembulatan ke pos
--    berprioritas tertinggi, sama seperti confirm_income).
-- ---------------------------------------------------------------------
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
  -- Snapshot nama/jenis pada entri & jadwal mengikuti stream-nya.
  update public.incomes
  set source_name = trim(p_name), source_kind = p_kind, updated_at = now()
  where income_source_id = p_source_id;
  update public.recurring_transactions
  set name = trim(p_name),
      kind = case when p_kind = 'sampingan' then 'sampingan' else 'income' end
  where income_source_id = p_source_id and name = v_src.name;
  return p_source_id;
end $$;

create or replace function public.edit_income(
  p_income_id uuid, p_date date, p_source_name text,
  p_income_source_id uuid, p_recipient text, p_amount numeric,
  p_account_id uuid, p_status text, p_note text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_inc public.incomes%rowtype;
  v_acc public.accounts%rowtype;
  v_src public.income_sources%rowtype;
  v_kind text;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_tx uuid;
  v_period uuid;
  v_total_pct numeric;
  v_cat record;
  v_alloc numeric(19,2);
  v_sum_rounded numeric(19,2);
  v_remainder numeric(19,2);
  v_top uuid;
  v_allocated numeric(19,2) := 0;
begin
  select * into v_inc from public.incomes where id = p_income_id for update;
  if not found then raise exception 'Pendapatan tidak ditemukan'; end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if p_source_name is null or length(trim(p_source_name)) = 0 then
    raise exception 'Sumber pendapatan wajib diisi';
  end if;
  if p_recipient not in ('suami','istri','bersama') then
    raise exception 'Penerima tidak valid';
  end if;
  if v_amount <= 0 then raise exception 'Nominal harus positif'; end if;
  if p_status not in ('draft','confirmed','corrected','voided') then
    raise exception 'Status pendapatan tidak valid';
  end if;
  if p_status = 'corrected' and v_inc.status = 'draft' then
    raise exception 'Draft belum pernah terkonfirmasi; gunakan status draft/voided';
  end if;
  select * into v_acc from public.accounts where id = p_account_id;
  if not found or v_acc.household_id <> v_inc.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  if v_acc.currency <> 'IDR' and p_account_id <> v_inc.account_id then
    raise exception 'Pendapatan dialokasikan dalam IDR; pilih rekening IDR';
  end if;
  v_kind := v_inc.source_kind;
  if p_income_source_id is not null then
    select * into v_src from public.income_sources where id = p_income_source_id;
    if not found or v_src.household_id <> v_inc.household_id then
      raise exception 'Sumber pendapatan berbeda household';
    end if;
    v_kind := v_src.kind;
  end if;

  if p_status = 'confirmed' then
    select coalesce(sum(percentage), 0) into v_total_pct
    from public.budget_categories
    where household_id = v_inc.household_id and is_active;
    if abs(v_total_pct - 100) > 0.005 then
      raise exception 'Total persentase pos aktif harus tepat 100%% (sekarang %)',
        v_total_pct;
    end if;
  end if;

  -- Ledger: hidup hanya saat terkonfirmasi.
  v_tx := v_inc.transaction_id;
  if p_status = 'confirmed' then
    if v_tx is not null and exists (
      select 1 from public.transactions
      where id = v_tx and household_id = v_inc.household_id
    ) then
      update public.transactions
      set account_id = p_account_id, date = p_date, type = 'income',
          amount = v_amount, actor = p_recipient,
          note = 'Pendapatan: ' || trim(p_source_name),
          ref_type = 'income', ref_id = v_inc.id,
          status = 'active', updated_at = now()
      where id = v_tx;
    else
      insert into public.transactions
        (household_id, account_id, date, type, amount, actor, note,
         ref_type, ref_id, created_by)
      values (v_inc.household_id, p_account_id, p_date, 'income', v_amount,
              p_recipient, 'Pendapatan: ' || trim(p_source_name),
              'income', v_inc.id, auth.uid())
      returning id into v_tx;
    end if;
  elsif v_tx is not null then
    update public.transactions
    set account_id = p_account_id, date = p_date, amount = v_amount,
        actor = p_recipient,
        note = 'Pendapatan: ' || trim(p_source_name),
        status = 'voided', updated_at = now()
    where id = v_tx and household_id = v_inc.household_id;
  end if;

  -- Alokasi: dibangun ulang persis mengikuti nominal/tanggal baru.
  if p_status = 'confirmed' then
    delete from public.budget_allocations where income_id = v_inc.id;
    v_period := public.get_or_create_period(v_inc.household_id, p_date);
    select id into v_top from public.budget_categories
    where household_id = v_inc.household_id and is_active and percentage > 0
    order by priority asc, created_at asc limit 1;
    select coalesce(sum(round(v_amount * percentage / 100, 2)), 0)
    into v_sum_rounded
    from public.budget_categories
    where household_id = v_inc.household_id and is_active and percentage > 0;
    v_remainder := v_amount - v_sum_rounded;
    for v_cat in
      select * from public.budget_categories
      where household_id = v_inc.household_id and is_active and percentage > 0
      order by priority asc, created_at asc
    loop
      v_alloc := round(v_amount * v_cat.percentage / 100, 2);
      if v_cat.id = v_top then v_alloc := v_alloc + v_remainder; end if;
      insert into public.budget_allocations
        (household_id, period_id, category_id, income_id, percentage,
         amount, status, idempotency_key)
      values (v_inc.household_id, v_period, v_cat.id, v_inc.id,
              v_cat.percentage, v_alloc, 'allocated',
              'alloc:' || v_inc.id || ':' || v_cat.id);
      v_allocated := v_allocated + v_alloc;
    end loop;
  elsif p_status in ('draft','voided') then
    delete from public.budget_allocations where income_id = v_inc.id;
  else
    -- corrected: alokasi lama ditandai reversed (jejak koreksi).
    update public.budget_allocations set status = 'reversed'
    where income_id = v_inc.id and status = 'allocated';
  end if;

  update public.incomes
  set date = p_date, source_name = trim(p_source_name),
      income_source_id = p_income_source_id, source_kind = v_kind,
      recipient = p_recipient, amount = v_amount,
      account_id = p_account_id, status = p_status,
      transaction_id = v_tx,
      note = nullif(trim(coalesce(p_note, '')), ''),
      updated_at = now()
  where id = v_inc.id;

  return jsonb_build_object('income_id', v_inc.id, 'status', p_status,
                            'allocated_total', v_allocated);
end $$;

-- ---------------------------------------------------------------------
-- 5) Pengeluaran / penyesuaian bebas, transfer internal, berulang.
-- ---------------------------------------------------------------------
create or replace function public.edit_free_transaction(
  p_transaction_id uuid, p_date date, p_type text, p_amount numeric,
  p_account_id uuid, p_category_id uuid, p_actor text, p_note text,
  p_attachment_path text, p_status text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_tx public.transactions%rowtype;
  v_acc public.accounts%rowtype;
  v_cat public.budget_categories%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
begin
  select * into v_tx from public.transactions
  where id = p_transaction_id for update;
  if not found then raise exception 'Transaksi tidak ditemukan'; end if;
  if v_tx.type not in ('expense','adjustment')
     or coalesce(v_tx.ref_type, '') not in ('', 'expense', 'import') then
    raise exception 'Transaksi ini terikat modul lain; ubah dari modul asalnya';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if p_type not in ('expense','adjustment') then
    raise exception 'Jenis transaksi tidak valid';
  end if;
  if p_type = 'expense' and v_amount >= 0 then
    raise exception 'Nominal pengeluaran harus negatif di ledger';
  end if;
  if p_type = 'adjustment' and v_amount = 0 then
    raise exception 'Nominal penyesuaian tidak boleh nol';
  end if;
  if p_actor is not null and p_actor not in ('suami','istri','bersama') then
    raise exception 'Pelaku tidak valid';
  end if;
  if p_status not in ('active','voided') then
    raise exception 'Status transaksi tidak valid';
  end if;
  select * into v_acc from public.accounts where id = p_account_id;
  if not found or v_acc.household_id <> v_tx.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  if p_category_id is not null then
    select * into v_cat from public.budget_categories where id = p_category_id;
    if not found or v_cat.household_id <> v_tx.household_id then
      raise exception 'Kategori berbeda household';
    end if;
  end if;
  update public.transactions
  set date = p_date, type = p_type, amount = v_amount,
      account_id = p_account_id,
      category_id = case when p_type = 'expense' then p_category_id else null end,
      actor = p_actor,
      note = nullif(trim(coalesce(p_note, '')), ''),
      attachment_path = nullif(trim(coalesce(p_attachment_path, '')), ''),
      status = p_status, updated_at = now()
  where id = v_tx.id;
  return v_tx.id;
end $$;

create or replace function public.edit_transfer(
  p_transfer_id uuid, p_from_account uuid, p_to_account uuid,
  p_amount numeric, p_date date, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_tr public.transfers%rowtype;
  v_from public.accounts%rowtype;
  v_to public.accounts%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_rows int;
begin
  select * into v_tr from public.transfers where id = p_transfer_id for update;
  if not found then raise exception 'Transfer tidak ditemukan'; end if;
  if v_tr.purpose <> 'internal' then
    raise exception 'Transfer ini milik modul lain; ubah dari modul asalnya';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_amount <= 0 then raise exception 'Nominal transfer harus positif'; end if;
  if p_from_account = p_to_account then
    raise exception 'Rekening asal dan tujuan tidak boleh sama';
  end if;
  select * into v_from from public.accounts where id = p_from_account;
  select * into v_to from public.accounts where id = p_to_account;
  if v_from.id is null or v_to.id is null
     or v_from.household_id <> v_tr.household_id
     or v_to.household_id <> v_tr.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  update public.transfers
  set from_account_id = p_from_account, to_account_id = p_to_account,
      amount = v_amount, date = p_date,
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_tr.id;
  -- Dua baris ledger berpasangan diperbarui mengikuti arah barunya.
  update public.transactions
  set account_id = case when amount < 0 then p_from_account else p_to_account end,
      amount = case when amount < 0 then -v_amount else v_amount end,
      date = p_date, note = nullif(trim(coalesce(p_note, '')), ''),
      status = 'active', updated_at = now()
  where transfer_id = v_tr.id and household_id = v_tr.household_id;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then
    raise exception 'Baris ledger transfer tidak lengkap (%)', v_rows;
  end if;
  return v_tr.id;
end $$;

create or replace function public.edit_recurring_transaction(
  p_recurring_id uuid, p_kind text, p_name text, p_amount numeric,
  p_category_id uuid, p_account_id uuid, p_income_source_id uuid,
  p_person text, p_frequency text, p_next_date date, p_is_active boolean)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_rec public.recurring_transactions%rowtype;
  v_acc public.accounts%rowtype;
  v_cat public.budget_categories%rowtype;
  v_src public.income_sources%rowtype;
begin
  select * into v_rec from public.recurring_transactions
  where id = p_recurring_id for update;
  if not found then raise exception 'Jadwal berulang tidak ditemukan'; end if;
  if p_kind not in ('income','expense','sampingan') then
    raise exception 'Jenis jadwal tidak valid';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama jadwal wajib diisi';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    raise exception 'Nominal harus positif';
  end if;
  if p_person is not null and p_person not in ('suami','istri','bersama') then
    raise exception 'Orang tidak valid';
  end if;
  if p_frequency not in ('weekly','monthly','yearly') then
    raise exception 'Frekuensi tidak valid';
  end if;
  if p_next_date is null then raise exception 'Tanggal berikutnya wajib diisi'; end if;
  if p_account_id is not null then
    select * into v_acc from public.accounts where id = p_account_id;
    if not found or v_acc.household_id <> v_rec.household_id then
      raise exception 'Rekening berbeda household';
    end if;
  end if;
  if p_category_id is not null then
    select * into v_cat from public.budget_categories where id = p_category_id;
    if not found or v_cat.household_id <> v_rec.household_id then
      raise exception 'Kategori berbeda household';
    end if;
  end if;
  if p_income_source_id is not null then
    select * into v_src from public.income_sources where id = p_income_source_id;
    if not found or v_src.household_id <> v_rec.household_id then
      raise exception 'Sumber pendapatan berbeda household';
    end if;
  end if;
  update public.recurring_transactions
  set kind = p_kind, name = trim(p_name),
      amount = round(p_amount, 2),
      category_id = case when p_kind = 'expense' then p_category_id else null end,
      account_id = p_account_id,
      income_source_id = case when p_kind = 'expense' then null
                              else p_income_source_id end,
      person = p_person, frequency = p_frequency,
      next_date = p_next_date, is_active = coalesce(p_is_active, true)
  where id = v_rec.id;
  return v_rec.id;
end $$;

-- ---------------------------------------------------------------------
-- 6) Dana darurat: konfigurasi + setiap setoran/penarikan.
-- ---------------------------------------------------------------------
create or replace function public.edit_emergency_config(
  p_fund_id uuid, p_monthly_mandatory numeric, p_multiplier numeric,
  p_account_id uuid, p_components jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_fund public.emergency_funds%rowtype;
  v_acc public.accounts%rowtype;
  v_sum numeric;
begin
  select * into v_fund from public.emergency_funds
  where id = p_fund_id for update;
  if not found then raise exception 'Dana darurat tidak ditemukan'; end if;
  if coalesce(p_monthly_mandatory, -1) < 0 then
    raise exception 'Pengeluaran wajib tidak boleh negatif';
  end if;
  if coalesce(p_multiplier, 0) <= 0 then
    raise exception 'Pengali target harus positif';
  end if;
  if p_account_id is not null then
    select * into v_acc from public.accounts where id = p_account_id;
    if not found or v_acc.household_id <> v_fund.household_id then
      raise exception 'Rekening berbeda household';
    end if;
  end if;
  if p_components is not null and jsonb_typeof(p_components) <> 'array' then
    raise exception 'Komponen pengeluaran wajib tidak valid';
  end if;
  if coalesce(jsonb_array_length(p_components), 0) > 0 then
    select coalesce(sum((e ->> 'amount')::numeric), 0) into v_sum
    from jsonb_array_elements(p_components) e;
    if abs(v_sum - round(p_monthly_mandatory, 2)) > 0.01 then
      raise exception 'Total komponen (%) harus sama dengan pengeluaran wajib (%)',
        v_sum, round(p_monthly_mandatory, 2);
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_components) e
      where length(trim(coalesce(e ->> 'label', ''))) = 0
         or coalesce((e ->> 'amount')::numeric, -1) < 0
    ) then
      raise exception 'Setiap komponen wajib berlabel dan tidak negatif';
    end if;
  end if;
  update public.emergency_funds
  set monthly_mandatory_expenses = round(p_monthly_mandatory, 2),
      multiplier = p_multiplier,
      account_id = p_account_id,
      mandatory_components = coalesce(p_components, '[]'::jsonb),
      updated_at = now()
  where id = v_fund.id;
  return v_fund.id;
end $$;

create or replace function public.edit_emergency_transaction(
  p_transaction_id uuid, p_type text, p_amount numeric, p_date date,
  p_reason text, p_counter_account_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_et public.emergency_fund_transactions%rowtype;
  v_fund public.emergency_funds%rowtype;
  v_acc public.accounts%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_min_running numeric;
  v_note text;
begin
  select * into v_et from public.emergency_fund_transactions
  where id = p_transaction_id for update;
  if not found then raise exception 'Catatan dana darurat tidak ditemukan'; end if;
  select * into v_fund from public.emergency_funds
  where id = v_et.fund_id for update;
  if v_fund.account_id is null then
    raise exception 'Tentukan dulu rekening dana darurat';
  end if;
  if p_type not in ('deposit','withdrawal') then
    raise exception 'Jenis catatan tidak valid';
  end if;
  if v_amount <= 0 then raise exception 'Nominal harus positif'; end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if p_type = 'withdrawal'
     and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Penarikan dana darurat wajib menyertakan alasan';
  end if;
  if p_counter_account_id = v_fund.account_id then
    raise exception 'Rekening lawan tidak boleh rekening dana darurat itu sendiri';
  end if;
  select * into v_acc from public.accounts where id = p_counter_account_id;
  if not found or v_acc.household_id <> v_et.household_id then
    raise exception 'Rekening berbeda household';
  end if;

  -- Saldo dana darurat tidak boleh negatif pada titik mana pun
  -- secara kronologis setelah edit diterapkan.
  select min(running) into v_min_running
  from (
    select sum(case when x.type = 'deposit' then x.amount else -x.amount end)
             over (order by x.date, x.created_at, x.id) as running
    from (
      select id, created_at,
             case when id = v_et.id then p_date else date end as date,
             case when id = v_et.id then p_type else type end as type,
             case when id = v_et.id then v_amount else amount end as amount
      from public.emergency_fund_transactions
      where fund_id = v_fund.id
    ) x
  ) s;
  if coalesce(v_min_running, 0) < 0 then
    raise exception 'Edit membuat saldo dana darurat negatif';
  end if;

  v_note := case when p_type = 'deposit' then 'Setoran dana darurat'
                 else 'Penarikan dana darurat: ' || trim(p_reason) end;

  if v_et.transfer_id is not null then
    update public.transfers
    set from_account_id = case when p_type = 'deposit'
                               then p_counter_account_id else v_fund.account_id end,
        to_account_id = case when p_type = 'deposit'
                             then v_fund.account_id else p_counter_account_id end,
        amount = v_amount, date = p_date
    where id = v_et.transfer_id and household_id = v_et.household_id;
    -- Baris sisi dana darurat bertipe emergency_in/out; sisi lawan
    -- bertipe transfer. Arah & nominal mengikuti jenis baru.
    update public.transactions
    set account_id = case
          when type in ('emergency_in','emergency_out') then v_fund.account_id
          else p_counter_account_id end,
        type = case
          when type in ('emergency_in','emergency_out')
            then case when p_type = 'deposit' then 'emergency_in'
                      else 'emergency_out' end
          else 'transfer' end,
        amount = case
          when type in ('emergency_in','emergency_out')
            then case when p_type = 'deposit' then v_amount else -v_amount end
          else case when p_type = 'deposit' then -v_amount else v_amount end
        end,
        date = p_date, note = v_note, status = 'active', updated_at = now()
    where transfer_id = v_et.transfer_id
      and household_id = v_et.household_id;
  end if;

  update public.emergency_fund_transactions
  set type = p_type, amount = v_amount, date = p_date,
      reason = case when p_type = 'withdrawal' then trim(p_reason)
                    else nullif(trim(coalesce(p_reason, '')), '') end
  where id = v_et.id;
  return v_et.id;
end $$;

-- ---------------------------------------------------------------------
-- 7) Tujuan keuangan + setiap kontribusi.
-- ---------------------------------------------------------------------
create or replace function public.edit_goal(
  p_goal_id uuid, p_name text, p_target_amount numeric,
  p_target_date date, p_priority int, p_source_category_id uuid,
  p_account_id uuid, p_status text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_goal public.financial_goals%rowtype;
  v_acc public.accounts%rowtype;
  v_cat public.budget_categories%rowtype;
begin
  select * into v_goal from public.financial_goals
  where id = p_goal_id for update;
  if not found then raise exception 'Tujuan tidak ditemukan'; end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama tujuan wajib diisi';
  end if;
  if coalesce(p_target_amount, 0) <= 0 then
    raise exception 'Target harus positif';
  end if;
  if p_status not in ('active','achieved','archived') then
    raise exception 'Status tujuan tidak valid';
  end if;
  if p_account_id is not null then
    select * into v_acc from public.accounts where id = p_account_id;
    if not found or v_acc.household_id <> v_goal.household_id then
      raise exception 'Rekening berbeda household';
    end if;
  end if;
  if p_source_category_id is not null then
    select * into v_cat from public.budget_categories
    where id = p_source_category_id;
    if not found or v_cat.household_id <> v_goal.household_id then
      raise exception 'Kategori sumber berbeda household';
    end if;
  end if;
  update public.financial_goals
  set name = trim(p_name), target_amount = round(p_target_amount, 2),
      target_date = p_target_date, priority = coalesce(p_priority, 0),
      source_category_id = p_source_category_id,
      account_id = p_account_id, status = p_status, updated_at = now()
  where id = v_goal.id;
  return v_goal.id;
end $$;

create or replace function public.edit_goal_contribution(
  p_transfer_id uuid, p_goal_id uuid, p_from_account_id uuid,
  p_amount numeric, p_date date, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_tr public.transfers%rowtype;
  v_goal public.financial_goals%rowtype;
  v_acc public.accounts%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_note text;
  v_rows int;
begin
  select * into v_tr from public.transfers where id = p_transfer_id for update;
  if not found or v_tr.purpose <> 'goal' then
    raise exception 'Kontribusi tujuan tidak ditemukan';
  end if;
  select * into v_goal from public.financial_goals where id = p_goal_id;
  if not found or v_goal.household_id <> v_tr.household_id then
    raise exception 'Tujuan berbeda household';
  end if;
  if v_goal.account_id is null then
    raise exception 'Tentukan dulu rekening penampung tujuan ini';
  end if;
  if v_amount <= 0 then raise exception 'Nominal kontribusi harus positif'; end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if p_from_account_id = v_goal.account_id then
    raise exception 'Rekening asal tidak boleh rekening penampung tujuan';
  end if;
  select * into v_acc from public.accounts where id = p_from_account_id;
  if not found or v_acc.household_id <> v_tr.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  v_note := coalesce(nullif(trim(coalesce(p_note, '')), ''),
                     'Kontribusi tujuan: ' || v_goal.name);
  update public.transfers
  set from_account_id = p_from_account_id,
      to_account_id = v_goal.account_id,
      amount = v_amount, date = p_date, note = v_note
  where id = v_tr.id;
  update public.transactions
  set account_id = case when type = 'goal_in' then v_goal.account_id
                        else p_from_account_id end,
      amount = case when type = 'goal_in' then v_amount else -v_amount end,
      date = p_date, note = v_note,
      ref_type = 'goal', ref_id = v_goal.id,
      status = 'active', updated_at = now()
  where transfer_id = v_tr.id and household_id = v_tr.household_id;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then
    raise exception 'Baris ledger kontribusi tidak lengkap (%)', v_rows;
  end if;
  return v_tr.id;
end $$;

-- ---------------------------------------------------------------------
-- 8) Investasi: instrumen, kepemilikan langsung, transaksi, dividen,
--    dan harga pasar — semuanya bisa diedit.
--
-- rebuild_investment_position memutar ulang SELURUH peristiwa satu
-- instrumen secara kronologis (tanggal, lalu waktu catat):
--   buy                unit += q; modal += q*harga + fee
--   sell               oversell ditolak; modal berkurang weighted
--                      average; realized P/L dihitung ulang
--   fee                modal += fee (biaya masuk modal)
--   correction /       unit & modal DITETAPKAN ke target peristiwa
--   holding_adjustment (kepemilikan saat ini yang dimasukkan owner)
-- Lot hasil akhir satu baris agregat weighted-average (metode cost
-- basis aplikasi); riwayat peristiwa di investment_transactions
-- tidak diubah selain realized P/L & ledger yang memang turunannya.
-- ---------------------------------------------------------------------
create or replace function public.rebuild_investment_position(
  p_instrument_id uuid)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_ins public.investment_instruments%rowtype;
  r record;
  v_units numeric := 0;
  v_cost numeric := 0;
  v_total numeric(19,2);
  v_proceeds numeric(19,2);
  v_cost_sold numeric(19,2);
  v_realized numeric(19,2);
  v_first_date date;
begin
  select * into v_ins from public.investment_instruments
  where id = p_instrument_id for update;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;

  for r in
    select * from public.investment_transactions
    where instrument_id = v_ins.id
    order by date asc, created_at asc, id asc
    for update
  loop
    v_first_date := coalesce(v_first_date, r.date);
    if r.action = 'buy' then
      if r.quantity <= 0 or r.price < 0 or r.fee < 0 then
        raise exception 'Transaksi beli % tidak valid', r.id;
      end if;
      v_total := round(r.quantity * r.price, 2) + round(r.fee, 2);
      v_units := v_units + r.quantity;
      v_cost := v_cost + v_total;
      if r.transaction_id is not null then
        if v_total = 0 then
          delete from public.transactions
          where id = r.transaction_id and household_id = v_ins.household_id;
          update public.investment_transactions
          set transaction_id = null, realized_pl = null where id = r.id;
        else
          update public.transactions
          set date = r.date, type = 'investment_buy', amount = -v_total,
              note = coalesce(nullif(trim(coalesce(r.note, '')), ''),
                              'Beli ' || v_ins.name),
              ref_type = 'investment', ref_id = v_ins.id,
              status = 'active', updated_at = now()
          where id = r.transaction_id and household_id = v_ins.household_id;
          update public.investment_transactions
          set realized_pl = null where id = r.id;
        end if;
      end if;
    elsif r.action = 'sell' then
      if r.quantity <= 0 or r.price < 0 or r.fee < 0 then
        raise exception 'Transaksi jual % tidak valid', r.id;
      end if;
      if r.quantity > v_units then
        raise exception 'Jumlah jual (%) melebihi unit yang dimiliki (%) pada %',
          r.quantity, v_units, r.date;
      end if;
      v_cost_sold := case when r.quantity = v_units then round(v_cost, 2)
                          else round(r.quantity * (v_cost / v_units), 2) end;
      v_proceeds := round(r.quantity * r.price, 2) - round(r.fee, 2);
      v_realized := v_proceeds - v_cost_sold;
      v_units := v_units - r.quantity;
      v_cost := v_cost - v_cost_sold;
      if v_units = 0 then v_cost := 0; end if;
      update public.investment_transactions
      set realized_pl = v_realized where id = r.id;
      if r.transaction_id is not null then
        if v_proceeds = 0 then
          delete from public.transactions
          where id = r.transaction_id and household_id = v_ins.household_id;
          update public.investment_transactions
          set transaction_id = null where id = r.id;
        else
          update public.transactions
          set date = r.date, type = 'investment_sell', amount = v_proceeds,
              note = coalesce(nullif(trim(coalesce(r.note, '')), ''),
                              'Jual ' || v_ins.name),
              ref_type = 'investment', ref_id = v_ins.id,
              status = 'active', updated_at = now()
          where id = r.transaction_id and household_id = v_ins.household_id;
        end if;
      end if;
    elsif r.action = 'fee' then
      if r.fee < 0 then raise exception 'Fee tidak boleh negatif'; end if;
      v_cost := v_cost + round(r.fee, 2);
      update public.investment_transactions
      set realized_pl = null where id = r.id;
      if r.transaction_id is not null then
        if round(r.fee, 2) = 0 then
          delete from public.transactions
          where id = r.transaction_id and household_id = v_ins.household_id;
          update public.investment_transactions
          set transaction_id = null where id = r.id;
        else
          update public.transactions
          set date = r.date, type = 'investment_buy',
              amount = -round(r.fee, 2),
              note = coalesce(nullif(trim(coalesce(r.note, '')), ''),
                              'Biaya investasi ' || v_ins.name),
              ref_type = 'investment', ref_id = v_ins.id,
              status = 'active', updated_at = now()
          where id = r.transaction_id and household_id = v_ins.household_id;
        end if;
      end if;
    elsif r.action in ('correction','holding_adjustment') then
      if r.quantity < 0 or r.price < 0 then
        raise exception 'Penyesuaian kepemilikan tidak valid';
      end if;
      v_units := r.quantity;
      v_cost := coalesce(r.target_cost_basis, round(r.quantity * r.price, 2));
      if v_units = 0 then v_cost := 0; end if;
      update public.investment_transactions
      set realized_pl = null,
          target_cost_basis = v_cost
      where id = r.id;
      -- Penyesuaian kepemilikan tidak menyentuh saldo rekening.
      if r.transaction_id is not null then
        delete from public.transactions
        where id = r.transaction_id and household_id = v_ins.household_id;
        update public.investment_transactions
        set transaction_id = null where id = r.id;
      end if;
    else
      raise exception 'Aksi investasi tidak dikenal: %', r.action;
    end if;
  end loop;

  delete from public.investment_lots where instrument_id = v_ins.id;
  if v_units > 0 then
    insert into public.investment_lots
      (household_id, instrument_id, buy_transaction_id, quantity_initial,
       quantity_remaining, cost_per_unit, acquired_date)
    values (v_ins.household_id, v_ins.id, null, v_units, v_units,
            v_cost / v_units, coalesce(v_first_date, current_date));
  end if;

  return jsonb_build_object(
    'instrument_id', v_ins.id, 'units', v_units,
    'cost_basis', round(v_cost, 2),
    'avg_cost', case when v_units > 0 then v_cost / v_units end);
end $$;

create or replace function public.edit_investment_instrument(
  p_instrument_id uuid, p_name text, p_code text, p_asset_type text,
  p_owner text, p_platform text, p_unit_label text,
  p_nominal_value numeric, p_lot_size int, p_redemption_value numeric,
  p_is_active boolean)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_ins public.investment_instruments%rowtype;
begin
  select * into v_ins from public.investment_instruments
  where id = p_instrument_id for update;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nama instrumen wajib diisi';
  end if;
  if p_asset_type not in
     ('saham','reksadana','emas','sbn','obligasi','kripto','lainnya') then
    raise exception 'Jenis aset tidak valid';
  end if;
  if p_owner not in ('suami','istri','bersama') then
    raise exception 'Pemilik tidak valid';
  end if;
  if p_nominal_value is not null and p_nominal_value < 0 then
    raise exception 'Nilai nominal tidak boleh negatif';
  end if;
  if p_lot_size is not null and p_lot_size <= 0 then
    raise exception 'Ukuran lot harus positif';
  end if;
  if p_redemption_value is not null and p_redemption_value < 0 then
    raise exception 'Nilai pencairan tidak boleh negatif';
  end if;
  update public.investment_instruments
  set name = trim(p_name),
      code = nullif(trim(coalesce(p_code, '')), ''),
      asset_type = p_asset_type, owner = p_owner,
      platform = nullif(trim(coalesce(p_platform, '')), ''),
      unit_label = coalesce(nullif(trim(coalesce(p_unit_label, '')), ''), 'unit'),
      nominal_value = case when p_nominal_value is null then null
                           else round(p_nominal_value, 2) end,
      lot_size = p_lot_size,
      redemption_value = case when p_redemption_value is null then null
                              else round(p_redemption_value, 2) end,
      is_active = coalesce(p_is_active, true),
      updated_at = now()
  where id = v_ins.id;
  return v_ins.id;
end $$;

-- Tetapkan kepemilikan SAAT INI langsung: berapa unit dimiliki +
-- harga beli rata-rata / total modal. Tanpa transaksi beli satu per
-- satu, tanpa mengubah saldo rekening, tanpa menggandakan riwayat.
create or replace function public.set_investment_holding(
  p_instrument_id uuid, p_units numeric, p_avg_price numeric,
  p_total_cost numeric, p_date date, p_note text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_ins public.investment_instruments%rowtype;
  v_total numeric(19,2);
  v_avg numeric;
  v_id uuid;
begin
  select * into v_ins from public.investment_instruments
  where id = p_instrument_id for update;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;
  if p_units is null or p_units < 0 then
    raise exception 'Jumlah unit tidak boleh negatif';
  end if;
  if coalesce(p_avg_price, 0) < 0 or coalesce(p_total_cost, 0) < 0 then
    raise exception 'Harga rata-rata/modal tidak boleh negatif';
  end if;
  if p_units = 0 then
    v_total := 0;
    v_avg := 0;
  else
    v_total := round(coalesce(p_total_cost, p_units * coalesce(p_avg_price, 0)), 2);
    v_avg := v_total / p_units;
  end if;
  insert into public.investment_transactions
    (household_id, instrument_id, action, date, quantity, price, fee,
     target_cost_basis, note, created_by)
  values (v_ins.household_id, v_ins.id, 'holding_adjustment',
          coalesce(p_date, current_date), p_units, v_avg, 0, v_total,
          coalesce(nullif(trim(coalesce(p_note, '')), ''),
                   'Kepemilikan saat ini'),
          auth.uid())
  returning id into v_id;
  return public.rebuild_investment_position(v_ins.id)
         || jsonb_build_object('adjustment_id', v_id);
end $$;

create or replace function public.edit_investment_transaction(
  p_transaction_id uuid, p_instrument_id uuid, p_action text,
  p_date date, p_quantity numeric, p_price numeric, p_fee numeric,
  p_target_cost_basis numeric, p_account_id uuid, p_note text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_itx public.investment_transactions%rowtype;
  v_old_ins public.investment_instruments%rowtype;
  v_new_ins public.investment_instruments%rowtype;
  v_acc public.accounts%rowtype;
  v_tx uuid;
  v_result jsonb;
begin
  select * into v_itx from public.investment_transactions
  where id = p_transaction_id for update;
  if not found then raise exception 'Transaksi investasi tidak ditemukan'; end if;
  select * into v_old_ins from public.investment_instruments
  where id = v_itx.instrument_id;
  select * into v_new_ins from public.investment_instruments
  where id = p_instrument_id;
  if not found or v_new_ins.household_id <> v_itx.household_id then
    raise exception 'Instrumen berbeda household';
  end if;
  if p_action not in ('buy','sell','fee','correction','holding_adjustment') then
    raise exception 'Aksi investasi tidak valid';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if p_action in ('buy','sell','fee') and coalesce(p_quantity, 0) <= 0 then
    raise exception 'Jumlah unit harus positif';
  end if;
  if p_action in ('correction','holding_adjustment')
     and coalesce(p_quantity, -1) < 0 then
    raise exception 'Jumlah unit tidak boleh negatif';
  end if;
  if coalesce(p_price, -1) < 0 or coalesce(p_fee, 0) < 0
     or coalesce(p_target_cost_basis, 0) < 0 then
    raise exception 'Harga/fee/modal tidak boleh negatif';
  end if;
  if p_account_id is not null then
    select * into v_acc from public.accounts where id = p_account_id;
    if not found or v_acc.household_id <> v_itx.household_id then
      raise exception 'Rekening berbeda household';
    end if;
  end if;
  if p_action in ('buy','sell') and p_account_id is null then
    raise exception 'Pilih rekening untuk transaksi beli/jual';
  end if;

  v_tx := v_itx.transaction_id;
  if p_action in ('correction','holding_adjustment')
     or (p_action = 'fee' and coalesce(p_fee, 0) = 0) then
    if v_tx is not null then
      delete from public.transactions
      where id = v_tx and household_id = v_itx.household_id;
      v_tx := null;
    end if;
  elsif v_tx is not null then
    update public.transactions
    set account_id = p_account_id, date = p_date, updated_at = now()
    where id = v_tx and household_id = v_itx.household_id;
  elsif p_account_id is not null then
    insert into public.transactions
      (household_id, account_id, date, type, amount, note, ref_type,
       ref_id, created_by)
    values (v_itx.household_id, p_account_id, p_date,
            case when p_action = 'sell' then 'investment_sell'
                 else 'investment_buy' end,
            case when p_action = 'sell' then 1 else -1 end,
            coalesce(nullif(trim(coalesce(p_note, '')), ''),
                     'Investasi ' || v_new_ins.name),
            'investment', v_new_ins.id, auth.uid())
    returning id into v_tx;
  end if;

  update public.investment_transactions
  set instrument_id = p_instrument_id, action = p_action, date = p_date,
      quantity = p_quantity, price = coalesce(p_price, 0),
      fee = round(coalesce(p_fee, 0), 2),
      target_cost_basis = case
        when p_action in ('correction','holding_adjustment')
          then round(coalesce(p_target_cost_basis,
                              p_quantity * coalesce(p_price, 0)), 2)
        else null end,
      transaction_id = v_tx,
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_itx.id;

  v_result := public.rebuild_investment_position(p_instrument_id);
  if v_old_ins.id <> p_instrument_id then
    perform public.rebuild_investment_position(v_old_ins.id);
  end if;
  return v_result;
end $$;

create or replace function public.edit_investment_income(
  p_income_id uuid, p_instrument_id uuid, p_type text, p_date date,
  p_amount numeric, p_account_id uuid, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_inc public.investment_income%rowtype;
  v_ins public.investment_instruments%rowtype;
  v_acc public.accounts%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_tx uuid;
begin
  select * into v_inc from public.investment_income
  where id = p_income_id for update;
  if not found then raise exception 'Pendapatan investasi tidak ditemukan'; end if;
  select * into v_ins from public.investment_instruments
  where id = p_instrument_id;
  if not found or v_ins.household_id <> v_inc.household_id then
    raise exception 'Instrumen berbeda household';
  end if;
  if p_type not in ('dividend','coupon','distribution','interest') then
    raise exception 'Jenis pendapatan investasi tidak valid';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_amount <= 0 then raise exception 'Nominal harus positif'; end if;
  select * into v_acc from public.accounts where id = p_account_id;
  if not found or v_acc.household_id <> v_inc.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  v_tx := v_inc.transaction_id;
  if v_tx is not null and exists (
    select 1 from public.transactions
    where id = v_tx and household_id = v_inc.household_id
  ) then
    update public.transactions
    set account_id = p_account_id, date = p_date,
        type = 'investment_income', amount = v_amount,
        note = coalesce(nullif(trim(coalesce(p_note, '')), ''),
                        'Pendapatan investasi ' || v_ins.name),
        ref_type = 'investment', ref_id = v_ins.id,
        status = 'active', updated_at = now()
    where id = v_tx;
  else
    insert into public.transactions
      (household_id, account_id, date, type, amount, note, ref_type,
       ref_id, created_by)
    values (v_inc.household_id, p_account_id, p_date, 'investment_income',
            v_amount,
            coalesce(nullif(trim(coalesce(p_note, '')), ''),
                     'Pendapatan investasi ' || v_ins.name),
            'investment', v_ins.id, auth.uid())
    returning id into v_tx;
  end if;
  update public.investment_income
  set instrument_id = p_instrument_id, type = p_type, date = p_date,
      amount = v_amount, transaction_id = v_tx,
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_inc.id;
  return v_inc.id;
end $$;

create or replace function public.edit_market_price(
  p_price_id uuid, p_price numeric, p_status text, p_source text,
  p_captured_at timestamptz)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_price public.market_prices%rowtype;
begin
  select * into v_price from public.market_prices
  where id = p_price_id for update;
  if not found then raise exception 'Catatan harga tidak ditemukan'; end if;
  if coalesce(p_price, -1) < 0 then
    raise exception 'Harga tidak boleh negatif';
  end if;
  if p_status not in ('live','delayed','last_available','manual') then
    raise exception 'Status harga tidak valid';
  end if;
  update public.market_prices
  set price = p_price, status = p_status,
      source = coalesce(nullif(trim(coalesce(p_source, '')), ''), 'Input manual'),
      captured_at = coalesce(p_captured_at, captured_at)
  where id = v_price.id;
  return v_price.id;
end $$;

-- ---------------------------------------------------------------------
-- 9) Utang & piutang: induk dan setiap pembayaran.
--    Status lunas selalu diturunkan ulang dari total pokok terbayar.
-- ---------------------------------------------------------------------
create or replace function public.edit_debt(
  p_debt_id uuid, p_creditor text, p_debt_type text,
  p_initial_amount numeric, p_interest_rate numeric,
  p_interest_method text, p_tenor_months int, p_monthly_payment numeric,
  p_due_day int, p_start_date date, p_payment_account_id uuid,
  p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_debt public.debts%rowtype;
  v_acc public.accounts%rowtype;
  v_paid numeric;
  v_initial numeric(19,2) := round(coalesce(p_initial_amount, 0), 2);
begin
  select * into v_debt from public.debts where id = p_debt_id for update;
  if not found then raise exception 'Utang tidak ditemukan'; end if;
  if p_creditor is null or length(trim(p_creditor)) = 0 then
    raise exception 'Nama kreditur wajib diisi';
  end if;
  if p_debt_type not in
     ('kpr','kendaraan','bank','pribadi','kartu_kredit','paylater','lainnya') then
    raise exception 'Jenis utang tidak valid';
  end if;
  if v_initial <= 0 then raise exception 'Nominal awal harus positif'; end if;
  if coalesce(p_interest_rate, -1) < 0 then
    raise exception 'Bunga tidak boleh negatif';
  end if;
  if p_interest_method not in ('flat','efektif','anuitas') then
    raise exception 'Metode bunga tidak valid';
  end if;
  if p_tenor_months is not null and p_tenor_months <= 0 then
    raise exception 'Tenor harus positif';
  end if;
  if p_monthly_payment is not null and p_monthly_payment < 0 then
    raise exception 'Cicilan tidak boleh negatif';
  end if;
  if p_due_day is not null and (p_due_day < 1 or p_due_day > 31) then
    raise exception 'Tanggal jatuh tempo harus 1–31';
  end if;
  if p_payment_account_id is not null then
    select * into v_acc from public.accounts where id = p_payment_account_id;
    if not found or v_acc.household_id <> v_debt.household_id then
      raise exception 'Rekening berbeda household';
    end if;
  end if;
  select coalesce(sum(principal_amount), 0) into v_paid
  from public.debt_payments where debt_id = v_debt.id;
  if v_initial < v_paid then
    raise exception 'Nominal awal (%) lebih kecil dari pokok terbayar (%)',
      v_initial, v_paid;
  end if;
  update public.debts
  set creditor = trim(p_creditor), debt_type = p_debt_type,
      initial_amount = v_initial,
      interest_rate = coalesce(p_interest_rate, 0),
      interest_method = p_interest_method,
      tenor_months = p_tenor_months,
      monthly_payment = case when p_monthly_payment is null then null
                             else round(p_monthly_payment, 2) end,
      due_day = p_due_day, start_date = p_start_date,
      payment_account_id = p_payment_account_id,
      status = case when v_initial = v_paid then 'paid_off' else 'active' end,
      note = nullif(trim(coalesce(p_note, '')), ''),
      updated_at = now()
  where id = v_debt.id;
  return v_debt.id;
end $$;

create or replace function public.edit_debt_payment(
  p_payment_id uuid, p_debt_id uuid, p_date date, p_principal numeric,
  p_interest numeric, p_account_id uuid, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_pay public.debt_payments%rowtype;
  v_old public.debts%rowtype;
  v_debt public.debts%rowtype;
  v_acc public.accounts%rowtype;
  v_principal numeric(19,2) := round(coalesce(p_principal, 0), 2);
  v_interest numeric(19,2) := round(coalesce(p_interest, 0), 2);
  v_paid numeric;
  v_tx uuid;
begin
  select * into v_pay from public.debt_payments
  where id = p_payment_id for update;
  if not found then raise exception 'Pembayaran utang tidak ditemukan'; end if;
  select * into v_old from public.debts where id = v_pay.debt_id for update;
  select * into v_debt from public.debts where id = p_debt_id for update;
  if not found or v_debt.household_id <> v_pay.household_id then
    raise exception 'Utang berbeda household';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_principal < 0 or v_interest < 0
     or v_principal + v_interest <= 0 then
    raise exception 'Nominal pembayaran tidak valid';
  end if;
  select * into v_acc from public.accounts where id = p_account_id;
  if not found or v_acc.household_id <> v_pay.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  select coalesce(sum(principal_amount), 0) into v_paid
  from public.debt_payments
  where debt_id = v_debt.id and id <> v_pay.id;
  if v_paid + v_principal > v_debt.initial_amount then
    raise exception 'Total pokok (%) melebihi nominal utang (%)',
      v_paid + v_principal, v_debt.initial_amount;
  end if;
  v_tx := v_pay.transaction_id;
  if v_tx is not null and exists (
    select 1 from public.transactions
    where id = v_tx and household_id = v_pay.household_id
  ) then
    update public.transactions
    set account_id = p_account_id, date = p_date, type = 'debt_payment',
        amount = -(v_principal + v_interest),
        note = coalesce(nullif(trim(coalesce(p_note, '')), ''),
                        'Cicilan ' || v_debt.creditor),
        ref_type = 'debt', ref_id = v_debt.id,
        status = 'active', updated_at = now()
    where id = v_tx;
  else
    insert into public.transactions
      (household_id, account_id, date, type, amount, note, ref_type,
       ref_id, created_by)
    values (v_pay.household_id, p_account_id, p_date, 'debt_payment',
            -(v_principal + v_interest),
            coalesce(nullif(trim(coalesce(p_note, '')), ''),
                     'Cicilan ' || v_debt.creditor),
            'debt', v_debt.id, auth.uid())
    returning id into v_tx;
  end if;
  update public.debt_payments
  set debt_id = p_debt_id, date = p_date,
      principal_amount = v_principal, interest_amount = v_interest,
      transaction_id = v_tx,
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_pay.id;
  update public.debts d
  set status = case
        when d.initial_amount <= coalesce((
          select sum(principal_amount) from public.debt_payments
          where debt_id = d.id), 0)
        then 'paid_off' else 'active' end,
      updated_at = now()
  where d.id in (v_old.id, v_debt.id);
  return v_pay.id;
end $$;

create or replace function public.edit_receivable(
  p_receivable_id uuid, p_borrower_name text, p_amount numeric,
  p_date date, p_due_date date, p_from_account_id uuid, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_r public.receivables%rowtype;
  v_acc public.accounts%rowtype;
  v_received numeric;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
begin
  select * into v_r from public.receivables
  where id = p_receivable_id for update;
  if not found then raise exception 'Piutang tidak ditemukan'; end if;
  if p_borrower_name is null or length(trim(p_borrower_name)) = 0 then
    raise exception 'Nama peminjam wajib diisi';
  end if;
  if v_amount <= 0 then raise exception 'Nominal piutang harus positif'; end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if p_due_date is not null and p_due_date < p_date then
    raise exception 'Tanggal jatuh tempo tidak boleh sebelum tanggal piutang';
  end if;
  select * into v_acc from public.accounts where id = p_from_account_id;
  if not found or v_acc.household_id <> v_r.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  if v_acc.currency <> 'IDR' then
    raise exception 'Piutang hanya dapat dibuat dari rekening IDR';
  end if;
  select coalesce(sum(amount), 0) into v_received
  from public.receivable_payments where receivable_id = v_r.id;
  if v_amount < v_received then
    raise exception 'Nominal piutang (%) lebih kecil dari yang sudah diterima (%)',
      v_amount, v_received;
  end if;
  update public.receivables
  set borrower_name = trim(p_borrower_name), amount = v_amount,
      date = p_date, due_date = p_due_date,
      from_account_id = p_from_account_id,
      status = case when v_amount = v_received then 'paid_off' else 'active' end,
      note = nullif(trim(coalesce(p_note, '')), ''),
      updated_at = now()
  where id = v_r.id;
  update public.transactions
  set account_id = p_from_account_id, date = p_date,
      type = 'receivable_out', amount = -v_amount,
      note = 'Talangan ke ' || trim(p_borrower_name),
      status = 'active', updated_at = now()
  where household_id = v_r.household_id
    and ref_type = 'receivable' and ref_id = v_r.id
    and type = 'receivable_out';
  return v_r.id;
end $$;

create or replace function public.edit_receivable_payment(
  p_payment_id uuid, p_receivable_id uuid, p_date date, p_amount numeric,
  p_account_id uuid, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_pay public.receivable_payments%rowtype;
  v_old public.receivables%rowtype;
  v_r public.receivables%rowtype;
  v_acc public.accounts%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_received numeric;
  v_tx uuid;
begin
  select * into v_pay from public.receivable_payments
  where id = p_payment_id for update;
  if not found then raise exception 'Pembayaran piutang tidak ditemukan'; end if;
  select * into v_old from public.receivables
  where id = v_pay.receivable_id for update;
  select * into v_r from public.receivables
  where id = p_receivable_id for update;
  if not found or v_r.household_id <> v_pay.household_id then
    raise exception 'Piutang berbeda household';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_amount <= 0 then raise exception 'Nominal pembayaran harus positif'; end if;
  select * into v_acc from public.accounts where id = p_account_id;
  if not found or v_acc.household_id <> v_pay.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  if v_acc.currency <> 'IDR' then
    raise exception 'Pembayaran piutang hanya dapat masuk ke rekening IDR';
  end if;
  select coalesce(sum(amount), 0) into v_received
  from public.receivable_payments
  where receivable_id = v_r.id and id <> v_pay.id;
  if v_received + v_amount > v_r.amount then
    raise exception 'Total diterima (%) melebihi nominal piutang (%)',
      v_received + v_amount, v_r.amount;
  end if;
  v_tx := v_pay.transaction_id;
  if v_tx is not null and exists (
    select 1 from public.transactions
    where id = v_tx and household_id = v_pay.household_id
  ) then
    update public.transactions
    set account_id = p_account_id, date = p_date,
        type = 'receivable_in', amount = v_amount,
        note = 'Pembayaran piutang dari ' || v_r.borrower_name,
        ref_type = 'receivable', ref_id = v_r.id,
        status = 'active', updated_at = now()
    where id = v_tx;
  else
    insert into public.transactions
      (household_id, account_id, date, type, amount, note, ref_type,
       ref_id, created_by)
    values (v_pay.household_id, p_account_id, p_date, 'receivable_in',
            v_amount, 'Pembayaran piutang dari ' || v_r.borrower_name,
            'receivable', v_r.id, auth.uid())
    returning id into v_tx;
  end if;
  update public.receivable_payments
  set receivable_id = p_receivable_id, date = p_date, amount = v_amount,
      transaction_id = v_tx,
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_pay.id;
  update public.receivables r
  set status = case
        when r.amount <= coalesce((
          select sum(amount) from public.receivable_payments
          where receivable_id = r.id), 0)
        then 'paid_off' else 'active' end,
      updated_at = now()
  where r.id in (v_old.id, v_r.id);
  return v_pay.id;
end $$;

-- ---------------------------------------------------------------------
-- 10) Patungan: tagihan utuh (peserta/item/bagian/pembayar/pengeluaran
--     pembayar) dan setiap penyelesaian dapat diedit atomik.
--     Payload peserta/item membawa id lama agar penyelesaian yang
--     sudah tercatat tetap menempel pada peserta yang sama.
-- ---------------------------------------------------------------------
create or replace function public.edit_split_bill(
  p_bill_id uuid, p_payload jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_bill public.split_bills%rowtype;
  v_title text := trim(coalesce(p_payload ->> 'title', ''));
  v_date date := nullif(p_payload ->> 'date', '')::date;
  v_tax numeric := coalesce(nullif(p_payload ->> 'tax_pct', '')::numeric, 0);
  v_service numeric := coalesce(nullif(p_payload ->> 'service_pct', '')::numeric, 0);
  v_payer_idx int := nullif(p_payload ->> 'payer_index', '')::int;
  v_parts jsonb := coalesce(p_payload -> 'participants', '[]'::jsonb);
  v_items jsonb := coalesce(p_payload -> 'items', '[]'::jsonb);
  v_shares jsonb := coalesce(p_payload -> 'shares', '[]'::jsonb);
  v_expense_account uuid := nullif(p_payload ->> 'expense_account_id', '')::uuid;
  v_expense_category uuid := nullif(p_payload ->> 'expense_category_id', '')::uuid;
  v_payer_person text := nullif(p_payload ->> 'payer_person', '');
  v_subtotal numeric(19,2);
  v_extras numeric(19,2);
  v_grand numeric(19,2);
  v_share_sum numeric(19,2);
  v_part_ids uuid[] := '{}';
  v_item_ids uuid[] := '{}';
  v_id uuid;
  e jsonb;
  i int;
  v_acc public.accounts%rowtype;
  v_cat public.budget_categories%rowtype;
  v_tx uuid;
  v_open int;
begin
  select * into v_bill from public.split_bills where id = p_bill_id for update;
  if not found then raise exception 'Tagihan patungan tidak ditemukan'; end if;
  if v_title = '' then raise exception 'Judul patungan wajib diisi'; end if;
  if v_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_tax < 0 or v_tax > 100 or v_service < 0 or v_service > 100 then
    raise exception 'Pajak/service harus 0–100%%';
  end if;
  if jsonb_typeof(v_parts) <> 'array' or jsonb_array_length(v_parts) < 2 then
    raise exception 'Isi minimal 2 peserta';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) < 1 then
    raise exception 'Isi minimal 1 item';
  end if;
  if jsonb_typeof(v_shares) <> 'array' then
    raise exception 'Bagian peserta tidak valid';
  end if;
  if v_payer_idx is null or v_payer_idx < 0
     or v_payer_idx >= jsonb_array_length(v_parts) then
    raise exception 'Pilih satu peserta sebagai pembayar awal';
  end if;
  if v_payer_person is not null
     and v_payer_person not in ('suami','istri','bersama') then
    raise exception 'Pembayar tidak valid';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_parts) x
    where length(trim(coalesce(x ->> 'name', ''))) = 0
  ) then raise exception 'Nama peserta wajib diisi'; end if;
  if exists (
    select 1 from jsonb_array_elements(v_items) x
    where length(trim(coalesce(x ->> 'name', ''))) = 0
       or coalesce(nullif(x ->> 'amount', '')::numeric, 0) <= 0
  ) then raise exception 'Setiap item wajib bernama dan bernominal positif'; end if;
  if exists (
    select 1 from jsonb_array_elements(v_shares) x
    where coalesce(nullif(x ->> 'amount', '')::numeric, -1) < 0
       or nullif(x ->> 'participant_index', '')::int is null
       or (x ->> 'participant_index')::int < 0
       or (x ->> 'participant_index')::int >= jsonb_array_length(v_parts)
       or (nullif(x ->> 'item_index', '')::int is not null
           and ((x ->> 'item_index')::int < 0
                or (x ->> 'item_index')::int >= jsonb_array_length(v_items)))
  ) then raise exception 'Bagian peserta tidak valid'; end if;

  select round(coalesce(sum((x ->> 'amount')::numeric), 0), 2)
  into v_subtotal from jsonb_array_elements(v_items) x;
  v_extras := round(v_subtotal * v_tax / 100, 2)
            + round(v_subtotal * v_service / 100, 2);
  v_grand := v_subtotal + v_extras;
  select round(coalesce(sum((x ->> 'amount')::numeric), 0), 2)
  into v_share_sum from jsonb_array_elements(v_shares) x;
  if abs(v_share_sum - v_grand) > 0.01 then
    raise exception 'Total bagian (%) harus sama dengan total tagihan (%)',
      v_share_sum, v_grand;
  end if;
  -- Bagian per item dan bagian pajak/service masing-masing harus pas.
  for i in 0 .. jsonb_array_length(v_items) - 1 loop
    select round(coalesce(sum((x ->> 'amount')::numeric), 0), 2)
    into v_share_sum
    from jsonb_array_elements(v_shares) x
    where nullif(x ->> 'item_index', '')::int = i;
    if abs(v_share_sum
           - round((v_items -> i ->> 'amount')::numeric, 2)) > 0.01 then
      raise exception 'Bagian item % tidak sama dengan nominal itemnya', i + 1;
    end if;
  end loop;
  select round(coalesce(sum((x ->> 'amount')::numeric), 0), 2)
  into v_share_sum
  from jsonb_array_elements(v_shares) x
  where nullif(x ->> 'item_index', '')::int is null;
  if abs(v_share_sum - v_extras) > 0.01 then
    raise exception 'Bagian pajak/service (%) tidak sama dengan pajak+service (%)',
      v_share_sum, v_extras;
  end if;

  if v_expense_account is not null then
    select * into v_acc from public.accounts where id = v_expense_account;
    if not found or v_acc.household_id <> v_bill.household_id then
      raise exception 'Rekening pengeluaran berbeda household';
    end if;
  end if;
  if v_expense_category is not null then
    select * into v_cat from public.budget_categories
    where id = v_expense_category;
    if not found or v_cat.household_id <> v_bill.household_id then
      raise exception 'Kategori pengeluaran berbeda household';
    end if;
  end if;

  -- Peserta yang dihapus tidak boleh punya penyelesaian tercatat;
  -- penyelesaian peserta yang dipertahankan tidak boleh melebihi
  -- bagian barunya; pembayar awal baru tidak boleh punya penyelesaian.
  if exists (
    select 1 from public.split_bill_participants old
    where old.bill_id = v_bill.id
      and not exists (
        select 1 from jsonb_array_elements(v_parts) x
        where nullif(x ->> 'id', '')::uuid = old.id)
      and exists (
        select 1 from public.split_bill_settlements s
        where s.participant_id = old.id)
  ) then
    raise exception 'Peserta dengan penyelesaian tercatat tidak dapat dihapus';
  end if;
  for i in 0 .. jsonb_array_length(v_parts) - 1 loop
    v_id := nullif(v_parts -> i ->> 'id', '')::uuid;
    if v_id is not null then
      if not exists (
        select 1 from public.split_bill_participants
        where id = v_id and bill_id = v_bill.id
      ) then raise exception 'Peserta bukan bagian dari tagihan ini'; end if;
      select round(coalesce(sum((x ->> 'amount')::numeric), 0), 2)
      into v_share_sum
      from jsonb_array_elements(v_shares) x
      where (x ->> 'participant_index')::int = i;
      if i = v_payer_idx and exists (
        select 1 from public.split_bill_settlements
        where participant_id = v_id
      ) then
        raise exception 'Pembayar awal tidak boleh peserta yang sudah membayar penyelesaian';
      end if;
      if i <> v_payer_idx and (
        select coalesce(sum(amount), 0) from public.split_bill_settlements
        where participant_id = v_id
      ) > v_share_sum + 0.01 then
        raise exception 'Penyelesaian peserta % melebihi bagian barunya (%)',
          v_parts -> i ->> 'name', v_share_sum;
      end if;
    end if;
  end loop;
  for i in 0 .. jsonb_array_length(v_items) - 1 loop
    v_id := nullif(v_items -> i ->> 'id', '')::uuid;
    if v_id is not null and not exists (
      select 1 from public.split_bill_items
      where id = v_id and bill_id = v_bill.id
    ) then raise exception 'Item bukan bagian dari tagihan ini'; end if;
  end loop;

  -- Terapkan: lepaskan pembayar & bagian lama dulu agar guard 0011
  -- menilai keadaan akhir, bukan keadaan peralihan.
  update public.split_bills
  set title = v_title, date = v_date, tax_pct = v_tax,
      service_pct = v_service, payer_participant_id = null,
      payer_person = v_payer_person,
      note = nullif(trim(coalesce(p_payload ->> 'note', '')), ''),
      updated_at = now()
  where id = v_bill.id;
  delete from public.split_bill_shares where bill_id = v_bill.id;

  for i in 0 .. jsonb_array_length(v_parts) - 1 loop
    e := v_parts -> i;
    v_id := nullif(e ->> 'id', '')::uuid;
    if v_id is null then
      insert into public.split_bill_participants
        (household_id, bill_id, name, person)
      values (v_bill.household_id, v_bill.id, trim(e ->> 'name'),
              nullif(e ->> 'person', ''))
      returning id into v_id;
    else
      update public.split_bill_participants
      set name = trim(e ->> 'name'), person = nullif(e ->> 'person', '')
      where id = v_id;
    end if;
    v_part_ids := v_part_ids || v_id;
  end loop;
  delete from public.split_bill_participants
  where bill_id = v_bill.id and not (id = any (v_part_ids));

  for i in 0 .. jsonb_array_length(v_items) - 1 loop
    e := v_items -> i;
    v_id := nullif(e ->> 'id', '')::uuid;
    if v_id is null then
      insert into public.split_bill_items (household_id, bill_id, name, amount)
      values (v_bill.household_id, v_bill.id, trim(e ->> 'name'),
              round((e ->> 'amount')::numeric, 2))
      returning id into v_id;
    else
      update public.split_bill_items
      set name = trim(e ->> 'name'),
          amount = round((e ->> 'amount')::numeric, 2)
      where id = v_id;
    end if;
    v_item_ids := v_item_ids || v_id;
  end loop;
  delete from public.split_bill_items
  where bill_id = v_bill.id and not (id = any (v_item_ids));

  for e in select * from jsonb_array_elements(v_shares) loop
    if round((e ->> 'amount')::numeric, 2) > 0 then
      insert into public.split_bill_shares
        (household_id, bill_id, item_id, participant_id, amount)
      values (
        v_bill.household_id, v_bill.id,
        case when nullif(e ->> 'item_index', '')::int is null then null
             else v_item_ids[(e ->> 'item_index')::int + 1] end,
        v_part_ids[(e ->> 'participant_index')::int + 1],
        round((e ->> 'amount')::numeric, 2));
    end if;
  end loop;

  -- Pengeluaran pembayar awal di ledger mengikuti total baru,
  -- atau dihapus bila tidak lagi dicatat ke rekening.
  v_tx := v_bill.expense_transaction_id;
  if v_expense_account is null then
    if v_tx is not null then
      delete from public.transactions
      where id = v_tx and household_id = v_bill.household_id;
      v_tx := null;
    end if;
  elsif v_tx is not null and exists (
    select 1 from public.transactions
    where id = v_tx and household_id = v_bill.household_id
  ) then
    update public.transactions
    set account_id = v_expense_account, date = v_date, type = 'expense',
        amount = -v_grand, category_id = v_expense_category,
        actor = v_payer_person, note = 'Patungan: ' || v_title,
        ref_type = 'split_bill', ref_id = v_bill.id,
        status = 'active', updated_at = now()
    where id = v_tx;
  else
    insert into public.transactions
      (household_id, account_id, date, type, amount, category_id, actor,
       note, ref_type, ref_id, created_by)
    values (v_bill.household_id, v_expense_account, v_date, 'expense',
            -v_grand, v_expense_category, v_payer_person,
            'Patungan: ' || v_title, 'split_bill', v_bill.id, auth.uid())
    returning id into v_tx;
  end if;

  select count(*) into v_open
  from unnest(v_part_ids) with ordinality as p(pid, ord)
  where p.ord - 1 <> v_payer_idx
    and (
      select coalesce(sum(amount), 0) from public.split_bill_shares
      where bill_id = v_bill.id and participant_id = p.pid
    ) > (
      select coalesce(sum(amount), 0) from public.split_bill_settlements
      where bill_id = v_bill.id and participant_id = p.pid
    ) + 0.01;

  update public.split_bills
  set payer_participant_id = v_part_ids[v_payer_idx + 1],
      expense_transaction_id = v_tx,
      status = case when v_open = 0 then 'settled' else 'open' end,
      updated_at = now()
  where id = v_bill.id;
  return v_bill.id;
end $$;

-- Buat patungan baru lewat jalur atomik yang sama (tidak ada lagi
-- simpan sebagian bila langkah tengah gagal).
create or replace function public.create_split_bill(
  p_household uuid, p_payload jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  insert into public.split_bills
    (household_id, title, date, tax_pct, service_pct, created_by)
  values (p_household,
          coalesce(nullif(trim(coalesce(p_payload ->> 'title', '')), ''),
                   'Patungan'),
          coalesce(nullif(p_payload ->> 'date', '')::date, current_date),
          coalesce(nullif(p_payload ->> 'tax_pct', '')::numeric, 0),
          coalesce(nullif(p_payload ->> 'service_pct', '')::numeric, 0),
          auth.uid())
  returning id into v_id;
  perform public.edit_split_bill(v_id, p_payload);
  return v_id;
end $$;

create or replace function public.edit_split_settlement(
  p_settlement_id uuid, p_participant_id uuid, p_date date,
  p_amount numeric, p_account_id uuid, p_note text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_st public.split_bill_settlements%rowtype;
  v_bill public.split_bills%rowtype;
  v_acc public.accounts%rowtype;
  v_amount numeric(19,2) := round(coalesce(p_amount, 0), 2);
  v_owed numeric;
  v_paid numeric;
  v_tx uuid;
  v_open int;
begin
  select * into v_st from public.split_bill_settlements
  where id = p_settlement_id for update;
  if not found then raise exception 'Penyelesaian tidak ditemukan'; end if;
  select * into v_bill from public.split_bills
  where id = v_st.bill_id for update;
  if not exists (
    select 1 from public.split_bill_participants
    where id = p_participant_id and bill_id = v_bill.id
  ) then raise exception 'Peserta bukan bagian dari tagihan ini'; end if;
  if v_bill.payer_participant_id = p_participant_id then
    raise exception 'Pembayar awal tidak perlu membayar bagiannya sendiri';
  end if;
  if p_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_amount <= 0 then raise exception 'Nominal penyelesaian harus positif'; end if;
  if p_account_id is not null then
    select * into v_acc from public.accounts where id = p_account_id;
    if not found or v_acc.household_id <> v_bill.household_id then
      raise exception 'Rekening berbeda household';
    end if;
    if v_acc.currency <> 'IDR' then
      raise exception 'Penyelesaian patungan hanya dapat masuk ke rekening IDR';
    end if;
  end if;
  select coalesce(sum(amount), 0) into v_owed
  from public.split_bill_shares
  where bill_id = v_bill.id and participant_id = p_participant_id;
  select coalesce(sum(amount), 0) into v_paid
  from public.split_bill_settlements
  where bill_id = v_bill.id and participant_id = p_participant_id
    and id <> v_st.id;
  if v_paid + v_amount > v_owed + 0.01 then
    raise exception 'Total penyelesaian (%) melebihi bagian peserta (%)',
      v_paid + v_amount, v_owed;
  end if;
  v_tx := v_st.transaction_id;
  if p_account_id is null then
    if v_tx is not null then
      delete from public.transactions
      where id = v_tx and household_id = v_bill.household_id;
      v_tx := null;
    end if;
  elsif v_tx is not null and exists (
    select 1 from public.transactions
    where id = v_tx and household_id = v_bill.household_id
  ) then
    update public.transactions
    set account_id = p_account_id, date = p_date,
        type = 'split_settlement', amount = v_amount,
        note = 'Penyelesaian patungan: ' || v_bill.title,
        ref_type = 'split_bill', ref_id = v_bill.id,
        status = 'active', updated_at = now()
    where id = v_tx;
  else
    insert into public.transactions
      (household_id, account_id, date, type, amount, note, ref_type,
       ref_id, created_by)
    values (v_bill.household_id, p_account_id, p_date, 'split_settlement',
            v_amount, 'Penyelesaian patungan: ' || v_bill.title,
            'split_bill', v_bill.id, auth.uid())
    returning id into v_tx;
  end if;
  update public.split_bill_settlements
  set participant_id = p_participant_id, date = p_date, amount = v_amount,
      transaction_id = v_tx,
      note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_st.id;
  select count(*) into v_open
  from public.split_bill_participants pt
  where pt.bill_id = v_bill.id
    and (v_bill.payer_participant_id is null
         or pt.id <> v_bill.payer_participant_id)
    and (
      select coalesce(sum(amount), 0) from public.split_bill_shares
      where bill_id = v_bill.id and participant_id = pt.id
    ) > (
      select coalesce(sum(amount), 0) from public.split_bill_settlements
      where bill_id = v_bill.id and participant_id = pt.id
    ) + 0.01;
  update public.split_bills
  set status = case when v_open = 0 then 'settled' else 'open' end,
      updated_at = now()
  where id = v_bill.id;
  return v_st.id;
end $$;

-- ---------------------------------------------------------------------
-- 11) Metadata batch impor (hasil hitungan impor tidak diubah manual).
-- ---------------------------------------------------------------------
create or replace function public.edit_import_batch(
  p_batch_id uuid, p_filename text, p_format_key text, p_account_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_batch public.import_batches%rowtype;
  v_acc public.accounts%rowtype;
begin
  select * into v_batch from public.import_batches
  where id = p_batch_id for update;
  if not found then raise exception 'Batch impor tidak ditemukan'; end if;
  if p_filename is null or length(trim(p_filename)) = 0 then
    raise exception 'Nama file wajib diisi';
  end if;
  if p_account_id is not null then
    select * into v_acc from public.accounts where id = p_account_id;
    if not found or v_acc.household_id <> v_batch.household_id then
      raise exception 'Rekening berbeda household';
    end if;
  end if;
  update public.import_batches
  set filename = trim(p_filename),
      format_key = nullif(trim(coalesce(p_format_key, '')), ''),
      account_id = p_account_id
  where id = v_batch.id;
  return v_batch.id;
end $$;

-- ---------------------------------------------------------------------
-- 12) Izin: RPC edit hanya untuk pengguna login (RLS tetap penjaga
--     baris); cabut dari anon/public yang diberikan default privileges.
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'edit_household','edit_household_member','edit_household_settings',
        'edit_account','edit_budget_category','edit_income_source',
        'edit_income','edit_free_transaction','edit_transfer',
        'edit_recurring_transaction','edit_emergency_config',
        'edit_emergency_transaction','edit_goal','edit_goal_contribution',
        'rebuild_investment_position','edit_investment_instrument',
        'set_investment_holding','edit_investment_transaction',
        'edit_investment_income','edit_market_price','edit_debt',
        'edit_debt_payment','edit_receivable','edit_receivable_payment',
        'edit_split_bill','create_split_bill','edit_split_settlement',
        'edit_import_batch'
      )
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;
end $$;
