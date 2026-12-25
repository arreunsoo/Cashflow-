-- =====================================================================
-- PRODUKSI-SEKALI 2026-12-25 — Gabungkan household "Tanabel" dobel.
--
-- Owner melihat tiga household bernama Tanabel di menu Pindah
-- household dan memerintahkan dobelnya dihapus, semua dipulihkan
-- seperti sebelumnya (satu household).
--
-- Sifat berkas ini:
--  * Hanya menyentuh household bernama persis 'Tanabel' yang berbagi
--    anggota yang sama. Household lain tidak disentuh.
--  * Household utama = yang datanya terbanyak (rekening, transaksi,
--    pendapatan, alokasi, investasi, utang, tujuan, tagihan, dan
--    tabel data lain; konfigurasi bawaan tidak dihitung). Seri =
--    yang paling lama dibuat.
--  * Data dobel dipindah ke utama. Konfigurasi bawaan dobel yang
--    tidak terpakai (pos anggaran bawaan, dana darurat kosong,
--    pengaturan) dibuang supaya tidak menggandakan pos 45/15/15/...
--    Pos dobel yang terpakai data dipindah dalam keadaan nonaktif
--    dan 0% supaya riwayat utuh tetapi alokasi tidak rusak.
--  * Bila ada data dobel yang tidak bisa dipindah (mis. sesi money
--    date periode yang sama di utama), seluruh berkas BATAL dan
--    tidak ada yang terhapus.
--  * Satu blok DO = satu transaksi: gagal di tengah, semua kembali.
--  * Idempoten: dijalankan ulang saat tinggal satu Tanabel tidak
--    mengubah apa pun.
-- =====================================================================

do $$
declare
  v_user uuid;
  v_ids uuid[];
  v_main uuid;
  v_dup uuid;
  v_t text;
  v_count bigint;
  v_score bigint;
  v_best_score bigint;
  v_created timestamptz;
  v_best_created timestamptz;
  v_main_fund uuid;
  v_dup_fund uuid;
  -- Tabel data untuk skor household utama (konfigurasi bawaan tidak
  -- dihitung: budget_categories, emergency_funds, household_settings,
  -- student_settings, household_members, household_invites).
  v_score_tables text[] := array[
    'accounts','transactions','transfers','incomes','budget_allocations',
    'emergency_fund_transactions','investment_instruments',
    'investment_transactions','investment_lots','investment_income',
    'debts','debt_payments','financial_goals','recurring_transactions',
    'receivables','receivable_payments','split_bills','bills',
    'bill_payments','import_batches','student_allowances',
    'student_challenges','virtual_pockets','pocket_entries',
    'transaction_comments','income_sources'
  ];
  -- Urutan pindah: tabel induk sebelum tabel anak yang dijaga trigger
  -- kesesuaian household.
  v_move_tables text[] := array[
    'income_sources','accounts','incomes','transactions','transfers',
    'budget_allocations','investment_instruments',
    'investment_transactions','investment_lots','market_prices',
    'investment_income','debts','debt_payments','financial_goals',
    'recurring_transactions','receivables','receivable_payments',
    'split_bills','split_bill_participants','split_bill_items',
    'split_bill_shares','split_bill_settlements','bills','bill_payments',
    'import_batches','student_allowances','student_challenges',
    'virtual_pockets','pocket_entries','transaction_comments',
    'household_invites','audit_logs'
  ];
  -- Tabel yang ditangani khusus / tidak dipindah generik.
  v_handled text[] := array[
    'households','household_members','budget_categories','budget_periods',
    'emergency_funds','emergency_fund_transactions','household_settings',
    'student_settings','notifications','entry_reactions',
    'import_category_rules','money_date_sessions'
  ];
