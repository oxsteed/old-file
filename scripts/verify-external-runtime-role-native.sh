#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bin="${PG16_BIN:-$(pg_config --bindir)}"
"$bin/postgres" --version | grep -Eq "PostgreSQL\) 16(\.|$)" || { echo "PostgreSQL 16 required" >&2; exit 1; }
export PATH="$bin:$PATH"
tmp=$(mktemp -d /tmp/runtime-role-fixture.XXXXXX)
chmod 700 "$tmp"
trap 'pg_ctl -D "$tmp/db" -m immediate stop >/dev/null 2>&1 || :; rm -rf "$tmp"' EXIT
initdb -D "$tmp/db" -A trust -U fixture_owner --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$tmp/db" -l "$tmp/pg.log" -o "-h '' -k $tmp -p 59427" start >/dev/null
admin(){ env -i PATH="$PATH" psql -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 59427 -d postgres -U fixture_owner "$@"; }
query=$(node -e "process.stdout.write(require('./server/services/externalRuntimeRolePreflight').externalRuntimeRoleQuery)")
as_runtime(){ env -i PATH="$PATH" psql -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 59427 -d postgres -U app_fixture -c "BEGIN READ ONLY; $query; COMMIT;"; }
admin <<'SQL'
CREATE ROLE app_fixture LOGIN NOINHERIT;
CREATE ROLE fixture_member NOLOGIN;
CREATE TABLE public._migrations(filename text,status text,checksum text);
GRANT SELECT(filename,status,checksum) ON public._migrations TO app_fixture;
SQL
test "$(as_runtime)" = "t|t|t|t|t"
echo 'PASS restricted actual LOGIN (column-select-only ledger)'
admin -c 'GRANT fixture_member TO app_fixture'
test "$(as_runtime)" = "t|f|t|t|t"
admin -c 'REVOKE fixture_member FROM app_fixture'
echo 'PASS membership denied'
admin -c 'GRANT UPDATE(checksum) ON public._migrations TO app_fixture'
test "$(as_runtime)" = "t|t|t|t|f"
admin -c 'REVOKE UPDATE(checksum) ON public._migrations FROM app_fixture'
echo 'PASS column-write privilege denied'
admin -c 'GRANT TRUNCATE ON public._migrations TO PUBLIC'
test "$(as_runtime)" = "t|t|t|t|f"
admin -c 'REVOKE TRUNCATE ON public._migrations FROM PUBLIC'
echo 'PASS effective PUBLIC ledger privilege denied'
admin -c 'GRANT CREATE ON SCHEMA public TO app_fixture'
test "$(as_runtime)" = "t|t|t|f|t"
admin -c 'REVOKE CREATE ON SCHEMA public FROM app_fixture'
echo 'PASS effective schema CREATE denied'
admin -c 'CREATE TABLE public.owner_probe(id int); ALTER TABLE public.owner_probe OWNER TO app_fixture'
test "$(as_runtime)" = "t|t|f|t|t"
admin -c 'DROP TABLE public.owner_probe'
echo 'PASS table ownership denied'
admin -c 'ALTER ROLE app_fixture INHERIT'
test "$(as_runtime)" = "f|t|t|t|t"
admin -c 'ALTER ROLE app_fixture NOINHERIT'
echo 'PASS INHERIT role denied'
test "$(admin -c "SET ROLE app_fixture; $query")" = "f|t|t|t|t"
echo 'PASS SET ROLE not treated as actual LOGIN'
test "$(as_runtime)" = "t|t|t|t|t"
echo 'PASS final clean role'
admin -c 'GRANT SELECT(checksum) ON public._migrations TO app_fixture WITH GRANT OPTION'
test "$(as_runtime)" = 't|t|t|t|f'
admin -c 'REVOKE GRANT OPTION FOR SELECT(checksum) ON public._migrations FROM app_fixture'
echo 'PASS column grant option denied'
admin -c 'GRANT CREATE ON DATABASE postgres TO app_fixture'
test "$(as_runtime)" = 't|t|t|f|t'
admin -c 'REVOKE CREATE ON DATABASE postgres FROM app_fixture'
echo 'PASS database CREATE denied'
test "$(as_runtime)" = 't|t|t|t|t'
