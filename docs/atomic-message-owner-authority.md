# Private source-only owner authority boundary

No HTTP endpoint, CLI, environment flag, mock authorization or fixture can
enable the installed entry. An independently deployed owner trust policy
must exist at the fixed root-only path `/etc/oxsteed/atomic-message-owner/policy.json`
(mode 0400, canonical root-owned nonwritable ancestors). It is **not installed
by this change**. Normal processes, test mode, caller-specified policy files,
PG environment overrides and missing policies are refused. The operation is
requires either a socket-only offline PG16 instance with network listeners
disabled, or the explicitly pinned private Docker TCP transport below; exact database/role/data directory/catalog identity, no other
client sessions, and independently enforced writer/worker/maintenance leases.
No live startup, key provisioning, backup, fence or authority installation
is performed here.

The private policy fixes source commit and exact adapter/core SHA256, backup
SHA256, exact ring assignment SHA256, messaging active key ID, immutable
question/answer digests, the externally verified target identity, named
lease scope and separate Ed25519 owner and fence verification keys. The
externally trusted owner signer must authenticate the real owner interaction
before issuing a canonical signed one-shot approval (never sign based on
caller booleans). Approval ties these values, policy, exact census digest,
scope, target, nonce, 139-row maximum, and actual total to a ten-minute
maximum validity. The allocation of independent signer keys, release
checkout/dependency immutability, backup and recovery verification, and
actual owner interaction are installation prerequisites, not claims made
by a caller or by this source.

A separately trusted fencing service must hold the named exclusive leases
continuously through reserve, connect, locks, precommit and verified fresh
readback; it must ensure no existing or future writer can reconnect.
The adapter signs no owner/fence proof. Every phase challenges that service
with a fresh cryptographic nonce, fixed target/intent/phase and actual DB
cluster identifier, database OID and backend PID (when connected).
A valid reply binds the exact challenge, same lease ID, exact covered leases,
writer absence and expiry <=30 seconds. The core independently rejects any
other client backend in the target database, checks all existing locks and
catalog/census/key gates, enters the durable journal before COMMIT and never
automatically retries uncertain outcomes. Signed fence loss after commit
is ambiguous and requires independent reconciliation. Actual lease service
must retain exclusive fences if the journal remains ambiguous.

The installed entry creates its own private PG pool; no supplied pool or
target route is trusted. A private Docker TCP target must be a literal RFC1918
IPv4 address, exact port, Colima profile, whole container and network IDs,
an empty published-port list and separately verified host fence digest.
Every fresh signed fence reply binds those exact host facts; the host
attestor must independently inspect the active Docker namespace, routing,
container/network IDs and port publication throughout the operation.
Actual PG server address/port, system identifier, database OID, postmaster
start, database/login/role and data directory must match. No DNS, public
address, arbitrary DSN, host port, automatic socket/TCP fallback, or remote
provider. Private TCP uses the lockfile-pinned pg 8.20.0 SCRAM challenge
path only, denies cleartext/MD5/trust before staging; password is supplied
as a private in-memory Buffer from the trusted executor (stdin if needed),
never argv, env, logs, policy file or signed attestation. The operator must
ensure exclusive isolated Docker network/fence and separately verify no
published port. It is not a substitute for general transport TLS hardening.
Synthetic loopback TCP is available only to the disposable fixture, never
an installed policy. With native PostgreSQL TLS not yet configured, this
private TCP mode is limited to the physically fenced offline maintenance
window; do not deploy it as an application connection path. No actual owner attestation producer, external
fence service, or deployment policy installer is provided. These must be
separately implemented/verified and approved before any actual operation.
Synthetic fixture entry uses separate disposable temp PG16 and throwaway
Ed25519 signers, never claims actual owner authority or production changes.
