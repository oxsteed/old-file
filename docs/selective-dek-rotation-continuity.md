# Selective purpose DEK preparation — source only, not activated

This owner-side, pure in-memory helper does not change a running app, database,
key custody, activation flags, worker ownership, sweep, recovery material, or
provider. It has no CLI or runtime import. Its proof is **not** an attestation
of a live config, authenticated backup, authorization, or deployment.

## Scope and invariant

The initial reviewed allowlist is `messaging` and `jsonb`, individually or
together; invalid/duplicate/empty purposes refuse. Select only the purpose
needed for the next separately authorized family. Payout is deliberately
excluded pending separate financial and recovery review; this avoids a
simultaneous rotation of all twelve purposes and independent TIN/BI roots.
Keep contact, identity, tax, address, payout, payroll, background, exports,
tokens and uploads active IDs and material exactly as currently configured.

Require an existing explicit-wrapped ring with a valid explicit KEK, legacy
v1 key, all twelve active purposes and every historical retained DEK.
No KEK rotation, no TIN key change, no blind-index root/generation change,
no legacy v1 retirement. Old wrapping ciphertext strings and entry order
remain byte-identical. Only the old **selected active** status changes to
retired in the proposed active ring. New random 32-byte DEKs are allocated
exactly once per selected purpose under the existing KEK with new
`<purpose>-<version>` IDs; no caller-provided material or randomness, no
relabeled bootstrap IDs, no duplicate or reused key material.

`prepareSelectiveDekRotation({currentEnv,expectedCurrentEnv,purposes,version})`
accepts explicit plain secret-bearing string maps from a trusted operator
adapter and an **independently acquired, authenticated old snapshot**. It
refuses identical object references, any mismatch, unexpected inputs,
unknown fields, malformed/ambiguous ring JSON, unsupported purpose, stale
ID collision and wrong credentials. Existing generated compact JSON array
or canonical `{keys:[...]}` is accepted; internally formatted/noncanonical
JSON must be reviewed in private before proceeding, never silently
canonicalized by the helper. A client/request/HTTP assertion or fresh
digest of an unknown config is not independent snapshot provenance.

The helper returns only redacted wrapped keyring patches and a secret-free
proof, never raw DEKs or KEK. Both patches contain exactly the
`OXSTEED_DEK_KEYRING` assignment:

1. `compatibilityPatch`: add the new entries as **retired**; all existing
   active entries retain their original IDs and bytes. All new writes still
   use the original active DEKs, but reads know the new IDs.
2. `activePatch`: retire the selected old active keys, switch only the
   corresponding fresh entries active; leave every other entry unchanged.

`verifySelectiveDekRotation({currentEnv,expectedCurrentEnv,compatibilityEnv,
activeEnv,purposes,version})` independently verifies actual old/new key
material and wrapped entries, no non-ring config delta, successful v1 and v2
historical decryption for each retained old active **and retired** entry,
old/compatibility/new write/read directions, and fixed public TIN/BI probes.
No customer values, actual contact hashes, secret values or error causes
appear in its proof or error. Wrapping strings are sensitive even though
encrypted and must not be logged, printed, tracked, or put into chat.
Explicit property access is reserved for the trusted secret injector;
redacted inspect/JSON is only an accidental-disclosure guard. Best-effort
Buffer clearing cannot erase JS runtime strings or the native loader's
transient allocations. Run only in the owner-controlled short-lived
local process with no tracing/core dumps.

The helper does not authenticate the caller, snapshot capture, machine
identity, physical secret-store/external credentials, restore or actual
current runtime. Its proof always records owner evidence and rotation
authorization as false. No secret-bearing generic generator CLI is involved.

## Recovery and rollback sequence (not executed)

1. Verify exact current live build, source, all roles and actual full
   configuration privately, with a fresh encrypted local/offsite backup
   and authenticated restore. Independently capture current config and
   custody, including every old and retired DEK/root. Inspect which scopes
   are eligible and which staged legacy source data are actually present;
   no source flags or destructive read migrations implied.
2. Produce both patches privately. Authenticated owner recovery package must
   contain the exact **original, compatibility and active** full envs,
   immutable source/release metadata and original recovery artifacts. Verify
   encrypted write, independent readback, decryption, key/ciphertext parity
   without printing data. Confirm in an isolated restored fixture.
