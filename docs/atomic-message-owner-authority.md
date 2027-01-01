# Private source-only owner authority boundary

No HTTP endpoint, CLI, environment flag, mock authorization or fixture can
enable the installed entry. An independently deployed owner trust policy
must exist at the fixed root-only path `/etc/oxsteed/atomic-message-owner/policy.json`
(mode 0400, canonical root-owned nonwritable ancestors). It is **not installed
by this change**. Normal processes, test mode, caller-specified policy files,
PG environment overrides and missing policies are refused. The operation requires either an explicitly authenticated socket-only offline
PG16 instance with network listeners disabled, or the explicitly pinned private
Docker verified TLS transport below; exact database/role/data directory/catalog identity, no other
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
target route is trusted. The signed target now includes exact `tls` and
`socketAuth` fields; old policy bytes are intentionally refused. There is
no private network plaintext fallback. The installed network transport is
`private-docker-tls` only (synthetic loopback has its own test-only
transport). Require literal RFC1918 IPv4 address, exact port, Colima profile,
whole container and network IDs, empty published-port list and independently
verified host-fence digest throughout the operation. DNS is never used to
select the network destination.

For TLS the signed policy contains the exact CA PEM (one public CA certificate,
no private key), its SHA256 and exact expected certificate identity (same
literal IP SAN, or separately approved exact DNS SAN used only for certificate
verification, not routing). CA hash, CA basic constraint and strict PEM format
must validate. No wildcard or CN-only identity, trust-store fallback, arbitrary
DSN, user-target override or environment TLS downgrade. Use explicit
`rejectUnauthorized:true`, TLS 1.2 minimum, fixed CA, independent exact SAN
check and the lockfile-pinned pg 8.20.0 SCRAM-SHA-256-PLUS channel-bound
challenge. Cleartext, MD5, trust, missing channel binding, wrong CA/SAN,
downgrade or socket error refuse before data staging. Do not send password
before verified TLS; password exists only in private operator memory, never
argv/env/policy/logs or signed attestation. Both sides prove physical TLS:
the client verifies negotiated authenticated TLS before SCRAM and ReadyForQuery,
and the database's own pg_stat_ssl confirms TLS 1.2/1.3 on every relevant
writer/readback identity check. The fresh signed fence challenge includes
only sanitized verified-TLS boolean and version with exact physical backend
identity; independently authenticate those facts rather than signing caller
booleans. The private Docker worker protocol refuses missing/downgraded TLS
evidence. Old private-docker-tcp or synthetic-loopback-tcp names are rejected.

An installed socket policy is separate: transport `socket`, explicit
`tls:null`, no password, exact `socketAuth` peer method and mapped
role, caller root UID, socket owner UID, exact endpoint device/inode and
independently verified active peer-auth proof SHA256. The direct installed
operator checks private canonical real paths, PostgreSQL data/socket directory
and endpoint ownership/mode (no group/world access, real Unix socket), expected
device/inode and root peer UID; core checks no listeners, no TCP address and
server TLS false on each writer/readback. Independent root attestation must
verify actual HBA matching active local **peer** rule and reviewed OS-to-role
mapping, current loaded config, ownership, no other reachable endpoint/
writers and exact socket identity throughout. The signed target and fresh
fence challenge bind the proof digest. No reliance on a generic trust-auth
socket or mode-only assertion; the source does not infer active HBA state.
The existing private Docker worker framing is TLS TCP only; installed peer
socket uses a separately reviewed direct callback. Disposable socket fixture
trust is test-only, confined to the exact synthetic private directory and
not a valid installed policy. No live peer mapping or role/grant installation
is provided here.

The physical scope checks still require exact server address/port (TCP),
system identifier, database OID, postmaster start, database/direct role and
database data directory. The restricted synthetic TLS LOGIN grants only the
core's fixture relations and uses explicit inherited read-only
`pg_read_all_settings` membership (no SET ROLE or admin option) plus
execute on pg_control_system for the existing physical scope query. Native
PG16 proves that parameter-specific GRANT SET is insufficient to read
data_directory. These are synthetic-only facts, **not a proposed production
grant**. Actual broad atomic role scope, least-privilege alternative to the
physical query and genuine independent authority need separate review.
This broad operator's initial ten-family zero-shadow contract is not a
primary missing-only repair and must not be used for a corpus with existing
copies. The primary missing-only four-table temporary role and its no-
membership policy remain separate and unchanged.

Certificates, exact trusted CA distribution, HBA SSL policy/peer mapping,
restricted role, signer/install trust, pinned source/adapter/core and actual
host attestor must be configured and independently reviewed under a separate
owner-authorized maintenance boundary before any live operation. No actual
certificate or owner attestation producer, external fence service or
deployment installer is introduced. Verified TLS does not replace the
physical writer-fence, one-use journal, grant, recovery or full-corpus proof.

Synthetic fixture entry uses separate disposable temp PG16 and throwaway
Ed25519 signers, never claims actual owner authority or production changes.
