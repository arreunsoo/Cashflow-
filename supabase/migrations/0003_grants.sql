-- =====================================================================
-- Cashflow — Migrasi 0003: Izin akses API (GRANT) untuk role
-- anon/authenticated/service_role.
-- WAJIB pada proyek Supabase baru: tanpa ini PostgREST menolak semua
-- akses tabel (error 42501 "permission denied for table") walau RLS
-- dan policy sudah benar. (Pelajaran dari deploy Priyanida.)
-- RLS tetap menjadi penjaga baris data; grant ini hanya akses level
-- objek. Jalankan SETELAH 0001–0002.
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all functions in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
