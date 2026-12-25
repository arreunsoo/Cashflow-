-- =====================================================================
-- 0017 — Fitur hasil riset (perintah owner Ava 2026-12-25, versi link)
-- Jalankan SETELAH 0016_sinkronisasi_antarmodul.sql.
--
-- 1) Privasi per dompet untuk pasangan: semua / saldo / sembunyi,
--    ditegakkan RLS pada accounts, transactions, incomes, transfers,
--    recurring_transactions, bills, import_batches, entry_reactions,
--    dan komentar. Saldo "saldo saja" dihitung view account_balances
--    (bukan security_invoker) yang hanya mengembalikan baris rekening
--    yang boleh dilihat saldonya oleh akun yang masuk.
-- 2) Komentar per transaksi.
-- 3) Aturan kategori impor yang bisa diajari.
-- 4) Kantong virtual per tujuan + sisihan terjadwal + kunci lunak.
-- 5) Pengaturan dan sesi money date pasangan.
--
-- Batas jujur: modul rumah tangga lain yang menyebut rekening
-- (utang, tujuan, piutang, dana darurat, pelajar) tetap terlihat
-- anggota household; yang ditegakkan di sini adalah rekening,
-- saldo, transaksi, pendapatan, transfer, jadwal, tagihan, impor,
-- reaksi, dan komentar. Pulihkan cadangan tetap hak anggota
-- household seperti sebelumnya. Kode aplikasi aman sebelum migrasi
-- ini berjalan: fitur baru menampilkan pesan aktivasi dan tidak
-- menyimpan sebagian.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Privasi per dompet
-- ---------------------------------------------------------------------
alter table public.accounts
  add column if not exists partner_visibility text not null default 'semua';
alter table public.accounts
  drop constraint if exists accounts_partner_visibility_check;
alter table public.accounts
  add constraint accounts_partner_visibility_check
  check (partner_visibility in ('semua', 'saldo', 'sembunyi'));
alter table public.accounts
  add column if not exists owner_user_id uuid;

create or replace function public.my_household_role(p_household uuid)
returns text
language sql stable security definer set search_path = public as $$
  select role from public.household_members
  where household_id = p_household and user_id = auth.uid()
  limit 1;
$$;

-- Pemilik pengatur privasi: akun owner_user_id bila terisi; bila belum,
-- peran pemilik rekening (suami/istri), dan rekening bersama dimiliki
-- kedua pasangan sampai salah satu mengatur privasinya.
create or replace function public.is_account_owner(p_account uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.accounts a
    join public.household_members m
      on m.household_id = a.household_id and m.user_id = auth.uid()
    where a.id = p_account
      and (
        a.owner_user_id = auth.uid()
        or (
          a.owner_user_id is null
          and (a.owner = 'bersama' or a.owner = m.role)
        )
      )
  );
$$;

-- Boleh melihat isi dompet (transaksi dan turunannya).
create or replace function public.can_view_account_full(p_account uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.accounts a
    join public.household_members m
      on m.household_id = a.household_id and m.user_id = auth.uid()
    where a.id = p_account
      and (
        a.partner_visibility = 'semua'
        or public.is_account_owner(a.id)
      )
  );
$$;

-- Boleh melihat rekening dan saldonya (tanpa isi transaksi).
create or replace function public.can_view_account_balance(p_account uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.accounts a
    join public.household_members m
      on m.household_id = a.household_id and m.user_id = auth.uid()
    where a.id = p_account
      and (
        a.partner_visibility in ('semua', 'saldo')
        or public.is_account_owner(a.id)
      )
  );
$$;

grant execute on function
  public.my_household_role(uuid),
  public.is_account_owner(uuid),
  public.can_view_account_full(uuid),
  public.can_view_account_balance(uuid)
to authenticated;
revoke execute on function
  public.my_household_role(uuid),
  public.is_account_owner(uuid),
  public.can_view_account_full(uuid),
  public.can_view_account_balance(uuid)
from anon;

