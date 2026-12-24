-- Aseri hasil tes KONKURENSI confirm_income (Phase 2): dua sesi paralel
-- mengonfirmasi income yang sama TIDAK boleh menggandakan alokasi,
-- transaksi, atau saldo (kunci baris FOR UPDATE + idempotency key).
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$
declare
  v_inc uuid := (select v from uji_vars where k = 'inckonk');
  v_h uuid := (select v from uji_vars where k = 'hkonk');
begin
  perform public.uji_assert(
    (select count(*) from public.budget_allocations
     where income_id = v_inc and status = 'allocated') = 7,
    'KONKUREN: tepat 7 alokasi (tidak dobel) setelah 2 konfirmasi paralel');
  perform public.uji_assert(
    (select coalesce(sum(amount), 0) from public.budget_allocations
     where income_id = v_inc and status = 'allocated') = 1000000,
    'KONKUREN: total alokasi tetap persis 1.000.000');
  perform public.uji_assert(
    (select count(*) from public.transactions
     where household_id = v_h and type = 'income' and ref_id = v_inc
       and status = 'active') = 1,
    'KONKUREN: tepat 1 transaksi income tercatat');
  perform public.uji_assert(
    (select status from public.incomes where id = v_inc) = 'confirmed',
    'KONKUREN: income berakhir confirmed');
end $$;
reset role;
select 'TES KONKURENSI LULUS' as hasil;
