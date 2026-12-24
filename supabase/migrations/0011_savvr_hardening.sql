-- =====================================================================
-- Cashflow — 0011: Hardening fitur 0010 (hasil penyisiran bug
-- logika/keamanan/konsistensi 2026-12-08). Migrasi 0010 TIDAK diubah.
--
-- Celah yang ditutup:
--  1. receive_receivable_payment & settle_split_share TIDAK pernah
--     memvalidasi rekening tujuan: nominal bisa masuk ke rekening
--     household LAIN (household_id transaksi diambil dari piutang/
--     tagihan, jadi RLS lolos) — uang "teleport" antar household dan
--     merusak saldo rekening korban lewat view account_balances.
--     Kini rekening tujuan wajib: ditemukan (RLS), satu household,
--     aktif, dan berdenominasi IDR.
--  2. lend_money dari rekening VALAS merusak konsistensi net worth:
--     ledger berkurang sebesar nominal IDR dalam mata uang rekening
--     (balance_idr turun nominal x kurs) sementara piutang tercatat
--     IDR — kini piutang hanya boleh dari/ke rekening IDR aktif.
--  3. Integritas referensial household antar baris tabel 0010 tidak
--     dijaga FK (household_id baris anak bisa berbeda dari induknya,
--     peserta/item bisa menunjuk tagihan lain): trigger penjaga di
--     bawah menegakkannya, termasuk plafon kumulatif: pembayaran
--     piutang <= nominal piutang, bagian per item <= nominal item,
--     bagian pajak/service (item_id NULL) <= pajak+service tagihan,
--     sehingga total shares tidak bisa melebihi grand total.
--  4. entry_reactions: policy lama hanya memeriksa keanggotaan
--     household — anggota bisa menyisipkan reaksi ATAS NAMA pasangan
--     (user_id bebas). Kini tulis/ubah/hapus hanya baris sendiri;
--     baca tetap untuk semua anggota household.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1+2) RPC piutang dengan validasi rekening penuh.
-- ---------------------------------------------------------------------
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
  if p_date is null then
    raise exception 'Tanggal piutang wajib diisi';
  end if;
  if p_due_date is not null and p_due_date < p_date then
    raise exception 'Tanggal jatuh tempo tidak boleh sebelum tanggal piutang';
  end if;
  select * into v_acc from public.accounts where id = p_from_account;
  if not found then raise exception 'Rekening asal tidak ditemukan'; end if;
  if not v_acc.is_active then
    raise exception 'Rekening asal tidak aktif';
  end if;
  if v_acc.currency <> 'IDR' then
    raise exception 'Piutang hanya dapat dibuat dari rekening IDR';
  end if;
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

