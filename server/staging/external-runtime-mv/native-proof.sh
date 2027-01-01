#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $(id -u) -ne 0 ]] || { echo 'Unprivileged fixture only' >&2; exit 1; }
bin="${PG16_BIN_DIR:?Provide absolute PG16_BIN_DIR}"
[[ "$bin" = /* ]] || exit 1
for ex in postgres initdb pg_ctl psql; do test -x "$bin/$ex"; done
"$bin/postgres" --version | grep -Eq 'PostgreSQL\) 16(\.|$)'
test "$(sha256sum ../../migrations/170_cancellation_transparency_stats.sql | cut -d ' ' -f1)" = cf7ccf50de473c50f1a50648bddd222201fc9a43cd800aa906e649a517477800
tmp=$(mktemp -d /tmp/ox-mv-fixture.XXXXXX); chmod 700 "$tmp"
port=$((20000 + RANDOM))
fenv(){ env -i PATH="$PATH" HOME="$tmp" LC_ALL=C "$@"; }
cleanup(){
  if [[ -f "$tmp/db/postmaster.pid" ]]; then
    fenv "$bin/pg_ctl" -D "$tmp/db" -m immediate -w stop >/dev/null 2>&1 || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
fenv "$bin/initdb" -D "$tmp/db" -A trust -U fixture_admin --no-locale --encoding=UTF8 >/dev/null
fenv "$bin/pg_ctl" -D "$tmp/db" -l "$tmp/pg.log" -o "-h '' -k $tmp -p $port -c max_connections=8 -c shared_buffers=16MB -c unix_socket_permissions=0700" -w start >/dev/null
as(){ fenv "$bin/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p "$port" -d postgres -U "$1" "${@:2}"; }
admin(){ as fixture_admin "$@"; }
test "$(admin -c "SELECT current_user||'|'||session_user||'|'||current_database()||'|'||(inet_server_addr() IS NULL)::text||'|'||current_setting('listen_addresses')")" = 'fixture_admin|fixture_admin|postgres|true|'
test "$(admin -c 'SHOW server_version_num')" -ge 160000
test "$(admin -c 'SHOW server_version_num')" -lt 170000
test "$(cd "$(admin -c 'SHOW data_directory')" && pwd -P)" = "$(cd "$tmp/db" && pwd -P)"
admin <<'SQL'
CREATE TABLE public.jobs(client_id integer,assigned_helper_id integer,status text,created_at timestamptz,cancelled_at timestamptz,scheduled_date timestamptz,assigned_at timestamptz,deleted_at timestamptz,private_marker text);
INSERT INTO public.jobs VALUES(1,2,'cancelled',now()-interval '2 day',now()-interval '1 day',now(),now()-interval '2 day',NULL,'synthetic');
CREATE TABLE public._migrations(filename text,status text,checksum text);
SQL
admin -f ../../migrations/170_cancellation_transparency_stats.sql >/dev/null
admin -f wrappers-fixture-only.sql >/dev/null
admin -c 'GRANT SELECT(filename,status,checksum) ON public._migrations TO fixture_runtime'
q=$(node -e "process.stdout.write(require('../../services/externalRuntimeRolePreflight.js').externalRuntimeRoleQuery)")
test "$(as fixture_runtime -c "BEGIN READ ONLY; $q; COMMIT;")" = 't|t|t|t|t'
admin -c "INSERT INTO public.jobs VALUES(1,2,'cancelled',now()-interval '2 day',now()-interval '1 day',now(),now()-interval '2 day',NULL,'synthetic-new')"
deny(){ if as "$1" -c "$2" >/dev/null 2>&1; then echo 'Unexpected permission accepted' >&2; exit 1; fi; }
deny fixture_runtime 'REFRESH MATERIALIZED VIEW public.customer_cancellation_stats'
deny fixture_runtime 'REFRESH MATERIALIZED VIEW public.helper_cancellation_stats'
deny fixture_runtime 'SELECT * FROM public.jobs'
deny fixture_runtime 'UPDATE public._migrations SET checksum=checksum'
deny fixture_runtime 'CREATE TABLE public.unauthorized(id int)'
deny fixture_runtime 'SET ROLE fixture_mv_owner'
deny fixture_outside 'SELECT public.refresh_customer_cancellation_stats()'
deny fixture_outside 'SELECT public.refresh_helper_cancellation_stats()'
deny fixture_runtime 'SELECT public.refresh_customer_cancellation_stats(0)'
deny fixture_runtime 'ALTER MATERIALIZED VIEW public.customer_cancellation_stats RENAME TO forbidden'
test "$(as fixture_runtime -c "SELECT current_user=session_user AND current_user='fixture_runtime'")" = t
test "$(as fixture_runtime -c "SELECT customer.cancellations_total||'|'||helper.accepted_job_cancellations FROM public.customer_cancellation_stats customer CROSS JOIN public.helper_cancellation_stats helper WHERE customer.client_id=1 AND helper.assigned_helper_id=2")" = '1|1'
as fixture_runtime -c 'SELECT public.refresh_customer_cancellation_stats(); SELECT public.refresh_helper_cancellation_stats()' >/dev/null
test "$(as fixture_runtime -c "SELECT customer.cancellations_total||'|'||helper.accepted_job_cancellations FROM public.customer_cancellation_stats customer CROSS JOIN public.helper_cancellation_stats helper WHERE customer.client_id=1 AND helper.assigned_helper_id=2")" = '2|2'
test "$(admin -c "SELECT (NOT rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit)::text FROM pg_catalog.pg_roles WHERE rolname='fixture_mv_owner'")" = true
test "$(admin -c "SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member IN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('fixture_runtime','fixture_mv_owner'))")" = 0
test "$(admin -c "SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace JOIN pg_catalog.pg_roles r ON r.oid=p.proowner WHERE n.nspname='public' AND p.proname IN ('refresh_customer_cancellation_stats','refresh_helper_cancellation_stats') AND r.rolname='fixture_mv_owner' AND p.prosecdef AND p.pronargs=0 AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']")" = 2
test "$(admin -c "SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE n.nspname='public' AND p.proname IN ('refresh_customer_cancellation_stats','refresh_helper_cancellation_stats') AND a.grantee=0 AND a.privilege_type='EXECUTE'")" = 0
echo 'PASS two fixed scope refresh wrappers, actual restricted LOGIN, owner/ACL/no-PUBLIC/no-membership proof'
