-- =====================================================================
-- Cashflow — Migrasi 0002: Views analitik + RPC transaksional.
--
-- Aturan bisnis PRD yang ditegakkan di sini (server-side, atomik):
--  * confirm_income: income terkonfirmasi memicu alokasi otomatis,
--    IDEMPOTENT (status check + unique idempotency_key per pos), total
--    persentase pos aktif wajib tepat 100%.
--  * correct_income: membalik alokasi + mem-void transaksi ledger.
--  * Transfer internal BUKAN income/expense dan tidak mengubah
--    net worth (dua baris ledger berpasangan, type 'transfer').
--  * Investasi: cost basis WEIGHTED AVERAGE; fee beli masuk cost
--    basis; realized P/L terpisah dari unrealized; dividen/kupon
--    dicatat di investment_income (bukan P/L harga).
--  * Utang: pembayaran memisahkan pokok (mengurangi liabilitas) dan
--    bunga (biaya); pokok tidak boleh melebihi sisa utang.
--  * Dana darurat: penarikan wajib alasan + tidak melebihi saldo.
--  * Net worth = saldo rekening + nilai pasar investasi − sisa utang
--    (tanpa double counting: dana darurat & tujuan adalah rekening,
--    dihitung sekali lewat saldo rekening).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Views (security_invoker: RLS tabel dasar tetap berlaku)
-- ---------------------------------------------------------------------
create or replace view public.account_balances with (security_invoker = true) as
select a.*,
  a.opening_balance + coalesce(sum(t.amount) filter (where t.status = 'active'), 0) as balance
from public.accounts a
left join public.transactions t on t.account_id = a.id
group by a.id;

create or replace view public.v_budget_usage with (security_invoker = true) as
select bp.household_id, bp.id as period_id, bp.period,
  c.id as category_id, c.name as category_name, c.color, c.icon,
  c.percentage, c.spending_limit,
  coalesce(al.allocated, 0) as allocated,
  coalesce(sp.spent, 0) as spent,
  coalesce(al.allocated, 0) - coalesce(sp.spent, 0) as remaining,
  -- Status alokasi PRD §2.3 (Phase 2): diturunkan dari alokasi vs
  -- realisasi pos pada periode berjalan —
  --   unallocated      : belum ada alokasi masuk ke pos ini
  --   allocated        : teralokasi, belum ada realisasi
  --   partially_moved  : sebagian sudah direalisasikan/dipindahkan
  --   completed        : realisasi >= alokasi (selesai)
  case
    when coalesce(al.allocated, 0) = 0 then 'unallocated'
    when coalesce(sp.spent, 0) <= 0 then 'allocated'
    when sp.spent < al.allocated then 'partially_moved'
    else 'completed'
  end as allocation_status
from public.budget_periods bp
join public.budget_categories c on c.household_id = bp.household_id
left join (
  select period_id, category_id, sum(amount) as allocated
  from public.budget_allocations where status = 'allocated'
  group by period_id, category_id
) al on al.period_id = bp.id and al.category_id = c.id
left join (
  select category_id, to_char(date, 'YYYY-MM') as period, sum(-amount) as spent
  from public.transactions
  where type = 'expense' and status = 'active' and category_id is not null
  group by category_id, to_char(date, 'YYYY-MM')
) sp on sp.category_id = c.id and sp.period = bp.period;

create or replace view public.portfolio_positions with (security_invoker = true) as
select i.household_id, i.id as instrument_id, i.name, i.code, i.asset_type,
  i.owner, i.platform, i.unit_label, i.nominal_value,
  coalesce(l.units, 0) as units,
  coalesce(l.cost_basis, 0) as cost_basis,
  case when coalesce(l.units, 0) > 0 then l.cost_basis / l.units end as avg_cost,
  p.price as latest_price, p.status as price_status, p.source as price_source,
  p.captured_at as price_at,
  case when p.price is not null then coalesce(l.units, 0) * p.price end as market_value,
  case when p.price is not null then coalesce(l.units, 0) * p.price - coalesce(l.cost_basis, 0) end as unrealized_pl
