#!/bin/bash
# Disposable Redis7/ioredis test for hosts without a local Redis TLS binary.
# Exact cached images, no pulls, no production container/network/DSN.
set -euo pipefail
S="$(cd "$(dirname "$0")" && pwd)"
R="$(cd "$S/../.." && pwd)"
d=/usr/local/bin/docker
redis=sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
nodeimage=sha256:780910253b9376ca7843bd98e8309927e4741468c1a4a7d5c720137fb443378c
parent="$HOME/.local/share/oxsteed-isolated-tests";mkdir -p "$parent";D="$(mktemp -d "$parent/redis-tls-native.XXXXXX")";chmod 700 "$D";D="$(cd "$D" && pwd -P)"
cleanup(){ if [[ -f "$D/redis.cid" ]];then id="$(cat "$D/redis.cid")";[[ "$id" =~ ^[a-f0-9]{64}$ ]]&& "$d" --context colima rm -f "$id" >/dev/null 2>&1 || true;fi;rm -rf -- "$D";};trap cleanup EXIT
[[ "$("$d" --context colima image inspect --format '{{.Id}}' "$redis")" == "$redis" && "$("$d" --context colima image inspect --format '{{.Id}}' "$nodeimage")" == "$nodeimage" ]]
mkdir -m700 "$D/source" "$D/source/scripts" "$D/source/utils"
cp "$S/internalTransportTlsFixture.cjs" "$D/source/scripts/"
cp "$R/server/utils/databaseConfig.js" "$R/server/utils/redisConfig.js" "$D/source/utils/"
env -i PATH="$PATH" HOME="$D" LC_ALL=C bash "$R/scripts/provision-internal-tls.sh" init "$D/ca" localhost localhost >/dev/null
env -i PATH="$PATH" HOME="$D" LC_ALL=C bash "$R/scripts/provision-internal-tls.sh" init "$D/wrong" localhost localhost >/dev/null
password="fixture-tls-$(openssl rand -hex 16)"
cat > "$D/redis.conf" <<CFG
bind 127.0.0.1
port 0
tls-port 16379
tls-auth-clients no
tls-cert-file /fixture/ca/redis.crt
tls-key-file /fixture/ca/redis.key
tls-ca-cert-file /fixture/ca/ca.crt
requirepass $password
save ""
appendonly no
daemonize no
dir /tmp
loglevel warning
CFG
chmod 600 "$D/redis.conf"
phase(){
 local accept="$1"
 "$d" --context colima run --rm --pull never -d --network none --cidfile "$D/redis.cid" --name "ox-redis-tls-native-$$-$accept" --memory 192m --cpus .75 --security-opt no-new-privileges --cap-drop ALL --entrypoint redis-server --mount "type=bind,source=$D,target=/fixture,readonly" "$redis" /fixture/redis.conf >/dev/null
 local id="$(cat "$D/redis.cid")";[[ "$id" =~ ^[a-f0-9]{64}$ ]]
 [[ "$("$d" --context colima inspect --format '{{.Id}}|{{.Image}}|{{.HostConfig.NetworkMode}}' "$id")" == "$id|$redis|none" ]]
 for i in $(seq 1 30);do if "$d" --context colima exec "$id" sh -c 'test "$(redis-server --version | cut -d" " -f3 | cut -d= -f2 | cut -d. -f1)" = 7' >/dev/null 2>&1;then break;fi;sleep .2;done
 printf '%s' "$password" | "$d" --context colima run --rm --pull never -i --network "container:$id" --memory 192m --cpus .75 --security-opt no-new-privileges --cap-drop ALL --read-only --entrypoint node --workdir /fixture/source -e NODE_ENV=test -e NODE_PATH=/app/server/node_modules --mount "type=bind,source=$D,target=/fixture,readonly" "$nodeimage" -e 'const fs=require("node:fs"),assert=require("node:assert/strict");const {redisFixtureProof}=require("/fixture/source/scripts/internalTransportTlsFixture.cjs");const password=fs.readFileSync(0,"utf8");const acceptIp=process.argv[1]==="true";assert.equal(require("ioredis/package.json").version,"5.10.1");redisFixtureProof({port:16379,password,ca:fs.readFileSync("/fixture/ca/ca.crt","utf8"),wrongCa:fs.readFileSync("/fixture/wrong/ca.crt","utf8"),acceptIp}).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error("isolated Redis TLS fixture refused");process.exitCode=1})' "$accept"
 "$d" --context colima rm -f "$id" >/dev/null;rm "$D/redis.cid"
 ! "$d" --context colima container inspect "$id" >/dev/null 2>&1
}
phase false
env -i PATH="$PATH" HOME="$D" LC_ALL=C bash "$R/scripts/provision-internal-tls.sh" rotate "$D/ca" 127.0.0.1 127.0.0.1 localhost >/dev/null
phase true
echo isolated_redis_tls_fixture_removed=true
