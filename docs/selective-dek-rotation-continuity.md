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