from public.investment_instruments i
left join (
  select instrument_id,
    sum(quantity_remaining) as units,
    sum(quantity_remaining * cost_per_unit) as cost_basis
  from public.investment_lots group by instrument_id
) l on l.instrument_id = i.id
left join lateral (
  select price, status, source, captured_at from public.market_prices
  where instrument_id = i.id order by captured_at desc, created_at desc limit 1
) p on true;

create or replace view public.debt_overview with (security_invoker = true) as
select d.*,
  coalesce(p.paid_principal, 0) as paid_principal,
  coalesce(p.paid_interest, 0) as paid_interest,
  d.initial_amount - coalesce(p.paid_principal, 0) as outstanding
from public.debts d
left join (
  select debt_id, sum(principal_amount) as paid_principal, sum(interest_amount) as paid_interest
  from public.debt_payments group by debt_id
) p on p.debt_id = d.id;

create or replace view public.goal_progress with (security_invoker = true) as
select g.*,
  coalesce(c.contributed, 0) as contributed,
  case when g.target_amount > 0
    then round(coalesce(c.contributed, 0) / g.target_amount * 100, 2) end as progress_pct
from public.financial_goals g
left join (
  select ref_id as goal_id, sum(amount) as contributed
  from public.transactions
  where type = 'goal_in' and status = 'active' and ref_id is not null
  group by ref_id
) c on c.goal_id = g.id;

create or replace view public.emergency_fund_status with (security_invoker = true) as
select f.*,
  coalesce(t.balance, 0) as balance,
  case when f.target_amount > 0
    then round(coalesce(t.balance, 0) / f.target_amount * 100, 2) else 0 end as progress_pct,
  greatest(f.target_amount - coalesce(t.balance, 0), 0) as shortfall
from public.emergency_funds f
left join (
  select fund_id,
    sum(case when type = 'deposit' then amount else -amount end) as balance
  from public.emergency_fund_transactions group by fund_id
) t on t.fund_id = f.id;

create or replace view public.household_net_worth with (security_invoker = true) as
select h.id as household_id,
  coalesce(a.accounts_total, 0) as accounts_total,
  coalesce(i.investments_value, 0) as investments_value,
  coalesce(d.debts_outstanding, 0) as debts_outstanding,
  coalesce(a.accounts_total, 0) + coalesce(i.investments_value, 0)
    - coalesce(d.debts_outstanding, 0) as net_worth
from public.households h
left join (
  select household_id, sum(balance) as accounts_total
  from public.account_balances group by household_id
) a on a.household_id = h.id
left join (
  select household_id, sum(coalesce(market_value, cost_basis)) as investments_value
  from public.portfolio_positions group by household_id
) i on i.household_id = h.id
left join (
  select household_id, sum(outstanding) as debts_outstanding
  from public.debt_overview where status = 'active' group by household_id
) d on d.household_id = h.id;

