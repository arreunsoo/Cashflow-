-- =====================================================================
-- Cashflow — Family Finance Management System
-- Migrasi 0001 — Skema inti, RLS, dan audit log.
--
-- Prinsip (dari PRD):
--  * Semua tabel finansial memiliki household_id; akses hanya untuk
--    anggota household (RLS, bukan sekadar filter di frontend).
--  * Uang selalu NUMERIC(19,2) — tidak pernah float. Unit investasi
--    NUMERIC(20,6), harga NUMERIC(20,4).
--  * Pembulatan: round() PostgreSQL untuk NUMERIC = half away from
--    zero (setara half-up untuk nilai positif) ke 2 desimal.
--  * Aplikasi mulai KOSONG: tidak ada data finansial contoh. Yang
--    dibuat otomatis saat household dibuat hanyalah KONFIGURASI
--    default PRD (7 pos anggaran + baris dana darurat), bukan data.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Household & pengguna
-- ---------------------------------------------------------------------
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.users (
  id uuid primary key,
  email text,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('suami','istri','anggota')),
  display_name text,
  joined_at timestamptz not null default now(),
  unique (household_id, user_id)
);

create table if not exists public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  code text not null unique,
  email text,
  created_by uuid not null,
  used_by uuid,
  used_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

-- Profil publik.users otomatis dari auth.users.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keanggotaan: satu-satunya sumber kebenaran akses.
create or replace function public.is_household_member(p_household uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members
    where household_id = p_household and user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------
-- Master & konfigurasi anggaran
-- ---------------------------------------------------------------------
create table if not exists public.income_sources (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  recipient text not null default 'bersama' check (recipient in ('suami','istri','bersama')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.budget_periods (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  created_at timestamptz not null default now(),
  unique (household_id, period)
);

create table if not exists public.budget_categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  parent_id uuid references public.budget_categories(id) on delete set null,
  name text not null,
  icon text,
  color text,
  percentage numeric(5,2) not null default 0 check (percentage >= 0 and percentage <= 100),
  priority int not null default 0,
  spending_limit numeric(19,2),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Rekening & ledger
-- ---------------------------------------------------------------------
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  type text not null check (type in ('personal','joint','emergency','investment','cash','ewallet','other')),
  owner text not null default 'bersama' check (owner in ('suami','istri','bersama')),
  bank text,
  opening_balance numeric(19,2) not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ledger utama. amount BERTANDA: positif = saldo rekening bertambah,
-- negatif = saldo berkurang. Transfer selalu dua baris berpasangan
-- (transfer_id sama) sehingga tidak pernah terhitung income/expense.
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete restrict,
  date date not null,
  type text not null check (type in (
    'income','expense','transfer','investment_buy','investment_sell',
    'investment_income','debt_payment','emergency_in','emergency_out',
    'goal_in','adjustment')),
  amount numeric(19,2) not null,
  category_id uuid references public.budget_categories(id) on delete set null,
  actor text check (actor in ('suami','istri','bersama')),
  note text,
  ref_type text,
  ref_id uuid,
  transfer_id uuid,
  status text not null default 'active' check (status in ('active','voided')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_tx_household_date on public.transactions(household_id, date);
create index if not exists idx_tx_account on public.transactions(account_id, status);
create index if not exists idx_tx_category on public.transactions(category_id, status);

create table if not exists public.transfers (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  from_account_id uuid not null references public.accounts(id) on delete restrict,
  to_account_id uuid not null references public.accounts(id) on delete restrict,
  amount numeric(19,2) not null check (amount > 0),
  date date not null,
  note text,
  purpose text not null default 'internal' check (purpose in ('internal','emergency','goal')),
  created_by uuid,
  created_at timestamptz not null default now(),
  check (from_account_id <> to_account_id)
);

-- ---------------------------------------------------------------------
-- Pendapatan & alokasi
-- ---------------------------------------------------------------------
create table if not exists public.incomes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  date date not null,
  source_name text not null,
  income_source_id uuid references public.income_sources(id) on delete set null,
  recipient text not null check (recipient in ('suami','istri','bersama')),
  amount numeric(19,2) not null check (amount > 0),
  account_id uuid not null references public.accounts(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft','confirmed','corrected','voided')),
  transaction_id uuid references public.transactions(id) on delete set null,
  note text,
  idempotency_key text unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.budget_allocations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  period_id uuid not null references public.budget_periods(id) on delete cascade,
  category_id uuid not null references public.budget_categories(id) on delete restrict,
  income_id uuid not null references public.incomes(id) on delete cascade,
  percentage numeric(5,2) not null,
  amount numeric(19,2) not null,
  status text not null default 'allocated' check (status in ('allocated','reversed')),
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Dana darurat
-- ---------------------------------------------------------------------
create table if not exists public.emergency_funds (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null unique references public.households(id) on delete cascade,
  monthly_mandatory_expenses numeric(19,2) not null default 0 check (monthly_mandatory_expenses >= 0),
  multiplier numeric(5,2) not null default 6 check (multiplier > 0),
  target_amount numeric(19,2) generated always as (monthly_mandatory_expenses * multiplier) stored,
  account_id uuid references public.accounts(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.emergency_fund_transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  fund_id uuid not null references public.emergency_funds(id) on delete cascade,
  type text not null check (type in ('deposit','withdrawal')),
  amount numeric(19,2) not null check (amount > 0),
  reason text,
  date date not null,
  transfer_id uuid references public.transfers(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (type = 'deposit' or (reason is not null and length(trim(reason)) > 0))
);

-- ---------------------------------------------------------------------
-- Investasi
-- ---------------------------------------------------------------------
create table if not exists public.investment_instruments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  code text,
  asset_type text not null check (asset_type in ('saham','reksadana','emas','sbn','obligasi','lainnya')),
  owner text not null default 'bersama' check (owner in ('suami','istri','bersama')),
  platform text,
  unit_label text not null default 'unit',
  nominal_value numeric(19,2),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.investment_transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  instrument_id uuid not null references public.investment_instruments(id) on delete restrict,
  action text not null check (action in ('buy','sell','fee','correction')),
  date date not null,
  quantity numeric(20,6) not null check (quantity > 0),
  price numeric(20,4) not null check (price >= 0),
  fee numeric(19,2) not null default 0 check (fee >= 0),
  realized_pl numeric(19,2),
  transaction_id uuid references public.transactions(id) on delete set null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- Lot per pembelian. Metode cost basis: WEIGHTED AVERAGE (lihat README).
-- Lot dipakai untuk melacak sisa unit per pembelian; harga pokok yang
-- dipakai saat menjual adalah rata-rata tertimbang seluruh sisa lot.
create table if not exists public.investment_lots (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  instrument_id uuid not null references public.investment_instruments(id) on delete restrict,
  buy_transaction_id uuid references public.investment_transactions(id) on delete set null,
  quantity_initial numeric(20,6) not null check (quantity_initial > 0),
  quantity_remaining numeric(20,6) not null check (quantity_remaining >= 0),
  cost_per_unit numeric(20,4) not null check (cost_per_unit >= 0),
  acquired_date date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.market_prices (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  instrument_id uuid not null references public.investment_instruments(id) on delete cascade,
  price numeric(20,4) not null check (price >= 0),
  status text not null check (status in ('live','delayed','last_available','manual')),
  source text not null,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists idx_prices_instrument_time
  on public.market_prices(instrument_id, captured_at desc);

create table if not exists public.investment_income (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  instrument_id uuid not null references public.investment_instruments(id) on delete restrict,
  type text not null check (type in ('dividend','coupon','distribution','interest')),
  date date not null,
  amount numeric(19,2) not null check (amount > 0),
  transaction_id uuid references public.transactions(id) on delete set null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Utang & tujuan
-- ---------------------------------------------------------------------
create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  creditor text not null,
  debt_type text not null check (debt_type in ('kpr','kendaraan','bank','pribadi','kartu_kredit','paylater','lainnya')),
  initial_amount numeric(19,2) not null check (initial_amount > 0),
  interest_rate numeric(6,3) not null default 0 check (interest_rate >= 0),
  tenor_months int,
  monthly_payment numeric(19,2),
  due_day int check (due_day between 1 and 31),
  start_date date,
  payment_account_id uuid references public.accounts(id) on delete set null,
  status text not null default 'active' check (status in ('active','paid_off')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  debt_id uuid not null references public.debts(id) on delete restrict,
  date date not null,
  principal_amount numeric(19,2) not null default 0 check (principal_amount >= 0),
  interest_amount numeric(19,2) not null default 0 check (interest_amount >= 0),
  transaction_id uuid references public.transactions(id) on delete set null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (principal_amount + interest_amount > 0)
);

create table if not exists public.financial_goals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  target_amount numeric(19,2) not null check (target_amount > 0),
  target_date date,
  priority int not null default 0,
  source_category_id uuid references public.budget_categories(id) on delete set null,
  account_id uuid references public.accounts(id) on delete set null,
  status text not null default 'active' check (status in ('active','achieved','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Berulang, notifikasi, audit
-- ---------------------------------------------------------------------
create table if not exists public.recurring_transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('income','expense')),
  name text not null,
  amount numeric(19,2) not null check (amount > 0),
  category_id uuid references public.budget_categories(id) on delete set null,
  account_id uuid references public.accounts(id) on delete set null,
  person text check (person in ('suami','istri','bersama')),
  frequency text not null default 'monthly' check (frequency in ('weekly','monthly','yearly')),
  next_date date not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  type text not null check (type in ('budget','debt','emergency','investment','income','system')),
  title text not null,
  body text,
  dedupe_key text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  unique (household_id, dedupe_key)
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid,
  user_id uuid,
  table_name text not null,
  record_id uuid,
  action text not null check (action in ('insert','update','delete')),
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_household_time on public.audit_logs(household_id, created_at desc);

-- Trigger audit generik: setiap perubahan tabel finansial tercatat.
create or replace function public.audit_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_household uuid;
  v_id uuid;
begin
  if tg_op = 'DELETE' then
    v_household := (old.household_id);
    v_id := old.id;
    insert into public.audit_logs (household_id, user_id, table_name, record_id, action, old_data)
    values (v_household, auth.uid(), tg_table_name, v_id, 'delete', to_jsonb(old));
    return old;
  elsif tg_op = 'UPDATE' then
    v_household := (new.household_id);
    v_id := new.id;
    insert into public.audit_logs (household_id, user_id, table_name, record_id, action, old_data, new_data)
    values (v_household, auth.uid(), tg_table_name, v_id, 'update', to_jsonb(old), to_jsonb(new));
    return new;
  else
    v_household := (new.household_id);
    v_id := new.id;
    insert into public.audit_logs (household_id, user_id, table_name, record_id, action, new_data)
    values (v_household, auth.uid(), tg_table_name, v_id, 'insert', to_jsonb(new));
    return new;
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'incomes','transactions','accounts','budget_categories','budget_allocations',
    'debts','debt_payments','investment_instruments','investment_transactions',
    'emergency_fund_transactions','financial_goals','transfers'
  ] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format(
      'create trigger audit_%s after insert or update or delete on public.%I
       for each row execute function public.audit_change()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- RLS: aktif untuk semua tabel. Policy standar: anggota household.
-- household_members & households ditulis lewat RPC SECURITY DEFINER
-- (create_household / join_household_by_code di migrasi 0002).
-- ---------------------------------------------------------------------
alter table public.households enable row level security;
alter table public.users enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;
alter table public.income_sources enable row level security;
alter table public.budget_periods enable row level security;
alter table public.budget_categories enable row level security;
alter table public.budget_allocations enable row level security;
alter table public.accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.transfers enable row level security;
alter table public.incomes enable row level security;
alter table public.emergency_funds enable row level security;
alter table public.emergency_fund_transactions enable row level security;
alter table public.investment_instruments enable row level security;
alter table public.investment_transactions enable row level security;
alter table public.investment_lots enable row level security;
alter table public.market_prices enable row level security;
alter table public.investment_income enable row level security;
alter table public.debts enable row level security;
alter table public.debt_payments enable row level security;
alter table public.financial_goals enable row level security;
alter table public.recurring_transactions enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

create policy households_select on public.households
  for select to authenticated using (public.is_household_member(id));
create policy members_select on public.household_members
  for select to authenticated using (public.is_household_member(household_id));
create policy users_select on public.users
  for select to authenticated using (
    id = auth.uid() or exists (
      select 1 from public.household_members mine
      join public.household_members theirs on theirs.household_id = mine.household_id
      where mine.user_id = auth.uid() and theirs.user_id = public.users.id
    ));
create policy users_update_self on public.users
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy invites_select on public.household_invites
  for select to authenticated using (public.is_household_member(household_id));

do $$
declare t text;
begin
  foreach t in array array[
    'income_sources','budget_periods','budget_categories','budget_allocations',
    'accounts','transactions','transfers','incomes','emergency_funds',
    'emergency_fund_transactions','investment_instruments','investment_transactions',
    'investment_lots','market_prices','investment_income','debts','debt_payments',
    'financial_goals','recurring_transactions','notifications'
  ] loop
    execute format(
      'create policy member_all on public.%I for all to authenticated
       using (public.is_household_member(household_id))
       with check (public.is_household_member(household_id))', t);
  end loop;
end $$;

-- Audit log hanya dibaca anggota; penulisan hanya via trigger definer.
create policy audit_select on public.audit_logs
  for select to authenticated using (public.is_household_member(household_id));
