#!/usr/bin/env bash
# New private socket-only PG16 fixture. Never uses an existing database.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
d=$(mktemp -d /tmp/oxsteed-phone-bridge.XXXXXXXX)
cleanup(){ if [[ -s "$d/data/postmaster.pid" ]]; then pg_ctl -D "$d/data" -m fast -w stop >/dev/null || return 1; fi; rm -rf -- "$d"; }
trap cleanup EXIT
unset DATABASE_URL PGURI PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE PGPASSFILE
export LC_ALL=C
initdb --no-sync --no-locale -E UTF8 -D "$d/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$d/data" -o "-k $d -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$d/log" -w start >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -h "$d" -U synthetic -d postgres <<'SQL'
CREATE TABLE public.users(id uuid PRIMARY KEY, email text NOT NULL, phone text, country text NOT NULL DEFAULT 'US', zip_code text, state text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.direct_geocode_cache(zip_code text,lat numeric,lng numeric);
CREATE FUNCTION public.update_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
SQL
psql -X -q -v ON_ERROR_STOP=1 -h "$d" -U synthetic -d postgres -f migrations/908_users_country_confirmation.sql >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -h "$d" -U synthetic -d postgres <<'SQL'
INSERT INTO public.users(id,email,phone,zip_code,state) VALUES
 ('00000000-0000-4000-8000-000000000001','fixture1@example.invalid','+1 (555) 123-4567','12345','NY'),
 ('00000000-0000-4000-8000-000000000002','fixture2@example.invalid',NULL,'12345','NY'),
 ('00000000-0000-4000-8000-000000000003','fixture3@example.invalid','+509 12345678','00000','NY');
SQL
python3 - <<'PY' | psql -X -qAt -v ON_ERROR_STOP=1 -h "$d" -U synthetic -d postgres
from pathlib import Path
p=Path('staging/contact-leg3')
proof=(p/'phone-shape-generated-bridge-proof.sql').read_text()
marker=r'\i /tmp/phone-shape-generated-bridge.sql'
assert proof.count(marker)==1
print(proof.replace(marker,(p/'phone-shape-generated-bridge.sql').read_text()))
PY
test "$(psql -X -qAt -v ON_ERROR_STOP=1 -h "$d" -U synthetic -d postgres -c "SELECT count(*) FROM pg_attribute WHERE attrelid='public.users'::regclass AND attname='contact_phone_us_shape' AND NOT attisdropped")" = 0
echo 'Generated metadata bridge proof passed; fixture rolled back'
