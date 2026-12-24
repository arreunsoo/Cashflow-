-- =====================================================================
-- Tes SQL lokal Cashflow — BUKAN untuk production.
-- Menjalankan seluruh skenario aturan bisnis PRD terhadap migrasi
-- 0001–0003 di PostgreSQL lokal dengan stub auth Supabase:
--   S1  household + konfigurasi default (7 pos, total 100%, dana darurat)
--   S2  undangan pasangan & gabung household (akses setara)
--   S3  konfirmasi income: alokasi otomatis, IDEMPOTENT, sisa
--       pembulatan diserap pos prioritas tertinggi (33.33/33.33/33.34)
--   S4  total persentase <> 100% ditolak server
--   S5  transfer internal: bukan income/expense, net worth netral
--   S6  pengeluaran terhubung pos: realisasi anggaran bergerak
--   S7  koreksi income membalik alokasi + saldo
--   S8  dana darurat: target 6x, setoran, penarikan wajib alasan,
--       penarikan melebihi saldo ditolak
--   S9  investasi: weighted average, jual sebagian (realized P/L),
--       harga manual berlabel, dividen terpisah, jual melebihi unit
--   S10 utang: pokok vs bunga, pokok melebihi sisa ditolak, lunas
--   S11 tujuan: kontribusi = transfer internal (net worth netral)
--   S12 net worth tanpa double counting (dana darurat dihitung sekali)
--   S13 isolasi antar household (RLS) + anggota dapat membaca
--   S14 notifikasi: dana darurat di bawah target & harga basi
--   S15 void transaksi bebas; void transaksi terikat modul ditolak
--   S16 audit log mencatat perubahan
--   S18 status alokasi 4 state + edit/batal pengeluaran (Phase 2)
--   S19 kolom lampiran bukti attachment_path (migrasi 0004)
--   S17 audit before/after + audit_logs tidak bisa diubah/dihapus/
--       disisipi pengguna (imutabilitas, Phase 1)
-- =====================================================================
\set ON_ERROR_STOP on

create table if not exists uji_vars (k text primary key, v uuid, n numeric, t text);
grant all on uji_vars to authenticated, anon;
create or replace function public.uji_assert(p_cond boolean, p_msg text)
returns void language plpgsql as $$
begin
  if not coalesce(p_cond, false) then
    raise exception 'GAGAL: %', p_msg;
  end if;
  raise notice 'LULUS: %', p_msg;
end $$;
grant execute on function public.uji_assert(boolean, text) to authenticated, anon;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'suami@uji.id'),
  ('22222222-2222-2222-2222-222222222222', 'istri@uji.id'),
  ('33333333-3333-3333-3333-333333333333', 'lain@uji.id')
on conflict (id) do nothing;

-- ================= S1: A membuat household =================
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare v_h uuid;
begin
  v_h := public.create_household('Keluarga Uji', 'suami', 'Ayah');
  insert into uji_vars (k, v) values ('h1', v_h);
  perform public.uji_assert(
    (select count(*) from public.budget_categories where household_id = v_h) = 7,
    'S1: 7 pos anggaran default dibuat');
  perform public.uji_assert(
    (select sum(percentage) from public.budget_categories where household_id = v_h and is_active) = 100,
    'S1: total persentase default tepat 100%');
  perform public.uji_assert(
    exists (select 1 from public.emergency_funds where household_id = v_h),
    'S1: baris dana darurat dibuat');
end $$;

-- ================= S2: undangan & gabung =================
do $$
declare v_code text;
begin
  v_code := public.create_invite((select v from uji_vars where k = 'h1'));
  perform public.uji_assert(v_code is not null and length(v_code) = 8, 'S2: kode undangan 8 karakter dibuat');
  insert into uji_vars (k, t) values ('kode', v_code)
  on conflict (k) do update set t = excluded.t;
end $$;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$
declare v_h uuid;
begin
  v_h := public.join_household_by_code((select t from uji_vars where k = 'kode'), 'istri', 'Bunda');
  perform public.uji_assert(
    v_h = (select v from uji_vars where k = 'h1'),
    'S2: istri bergabung ke household yang sama');
  perform public.uji_assert(
    (select count(*) from public.household_members where household_id = v_h) = 2,
    'S2: household kini berisi 2 anggota setara');
end $$;
do $$
begin
  begin
    perform public.join_household_by_code('KODESALA', 'anggota', null);
    perform public.uji_assert(false, 'S2b: kode salah harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S2b: kode undangan salah ditolak');
  end;
end $$;

-- ============ S3–S12: A (suami) sebagai aktor utama ============
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_bca uuid; v_tunai uuid; v_ef_acc uuid; v_broker uuid; v_goal_acc uuid;
  v_inc uuid; v_inc2 uuid; v_cat uuid; v_res jsonb;
  v_bal numeric; v_sum numeric; v_cnt int;
begin
  insert into public.accounts (household_id, name, type, owner, opening_balance) values
    (v_h, 'BCA Bersama', 'joint', 'bersama', 1000000) returning id into v_bca;
  insert into public.accounts (household_id, name, type, owner, opening_balance) values
    (v_h, 'Tunai', 'cash', 'bersama', 500000) returning id into v_tunai;
  insert into public.accounts (household_id, name, type, owner, opening_balance) values
    (v_h, 'Rekening Darurat', 'emergency', 'bersama', 0) returning id into v_ef_acc;
  insert into public.accounts (household_id, name, type, owner, opening_balance) values
    (v_h, 'Broker', 'investment', 'bersama', 2000000) returning id into v_broker;
  insert into public.accounts (household_id, name, type, owner, opening_balance) values
    (v_h, 'Rekening Tujuan', 'joint', 'bersama', 0) returning id into v_goal_acc;
  insert into uji_vars (k, v) values ('bca', v_bca), ('tunai', v_tunai),
    ('efacc', v_ef_acc), ('broker', v_broker), ('goalacc', v_goal_acc)
  on conflict (k) do update set v = excluded.v;

  -- ---- S3: konfirmasi income + alokasi idempotent ----
  insert into public.incomes (household_id, date, source_name, recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Gaji suami', 'suami', 10000001, v_bca, 'uji-inc-1')
  returning id into v_inc;
  insert into uji_vars (k, v) values ('inc1', v_inc) on conflict (k) do update set v = excluded.v;

  v_res := public.confirm_income(v_inc);
  select coalesce(sum(amount), 0), count(*) into v_sum, v_cnt
  from public.budget_allocations where income_id = v_inc and status = 'allocated';
  perform public.uji_assert(v_cnt = 7, 'S3: 7 baris alokasi dibuat');
  perform public.uji_assert(v_sum = 10000001, 'S3: total alokasi PERSIS sama dengan nominal income');
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = 11000001, 'S3: saldo rekening bertambah sebesar income');

  v_res := public.confirm_income(v_inc);  -- konfirmasi ulang
  perform public.uji_assert((v_res ->> 'already_confirmed') = 'true',
    'S3: konfirmasi ulang bersifat idempotent');
  select count(*) into v_cnt from public.budget_allocations
  where income_id = v_inc and status = 'allocated';
  perform public.uji_assert(v_cnt = 7, 'S3: tidak ada alokasi ganda setelah konfirmasi ulang');
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = 11000001, 'S3: saldo tidak berubah setelah konfirmasi ulang');

  -- ---- S5: transfer internal netral ----
  insert into uji_vars (k, n)
  select 'nw_before', net_worth from public.household_net_worth where household_id = v_h
  on conflict (k) do update set n = excluded.n;
  perform public.create_transfer(v_bca, v_tunai, 200000, current_date, 'Geser ke tunai', 'internal');
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = 10800001, 'S5: saldo asal berkurang sebesar transfer');
  select balance into v_bal from public.account_balances where id = v_tunai;
  perform public.uji_assert(v_bal = 700000, 'S5: saldo tujuan bertambah sebesar transfer');
  perform public.uji_assert(
    (select net_worth from public.household_net_worth where household_id = v_h)
      = (select n from uji_vars where k = 'nw_before'),
    'S5: transfer internal TIDAK mengubah net worth');
  perform public.uji_assert(
    (select coalesce(sum(amount), 0) from public.transactions
     where household_id = v_h and type = 'income' and status = 'active') = 10000001,
    'S5: transfer tidak terhitung sebagai income');
  perform public.uji_assert(
    not exists (select 1 from public.transactions
     where household_id = v_h and type = 'expense' and status = 'active'),
    'S5: transfer tidak terhitung sebagai expense');

  -- ---- S6: pengeluaran terhubung pos ----
  select id into v_cat from public.budget_categories
  where household_id = v_h and name = 'Kebutuhan rumah tangga';
  insert into public.transactions
    (household_id, account_id, date, type, amount, category_id, actor, note, ref_type)
  values (v_h, v_tunai, current_date, 'expense', -150000, v_cat, 'istri',
          'Belanja groceries', 'expense');
  perform public.uji_assert(
    (select spent from public.v_budget_usage
     where household_id = v_h and category_id = v_cat
       and period = to_char(current_date, 'YYYY-MM')) = 150000,
    'S6: realisasi anggaran pos bergerak sebesar pengeluaran');
  select balance into v_bal from public.account_balances where id = v_tunai;
  perform public.uji_assert(v_bal = 550000, 'S6: saldo rekening sumber berkurang');

  -- ---- S7: income kedua lalu koreksi ----
  insert into public.incomes (household_id, date, source_name, recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Bonus istri', 'istri', 1000000, v_bca, 'uji-inc-2')
  returning id into v_inc2;
  insert into uji_vars (k, v) values ('inc2', v_inc2) on conflict (k) do update set v = excluded.v;
  perform public.confirm_income(v_inc2);
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = 11800001, 'S7: income kedua menambah saldo');
  perform public.correct_income(v_inc2, 'Nominal salah');
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = 10800001, 'S7: koreksi income membalik saldo');
  perform public.uji_assert(
    not exists (select 1 from public.budget_allocations
                where income_id = v_inc2 and status = 'allocated'),
    'S7: koreksi income membalik (reversed) seluruh alokasinya');
  perform public.uji_assert(
    (select status from public.incomes where id = v_inc2) = 'corrected',
    'S7: status income menjadi corrected');
end $$;

-- ---- S4: persentase tidak 100% ditolak ----
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_inc uuid; v_cat uuid;
begin
  select id into v_cat from public.budget_categories
  where household_id = v_h and name = 'Investasi';
  update public.budget_categories set percentage = 5 where id = v_cat;
  insert into public.incomes (household_id, date, source_name, recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Uji persen', 'suami', 500000,
          (select v from uji_vars where k = 'bca'), 'uji-inc-persen')
  returning id into v_inc;
  begin
    perform public.confirm_income(v_inc);
    perform public.uji_assert(false, 'S4: total 90% harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S4: konfirmasi ditolak bila total persentase <> 100%');
  end;
  delete from public.incomes where id = v_inc;
  update public.budget_categories set percentage = 15 where id = v_cat;
end $$;

-- ---- S8: dana darurat ----
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_fund uuid; v_bal numeric;
begin
  update public.emergency_funds
  set monthly_mandatory_expenses = 2000000, multiplier = 6,
      account_id = (select v from uji_vars where k = 'efacc')
  where household_id = v_h returning id into v_fund;
  insert into uji_vars (k, v) values ('fund', v_fund) on conflict (k) do update set v = excluded.v;
  perform public.uji_assert(
    (select target_amount from public.emergency_funds where id = v_fund) = 12000000,
    'S8: target = 6 x pengeluaran wajib (12.000.000)');
  perform public.emergency_deposit(v_fund, (select v from uji_vars where k = 'bca'),
    3000000, current_date);
  select balance into v_bal from public.emergency_fund_status where id = v_fund;
  perform public.uji_assert(v_bal = 3000000, 'S8: setoran menambah saldo dana darurat');
  select balance into v_bal from public.account_balances
  where id = (select v from uji_vars where k = 'efacc');
  perform public.uji_assert(v_bal = 3000000, 'S8: saldo rekening penampung ikut bergerak');
  begin
    perform public.emergency_withdraw(v_fund, (select v from uji_vars where k = 'bca'),
      100000, current_date, null);
    perform public.uji_assert(false, 'S8b: penarikan tanpa alasan harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S8b: penarikan tanpa alasan ditolak');
  end;
  begin
    perform public.emergency_withdraw(v_fund, (select v from uji_vars where k = 'bca'),
      99000000, current_date, 'Terlalu besar');
    perform public.uji_assert(false, 'S8c: penarikan melebihi saldo harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S8c: penarikan melebihi saldo ditolak');
  end;
  perform public.emergency_withdraw(v_fund, (select v from uji_vars where k = 'bca'),
    500000, current_date, 'Biaya berobat');
  select balance into v_bal from public.emergency_fund_status where id = v_fund;
  perform public.uji_assert(v_bal = 2500000, 'S8: penarikan beralasan mengurangi saldo');