-- Rekening baru dimiliki akun pembuatnya. Perubahan privasi hanya
-- oleh pemilik; mengatur privasi rekening bersama yang belum punya
-- owner_user_id menjadikan pengatur sebagai pemilik pengatur.
create or replace function public.guard_account_privacy()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_was_owner boolean;
begin
  if tg_op = 'INSERT' then
    if new.owner_user_id is null then
      new.owner_user_id := auth.uid();
    end if;
    return new;
  end if;
  v_was_owner :=
    old.owner_user_id = auth.uid()
    or (
      old.owner_user_id is null
      and (
        old.owner = 'bersama'
        or old.owner = public.my_household_role(old.household_id)
      )
    );
  if (new.partner_visibility is distinct from old.partner_visibility
      or new.owner_user_id is distinct from old.owner_user_id)
     and not v_was_owner then
    raise exception 'Hanya pemilik dompet yang dapat mengubah privasinya';
  end if;
  if new.partner_visibility is distinct from old.partner_visibility
     and old.owner_user_id is null then
    new.owner_user_id := auth.uid();
  end if;
  return new;
end $$;

drop trigger if exists guard_account_privacy on public.accounts;
create trigger guard_account_privacy
  before insert or update on public.accounts
  for each row execute function public.guard_account_privacy();

-- Policy accounts: pasangan "sembunyi" tidak melihat barisnya sama
-- sekali; "saldo" melihat baris dan saldo, bukan transaksi.
drop policy if exists member_all on public.accounts;
drop policy if exists accounts_select on public.accounts;
drop policy if exists accounts_insert on public.accounts;
drop policy if exists accounts_update on public.accounts;
drop policy if exists accounts_delete on public.accounts;
-- Policy baris accounts ditulis langsung (bukan lewat fungsi yang
-- membaca tabel accounts) agar INSERT ... RETURNING dapat menilai
-- baris barunya sendiri.
create policy accounts_select on public.accounts
  for select to authenticated
  using (
    public.is_household_member(household_id)
    and (
      partner_visibility in ('semua', 'saldo')
      or owner_user_id = auth.uid()
      or (
        owner_user_id is null
        and (owner = 'bersama' or owner = public.my_household_role(household_id))
      )
    )
  );
create policy accounts_insert on public.accounts
  for insert to authenticated
  with check (
    public.is_household_member(household_id)
    and (owner_user_id is null or owner_user_id = auth.uid())
  );
create policy accounts_update on public.accounts
  for update to authenticated
  using (
    public.is_household_member(household_id)
    and (
      partner_visibility in ('semua', 'saldo')
      or owner_user_id = auth.uid()
      or (
        owner_user_id is null
        and (owner = 'bersama' or owner = public.my_household_role(household_id))
      )
    )
  )
  with check (public.is_household_member(household_id));
create policy accounts_delete on public.accounts
  for delete to authenticated
  using (
    public.is_household_member(household_id)
    and (
      owner_user_id = auth.uid()
      or (
        owner_user_id is null
        and (owner = 'bersama' or owner = public.my_household_role(household_id))
      )
    )
  );

-- Transaksi dan pendapatan: hanya dompet yang boleh dilihat penuh.
drop policy if exists member_all on public.transactions;
drop policy if exists transactions_all on public.transactions;
create policy transactions_all on public.transactions
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and public.can_view_account_full(account_id)
  )
  with check (
    public.is_household_member(household_id)
    and public.can_view_account_full(account_id)
  );

drop policy if exists member_all on public.incomes;
drop policy if exists incomes_all on public.incomes;
create policy incomes_all on public.incomes
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and public.can_view_account_full(account_id)
  )
  with check (
    public.is_household_member(household_id)
    and public.can_view_account_full(account_id)
  );

-- Transfer menyebut dua dompet: keduanya harus boleh dilihat penuh.
drop policy if exists member_all on public.transfers;
drop policy if exists transfers_all on public.transfers;
create policy transfers_all on public.transfers
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and public.can_view_account_full(from_account_id)
    and public.can_view_account_full(to_account_id)
  )
  with check (
    public.is_household_member(household_id)
    and public.can_view_account_full(from_account_id)
    and public.can_view_account_full(to_account_id)
  );

