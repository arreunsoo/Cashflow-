-- =====================================================================
-- PRODUKSI-SEKALI 2026-12-25 — Pulihkan keluarga Tanabel asli.
--
-- Diagnostik produksi menemukan:
--  * "keluarga Tanabel" dibuat 2026-12-08, 1 anggota, 3 rekening,
--    1 transaksi, 1 investasi. Ini household asli owner.
--  * Dua household "Tanabel" dibuat 2026-12-25, masing-masing
--    1 anggota, semua data nol. Ini dobel kosong yang terbuat saat
--    layar Siapkan Keluarga tampil.
-- Owner memerintahkan: pulihkan semuanya.
--
-- Sifat berkas ini:
--  * Household utama = "keluarga Tanabel" tertua yang berisi data.
--    Bila tidak ada, atau ada "keluarga Tanabel" lain yang juga
--    berisi data, seluruh berkas BATAL dan tidak ada yang berubah.
--  * Keanggotaan dari household "Tanabel" kosong dipindah ke utama
--    bila anggotanya belum ada di utama.
--  * Household "Tanabel" hanya dihapus bila benar-benar kosong:
--    nol baris di SEMUA tabel ber-household_id, kecuali konfigurasi
--    bawaan saat household dibuat (household_members,
--    budget_categories, emergency_funds, household_settings,
--    student_settings) dan audit_logs turunan otomatisnya.
--    Konfigurasi bawaan pun diperiksa: dana darurat harus nol dan
--    tanpa rekening, mode pelajar harus mati.
--    Ada data tak terduga apa pun = BATAL seluruhnya.
--  * Satu transaksi (begin..commit): gagal di tengah, semua kembali.
--  * Idempoten: dijalankan ulang saat dobel kosong sudah hilang
--    tidak mengubah apa pun.
-- =====================================================================

begin;

do $$
declare
  v_main uuid;
  v_dup uuid;
  v_t text;
  v_count bigint;
  -- Konfigurasi bawaan pembuatan household, bukan data pengguna.
  v_config text[] := array[
    'household_members','budget_categories','emergency_funds',
    'household_settings','student_settings','audit_logs'
  ];
begin
  if to_regclass('public.households') is null
     or to_regclass('public.household_members') is null then
    raise exception 'Tabel household tidak ditemukan. Pastikan proyek Supabase-nya cashflow.';
  end if;

  -- Household utama: "keluarga Tanabel" tertua yang berisi data.
  select h.id into v_main
  from public.households h
  where h.name = 'keluarga Tanabel'
    and (
      exists (select 1 from public.accounts a where a.household_id = h.id)
      or exists (select 1 from public.transactions t where t.household_id = h.id)
      or exists (select 1 from public.investment_instruments v
                 where v.household_id = h.id)
    )
  order by h.created_at, h.id
  limit 1;

  if v_main is null then
    raise exception 'Household "keluarga Tanabel" yang berisi data tidak ditemukan; pemulihan dibatalkan, tidak ada yang berubah.';
  end if;

  -- "keluarga Tanabel" lain yang juga berisi data = tak terduga.
  if exists (
    select 1 from public.households h
    where h.name = 'keluarga Tanabel' and h.id <> v_main
      and (
        exists (select 1 from public.accounts a where a.household_id = h.id)
        or exists (select 1 from public.transactions t where t.household_id = h.id)
        or exists (select 1 from public.investment_instruments v
                   where v.household_id = h.id)
      )
  ) then
    raise exception 'Ada "keluarga Tanabel" lain yang berisi data; pemulihan dibatalkan, tidak ada yang berubah.';
  end if;

  for v_dup in
    select id from public.households
    where name = 'Tanabel'
    order by created_at, id
  loop
    -- 1) Periksa kosong: nol baris di semua tabel data terkait.
    for v_t in
      select c.table_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema
       and t.table_name = c.table_name
       and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public'
        and c.column_name = 'household_id'
        and c.table_name <> all (v_config)
    loop
      execute format(
        'select count(*) from public.%I where household_id = $1', v_t)
        into v_count using v_dup;
      if v_count > 0 then
        raise exception
          'Household "Tanabel" kosong ternyata berisi % baris di tabel %; pemulihan dibatalkan, tidak ada yang terhapus.',
          v_count, v_t;
      end if;
    end loop;

    -- 2) Konfigurasi bawaan harus benar-benar bawaan kosong.
    if exists (
      select 1 from public.emergency_funds
      where household_id = v_dup
        and (monthly_mandatory_expenses <> 0 or account_id is not null)
    ) then
      raise exception 'Household "Tanabel" kosong punya dana darurat terisi; pemulihan dibatalkan, tidak ada yang terhapus.';
    end if;
    if to_regclass('public.student_settings') is not null
       and exists (
         select 1 from public.student_settings
         where household_id = v_dup and enabled
       ) then
      raise exception 'Household "Tanabel" kosong memakai mode pelajar; pemulihan dibatalkan, tidak ada yang terhapus.';
    end if;

    -- 3) Pindahkan keanggotaan yang belum ada di utama.
    insert into public.household_members
      (household_id, user_id, role, display_name, joined_at)
    select v_main, user_id, role, display_name, joined_at
    from public.household_members
    where household_id = v_dup
    on conflict (household_id, user_id) do nothing;

    -- 4) Hapus konfigurasi bawaan, keanggotaan lama, lalu household.
    foreach v_t in array v_config loop
      if to_regclass('public.' || v_t) is not null then
        execute format(
          'delete from public.%I where household_id = $1', v_t)
          using v_dup;
      end if;
    end loop;
    delete from public.households where id = v_dup;
  end loop;
end $$;

-- Verifikasi akhir: harus household_tersisa = 1, nama_utama =
-- 'keluarga Tanabel', dan data utama utuh (diagnostik: rekening 3,
-- transaksi 1, investasi 1; anggota sesuai keanggotaan gabungan).
select
  (select count(*) from public.households
    where name in ('keluarga Tanabel', 'Tanabel')) as household_tersisa,
  h.name as nama_utama,
  (select count(*) from public.household_members m
    where m.household_id = h.id) as jumlah_anggota,
  (select count(*) from public.accounts a
    where a.household_id = h.id) as jumlah_rekening,
  (select count(*) from public.transactions t
    where t.household_id = h.id) as jumlah_transaksi,
  (select count(*) from public.investment_instruments v
    where v.household_id = h.id) as jumlah_investasi
from public.households h
where h.name = 'keluarga Tanabel'
order by h.created_at, h.id
limit 1;

commit;
