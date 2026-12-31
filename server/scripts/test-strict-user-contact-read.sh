#!/usr/bin/env bash
# Ephemeral PG16 loopback-only cluster and synthetic login. No supplied DSN,
# no access to preexisting databases, and no production authority.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(id -u) == 0 ]]; then echo "Disposable native fixture requires non-root runner" >&2; exit 1; fi
umask 077
dir=$(mktemp -d /tmp/oxsteed-owner-contact-native.XXXXXXXX)
cleanup(){ if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || return 1; fi; rm -rf -- "$dir"; }
trap cleanup EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE PGPASSFILE DATABASE_URL
pass=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')
printf '%s\n' "$pass" > "$dir/pw"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A scram-sha-256 --pwfile="$dir/pw" -U synthetic_owner >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -p $port -c listen_addresses=127.0.0.1 -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
PGPASSWORD="$pass" createdb -h "$dir" -p "$port" -U synthetic_owner strict_user_contact_fixture
env -i PATH="$PATH" NODE_ENV=synthetic-owner-fixture SYNTHETIC_FIXTURE_PASSWORD="$pass" node scripts/rehearseStrictUserContactRead.cjs --native-strict-contact-fixture "$dir" "$port"
