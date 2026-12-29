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

## Owner-local age identity and private remote bridge

The age identity (and existing owner recovery package) stays **on the Mac**.
Do not upload, copy, mount, forward, or decrypt the age identity on the Google
Cloud VM. The only authoritative config is the cloud root-owned
`/var/lib/oxsteed-prod-591/app.env`. The narrow source peer
`server/scripts/atomicBootstrapWrapRemote.cjs` has no age invocation or
identity input; its executable main requires uid and euid 0, no arguments, and
that exact fixed target. Install only an independently reviewed, pinned,
root-owned copy of the peer and its trusted source dependencies; do not use a
user-writable checkout as root, general-purpose sudo wrapper, or remote shell
that interpolates secrets. The source does not install itself.

Owner side:

* `verifyOwnerRemoteRecovery({packageBytes,adapter,id:'cloud',invokeVerify})`
  authenticates the package locally and re-proves old/new continuity. It
  privately passes a bounded binary frame to the explicit trusted callback,
  obtains a fresh challenge-bound classification receipt, returns only
  source/candidate/divergent and cooperative-lock status. No remote write.
* `applyOwnerRemoteRecovery({packageBytes,adapter,id:'cloud',direction:'install',invokeApply,invokeVerify})`
  authenticates and independently verifies the full package locally; the
  callbacks must be distinct, independently invoke the fixed remote command.
  The first receives a bounded length-framed buffer containing old/new config
  bytes + operation + random challenge. The remote peer has no package or
  identity and revalidates old/new continuity and unchanged unrelated bytes.
  It compares the exact expected file contents (old for install, new for
  rollback), requires canonical owner directory and stable directory
  device/inode, then applies the same fsync/rename/mode600/lock primitive.
  Only a challenge-bound metadata receipt is returned. The second callback
  receives a freshly challenged read-only verification frame; it independently
  runs the fixed peer, reopens the exact remote file and compares bytes in
  private memory, not by returning a file or digest to the Mac. Both receipts
  must match intended state and no cooperative lock. No returned raw config.
* Each callback is synchronous, sends the provided buffer directly to the
  authenticated fixed peer **stdin** using the already approved private IAP/SSH
  channel; use no PTY, shell expansion, secret command args, file staging,
  tee/logging, history, persistent stdin capture, or debug tracing. The remote
  program reads bounded input through EOF before any action, rejects truncated,
  trailing or invalid frames, and never prints raw errors. Check exact peer
  process exit code 0, one bounded JSON line and no stderr or unrelated output,
  before returning the parsed receipt. Enforce finite timeout and abort on
  transport ambiguity; never treat challenge echo as cryptographic proof of
  remote identity. Authentication depends on a pinned host identity and
  trusted root-owned command. A malicious callback, compromised host, or
  dishonest sink is outside this source proof.
* The callback receives the exact old/candidate bytes in a private buffer
  (needed for remote byte equality), never age identity, age ciphertext package
  or unwrapped per-purpose DEK output. Wiping is best effort after callback.
  No raw bytes should be serialized to JSON or retained. The bridge does not
  implement or install an SSH adapter, credential retrieval, protected runbook,
  worker drain, or route maintenance itself.

A lost apply receipt, bad challenge, failed independent compare, sticky lock
or interrupted transport is **uncertain**: keep durable external maintenance
and ordinary release inhibition in place, do not automatically retry, rollback
or reopen. A successful atomic update may remove its cooperative lock before
a transport acknowledgment is lost; the separate external fence must remain.
Perform explicit fresh read-only classification from the locally authenticated
package, investigate any divergent or locked state, and only then make a
separately approved recovery decision. Rollback is an explicit inverse only
from exact candidate state, with the same external maintenance. Actual
production writer exclusion, root permission boundaries, encrypted custody,
runtime convergence and release history remain outside these synthetic tests.

