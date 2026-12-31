# Internal transport TLS readiness evidence (source-only)

This is a disposable test, not a cutover command or evidence that the live
Mac databases already use TLS. No actual keys, database rows, ports, live
configuration or provider calls are required.

Run from the repository with its locked server dependencies installed:

    env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test \
      INTERNAL_TLS_NATIVE_PG_BIN=/usr/lib/postgresql/16/bin \
      INTERNAL_TLS_NATIVE_REDIS_BIN=/usr/bin/redis-server \
      node --test server/scripts/internal-transport-tls.native.test.cjs

Both explicit binaries must be available for a complete hosted proof;
an unset path skips only that fixture and is not a successful native
test. PostgreSQL16 and Redis7 are the intended server families. The test
generates its own CA and wrong CA, local random listener ports, disposable
PG database and Redis password. No environment DSN is accepted. Cleanup
is scoped to the exact temporary data directory/child process.

The reusable fixture verifies actual pg and ioredis connector code:
- DNS-only certificate: correct localhost verified TLS, wrong CA rejected,
  exact literal IP rejected (not merely a connection error).
- Same-CA leaf containing both DNS and IP SANs: good DNS and exact IP
  accepted, verified encrypted stream, TLS1.2+.
- Client strict flags reject plaintext and both legacy opt-outs; the
  synthetic server additionally rejects a raw plaintext connection.
- Actual PostgreSQL reports ssl/version in its own pg_stat_ssl session;
  Redis PING uses its actual TLS-authorized socket. No real application
  or provider starts. PostgreSQL certificate reload is exercised without
  changing the CA; Redis fixture restarts only its disposable daemon.

Mac verification for this exact source: Homebrew PG16.16 with pg8.20.0
passed native loopback proof. No native Redis binary was installed;
the exact reusable Redis client fixture instead passed both DNS-only and
DNS+IP phases using cached ARM64 Redis7 and ioredis5.10.1 from an existing
image in a uniquely named network-none disposable container, with a
sterile client sharing only that container's network namespace. Neither
container exposed ports or used a production network. Both connections
reported TLS1.3, wrong CA/IP errors and positive plaintext socket closure.
The disposable containers and synthetic CA/key/config/password files
were removed. This is not equivalent to executing the portable local
Redis binary-spawn fixture; that branch still needs hosted execution.

## Preconditions for a later authorized live cutover

1. Inventory actual configured authorities, all private network interfaces,
   access control and dedicated credentials without printing any values.
   Prefer a durable private DNS service identity for each database; an
   exact IP SAN is valid but a dynamically allocated container IP may
   change after restart. Verify actual app route and both authoritative
   servers, not only the DNS label. No public DB or Redis ports.
2. Independently authenticate fresh encrypted recovery of DB, Redis,
   Coolify and runtime config. Rehearse restoration under network
   isolation. Obtain separate owner scope for certificate custody and
   service reconfiguration. Provision the actual CA offline with
   authorized custody; mount only exact leaf/key/certificate trust
   bundle, protected owner permissions, never log private keys.
3. PostgreSQL: install leaf and configure SSL with server-side TLS
   support and valid cert ownership; keep the existing private local
   socket/HBA backup path available. Initially allow existing private
   network clients while checking exact new TLS connections from each
   real caller using the actual app config helper. Native reload or
   restart must be verified against the installed server version.
   Redis: confirm actual binary TLS support and certificate/ACL
   permissions; stage a private TLS listener while preserving old
   approved transport just long enough to migrate all clients.
4. Inventory every connector and operator script, not just primary
   pool/Redis singleton: schema preparation/migration runner, WMS
   restricted pools, notify wakeup, realtime pub/sub and worker queues,
   growth Redis if configured, owner maintenance and backup/restore
   scripts. For example, the source-only atomic message-owner adapter
   currently uses explicit private TCP ssl:false: do not enforce TLS-only
   on that future operation until it has an independently reviewed TLS
   path or a separately approved truly local socket path. Preserve
   local PostgreSQL socket recovery; ensure Redis backup/restore commands
   support the chosen TLS/socket strategy before retiring redis://.
5. Under controlled release/worker authority, set exact approved CA
   bundle, PostgreSQL verify-full URL and Redis rediss URL. Run actual
   connector and complete application read/write readiness proofs,
   not merely configured options. Verify all required PostgreSQL app
   sessions use pg_stat_ssl.ssl and TLS1.2+; verify Redis authenticated
   encrypted stream for actual app/queue/realtime clients. Confirm
   sole worker, exact schema, app health, native deployment, backup and
   restore. No production source/plaintext data retirement.
6. Once every consumer has positively admitted TLS and old writers are
   fenced, separately authorize REQUIRE_TLS strict flags and remove
   network plaintext acceptance from pg_hba/Redis port configuration.
   Check strict posture and actual server rejection of plaintext, preserving
   explicitly scoped local socket recovery (never public/private TCP
   plaintext fallback). Rollback only to exact retained, authenticated
   configuration/certs and confirmed safe service posture; never use
   skip-verification or unknown certificate. Redis listener/restart,
   PostgreSQL TLS reload and any backup interruption need their own
   measured cutover plan. Source tests alone authorize none of these.
