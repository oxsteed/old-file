# Owner-only atomic bootstrap wrap preparation

Source-only library, never imported by runtime, no CLI. The approved scope is
**wrapping** the 12 existing bootstrap DEKs under a new distinct KEK, preserving
all existing active IDs and bytes, legacy encryption/TIN and BI. No sweep,
dedicated BI migration, strict reads, new active keys, rotation or plaintext
drop. The missing encrypted contact pairs in the recovery sample remain a
separate cutover blocker, not a failure of mathematical wrap continuity.

## Explicit trusted inputs and custody

`server/scripts/atomicBootstrapWrapOwner.cjs` exposes three synchronous
owner-tool primitives. There are no environment defaults, process launches,
database connections, provider or runtime operations. The trusted caller must
use the exact verified source bytes (not a reconstructed environment), an
independently recorded SHA-256 digest of those exact bytes from the authenticated
snapshot/provenance check, and the owner-approved existing age recipient and
matching identity. An expected digest recomputed from an unknown current file
is not independent provenance. If the live file differs from its verified
archive, stop and establish fresh authenticated source provenance before
preparation.

* `prepareOwnerRecovery({snapshots:[{id:'cloud',envBytes,expectedSha256}],adapter,writeEncryptedPackage})`
  validates strict raw Docker KEY=value grammar, copies exact source bytes and
  generates one fresh 32-byte KEK in memory. The three replacements are
  OXSTEED_KEK, OXSTEED_DEK_KEYRING, OXSTEED_TIN_HMAC_KEY. Every other line,
  order, character and existing newline is retained; only missing replacement
  fields append. Exact rollback bytes are retained. For multiple named files,
  the same three patch values are used and every host's prior effective key
  compatibility must pass. Wrong old roots or already explicit wrapped mode
  refuse. Current production has **one authoritative cloud app.env**, not
  separate Mac file storage; one snapshot is appropriate. Mac privately fetches
  that same config and rewrites only its runtime host/role addresses.
* `adapter.encrypt(buffer)` must produce actual binary age encrypted bytes
  using the existing owner recipient. `adapter.decrypt(ciphertext)` must
  authenticate and return a newly allocated buffer, using the corresponding
  **owner-controlled identity**, not an unrelated server-generated key. The
  adapters are trusted, independently reviewed, and injected: they must keep
  plaintext entirely in-process or anonymous pipes, never in command arguments,
  shell variables, diagnostics, stderr, temp files, or stdout exposed to users.
  The binary age header is only a format screen, not proof of authentication.
  Check every subprocess exit status; no implicit shell fallback. Never log
  adapter inputs, outputs, failure objects, or secret paths. The library does
  not invoke age or retrieve credentials.
* `writeEncryptedPackage(ciphertext)` is an explicit trusted sink, writes
  only encrypted bytes to the owner-approved temporary Mac recovery location,
  enforces private directory/file permissions, durable exclusive creation,
  fsync of file and directory, then independently rereads the stored package.
  Return those exact readback bytes. The library verifies equality and
  authenticated decryption/byte-for-byte source+candidate and all continuity
  invariants before reporting success. A dishonest sink returning its input
  without durable storage is not evidence of custody; the caller must enforce
  real readback and owner recovery access. No target file is touched by
  preparation. Keep an existing independently verified backup too.

Owner recovery package plaintext contains entire OLD and NEW app.env versions,
including unrelated secrets, within an authenticated versioned bounded
length-framed format. It is only sent to the trusted encrypt adapter and only
ciphertext reaches persistence. Output is metadata only; do not print or
serialize source/candidate/package bytes. Buffer wiping is best effort;
JavaScript strings, OS pipes, stdout/stderr capture and runtime memory may
retain copies. Use a short-lived trusted process, no tracing/core dumps, and
secure custody throughout. Never put recovery artifacts in Git or chat.

## Controlled maintenance, application, rollback

The caller must stop **all** old web/worker container processes and inhibit
ordinary auto-release/recovery before installing, verify no non-cooperating
writer can modify the authoritative file (including operator edits, release
observer, scheduled tasks), and hold this external exclusion for the entire
maintenance and verification. This library's adjacent lock only excludes
other cooperating invocations; stat/read-before-rename cannot exclude an
arbitrary concurrent editor, container startup or hard-link race. It is not
a distributed lock, maintenance controller, or production authorization.

`verifyOwnerRecovery({packageBytes,adapter,id:'cloud',file:absolutePath})`
authenticates the package, checks both directions of continuity and compares
current private regular file bytes with the exact old and candidate values;
returns only source/candidate/divergent status and adjacent cooperative-lock
presence. This is read-only file inspection, not a runtime proof.

`applyOwnerRecovery({packageBytes,adapter,id:'cloud',file:absolutePath,direction:'install'})`
revalidates the actual age package and all continuity invariants. It requires a
regular non-symlink, single-link, current-process-owned mode-0600 target in a
canonical same-filesystem directory owned by the current process and not
group/world writable. The root-owned production file therefore needs an
explicit, narrowly scoped privileged owner adapter (not broad permission
changes). A mode-0700 adjacent lock is exclusively created and fsynced.
The current bytes must exactly equal old package bytes. A new exclusive
mode-0600 sibling file is written and fsynced; target inode/device and exact
old bytes are checked again; rename replaces the entire file atomically;
directory fsync and exact private readback follow. No partial KEK-only write,
no in-place overwrite and no automatic recovery/reopen. If post-rename status
is uncertain, the lock remains for manual review. If process dies, its lock
survives; inspect state and custody before manual release. Explicit rollback
uses `direction:'rollback'` and requires exact candidate bytes; it restores
exact old bytes via the same process (not a regenerated config). A divergent
file refuses both operations; do not discard unrelated changes. An ordinary
retry after a successful change refuses rather than silently declaring success.

The caller separately recreates both web origins and the sole authorized cloud
worker from the exact verified image, verifies all three effective runtime
key settings in memory without exposing values, confirms expected 12 active IDs
and old/new compatibility with actual app startup, readiness, provider/worker
safety and post-change encrypted backup, then reopens traffic and ordinary
releases only after full acceptance. The library does not create, restart,
query, or activate any containers. Rollback requires the same stopped-old
maintenance and verification; a config file rollback alone does not change
already-running process env. The same active IDs/DEKs permit bidirectional v2
rollback only if no later key/index migration, strict cutover or incompatible
operation occurs. Any ambiguous transition remains fenced.

## Synthetic verification

Run manually in a disposable local environment with installed Node and age:
`node --test server/scripts/atomic-bootstrap-wrap-owner.test.cjs server/scripts/offline-snapshot-key-continuity.test.cjs server/scripts/bootstrap-keyring-continuity.test.cjs`.
Tests use a fresh disposable age identity and synthetic environment values only;
actual age encryption/decryption and exact source/candidate comparison, two
hosts, unmodified unrelated bytes, absent-field append, stale digest,
duplicates, divergent roots, bad package readback, tampering, permissions,
symlink/hardlink, lock, refused replay and post-rename fsync uncertainty.
No actual production secret, identity, file, network, provider or database is
accessed. Successful tests do not prove live operator permissions, recipient
custody, non-cooperating writer exclusion, runtime convergence or entire contact
sweep.
