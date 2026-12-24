#!/usr/bin/env bash
# =====================================================================
# Tes SQL lokal Cashflow.
# Membuat cluster PostgreSQL sementara, menerapkan stub auth lokal,
# migrasi 0001–0014, lalu menjalankan tests/cashflow_sql_local.sql.
# Semua data tes hidup di direktori sementara dan dibuang di akhir —
# data demo tes DITANDAI jelas dan tidak pernah menyentuh production.
#
# Prasyarat: PostgreSQL terpasang (initdb/pg_ctl/psql di
# /usr/lib/postgresql/*/bin). Jalankan:  bash tests/run_sql_tests.sh
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"

PG_BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
if [ -z "${PG_BIN}" ] || [ ! -x "${PG_BIN}/initdb" ]; then
  echo "PostgreSQL tidak ditemukan di /usr/lib/postgresql/*/bin" >&2
  exit 1
fi

PORT="${PG_TEST_PORT:-54401}"
WORK="$(su postgres -s /bin/bash -c 'mktemp -d /tmp/cashflow-pgtest.XXXXXX')"
DATA="${WORK}/data"
SOCK="${WORK}/sock"
mkdir -p "${SOCK}"
chown postgres:postgres "${SOCK}"

cleanup() {
  su postgres -s /bin/bash -c "'${PG_BIN}/pg_ctl' -D '${DATA}' stop -m fast" >/dev/null 2>&1 || true
  rm -rf "${WORK}"
}
trap cleanup EXIT

echo "== Menyiapkan cluster PostgreSQL sementara (${PG_BIN}) =="
su postgres -s /bin/bash -c "'${PG_BIN}/initdb' -D '${DATA}' --auth=trust -U postgres" >/dev/null
su postgres -s /bin/bash -c "'${PG_BIN}/pg_ctl' -D '${DATA}' -l '${WORK}/pg.log' -o '-p ${PORT} -k ${SOCK} -c listen_addresses=' -w start" >/dev/null

PSQL=(psql -h "${SOCK}" -p "${PORT}" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

run() {
  echo "-- $1"
  "${PSQL[@]}" -f "$1" >/dev/null
}

run tests/local_auth_stub.sql
run supabase/migrations/0001_init.sql
run supabase/migrations/0002_functions.sql
run supabase/migrations/0003_grants.sql
run supabase/migrations/0004_attachments.sql
run supabase/migrations/0005_side_income.sql
run supabase/migrations/0006_phase3.sql
run supabase/migrations/0007_debt_interest.sql
run supabase/migrations/0008_import.sql
run supabase/migrations/0009_hardening.sql
run supabase/migrations/0010_savvr_features.sql
run supabase/migrations/0011_savvr_hardening.sql
run supabase/migrations/0012_parity.sql
run supabase/migrations/0013_edit_everything.sql
run supabase/migrations/0014_student_mode.sql

echo "== Menjalankan skenario tes Cashflow =="
"${PSQL[@]}" -f tests/cashflow_sql_local.sql

echo "== Tes konkurensi confirm_income (2 sesi paralel) =="
INC_ID="$("${PSQL[@]}" -t -A -f tests/concurrent_setup.sql | tail -1)"
if [ -z "${INC_ID}" ]; then
  echo "Setup konkurensi gagal: id income kosong" >&2
  exit 1
fi
confirm_as_a() {
  "${PSQL[@]}" -t -A -c "set role authenticated; select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false); select public.confirm_income('${INC_ID}');" >"$1" 2>&1
}
confirm_as_a "${WORK}/konk1.out" &
PID1=$!
confirm_as_a "${WORK}/konk2.out" &
PID2=$!
wait ${PID1} || { echo "Sesi konkuren 1 gagal:"; cat "${WORK}/konk1.out"; exit 1; }
wait ${PID2} || { echo "Sesi konkuren 2 gagal:"; cat "${WORK}/konk2.out"; exit 1; }
echo "Sesi 1: $(tail -1 "${WORK}/konk1.out")"
echo "Sesi 2: $(tail -1 "${WORK}/konk2.out")"
"${PSQL[@]}" -f tests/concurrent_assert.sql

echo "== Selesai: semua tes SQL lokal lulus =="
