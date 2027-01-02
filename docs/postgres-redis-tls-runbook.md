# Postgres and Redis internal TLS runbook (D-2451)

Long-term system: a private OxSteed CA issues leaf certificates for the
Coolify Postgres and Redis service names; the app verifies them
(`sslmode=verify-full` + CA for Postgres, `rediss://` + CA for Redis);
the server side accepts TLS only (`hostssl` in pg_hba, Redis
`tls-port` with plaintext port disabled); `DATABASE_SSL_REQUIRE_TLS` /
`REDIS_SSL_REQUIRE_TLS` then close the D-2439 private-network plaintext
bridge permanently, and `scripts/check-tls-posture.cjs --strict` is the
regression gate.

Why staged: deleting the plaintext bridge before certificates exist
repeats the 2026-12-21 outage (D-2439). Each stage below is safe to stop
at, and rollback is removing the env values set in that stage.

Topology fact: `docker-compose.coolify.yml` contains only the app and
ClamAV. Postgres and Redis are separate Coolify resources on the shared
external network, so their certificates are provisioned into those
resources, not into the app compose. Moving Postgres into the app
compose was rejected: it forces a data-volume migration for no TLS gain.

## What the code already does (this checkpoint)

- `server/utils/databaseConfig.js`: verified TLS by default on public
  hosts (D-2430), private-host plaintext bridge (D-2439),
  `DATABASE_SSL_REQUIRE_TLS=true` kill switch that refuses plaintext and
  skip-verify on any host, CA bundle validation (old+new CA for
  rotation, parse + validity window, fail closed), pinned `servername`.
- `buildDatabaseConnectionConfig` strips `sslmode` from the URL handed
  to pg. This matters: pg-connection-string turns `sslmode` into its own
  ssl object and pg lets it override an explicit `ssl:{ca}`, silently
  dropping the CA (verified against pg 8.20; regression test in
  `databaseConfig.test.js`). All runtime pools/clients use it.
- `server/utils/redisConfig.js`: same posture for Redis, wired into the
  shared client, realtime adapter, payment queue, and growth queue.
- `scripts/provision-internal-tls.sh`: `init` / `rotate` / `check` for
  the CA and leaves (SANs = service names, keys 0600, overwrite refused).
- `scripts/check-tls-posture.cjs [--strict]`: secret-free posture gate.
- Compose plumbs every new variable with bridge-preserving defaults, so
  deploying this checkpoint changes no live behavior.
- Required-TLS modes additionally pin a TLS 1.2 minimum in actual connector
  options, independent of Node process defaults. The strict posture gate
  verifies that explicit floor for both primary dependencies and configured
  Growth Redis; optional bridge and transition modes remain unchanged.
  Synthetic loopback-only TLS handshakes confirm the strict floor rejects
  TLS 1.1 even under a deliberately lowered process default, accepts a
  trusted TLS 1.2 certificate, and still denies wrong certificate identity.
  This is not production transport or certificate deployment proof.

Local proof (2026-12-21): throwaway Postgres with the generated cert,
`hostssl`-only pg_hba: app config connected `ssl=true, TLSv1.3`;
plaintext refused by pg_hba; wrong CA refused
(`SELF_SIGNED_CERT_IN_CHAIN`). Redis has no local server binary here, so
Redis is unit-tested only; verify live at cutover (step 6).

## Operator cutover (Emile, Coolify; Atlas verifies read-only)

Confirm the exact internal hostnames first: the host part of the live
`DATABASE_URL` and `REDIS_URL` in Coolify (call them `<pg-host>` and
`<redis-host>` below). The certificate SANs must match them exactly.

1. Generate material on the Mac (never in the repo; `internal-tls/` is
   gitignored):
   `scripts/provision-internal-tls.sh init ~/internal-tls <pg-host> <redis-host>`
   then `scripts/provision-internal-tls.sh check ~/internal-tls <pg-host> <redis-host>`.
   Use the exact URL authority host (not a URI, wildcard, or host:port).
   Literal IPv4 and IPv6 addresses receive IP SANs; DNS/service names receive
   DNS SANs. Bracketed IPv6 URI authorities are normalized before issuing
   and checking. If a private IP may change, prefer a stable private DNS
   service name and verify that exact topology before cutover; no runtime
   TLS flag is enabled by certificate preparation alone.
   Custody: `ca.key` stays offline with Emile (same custody class as the
   encryption backup key). Only `ca.crt`, `postgres.crt/.key`,
   `redis.crt/.key` go to Coolify.