-- Jadwal, tagihan, dan riwayat impor yang menunjuk dompet tertentu
-- mengikuti privasi dompet itu; tanpa dompet tetap bersama.
drop policy if exists member_all on public.recurring_transactions;
drop policy if exists recurring_all on public.recurring_transactions;
create policy recurring_all on public.recurring_transactions
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and (account_id is null or public.can_view_account_full(account_id))
  )
  with check (
    public.is_household_member(household_id)
    and (account_id is null or public.can_view_account_full(account_id))
  );

drop policy if exists member_all on public.bills;
drop policy if exists bills_all on public.bills;
create policy bills_all on public.bills
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and (account_id is null or public.can_view_account_full(account_id))
  )
  with check (
    public.is_household_member(household_id)
    and (account_id is null or public.can_view_account_full(account_id))
  );

drop policy if exists member_all on public.import_batches;
drop policy if exists import_batches_all on public.import_batches;
create policy import_batches_all on public.import_batches
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and (account_id is null or public.can_view_account_full(account_id))
  )
  with check (
    public.is_household_member(household_id)
    and (account_id is null or public.can_view_account_full(account_id))
  );

-- Reaksi pada transaksi mengikuti keterlihatan transaksinya.
-- Referensi nontransaksi tetap bersama seperti sebelumnya.
drop policy if exists member_all on public.entry_reactions;
drop policy if exists reactions_read on public.entry_reactions;
create policy reactions_read on public.entry_reactions
  for select to authenticated
  using (
    public.is_household_member(household_id)
    and not exists (
      select 1 from public.transactions t
      where t.id = ref_id
        and t.household_id = household_id
        and not public.can_view_account_full(t.account_id)
    )
  );
drop policy if exists reactions_insert_own on public.entry_reactions;
create policy reactions_insert_own on public.entry_reactions
  for insert to authenticated
  with check (
    public.is_household_member(household_id)
    and user_id = auth.uid()
    and not exists (
      select 1 from public.transactions t
      where t.id = ref_id
        and t.household_id = household_id
        and not public.can_view_account_full(t.account_id)
    )
  );
drop policy if exists reactions_delete_own on public.entry_reactions;
create policy reactions_delete_own on public.entry_reactions
  for delete to authenticated
  using (
    public.is_household_member(household_id)
    and user_id = auth.uid()
  );

-- Saldo: view pemilik (bukan security_invoker) agar pasangan
-- "saldo saja" melihat saldo benar tanpa dapat membaca transaksi.
-- Baris dibatasi can_view_account_balance untuk akun yang masuk,
-- sehingga dompet "sembunyi" tidak muncul dan tidak ikut total.
drop view if exists public.household_net_worth;
drop view if exists public.account_balances;
create view public.account_balances with (security_invoker = false) as
select a.id, a.household_id, a.name, a.type, a.owner, a.bank,
  a.opening_balance, a.is_active, a.created_at, a.updated_at,
  a.opening_balance + coalesce(sum(t.amount) filter (where t.status = 'active'), 0) as balance,
  a.currency, a.fx_rate,
  (a.opening_balance + coalesce(sum(t.amount) filter (where t.status = 'active'), 0))
    * a.fx_rate as balance_idr,
  a.partner_visibility, a.owner_user_id
from public.accounts a
left join public.transactions t on t.account_id = a.id
where public.can_view_account_balance(a.id)
group by a.id;
grant select on public.account_balances to authenticated;
revoke select on public.account_balances from anon;

-- Kekayaan bersih mengikuti saldo yang boleh dilihat akun yang masuk
-- (definisi 0016 termasuk posisi patungan terbuka).
create view public.household_net_worth with (security_invoker = true) as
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
grant select on public.household_net_worth to authenticated;
revoke select on public.household_net_worth from anon;

-- RPC ringkas untuk layar privasi; trigger tetap penjaga terakhir.
create or replace function public.set_account_privacy(
  p_account_id uuid, p_visibility text)
