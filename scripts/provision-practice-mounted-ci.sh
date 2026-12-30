#!/usr/bin/env bash
# Called only by the unprivileged native provisioner, after full PG16
# migrations/checksum replay and real restricted role preflight. Fresh hosted
# runner, all binary/dependency installation before entering no-egress netns.
set -euo pipefail
[[ "${1:-}" == --run-disposable-mounted && $# -eq 4 ]] || exit 2
[[ "${PRACTICE_NATIVE_DISPOSABLE:-}" == true && "${PRACTICE_NO_EGRESS_NET:-}" == "$(readlink /proc/self/ns/net)" && "$EUID" -ne 0 ]]
repo="$(realpath "$2")"; node_bin="$(realpath "$3")"; chrome="$(realpath "$4")"
rootdir="${PRACTICE_DISPOSABLE_ROOT:?}"
[[ -d "$rootdir" && -O "$rootdir" && -x "$chrome" ]]
[[ "$chrome" == /opt/google/chrome/chrome && ! -w "$chrome" ]]
[[ ! -f "$repo/.env" && ! -f "$repo/server/.env" && ! -f "$repo/client/.env" ]]
[[ -f "$repo/client/dist/index.html" && -d "$repo/client/dist/assets" ]]
for binary in redis-server redis-cli clamd openssl certutil curl; do command -v "$binary" >/dev/null; done
cd "$repo"
# Actual built checkout identity, not invented deployment metadata.
export COMMIT_SHA="$(git rev-parse HEAD)"
[[ "$COMMIT_SHA" =~ ^[a-f0-9]{40}$ ]]
export GIT_SHA="$COMMIT_SHA" SOURCE_COMMIT="$COMMIT_SHA"
export NODE_ENV=production OXSTEED_RUNTIME_ROLE=combined OXSTEED_MANAGED_WORKER=false PRACTICE_MIGRATIONS_MANAGED=true
export PRACTICE_FIXTURE_CHROMIUM="$chrome" PORT=5000
export PRACTICE_APP_URL=https://practice-app.test:8443 PRACTICE_PRODUCTION_API_URL=https://practice-handoff.test:9443
export APP_URL="$PRACTICE_APP_URL" CLIENT_URL="$PRACTICE_APP_URL" CORS_ORIGINS="$PRACTICE_APP_URL"
export PRACTICE_HANDOFF_SECRET="fixture-$(openssl rand -hex 32)"
export CAREERS_IP_PEPPER="$(openssl rand -hex 32)" OXSTEED_CREDIT_LEDGER_HMAC_SECRET="$(openssl rand -hex 32)"
export ORIGIN_SHARED_SECRET="$(openssl rand -hex 32)" TRUST_PROXY_HOPS=1
export AWS_S3_BUCKET=fixture-practice-bucket AWS_S3_ENDPOINT=https://practice-store.test:9444
export AWS_ACCESS_KEY_ID="$(openssl rand -hex 16)" AWS_SECRET_ACCESS_KEY="$(openssl rand -hex 32)" AWS_REGION=us-east-1 S3_FORCE_PATH_STYLE=true
export AWS_EC2_METADATA_DISABLED=true
export MEDIA_CSAM_MODE=vendor MEDIA_CSAM_CERTIFIED=true MEDIA_CLOUDFLARE_HOST=practice-store.test:9444
export MEDIA_CLOUDFLARE_PUBLIC_BASE_URL=https://practice-store.test:9444 CSAM_VENDOR=thorn
export CSAM_THORN_API_KEY="$(openssl rand -hex 32)" CSAM_THORN_BASE_URL=https://practice-store.test:9445
export FILE_SCAN_REQUIRE_MALWARE=true FILE_SCAN_ALLOW_SKIP=false CLAMAV_HOST=practice-clamav CLAMAV_PORT=3310
export GROWTH_TRACKING_HARD_OFF=true SENTRY_ENABLED=false SENTRY_ENVIRONMENT=practice
export REDIS_ALLOW_PLAINTEXT=true REDIS_SSL_REQUIRE_TLS=false
redis_pw="$(openssl rand -hex 32)"
export REDIS_URL="redis://:$redis_pw@practice-redis:6379"
export LOCAL_UPLOAD_DIR="$rootdir/runtime-uploads" WEB_ASSET_STORE="$rootdir/web-assets"
export NODE_EXTRA_CA_CERTS="$rootdir/fixture-ca.pem"
umask 077
# Generate private test CA and leaf; no disabled TLS verification or browser
# ignoreHTTPSErrors. Trust only inside the disposable HOME and Node process.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Disposable Practice Fixture CA' \
  -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout "$rootdir/fixture-ca-key.pem" -out "$NODE_EXTRA_CA_CERTS" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=practice-app.test' -keyout "$rootdir/fixture-key.pem" -out "$rootdir/fixture.csr" 2>/dev/null
printf 'subjectAltName=DNS:practice-app.test,DNS:practice-handoff.test,DNS:practice-store.test\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\nbasicConstraints=critical,CA:FALSE\n' > "$rootdir/fixture.ext"
openssl x509 -req -in "$rootdir/fixture.csr" -CA "$NODE_EXTRA_CA_CERTS" -CAkey "$rootdir/fixture-ca-key.pem" -CAcreateserial -days 1 -extfile "$rootdir/fixture.ext" -out "$rootdir/fixture-cert.pem" 2>/dev/null
cp "$rootdir/fixture-key.pem" "$rootdir/handoff-key.pem"; cp "$rootdir/fixture-cert.pem" "$rootdir/handoff-cert.pem"
mkdir -p "$HOME/.pki/nssdb"
certutil -N --empty-password -d "sql:$HOME/.pki/nssdb"
certutil -A -d "sql:$HOME/.pki/nssdb" -n 'Disposable Practice Fixture CA' -t 'C,,' -i "$NODE_EXTRA_CA_CERTS"
# Local scanner database contains synthetic fixture signature only; verifies
# actual ClamAV INSTREAM clean/flag decisions, not production signature freshness.
mkdir -p "$rootdir/clamav-db"
printf 'PracticeFixtureMarker:0:*:50524143544943455f464958545552455f5343414e5f4d41524b45525f4e4f545f4d414c57415245\n' > "$rootdir/clamav-db/fixture.ndb"
cat > "$rootdir/clamd.conf" <<CFG
Foreground yes
DatabaseDirectory $rootdir/clamav-db
TCPSocket 3310
TCPAddr 127.0.0.1
LogFile $rootdir/clamd.log
LogTime yes
MaxThreads 2
StreamMaxLength 5M
CFG
clamd --config-file="$rootdir/clamd.conf" > "$rootdir/clamd-process.log" 2>&1 &
clam_pid=$!
# Password local file, never printed or put into a command argument.
cat > "$rootdir/redis.conf" <<CFG
bind 127.0.0.1
port 6379
protected-mode yes
requirepass $redis_pw
save ""
appendonly no
dir $rootdir
CFG
redis-server "$rootdir/redis.conf" > "$rootdir/redis.log" 2>&1 &
redis_pid=$!
# Local S3, proxy, hash endpoint process receives only its own synthetic
# credentials, not DB owner/probe DSNs or the database application DSN.
env -u MIGRATION_DATABASE_URL -u PRACTICE_NATIVE_OWNER_URL -u PRACTICE_NATIVE_STANDARD_PROBE_URL -u DATABASE_URL -u PRACTICE_NATIVE_APP_URL \
  "$node_bin" server/scripts/practiceMountedLocalDependencies.cjs --run-disposable-local-dependencies > "$rootdir/dependencies.log" 2>&1 &
deps_pid=$!
app_pid=''
stop(){ [[ -z "$app_pid" ]]||kill "$app_pid" 2>/dev/null||true; kill "$clam_pid" "$redis_pid" "$deps_pid" 2>/dev/null||true; wait 2>/dev/null||true; }
trap stop EXIT
for i in $(seq 1 60);do
  kill -0 "$clam_pid" "$redis_pid" "$deps_pid" || { echo 'A local fixture dependency exited'; exit 1; }
  if test -f "$rootdir/local-dependencies-ready" && [[ "$(REDISCLI_AUTH="$redis_pw" redis-cli -h practice-redis PING 2>/dev/null)" == PONG ]] \
    && "$node_bin" -e 'require("./server/services/fileScanService").checkHealth().then(x=>process.exit(x.status==="healthy"?0:1))';then break;fi
  sleep 1
done
test -f "$rootdir/local-dependencies-ready"
[[ "$(REDISCLI_AUTH="$redis_pw" redis-cli -h practice-redis PING)" == PONG ]]
"$node_bin" - <<'NODE'
const scan=require('./server/services/fileScanService'),assert=require('node:assert/strict');
(async()=>{
 const clean=await scan.scanBuffer(Buffer.from('synthetic harmless fixture'));
 const flagged=await scan.scanBuffer(Buffer.from('PRACTICE_FIXTURE_SCAN_MARKER_NOT_MALWARE'));
 assert.equal(clean.provider,'clamav');assert.equal(clean.clean,true);assert.equal(clean.skipped,false);
 assert.equal(flagged.provider,'clamav');assert.equal(flagged.clean,false);assert.equal(flagged.skipped,false);
 console.log('Actual local ClamAV clean and synthetic-marker flag passed');
})().catch(()=>process.exit(1));
NODE
"$node_bin" --test server/scripts/testPracticeMountedLocalProtocol.cjs
# Same production app startup configuration, owner credentials stripped.
# Match docker-compose.practice.yml: one actual combined runtime acquires
# the isolated database worker lease. No invented delegated readiness or
# ordinary production job endpoint. Kernel no-egress still applies.
env -u MIGRATION_DATABASE_URL -u PRACTICE_NATIVE_OWNER_URL -u PRACTICE_NATIVE_STANDARD_PROBE_URL \
  "$node_bin" server/scripts/prepare-runtime-schema.cjs
env -u MIGRATION_DATABASE_URL -u PRACTICE_NATIVE_OWNER_URL -u PRACTICE_NATIVE_STANDARD_PROBE_URL \
  "$node_bin" server/scripts/sync-web-assets.cjs
env -u MIGRATION_DATABASE_URL -u PRACTICE_NATIVE_OWNER_URL -u PRACTICE_NATIVE_STANDARD_PROBE_URL \
  "$node_bin" server/index.js > "$rootdir/app.log" 2>&1 &
app_pid=$!
diagnose_startup(){
  "$node_bin" server/scripts/reportPracticeMountedStartupFailure.cjs --report-disposable-startup || true
}
ready=false
for i in $(seq 1 120);do
  kill -0 "$app_pid" || { echo 'Production-configured local app exited before ready (sanitized diagnostics only)'; diagnose_startup; exit 1; }
  if curl -sSf --cacert "$NODE_EXTRA_CA_CERTS" https://practice-app.test:8443/ready -o "$rootdir/app-ready.json";then ready=true;break;fi
  sleep 1
done
[[ "$ready" == true ]] || { diagnose_startup; exit 1; }
"$node_bin" -e 'const x=require(process.argv[1]);if(x.status!=="ready"||x.release!==process.env.COMMIT_SHA||x.checks?.creditRail?.enabled!==false||x.checks?.workers?.ok!==true||x.checks?.workers?.mode!=="combined")process.exit(1)' "$rootdir/app-ready.json"
# Real mounted browser and independent physical cleanup run in namespace.
"$node_bin" client/scripts/practiceMountedAcceptance.fixture.cjs --run-disposable-mounted
printf 'Mounted local TLS/Redis/ClamAV/private S3/native cleanup gate passed; no external provider route.\n'
