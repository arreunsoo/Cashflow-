-- Diagnostik BACA SAJA semua household Cashflow, 2026-12-25.
-- Satu SELECT, tidak mengubah data, tidak menampilkan surel atau data pribadi.
select
  h.name as nama_household,
  h.created_at as dibuat_pada,
  (select count(*) from public.household_members m where m.household_id = h.id) as jumlah_anggota,
  (select count(*) from public.accounts a where a.household_id = h.id) as jumlah_rekening,
  (select count(*) from public.transactions t where t.household_id = h.id) as jumlah_transaksi,
  (select count(*) from public.incomes i where i.household_id = h.id) as jumlah_pendapatan,
  (select count(*) from public.transactions t where t.household_id = h.id and t.type = 'expense') as jumlah_pengeluaran,
  (select count(*) from public.investment_instruments v where v.household_id = h.id) as jumlah_investasi,
  (select count(*) from public.debts d where d.household_id = h.id) as jumlah_utang,
  (select count(*) from public.financial_goals g where g.household_id = h.id) as jumlah_tujuan,
  (select count(*) from public.bills b where b.household_id = h.id) as jumlah_tagihan
from public.households h
order by h.created_at;