returns text
language plpgsql security invoker set search_path = public as $$
begin
  if p_visibility not in ('semua', 'saldo', 'sembunyi') then
    raise exception 'Pilihan privasi tidak valid';
  end if;
  if not public.is_account_owner(p_account_id) then
    raise exception 'Hanya pemilik dompet yang dapat mengubah privasinya';
  end if;
  update public.accounts
  set partner_visibility = p_visibility, updated_at = now()
  where id = p_account_id;
  if not found then raise exception 'Dompet tidak ditemukan'; end if;
  return p_visibility;
end $$;
grant execute on function public.set_account_privacy(uuid, text) to authenticated;
revoke execute on function public.set_account_privacy(uuid, text) from anon;

-- ---------------------------------------------------------------------
-- 2) Komentar per transaksi
-- ---------------------------------------------------------------------
create table if not exists public.transaction_comments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  user_id uuid not null,
  body text not null check (length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_tx_comments_tx
  on public.transaction_comments(transaction_id, created_at);
alter table public.transaction_comments enable row level security;
drop policy if exists comments_select on public.transaction_comments;
create policy comments_select on public.transaction_comments
  for select to authenticated
  using (
    public.is_household_member(household_id)
    and exists (
      select 1 from public.transactions t
      where t.id = transaction_id
        and t.household_id = household_id
        and public.can_view_account_full(t.account_id)
    )
  );
drop policy if exists comments_insert on public.transaction_comments;
create policy comments_insert on public.transaction_comments
  for insert to authenticated
  with check (
    public.is_household_member(household_id)
    and user_id = auth.uid()
    and exists (
      select 1 from public.transactions t
      where t.id = transaction_id
        and t.household_id = household_id
        and public.can_view_account_full(t.account_id)
    )
  );
drop policy if exists comments_update_own on public.transaction_comments;
create policy comments_update_own on public.transaction_comments
  for update to authenticated
  using (user_id = auth.uid() and public.is_household_member(household_id))
  with check (user_id = auth.uid() and public.is_household_member(household_id));
drop policy if exists comments_delete_own on public.transaction_comments;
create policy comments_delete_own on public.transaction_comments
  for delete to authenticated
  using (user_id = auth.uid() and public.is_household_member(household_id));
grant select, insert, update, delete on public.transaction_comments to authenticated;
revoke all on public.transaction_comments from anon;

-- ---------------------------------------------------------------------
-- 3) Aturan kategori impor yang bisa diajari
-- ---------------------------------------------------------------------
create table if not exists public.import_category_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  keyword text not null check (length(trim(keyword)) between 2 and 80),
  category_id uuid not null references public.budget_categories(id) on delete cascade,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, keyword)
);
alter table public.import_category_rules enable row level security;
drop policy if exists import_rules_all on public.import_category_rules;
create policy import_rules_all on public.import_category_rules
  for all to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));
grant select, insert, update, delete on public.import_category_rules to authenticated;
revoke all on public.import_category_rules from anon;

-- ---------------------------------------------------------------------
-- 4) Kantong virtual per tujuan
-- ---------------------------------------------------------------------
create table if not exists public.virtual_pockets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete restrict,
  goal_id uuid references public.financial_goals(id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  target_amount numeric(19,2) check (target_amount is null or target_amount >= 0),
  locked_soft boolean not null default false,
  auto_amount numeric(19,2) check (auto_amount is null or auto_amount > 0),
  auto_frequency text check (auto_frequency in ('weekly', 'monthly')),
  auto_next_date date,
  is_active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (auto_amount is null and auto_frequency is null)
    or (auto_amount is not null and auto_frequency is not null and auto_next_date is not null)
  )
);
create index if not exists idx_pockets_household
  on public.virtual_pockets(household_id, is_active);

create table if not exists public.pocket_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  pocket_id uuid not null references public.virtual_pockets(id) on delete cascade,
  amount numeric(19,2) not null check (amount <> 0),
  kind text not null check (kind in ('setor', 'tarik', 'otomatis')),
  date date not null,
  scheduled_for date,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (pocket_id, scheduled_for)
);
create index if not exists idx_pocket_entries_pocket
  on public.pocket_entries(pocket_id, date);

