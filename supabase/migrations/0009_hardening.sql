-- =====================================================================
-- Cashflow — 0009: Hardening hasil penyisiran bug Phase 5
--
--  * transactions.amount tidak boleh 0 — baris ledger bernilai nol
--    hanya menimbulkan kebisingan rekonsiliasi; semua RPC & UI sudah
--    menolak nominal 0, constraint ini penjaga terakhir di database.
--  * Cakupan audit diperluas ke tabel konfigurasi/pendukung yang
--    memengaruhi uang: income_sources (stream sampingan),
--    recurring_transactions (jadwal), market_prices (harga),
--    investment_income (dividen/kupon).
-- =====================================================================

alter table public.transactions
  add constraint transactions_amount_nonzero check (amount <> 0);

do $$
declare t text;
begin
  foreach t in array array[
    'income_sources','recurring_transactions','market_prices','investment_income'
  ] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format(
      'create trigger audit_%s after insert or update or delete on public.%I
       for each row execute function public.audit_change()', t, t);
  end loop;
end $$;