end $$;

-- ---- S9: investasi weighted average ----
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_broker uuid := (select v from uji_vars where k = 'broker');
  v_ins uuid; v_res jsonb; v_bal numeric;
begin
  insert into public.investment_instruments
    (household_id, name, code, asset_type, owner, platform, unit_label)
  values (v_h, 'Saham Uji', 'UJI', 'saham', 'bersama', 'Broker Uji', 'lembar')
  returning id into v_ins;
  insert into uji_vars (k, v) values ('ins', v_ins) on conflict (k) do update set v = excluded.v;

  perform public.investment_buy(v_ins, current_date, 100, 1000, 0, v_broker);
  perform public.investment_buy(v_ins, current_date, 100, 2000, 10000, v_broker);
  perform public.uji_assert(
    (select units from public.portfolio_positions where instrument_id = v_ins) = 200,
    'S9: unit posisi = total pembelian (200)');
  perform public.uji_assert(
    (select cost_basis from public.portfolio_positions where instrument_id = v_ins) = 310000,
    'S9: cost basis termasuk fee beli (310.000)');
  perform public.uji_assert(
    (select avg_cost from public.portfolio_positions where instrument_id = v_ins) = 1550,
    'S9: harga pokok weighted average = 1.550');

  perform public.set_market_price(v_ins, 2500, 'manual', 'Input manual');
  perform public.uji_assert(
    (select market_value from public.portfolio_positions where instrument_id = v_ins) = 500000,
    'S9: nilai pasar = unit x harga terakhir');
  perform public.uji_assert(
    (select unrealized_pl from public.portfolio_positions where instrument_id = v_ins) = 190000,
    'S9: unrealized P/L = nilai pasar - cost basis');
  perform public.uji_assert(
    (select price_status from public.portfolio_positions where instrument_id = v_ins) = 'manual',
    'S9: harga manual berlabel manual (tidak diklaim live)');

  v_res := public.investment_sell(v_ins, current_date, 50, 3000, 5000, v_broker);
  perform public.uji_assert((v_res ->> 'realized_pl')::numeric = 67500,
    'S9: realized P/L jual sebagian (WA) = 67.500');
  perform public.uji_assert(
    (select units from public.portfolio_positions where instrument_id = v_ins) = 150,
    'S9: unit tersisa 150 setelah jual sebagian');
  perform public.uji_assert(
    (select cost_basis from public.portfolio_positions where instrument_id = v_ins) = 232500,
    'S9: cost basis tersisa konsisten WA (232.500, tanpa drift lot)');
  select balance into v_bal from public.account_balances where id = v_broker;
  perform public.uji_assert(v_bal = 1835000,
    'S9: hasil jual bersih masuk rekening broker');

  perform public.record_investment_income(v_ins, 'dividend', current_date, 25000, v_broker);
  select balance into v_bal from public.account_balances where id = v_broker;
  perform public.uji_assert(v_bal = 1860000, 'S9: dividen masuk rekening');
  perform public.uji_assert(
    (select cost_basis from public.portfolio_positions where instrument_id = v_ins) = 232500,
    'S9: dividen TIDAK mengubah cost basis (tidak double count)');

  begin
    perform public.investment_sell(v_ins, current_date, 151, 3000, 0, v_broker);
    perform public.uji_assert(false, 'S9b: jual melebihi unit harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S9b: jual melebihi unit dimiliki ditolak');
  end;

  -- Harga dibuat basi untuk S14.
  update public.market_prices
  set captured_at = now() - interval '10 days'
  where instrument_id = v_ins;
end $$;

-- ---- S10: utang pokok vs bunga ----
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_bca uuid := (select v from uji_vars where k = 'bca');
  v_debt uuid; v_bal numeric;
begin
  insert into public.debts
    (household_id, creditor, debt_type, initial_amount, interest_rate,
     tenor_months, monthly_payment, due_day, start_date)
  values (v_h, 'Bank Uji', 'bank', 6000000, 6, 12, 1000000, 10, current_date)
  returning id into v_debt;
  insert into uji_vars (k, v) values ('debt', v_debt) on conflict (k) do update set v = excluded.v;

  perform public.pay_debt(v_debt, current_date, 900000, 100000, v_bca);
  perform public.uji_assert(
    (select outstanding from public.debt_overview where id = v_debt) = 5100000,
    'S10: pokok mengurangi sisa utang; bunga tidak');
  perform public.uji_assert(
    (select paid_interest from public.debt_overview where id = v_debt) = 100000,
    'S10: bunga tercatat sebagai biaya terpisah');
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = 7300001,
    'S10: rekening berkurang pokok+bunga (8.300.001 - 1.000.000)');
  begin
    perform public.pay_debt(v_debt, current_date, 99999999, 0, v_bca);
    perform public.uji_assert(false, 'S10b: pokok melebihi sisa harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S10b: pokok melebihi sisa utang ditolak');
  end;
  perform public.pay_debt(v_debt, current_date, 5100000, 0, v_bca);
  perform public.uji_assert(
    (select status from public.debts where id = v_debt) = 'paid_off',
    'S10: utang lunas -> status paid_off');
end $$;

-- ---- S11 + S12: tujuan & net worth ----
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_goal uuid; v_nw record;
begin
  insert into public.financial_goals
    (household_id, name, target_amount, target_date, priority, account_id)
  values (v_h, 'DP Rumah', 50000000, current_date + 365, 1,
          (select v from uji_vars where k = 'goalacc'))
  returning id into v_goal;
  insert into uji_vars (k, n)
  select 'nw_before_goal', net_worth from public.household_net_worth where household_id = v_h
  on conflict (k) do update set n = excluded.n;
  perform public.contribute_goal(v_goal,
    (select v from uji_vars where k = 'bca'), 1000000, current_date);
  perform public.uji_assert(
    (select contributed from public.goal_progress where id = v_goal) = 1000000,
    'S11: kontribusi tujuan tercatat');
  perform public.uji_assert(
    (select net_worth from public.household_net_worth where household_id = v_h)
      = (select n from uji_vars where k = 'nw_before_goal'),
    'S11: kontribusi tujuan adalah transfer internal (net worth netral)');

  select * into v_nw from public.household_net_worth where household_id = v_h;
  -- Komponen diperiksa satu per satu terhadap sumbernya (bukan angka
  -- gabungan yang ditebak), agar rumus net worth yang teruji.
  perform public.uji_assert(
    v_nw.accounts_total = (select coalesce(sum(balance), 0) from public.account_balances
                           where household_id = v_h),
    'S12: komponen rekening net worth = jumlah saldo rekening');
  perform public.uji_assert(
    v_nw.investments_value = 375000,
    'S12: komponen investasi = nilai pasar posisi (150 x 2.500)');
  perform public.uji_assert(v_nw.debts_outstanding = 0,
    'S12: utang lunas tidak lagi mengurangi net worth');
  perform public.uji_assert(
    v_nw.net_worth = v_nw.accounts_total + v_nw.investments_value - v_nw.debts_outstanding,
    'S12: net worth = aset - liabilitas (dana darurat hanya di saldo rekeningnya, sekali)');
end $$;

-- ---- S14: notifikasi ----
do $$
declare v_h uuid := (select v from uji_vars where k = 'h1');
begin
  perform public.refresh_notifications(v_h);
  perform public.uji_assert(
    exists (select 1 from public.notifications
            where household_id = v_h and dedupe_key like 'ef:below:%'),
    'S14: notifikasi dana darurat di bawah target dibuat');
  perform public.uji_assert(
    exists (select 1 from public.notifications
            where household_id = v_h and dedupe_key like 'price:%'),
    'S14: notifikasi harga investasi basi dibuat');
  perform public.refresh_notifications(v_h);
  perform public.uji_assert(
    (select count(*) from public.notifications where household_id = v_h and dedupe_key like 'ef:below:%') = 1,
    'S14: refresh ulang tidak menggandakan notifikasi (dedupe)');
end $$;

-- ---- S15: void transaksi ----
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_tx uuid; v_inc_tx uuid;
begin
  select id into v_tx from public.transactions
  where household_id = v_h and type = 'expense' and status = 'active' limit 1;
  perform public.void_transaction(v_tx, 'Salah catat');
  perform public.uji_assert(
    (select coalesce(sum(spent), 0) from public.v_budget_usage
     where household_id = v_h and period = to_char(current_date, 'YYYY-MM')) = 0,
    'S15: void pengeluaran mengembalikan realisasi anggaran');
  select transaction_id into v_inc_tx from public.incomes
  where id = (select v from uji_vars where k = 'inc1');
  begin
    perform public.void_transaction(v_inc_tx, 'Coba void langsung');
    perform public.uji_assert(false, 'S15b: void transaksi income langsung harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S15b: transaksi terikat modul lain tidak bisa di-void bebas');
  end;
end $$;

-- ---- S16: audit log ----
do $$
begin
  perform public.uji_assert(
    (select count(*) from public.audit_logs
     where household_id = (select v from uji_vars where k = 'h1')
       and table_name = 'incomes') >= 3,
    'S16: perubahan pendapatan tercatat di audit log');
  perform public.uji_assert(
    (select count(*) from public.audit_logs
     where household_id = (select v from uji_vars where k = 'h1')) >= 20,
    'S16: audit log memuat banyak perubahan lintas modul');
end $$;

-- ---- S17: audit before/after + imutabilitas audit_logs (Phase 1) ----
do $$
declare v_cnt int;
begin
  -- Before/after: koreksi pendapatan (S7) menghasilkan baris audit
  -- 'update' dengan old_data DAN new_data terisi dan berbeda.
  perform public.uji_assert(
    exists (
      select 1 from public.audit_logs
      where household_id = (select v from uji_vars where k = 'h1')
        and table_name = 'incomes' and action = 'update'
        and old_data is not null and new_data is not null
        and old_data <> new_data),
    'S17: audit log menyimpan data sebelum & sesudah (before/after)');
  perform public.uji_assert(
    exists (
      select 1 from public.audit_logs
      where household_id = (select v from uji_vars where k = 'h1')
        and user_id = '11111111-1111-1111-1111-111111111111'::uuid
        and created_at is not null),
    'S17: audit log mencatat siapa & kapan (user_id + created_at)');
  -- Imutabilitas: role pengguna (authenticated) TIDAK bisa mengubah,
  -- menghapus, atau menyisipkan audit_logs secara langsung — hanya
  -- trigger SECURITY DEFINER yang menulis. Tanpa policy UPDATE/DELETE/
  -- INSERT, RLS membuat UPDATE/DELETE mengenai 0 baris dan INSERT
  -- ditolak dengan error.
  update public.audit_logs set action = 'insert'
  where household_id = (select v from uji_vars where k = 'h1');
  get diagnostics v_cnt = row_count;
  perform public.uji_assert(v_cnt = 0,
    'S17: pengguna TIDAK bisa UPDATE audit_logs (0 baris berubah)');
  delete from public.audit_logs
  where household_id = (select v from uji_vars where k = 'h1');
  get diagnostics v_cnt = row_count;
  perform public.uji_assert(v_cnt = 0,
    'S17: pengguna TIDAK bisa DELETE audit_logs (0 baris terhapus)');
  begin
    insert into public.audit_logs (household_id, table_name, action)
    values ((select v from uji_vars where k = 'h1'), 'incomes', 'insert');
    perform public.uji_assert(false, 'S17b: sisip audit langsung harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S17b: INSERT langsung ke audit_logs ditolak RLS');
  end;
end $$;