3. Exclude automated deployments and any conflicting config writer. Apply
   compatibility shape only via exact CAS of the authoritative configuration.
   Deploy and verify the exact same configuration on **every** reader,
   worker and origin; one authoritative database and sole worker. Newly
   listed retired keys cannot be used for normal writes. Until all readers
   understand the fresh IDs, do not activate. Ordinary job success is
   not configuration proof. Rehearse a complete fail-closed rollback from
   compatibility phase while still writing old active keys.
4. In a separately approved controlled change, fence writers and stop
   old/restarting processes before applying the active patch. Do not
   expose mixed active writer generations or start duplicate workers.
   Reverify exact candidate/config status via root-owned private proof
   before any dependent source sweeper, then restore only the reviewed
   sole worker/runtime. On a single-host topology, staging a second
   combined app is not an acceptable preview.
5. **First selected new ciphertext is the rollback boundary.** The
   original ring cannot decrypt new selected IDs. The compatibility
   ring can decrypt old and new ciphertext and writes with prior active
   DEKs, but rollback application/source behavior must be independently
   proved (some strict family gates require a nonbootstrap active DEK).
   Rollback after any new write must retain the fresh keys, or stay
   fenced pending recovery; never blindly restore the pre-rotation
   original config. No old key may be removed merely because a new
   current key exists or a partial sweep exits successfully. Keep new
   and old config artifacts recoverable and perform a fresh authenticated
   backup/restore proof after change.
6. Key prep alone is not re-encryption or field readiness; any backfill,
   family-specific nonbootstrap condition, current-key census, strict
   read activation, plaintext drop, or retirement requires its own
   separately reviewed source proof, exact live evidence and authorization.

Synthetic verification command:
`node --test server/scripts/selective-dek-rotation-continuity.test.cjs`.
The fixture uses generated random wrapped material only, active bootstrap
and historical retired rows, dedicated and derived TIN/BI roots, both
supported ring representations, valid/forged wrapped credentials and
stale/unapproved config. No production access, remote calls or DB.

## Offline owner recovery adapter (source only)

The source-only adapter `server/scripts/selectiveDekRotationOwnerAdapter.cjs`
implements **prepare/verify only**. It does not discover or read a running
configuration or arbitrary secret store. Both the original encrypted raw
config file SHA-256 and independently authenticated raw plaintext SHA-256
must be supplied from the owner-controlled snapshot record; calculating both
from an unknown current file is not independent provenance. The operator
also supplies the independently recorded X25519 age public recipient, exact
private identity path, selected purposes/version and private output path.
The pinned age-keygen derives the public recipient from the already-bound
private identity; anything other than the single expected recipient refuses.
Pinned age binary stdin and private identity FD are used, not secret command
arguments, environment, plaintext staging files or stdout. Both inputs and
destination parent must be canonical owner-controlled mode 0700 directories;
input files must be regular, single-link, mode 0400/0600, and match exact
independent digests. Symlink/hardlink, changed inode/stat, insecure directory,
tamper, stale config, invalid generation or unknown/duplicate raw KEY names
refuse. Keep this process and its directory under external exclusive owner
control; fd/stat checks are not a defense against a privileged competing
editor. No CLI is permitted to change file mode or relocate an existing
owner recovery artifact.

Package plaintext is binary length-framed, authenticated by real age, and
contains metadata (selected ordered purposes, version, exact recipient) and
the three original/compatibility/active raw configs. The single permitted
change in each candidate is the existing `OXSTEED_DEK_KEYRING` assignment
**value**: every other raw byte, UTF-8 character, ordering, whitespace and
presence/absence of final newline is preserved. No shell/dotenv evaluation.
The new package must have exactly one X25519 recipient stanza; callbacks
re-authenticate before persistence and again on independent fsynced
exclusive mode-0600 ciphertext file readback. Existing files are never
overwritten. A failed write can leave an incomplete ciphertext artifact;
inspect privately, do not blindly overwrite or retry under the same path.
Decryption/derived secrets remain temporary buffers as far as practical.

