-- =====================================================================
-- Cashflow — 0007: Metode bunga per utang (Phase 4)
--
-- Keputusan owner (didelegasikan, standar umum): metode bunga adalah
-- PILIHAN PER UTANG — anuitas untuk KPR/kredit bank/kendaraan, flat
-- untuk paylater, efektif untuk pinjaman lain. Rumus jadwal ketiganya
-- hidup di src/lib/calc.ts (amortizationSchedule) dan teruji di sana;
-- kolom ini menyimpan pilihan per utang. Pembayaran tetap memisah
-- pokok vs bunga (pay_debt, sejak 0002).
-- =====================================================================

alter table public.debts
  add column if not exists interest_method text not null default 'efektif'
  check (interest_method in ('flat', 'efektif', 'anuitas'));

-- Default wajar untuk baris yang sudah ada (DB baru: tidak ada baris).
update public.debts set interest_method = 'anuitas'
where debt_type in ('kpr', 'bank', 'kendaraan');
update public.debts set interest_method = 'flat'
where debt_type = 'paylater';

-- debt_overview memakai d.* yang dibekukan saat view dibuat di 0002 —
-- nyatakan ulang eksplisit agar interest_method terbaca (ditambahkan
-- di akhir agar CREATE OR REPLACE sah).
create or replace view public.debt_overview with (security_invoker = true) as
select d.id, d.household_id, d.creditor, d.debt_type, d.initial_amount,
  d.interest_rate, d.tenor_months, d.monthly_payment, d.due_day,
  d.start_date, d.payment_account_id, d.status, d.note,
  d.created_at, d.updated_at,
  coalesce(p.paid_principal, 0) as paid_principal,
  coalesce(p.paid_interest, 0) as paid_interest,
  d.initial_amount - coalesce(p.paid_principal, 0) as outstanding,
  d.interest_method
from public.debts d
left join (
  select debt_id, sum(principal_amount) as paid_principal, sum(interest_amount) as paid_interest
  from public.debt_payments group by debt_id
) p on p.debt_id = d.id;