-- ---- S3b: sisa pembulatan (household 2, persentase 33.33/33.33/33.34) ----
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
do $$
declare
  v_h uuid; v_acc uuid; v_inc uuid; v_sum numeric; v_big numeric;
begin
  v_h := public.create_household('Keluarga Lain', 'istri', 'Ibu');
  insert into uji_vars (k, v) values ('h2', v_h) on conflict (k) do update set v = excluded.v;
  -- Sisakan 3 pos aktif dengan persentase berdesimal.
  update public.budget_categories set is_active = false
  where household_id = v_h and name not in
    ('Kebutuhan rumah tangga', 'Dana keamanan/darurat', 'Investasi');
  update public.budget_categories set percentage = 33.33
  where household_id = v_h and name in ('Kebutuhan rumah tangga', 'Dana keamanan/darurat');
  update public.budget_categories set percentage = 33.34
  where household_id = v_h and name = 'Investasi';
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Rekening Lain', 'joint', 'bersama', 0) returning id into v_acc;
  insert into public.incomes (household_id, date, source_name, recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Uji sisa', 'istri', 101, v_acc, 'uji-inc-sisa')
  returning id into v_inc;
  perform public.confirm_income(v_inc);
  select coalesce(sum(amount), 0) into v_sum
  from public.budget_allocations where income_id = v_inc and status = 'allocated';
  perform public.uji_assert(v_sum = 101,
    'S3b: total alokasi tetap persis 101 walau ada sisa pembulatan');
  select amount into v_big from public.budget_allocations a
  join public.budget_categories c on c.id = a.category_id
  where a.income_id = v_inc and c.name = 'Kebutuhan rumah tangga';
  perform public.uji_assert(v_big = 33.67,
    'S3b: pos prioritas tertinggi menyerap sisa pembulatan (33.66 + 0,01)');
  select amount into v_big from public.budget_allocations a
  join public.budget_categories c on c.id = a.category_id
  where a.income_id = v_inc and c.name = 'Investasi';
  perform public.uji_assert(v_big = 33.67,
    'S3b: pos terbesar kini hasil bulat biasa (33.67, bukan 33.68)');
end $$;

-- ---- S13: isolasi antar household ----
do $$
declare v_h1 uuid := (select v from uji_vars where k = 'h1');
begin
  perform public.uji_assert(
    (select count(*) from public.accounts where household_id = v_h1) = 0,
    'S13: pengguna household lain TIDAK bisa membaca rekening household 1 (RLS)');
  perform public.uji_assert(
    (select count(*) from public.incomes where household_id = v_h1) = 0,
    'S13: pendapatan household lain tidak terlihat');
  begin
    perform public.confirm_income((select v from uji_vars where k = 'inc1'));
    perform public.uji_assert(false, 'S13b: konfirmasi income household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S13b: RPC household lain ditolak (RLS)');
  end;
  begin
    insert into public.accounts (household_id, name, type, owner, opening_balance)
    values (v_h1, 'Rekening Bajakan', 'cash', 'bersama', 999);
    perform public.uji_assert(false, 'S13c: tulis langsung ke household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S13c: INSERT langsung ke data household lain ditolak RLS');
  end;
end $$;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$
begin
  perform public.uji_assert(
    (select count(*) from public.accounts
     where household_id = (select v from uji_vars where k = 'h1')) = 5,
    'S13: pasangan (anggota household sama) BISA membaca data household');
end $$;

-- ---- S18: status alokasi (Phase 2) + edit/batal pengeluaran ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_tunai uuid := (select v from uji_vars where k = 'tunai');
  v_cat uuid; v_tx uuid; v_bal numeric; v_bal0 numeric;
  v_period text := to_char(current_date, 'YYYY-MM');
begin
  -- partially_moved: Kebutuhan teralokasi 4.500.000,45; catat
  -- pengeluaran uji 150.000 (pengeluaran S6 sudah di-void oleh S15).
  select id into v_cat from public.budget_categories
  where household_id = v_h and name = 'Kebutuhan rumah tangga';
  select balance into v_bal0 from public.account_balances where id = v_tunai;
  insert into public.transactions
    (household_id, account_id, date, type, amount, category_id, actor, note, ref_type)
  values (v_h, v_tunai, current_date, 'expense', -150000, v_cat, 'istri',
          'Belanja uji S18', 'expense')
  returning id into v_tx;
  perform public.uji_assert(
    (select allocation_status from public.v_budget_usage
     where household_id = v_h and category_id = v_cat and period = v_period)
      = 'partially_moved',
    'S18: pos teralokasi + sebagian terpakai = partially_moved (sebagian dipindahkan)');
  -- allocated: Dana darurat teralokasi, belum ada pengeluaran berpos itu.
  select id into v_cat from public.budget_categories
  where household_id = v_h and name = 'Dana keamanan/darurat';
  perform public.uji_assert(
    (select allocation_status from public.v_budget_usage
     where household_id = v_h and category_id = v_cat and period = v_period)
      = 'allocated',
    'S18: pos teralokasi tanpa realisasi = allocated (teralokasi)');
  -- completed: belanjakan tepat sebesar alokasi Hiburan (5% x 10.000.001).
  select id into v_cat from public.budget_categories
  where household_id = v_h and name = 'Hiburan/sosial';
  insert into public.transactions
    (household_id, account_id, date, type, amount, category_id, actor, note, ref_type)
  values (v_h, v_tunai, current_date, 'expense', -500000.05, v_cat, 'bersama',
          'Uji status selesai', 'expense');
  perform public.uji_assert(
    (select allocation_status from public.v_budget_usage
     where household_id = v_h and category_id = v_cat and period = v_period)
      = 'completed',
    'S18: realisasi >= alokasi = completed (selesai)');
  -- unallocated: pos baru 0% belum menerima alokasi apa pun.
  insert into public.budget_categories (household_id, name, percentage, priority)
  values (v_h, 'Pos Uji Status', 0, 99) returning id into v_cat;
  perform public.uji_assert(
    (select allocation_status from public.v_budget_usage
     where household_id = v_h and category_id = v_cat and period = v_period)
      = 'unallocated',
    'S18: pos tanpa alokasi = unallocated (belum dialokasikan)');

  -- Edit pengeluaran uji: saldo & realisasi bergerak mengikuti nominal.
  select balance into v_bal0 from public.account_balances where id = v_tunai;
  update public.transactions set amount = -200000 where id = v_tx;
  select balance into v_bal from public.account_balances where id = v_tunai;
  perform public.uji_assert(v_bal = v_bal0 - 50000,
    'S18: edit nominal pengeluaran (150rb -> 200rb) mengurangi saldo tepat 50rb');
  perform public.uji_assert(
    exists (select 1 from public.audit_logs
            where table_name = 'transactions' and action = 'update'
              and record_id = v_tx and old_data is not null and new_data is not null),
    'S18: edit pengeluaran tercatat di audit_logs (before/after)');
  -- Batalkan: saldo pulih sebesar nominal terakhir pengeluaran uji.
  perform public.void_transaction(v_tx, 'Uji batal S18');
  select balance into v_bal from public.account_balances where id = v_tunai;
  perform public.uji_assert(v_bal = v_bal0 + 150000,
    'S18: batal pengeluaran mengembalikan saldo sepenuhnya');
end $$;

-- ---- S20: pemasukan sampingan (migrasi 0005) ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_bca uuid := (select v from uji_vars where k = 'bca');
  v_stream uuid; v_inc uuid; v_bal0 numeric; v_bal numeric; v_sum numeric;
begin
  insert into public.income_sources (household_id, name, recipient, kind)
  values (v_h, 'Freelance desain', 'istri', 'sampingan') returning id into v_stream;
  select balance into v_bal0 from public.account_balances where id = v_bca;
  insert into public.incomes
    (household_id, date, source_name, income_source_id, source_kind, recipient,
     amount, account_id, idempotency_key)
  values (v_h, current_date, 'Freelance desain', v_stream, 'sampingan', 'istri',
          2000000, v_bca, 'uji-side-1')
  returning id into v_inc;
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = v_bal0,
    'S20: entri sampingan DRAFT tidak memengaruhi saldo');
  perform public.confirm_income(v_inc);
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = v_bal0 + 2000000,
    'S20: sampingan terkonfirmasi menambah saldo rekening tujuan');
  select coalesce(sum(amount), 0) into v_sum
  from public.budget_allocations where income_id = v_inc and status = 'allocated';
  perform public.uji_assert(v_sum = 2000000,
    'S20: alokasi otomatis sampingan persis = nominalnya');
  perform public.uji_assert(
    (select coalesce(sum(amount), 0) from public.incomes
     where household_id = v_h and source_kind = 'sampingan'
       and income_source_id = v_stream and status = 'confirmed') = 2000000,
    'S20: total per stream cocok (2.000.000 terkonfirmasi)');
  perform public.uji_assert(
    (select coalesce(sum(amount), 0) from public.transactions
     where household_id = v_h and type = 'income' and status = 'active')
       >= 12000001,
    'S20: sampingan masuk total pendapatan household');
  perform public.correct_income(v_inc, 'Uji koreksi sampingan');
  select balance into v_bal from public.account_balances where id = v_bca;
  perform public.uji_assert(v_bal = v_bal0,
    'S20: koreksi sampingan membalik saldo dengan bersih');
  perform public.uji_assert(
    not exists (select 1 from public.budget_allocations
                where income_id = v_inc and status = 'allocated'),
    'S20: koreksi sampingan membalik seluruh alokasinya');
end $$;

-- ---- S21: Phase 3 — lot, nilai pencairan, posisi kosong, komponen EF ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_ins uuid;
begin
  -- Instrumen SBN dengan lot tidak berlaku + nilai pencairan manual.
  insert into public.investment_instruments
    (household_id, name, code, asset_type, owner, nominal_value, redemption_value)
  values (v_h, 'ORI Uji', 'ORI999', 'sbn', 'bersama', 1000000, 1000000)
  returning id into v_ins;
  -- Posisi kosong: view tidak crash, unit 0, avg_cost null, P/L aman.
  perform public.uji_assert(
    (select units from public.portfolio_positions where instrument_id = v_ins) = 0,
    'S21: posisi kosong berunit 0');
  perform public.uji_assert(
    (select avg_cost from public.portfolio_positions where instrument_id = v_ins) is null,
    'S21: posisi kosong avg_cost null (tanpa bagi nol)');
  perform public.uji_assert(
    (select redemption_value from public.portfolio_positions where instrument_id = v_ins) = 1000000
    and (select nominal_value from public.portfolio_positions where instrument_id = v_ins) = 1000000,
    'S21: nominal & nilai pencairan tersimpan terpisah dari nilai pasar');
  -- Lot saham: konfigurasi per instrumen tersimpan.
  insert into public.investment_instruments
    (household_id, name, code, asset_type, owner, unit_label, lot_size)
  values (v_h, 'Saham Lot Uji', 'LOTU', 'saham', 'suami', 'lembar', 100);
  perform public.uji_assert(
    (select lot_size from public.portfolio_positions
     where household_id = v_h and code = 'LOTU') = 100,
    'S21: ukuran lot per instrumen (100) terbaca di posisi');
  -- Komponen pengeluaran wajib: total sinkron -> target generated ikut.
  update public.emergency_funds
  set mandatory_components = '[{"label":"Listrik & air","amount":500000},{"label":"Makanan pokok","amount":1500000}]'::jsonb,
      monthly_mandatory_expenses = 2000000
  where household_id = v_h;
  perform public.uji_assert(
    (select target_amount from public.emergency_fund_status where household_id = v_h) = 12000000,
    'S21: target EF = total komponen (2.000.000) x 6');
  perform public.uji_assert(
    (select jsonb_array_length(mandatory_components) from public.emergency_fund_status
     where household_id = v_h) = 2,
    'S21: komponen wajib terbaca lewat view status');
end $$;

