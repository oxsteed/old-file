#!/usr/bin/env bash
# Disposable native PostgreSQL only. No DATABASE_URL or app environment.
set -euo pipefail
umask 077
export LC_ALL=C
HERE=$(cd "$(dirname "$0")" && pwd)
SERVER=$(cd "$HERE/../.." && pwd)
T=$(mktemp -d)
cleanup(){ pg_ctl -D "$T/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$T"; }
trap cleanup EXIT
mkdir "$T/socket"
initdb --no-locale -A trust -D "$T/db" >/dev/null
pg_ctl -D "$T/db" -l "$T/postgres.log" -o "-h '' -k '$T/socket' -p 55432" -w start >/dev/null
export PGHOST="$T/socket" PGPORT=55432 PGDATABASE=postgres
P=(psql -X --no-psqlrc -v ON_ERROR_STOP=1 -Atq)
A=00000000-0000-4000-8000-000000000111
"${P[@]}" -c 'CREATE TABLE users(id uuid PRIMARY KEY); CREATE ROLE c360_writer LOGIN; CREATE ROLE c360_other LOGIN;'
"${P[@]}" -f "$SERVER/migrations/20261103121000_customer360_summaries.sql"
"${P[@]}" -f "$HERE/schema.sql"
"${P[@]}" -c "INSERT INTO users VALUES('$A'); INSERT INTO customer360_summaries(customer_id,model_version,summary) VALUES('$A','c360-summary-v1','{\"health\":null,\"lifecycle\":null}'); INSERT INTO customer360_profile_jsonb_private VALUES('$A','v2.fixtureA','v2.fixtureB'); GRANT SELECT,UPDATE ON customer360_summaries TO c360_writer;"
deny(){
  local role=$1 sql=$2 state=$3
  if "${P[@]}" -U "$role" -v VERBOSITY=verbose -c "$sql" >"$T/deny.log" 2>&1; then echo 'unexpected native permission success'; exit 1; fi
  grep -q "$state" "$T/deny.log"
}
deny c360_writer "SELECT * FROM customer360_profile_jsonb_private" 42501
deny c360_other "INSERT INTO customer360_profile_jsonb_private VALUES('$A','v2.fake','v2.fake')" 42501
deny c360_writer "SELECT invalidate_customer360_profile_jsonb_private()" 42501
"${P[@]}" -U c360_writer -c "UPDATE customer360_summaries SET dirty_since=NOW() WHERE customer_id='$A';"
test "$("${P[@]}" -c 'SELECT count(*) FROM customer360_profile_jsonb_private')" = 1
# Hold canonical lock in exact source order. Another actual LOGIN cannot
# change the revision until capture transaction ends.
(
  "${P[@]}" -c "BEGIN; SELECT customer_id FROM customer360_summaries WHERE customer_id='$A' FOR UPDATE; SELECT pg_sleep(3); COMMIT;" >"$T/lock.log"
) &
H=$!
for i in $(seq 1 30); do
  if test "$("${P[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep' AND query LIKE 'BEGIN; SELECT customer_id FROM customer360_summaries%'")" = 1; then break; fi
  sleep .1
done
deny c360_writer "SET lock_timeout='200ms'; UPDATE customer360_summaries SET event_watermark=1 WHERE customer_id='$A'" 55P03
wait "$H"
"${P[@]}" -U c360_writer -c "UPDATE customer360_summaries SET event_watermark=1 WHERE customer_id='$A';"
test "$("${P[@]}" -c 'SELECT count(*) FROM customer360_profile_jsonb_private')" = 0
echo 'PASS native separate restricted LOGINs, direct access denied, stale revision blocked and invalidated'
