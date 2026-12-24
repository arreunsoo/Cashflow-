-- =====================================================================
-- Cashflow — 0010: Fitur hasil perbandingan SAVVR (disetujui owner
-- 2026-12-08): (1) Piutang, (2) Split bill, (8) Kripto & valas,
-- (9) Reaksi pasangan, (6/7/10) fondasi data skor/jatah/gamifikasi.
--
-- Prinsip yang sama dengan migrasi sebelumnya:
--  * Semua tabel finansial ber-household_id + RLS anggota household.
--  * Uang NUMERIC(19,2) via Decimal di aplikasi; operasi saldo lewat
--    RPC atomik (security invoker — RLS tetap berlaku).
--  * Piutang TANPA dobel hitung: saat meminjamkan, uang keluar dari
--    rekening (ledger) dan piutang tampil sebagai ASET terpisah di
--    net worth; saat dibayar kembali, kebalikannya. Net worth tidak
--    berubah pada kedua momen itu — hanya komposisinya.
--  * Harga kripto/valas tetap MANUAL berlabel lewat adapter market
--    data yang ada — migrasi ini TIDAK mengaktifkan provider live.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Ledger: jenis transaksi baru untuk piutang & penyelesaian patungan.
-- ---------------------------------------------------------------------
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in (
    'income','expense','transfer','investment_buy','investment_sell',
    'investment_income','debt_payment','emergency_in','emergency_out',
    'goal_in','adjustment','receivable_out','receivable_in',
    'split_settlement'));

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('budget','debt','emergency','investment','income','system','receivable'));

-- ---------------------------------------------------------------------
-- (8) Rekening valas: mata uang + kurs MANUAL berlabel.
-- Saldo rekening selalu dalam mata uang rekeningnya; balance_idr
-- adalah nilai konversi (saldo x kurs) untuk agregasi kekayaan.
-- Kurs TIDAK PERNAH mengubah saldo mata uang — hanya nilai IDR-nya.
-- ---------------------------------------------------------------------
alter table public.accounts
  add column if not exists currency text not null default 'IDR';
alter table public.accounts
  add column if not exists fx_rate numeric(19,6) not null default 1;
alter table public.accounts drop constraint if exists accounts_fx_rate_positive;
alter table public.accounts
  add constraint accounts_fx_rate_positive check (fx_rate > 0);

-- Kolom dicantumkan eksplisit mengikuti urutan view lama (CREATE OR
-- REPLACE tidak mengizinkan kolom lama bergeser); kolom baru di akhir.
create or replace view public.account_balances with (security_invoker = true) as
select a.id, a.household_id, a.name, a.type, a.owner, a.bank,
  a.opening_balance, a.is_active, a.created_at, a.updated_at,
  a.opening_balance + coalesce(sum(t.amount) filter (where t.status = 'active'), 0) as balance,
  a.currency, a.fx_rate,
  (a.opening_balance + coalesce(sum(t.amount) filter (where t.status = 'active'), 0))
    * a.fx_rate as balance_idr
from public.accounts a
left join public.transactions t on t.account_id = a.id
group by a.id;

-- ---------------------------------------------------------------------
-- (8) Instrumen kripto: unit desimal penuh sudah didukung
-- NUMERIC(20,6); cukup tambahkan jenis asetnya.
-- ---------------------------------------------------------------------
alter table public.investment_instruments
  drop constraint if exists investment_instruments_asset_type_check;
alter table public.investment_instruments
  add constraint investment_instruments_asset_type_check
  check (asset_type in ('saham','reksadana','emas','sbn','obligasi','kripto','lainnya'));