-- ---- S22: net worth hitungan manual + metode bunga per utang (Phase 4) ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid; v_acc uuid; v_ins uuid;
begin
  v_h := public.create_household('Keluarga NW', 'suami', 'Ayah NW');
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Rekening NW', 'joint', 'bersama', 5000000) returning id into v_acc;
  insert into public.investment_instruments (household_id, name, code, asset_type, owner, unit_label)
  values (v_h, 'Saham NW', 'NWX', 'saham', 'bersama', 'lembar') returning id into v_ins;
  perform public.investment_buy(v_ins, current_date, 100, 10000, 0, v_acc);
  perform public.set_market_price(v_ins, 12000, 'manual', 'Input manual');
  insert into public.debts
    (household_id, creditor, debt_type, initial_amount, interest_rate, tenor_months, interest_method)
  values (v_h, 'Bank NW', 'kpr', 2000000, 10, 24, 'anuitas');
  perform public.pay_debt(
    (select id from public.debts where household_id = v_h),
    current_date, 500000, 50000, v_acc);
  -- Hitungan manual: kas = 5.000.000 - 1.000.000 (beli) - 550.000 (cicilan)
  -- = 3.450.000; investasi nilai pasar = 100 x 12.000 = 1.200.000;
  -- sisa utang = 2.000.000 - 500.000 pokok = 1.500.000.
  -- Net worth = 3.450.000 + 1.200.000 - 1.500.000 = 3.150.000.
  perform public.uji_assert(
    (select accounts_total from public.household_net_worth where household_id = v_h) = 3450000,
    'S22: total rekening sesuai hitungan manual (3.450.000)');
  perform public.uji_assert(
    (select investments_value from public.household_net_worth where household_id = v_h) = 1200000,
    'S22: investasi dihitung dari NILAI PASAR (1.200.000), bukan modal');
  perform public.uji_assert(
    (select debts_outstanding from public.household_net_worth where household_id = v_h) = 1500000,
    'S22: sisa utang hanya berkurang oleh POKOK (bunga tidak mengurangi)');
  perform public.uji_assert(
    (select net_worth from public.household_net_worth where household_id = v_h) = 3150000,
    'S22: net worth sistem == hitungan manual (3.150.000), tanpa double count');
  perform public.uji_assert(
    (select interest_method from public.debt_overview where household_id = v_h) = 'anuitas',
    'S22: metode bunga per utang tersimpan & terbaca (anuitas)');
end $$;

-- ---- S23: SINKRONISASI antar permukaan (pass UI/UX) ----
-- Satu skenario, lalu angka yang sama dibandingkan di semua tempat
-- yang menampilkannya: ledger mentah vs view saldo vs usage vs dana
-- darurat vs posisi vs utang vs tujuan vs net worth.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid; v_main uuid; v_efacc uuid; v_ins uuid; v_cat uuid; v_period text := to_char(current_date, 'YYYY-MM');
begin
  v_h := public.create_household('Keluarga Sinkron', 'suami', 'Ayah S');
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Utama S', 'joint', 'bersama', 0) returning id into v_main;
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Darurat S', 'emergency', 'bersama', 0) returning id into v_efacc;

  -- Pendapatan utama 10jt + sampingan 1,5jt, keduanya terkonfirmasi.
  insert into public.incomes (household_id, date, source_name, recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Gaji S', 'suami', 10000000, v_main, 'sync-inc-1');
  perform public.confirm_income((select id from public.incomes where idempotency_key = 'sync-inc-1'));
  insert into public.income_sources (household_id, name, recipient, kind)
  values (v_h, 'Stream S', 'istri', 'sampingan');
  insert into public.incomes (household_id, date, source_name, income_source_id, source_kind, recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Stream S',
          (select id from public.income_sources where household_id = v_h and kind = 'sampingan'),
          'sampingan', 'istri', 1500000, v_main, 'sync-inc-2');
  perform public.confirm_income((select id from public.incomes where idempotency_key = 'sync-inc-2'));

  -- Dashboard & laporan membaca total yang sama dari ledger.
  perform public.uji_assert(
    (select coalesce(sum(amount), 0) from public.transactions
     where household_id = v_h and type = 'income' and status = 'active') = 11500000,
    'S23: total pendapatan ledger = 11.500.000 (utama + sampingan, satu sumber)');
  perform public.uji_assert(
    (select coalesce(sum(amount), 0) from public.incomes
     where household_id = v_h and source_kind = 'sampingan' and status = 'confirmed') = 1500000,
    'S23: total per stream sampingan = 1.500.000 (dashboard & laporan sama)');

  -- Alokasi: view usage == tabel alokasi == total pendapatan.
  perform public.uji_assert(
    (select coalesce(sum(allocated), 0) from public.v_budget_usage
     where household_id = v_h and period = v_period) = 11500000,
    'S23: total teralokasi di usage == total pendapatan terkonfirmasi');

  -- Pengeluaran berpos 1jt: usage spent == ledger expense.
  select id into v_cat from public.budget_categories
  where household_id = v_h and name = 'Kebutuhan rumah tangga';
  insert into public.transactions (household_id, account_id, date, type, amount, category_id, actor, note, ref_type)
  values (v_h, v_main, current_date, 'expense', -1000000, v_cat, 'suami', 'Belanja S', 'expense');
  perform public.uji_assert(
    (select spent from public.v_budget_usage
     where household_id = v_h and category_id = v_cat and period = v_period) = 1000000,
    'S23: realisasi pos di usage == pengeluaran ledger');

  -- Dana darurat: saldo status == mutasi EF; rekening penampung sama.
  update public.emergency_funds set account_id = v_efacc,
    monthly_mandatory_expenses = 1000000, multiplier = 6 where household_id = v_h;
  perform public.emergency_deposit(
    (select id from public.emergency_funds where household_id = v_h), v_main, 2000000, current_date);
  perform public.uji_assert(
    (select balance from public.emergency_fund_status where household_id = v_h) = 2000000
    and (select balance from public.account_balances where id = v_efacc) = 2000000,
    'S23: saldo dana darurat == saldo rekening penampungnya');

  -- Investasi: posisi == komponen net worth.
  insert into public.investment_instruments (household_id, name, code, asset_type, owner, unit_label)
  values (v_h, 'Saham S', 'SSX', 'saham', 'bersama', 'lembar') returning id into v_ins;
  perform public.investment_buy(v_ins, current_date, 100, 10000, 0, v_main);
  perform public.set_market_price(v_ins, 11000, 'manual', 'Input manual');
  perform public.uji_assert(
    (select market_value from public.portfolio_positions where instrument_id = v_ins) = 1100000
    and (select investments_value from public.household_net_worth where household_id = v_h) = 1100000,
    'S23: nilai pasar posisi == komponen investasi net worth');

  -- Utang: overview == komponen net worth.
  insert into public.debts (household_id, creditor, debt_type, initial_amount, interest_rate, interest_method)
  values (v_h, 'Bank S', 'bank', 3000000, 10, 'anuitas');
  perform public.pay_debt((select id from public.debts where household_id = v_h),
    current_date, 1000000, 25000, v_main);
  perform public.uji_assert(
    (select outstanding from public.debt_overview where household_id = v_h) = 2000000
    and (select debts_outstanding from public.household_net_worth where household_id = v_h) = 2000000,
    'S23: sisa utang overview == komponen utang net worth');

  -- Tujuan: progress dari kontribusi aktual.
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Penampung S', 'joint', 'bersama', 0);
  insert into public.financial_goals (household_id, name, target_amount, target_date, priority, account_id)
  values (v_h, 'Tujuan S', 5000000, current_date + 365, 1,
          (select id from public.accounts where household_id = v_h and name = 'Penampung S'));
  perform public.contribute_goal((select id from public.financial_goals where household_id = v_h),
    v_main, 500000, current_date);
  perform public.uji_assert(
    (select contributed from public.goal_progress where household_id = v_h and name = 'Tujuan S') = 500000
    and (select progress_pct from public.goal_progress where household_id = v_h and name = 'Tujuan S') = 10,
    'S23: kontribusi & progress tujuan konsisten (500rb / 5jt = 10%)');

  -- Identitas net worth: NW == jumlah saldo rekening + investasi - utang,
  -- dan saldo rekening == opening + mutasi ledger (rekonsiliasi silang).
  perform public.uji_assert(
    (select net_worth from public.household_net_worth where household_id = v_h)
      = (select accounts_total + investments_value - debts_outstanding
         from public.household_net_worth where household_id = v_h),
    'S23: identitas net worth konsisten antar komponennya');
  perform public.uji_assert(
    (select coalesce(sum(balance), 0) from public.account_balances where household_id = v_h)
      = (select accounts_total from public.household_net_worth where household_id = v_h),
    'S23: total rekening net worth == jumlah saldo per rekening');
end $$;

-- ---- S24: import jurnal (migrasi 0008) ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid; v_acc uuid; v_res jsonb; v_bal numeric;
  v_rows jsonb := '[
    {"date":"2026-01-05","note":"Gaji impor","in_amount":4000000,"out_amount":0},
    {"date":"2026-01-06","note":"Belanja impor","in_amount":0,"out_amount":250000,"category_name":"Kebutuhan rumah tangga"},
    {"date":"2026-01-06","note":"Belanja impor","in_amount":0,"out_amount":250000,"category_name":"Kebutuhan rumah tangga"},
    {"date":"","note":"Baris rusak","in_amount":1000,"out_amount":0},
    {"date":"2026-01-07","note":"Ambigue","in_amount":5000,"out_amount":5000}
  ]'::jsonb;
begin
  v_h := public.create_household('Keluarga Impor', 'suami', 'Ayah I');
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Rekening Impor', 'joint', 'bersama', 1000000) returning id into v_acc;

  v_res := public.import_journal(v_h, v_acc, 'jurnal-januari.csv', 'fp-uji', 'confirmed', v_rows);
  perform public.uji_assert((v_res ->> 'inserted')::int = 2,
    'S24: 2 baris tercatat (1 masuk terkonfirmasi + 1 keluar)');
  perform public.uji_assert((v_res ->> 'skipped')::int = 1,
    'S24: 1 baris duplikat di dalam batch dilewati');
  perform public.uji_assert((v_res ->> 'failed')::int = 2,
    'S24: 2 baris rusak/gagal ditandai (tanggal kosong, masuk+keluar)');
  select balance into v_bal from public.account_balances where id = v_acc;
  perform public.uji_assert(v_bal = 1000000 + 4000000 - 250000,
    'S24: saldo akhir cocok hitungan manual (4.750.000)');
  perform public.uji_assert(
    (select coalesce(sum(al.amount), 0) from public.budget_allocations al
     join public.incomes i on i.id = al.income_id
     where i.household_id = v_h and al.status = 'allocated') = 4000000,
    'S24: pendapatan impor terkonfirmasi memicu alokasi penuh');
  perform public.uji_assert(
    (select count(*) from public.import_batches where household_id = v_h) = 1,
    'S24: batch impor tercatat');
  perform public.uji_assert(
    (select count(*) from public.audit_logs
     where household_id = v_h and table_name = 'import_batches') >= 1,
    'S24: impor tercatat di audit log');

  -- Impor ulang file yang sama: semua baris valid menjadi duplikat.
  v_res := public.import_journal(v_h, v_acc, 'jurnal-januari.csv', 'fp-uji', 'confirmed', v_rows);
  perform public.uji_assert((v_res ->> 'inserted')::int = 0,
    'S24: impor ulang TIDAK mencatat apa pun');
  perform public.uji_assert((v_res ->> 'skipped')::int = 3,
    'S24: impor ulang melewati 3 baris (termasuk pendapatan terkonfirmasi)');
  select balance into v_bal from public.account_balances where id = v_acc;
  perform public.uji_assert(v_bal = 4750000,
    'S24: saldo tidak berubah setelah impor ulang');

  -- Mode draft: pendapatan tidak memengaruhi saldo.
  v_res := public.import_journal(v_h, v_acc, 'draft.csv', 'fp-uji', 'draft',
    '[{"date":"2026-01-08","note":"Draft impor","in_amount":900000,"out_amount":0}]'::jsonb);
  perform public.uji_assert((v_res ->> 'inserted')::int = 1,
    'S24: mode draft mencatat 1 pendapatan');
  select balance into v_bal from public.account_balances where id = v_acc;
  perform public.uji_assert(v_bal = 4750000,
    'S24: pendapatan draft impor tidak memengaruhi saldo');
end $$;