2. Postgres resource in Coolify: mount `postgres.crt`, `postgres.key`
   (0600, owned by the postgres user), and `ca.crt` into the data
   directory (or a mounted certs directory), and set in the Postgres
   configuration: `ssl = on`, `ssl_cert_file`, `ssl_key_file`,
   `ssl_ca_file` pointing at those files. Add
   `hostssl all all all scram-sha-256` to pg_hba **above** any `host`
   line, but keep the existing `host` line for now (stage 4 removes
   it). Restart the Postgres resource. Confirm in its logs: no SSL
   errors. (Exact Coolify field names for mounts/config to confirm in
   the UI at execution; the values above are what must land.)
3. App environment in Coolify (no deploy yet, values only):
   `DATABASE_SSL_CA` = contents of `ca.crt`;
   `DATABASE_URL` append `?sslmode=verify-full` (keep host/user/password
   unchanged). Deploy the app. Verify: site healthy, and from a psql
   session `SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid();`
   shows `ssl=true`. Rollback: remove `sslmode` and `DATABASE_SSL_CA`.
4. Close the bridge: set `DATABASE_SSL_REQUIRE_TLS=true` in the app
   environment, deploy, verify healthy. Then remove the plaintext
   `host` line from pg_hba (keep `hostssl` only) and restart Postgres.
   From here plaintext is refused by both sides. Run
   `node scripts/check-tls-posture.cjs --strict` against the production
   environment values; it must pass for the database.
5. Redis resource in Coolify: mount `redis.crt`, `redis.key`, `ca.crt`;
   configure `tls-port 6380`, `port 0` (plaintext off),
   `tls-cert-file`, `tls-key-file`, `tls-ca-cert-file`,
   `tls-auth-clients no` (password auth still applies). Restart Redis.
   Because `port 0` cuts plaintext immediately, do step 6 in the same
   window; if that is too tight, first run dual-port (`port 6379` plus
   `tls-port 6380`), do step 6, then set `port 0`.
6. App environment: `REDIS_URL` becomes `rediss://<existing-auth>@<redis-host>:6380/0`,
   `REDIS_SSL_CA` = contents of `ca.crt`. Deploy, verify realtime and
   rate limiting healthy, then set `REDIS_SSL_REQUIRE_TLS=true` and
   deploy again. Verify with
   `redis-cli -h <redis-host> -p 6380 --tls --cacert ca.crt ping`
   from inside the network. Strict gate must now pass fully.
7. Follow-up code checkpoint (after strict gate passes in production):
   delete the D-2439 private-host plaintext branch and the
   `*_ALLOW_PLAINTEXT` opt-outs, keep `*_REQUIRE_TLS` as a permanent
   assertion for one release, then delete it too. That deletion is the
   end state; this checkpoint deliberately does not do it pre-certs.

## Rotation

Newly generated CA and leaf keys use RSA-3072. Existing RSA-2048 CAs remain
valid for leaf rotation; do not replace a live trust anchor automatically.
This is classical hardening, not post-quantum certificate authentication.
See [quantum readiness](quantum-readiness.md) for the compatibility and
renewal prerequisites.

- Leaves (825 days): `scripts/provision-internal-tls.sh rotate ~/internal-tls <pg-host> <redis-host>`,
  replace the mounted `postgres.*` / `redis.*` in Coolify, restart each
  resource. No app change (same CA). Previous leaves are kept as
  `*.prev` for rollback.
- CA (5 years): `init` a new CA in a new directory; set
  `DATABASE_SSL_CA` and `REDIS_SSL_CA` to old+new CA concatenated
  (bundle), deploy; swap leaves to the new CA and restart Postgres and
  Redis; then set both CA variables to the new CA only and deploy.
  The app validates every certificate in the bundle and refuses an
  expired one at boot, naming the date.
- Expiry watch: `check-tls-posture.cjs` fails when a configured CA is
  within 30 days of expiry; `provision-internal-tls.sh check` does the
  same for the files. Run one of them in the weekly self-audit.

## Failure reading

- App refuses boot naming `DATABASE_SSL_REQUIRE_TLS`: the URL/env still
  describes plaintext. Fix the URL, do not remove the flag to get green.
- `SELF_SIGNED_CERT_IN_CHAIN` / `unable to verify`: CA in the app env
  does not match the CA that signed the server leaf, or the SAN does
  not cover `<pg-host>`. Re-run `provision-internal-tls.sh check`.
- Postgres refuses start with SSL errors: key file permissions (must be
  0600 and readable by the postgres user) or wrong file paths.