-- ---------------------------------------------------------------------
-- (1) PIUTANG — uang yang dipinjamkan ke orang lain (talangan).
-- ---------------------------------------------------------------------
create table if not exists public.receivables (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  borrower_name text not null,
  amount numeric(19,2) not null check (amount > 0),
  date date not null,
  due_date date,
  from_account_id uuid not null references public.accounts(id) on delete restrict,
  note text,
  status text not null default 'active' check (status in ('active','paid_off')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.receivable_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  receivable_id uuid not null references public.receivables(id) on delete restrict,
  date date not null,
  amount numeric(19,2) not null check (amount > 0),
  transaction_id uuid references public.transactions(id) on delete set null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_receivables_household
  on public.receivables(household_id, status);
create index if not exists idx_receivable_payments_recv
  on public.receivable_payments(receivable_id);

create or replace view public.receivable_overview with (security_invoker = true) as
select r.id, r.household_id, r.borrower_name, r.amount, r.date, r.due_date,
  r.from_account_id, r.note, r.status, r.created_by, r.created_at, r.updated_at,
  coalesce(p.received, 0) as received,
  r.amount - coalesce(p.received, 0) as outstanding
from public.receivables r
left join (
  select receivable_id, sum(amount) as received
  from public.receivable_payments group by receivable_id
) p on p.receivable_id = r.id;

-- Pinjamkan uang: piutang dibuat + uang keluar dari rekening (ledger).
create or replace function public.lend_money(
  p_borrower text, p_amount numeric, p_date date, p_due_date date,
  p_from_account uuid, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare v_acc public.accounts%rowtype; v_id uuid; v_tx uuid;
begin
  if p_borrower is null or length(trim(p_borrower)) = 0 then
    raise exception 'Nama peminjam wajib diisi';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal piutang harus positif';
  end if;
  select * into v_acc from public.accounts where id = p_from_account;
  if not found then raise exception 'Rekening asal tidak ditemukan'; end if;
  insert into public.receivables
    (household_id, borrower_name, amount, date, due_date, from_account_id, note, created_by)
  values (v_acc.household_id, trim(p_borrower), round(p_amount, 2), p_date,
          p_due_date, p_from_account, p_note, auth.uid())
  returning id into v_id;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
  values (v_acc.household_id, p_from_account, p_date, 'receivable_out',
          -round(p_amount, 2),
          'Talangan ke ' || trim(p_borrower), 'receivable', v_id, auth.uid())
  returning id into v_tx;
  return v_id;
end $$;

-- Terima pembayaran piutang (sebagian/lunas): uang masuk ke rekening.
create or replace function public.receive_receivable_payment(
  p_receivable_id uuid, p_date date, p_amount numeric,
  p_to_account uuid, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_r public.receivables%rowtype; v_outstanding numeric; v_tx uuid; v_id uuid;
begin
  select * into v_r from public.receivables where id = p_receivable_id for update;
  if not found then raise exception 'Piutang tidak ditemukan'; end if;
  if v_r.status <> 'active' then raise exception 'Piutang sudah lunas'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pembayaran harus positif';
  end if;
  select v_r.amount - coalesce(sum(amount), 0)
  into v_outstanding from public.receivable_payments
  where receivable_id = v_r.id;
  if p_amount > v_outstanding then
    raise exception 'Pembayaran (%) melebihi sisa piutang (%)', p_amount, v_outstanding;
  end if;
  insert into public.transactions
    (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
  values (v_r.household_id, p_to_account, p_date, 'receivable_in',
          round(p_amount, 2),
          'Pembayaran piutang dari ' || v_r.borrower_name,
          'receivable', v_r.id, auth.uid())
  returning id into v_tx;
  insert into public.receivable_payments
    (household_id, receivable_id, date, amount, transaction_id, note, created_by)
  values (v_r.household_id, v_r.id, p_date, round(p_amount, 2), v_tx,
          p_note, auth.uid())
  returning id into v_id;
  if v_outstanding - round(p_amount, 2) = 0 then
    update public.receivables
    set status = 'paid_off', updated_at = now() where id = v_r.id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- (2) SPLIT BILL / patungan.
-- Tagihan dibuat UI lewat insert langsung (RLS); bagian per peserta
-- disimpan FINAL per item (item_id) — pajak & service charge yang
-- didistribusikan proporsional disimpan sebagai bagian item_id NULL.
-- Penyelesaian (peserta membayar ke penagih/pembayar awal) lewat RPC
-- agar baris ledger-nya atomik.
-- ---------------------------------------------------------------------
create table if not exists public.split_bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  date date not null,
  payer_participant_id uuid,
  payer_person text check (payer_person in ('suami','istri','bersama')),
  tax_pct numeric(5,2) not null default 0 check (tax_pct >= 0 and tax_pct <= 100),
  service_pct numeric(5,2) not null default 0 check (service_pct >= 0 and service_pct <= 100),
  note text,
  status text not null default 'open' check (status in ('open','settled')),
  expense_transaction_id uuid references public.transactions(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.split_bill_participants (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null references public.split_bills(id) on delete cascade,
  name text not null,
  person text check (person in ('suami','istri','bersama')),
  created_at timestamptz not null default now()
);

create table if not exists public.split_bill_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null references public.split_bills(id) on delete cascade,
  name text not null,
  amount numeric(19,2) not null check (amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.split_bill_shares (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null references public.split_bills(id) on delete cascade,
  item_id uuid references public.split_bill_items(id) on delete cascade,
  participant_id uuid not null references public.split_bill_participants(id) on delete cascade,
  amount numeric(19,2) not null check (amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.split_bill_settlements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null references public.split_bills(id) on delete cascade,
  participant_id uuid not null references public.split_bill_participants(id) on delete cascade,
  date date not null,
  amount numeric(19,2) not null check (amount > 0),
  transaction_id uuid references public.transactions(id) on delete set null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_split_bills_household
  on public.split_bills(household_id, date);
create index if not exists idx_split_shares_bill
  on public.split_bill_shares(bill_id, participant_id);
create index if not exists idx_split_settlements_bill
  on public.split_bill_settlements(bill_id, participant_id);

alter table public.split_bills
  drop constraint if exists split_bills_payer_participant_fk;
alter table public.split_bills
  add constraint split_bills_payer_participant_fk
  foreign key (payer_participant_id)
  references public.split_bill_participants(id) on delete set null;

-- Peserta membayar bagiannya ke pembayar awal. Bila rekening tujuan
-- diisi, uang masuk sebagai ledger 'split_settlement' (bukan income).
create or replace function public.settle_split_share(
  p_bill_id uuid, p_participant_id uuid, p_date date, p_amount numeric,
  p_to_account uuid default null, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_bill public.split_bills%rowtype;
  v_owed numeric; v_paid numeric; v_tx uuid; v_id uuid; v_open int;
begin
  select * into v_bill from public.split_bills where id = p_bill_id for update;
  if not found then raise exception 'Tagihan patungan tidak ditemukan'; end if;
  if v_bill.payer_participant_id is not null
     and p_participant_id = v_bill.payer_participant_id then
    raise exception 'Pembayar awal tidak perlu membayar bagiannya sendiri';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal penyelesaian harus positif';
  end if;
  select coalesce(sum(amount), 0) into v_owed from public.split_bill_shares
  where bill_id = p_bill_id and participant_id = p_participant_id;
  select coalesce(sum(amount), 0) into v_paid from public.split_bill_settlements
  where bill_id = p_bill_id and participant_id = p_participant_id;
  if round(p_amount, 2) > v_owed - v_paid then
    raise exception 'Penyelesaian (%) melebihi sisa bagian peserta (%)',
      p_amount, v_owed - v_paid;
  end if;
  if p_to_account is not null then
    insert into public.transactions
      (household_id, account_id, date, type, amount, note, ref_type, ref_id, created_by)
    values (v_bill.household_id, p_to_account, p_date, 'split_settlement',
            round(p_amount, 2),
            'Penyelesaian patungan: ' || v_bill.title,
            'split_bill', v_bill.id, auth.uid())
    returning id into v_tx;
  end if;
  insert into public.split_bill_settlements
    (household_id, bill_id, participant_id, date, amount, transaction_id, note, created_by)
  values (v_bill.household_id, p_bill_id, p_participant_id, p_date,
          round(p_amount, 2), v_tx, p_note, auth.uid())
  returning id into v_id;
  -- Semua peserta non-pembayar lunas -> tagihan selesai.
  select count(*) into v_open
  from public.split_bill_participants pt
  where pt.bill_id = p_bill_id
    and (v_bill.payer_participant_id is null or pt.id <> v_bill.payer_participant_id)
    and (
      select coalesce(sum(s.amount), 0) from public.split_bill_shares s
      where s.bill_id = p_bill_id and s.participant_id = pt.id
    ) > (
      select coalesce(sum(st.amount), 0) from public.split_bill_settlements st
      where st.bill_id = p_bill_id and st.participant_id = pt.id
    );
  if v_open = 0 then
    update public.split_bills
    set status = 'settled', updated_at = now() where id = p_bill_id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- (9) Reaksi apresiasi pasangan pada entri (transaksi ledger).
-- ---------------------------------------------------------------------
create table if not exists public.entry_reactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  ref_type text not null default 'transaction',
  ref_id uuid not null,
  user_id uuid not null,
  emoji text not null default '❤️',
  created_at timestamptz not null default now(),
  unique (household_id, ref_id, user_id, emoji)
);
create index if not exists idx_reactions_ref
  on public.entry_reactions(household_id, ref_id);

-- ---------------------------------------------------------------------
-- (6/7) Pengaturan household: tanggal gajian untuk jatah aman harian.
-- (10) Preferensi per pengguna: sembunyikan saldo (persisten).
-- ---------------------------------------------------------------------
create table if not exists public.household_settings (
  household_id uuid primary key references public.households(id) on delete cascade,
  payday_day int check (payday_day between 1 and 31),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_preferences (
  user_id uuid primary key,
  hide_balances boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Net worth: + piutang sebagai aset; rekening dihitung dalam IDR.
-- Komposisi berubah, total konsisten: meminjamkan/menerima pembayaran
-- piutang TIDAK mengubah net worth (uang berpindah bentuk saja).
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Notifikasi: tambahkan piutang mendekati jatuh tempo (isi fungsi
-- sama dengan 0002 + satu loop piutang di akhir).
-- ---------------------------------------------------------------------
create or replace function public.refresh_notifications(p_household uuid)
returns int language plpgsql security invoker set search_path = public as $$
declare v_count int := 0; v_period text := to_char(current_date, 'YYYY-MM'); r record;
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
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
  -- Piutang mendekati/lewat jatuh tempo (baru di 0010).
  for r in
    select * from public.receivable_overview
    where household_id = p_household and status = 'active'
      and due_date is not null and due_date - current_date <= 7
  loop
    insert into public.notifications (household_id, type, title, body, dedupe_key)
    values (p_household, 'receivable',
      'Piutang mendekati jatuh tempo: ' || r.borrower_name,
      'Sisa piutang ' || r.outstanding || ' — jatuh tempo ' ||
        to_char(r.due_date, 'DD Mon YYYY') || '.',
      'receivable:' || r.id || ':' || to_char(r.due_date, 'YYYY-MM-DD'))
    on conflict (household_id, dedupe_key) do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------------
-- RLS untuk tabel baru + audit untuk tabel finansial baru.
-- ---------------------------------------------------------------------
alter table public.receivables enable row level security;
alter table public.receivable_payments enable row level security;
alter table public.split_bills enable row level security;
alter table public.split_bill_participants enable row level security;
alter table public.split_bill_items enable row level security;
alter table public.split_bill_shares enable row level security;
alter table public.split_bill_settlements enable row level security;
alter table public.entry_reactions enable row level security;
alter table public.household_settings enable row level security;
alter table public.user_preferences enable row level security;

do $$
declare t text;
begin
  foreach t in array array[
    'receivables','receivable_payments','split_bills','split_bill_participants',
    'split_bill_items','split_bill_shares','split_bill_settlements',
    'entry_reactions','household_settings'
  ] loop
    execute format('drop policy if exists member_all on public.%I', t);
    execute format(
      'create policy member_all on public.%I for all to authenticated
       using (public.is_household_member(household_id))
       with check (public.is_household_member(household_id))', t);
  end loop;
end $$;

-- Preferensi hanya untuk pemilik barisnya sendiri.
drop policy if exists prefs_own on public.user_preferences;
create policy prefs_own on public.user_preferences
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

do $$
declare t text;
begin
  -- household_settings tidak diaudit lewat trigger generik: PK-nya
  -- household_id (tanpa kolom id) yang dirujuk audit_change().
  foreach t in array array[
    'receivables','receivable_payments','split_bills','split_bill_items',
    'split_bill_participants','split_bill_shares','split_bill_settlements'
  ] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format(
      'create trigger audit_%s after insert or update or delete on public.%I
       for each row execute function public.audit_change()', t, t);
  end loop;
end $$;

-- GRANT eksplisit untuk objek baru (pola 0003; default privileges
-- seharusnya sudah mencakup, ini penjaga ganda untuk production).
grant all on public.receivables, public.receivable_payments,
  public.split_bills, public.split_bill_participants, public.split_bill_items,
  public.split_bill_shares, public.split_bill_settlements,
  public.entry_reactions, public.household_settings, public.user_preferences
  to anon, authenticated, service_role;
grant execute on function public.lend_money(text, numeric, date, date, uuid, text),
  public.receive_receivable_payment(uuid, date, numeric, uuid, text),
  public.settle_split_share(uuid, uuid, date, numeric, uuid, text)
  to anon, authenticated, service_role;