create or replace function public.receive_receivable_payment(
  p_receivable_id uuid, p_date date, p_amount numeric,
  p_to_account uuid, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_r public.receivables%rowtype; v_acc public.accounts%rowtype;
  v_outstanding numeric; v_tx uuid; v_id uuid;
begin
  select * into v_r from public.receivables where id = p_receivable_id for update;
  if not found then raise exception 'Piutang tidak ditemukan'; end if;
  if v_r.status <> 'active' then raise exception 'Piutang sudah lunas'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pembayaran harus positif';
  end if;
  if p_date is null then
    raise exception 'Tanggal pembayaran wajib diisi';
  end if;
  -- Rekening tujuan WAJIB milik household piutang ini, aktif, IDR.
  select * into v_acc from public.accounts where id = p_to_account;
  if not found then raise exception 'Rekening tujuan tidak ditemukan'; end if;
  if v_acc.household_id <> v_r.household_id then
    raise exception 'Rekening tujuan berbeda household';
  end if;
  if not v_acc.is_active then
    raise exception 'Rekening tujuan tidak aktif';
  end if;
  if v_acc.currency <> 'IDR' then
    raise exception 'Pembayaran piutang hanya dapat masuk ke rekening IDR';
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
-- 1) settle_split_share: peserta wajib anggota tagihan ini; rekening
--    tujuan divalidasi sama seperti pembayaran piutang.
-- ---------------------------------------------------------------------
create or replace function public.settle_split_share(
  p_bill_id uuid, p_participant_id uuid, p_date date, p_amount numeric,
  p_to_account uuid default null, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_bill public.split_bills%rowtype; v_acc public.accounts%rowtype;
  v_owed numeric; v_paid numeric; v_tx uuid; v_id uuid; v_open int;
begin
  select * into v_bill from public.split_bills where id = p_bill_id for update;
  if not found then raise exception 'Tagihan patungan tidak ditemukan'; end if;
  if not exists (
    select 1 from public.split_bill_participants
    where id = p_participant_id and bill_id = p_bill_id
  ) then
    raise exception 'Peserta bukan bagian dari tagihan ini';
  end if;
  if v_bill.payer_participant_id is not null
     and p_participant_id = v_bill.payer_participant_id then
    raise exception 'Pembayar awal tidak perlu membayar bagiannya sendiri';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal penyelesaian harus positif';
  end if;
  if p_date is null then
    raise exception 'Tanggal penyelesaian wajib diisi';
  end if;
  if p_to_account is not null then
    select * into v_acc from public.accounts where id = p_to_account;
    if not found then raise exception 'Rekening tujuan tidak ditemukan'; end if;
    if v_acc.household_id <> v_bill.household_id then
      raise exception 'Rekening tujuan berbeda household';
    end if;
    if not v_acc.is_active then
      raise exception 'Rekening tujuan tidak aktif';
    end if;
    if v_acc.currency <> 'IDR' then
      raise exception 'Penyelesaian patungan hanya dapat masuk ke rekening IDR';
    end if;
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
-- 3) Trigger integritas antar baris untuk tabel 0010.
-- ---------------------------------------------------------------------
create or replace function public.guard_receivable_integrity()
returns trigger language plpgsql security invoker set search_path = public as $$
declare v_parent public.receivables%rowtype; v_total numeric;
begin
  select * into v_parent from public.receivables where id = new.receivable_id;
  if not found then raise exception 'Piutang induk tidak ditemukan'; end if;
  if new.household_id <> v_parent.household_id then
    raise exception 'Household pembayaran piutang berbeda dari piutangnya';
  end if;
  select coalesce(sum(amount), 0) into v_total from public.receivable_payments
  where receivable_id = new.receivable_id
    and (tg_op = 'INSERT' or id <> new.id);
  if v_total + new.amount > v_parent.amount then
    raise exception 'Total pembayaran piutang melebihi nominal piutang';
  end if;
  return new;
end $$;

drop trigger if exists guard_receivable_payments on public.receivable_payments;
create trigger guard_receivable_payments
  before insert or update on public.receivable_payments
  for each row execute function public.guard_receivable_integrity();

create or replace function public.guard_receivable_account()
returns trigger language plpgsql security invoker set search_path = public as $$
declare v_h uuid;
begin
  select household_id into v_h from public.accounts where id = new.from_account_id;
  if v_h is null or v_h <> new.household_id then
    raise exception 'Rekening asal piutang berbeda household';
  end if;
  return new;
end $$;

drop trigger if exists guard_receivables_account on public.receivables;
create trigger guard_receivables_account
  before insert or update on public.receivables
  for each row execute function public.guard_receivable_account();

