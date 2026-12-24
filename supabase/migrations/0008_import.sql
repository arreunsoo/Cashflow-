-- =====================================================================
-- Cashflow — 0008: Import jurnal transaksi bulanan
--
-- import_batches mencatat setiap batch impor (nama file, format,
-- hasil: tercatat/dilewati/gagal + laporan per baris). RPC
-- import_journal menjalankan SELURUH batch dalam satu transaksi:
-- baris keluar -> transaksi pengeluaran; baris masuk -> pendapatan
-- (draft atau langsung terkonfirmasi + alokasi via confirm_income).
-- Duplikat (tanggal + nominal + keterangan ternormalisasi sama pada
-- rekening yang sama) dilewati, bukan digandakan. Baris rusak
-- ditandai gagal dengan alasan — tidak menghentikan baris lain,
-- tetapi kegagalan tak terduga menggagalkan seluruh transaksi.
-- =====================================================================

create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  filename text not null,
  format_key text,
  account_id uuid references public.accounts(id) on delete set null,
  total_rows int not null default 0,
  inserted_count int not null default 0,
  skipped_count int not null default 0,
  failed_count int not null default 0,
  report jsonb not null default '[]'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_import_batches_household
  on public.import_batches(household_id, created_at desc);

alter table public.import_batches enable row level security;
create policy member_all on public.import_batches
  for all to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- Batch impor ikut jejak audit (nama file & hasil tercatat di audit_logs,
-- di samping audit per baris transaksi/pendapatan dari trigger 0001).
drop trigger if exists audit_import_batches on public.import_batches;
create trigger audit_import_batches
  after insert or update or delete on public.import_batches
  for each row execute function public.audit_change();

create or replace function public.import_journal(
  p_household uuid,
  p_account uuid,
  p_filename text,
  p_format_key text,
  p_income_mode text,
  p_rows jsonb
) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_batch uuid;
  v_row jsonb;
  v_idx int := 0;
  v_inserted int := 0;
  v_skipped int := 0;
  v_failed int := 0;
  v_report jsonb := '[]'::jsonb;
  v_date date;
  v_note text;
  v_in numeric(19,2);
  v_out numeric(19,2);
  v_cat uuid;
  v_income uuid;
  v_status text;
  v_reason text;
begin
  if p_income_mode not in ('draft', 'confirmed') then
    raise exception 'Mode pendapatan tidak valid';
  end if;
  if not exists (select 1 from public.accounts
                 where id = p_account and household_id = p_household) then
    raise exception 'Rekening tujuan tidak ditemukan di household ini';
  end if;

  insert into public.import_batches
    (household_id, filename, format_key, account_id, total_rows, created_by)
  values (p_household, p_filename, p_format_key, p_account,
          jsonb_array_length(p_rows), auth.uid())
  returning id into v_batch;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_idx := v_idx + 1;
    v_status := null; v_reason := null; v_cat := null;
    begin
      v_date := nullif(v_row ->> 'date', '')::date;
      v_note := coalesce(nullif(trim(v_row ->> 'note'), ''), 'Impor jurnal');
      v_in := coalesce(nullif(v_row ->> 'in_amount', '')::numeric, 0);
      v_out := coalesce(nullif(v_row ->> 'out_amount', '')::numeric, 0);
      if v_date is null then
        v_status := 'failed'; v_reason := 'Tanggal kosong/tidak valid';
      elsif v_in < 0 or v_out < 0 then
        v_status := 'failed'; v_reason := 'Nominal negatif';
      elsif (v_in > 0 and v_out > 0) or (v_in = 0 and v_out = 0) then
        v_status := 'failed'; v_reason := 'Tepat satu dari masuk/keluar harus terisi';
      elsif exists (
        select 1 from public.transactions t
        where t.household_id = p_household and t.account_id = p_account
          and t.date = v_date and t.status = 'active'
          and t.amount = case when v_in > 0 then v_in else -v_out end
          and lower(trim(coalesce(t.note, ''))) = lower(trim(v_note))
      ) or (
        v_in > 0 and exists (
          select 1 from public.incomes i
          where i.household_id = p_household and i.account_id = p_account
            and i.date = v_date and i.amount = v_in
            and i.status in ('draft', 'confirmed')
            and lower(i.source_name) = lower(coalesce(
              nullif(trim(v_row ->> 'source_name'), ''), v_note))
        )
      ) then
        v_status := 'skipped'; v_reason := 'Duplikat (tanggal+nominal+keterangan sama)';
      elsif v_out > 0 then
        if nullif(trim(v_row ->> 'category_name'), '') is not null then
          select id into v_cat from public.budget_categories
          where household_id = p_household
            and lower(name) = lower(trim(v_row ->> 'category_name'))
          limit 1;
        end if;
        insert into public.transactions
          (household_id, account_id, date, type, amount, category_id, actor,
           note, ref_type, created_by)
        values (p_household, p_account, v_date, 'expense', -v_out, v_cat,
                'bersama', v_note, 'import', auth.uid());
        v_status := 'inserted';
      else
        insert into public.incomes
          (household_id, date, source_name, recipient, amount, account_id,
           note, idempotency_key, created_by)
        values (p_household, v_date,
                coalesce(nullif(trim(v_row ->> 'source_name'), ''), v_note),
                'bersama', v_in, p_account, 'Impor jurnal: ' || p_filename,
                'imp:' || v_batch || ':' || v_idx, auth.uid())
        returning id into v_income;
        if p_income_mode = 'confirmed' then
          perform public.confirm_income(v_income);
        end if;
        v_status := 'inserted';
      end if;
    exception when others then
      v_status := 'failed'; v_reason := SQLERRM;
    end;
    if v_status = 'inserted' then v_inserted := v_inserted + 1;
    elsif v_status = 'skipped' then v_skipped := v_skipped + 1;
    else v_failed := v_failed + 1; end if;
    v_report := v_report || jsonb_build_object(
      'row', v_idx, 'status', v_status, 'reason', v_reason,
      'date', v_row ->> 'date', 'note', v_row ->> 'note');
  end loop;

  update public.import_batches
  set inserted_count = v_inserted, skipped_count = v_skipped,
      failed_count = v_failed, report = v_report
  where id = v_batch;

  return jsonb_build_object(
    'batch_id', v_batch, 'total', v_idx, 'inserted', v_inserted,
    'skipped', v_skipped, 'failed', v_failed, 'report', v_report);
end $$;