-- ---- S25: audit RLS menyeluruh + hardening (Phase 5) ----
do $$
declare v_bad int;
begin
  -- Setiap tabel public wajib RLS aktif (uji_vars = perancah tes, dikecualikan).
  select count(*) into v_bad
  from pg_tables t
  where t.schemaname = 'public' and not t.rowsecurity and t.tablename <> 'uji_vars';
  perform public.uji_assert(v_bad = 0, 'S25: SEMUA tabel public ber-RLS aktif');
  -- Setiap tabel wajib punya minimal satu policy.
  select count(*) into v_bad
  from information_schema.tables t
  where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
    and t.table_name <> 'uji_vars'
    and not exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = t.table_name);
  perform public.uji_assert(v_bad = 0, 'S25: SEMUA tabel punya policy RLS');
end $$;
-- Percobaan tulis lintas household pada tabel lain (utang & impor).
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
do $$
declare v_h1 uuid := (select v from uji_vars where k = 'h1');
begin
  begin
    insert into public.debts (household_id, creditor, debt_type, initial_amount)
    values (v_h1, 'Utang Bajakan', 'bank', 1000);
    perform public.uji_assert(false, 'S25: tulis utang household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S25: INSERT utang lintas household ditolak RLS');
  end;
  begin
    insert into public.import_batches (household_id, filename)
    values (v_h1, 'bajakan.csv');
    perform public.uji_assert(false, 'S25: tulis batch impor household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S25: INSERT batch impor lintas household ditolak RLS');
  end;
  begin
    update public.debts set creditor = 'Dibajak'
    where household_id = v_h1;
    perform public.uji_assert(
      (select count(*) from public.debts where household_id = v_h1 and creditor = 'Dibajak') = 0,
      'S25: UPDATE utang lintas household tidak berdampak (RLS)');
  end;
  -- Ledger bernilai 0 ditolak constraint 0009.
  begin
    insert into public.transactions (household_id, account_id, date, type, amount)
    values ((select v from uji_vars where k = 'h2'),
            (select id from public.accounts where household_id = (select v from uji_vars where k = 'h2') limit 1),
            current_date, 'expense', 0);
    perform public.uji_assert(false, 'S25: transaksi 0 harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S25: transaksi bernilai 0 ditolak constraint');
  end;
end $$;

-- ---- S26: Piutang (0010) — net worth netral, bayar sebagian, lunas ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid; v_acc uuid; v_r uuid; v_nw_before numeric; v_nw_after numeric;
  v_out numeric;
begin
  select v into v_h from uji_vars where k = 'h1';
  select id into v_acc from public.accounts where household_id = v_h limit 1;
  select net_worth into v_nw_before from public.household_net_worth
  where household_id = v_h;

  v_r := public.lend_money('Budi (uji)', 1000000, current_date,
    current_date + 30, v_acc, 'Talangan uji');
  perform public.uji_assert(
    (select outstanding from public.receivable_overview where id = v_r) = 1000000,
    'S26: piutang baru sisa 1.000.000');
  select net_worth into v_nw_after from public.household_net_worth
  where household_id = v_h;
  perform public.uji_assert(v_nw_after = v_nw_before,
    'S26: meminjamkan TIDAK mengubah net worth (rekening turun, piutang aset naik)');

  perform public.receive_receivable_payment(v_r, current_date, 400000, v_acc, null);
  select outstanding into v_out from public.receivable_overview where id = v_r;
  perform public.uji_assert(v_out = 600000, 'S26: bayar sebagian -> sisa 600.000');

  begin
    perform public.receive_receivable_payment(v_r, current_date, 700000, v_acc, null);
    perform public.uji_assert(false, 'S26: bayar melebihi sisa harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S26: bayar melebihi sisa piutang ditolak');
  end;

  perform public.receive_receivable_payment(v_r, current_date, 600000, v_acc, null);
  perform public.uji_assert(
    (select status from public.receivables where id = v_r) = 'paid_off',
    'S26: piutang lunas -> status paid_off');
  select net_worth into v_nw_after from public.household_net_worth
  where household_id = v_h;
  perform public.uji_assert(v_nw_after = v_nw_before,
    'S26: setelah lunas net worth kembali sama (tanpa dobel hitung)');
  perform public.uji_assert(
    (select receivables_outstanding from public.household_net_worth
     where household_id = v_h) = 0,
    'S26: komponen piutang di net worth kembali 0');
end $$;

-- ---- S27: Split bill (0010) — penyelesaian atomik + penjaga ----
do $$
declare
  v_h uuid; v_acc uuid; v_bill uuid; v_p1 uuid; v_p2 uuid; v_item uuid;
begin
  select v into v_h from uji_vars where k = 'h1';
  select id into v_acc from public.accounts where household_id = v_h limit 1;
  insert into public.split_bills (household_id, title, date, tax_pct, service_pct)
  values (v_h, 'Makan bersama (uji)', current_date, 10, 5)
  returning id into v_bill;
  insert into public.split_bill_participants (household_id, bill_id, name)
  values (v_h, v_bill, 'Pembayar') returning id into v_p1;
  insert into public.split_bill_participants (household_id, bill_id, name)
  values (v_h, v_bill, 'Teman') returning id into v_p2;
  update public.split_bills set payer_participant_id = v_p1 where id = v_bill;
  insert into public.split_bill_items (household_id, bill_id, name, amount)
  values (v_h, v_bill, 'Paket makan', 200000) returning id into v_item;
  insert into public.split_bill_shares (household_id, bill_id, item_id, participant_id, amount)
  values (v_h, v_bill, v_item, v_p1, 100000), (v_h, v_bill, v_item, v_p2, 100000);
  insert into public.split_bill_shares (household_id, bill_id, item_id, participant_id, amount)
  values (v_h, v_bill, null, v_p1, 15000), (v_h, v_bill, null, v_p2, 15000);

  begin
    perform public.settle_split_share(v_bill, v_p1, current_date, 1000, v_acc, null);
    perform public.uji_assert(false, 'S27: pembayar awal membayar diri sendiri harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S27: penyelesaian oleh pembayar awal ditolak');
  end;
  begin
    perform public.settle_split_share(v_bill, v_p2, current_date, 999999, v_acc, null);
    perform public.uji_assert(false, 'S27: penyelesaian melebihi bagian harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S27: penyelesaian melebihi sisa bagian ditolak');
  end;

  perform public.settle_split_share(v_bill, v_p2, current_date, 115000, v_acc, 'Lunas uji');
  perform public.uji_assert(
    (select status from public.split_bills where id = v_bill) = 'settled',
    'S27: semua peserta lunas -> tagihan settled');
  perform public.uji_assert(
    exists (select 1 from public.transactions
            where type = 'split_settlement' and ref_id = v_bill and amount = 115000),
    'S27: penyelesaian tercatat sebagai ledger split_settlement');
end $$;

-- ---- S28: Valas (0010) — saldo mata uang tetap, nilai IDR dari kurs ----
do $$
declare v_h uuid; v_acc uuid; v_idr numeric;
begin
  select v into v_h from uji_vars where k = 'h1';
  insert into public.accounts (household_id, name, type, owner, opening_balance, currency, fx_rate)
  values (v_h, 'USD Uji', 'personal', 'suami', 100, 'USD', 15500)
  returning id into v_acc;
  select balance_idr into v_idr from public.account_balances where id = v_acc;
  perform public.uji_assert(v_idr = 1550000,
    'S28: saldo 100 USD x kurs 15.500 = Rp1.550.000 di balance_idr');
  perform public.uji_assert(
    (select balance from public.account_balances where id = v_acc) = 100,
    'S28: saldo mata uang TIDAK berubah oleh kurs (tetap 100 USD)');
  insert into public.investment_instruments (household_id, name, asset_type)
  values (v_h, 'Bitcoin Uji', 'kripto');
  perform public.uji_assert(true, 'S28: instrumen kripto dapat dibuat');
end $$;

-- ---- S29: RLS tabel baru (0010) — isolasi lintas household ----
do $$
declare v_h1 uuid; v_count int;
begin
  select v into v_h1 from uji_vars where k = 'h1';
  -- Berpindah ke pengguna household lain (3333... = bukan anggota h1).
  perform set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
  select count(*) into v_count from public.receivables where household_id = v_h1;
  perform public.uji_assert(v_count = 0, 'S29: piutang household lain tidak terbaca (RLS)');
  select count(*) into v_count from public.split_bills where household_id = v_h1;
  perform public.uji_assert(v_count = 0, 'S29: patungan household lain tidak terbaca (RLS)');
  begin
    insert into public.receivables (household_id, borrower_name, amount, date, from_account_id)
    values (v_h1, 'Bajakan', 1000, current_date,
            (select id from public.accounts limit 1));
    perform public.uji_assert(false, 'S29: sisip piutang lintas household harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S29: INSERT piutang lintas household ditolak RLS');
  end;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
end $$;

-- ---- S19: kolom lampiran bukti (migrasi 0004) ----
do $$
begin
  perform public.uji_assert(
    exists (select 1 from information_schema.columns
            where table_schema = 'public' and table_name = 'transactions'
              and column_name = 'attachment_path'),
    'S19: kolom attachment_path tersedia (migrasi 0004)');
end $$;

-- ---- S30: Hardening 0011 — validasi rekening RPC + integritas baris ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid; v_acc uuid; v_inactive uuid; v_fx uuid; v_r uuid;
  v_b1 uuid; v_b2 uuid; v_pa uuid; v_pb uuid; v_item uuid;
begin
  select v into v_h from uji_vars where k = 'h1';
  select id into v_acc from public.accounts
  where household_id = v_h and currency = 'IDR' and is_active limit 1;
  select id into v_fx from public.accounts where household_id = v_h and name = 'USD Uji';
  insert into public.accounts (household_id, name, type, owner, opening_balance, is_active)
  values (v_h, 'Rekening Nonaktif Uji', 'personal', 'suami', 0, false)
  returning id into v_inactive;

  begin
    perform public.lend_money('Uji nonaktif', 1000, current_date, null, v_inactive, null);
    perform public.uji_assert(false, 'S30: lend dari rekening nonaktif harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: lend dari rekening nonaktif ditolak');
  end;
  begin
    perform public.lend_money('Uji valas', 1000, current_date, null, v_fx, null);
    perform public.uji_assert(false, 'S30: lend dari rekening valas harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: lend dari rekening valas (non-IDR) ditolak');
  end;
  begin
    perform public.lend_money('Uji tempo', 1000, current_date, current_date - 1, v_acc, null);
    perform public.uji_assert(false, 'S30: jatuh tempo sebelum tanggal piutang harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: jatuh tempo sebelum tanggal piutang ditolak');
  end;

  v_r := public.lend_money('Uji S30', 500000, current_date, current_date + 7, v_acc, null);
  begin
    perform public.receive_receivable_payment(v_r, current_date, 1000, v_fx, null);
    perform public.uji_assert(false, 'S30: receive ke rekening valas harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: receive ke rekening valas ditolak');
  end;
  begin
    perform public.receive_receivable_payment(v_r, current_date, 1000, v_inactive, null);
    perform public.uji_assert(false, 'S30: receive ke rekening nonaktif harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: receive ke rekening nonaktif ditolak');
  end;
  perform public.receive_receivable_payment(v_r, current_date, 500000, v_acc, null);
  perform public.uji_assert(
    (select status from public.receivables where id = v_r) = 'paid_off',
    'S30: receive sah ke rekening IDR aktif tetap lunas');

  v_r := public.lend_money('Uji S30b', 100000, current_date, null, v_acc, null);
  begin
    insert into public.receivable_payments (household_id, receivable_id, date, amount)
    values (v_h, v_r, current_date, 150000);
    perform public.uji_assert(false, 'S30: pembayaran langsung melebihi piutang harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: pembayaran langsung melebihi nominal piutang ditolak trigger');
  end;

  insert into public.split_bills (household_id, title, date, tax_pct, service_pct)
  values (v_h, 'Uji S30 A', current_date, 10, 0) returning id into v_b1;
  insert into public.split_bills (household_id, title, date, tax_pct, service_pct)
  values (v_h, 'Uji S30 B', current_date, 10, 0) returning id into v_b2;
  insert into public.split_bill_participants (household_id, bill_id, name)
  values (v_h, v_b1, 'Peserta A') returning id into v_pa;
  insert into public.split_bill_participants (household_id, bill_id, name)
  values (v_h, v_b2, 'Peserta B') returning id into v_pb;
  insert into public.split_bill_items (household_id, bill_id, name, amount)
  values (v_h, v_b1, 'Item A', 100000) returning id into v_item;
  begin
    perform public.settle_split_share(v_b1, v_pb, current_date, 1000, v_acc, null);
    perform public.uji_assert(false, 'S30: settle peserta tagihan lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: settle dengan peserta dari tagihan lain ditolak');
  end;
  begin
    insert into public.split_bill_shares (household_id, bill_id, item_id, participant_id, amount)
    values (v_h, v_b1, v_item, v_pa, 100001);
    perform public.uji_assert(false, 'S30: bagian per item melebihi item harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: bagian per item melebihi nominal item ditolak trigger');
  end;
  begin
    insert into public.split_bill_shares (household_id, bill_id, item_id, participant_id, amount)
    values (v_h, v_b1, null, v_pa, 10001);
    perform public.uji_assert(false, 'S30: bagian pajak melebihi pajak tagihan harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: bagian pajak/service melebihi plafon tagihan ditolak trigger');
  end;
  insert into public.split_bill_shares (household_id, bill_id, item_id, participant_id, amount)
  values (v_h, v_b1, v_item, v_pa, 100000);
  insert into public.split_bill_shares (household_id, bill_id, item_id, participant_id, amount)
  values (v_h, v_b1, null, v_pa, 10000);
  perform public.uji_assert(true, 'S30: bagian sah (item + pajak persis) diterima trigger');

  begin
    insert into public.entry_reactions (household_id, ref_id, user_id, emoji)
    values (v_h, v_r, '22222222-2222-2222-2222-222222222222', '❤️');
    perform public.uji_assert(false, 'S30: reaksi atas nama pasangan harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: reaksi atas nama pengguna lain ditolak RLS');
  end;
  insert into public.entry_reactions (household_id, ref_id, user_id, emoji)
  values (v_h, v_r, '11111111-1111-1111-1111-111111111111', '❤️');
  perform public.uji_assert(
    (select count(*) from public.entry_reactions where household_id = v_h and ref_id = v_r) = 1,
    'S30: reaksi milik sendiri tersimpan & terbaca');