create or replace function public.guard_split_child()
returns trigger language plpgsql security invoker set search_path = public as $$
declare v_bill public.split_bills%rowtype;
begin
  select * into v_bill from public.split_bills where id = new.bill_id;
  if not found then raise exception 'Tagihan patungan induk tidak ditemukan'; end if;
  if new.household_id <> v_bill.household_id then
    raise exception 'Household baris patungan berbeda dari tagihannya';
  end if;
  if tg_table_name = 'split_bill_shares' then
    if not exists (
      select 1 from public.split_bill_participants
      where id = new.participant_id and bill_id = new.bill_id
    ) then
      raise exception 'Peserta bagian bukan bagian dari tagihan ini';
    end if;
    if new.item_id is not null then
      declare v_item_amount numeric; v_sum numeric;
      begin
        select amount into v_item_amount from public.split_bill_items
        where id = new.item_id and bill_id = new.bill_id;
        if v_item_amount is null then
          raise exception 'Item bagian bukan bagian dari tagihan ini';
        end if;
        select coalesce(sum(amount), 0) into v_sum from public.split_bill_shares
        where item_id = new.item_id
          and (tg_op = 'INSERT' or id <> new.id);
        if v_sum + new.amount > v_item_amount then
          raise exception 'Total bagian per item melebihi nominal item';
        end if;
      end;
    else
      declare v_extras numeric; v_sum numeric;
      begin
        select round(coalesce(sum(amount), 0) * v_bill.tax_pct / 100, 2)
             + round(coalesce(sum(amount), 0) * v_bill.service_pct / 100, 2)
        into v_extras from public.split_bill_items where bill_id = new.bill_id;
        select coalesce(sum(amount), 0) into v_sum from public.split_bill_shares
        where bill_id = new.bill_id and item_id is null
          and (tg_op = 'INSERT' or id <> new.id);
        if v_sum + new.amount > coalesce(v_extras, 0) + 0.005 then
          raise exception 'Total bagian pajak/service melebihi pajak+service tagihan';
        end if;
      end;
    end if;
  end if;
  if tg_table_name = 'split_bill_settlements' then
    if not exists (
      select 1 from public.split_bill_participants
      where id = new.participant_id and bill_id = new.bill_id
    ) then
      raise exception 'Peserta penyelesaian bukan bagian dari tagihan ini';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_split_participants on public.split_bill_participants;
create trigger guard_split_participants
  before insert or update on public.split_bill_participants
  for each row execute function public.guard_split_child();
drop trigger if exists guard_split_items on public.split_bill_items;
create trigger guard_split_items
  before insert or update on public.split_bill_items
  for each row execute function public.guard_split_child();
drop trigger if exists guard_split_shares on public.split_bill_shares;
create trigger guard_split_shares
  before insert or update on public.split_bill_shares
  for each row execute function public.guard_split_child();
drop trigger if exists guard_split_settlements on public.split_bill_settlements;
create trigger guard_split_settlements
  before insert or update on public.split_bill_settlements
  for each row execute function public.guard_split_child();

create or replace function public.guard_split_payer()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.payer_participant_id is not null and not exists (
    select 1 from public.split_bill_participants
    where id = new.payer_participant_id and bill_id = new.id
  ) then
    raise exception 'Pembayar awal bukan peserta tagihan ini';
  end if;
  return new;
end $$;

drop trigger if exists guard_split_bills_payer on public.split_bills;
create trigger guard_split_bills_payer
  before insert or update on public.split_bills
  for each row execute function public.guard_split_payer();

-- ---------------------------------------------------------------------
-- 4) Reaksi: baca = anggota household; tulis/ubah/hapus = milik sendiri.
-- ---------------------------------------------------------------------
drop policy if exists member_all on public.entry_reactions;
drop policy if exists reactions_read on public.entry_reactions;
create policy reactions_read on public.entry_reactions
  for select to authenticated
  using (public.is_household_member(household_id));
drop policy if exists reactions_insert_own on public.entry_reactions;
create policy reactions_insert_own on public.entry_reactions
  for insert to authenticated
  with check (public.is_household_member(household_id) and user_id = auth.uid());
drop policy if exists reactions_update_own on public.entry_reactions;
create policy reactions_update_own on public.entry_reactions
  for update to authenticated
  using (user_id = auth.uid())
  with check (public.is_household_member(household_id) and user_id = auth.uid());
drop policy if exists reactions_delete_own on public.entry_reactions;
create policy reactions_delete_own on public.entry_reactions
  for delete to authenticated
  using (user_id = auth.uid());

grant execute on function
  public.lend_money(text, numeric, date, date, uuid, text),
  public.receive_receivable_payment(uuid, date, numeric, uuid, text),
  public.settle_split_share(uuid, uuid, date, numeric, uuid, text)
  to anon, authenticated, service_role;