begin
  if to_regclass('public.households') is null
     or to_regclass('public.household_members') is null then
    raise exception 'Tabel household tidak ditemukan. Pastikan proyek Supabase-nya cashflow.';
  end if;

  -- Setiap anggota yang menjadi anggota lebih dari satu Tanabel.
  for v_user in
    select m.user_id
    from public.household_members m
    join public.households h on h.id = m.household_id
    where h.name = 'Tanabel'
    group by m.user_id
    having count(distinct m.household_id) > 1
  loop
    select array_agg(m.household_id order by h.created_at, m.household_id)
      into v_ids
    from public.household_members m
    join public.households h on h.id = m.household_id
    where h.name = 'Tanabel' and m.user_id = v_user;

    if v_ids is null or array_length(v_ids, 1) < 2 then
      continue;
    end if;

    -- Tentukan household utama: data terbanyak, seri = tertua.
    v_main := null;
    v_best_score := -1;
    v_best_created := null;
    foreach v_dup in array v_ids loop
      v_score := 0;
      foreach v_t in array v_score_tables loop
        if to_regclass('public.' || v_t) is not null then
          execute format(
            'select count(*) from public.%I where household_id = $1', v_t)
            into v_count using v_dup;
          v_score := v_score + v_count;
        end if;
      end loop;
      select created_at into v_created
        from public.households where id = v_dup;
      if v_score > v_best_score
         or (v_score = v_best_score
             and (v_best_created is null or v_created < v_best_created)) then
        v_main := v_dup;
        v_best_score := v_score;
        v_best_created := v_created;
      end if;
    end loop;

    foreach v_dup in array v_ids loop
      if v_dup = v_main then
        continue;
      end if;

      -- 1) Keanggotaan: pindahkan anggota yang belum ada di utama.
      insert into public.household_members
        (household_id, user_id, role, display_name, joined_at)
      select v_main, user_id, role, display_name, joined_at
      from public.household_members
      where household_id = v_dup
      on conflict (household_id, user_id) do nothing;

      -- 2) Pos anggaran dobel: yang tidak terpakai dibuang (bawaan
      --    45/15/15/... tidak boleh menggandakan pos utama), yang
      --    terpakai dipindah nonaktif 0% agar riwayat tetap utuh.
      delete from public.budget_categories c
      where c.household_id = v_dup
        and not exists (select 1 from public.transactions t
                        where t.category_id = c.id)
        and not exists (select 1 from public.budget_allocations a
                        where a.category_id = c.id)
        and not exists (select 1 from public.financial_goals g
                        where g.source_category_id = c.id)
        and not exists (select 1 from public.recurring_transactions r
                        where r.category_id = c.id)
        and not exists (select 1 from public.bills b
                        where b.category_id = c.id);
      update public.budget_categories
      set household_id = v_main, is_active = false, percentage = 0
      where household_id = v_dup;

      -- 3) Periode anggaran: alokasi diarahkan ke periode utama yang
      --    sama, periode dobel yang bentrok dibuang, sisanya dipindah.
      update public.budget_allocations a
      set period_id = mp.id
      from public.budget_periods dp
      join public.budget_periods mp
        on mp.household_id = v_main and mp.period = dp.period
      where a.period_id = dp.id and dp.household_id = v_dup;
      delete from public.budget_periods dp
      where dp.household_id = v_dup
        and exists (select 1 from public.budget_periods mp
                    where mp.household_id = v_main
                      and mp.period = dp.period);
      update public.budget_periods
      set household_id = v_main where household_id = v_dup;

      -- 4) Dana darurat: transaksi dobel diarahkan ke dana utama
      --    (saldo ikut), konfigurasi kosong utama diisi dari dobel,
      --    lalu baris dana dobel dibuang. Tanpa dana utama, dipindah.
      select id into v_main_fund from public.emergency_funds
        where household_id = v_main;
      select id into v_dup_fund from public.emergency_funds
        where household_id = v_dup;
      if v_dup_fund is not null and v_main_fund is not null then
        update public.emergency_funds mf
        set monthly_mandatory_expenses = case
              when mf.monthly_mandatory_expenses = 0
              then df.monthly_mandatory_expenses
              else mf.monthly_mandatory_expenses end,
            account_id = coalesce(mf.account_id, df.account_id)
        from public.emergency_funds df
        where mf.id = v_main_fund and df.id = v_dup_fund;
        update public.emergency_fund_transactions
        set fund_id = v_main_fund, household_id = v_main
        where household_id = v_dup;
        delete from public.emergency_funds where id = v_dup_fund;
      elsif v_dup_fund is not null then
        update public.emergency_fund_transactions
        set household_id = v_main where household_id = v_dup;
        update public.emergency_funds
        set household_id = v_main where id = v_dup_fund;
      else
        update public.emergency_fund_transactions
        set household_id = v_main where household_id = v_dup;
      end if;

      -- 5) Pengaturan satu baris per household.
      if to_regclass('public.household_settings') is not null then
        update public.household_settings ms
        set payday_day = coalesce(ms.payday_day, ds.payday_day)
        from public.household_settings ds
        where ms.household_id = v_main and ds.household_id = v_dup;
        delete from public.household_settings
        where household_id = v_dup
          and exists (select 1 from public.household_settings
                      where household_id = v_main);
        update public.household_settings
        set household_id = v_main where household_id = v_dup;
      end if;
      if to_regclass('public.student_settings') is not null then
        -- Bila utama belum memakai mode pelajar dan dobel memakainya,
        -- pengaturan dobel yang menang; selain itu utama dipertahankan.
        update public.student_settings ms
        set enabled = ds.enabled, frequency = ds.frequency,
            next_allowance_date = ds.next_allowance_date,
            pct_tabungan = ds.pct_tabungan,
            pct_investasi = ds.pct_investasi, pct_jajan = ds.pct_jajan,
            pct_transport = ds.pct_transport,
            pct_sekolah = ds.pct_sekolah, pct_berbagi = ds.pct_berbagi,
            weekly_saving_target = ds.weekly_saving_target
        from public.student_settings ds
        where ms.household_id = v_main and ds.household_id = v_dup
          and not ms.enabled and ds.enabled;
        delete from public.student_settings
        where household_id = v_dup
          and exists (select 1 from public.student_settings
                      where household_id = v_main);
        update public.student_settings
        set household_id = v_main where household_id = v_dup;
      end if;

      -- 6) Tabel unik per household: yang bentrok dengan utama dibuang
      --    (notifikasi/reaksi/aturan kategori adalah turunan), sisanya
      --    dipindah. Money date bentrok = batal, tidak dibuang diam.
      delete from public.notifications n
      where n.household_id = v_dup
        and exists (select 1 from public.notifications m
                    where m.household_id = v_main
                      and m.dedupe_key = n.dedupe_key);
      update public.notifications
      set household_id = v_main where household_id = v_dup;

      if to_regclass('public.entry_reactions') is not null then
        delete from public.entry_reactions r
        where r.household_id = v_dup
          and exists (select 1 from public.entry_reactions m
                      where m.household_id = v_main
                        and m.ref_id = r.ref_id
                        and m.user_id = r.user_id
                        and m.emoji = r.emoji);
        update public.entry_reactions
        set household_id = v_main where household_id = v_dup;
      end if;

      if to_regclass('public.import_category_rules') is not null then
        delete from public.import_category_rules r
        where r.household_id = v_dup
          and exists (select 1 from public.import_category_rules m
                      where m.household_id = v_main
                        and m.keyword = r.keyword);
        update public.import_category_rules
        set household_id = v_main where household_id = v_dup;
      end if;

      if to_regclass('public.money_date_sessions') is not null then
        if exists (select 1 from public.money_date_sessions d
                   join public.money_date_sessions m
                     on m.household_id = v_main and m.period = d.period
                   where d.household_id = v_dup) then
          raise exception
            'Dobel Tanabel punya sesi money date periode yang sama dengan utama; penggabungan dibatalkan, tidak ada yang terhapus.';
        end if;
        update public.money_date_sessions
        set household_id = v_main where household_id = v_dup;
      end if;

      -- 7) Semua tabel data lain dipindah berurutan induk ke anak.
      foreach v_t in array v_move_tables loop
        if to_regclass('public.' || v_t) is not null then
          execute format(
            'update public.%I set household_id = $1 where household_id = $2',
            v_t) using v_main, v_dup;
        end if;
      end loop;

      -- 8) Jaring pengaman: tabel ber-household_id lain yang belum
      --    disebut ikut dipindah, supaya tidak ada data tertinggal.
      for v_t in
        select c.table_name
        from information_schema.columns c
        join information_schema.tables t
          on t.table_schema = c.table_schema
         and t.table_name = c.table_name
         and t.table_type = 'BASE TABLE'
        where c.table_schema = 'public'
          and c.column_name = 'household_id'
          and c.table_name <> all (v_handled)
          and c.table_name <> all (v_move_tables)
      loop
        execute format(
          'update public.%I set household_id = $1 where household_id = $2',
          v_t) using v_main, v_dup;
      end loop;

      -- 9) Pastikan dobel benar-benar kosong sebelum dihapus.
      for v_t in
        select c.table_name
        from information_schema.columns c
        join information_schema.tables t
          on t.table_schema = c.table_schema
         and t.table_name = c.table_name
         and t.table_type = 'BASE TABLE'
        where c.table_schema = 'public'
          and c.column_name = 'household_id'
          and c.table_name not in ('households', 'household_members')
      loop
        execute format(
          'select count(*) from public.%I where household_id = $1', v_t)
          into v_count using v_dup;
        if v_count > 0 then
          raise exception
            'Dobel Tanabel masih berisi % baris di tabel %; penghapusan dibatalkan, tidak ada yang terhapus.',
            v_count, v_t;
        end if;
      end loop;

      delete from public.household_members where household_id = v_dup;
      delete from public.households where id = v_dup;
    end loop;
  end loop;