end $$;

-- receive/settle ke rekening household LAIN (id diambil saat jadi pemiliknya).
do $$
begin
  perform set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
  insert into uji_vars (k, v)
  select 'acc_h2', id from public.accounts
  where household_id = (select v from uji_vars where k = 'h2') limit 1
  on conflict (k) do update set v = excluded.v;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
end $$;
do $$
declare
  v_h uuid; v_acc uuid; v_r uuid; v_other uuid; v_bill uuid; v_part uuid;
begin
  select v into v_h from uji_vars where k = 'h1';
  select v into v_other from uji_vars where k = 'acc_h2';
  select id into v_acc from public.accounts
  where household_id = v_h and currency = 'IDR' and is_active limit 1;
  v_r := public.lend_money('Uji S30c', 200000, current_date, null, v_acc, null);
  begin
    perform public.receive_receivable_payment(v_r, current_date, 1000, v_other, null);
    perform public.uji_assert(false, 'S30: receive ke rekening household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: receive ke rekening household lain ditolak');
  end;
  select id into v_bill from public.split_bills where household_id = v_h and title = 'Uji S30 A';
  select id into v_part from public.split_bill_participants where bill_id = v_bill limit 1;
  begin
    perform public.settle_split_share(v_bill, v_part, current_date, 1000, v_other, null);
    perform public.uji_assert(false, 'S30: settle ke rekening household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S30: settle ke rekening household lain ditolak');
  end;
end $$;

-- ---- S31: Backup & Pulihkan di dalam aplikasi (0012) ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_h2 uuid := (select v from uji_vars where k = 'h2');
  v_payload jsonb;
  v_tx_before int;
  v_bal_before numeric;
  v_nw_before numeric;
  v_audit_before int;
  v_junk uuid;
begin
  select count(*) into v_tx_before from public.transactions where household_id = v_h;
  select coalesce(sum(balance), 0) into v_bal_before
    from public.account_balances where household_id = v_h;
  select net_worth into v_nw_before
    from public.household_net_worth where household_id = v_h;

  v_payload := public.export_household_backup(v_h);
  perform public.uji_assert(v_payload ->> 'kind' = 'cashflow-backup',
    'S31: ekspor berjenis cashflow-backup');
  perform public.uji_assert(jsonb_typeof(v_payload -> 'tables' -> 'transactions') = 'array',
    'S31: ekspor memuat tabel transaksi');

  -- Mutasi setelah ekspor: rekening sampah + nama pasangan sementara.
  insert into public.accounts (household_id, name, type, owner, opening_balance)
  values (v_h, 'Rekening Sampah S31', 'personal', 'suami', 777000)
  returning id into v_junk;
  insert into public.household_settings (household_id, husband_name)
  values (v_h, 'NamaSementara')
  on conflict (household_id) do update set husband_name = 'NamaSementara';

  perform public.restore_household_backup(v_h, v_payload);
  perform public.uji_assert(
    not exists (select 1 from public.accounts where id = v_junk),
    'S31: restore menghapus data yang tidak ada di backup');
  perform public.uji_assert(
    (select count(*) from public.transactions where household_id = v_h) = v_tx_before,
    'S31: jumlah transaksi kembali seperti snapshot');
  perform public.uji_assert(
    (select coalesce(sum(balance), 0) from public.account_balances where household_id = v_h) = v_bal_before,
    'S31: total saldo rekening kembali persis');
  perform public.uji_assert(
    (select net_worth from public.household_net_worth where household_id = v_h) = v_nw_before,
    'S31: kekayaan bersih kembali persis');
  perform public.uji_assert(
    (select target_amount from public.emergency_funds where household_id = v_h)
      = (select monthly_mandatory_expenses * multiplier from public.emergency_funds where household_id = v_h),
    'S31: target dana darurat (kolom generated) terhitung ulang dengan benar');
  perform public.uji_assert(
    (select count(*) from public.audit_logs
      where household_id = v_h and table_name = 'backup') >= 1,
    'S31: peristiwa restore tercatat satu baris di audit trail');

  -- Trigger audit harus aktif lagi setelah restore.
  select count(*) into v_audit_before from public.audit_logs where household_id = v_h;
  insert into public.transactions (household_id, account_id, date, type, amount, note, created_by)
  select v_h, id, current_date, 'expense', -1000, 'Uji audit pasca-restore',
         '11111111-1111-1111-1111-111111111111'
    from public.accounts where household_id = v_h and currency = 'IDR' limit 1;
  perform public.uji_assert(
    (select count(*) from public.audit_logs where household_id = v_h) > v_audit_before,
    'S31: trigger audit aktif kembali setelah restore');

  begin
    perform public.restore_household_backup(v_h, jsonb_set(v_payload, '{kind}', '"bukan-backup"'));
    perform public.uji_assert(false, 'S31: restore kind salah harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S31: restore dengan kind salah ditolak');
  end;
  begin
    perform public.restore_household_backup(v_h, jsonb_set(v_payload, '{household_id}', to_jsonb(v_h2::text)));
    perform public.uji_assert(false, 'S31: restore file household lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S31: restore file milik household lain ditolak');
  end;
  begin
    perform public.restore_household_backup(v_h2, jsonb_set(v_payload, '{household_id}', to_jsonb(v_h2::text)));
    perform public.uji_assert(false, 'S31: restore ke household orang lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S31: restore ke household bukan anggota ditolak');
  end;
  begin
    perform public.export_household_backup(v_h2);
    perform public.uji_assert(false, 'S31: ekspor household orang lain harus gagal');
  exception when others then
    perform public.uji_assert(true, 'S31: ekspor household bukan anggota ditolak');
  end;
end $$;

-- ---- S32: SEMUA BISA DIEDIT (0013) ----
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_h2 uuid := (select v from uji_vars where k = 'h2');
  v_bca uuid := (select v from uji_vars where k = 'bca');
  v_tunai uuid := (select v from uji_vars where k = 'tunai');
  v_broker uuid := (select v from uji_vars where k = 'broker');
  v_goalacc uuid := (select v from uji_vars where k = 'goalacc');
  v_other_acc uuid := (select v from uji_vars where k = 'acc_h2');
  v_member uuid; v_acc uuid; v_cat uuid; v_parent uuid; v_src uuid;
  v_inc uuid; v_tx uuid; v_transfer uuid; v_rec uuid; v_fund uuid;
  v_etx uuid; v_wtx uuid; v_goal uuid; v_goal_tr uuid; v_ins uuid;
  v_buy uuid; v_sell uuid; v_inv_inc uuid; v_price uuid;
  v_debt uuid; v_debt_pay uuid; v_recv uuid; v_recv_pay uuid;
  v_bill uuid; v_settle uuid; v_batch uuid;
  v_num numeric; v_num2 numeric; v_count int; v_res jsonb;
  v_bal_before numeric;
