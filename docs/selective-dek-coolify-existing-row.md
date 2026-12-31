# Selective DEK rotation: existing Coolify runtime row (staged)

This proposal is **not installed or authorized**. No app/worker code imports it,
and the exported owner bridge refuses every real invocation. The PHP source is
only a transaction primitive intended to be embedded later in a separately
reviewed private owner runner. It has no CLI, HTTP route, or deployment hook.

## Exact row and scope

The intended target is exactly one existing non-preview
`OXSTEED_DEK_KEYRING` environment variable for the exact pinned dockercompose
application UUID. It must already be runtime-only, literal, single-line,
the existing boolean `is_shown_once` (true or false), and non-shared. Missing, blank, malformed,
duplicate, or differently flagged rows refuse. This is not a row-creating
procedure. The primitive reads/locks the complete raw encrypted environment
row set and application row, including the existing preview (or its absence);
only safe SHA256 fingerprints/counts/ID/presence leave the operation.

Preflight produces the entire raw snapshot digest, existing production row ID,
raw encrypted value digest, and logical wrapped-keyring byte digest. The
mutation verifies all four against the exact lock-protected state and binds the
candidate bytes to their own SHA256. It changes only the existing model
`value`. No creation or preview write is attempted. After the normal save
hooks, reread verifies exact candidate bytes, changed raw ciphertext digest,
the same row and row count, byte-identical preview and all unrelated raw rows,
and every target attribute (including the exact existing show-once flag) except value/timestamp. The application must be
identical except normal timestamp/generated compose cache invalidation.
Unexpected hook changes roll back. No plaintext value or error cause leaves
the primitive. The lock timeout is five seconds, one transaction attempt, no
automatic retry. Row/table locking does not fence traffic or competing
deployments outside Coolify.

PHP uses an intentionally coarse JSON transport sanity check, **not** key
cryptography. Before the private mutation is callable, the separately reviewed
owner adapter must independently verify the authenticated encrypted package,
its exact signer/recipient, original/compatibility/active full environment
bytes, selective purposes and actual generation continuity with the real
`selectiveDekRotationContinuity` verifier, then extract this precise assignment
into private memory. The metadata bridge requires distinct digests of the
original, compatibility and active wrapped-keyring **assignment** (not whole
env files), exact current/next digest, exact package digest and preflight CAS.
It returns no keyring bytes and explicitly attests no authority.

## Future controlled integration prerequisites

1. Separate authenticated owner approval of exact package, phase, release/image,
   current configuration, encrypted recovery, one-use nonce and maintenance
   window, with durable fsynced intent before invoking any native mutation.
   Independently verify old application and worker writers are fenced and
   no competing automatic deploy can run. Mere caller booleans or a row lock
   do not prove that. Fail closed if any evidence is missing.
2. Pin exact native Coolify image, application UUID and source hashes of the
   reviewed runtime model, audit behavior and this PHP primitive. Re-prove
   encrypted configuration audit/log redaction and preview absence/preservation
   on the exact real model version in a disposable native fixture before
   authorization; model stubs are not evidence of actual Eloquent behavior.
3. Verify exact original raw snapshot, row ID, encrypted raw value fingerprint
   and privately authenticated logical keyring assignment bytes via independent
   post/preflight. Transfer candidate only on private process stdin; no
   argument, env, stdout, log, raw exception, temporary plaintext file, or
   production secret read by a generic agent. Preserve all other configuration.
4. First transition original -> compatibility, with new DEKs decrypt-only
   (retired) and all existing active IDs unchanged. Restart/verify every
   application/worker under the external fence, exact loaded key IDs and
   historical/native representative new-generation probes, fresh encrypted
   recovery proof. Then compatibility -> active, under a distinct scoped
   one-use approved step and independently verified current configuration.
   Verify actual writer admission only after all readers understand new keys.
5. After active-generation ciphertext may exist, rollback can use the
   verified compatibility configuration only (contains both generations),
   never original. No root/DEK retirement, plaintext drop, or contact reader
   activation follows from this configuration transaction.
6. Treat lost COMMIT/transport receipt, failed readback, failed process restart
   or unresolved config divergence as ambiguous. Keep maintenance closed;
   reconcile independent exact source/native runtime/config state before any
   forward repair. No automatic rollback, repeat, or reopen. A returned
   configuration receipt explicitly does not verify owner/fleet authority or
   runtime restart.

## Synthetic tests

- `php server/scripts/selective-dek-coolify-mutation.test.php` runs only fake
  model/transaction stubs. It proves old and raw encrypted CAS, rollback on
  stale/unrelated change, exact three allowed phase transitions, preview
  presence/absence preserved, no create hooks, duplicate and malformed keyring
  refusal, flag and unrelated/app mutation rollback. No Laravel boot, real
  configuration, database, keys, provider or network.
- `node --test server/scripts/selective-dek-coolify-bridge.test.cjs` checks
  exact phase and package/assignment digest consistency, old/next CAS,
  metadata-only postflight, refused original rollback, and hard-off real entry.
  It does not sign or authenticate an actual owner package, or execute PHP.