CLI shapes for a separately approved **offline** owner operation (placeholders
only; never paste real keys or config values into chat):

```sh
node server/scripts/selectiveDekRotationOwnerAdapter.cjs prepare \
  --current <absolute-encrypted-snapshot> \
  --current-cipher-sha <pinned-cipher-digest> \
  --current-plain-sha <independently-authenticated-raw-digest> \
  --identity <absolute-owner-age-identity> --recipient <pinned-age-public-recipient> \
  --purposes messaging,jsonb --version <reviewed-new-id-version> \
  --output <new-absolute-private-recovery-package>
node server/scripts/selectiveDekRotationOwnerAdapter.cjs verify \
  --current <absolute-encrypted-snapshot> \
  --current-cipher-sha <same-cipher-digest> --current-plain-sha <same-raw-digest> \
  --identity <absolute-owner-age-identity> --recipient <pinned-age-public-recipient> \
  --purposes messaging,jsonb --version <same-reviewed-version> \
  --package <private-package> --package-sha <pinned-package-digest> \
  --compatibility-sha <pinned-full-compatibility-config-digest> \
  --active-sha <pinned-full-active-config-digest>
```

The receipt contains only private digest/count/flag metadata, including
`ringDigests.{original,compatibility,active}` for the exact raw UTF-8 **value**
of the existing ring assignment (without name, line terminator, or JSON
reserialization). Full raw config digest remains authoritative. Keep these
receipts private; no actual config/patch/key/credential or error causes print.
Verifying an authentic already prepared artifact is safely repeatable;
a second prepare cannot overwrite the package or reuse a selected ID already
present in the source ring.

### Private handoff seam; no production writer

A separately installed, trusted local coordinator can construct
`createSelectiveDekOwnerHandoff({verifyFence,readFencedCurrent})`. Those
callbacks must independently authenticate the live exclusive one-use owner
fence and durable coordinator journal against the exact supplied binding,
not just trust a boolean or request-created evidence.
`readFencedCurrent(binding,step)` must return a **freshly allocated** copy
of the actual full raw config while the independently verified fence remains
held. The helper verifies live fence again after reading. No such real
callbacks are installed by this change.

`issue(verifyArgs,{phase,expectedObservedCurrentSha256,fenceId})` authenticates
the existing original age snapshot and the three-state recovery package,
verifies the requested exact phase, raw current/candidate SHA, package SHA,
assignment value digests, version and selected purposes, then privately
checks the live fence and actual observed full raw config byte-for-byte.
It returns a process-local branded one-use receipt. Valid phases:

- `compatibility`: original → compatibility.
- `active`: compatibility → active.
- `rollback-compatibility`: active → compatibility.

No original-ring rollback after a possible active selected-generation write.
A forged/copy receipt, unknown phase, stale or wrong phase digest, revoked
fence, changed current bytes, or reissued same package/phase refuses.
`consume(verifyArgs,receipt,consumer)` repeats authentication and exact
fence/current checks before passing two temporary full raw Buffers and
private metadata to a synchronous in-process consumer. No async or generator
consumer may start; its result must be undefined. The buffers are cleared on
return. A callback error after entry is ambiguous: consume the receipt,
retain recovery/fence, and require durable independent reconciliation.
Never blindly retry. An independently authorized rollback-to-compatibility
phase remains possible only if actual active config is proven exact.

The receipt brand and once-only package/phase state are in-process defense
only. A process restart loses them. The installed coordinator **must** enforce
durable one-use approval, effect/receipt journaling, fencing, and recovery
reconciliation across process/host restarts. This helper does not authorize
generation/install, apply any live change, create the Coolify transaction,
validate actual production readiness, or authenticate a real caller merely
from a synthetic callback.

Actual synthetic test: `env -i PATH="$PATH" NODE_ENV=test node --test
server/scripts/selective-dek-rotation-continuity.test.cjs
server/scripts/selective-dek-rotation-owner-adapter.test.cjs`.
This uses disposable generated X25519 identities and synthetic ring values,
actual age authenticated encryption/readback, byte-exact raw env/config
comparisons, extra recipient/tampered package/stale config/invalid
identity/path/reuse and one-use private phase callbacks including simulated
ambiguous mutation. No production or external service accessed.