alter table public.virtual_pockets enable row level security;
alter table public.pocket_entries enable row level security;
-- Kantong mengikuti privasi dompet penampungnya.
drop policy if exists pockets_all on public.virtual_pockets;
create policy pockets_all on public.virtual_pockets
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and public.can_view_account_full(account_id)
  )
  with check (
    public.is_household_member(household_id)
    and public.can_view_account_full(account_id)
  );
drop policy if exists pocket_entries_all on public.pocket_entries;
create policy pocket_entries_all on public.pocket_entries
  for all to authenticated
  using (
    public.is_household_member(household_id)
    and exists (
      select 1 from public.virtual_pockets p
      where p.id = pocket_id
        and public.can_view_account_full(p.account_id)
    )
  )
  with check (
    public.is_household_member(household_id)
    and exists (
      select 1 from public.virtual_pockets p
      where p.id = pocket_id
        and public.can_view_account_full(p.account_id)
    )
  );
grant select, insert, update, delete
  on public.virtual_pockets, public.pocket_entries to authenticated;
revoke all on public.virtual_pockets, public.pocket_entries from anon;

-- Sisihkan/tarik atomik: saldo kantong tidak pernah negatif, kunci
-- lunak wajib konfirmasi, dan sisihan tidak melebihi saldo bebas
-- rekening (saldo rekening dikurangi kantong aktif lain di sana).
create or replace function public.move_pocket_money(
  p_pocket_id uuid,
  p_amount numeric,
  p_date date,
  p_note text default null,
  p_unlock_confirmed boolean default false)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_pocket public.virtual_pockets%rowtype;
  v_balance numeric(19,2);
  v_account_balance numeric(19,2);
  v_reserved numeric(19,2);
  v_id uuid;
begin
  if p_amount is null or p_amount = 0 then
    raise exception 'Nominal kantong tidak boleh nol';
  end if;
  select * into v_pocket from public.virtual_pockets
  where id = p_pocket_id for update;
  if not found then raise exception 'Kantong tidak ditemukan'; end if;
  if not v_pocket.is_active then raise exception 'Kantong sudah diarsipkan'; end if;
  select coalesce(sum(amount), 0) into v_balance
  from public.pocket_entries where pocket_id = p_pocket_id;
  if p_amount < 0 then
    if abs(p_amount) > v_balance then
      raise exception 'Isi kantong hanya %', v_balance;
    end if;
    if v_pocket.locked_soft and not coalesce(p_unlock_confirmed, false) then
      raise exception 'Kantong terkunci lunak; konfirmasi alasan untuk menarik';
    end if;
  else
    select balance_idr into v_account_balance
    from public.account_balances where id = v_pocket.account_id;
    select coalesce(sum(e.amount), 0) into v_reserved
    from public.pocket_entries e
    join public.virtual_pockets p on p.id = e.pocket_id
    where p.account_id = v_pocket.account_id and p.is_active;
    if v_reserved + p_amount > coalesce(v_account_balance, 0) then
      raise exception 'Saldo bebas rekening tidak cukup untuk sisihan ini';
    end if;
  end if;
  insert into public.pocket_entries
    (household_id, pocket_id, amount, kind, date, note, created_by)
  values
    (v_pocket.household_id, p_pocket_id, round(p_amount, 2),
     case when p_amount > 0 then 'setor' else 'tarik' end,
     coalesce(p_date, current_date), p_note, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
grant execute on function
  public.move_pocket_money(uuid, numeric, date, text, boolean)
to authenticated;
revoke execute on function
  public.move_pocket_money(uuid, numeric, date, text, boolean)
from anon;

-- Sisihan terjadwal yang jatuh tempo: satu entri per tanggal jadwal
-- (unique pocket_id + scheduled_for), aman dipanggil berulang saat
-- aplikasi dibuka. Jadwal yang saldo bebasnya tidak cukup dilewati
-- tanpa menggeser tanggal, supaya terlihat dan dapat dicoba lagi.
create or replace function public.run_due_pocket_autosave(p_household uuid)
returns int
language plpgsql security invoker set search_path = public as $$
declare
  v_pocket record;
  v_next date;
  v_inserted int := 0;
  v_guard int;
  v_account_balance numeric(19,2);
  v_reserved numeric(19,2);
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  for v_pocket in
    select * from public.virtual_pockets
    where household_id = p_household
      and is_active
      and auto_amount is not null
      and auto_frequency is not null
      and auto_next_date is not null
      and auto_next_date <= current_date
    order by auto_next_date, created_at
    for update
  loop
    v_next := v_pocket.auto_next_date;
    v_guard := 0;
    while v_next <= current_date and v_guard < 120 loop
      v_guard := v_guard + 1;
      select balance_idr into v_account_balance
      from public.account_balances where id = v_pocket.account_id;
      select coalesce(sum(e.amount), 0) into v_reserved
      from public.pocket_entries e
      join public.virtual_pockets p on p.id = e.pocket_id
      where p.account_id = v_pocket.account_id and p.is_active;
      if v_reserved + v_pocket.auto_amount > coalesce(v_account_balance, 0) then
        exit;
      end if;
      insert into public.pocket_entries
        (household_id, pocket_id, amount, kind, date, scheduled_for, note, created_by)
      values
        (p_household, v_pocket.id, v_pocket.auto_amount, 'otomatis',
         v_next, v_next, 'Sisihan terjadwal', auth.uid())
      on conflict (pocket_id, scheduled_for) do nothing;
      if found then
        v_inserted := v_inserted + 1;
      end if;
      if v_pocket.auto_frequency = 'weekly' then
        v_next := v_next + interval '7 days';
      else
        v_next := (v_next + interval '1 month')::date;
      end if;
    end loop;
    update public.virtual_pockets
    set auto_next_date = v_next, updated_at = now()
    where id = v_pocket.id;
  end loop;
  return v_inserted;
end $$;
grant execute on function public.run_due_pocket_autosave(uuid) to authenticated;
revoke execute on function public.run_due_pocket_autosave(uuid) from anon;

-- ---------------------------------------------------------------------
-- 5) Money date pasangan
-- ---------------------------------------------------------------------
alter table public.household_settings
  add column if not exists money_date_enabled boolean not null default false;