The bridge's separate-process test uses actual disposable age encryption
and decryption on the owner side, then a separate local peer process with an
empty environment and only stdin; synthetic file paths are accessible solely
through the imported test harness, not executable peer CLI arguments. Test:
`node --test server/scripts/atomic-bootstrap-wrap-private-bridge.test.cjs server/scripts/atomic-bootstrap-wrap-owner.test.cjs server/scripts/offline-snapshot-key-continuity.test.cjs server/scripts/bootstrap-keyring-continuity.test.cjs`.

## Owner-local private archive/role attestation

Two additional read-only APIs keep the authenticated owner package on the Mac
and return only metadata; neither reads a file, launches a process, accesses a
network, or changes activation.

* `attestOwnerRecovery({packageBytes,adapter,id:'cloud',attest})` authenticates
  the age package and verifies the complete old/new continuity pair. A single
  explicit synchronous trusted callback receives a frozen object containing
  bounded independent Buffer copies `source` and `candidate`. Use these only
  inside the private owner process, e.g. compare approved effective runtime
  key roots against independently authenticated role observations. Callback
  must return primitive boolean; false yields failure metadata. Objects,
  raw buffers, promises, thrown failures and mutations of either copy refuse.
  Copies are wiped after callback and not returned. Do not log, serialize,
  copy, expose or retain their contents; trusted callback behavior cannot
  be enforced by a JavaScript library. The API does not itself attest actual
  runtime roles, query cloud, inspect backups or prove production convergence.
* `classifyOwnerSnapshot({packageBytes,adapter,id:'cloud',envBytes})` compares
  privately supplied bounded raw bytes to exact authenticated package source
  and candidate. Returns only source/candidate/divergent and success flag;
  input is never changed or returned. The caller must independently prove the
  archive is authentic and the correct unique app.env member was streamed in
  full; exact equality is not an archive authentication proof. A materially
  different configuration (even unrelated changes) is divergent, not silently
  treated as candidate. Wipe input in caller finally.

Manual synthetic tests:
`node --test server/scripts/atomic-bootstrap-wrap-local-attestation.test.cjs`.
Actual disposable age identity only; no production roles, files or archive
access, no real key exposure.

## Reviewed owner-local CLI adapter (source-only)

`server/scripts/ownerWrapTrustedAdapter.cjs` is an explicit owner-only adapter
for the preceding fixed peer, not part of runtime and not a deployment
controller. It accepts only these exact actions and flags, no stdin commands,
shell sourcing, free-form role or path selection on cloud, or implicit default
key/package. The cloud package slot is always `cloud`.

```text
node server/scripts/ownerWrapTrustedAdapter.cjs verify --package <private-absolute-package> --package-sha <64-lowercase-hex> --identity <private-absolute-owner-age-identity> --image-id sha256:<64-lowercase-hex> --tooling-commit <40-lowercase-hex>
node server/scripts/ownerWrapTrustedAdapter.cjs install <same-five-options>
node server/scripts/ownerWrapTrustedAdapter.cjs rollback <same-five-options>
node server/scripts/ownerWrapTrustedAdapter.cjs classify-archive --package <private-absolute-package> --package-sha <64-lowercase-hex> --identity <private-absolute-owner-age-identity> --archive <private-absolute-encrypted-runtime-config-tar-age> --archive-sha <64-lowercase-hex>
```

Use the independently verified exact owner package digest, not a recomputed
digest of an unknown file; use the exact verified release-journal generic
Docker image ID, and the reviewed public helper source commit. The source
does not validate GitHub CI, install source, inspect a live image, attest an SSH
host, or own the external maintenance gate. The caller must prove those before
action, and verify root ownership and exact source manifest in the fixed
remote directory `/var/lib/oxsteed-owner-wrap-tooling/<trustedcommit>`. No
owner age identity is in this directory. Keep its parent root-owned mode700
and source read-only, not user-writable. Required helper files are the pinned
`server/scripts/atomicBootstrapWrapRemote.cjs`, `atomicBootstrapWrapOwner.cjs`,
`offlineSnapshotKeyContinuity.cjs`, `bootstrapKeyringContinuity.js`,
`server/utils/encryptionKeyring.js`, `blindIndex.js` and
`server/security/contactFields.js` plus their exact pinned transitive source
dependencies. Review the actual require graph at the exact commit.

