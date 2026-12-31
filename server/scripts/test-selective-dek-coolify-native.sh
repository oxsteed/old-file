#!/bin/bash
# Explicit native synthetic test only. Requires exact cached image IDs in
# local Colima. No pull, live network, app config, credentials, data or volume.
set -euo pipefail
S="$(cd "$(dirname "$0")" && pwd)"
D="$(mktemp -d "$HOME/.local/share/oxsteed-isolated-tests/keyring-native.XXXXXX")"
d=/usr/local/bin/docker
pg=sha256:9b8a3e9df409af98166c2faa940273f65a7a09fe4d5639c12027106aaaf3f8c1
php=sha256:2a6d994513284cae8b5d8a07ae02f981d78fd286e096a0157a2fd38e482191f4
p="ox-keyring-pg-fixture-$(date +%s)-$$"
c="ox-keyring-php-fixture-$(date +%s)-$$"
cleanup_containers(){
  for f in "$D/php.cid" "$D/pg.cid"; do
    if [[ -f "$f" ]]; then
      id="$(cat "$f")"
      [[ "$id" =~ ^[a-f0-9]{64}$ ]] || continue
      "$d" --context colima rm -f "$id" >/dev/null 2>&1 || true
    fi
  done
}
cleanup(){ cleanup_containers; rm -rf -- "$D"; }
trap cleanup EXIT
trap 'exit 130' INT TERM
# Transfer only the three named synthetic sources; never mount the repo or
# an application/config/backup directory in the container.
cp "$S/selectiveDekCoolifyMutation.php" "$D/selectiveDekCoolifyMutation.php"
cp "$S/selective-dek-coolify-native-fixture.php" "$D/native.php"
cp "$S/selective-dek-coolify-native-fixture.sql" "$D/fixture.sql"
[[ "$("$d" --context colima image inspect --format '{{.Id}}' "$pg")" == "$pg" ]]
[[ "$("$d" --context colima image inspect --format '{{.Id}}' "$php")" == "$php" ]]
"$d" --context colima run --rm --pull never -d --cidfile "$D/pg.cid" --network none --memory 256m --cpus .75 --tmpfs /var/lib/postgresql/data:rw,size=128m -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=synthetic-fixture-only -e POSTGRES_DB=coolify_fixture --name "$p" "$pg" postgres -c listen_addresses=127.0.0.1 -c shared_buffers=24MB -c max_connections=12 >/dev/null
pgid="$(cat "$D/pg.cid")"; [[ "$pgid" =~ ^[a-f0-9]{64}$ ]]
for i in $(seq 1 40); do
  if "$d" --context colima exec "$pgid" pg_isready -h 127.0.0.1 -U fixture -d coolify_fixture >/dev/null; then break; fi
  sleep .5
done
"$d" --context colima exec -i "$pgid" psql -X -v ON_ERROR_STOP=1 -U fixture -d coolify_fixture < "$D/fixture.sql" >/dev/null
"$d" --context colima run --rm --pull never --cidfile "$D/php.cid" --name "$c" --network "container:$pgid" --memory 300m --cpus .75 --security-opt no-new-privileges --cap-drop ALL --entrypoint php -e APP_ENV=testing -e APP_DEBUG=false -e APP_CONFIG_CACHE=/tmp/fixture-no-cache.php -e DB_CONNECTION=pgsql -e DB_HOST=127.0.0.1 -e DB_DATABASE=coolify_fixture -e DB_USERNAME=fixture -e DB_PASSWORD=synthetic-fixture-only -e APP_KEY=base64:WFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFg= -e CACHE_STORE=array -e SESSION_DRIVER=array -e QUEUE_CONNECTION=sync -e LOG_CHANNEL=stderr --mount "type=bind,source=$D,target=/fixture,readonly" "$php" /fixture/native.php
phpid="$(cat "$D/php.cid")"; [[ "$phpid" =~ ^[a-f0-9]{64}$ ]]
cleanup_containers
! "$d" --context colima container inspect "$pgid" >/dev/null 2>&1
! "$d" --context colima container inspect "$phpid" >/dev/null 2>&1
echo "isolated_fixture_containers_removed=true"