end $$;

-- Verifikasi akhir: harus household_tanabel_tersisa = 1, dan jumlah
-- data utama sesuai data owner (tidak berkurang dari sebelum jalan).
select
  (select count(*) from public.households where name = 'Tanabel')
    as household_tanabel_tersisa,
  (select count(*) from public.accounts a
     join public.households h on h.id = a.household_id
     where h.name = 'Tanabel') as rekening_utama,
  (select count(*) from public.transactions t
     join public.households h on h.id = t.household_id
     where h.name = 'Tanabel') as transaksi_utama,
  (select count(*) from public.incomes i
     join public.households h on h.id = i.household_id
     where h.name = 'Tanabel') as pendapatan_utama,
  (select count(*) from public.transactions t
     join public.households h on h.id = t.household_id
     where h.name = 'Tanabel' and t.type = 'expense')
    as pengeluaran_utama,
  (select count(*) from public.investment_instruments v
     join public.households h on h.id = v.household_id
     where h.name = 'Tanabel') as investasi_utama,
  (select count(*) from public.debts d
     join public.households h on h.id = d.household_id
     where h.name = 'Tanabel') as utang_utama,
  (select count(*) from public.financial_goals g
     join public.households h on h.id = g.household_id
     where h.name = 'Tanabel') as tujuan_utama,
  (select count(*) from public.bills b
     join public.households h on h.id = b.household_id
     where h.name = 'Tanabel') as tagihan_utama;