-- ---------------------------------------------------------------------
-- Household: buat & gabung (SECURITY DEFINER — menulis keanggotaan)
-- ---------------------------------------------------------------------
create or replace function public.create_household(
  p_name text, p_role text, p_display_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_household uuid;
  v_cat record;
begin
  if auth.uid() is null then raise exception 'Harus login'; end if;
  if p_role not in ('suami','istri','anggota') then raise exception 'Peran tidak valid'; end if;
  insert into public.households (name, created_by) values (p_name, auth.uid())
  returning id into v_household;
  insert into public.household_members (household_id, user_id, role, display_name)
  values (v_household, auth.uid(), p_role, p_display_name);
  -- KONFIGURASI default PRD (bukan data finansial): 7 pos anggaran.
  for v_cat in
    select * from (values
      ('Kebutuhan rumah tangga', 45, 1, '#059669'),
      ('Dana keamanan/darurat', 15, 2, '#2563EB'),
      ('Investasi', 15, 3, '#7C3AED'),
      ('Tabungan tujuan', 10, 4, '#0891B2'),
      ('Utang/cicilan', 5, 5, '#DC2626'),
      ('Uang pribadi', 5, 6, '#D97706'),
      ('Hiburan/sosial', 5, 7, '#DB2777')
    ) as t(name, percentage, priority, color)
  loop
    insert into public.budget_categories (household_id, name, percentage, priority, color)
    values (v_household, v_cat.name, v_cat.percentage, v_cat.priority, v_cat.color);
  end loop;
  insert into public.emergency_funds (household_id) values (v_household);
  return v_household;
end $$;

create or replace function public.create_invite(p_household uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
  insert into public.household_invites (household_id, code, created_by, expires_at)
  values (p_household, v_code, auth.uid(), now() + interval '7 days');
  return v_code;
end $$;

create or replace function public.join_household_by_code(
  p_code text, p_role text, p_display_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_invite public.household_invites%rowtype;
begin
  if auth.uid() is null then raise exception 'Harus login'; end if;
  if p_role not in ('suami','istri','anggota') then raise exception 'Peran tidak valid'; end if;
  select * into v_invite from public.household_invites
  where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Kode undangan tidak ditemukan'; end if;
  if v_invite.used_at is not null then raise exception 'Kode undangan sudah dipakai'; end if;
  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'Kode undangan sudah kedaluwarsa';
  end if;
  insert into public.household_members (household_id, user_id, role, display_name)
  values (v_invite.household_id, auth.uid(), p_role, p_display_name)
  on conflict (household_id, user_id) do nothing;
  update public.household_invites
  set used_by = auth.uid(), used_at = now() where id = v_invite.id;
  return v_invite.household_id;
end $$;

-- ---------------------------------------------------------------------
-- Pendapatan: konfirmasi (alokasi otomatis idempotent) & koreksi
-- ---------------------------------------------------------------------
create or replace function public.get_or_create_period(p_household uuid, p_date date)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_id uuid;
begin
  insert into public.budget_periods (household_id, period)
  values (p_household, to_char(p_date, 'YYYY-MM'))
  on conflict (household_id, period) do nothing;
  select id into v_id from public.budget_periods
  where household_id = p_household and period = to_char(p_date, 'YYYY-MM');
  return v_id;
end $$;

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
begin
  select * into v_income from public.incomes where id = p_income_id for update;
  if not found then raise exception 'Pendapatan tidak ditemukan'; end if;
  if v_income.status = 'confirmed' then
    -- Idempotent: konfirmasi ulang tidak mengalokasikan dua kali.
    return jsonb_build_object('income_id', v_income.id, 'already_confirmed', true);
  end if;
  if v_income.status <> 'draft' then
    raise exception 'Hanya pendapatan draft yang dapat dikonfirmasi';
  end if;

  select coalesce(sum(percentage), 0) into v_total_pct
  from public.budget_categories
  where household_id = v_income.household_id and is_active;
  if abs(v_total_pct - 100) > 0.005 then
    raise exception 'Total persentase pos aktif harus tepat 100%% (sekarang %)', v_total_pct;
  end if;

  v_period := public.get_or_create_period(v_income.household_id, v_income.date);

  insert into public.transactions
    (household_id, account_id, date, type, amount, actor, note, ref_type, ref_id, created_by)
  values
    (v_income.household_id, v_income.account_id, v_income.date, 'income',
     v_income.amount, v_income.recipient,
     'Pendapatan: ' || v_income.source_name, 'income', v_income.id, auth.uid())
  returning id into v_tx;

  -- Pos berprioritas TERTINGGI (priority terkecil) menyerap sisa
  -- pembulatan agar total alokasi PERSIS sama dengan nominal
  -- pendapatan. (Aturan Phase 2 — build awal memakai pos terbesar.)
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

  update public.incomes
  set status = 'confirmed', transaction_id = v_tx, updated_at = now()
  where id = v_income.id;

  return jsonb_build_object('income_id', v_income.id, 'transaction_id', v_tx,
    'allocated_total', v_allocated, 'allocations', v_count);
end $$;

create or replace function public.correct_income(p_income_id uuid, p_reason text default null)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v_income public.incomes%rowtype;
begin
  select * into v_income from public.incomes where id = p_income_id for update;
  if not found then raise exception 'Pendapatan tidak ditemukan'; end if;
  if v_income.status <> 'confirmed' then
    raise exception 'Hanya pendapatan terkonfirmasi yang dapat dikoreksi';
  end if;
  update public.budget_allocations
  set status = 'reversed'
  where income_id = v_income.id and status = 'allocated';
  if v_income.transaction_id is not null then
    update public.transactions set status = 'voided', updated_at = now()
    where id = v_income.transaction_id;
  end if;
  update public.incomes
  set status = 'corrected',
      note = trim(both ' ' from coalesce(note, '') ||
             case when p_reason is not null then ' [Koreksi: ' || p_reason || ']' else '' end),
      updated_at = now()
  where id = v_income.id;
  return jsonb_build_object('income_id', v_income.id, 'corrected', true);
end $$;

-- Void terkontrol untuk transaksi bebas (pengeluaran/penyesuaian).
-- Transaksi yang terikat income/utang/investasi/dana darurat/tujuan
-- harus lewat jalur koreksinya masing-masing agar ledger konsisten.
create or replace function public.void_transaction(p_transaction_id uuid, p_reason text default null)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v_tx public.transactions%rowtype;
begin
  select * into v_tx from public.transactions where id = p_transaction_id for update;
  if not found then raise exception 'Transaksi tidak ditemukan'; end if;
  if v_tx.status = 'voided' then
    return jsonb_build_object('transaction_id', v_tx.id, 'already_voided', true);
  end if;
  if v_tx.ref_type is not null and v_tx.ref_type <> 'expense' then
    raise exception 'Transaksi ini terikat modul lain; gunakan koreksi pada modul asalnya';
  end if;
  update public.transactions
  set status = 'voided',
      note = trim(both ' ' from coalesce(note, '') ||
             case when p_reason is not null then ' [Void: ' || p_reason || ']' else '' end),
      updated_at = now()
  where id = v_tx.id;
  return jsonb_build_object('transaction_id', v_tx.id, 'voided', true);
end $$;

-- ---------------------------------------------------------------------
-- Transfer internal (bukan income/expense, net worth netral)
-- ---------------------------------------------------------------------
create or replace function public.create_transfer(
  p_from_account uuid, p_to_account uuid, p_amount numeric,
  p_date date, p_note text default null, p_purpose text default 'internal')
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_from public.accounts%rowtype;
  v_to public.accounts%rowtype;
  v_transfer uuid;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'Nominal transfer harus positif'; end if;
  if p_from_account = p_to_account then raise exception 'Rekening asal dan tujuan tidak boleh sama'; end if;
  select * into v_from from public.accounts where id = p_from_account;
  select * into v_to from public.accounts where id = p_to_account;
  if v_from.id is null or v_to.id is null then raise exception 'Rekening tidak ditemukan'; end if;
  if v_from.household_id <> v_to.household_id then
    raise exception 'Rekening berbeda household';
  end if;
  insert into public.transfers
    (household_id, from_account_id, to_account_id, amount, date, note, purpose, created_by)
  values (v_from.household_id, p_from_account, p_to_account, round(p_amount, 2),
          p_date, p_note, coalesce(p_purpose, 'internal'), auth.uid())
  returning id into v_transfer;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, transfer_id, created_by)
  values
    (v_from.household_id, p_from_account, p_date, 'transfer', -round(p_amount, 2),
     p_note, 'transfer', v_transfer, v_transfer, auth.uid()),
    (v_from.household_id, p_to_account, p_date, 'transfer', round(p_amount, 2),
     p_note, 'transfer', v_transfer, v_transfer, auth.uid());
  return v_transfer;
end $$;

-- ---------------------------------------------------------------------
-- Dana darurat
-- ---------------------------------------------------------------------
create or replace function public.emergency_deposit(
  p_fund_id uuid, p_from_account uuid, p_amount numeric, p_date date)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_fund public.emergency_funds%rowtype; v_transfer uuid; v_id uuid;
begin
  select * into v_fund from public.emergency_funds where id = p_fund_id for update;
  if not found then raise exception 'Dana darurat tidak ditemukan'; end if;
  if v_fund.account_id is null then
    raise exception 'Tentukan dulu rekening dana darurat di Pengaturan Dana Darurat';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Nominal setoran harus positif'; end if;
  insert into public.transfers
    (household_id, from_account_id, to_account_id, amount, date, purpose, created_by)
  values (v_fund.household_id, p_from_account, v_fund.account_id, round(p_amount, 2),
          p_date, 'emergency', auth.uid())
  returning id into v_transfer;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, transfer_id, created_by)
  values
    (v_fund.household_id, p_from_account, p_date, 'transfer', -round(p_amount, 2),
     'Setoran dana darurat', 'emergency_fund', v_fund.id, v_transfer, auth.uid()),
    (v_fund.household_id, v_fund.account_id, p_date, 'emergency_in', round(p_amount, 2),
     'Setoran dana darurat', 'emergency_fund', v_fund.id, v_transfer, auth.uid());
  insert into public.emergency_fund_transactions
    (household_id, fund_id, type, amount, date, transfer_id, created_by)
  values (v_fund.household_id, v_fund.id, 'deposit', round(p_amount, 2), p_date, v_transfer, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.emergency_withdraw(
  p_fund_id uuid, p_to_account uuid, p_amount numeric, p_date date, p_reason text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_fund public.emergency_funds%rowtype; v_transfer uuid; v_id uuid; v_balance numeric;
begin
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'Penarikan dana darurat wajib menyertakan alasan';
  end if;
  select * into v_fund from public.emergency_funds where id = p_fund_id for update;
  if not found then raise exception 'Dana darurat tidak ditemukan'; end if;
  if v_fund.account_id is null then
    raise exception 'Tentukan dulu rekening dana darurat';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Nominal penarikan harus positif'; end if;
  select coalesce(sum(case when type = 'deposit' then amount else -amount end), 0)
  into v_balance from public.emergency_fund_transactions where fund_id = v_fund.id;
  if p_amount > v_balance then
    raise exception 'Penarikan melebihi saldo dana darurat (%)', v_balance;
  end if;
  insert into public.transfers
    (household_id, from_account_id, to_account_id, amount, date, purpose, created_by)
  values (v_fund.household_id, v_fund.account_id, p_to_account, round(p_amount, 2),
          p_date, 'emergency', auth.uid())
  returning id into v_transfer;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, transfer_id, created_by)
  values
    (v_fund.household_id, v_fund.account_id, p_date, 'emergency_out', -round(p_amount, 2),
     'Penarikan dana darurat: ' || p_reason, 'emergency_fund', v_fund.id, v_transfer, auth.uid()),
    (v_fund.household_id, p_to_account, p_date, 'transfer', round(p_amount, 2),
     'Penarikan dana darurat: ' || p_reason, 'emergency_fund', v_fund.id, v_transfer, auth.uid());
  insert into public.emergency_fund_transactions
    (household_id, fund_id, type, amount, reason, date, transfer_id, created_by)
  values (v_fund.household_id, v_fund.id, 'withdrawal', round(p_amount, 2), p_reason,
          p_date, v_transfer, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Investasi: beli/jual (weighted average), pendapatan, harga pasar
-- ---------------------------------------------------------------------
create or replace function public.investment_buy(
  p_instrument_id uuid, p_date date, p_quantity numeric, p_price numeric,
  p_fee numeric, p_account_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_ins public.investment_instruments%rowtype;
  v_gross numeric(19,2); v_total numeric(19,2); v_tx uuid; v_itx uuid;
begin
  select * into v_ins from public.investment_instruments where id = p_instrument_id;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;
  if p_quantity <= 0 or p_price < 0 then raise exception 'Jumlah/harga beli tidak valid'; end if;
  v_gross := round(p_quantity * p_price, 2);
  v_total := v_gross + coalesce(p_fee, 0);
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
  values (v_ins.household_id, p_account_id, p_date, 'investment_buy', -v_total,
          'Beli ' || v_ins.name, 'investment', v_ins.id, auth.uid())
  returning id into v_tx;
  insert into public.investment_transactions
    (household_id, instrument_id, action, date, quantity, price, fee, transaction_id, created_by)
  values (v_ins.household_id, v_ins.id, 'buy', p_date, p_quantity, p_price,
          coalesce(p_fee, 0), v_tx, auth.uid())
  returning id into v_itx;
  -- Fee beli masuk cost basis (kebijakan terdokumentasi di README).
  insert into public.investment_lots
    (household_id, instrument_id, buy_transaction_id, quantity_initial,
     quantity_remaining, cost_per_unit, acquired_date)
  values (v_ins.household_id, v_ins.id, v_itx, p_quantity, p_quantity,
          round(v_total / p_quantity, 4), p_date);
  return v_itx;
end $$;

create or replace function public.investment_sell(
  p_instrument_id uuid, p_date date, p_quantity numeric, p_price numeric,
  p_fee numeric, p_account_id uuid)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_ins public.investment_instruments%rowtype;
  v_units numeric; v_cost numeric; v_wa numeric;
  v_cost_sold numeric(19,2); v_proceeds numeric(19,2); v_realized numeric(19,2);
  v_tx uuid; v_itx uuid;
begin
  select * into v_ins from public.investment_instruments where id = p_instrument_id;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;
  if p_quantity <= 0 then raise exception 'Jumlah jual tidak valid'; end if;
  select coalesce(sum(quantity_remaining), 0),
         coalesce(sum(quantity_remaining * cost_per_unit), 0)
  into v_units, v_cost
  from public.investment_lots where instrument_id = v_ins.id;
  if p_quantity > v_units then
    raise exception 'Jumlah jual (%) melebihi unit yang dimiliki (%)', p_quantity, v_units;
  end if;
  v_wa := v_cost / v_units;
  v_cost_sold := round(p_quantity * v_wa, 2);
  v_proceeds := round(p_quantity * p_price, 2) - coalesce(p_fee, 0);
  v_realized := v_proceeds - v_cost_sold;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
  values (v_ins.household_id, p_account_id, p_date, 'investment_sell', v_proceeds,
          'Jual ' || v_ins.name, 'investment', v_ins.id, auth.uid())
  returning id into v_tx;
  insert into public.investment_transactions
    (household_id, instrument_id, action, date, quantity, price, fee, realized_pl,
     transaction_id, created_by)
  values (v_ins.household_id, v_ins.id, 'sell', p_date, p_quantity, p_price,
          coalesce(p_fee, 0), v_realized, v_tx, auth.uid())
  returning id into v_itx;
  -- Kurangi sisa unit SEMUA lot secara PROPORSIONAL (fraksi yang sama),
  -- sehingga cost basis tersisa = cost basis awal - cost_sold PERSIS
  -- dan rata-rata tertimbang tidak pernah bergeser antar penjualan.
  -- (Pengurangan FIFO akan membuat sisa cost basis versi lot menyimpang
  -- dari weighted average — karena itu tidak dipakai.)
  update public.investment_lots
  set quantity_remaining = quantity_remaining * (1 - p_quantity / v_units)
  where instrument_id = v_ins.id and quantity_remaining > 0;
  return jsonb_build_object('investment_transaction_id', v_itx,
    'realized_pl', v_realized, 'proceeds', v_proceeds, 'cost_sold', v_cost_sold);
end $$;

create or replace function public.record_investment_income(
  p_instrument_id uuid, p_type text, p_date date, p_amount numeric, p_account_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_ins public.investment_instruments%rowtype; v_tx uuid; v_id uuid;
begin
  select * into v_ins from public.investment_instruments where id = p_instrument_id;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;
  if p_amount <= 0 then raise exception 'Nominal harus positif'; end if;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
  values (v_ins.household_id, p_account_id, p_date, 'investment_income', round(p_amount, 2),
          'Pendapatan investasi ' || v_ins.name, 'investment', v_ins.id, auth.uid())
  returning id into v_tx;
  insert into public.investment_income
    (household_id, instrument_id, type, date, amount, transaction_id, created_by)
  values (v_ins.household_id, v_ins.id, p_type, p_date, round(p_amount, 2), v_tx, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.set_market_price(
  p_instrument_id uuid, p_price numeric, p_status text default 'manual',
  p_source text default 'Input manual')
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_ins public.investment_instruments%rowtype; v_id uuid;
begin
  select * into v_ins from public.investment_instruments where id = p_instrument_id;
  if not found then raise exception 'Instrumen tidak ditemukan'; end if;
  if p_status not in ('live','delayed','last_available','manual') then
    raise exception 'Status harga tidak valid';
  end if;
  insert into public.market_prices
    (household_id, instrument_id, price, status, source)
  values (v_ins.household_id, v_ins.id, p_price, p_status,
          coalesce(nullif(trim(p_source), ''), 'Input manual'))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Utang & tujuan
-- ---------------------------------------------------------------------
create or replace function public.pay_debt(
  p_debt_id uuid, p_date date, p_principal numeric, p_interest numeric,
  p_account_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_debt public.debts%rowtype; v_outstanding numeric; v_tx uuid; v_id uuid;
begin
  select * into v_debt from public.debts where id = p_debt_id for update;
  if not found then raise exception 'Utang tidak ditemukan'; end if;
  if v_debt.status <> 'active' then raise exception 'Utang sudah lunas'; end if;
  if coalesce(p_principal, 0) < 0 or coalesce(p_interest, 0) < 0
     or coalesce(p_principal, 0) + coalesce(p_interest, 0) <= 0 then
    raise exception 'Nominal pembayaran tidak valid';
  end if;
  select v_debt.initial_amount - coalesce(sum(principal_amount), 0)
  into v_outstanding from public.debt_payments where debt_id = v_debt.id;
  if coalesce(p_principal, 0) > v_outstanding then
    raise exception 'Pokok (%) melebihi sisa utang (%)', p_principal, v_outstanding;
  end if;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
  values (v_debt.household_id, p_account_id, p_date, 'debt_payment',
          -(round(coalesce(p_principal, 0), 2) + round(coalesce(p_interest, 0), 2)),
          'Cicilan ' || v_debt.creditor, 'debt', v_debt.id, auth.uid())
  returning id into v_tx;
  insert into public.debt_payments
    (household_id, debt_id, date, principal_amount, interest_amount, transaction_id, created_by)
  values (v_debt.household_id, v_debt.id, p_date, round(coalesce(p_principal, 0), 2),
          round(coalesce(p_interest, 0), 2), v_tx, auth.uid())
  returning id into v_id;
  if v_outstanding - coalesce(p_principal, 0) = 0 then
    update public.debts set status = 'paid_off', updated_at = now() where id = v_debt.id;
  end if;
  return v_id;
end $$;

create or replace function public.contribute_goal(
  p_goal_id uuid, p_from_account uuid, p_amount numeric, p_date date)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_goal public.financial_goals%rowtype; v_transfer uuid;
begin
  select * into v_goal from public.financial_goals where id = p_goal_id;
  if not found then raise exception 'Tujuan tidak ditemukan'; end if;
  if v_goal.account_id is null then
    raise exception 'Tentukan dulu rekening penampung tujuan ini';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Nominal kontribusi harus positif'; end if;
  insert into public.transfers
    (household_id, from_account_id, to_account_id, amount, date, purpose, created_by)
  values (v_goal.household_id, p_from_account, v_goal.account_id, round(p_amount, 2),
          p_date, 'goal', auth.uid())
  returning id into v_transfer;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, transfer_id, created_by)
  values
    (v_goal.household_id, p_from_account, p_date, 'transfer', -round(p_amount, 2),
     'Kontribusi tujuan: ' || v_goal.name, 'goal', v_goal.id, v_transfer, auth.uid()),
    (v_goal.household_id, v_goal.account_id, p_date, 'goal_in', round(p_amount, 2),
     'Kontribusi tujuan: ' || v_goal.name, 'goal', v_goal.id, v_transfer, auth.uid());
  return v_transfer;
end $$;

-- ---------------------------------------------------------------------
-- Notifikasi (dibangkitkan on-demand, dedupe per kunci)
-- ---------------------------------------------------------------------
create or replace function public.refresh_notifications(p_household uuid)
returns int language plpgsql security invoker set search_path = public as $$
declare v_count int := 0; v_period text := to_char(current_date, 'YYYY-MM'); r record;
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  -- Anggaran mendekati/melebihi batas (periode berjalan).
  for r in
    select * from public.v_budget_usage
    where household_id = p_household and period = v_period and allocated > 0
      and spent / allocated >= 0.8
  loop
    insert into public.notifications (household_id, type, title, body, dedupe_key)
    values (p_household, 'budget',
      case when r.spent >= r.allocated
        then 'Anggaran terlampaui: ' || r.category_name
        else 'Anggaran mendekati batas: ' || r.category_name end,
      'Terpakai ' || round(r.spent / r.allocated * 100) || '% dari alokasi periode ' || v_period || '.',
      'budget:' || v_period || ':' || r.category_id)
    on conflict (household_id, dedupe_key) do nothing;
    v_count := v_count + 1;
  end loop;
  -- Cicilan jatuh tempo <= 7 hari.
  for r in
    select * from public.debt_overview
    where household_id = p_household and status = 'active' and due_day is not null
      and (
        (make_date(extract(year from current_date)::int, extract(month from current_date)::int,
                   least(due_day, extract(day from (date_trunc('month', current_date)
                     + interval '1 month - 1 day'))::int)) - current_date) between 0 and 7
      )
  loop
    insert into public.notifications (household_id, type, title, body, dedupe_key)
    values (p_household, 'debt', 'Cicilan mendekati jatuh tempo: ' || r.creditor,
      'Jatuh tempo tanggal ' || r.due_day || ' setiap bulan. Sisa utang saat ini tercatat di modul Utang.',
      'debt:' || r.id || ':' || v_period)
    on conflict (household_id, dedupe_key) do nothing;
    v_count := v_count + 1;
  end loop;
  -- Dana darurat di bawah target.
  for r in
    select * from public.emergency_fund_status
    where household_id = p_household and target_amount > 0 and balance < target_amount
  loop
    insert into public.notifications (household_id, type, title, body, dedupe_key)
    values (p_household, 'emergency', 'Dana darurat di bawah target',
      'Progress dana darurat ' || r.progress_pct || '% dari target.',
      'ef:below:' || v_period)
    on conflict (household_id, dedupe_key) do nothing;
    v_count := v_count + 1;
  end loop;
  -- Harga investasi basi / belum ada.
  for r in
    select * from public.portfolio_positions
    where household_id = p_household and units > 0
      and (latest_price is null or price_at < now() - interval '7 days')
  loop
    insert into public.notifications (household_id, type, title, body, dedupe_key)
    values (p_household, 'investment', 'Harga belum mutakhir: ' || r.name,
      case when r.latest_price is null
        then 'Belum ada harga tercatat; valuasi memakai cost basis.'
        else 'Harga terakhir lebih dari 7 hari; perbarui harga agar valuasi akurat.' end,
      'price:' || r.instrument_id || ':' || to_char(current_date, 'IYYY-IW'))
    on conflict (household_id, dedupe_key) do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
