-- =====================================================================
-- Cashflow — 0005: Pemasukan Sampingan
--
-- Pemasukan sampingan BUKAN kolam uang terpisah: ia adalah pendapatan
-- household biasa (tabel incomes yang sama, RPC confirm_income /
-- correct_income yang sama, alokasi otomatis yang sama). Penanda:
--  * income_sources.kind = 'sampingan' — baris sumber berperan sebagai
--    STREAM bernama (mis. "Freelance desain", "Jualan online").
--  * incomes.source_kind — snapshot jenis saat entri dibuat, agar
--    laporan per stream tetap utuh walau sumber diubah/dihapus.
--  * recurring_transactions.income_source_id — jadwal berulang dapat
--    terikat ke satu stream.
-- =====================================================================

alter table public.income_sources
  add column if not exists kind text not null default 'utama'
  check (kind in ('utama', 'sampingan'));

alter table public.incomes
  add column if not exists source_kind text not null default 'utama'
  check (source_kind in ('utama', 'sampingan'));

alter table public.recurring_transactions
  add column if not exists income_source_id uuid
  references public.income_sources(id) on delete set null;

create index if not exists idx_incomes_source_kind
  on public.incomes(household_id, source_kind, status);
create index if not exists idx_income_sources_kind
  on public.income_sources(household_id, kind);