Package, archive and identity must be regular single-link private mode400/600
owner files under canonical nonsymlink owner directories not group/world
writable. Package and archive bytes are bounded and SHA-256 compared before
use. Identity is opened read-only with O_NOFOLLOW, held for inode provenance,
and each local age decryption uses a fresh O_RDONLY descriptor to the same
verified inode and metadata via inherited fd3, never contents in argv, env,
remote transfer, or persisted plaintext. Use a locally available
`/opt/homebrew/bin/age` noninteractive native identity; encrypted/passphrase
or plugin identities requiring prompts are not supported by this unattended
adapter. Local age stdout is privately captured in bounded memory; errors and
stderr are discarded, never logged. Owner needs to protect the identity path,
directory and process memory independently.

Remote SSH is fixed `/usr/bin/ssh -F $HOME/.ssh/oxsteed_gcp_build_config` and
the existing IAP alias `oxsteed-gcp-build-arm-01` with batch mode, strict host
key checking, no TTY, local commands, agent/X11 forwarding, multiplex reuse or
port forwards. The trusted owner must independently confirm this exact config
uses the approved IAP and pinned host identity. The only remote command is
fixed `sudo -n /usr/bin/docker run` with exact generic image ID and
`--rm --interactive --network none --pull never --read-only --cap-drop ALL
--security-opt no-new-privileges --log-driver none --no-healthcheck --user 0:0
--pids-limit 64 --memory 256m --entrypoint node`, read-only pinned helper bind
and fixed authoritative app directory bind. The app directory is **read-only**
for verify, writable only for install/rollback. Only privately framed
old/new config bytes enter stdin; no secret enters command args. No shell
metacharacter-bearing variables; only validated image ID and commit are
interpolated. No Docker build, pull, provider action, or network access in peer.

Strict exact one-line compact JSON receipt, status0/no stderr, fresh
challenge and independent read-only compare required. Fixed local age timeout
60s, IAP/SSH timeout120s, SSH connection/keepalive timeouts and kill signal.
An SSH timeout may leave remote operation completed or in progress (including
a proxy descendant); never interpret killed local process as proof of remote
failure. Preserve external maintenance inhibit; inspect independently before
any explicit next action. No automatic retry. CLI stdout one metadata JSON
line; false/divergent or any uncertainty is nonzero, with sanitized reason.
Do not use this CLI as substitute for full private role/image/marker
attestation (separate reviewed owner callback).

Archive classification locally authenticates exact encrypted
`runtime-config.tar.age` and parses uncompressed GNU/POSIX USTAR in memory.
Exactly four root regular members `app.env,postgres.env,redis.conf,cloudflared.token`
must occur once each. Verify header checksums, canonical names, bounded sizes,
no links, no extensions, trailing data, invalid padding or duplicate members,
proper end blocks, exact unique app.env. Unsupported archive format refuses;
do not loosen parser to accommodate unknown input without review. It returns
source/candidate/divergent based on complete raw app.env bytes against the
authenticated owner package. Other three members are never printed or written.
The actual archive's expected hash must come from trusted backup proof;
identity authentication and exact archive match do not replace full native
restore, runtime role convergence or contact sweep.

Synthetic test:
`node --test server/scripts/owner-wrap-trusted-adapter.test.cjs`.
Actual disposable local age identity FD, actual synthetic GNU/POSIX archive,
distinct private peer processes; injected subprocess runner asserts exact
SSH/Docker command but never executes SSH, Google Cloud or production. Tested
mode/hash/argument refusal, malformed/duplicate JSON, stderr, timeout/lost
acknowledgment, independent compare failure, tar duplicate/missing/extra,
checksum/padding/truncation and authenticated divergent/tampered archive.
