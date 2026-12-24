#!/usr/bin/env bash
# =====================================================================
# Uji backup & restore SUNGGUHAN (lingkungan lokal disposable):
#   cluster sementara -> migrasi + data tes -> pg_dump -> database
#   dihapus total -> buat ulang -> restore -> bandingkan jumlah baris
#   semua tabel. Gagal bila ada tabel yang tidak kembali utuh.
# Pola cluster mengikuti tests/run_sql_tests.sh (user postgres).
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PG_BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
PORT=54511
WORK="$(su postgres -s /bin/bash -c 'mktemp -d /tmp/cf-backup.XXXXXX')"
DATA="$WORK/data"; SOCK="$WORK/sock"; mkdir -p "$SOCK"; chown postgres:postgres "$SOCK"
cleanup() {
  su postgres -s /bin/bash -c "$PG_BIN/pg_ctl -D $DATA -m immediate stop" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

su postgres -s /bin/bash -c "$PG_BIN/initdb -D $DATA -U postgres --auth=trust" >/dev/null
su postgres -s /bin/bash -c "$PG_BIN/pg_ctl -D $DATA -o '-p $PORT -k $SOCK' -l $WORK/log -w start" >/dev/null
PSQL="$PG_BIN/psql -h $SOCK -p $PORT -U postgres -v ON_ERROR_STOP=1 -qAt"
$PSQL -c "create database cf_asal" >/dev/null

$PSQL -d cf_asal -f tests/local_auth_stub.sql >/dev/null
for m in supabase/migrations/[0-9]*.sql; do $PSQL -d cf_asal -f "$ROOT/$m" >/dev/null; done
$PSQL -d cf_asal -f tests/cashflow_sql_local.sql >/dev/null 2>&1 || true

counts() {
  $PSQL -d "$1" -c "
    select string_agg(t || '=' || c, ',' order by t) from (
      select tablename as t,
             (xpath('/row/c/text()',
               query_to_xml(format('select count(*) as c from public.%I', tablename),
                            false, true, '')))[1]::text as c
      from pg_tables where schemaname = 'public' and tablename <> 'uji_vars'
    ) s"
}
BEFORE=$(counts cf_asal)

su postgres -s /bin/bash -c "$PG_BIN/pg_dump -h $SOCK -p $PORT -U postgres -d cf_asal -f $WORK/backup.sql"
$PSQL -c "drop database cf_asal" >/dev/null
$PSQL -c "create database cf_pulih" >/dev/null
$PSQL -d cf_pulih -f "$WORK/backup.sql" >/dev/null 2>&1
AFTER=$(counts cf_pulih)

if [ "$BEFORE" = "$AFTER" ]; then
  echo "BACKUP/RESTORE: LULUS — semua tabel kembali utuh"
  echo "$BEFORE" | tr ',' '\n'
else
  echo "BACKUP/RESTORE: GAGAL"
  diff <(echo "$BEFORE" | tr ',' '\n') <(echo "$AFTER" | tr ',' '\n') || true
  exit 1
fi
