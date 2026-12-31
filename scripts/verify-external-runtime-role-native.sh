#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Require the exact local PG16 executable directory. No host, database URL,
# pre-existing server or inherited PG connection settings are accepted.
bin="${PG16_BIN_DIR:?Provide absolute PG16_BIN_DIR}"
[[ "$bin" = /* ]] || { echo "Absolute PG16_BIN_DIR required" >&2; exit 1; }
for executable in postgres initdb pg_ctl psql; do
  test -x "$bin/$executable" || { echo "PostgreSQL 16 binaries required" >&2; exit 1; }
done
"$bin/postgres" --version | grep -Eq "PostgreSQL\) 16(\.|$)" || { echo "PostgreSQL 16 required" >&2; exit 1; }
fixture_env(){ env -i PATH="$PATH" HOME="$HOME" LC_ALL=C "$@"; }
tmp=$(mktemp -d /tmp/ox-rrole.XXXXXX)
chmod 700 "$tmp"
# Unique private Unix socket directory; random port only selects its filename.
port=$((20000 + RANDOM))
cleanup(){
  if [[ -f "$tmp/db/postmaster.pid" ]]; then
    fixture_env "$bin/pg_ctl" -D "$tmp/db" -m immediate -w stop >/dev/null 2>&1 || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
fixture_env "$bin/initdb" -D "$tmp/db" -A trust -U fixture_owner --no-locale --encoding=UTF8 >/dev/null
fixture_env "$bin/pg_ctl" -D "$tmp/db" -l "$tmp/pg.log" -o "-h '' -k $tmp -p $port -c max_connections=8 -c shared_buffers=16MB" -w start >/dev/null
admin(){ fixture_env "$bin/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p "$port" -d postgres -U fixture_owner "$@"; }
# Authenticate the target before any synthetic DDL.
test "$(admin -c "SELECT current_user || '|' || session_user || '|' || current_database() || '|' || (inet_server_addr() IS NULL)::text || '|' || current_setting('listen_addresses')")" = 'fixture_owner|fixture_owner|postgres|true|'
test "$(admin -c 'SHOW server_version_num')" -ge 160000
test "$(admin -c 'SHOW server_version_num')" -lt 170000
data_dir=$(admin -c 'SHOW data_directory')
test "$(cd "$data_dir" && pwd -P)" = "$(cd "$tmp/db" && pwd -P)"
query=$(node -e "process.stdout.write(require('./server/services/externalRuntimeRolePreflight').externalRuntimeRoleQuery)")
as_runtime(){ fixture_env "$bin/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p "$port" -d postgres -U app_fixture -c "BEGIN READ ONLY; $query; COMMIT;"; }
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