alter table public.household_settings
  add column if not exists money_date_day int;
alter table public.household_settings
  drop constraint if exists household_settings_money_date_day_check;
alter table public.household_settings
  add constraint household_settings_money_date_day_check
  check (money_date_day is null or money_date_day between 1 and 31);

create table if not exists public.money_date_sessions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  completed_at timestamptz not null default now(),
  completed_by uuid,
  note text,
  unique (household_id, period)
);
alter table public.money_date_sessions enable row level security;
drop policy if exists money_date_sessions_all on public.money_date_sessions;
create policy money_date_sessions_all on public.money_date_sessions
  for all to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));
grant select, insert, update, delete on public.money_date_sessions to authenticated;
revoke all on public.money_date_sessions from anon;

-- Audit untuk tabel finansial baru (pola migrasi sebelumnya).
do $$
declare t text;
begin
  foreach t in array array[
    'transaction_comments','import_category_rules',
    'virtual_pockets','pocket_entries','money_date_sessions'
  ] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format(
      'create trigger audit_%s after insert or update or delete on public.%I
       for each row execute function public.audit_change()', t, t);
  end loop;
end $$;

-- Verifikasi (jalankan terpisah, hasil grid terakhir):
-- select
--   (select count(*) from information_schema.columns
--     where table_schema='public' and table_name='accounts'
--       and column_name in ('partner_visibility','owner_user_id')) as kolom_privasi,
--   (select count(*) from information_schema.tables
--     where table_schema='public'
--       and table_name in ('transaction_comments','import_category_rules',
--         'virtual_pockets','pocket_entries','money_date_sessions')) as tabel_baru,
--   (select count(*) from pg_policies
--     where schemaname='public' and tablename='transactions'
--       and policyname='transactions_all') as policy_transaksi;

-- Impor dengan aturan yang diajari: aturan dan batch tersimpan dalam
-- satu transaksi; kegagalan salah satu membatalkan keduanya.
create or replace function public.import_journal_with_rules(
  p_household uuid,
  p_account uuid,
  p_filename text,
  p_format_key text,
  p_income_mode text,
  p_rows jsonb,
  p_rules jsonb)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_rule jsonb;
  v_category uuid;
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  for v_rule in select * from jsonb_array_elements(coalesce(p_rules, '[]'::jsonb))
  loop
    select id into v_category
    from public.budget_categories
    where household_id = p_household
      and lower(name) = lower(trim(v_rule ->> 'category_name'))
    limit 1;
    if v_category is null then
      raise exception 'Pos aturan impor tidak ditemukan: %', v_rule ->> 'category_name';
    end if;
    if length(trim(coalesce(v_rule ->> 'keyword', ''))) < 2 then
      raise exception 'Kata kunci aturan impor terlalu pendek';
    end if;
    insert into public.import_category_rules
      (household_id, keyword, category_id, created_by)
    values
      (p_household, lower(trim(v_rule ->> 'keyword')), v_category, auth.uid())
    on conflict (household_id, keyword) do update
      set category_id = excluded.category_id, updated_at = now();
  end loop;
  return public.import_journal(
    p_household, p_account, p_filename, p_format_key, p_income_mode, p_rows);
end $$;
grant execute on function
  public.import_journal_with_rules(uuid, uuid, text, text, text, jsonb, jsonb)
to authenticated;
revoke execute on function
  public.import_journal_with_rules(uuid, uuid, text, text, text, jsonb, jsonb)
from anon;

create or replace function public.set_money_date(
  p_household uuid, p_enabled boolean, p_day int)
returns boolean
language plpgsql security invoker set search_path = public as $$
begin
  if not public.is_household_member(p_household) then
    raise exception 'Bukan anggota household';
  end if;
  if p_day is null or p_day < 1 or p_day > 31 then
    raise exception 'Tanggal money date harus 1 sampai 31';
  end if;
  insert into public.household_settings
    (household_id, money_date_enabled, money_date_day)
  values (p_household, coalesce(p_enabled, false), p_day)
  on conflict (household_id) do update
    set money_date_enabled = excluded.money_date_enabled,
        money_date_day = excluded.money_date_day,
        updated_at = now();
  return coalesce(p_enabled, false);
end $$;
grant execute on function public.set_money_date(uuid, boolean, int) to authenticated;
revoke execute on function public.set_money_date(uuid, boolean, int) from anon;

-- Cadangan/pemulihan ikut memuat tabel fitur riset. Cadangan lama
-- tanpa tabel baru diterima sebagai kosong. Ekspor mengikuti RLS
-- pengekspor; pemulihan menolak bila ada dompet yang tidak terlihat
-- penuh agar data pemilik tidak terhapus oleh cadangan pasangan.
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
    'student_settings','student_allowances','student_challenges',
    'bills','bill_payments',
    'transaction_comments','import_category_rules','virtual_pockets',
    'pocket_entries','money_date_sessions'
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
    'student_settings','student_allowances','student_challenges',
    'bills','bill_payments',
    'transaction_comments','import_category_rules','virtual_pockets',
    'pocket_entries','money_date_sessions'
  ];
  -- Urutan hapus: kebalikan kasar (anak sebelum induk).
  v_delete text[] := array[
    'pocket_entries','virtual_pockets','transaction_comments',
    'import_category_rules','money_date_sessions',
    'bill_payments','bills',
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
  -- Privasi dompet: cadangan dari akun pasangan tidak memuat dompet
  -- tersembunyi/saldo-saja. Memulihkannya akan menghapus data pemilik,
  -- jadi pulihkan ditolak sampai semua dompet terlihat penuh oleh
  -- akun yang memulihkan.
  if exists (
    select 1 from public.accounts a
     where a.household_id = p_household
       and not public.can_view_account_full(a.id)
  ) then
    raise exception 'Pulihkan ditolak: ada dompet pasangan yang tidak terlihat penuh. Pemilik dompet perlu mengubah privasinya menjadi lihat semua, atau pulihkan dari akun pemilik.';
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
