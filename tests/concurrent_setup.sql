-- Setup skenario tes KONKURENSI confirm_income (Phase 2).
-- Dijalankan oleh run_sql_tests.sh; mencetak id income draft ke stdout
-- (satu baris, tuples-only) untuk dipakai dua sesi psql paralel.
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select public.create_household('Keluarga Konkuren', 'suami', 'Ayah') as hid \gset
insert into public.accounts (household_id, name, type, owner, opening_balance)
values (:'hid', 'Rekening Konkuren', 'personal', 'suami', 0)
returning id as aid \gset
insert into public.incomes (household_id, date, source_name, recipient, amount, account_id, idempotency_key)
values (:'hid', current_date, 'Gaji konkuren', 'suami', 1000000, :'aid', 'uji-inc-konkuren')
returning id as iid \gset
insert into uji_vars (k, v) values ('hkonk', :'hid'), ('inckonk', :'iid')
on conflict (k) do update set v = excluded.v;
select :'iid';