begin
  -- Pengaturan: household, anggota, nama pasangan/hari gajian.
  perform public.edit_household(v_h, 'Keluarga Uji Diedit');
  select id into v_member from public.household_members
  where household_id = v_h and role = 'istri';
  perform public.edit_household_member(v_member, 'istri', 'Bunda Diedit');
  perform public.edit_household_settings(v_h, 27, 'Ayah Diedit', 'Bunda Diedit');
  perform public.uji_assert(
    (select name from public.households where id = v_h) = 'Keluarga Uji Diedit'
    and (select payday_day from public.household_settings where household_id = v_h) = 27
    and (select husband_name from public.household_settings where household_id = v_h) = 'Ayah Diedit',
    'S32: pengaturan household/anggota/nama pasangan bisa diedit');

  -- Rekening valas: saldo awal, kurs, nama.
  insert into public.accounts
    (household_id, name, type, owner, opening_balance, currency, fx_rate)
  values (v_h, 'USD Uji', 'personal', 'suami', 10, 'USD', 16000)
  returning id into v_acc;
  perform public.edit_account(v_acc, 'USD Uji Diedit', 'personal', 'istri',
    'Bank Uji', 12, 'USD', 17000, true);
  perform public.uji_assert(
    (select balance_idr from public.account_balances where id = v_acc) = 204000,
    'S32: edit rekening (saldo awal 12 x kurs 17.000 = 204.000)');

  -- Anggaran: subpos, prioritas, warna, limit; siklus ditolak.
  select id into v_parent from public.budget_categories
  where household_id = v_h and name = 'Kebutuhan rumah tangga';
  insert into public.budget_categories
    (household_id, name, percentage, priority, color)
  values (v_h, 'Subpos Uji', 0, 99, '#000000') returning id into v_cat;
  perform public.edit_budget_category(v_cat, 'Subpos Uji Diedit', v_parent,
    0, 3, 750000, '#123456', 'wallet', true);
  perform public.uji_assert(
    exists (select 1 from public.budget_categories where id = v_cat
      and parent_id = v_parent and priority = 3 and color = '#123456'
      and spending_limit = 750000),
    'S32: edit pos/subpos/prioritas/warna/limit anggaran');
  begin
    perform public.edit_budget_category(v_parent, 'Kebutuhan rumah tangga',
      v_cat, 45, 1, null, '#059669', null, true);
    perform public.uji_assert(false, 'S32: siklus induk anggaran harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: siklus induk anggaran ditolak');
  end;

  -- Stream sampingan + pendapatan: draft -> terkonfirmasi -> edit
  -- nominal/rekening/bulan -> draft -> terkonfirmasi lagi.
  insert into public.income_sources (household_id, name, recipient, kind)
  values (v_h, 'Freelance Uji', 'istri', 'sampingan') returning id into v_src;
  insert into public.incomes
    (household_id, date, source_name, income_source_id, source_kind,
     recipient, amount, account_id, idempotency_key)
  values (v_h, current_date, 'Freelance Uji', v_src, 'sampingan', 'istri',
          1000001, v_bca, 'uji-s32-inc')
  returning id into v_inc;
  v_res := public.edit_income(v_inc, current_date, 'Freelance Uji', v_src,
    'istri', 1000001, v_bca, 'confirmed', 'awal');
  select coalesce(sum(amount), 0) into v_num from public.budget_allocations
  where income_id = v_inc and status = 'allocated';
  perform public.uji_assert(v_num = 1000001,
    'S32: edit status draft->terkonfirmasi mengalokasikan persis 1.000.001');
  perform public.edit_income_source(v_src, 'Freelance Diedit', 'bersama',
    'sampingan', true);
  perform public.uji_assert(
    (select source_name from public.incomes where id = v_inc) = 'Freelance Diedit',
    'S32: rename stream memperbarui snapshot entri sampingan');
  perform public.edit_income(v_inc,
    (date_trunc('month', current_date) - interval '1 month')::date,
    'Freelance Diedit', v_src, 'bersama', 2000000, v_tunai,
    'confirmed', 'diedit');
  select coalesce(sum(a.amount), 0) into v_num
  from public.budget_allocations a
  join public.budget_periods p on p.id = a.period_id
  where a.income_id = v_inc and a.status = 'allocated'
    and p.period = to_char(current_date - interval '1 month', 'YYYY-MM');
  select amount into v_num2 from public.transactions
  where id = (select transaction_id from public.incomes where id = v_inc);
  perform public.uji_assert(v_num = 2000000 and v_num2 = 2000000,
    'S32: edit pendapatan terkonfirmasi membangun ulang alokasi + ledger');
  perform public.edit_income(v_inc, current_date, 'Freelance Diedit', v_src,
    'bersama', 2000000, v_tunai, 'draft', 'jadi draft');
  perform public.uji_assert(
    not exists (select 1 from public.budget_allocations where income_id = v_inc)
    and (select status from public.transactions
         where id = (select transaction_id from public.incomes where id = v_inc)) = 'voided',
    'S32: edit terkonfirmasi->draft menghapus alokasi dan mem-void ledger');
  perform public.edit_income(v_inc, current_date, 'Freelance Diedit', v_src,
    'bersama', 2000000, v_tunai, 'confirmed', 'final');
  begin
    perform public.edit_income(v_inc, current_date, 'Freelance Diedit', v_src,
      'bersama', 2000000, v_other_acc, 'confirmed', 'lintas');
    perform public.uji_assert(false, 'S32: edit pendapatan ke rekening household lain harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: edit pendapatan lintas household ditolak');
  end;

  -- Pengeluaran + penyesuaian bebas.
  insert into public.transactions
    (household_id, account_id, date, type, amount, category_id, actor, note, ref_type)
  values (v_h, v_bca, current_date, 'expense', -100000, v_cat, 'suami',
          'Belanja S32', 'expense')
  returning id into v_tx;
  perform public.edit_free_transaction(v_tx, current_date, 'expense', -125000,
    v_tunai, v_parent, 'istri', 'Belanja S32 diedit', null, 'active');
  perform public.uji_assert(
    exists (select 1 from public.transactions where id = v_tx
      and amount = -125000 and account_id = v_tunai and category_id = v_parent),
    'S32: edit pengeluaran (nominal/rekening/kategori/pelaku)');
  insert into public.transactions
    (household_id, account_id, date, type, amount, note)
  values (v_h, v_bca, current_date, 'adjustment', 5000, 'Penyesuaian S32')
  returning id into v_tx;
  perform public.edit_free_transaction(v_tx, current_date, 'adjustment', -7000,
    v_bca, null, 'bersama', 'Penyesuaian S32 diedit', null, 'active');
  perform public.uji_assert(
    (select amount from public.transactions where id = v_tx) = -7000,
    'S32: edit penyesuaian saldo bertanda');

  -- Transfer internal.
  v_transfer := public.create_transfer(v_bca, v_tunai, 100000, current_date,
    'Transfer S32', 'internal');
  perform public.edit_transfer(v_transfer, v_tunai, v_bca, 175000,
    current_date, 'Transfer S32 diedit');
  select coalesce(sum(amount), 0), count(*) into v_num, v_count
  from public.transactions where transfer_id = v_transfer and status = 'active';
  perform public.uji_assert(v_num = 0 and v_count = 2
    and exists (select 1 from public.transactions
      where transfer_id = v_transfer and account_id = v_tunai and amount = -175000)
    and exists (select 1 from public.transactions
      where transfer_id = v_transfer and account_id = v_bca and amount = 175000),
    'S32: edit transfer memperbarui dua baris ledger berpasangan');

  -- Berulang sampingan (kind kini sah di database).
  insert into public.recurring_transactions
    (household_id, kind, name, amount, account_id, income_source_id,
     person, frequency, next_date)
  values (v_h, 'sampingan', 'Freelance Diedit', 300000, v_tunai, v_src,
          'bersama', 'monthly', current_date + 7)
  returning id into v_rec;
  perform public.edit_recurring_transaction(v_rec, 'sampingan',
    'Freelance Diedit', 450000, null, v_bca, v_src, 'istri', 'weekly',
    current_date + 3, true);
  perform public.uji_assert(
    exists (select 1 from public.recurring_transactions where id = v_rec
      and amount = 450000 and frequency = 'weekly' and account_id = v_bca),
    'S32: edit jadwal berulang sampingan');

  -- Dana darurat: konfigurasi komponen + setoran/penarikan.
  select id into v_fund from public.emergency_funds where household_id = v_h;
  perform public.edit_emergency_config(v_fund, 2500000, 6, null,
    '[{"label":"Makan","amount":1500000},{"label":"Tagihan","amount":1000000}]'::jsonb);
  perform public.uji_assert(
    (select target_amount from public.emergency_funds where id = v_fund) = 15000000,
    'S32: edit konfigurasi dana darurat (target 6 x 2.500.000)');
  -- Pulihkan rekening penampung yang dipakai skenario sebelumnya.
  update public.emergency_funds
  set account_id = (select v from uji_vars where k = 'efacc') where id = v_fund;
  select balance into v_bal_before from public.emergency_fund_status where id = v_fund;
  v_etx := public.emergency_deposit(v_fund, v_bca, 500000, current_date);
  perform public.edit_emergency_transaction(v_etx, 'deposit', 600000,
    current_date, null, v_tunai);
  v_wtx := public.emergency_withdraw(v_fund, v_bca, 100000, current_date,
    'Kebutuhan S32');
  perform public.edit_emergency_transaction(v_wtx, 'withdrawal', 150000,
    current_date, 'Kebutuhan S32 diedit', v_tunai);
  select balance into v_num from public.emergency_fund_status where id = v_fund;
  perform public.uji_assert(v_num = v_bal_before + 450000,
    'S32: edit setoran/penarikan dana darurat (+600.000 -150.000)');
  begin
    perform public.edit_emergency_transaction(v_etx, 'deposit', 100000,
      current_date - 30, null, v_tunai);
    perform public.uji_assert(false, 'S32: edit yang membuat saldo darurat negatif harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: edit dana darurat negatif kronologis ditolak');
  end;

  -- Tujuan + kontribusi.
  insert into public.financial_goals
    (household_id, name, target_amount, priority, account_id, status)
  values (v_h, 'Tujuan S32', 5000000, 2, v_goalacc, 'active')
  returning id into v_goal;
  v_goal_tr := public.contribute_goal(v_goal, v_bca, 300000, current_date);
  perform public.edit_goal(v_goal, 'Tujuan S32 Diedit', 6000000,
    current_date + 365, 1, v_parent, v_goalacc, 'active');
  perform public.edit_goal_contribution(v_goal_tr, v_goal, v_tunai, 400000,
    current_date, 'Kontribusi S32 diedit');
  perform public.uji_assert(
    (select contributed from public.goal_progress where id = v_goal) = 400000
    and (select target_amount from public.financial_goals where id = v_goal) = 6000000,
    'S32: edit tujuan + kontribusi (terkumpul 400.000)');

  -- Investasi: kepemilikan saham langsung, tanpa beli satu per satu.
  insert into public.investment_instruments
    (household_id, name, code, asset_type, owner, platform, unit_label, lot_size)
  values (v_h, 'Saham Uji', 'UJI', 'saham', 'bersama', 'Broker Uji', 'lembar', 100)
  returning id into v_ins;
  select balance into v_bal_before from public.account_balances where id = v_broker;
  v_res := public.set_investment_holding(v_ins, 1000, 8500, null,
    current_date, 'Sudah dimiliki');
  perform public.uji_assert(
    (v_res ->> 'units')::numeric = 1000
    and (v_res ->> 'cost_basis')::numeric = 8500000
    and (v_res ->> 'avg_cost')::numeric = 8500,
    'S32: kepemilikan langsung 1.000 lembar x 8.500 = modal 8.500.000');
  perform public.uji_assert(
    (select balance from public.account_balances where id = v_broker) = v_bal_before,
    'S32: menetapkan kepemilikan tidak mengubah saldo rekening');
  v_price := public.set_market_price(v_ins, 10000, 'manual', 'Input manual');
  select market_value, unrealized_pl into v_num, v_num2
  from public.portfolio_positions where instrument_id = v_ins;
  perform public.uji_assert(v_num = 10000000 and v_num2 = 1500000,
    'S32: nilai pasar 10.000.000 dan P/L belum terealisasi 1.500.000');
  -- Ulangi penetapan: target baru menggantikan, tidak menggandakan.
  v_res := public.set_investment_holding(v_ins, 1200, null, 9600000,
    current_date, 'Koreksi kepemilikan');
  perform public.uji_assert(
    (v_res ->> 'units')::numeric = 1200
    and (v_res ->> 'cost_basis')::numeric = 9600000
    and (v_res ->> 'avg_cost')::numeric = 8000,
    'S32: penetapan ulang kepemilikan tidak menggandakan (1.200 x 8.000)');
  -- Beli/jual sesudahnya tetap berjalan di atas kepemilikan itu.
  v_buy := public.investment_buy(v_ins, current_date, 100, 9000, 10000, v_broker);
  v_res := public.investment_sell(v_ins, current_date, 300, 11000, 5000, v_broker);
  v_sell := (v_res ->> 'investment_transaction_id')::uuid;
  select units, cost_basis into v_num, v_num2
  from public.portfolio_positions where instrument_id = v_ins;
  perform public.uji_assert(v_num = 1000 and v_num2 = 8084615.38,
    'S32: beli/jual setelah kepemilikan langsung konsisten (weighted average)');
  -- Edit transaksi beli lama: replay menghitung ulang semuanya.
  perform public.edit_investment_transaction(v_buy, v_ins, 'buy',
    current_date, 200, 9000, 10000, null, v_broker, 'Beli diedit');
  select units, cost_basis into v_num, v_num2
  from public.portfolio_positions where instrument_id = v_ins;
  perform public.uji_assert(v_num = 1100 and v_num2 = 8965000,
    'S32: edit beli lama -> 1.100 lembar, modal 8.965.000');
  perform public.uji_assert(
    (select realized_pl from public.investment_transactions where id = v_sell) = 850000,
    'S32: realized P/L penjualan dihitung ulang (850.000)');
  begin
    perform public.edit_investment_transaction(v_sell, v_ins, 'sell',
      current_date, 1500, 11000, 5000, null, v_broker, 'Oversell');
    perform public.uji_assert(false, 'S32: edit jual melebihi unit harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: oversell lewat edit ditolak');
  end;
  perform public.uji_assert(
    (select units from public.portfolio_positions where instrument_id = v_ins) = 1100,
    'S32: keadaan tidak berubah setelah edit oversell ditolak');
  perform public.edit_investment_instrument(v_ins, 'Saham Uji Diedit', 'UJI',
    'saham', 'istri', 'Broker Lain', 'lembar', null, 100, null, true);
  v_inv_inc := public.record_investment_income(v_ins, 'dividend',
    current_date, 100000, v_broker);
  perform public.edit_investment_income(v_inv_inc, v_ins, 'dividend',
    current_date, 150000, v_tunai, 'Dividen diedit');
  perform public.uji_assert(
    exists (select 1 from public.transactions t
      join public.investment_income ii on ii.transaction_id = t.id
      where ii.id = v_inv_inc and t.amount = 150000 and t.account_id = v_tunai),
    'S32: edit dividen memperbarui ledger');
  perform public.edit_market_price(v_price, 12000, 'manual',
    'Input manual diedit', now());
  select market_value, unrealized_pl into v_num, v_num2
  from public.portfolio_positions where instrument_id = v_ins;
  perform public.uji_assert(v_num = 13200000 and v_num2 = 4235000,
    'S32: edit harga pasar -> nilai 13.200.000, P/L 4.235.000');
  -- Nolkan kepemilikan lewat target, lalu pulihkan untuk audit.
  v_res := public.set_investment_holding(v_ins, 0, 0, 0, current_date, 'Nol');
  perform public.uji_assert((v_res ->> 'units')::numeric = 0,
    'S32: kepemilikan dapat dinolkan');
  perform public.set_investment_holding(v_ins, 1100, null, 8965000,
    current_date, 'Pulihkan');

  -- Utang + pembayaran.
  insert into public.debts
    (household_id, creditor, debt_type, initial_amount, interest_rate,
     interest_method, tenor_months, monthly_payment, due_day, start_date,
     payment_account_id)
  values (v_h, 'Bank S32', 'bank', 1000000, 6, 'anuitas', 12, 90000, 10,
          current_date, v_bca)
  returning id into v_debt;
  v_debt_pay := public.pay_debt(v_debt, current_date, 400000, 50000, v_bca);
  perform public.edit_debt(v_debt, 'Bank S32 Diedit', 'bank', 900000, 5,
    'efektif', 10, 95000, 12, current_date, v_tunai, 'diedit');
  perform public.edit_debt_payment(v_debt_pay, v_debt, current_date, 900000,
    0, v_tunai, 'Lunas diedit');
  perform public.uji_assert(
    (select status from public.debts where id = v_debt) = 'paid_off'
    and (select outstanding from public.debt_overview where id = v_debt) = 0,
    'S32: edit utang + pembayaran melunasi utang');
  begin
    perform public.edit_debt_payment(v_debt_pay, v_debt, current_date, 900001,
      0, v_tunai, 'lebih');
    perform public.uji_assert(false, 'S32: pokok melebihi nominal utang harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: edit pembayaran utang berlebih ditolak');
  end;

  -- Piutang + pembayaran.
  v_recv := public.lend_money('Peminjam S32', 500000, current_date,
    current_date + 30, v_bca, 'talangan');
  v_recv_pay := public.receive_receivable_payment(v_recv, current_date,
    200000, v_bca, 'sebagian');
  perform public.edit_receivable(v_recv, 'Peminjam S32 Diedit', 600000,
    current_date, current_date + 45, v_tunai, 'diedit');
  perform public.edit_receivable_payment(v_recv_pay, v_recv, current_date,
    600000, v_tunai, 'lunas diedit');
  perform public.uji_assert(
    (select status from public.receivables where id = v_recv) = 'paid_off'
    and (select outstanding from public.receivable_overview where id = v_recv) = 0,
    'S32: edit piutang + pembayaran melunasi piutang');
  begin
    perform public.edit_receivable(v_recv, 'Peminjam S32 Diedit', 599999,
      current_date, current_date + 45, v_tunai, 'kurang');
    perform public.uji_assert(false, 'S32: nominal piutang di bawah diterima harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: edit piutang di bawah total diterima ditolak');
  end;

  -- Patungan: buat atomik, selesaikan, edit tagihan, edit penyelesaian.
  v_bill := public.create_split_bill(v_h, jsonb_build_object(
    'title', 'Patungan S32', 'date', current_date::text,
    'tax_pct', 10, 'service_pct', 0, 'payer_index', 0,
    'payer_person', 'suami', 'expense_account_id', v_bca,
    'expense_category_id', v_parent,
    'participants', jsonb_build_array(
      jsonb_build_object('name', 'A S32'),
      jsonb_build_object('name', 'B S32'),
      jsonb_build_object('name', 'C S32')),
    'items', jsonb_build_array(
      jsonb_build_object('name', 'Item 1', 'amount', 100000),
      jsonb_build_object('name', 'Item 2', 'amount', 50000)),
    'shares', jsonb_build_array(
      jsonb_build_object('participant_index', 0, 'item_index', 0, 'amount', 40000),
      jsonb_build_object('participant_index', 1, 'item_index', 0, 'amount', 30000),
      jsonb_build_object('participant_index', 2, 'item_index', 0, 'amount', 30000),
      jsonb_build_object('participant_index', 0, 'item_index', 1, 'amount', 10000),
      jsonb_build_object('participant_index', 1, 'item_index', 1, 'amount', 20000),
      jsonb_build_object('participant_index', 2, 'item_index', 1, 'amount', 20000),
      jsonb_build_object('participant_index', 0, 'item_index', null, 'amount', 5000),
      jsonb_build_object('participant_index', 1, 'item_index', null, 'amount', 5000),
      jsonb_build_object('participant_index', 2, 'item_index', null, 'amount', 5000))
  ));
  select coalesce(sum(amount), 0) into v_num
  from public.split_bill_shares where bill_id = v_bill;
  perform public.uji_assert(v_num = 165000,
    'S32: buat patungan atomik total 165.000 (150.000 + pajak 10%)');
  v_settle := public.settle_split_share(v_bill,
    (select id from public.split_bill_participants
     where bill_id = v_bill and name = 'B S32'),
    current_date, 55000, v_tunai, 'lunas awal');
  perform public.edit_split_bill(v_bill, jsonb_build_object(
    'title', 'Patungan S32 Diedit', 'date', current_date::text,
    'tax_pct', 10, 'service_pct', 0, 'payer_index', 0,
    'payer_person', 'suami', 'expense_account_id', v_bca,
    'expense_category_id', v_parent,
    'participants', (
      select jsonb_agg(jsonb_build_object('id', id, 'name', name)
                       order by name)
      from public.split_bill_participants where bill_id = v_bill),
    'items', jsonb_build_array(
      jsonb_build_object('id',
        (select id from public.split_bill_items
         where bill_id = v_bill and name = 'Item 1'),
        'name', 'Item 1', 'amount', 100000),
      jsonb_build_object('id',
        (select id from public.split_bill_items
         where bill_id = v_bill and name = 'Item 2'),
        'name', 'Item 2', 'amount', 80000)),
    'shares', jsonb_build_array(
      jsonb_build_object('participant_index', 0, 'item_index', 0, 'amount', 40000),
      jsonb_build_object('participant_index', 1, 'item_index', 0, 'amount', 30000),
      jsonb_build_object('participant_index', 2, 'item_index', 0, 'amount', 30000),
      jsonb_build_object('participant_index', 0, 'item_index', 1, 'amount', 20000),
      jsonb_build_object('participant_index', 1, 'item_index', 1, 'amount', 30000),
      jsonb_build_object('participant_index', 2, 'item_index', 1, 'amount', 30000),
      jsonb_build_object('participant_index', 0, 'item_index', null, 'amount', 6000),
      jsonb_build_object('participant_index', 1, 'item_index', null, 'amount', 6000),
      jsonb_build_object('participant_index', 2, 'item_index', null, 'amount', 6000))
  ));
  select coalesce(sum(amount), 0) into v_num
  from public.split_bill_shares where bill_id = v_bill;
  select amount into v_num2 from public.transactions
  where id = (select expense_transaction_id from public.split_bills
              where id = v_bill);
  perform public.uji_assert(v_num = 198000 and v_num2 = -198000,
    'S32: edit patungan -> total 198.000 dan pengeluaran pembayar mengikuti');
  perform public.edit_split_settlement(v_settle,
    (select id from public.split_bill_participants
     where bill_id = v_bill and name = 'B S32'),
    current_date, 66000, v_bca, 'lunas diedit');
  perform public.uji_assert(
    exists (select 1 from public.split_bill_settlements
      where id = v_settle and amount = 66000),
    'S32: edit penyelesaian patungan');

  -- Batch impor (metadata).
  insert into public.import_batches
    (household_id, filename, format_key, account_id, total_rows)
  values (v_h, 'jurnal-s32.csv', 'bank', v_bca, 3)
  returning id into v_batch;
  perform public.edit_import_batch(v_batch, 'jurnal-s32-diedit.csv',
    'ewallet', v_tunai);
  perform public.uji_assert(
    exists (select 1 from public.import_batches where id = v_batch
      and filename = 'jurnal-s32-diedit.csv' and account_id = v_tunai),
    'S32: edit metadata batch impor');

  -- Isolasi household pada jalur edit.
  begin
    perform public.edit_account(v_other_acc, 'Bajak', 'personal', 'suami',
      null, 0, 'IDR', 1, true);
    perform public.uji_assert(false, 'S32: edit rekening household lain harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: edit rekening household lain ditolak RLS');
  end;
  begin
    perform public.edit_household(v_h2, 'Bajak');
    perform public.uji_assert(false, 'S32: edit household lain harus ditolak');
  exception when others then
    perform public.uji_assert(true, 'S32: edit household bukan anggota ditolak');
  end;

  -- Audit sebelum/sesudah untuk edit penting.
  perform public.uji_assert(
    exists (select 1 from public.audit_logs
      where household_id = v_h and table_name = 'incomes'
        and record_id = v_inc and action = 'update'
        and old_data is not null and new_data is not null),
    'S32: audit mencatat sebelum/sesudah edit pendapatan');
  perform public.uji_assert(
    exists (select 1 from public.audit_logs
      where household_id = v_h and table_name = 'investment_transactions'
        and action = 'insert'
        and new_data ->> 'action' = 'holding_adjustment'),
    'S32: audit mencatat penyesuaian kepemilikan saham');
  perform public.uji_assert(
    exists (select 1 from public.audit_logs
      where household_id = v_h and table_name = 'households'
        and action = 'update' and old_data is not null),
    'S32: audit mencatat edit nama household');
