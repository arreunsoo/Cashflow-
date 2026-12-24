-- =====================================================================
-- Cashflow — 0006: Phase 3 (Dana Darurat + Investasi)
--
--  * investment_instruments.lot_size — konvensi lot per instrumen
--    (saham IDX umumnya 100 lembar/lot; NULL = tidak berlaku/diisi
--    per instrumen, tidak diasumsikan global).
--  * investment_instruments.redemption_value — nilai pencairan
--    SBN/obligasi (input MANUAL berlabel), dijaga TERPISAH dari nilai
--    nominal dan dari nilai pasar (harga terakhir x unit).
--  * emergency_funds.mandatory_components — komponen pengeluaran
--    wajib yang dapat dikonfigurasi: JSON array [{label, amount}];
--    monthly_mandatory_expenses = jumlah komponen (disinkronkan UI
--    dalam satu UPDATE atomik; target tetap kolom generated).
-- =====================================================================

alter table public.investment_instruments
  add column if not exists lot_size integer
  check (lot_size is null or lot_size > 0);

alter table public.investment_instruments
  add column if not exists redemption_value numeric(19,2)
  check (redemption_value is null or redemption_value >= 0);

alter table public.emergency_funds
  add column if not exists mandatory_components jsonb not null default '[]'::jsonb;

-- Nyatakan ulang view status dana darurat: definisi awal memakai f.*
-- yang dibekukan PostgreSQL saat view dibuat, jadi kolom komponen
-- harus dicantumkan eksplisit agar terbaca aplikasi.
create or replace view public.emergency_fund_status with (security_invoker = true) as
select f.id, f.household_id, f.monthly_mandatory_expenses, f.multiplier,
  f.target_amount, f.account_id, f.created_at, f.updated_at,
  coalesce(t.balance, 0) as balance,
  case when f.target_amount > 0
    then round(coalesce(t.balance, 0) / f.target_amount * 100, 2) else 0 end as progress_pct,
  greatest(f.target_amount - coalesce(t.balance, 0), 0) as shortfall,
  f.mandatory_components
from public.emergency_funds f
left join (
  select fund_id,
    sum(case when type = 'deposit' then amount else -amount end) as balance
  from public.emergency_fund_transactions group by fund_id
) t on t.fund_id = f.id;

-- Teruskan kolom baru ke view posisi (kolom ditambahkan di akhir).
create or replace view public.portfolio_positions with (security_invoker = true) as
select i.household_id, i.id as instrument_id, i.name, i.code, i.asset_type,
  i.owner, i.platform, i.unit_label, i.nominal_value,
  coalesce(l.units, 0) as units,
  coalesce(l.cost_basis, 0) as cost_basis,
  case when coalesce(l.units, 0) > 0 then l.cost_basis / l.units end as avg_cost,
  p.price as latest_price, p.status as price_status, p.source as price_source,
  p.captured_at as price_at,
  case when p.price is not null then coalesce(l.units, 0) * p.price end as market_value,
  case when p.price is not null then coalesce(l.units, 0) * p.price - coalesce(l.cost_basis, 0) end as unrealized_pl,
  i.lot_size, i.redemption_value
from public.investment_instruments i
left join (
  select instrument_id,
    sum(quantity_remaining) as units,
    sum(quantity_remaining * cost_per_unit) as cost_basis
  from public.investment_lots group by instrument_id
) l on l.instrument_id = i.id
left join lateral (
  select price, status, source, captured_at from public.market_prices
  where instrument_id = i.id order by captured_at desc, created_at desc limit 1
) p on true;