### Actual isolated native model rehearsal

Explicit local-only command:
`bash server/scripts/test-selective-dek-coolify-native.sh`.

Pins cached Coolify image
`sha256:2a6d994513284cae8b5d8a07ae02f981d78fd286e096a0157a2fd38e482191f4`
and PostgreSQL 15 image
`sha256:9b8a3e9df409af98166c2faa940273f65a7a09fe4d5639c12027106aaaf3f8c1`,
plus the three reviewed model/trait source hashes and exact mutation SHA256.
The ephemeral PG fixture uses network none, a bounded tmpfs and memory;
PHP joins only that isolated loopback and mounts only the three named
synthetic source files read-only. Explicit synthetic database, user and
server-identity checks precede queries; no production credentials,
configuration, volumes, network or real keyring rows. Exact created container
IDs are cleaned and verified absent.

Observed PASS: six real native Laravel/Eloquent same-row phase mutations
(two complete original -> compatibility -> active -> compatibility sequences,
one with preview present and one with preview absent); 27 refused cases
without changes; actual encrypted raw casts and model flags, byte-equal raw
unrelated/preview rows, actual generated compose cache behavior, and
injected PostgreSQL AFTER UPDATE trigger's unexpected unrelated write rolled
back atomically. This tests native model behavior with synthetic isolated
schema and an unauthenticated maintenance process, not actual authenticated
Coolify audit configuration or real application restart. No owner authority,
external fleet closure, runtime restart, production key continuity, or
rotation activation is established by this fixture.


## Show-once compatibility and generated cache (native evidence)

The existing runtime-only literal row may have `is_shown_once` true or
false. Preserve that exact boolean, never change it or misrepresent an
unmasked row as masked. Receipts explicitly report
`existing_runtime_only_literal:true` and
`production_is_shown_once:<actual boolean>`; the initial signed target,
full raw snapshot, same-row postflight and independent readback preserve it.
Wrapped keyring bytes still never leave the authorized private process.

Exact revised native Coolify/PG15 rehearsal observed 12 same-row phase
mutations across both flag states and preview presence/absence, 51 refused
cases with no unintended changes, actual encrypted cast preservation and
injected unexpected trigger-effect rollback. **Generated Compose cache
invalidation differs by show-once flag**: six of six true-flag mutations
invalidated the cache, zero of six false-flag mutations did. Never assume the
false-flag update regenerated effective runtime Compose. Before any new
production app/worker can start, separately prove cache regeneration or
perform a separately authorized exact derived-cache invalidation CAS, then
independently authenticate the effective runtime configuration and current
keyring. Keep the writer/maintenance fence closed; no stale-keyring startup.
Do not change this flag to force cache invalidation.


### Native runtime environment regeneration with unchanged cache

The exact cached Coolify 4.7.13 image's
`ApplicationDeploymentJob.php` (SHA256
`c5e42172329405eea2ec9baca62ad75322d63b066eb08a8cde3904fc033c3831`)
proves the **normal Docker Compose deployment**, not a simple restart of
an existing container, loads repository Compose and parses/regenerates it
(lines 967–1005), then calls
`save_runtime_environment_variables()` after build and before pull/start
(lines 1024–1054). The generator queries fresh sorted production runtime
environment relations (2447–2451), filters runtime flags and serializes
through its native assignment method (2480–2499, 2586–2606); the save method
replaces both workdir and configuration-directory .env (2741–2780).
The existing native deploy path marks environment write commands
`skip_command_log`; their base64 is *not encryption*. Never print or
capture its raw command/values in the private operator output.

Explicit local fixture:
`bash server/scripts/test-selective-dek-coolify-runtime-env-native.sh`.
It pins the exact cached image IDs, native mutation/job/model/trait/helper
source hashes, uses only synthetic rows and values in network-none PG15
bounded tmpfs and isolated PHP on its loopback. It invokes the actual
private production runtime generator; only unrelated generated Coolify
metadata is overridden in the fixture. The real runtime DB query, flag
filter, application model, exact assignment serialization and .env byte
assembly remain unchanged. The fixture writes ONLY generated synthetic .env
bytes within a temporary private directory and checks them with a separate
actual local Docker Compose parser (`config --format json`, no run/pull/
build/daemon mutation). No raw values printed; all test resources cleaned.

Observed PASS: four exact Compose-roundtrip keyring digests after actual
existing-row false-show-once compatibility/active CAS for both legacy
escaping true and false, cached Compose placeholder byte-for-byte unchanged,
exactly one production key assignment, preview empty and unrelated generated
lines unchanged. This evidence supports using the normal native deployment
path and **no additional derived-cache mutation** if the actual current raw/
generated Compose still references the expected placeholder, exact job source
matches, and the controlled deployment regenerates .env before creating new
containers. Do not use simple restart of old containers. Before releasing
public/worker admission, independently compare the newly created actual
container's exact effective wrapped-ring assignment SHA256 against the
approved active package, verify original and new generations privately,
configuration keys/release/role and sole worker ownership. Keep the physical
fence closed on any stale/mismatched config or uncertain startup.