end $$;


-- ================= S33: Mode Pelajar (0014) =================
-- Uang jajan 500rb pola default 30/20/30/10/5/5: tabungan 150rb dan
-- investasi 100rb disisihkan dulu (transfer), jatah 250rb tetap di
-- rekening jajan; hapus catatan membalikkan semuanya.
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_h uuid := (select v from uji_vars where k = 'h1');
  v_jajan uuid; v_tab uuid; v_inv uuid; v_allow uuid;
  v_bal_jajan numeric; v_bal_tab numeric; v_bal_inv numeric;
begin
  insert into public.accounts (household_id, name, type, owner, opening_balance)
    values (v_h, 'Dompet Pelajar', 'cash', 'bersama', 0) returning id into v_jajan;
  insert into public.accounts (household_id, name, type, owner, opening_balance)
    values (v_h, 'Tabungan Pelajar', 'personal', 'bersama', 0) returning id into v_tab;
  insert into public.accounts (household_id, name, type, owner, opening_balance)
    values (v_h, 'Investasi Pelajar', 'investment', 'bersama', 0) returning id into v_inv;

  v_allow := public.record_student_allowance(
    v_h, date '2026-12-24', 'orang_tua', 500000, v_jajan, v_tab, v_inv,
    '{"tabungan":30,"investasi":20,"jajan":30,"transport":10,"sekolah":5,"berbagi":5}'::jsonb,
    'Uang jajan mingguan');

  perform public.uji_assert(
    (select saved_amount = 150000 and invested_amount = 100000
       and spending_amount = 250000
       from public.student_allowances where id = v_allow),
    'S33: pecahan sisihkan dulu 150rb/100rb, jatah 250rb');
  select balance into v_bal_jajan from public.account_balances where id = v_jajan;
  select balance into v_bal_tab from public.account_balances where id = v_tab;
  select balance into v_bal_inv from public.account_balances where id = v_inv;
  perform public.uji_assert(
    v_bal_jajan = 250000 and v_bal_tab = 150000 and v_bal_inv = 100000,
    'S33: saldo rekening jajan/tabungan/investasi sesuai sisihan');

  perform public.delete_student_allowance(v_allow);
  select balance into v_bal_jajan from public.account_balances where id = v_jajan;
  select balance into v_bal_tab from public.account_balances where id = v_tab;
  select balance into v_bal_inv from public.account_balances where id = v_inv;
  perform public.uji_assert(
    v_bal_jajan = 0 and v_bal_tab = 0 and v_bal_inv = 0
    and not exists (select 1 from public.student_allowances where id = v_allow),
    'S33: hapus catatan membalikkan transaksi + sisihan');
end $$;

reset role;
select 'SEMUA TES SQL LOKAL LULUS' as hasil;
