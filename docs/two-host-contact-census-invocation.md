# Trusted one-shot users-contact integrity census contract (source OFF)

This is a pure local coordination contract and synthetic regression only.
It does not open a production connection, read runtime configuration, execute
a census, issue an owner approval, deploy, repair any row, change a key or
turn on a source gate. The public `runTrustedCensusInvocation()` entrypoint
unconditionally refuses. Its synthetic protocol exists only in the test
export; do not set NODE_ENV=test to run a live operation. A separately
reviewed trusted local operator adapter is required before an actual one-shot
invocation. The actual `censusConfiguredUserContacts` service, its
strict count-only snapshot and the writer-coverage contract are unchanged.

## Exact independently verified prerequisites

The owner must explicitly approve this single read-only operation: temporarily
authenticate and compare live users' email/phone ciphertexts and blind
indexes inside a trusted private process; report aggregate counts only;
no repair, sweep, rotation, key/permission/schema/config changes, strict
reads or plaintext retirement. The intent binds exact protected serving
commit/tree/image digest/schema count and a private authoritative DB scope
identifier to the approved operation. Use an existing purpose-restricted
read-only role if available, or an existing authorized app role **only**
with the owner's explicit approval of its use under the reviewed read-only
transaction and exact scope. New roles/grants require a separate decision
and are not created here. The synthetic approval envelope is deliberately
not actual evidence. The future adapter must independently authenticate
the actual owner's approval, enforce a short exact expiry and claim it
durably/once under the same release/config exclusivity lock. A nonce or
callback boolean is not itself an owner's authorization.

Before a live invocation:

1. Verify actual deployment of the specific reviewed protected source,
   exact default checks, release journal/receipt, all five readiness
   surfaces, current Cloud/Mac pointers and sole active worker marker,
   exact current image/role identity, no unexpected app roles or competing
   release/config writer. A newer release requires a fresh reviewed
   current-role attestation; do not replay a wrap-specific transition
   certificate that expected old stopped roles and a wrap-only source diff.
2. Authenticate the retained encrypted owner recovery package and exact
   current authoritative configuration bytes through trusted private
   transport. Independently attest actual running Node process effective
   environment and exact pinned cloud/Mac role transforms as applicable,
   including the reviewed exact Docker override-pair normalization (never
   normalize duplicate secret keys). Confirm all twelve retained purpose
   DEK IDs/bytes, legacy v1, TIN, effective old blind-index root and all
   current strict/successor gates unchanged; no next mode/key. Derive the
   expected contact root/DEK proof from the authenticated candidate
   configuration, not from the census process's own environment. Keep
   key context, fixed probe and key ID private.
3. Independently bind the direct private authoritative PostgreSQL instance,
   existing exact session role and approved read-only scope, not a replica,
   public proxy, arbitrary user-supplied DSN or same-named clone. Pin actual
   cloud DB container/network/system identity using trusted read-only
   metadata and preserve existing required TLS/connection policy. From
   independent exact serving schema verification, pin the expected
   migration count and canonical sorted filename/status/checksum hash;
   do not let the census query self-approve its own observed catalog.
4. Run only the reviewed count-only service in a short-lived trusted
   cloud process under the exact approved image/module bytes and tightly
   allowlisted private config, on the direct DB connection. No full app
   startup, background worker, provider SDK/call, new egress, row export,
   raw command output, secret in arguments, or plaintext temporary disk
   file. The service's fixed repeatable-read READ ONLY transaction
   verifies exact role/schema, RLS-off failure behavior, bounded time,
   complete keyset census and unchanged proof. Keep user material in
   memory in the authorized private process only. Close connection,
   zero temporary buffers when possible, terminate and clean up.
5. Re-prove the verified fleet, key/owner/config context, direct DB/role
   scope, schema and approval binding after the snapshot and before any
   successful receipt. Normal application writes may occur; the single
   repeatable-read snapshot is a point-in-time observation, not a writer
   fence or full sweep. Any mismatch, uncertainty or timeout refuses;
   no blind replay.

## Synthetic protocol and sanitized reporting

The source-off contract exercises injected exclusive-lock, owner-proof,
pre/post scope-proof, durable one-use approval claim and exactly-one-snapshot
callbacks. Every proof is bound to the exact intent and a matching opaque
private context identifier. All 19 narrow proof fields are mandatory. The
approval must be exact, time bounded, read-only, and disallow repair, key
change and writes. The future trusted adapter owns cryptographic and physical
proof, durable one-use approval claim, pool/connection scope and lock cleanup
verification; this pure contract cannot authenticate arbitrary injected
booleans, a proof label or synthetic fixture as real owner/fleet evidence.
If a claim may have succeeded and the response is ambiguous, stop for
reconciliation rather than retry. A successful claim permits one snapshot
only even when post-proof/format/cleanup fails. The in-memory replay guard
does not replace a durable actual claim across process restarts.

The aggregate envelope is validated for exact report keys, numeric
nonnegative safe counts, active-row bound, internally consistent totals
and fixed false readiness/activation/authorization flags. No unrecognized
field or raw adapter error is forwarded. The reconstructed report contains
only approved count/diagnostic categories, booleans and fixed version;
no account/row IDs, actual contact values, ciphertext, HMAC, DEK/generation
ID, probe, DB/role/connection names, scope/hash, approval ID, release ID
or provider response. The synthetic result has explicit
`evidenceKind:synthetic-contract-only`, `actualOwnerEvidenceVerified:false`,
`actualFleetEvidenceVerified:false` and `liveInvocation:false`; it can
never be presented as a production census receipt. Even actual aggregate
coverage would not authorize writes, successor generation, strict reads,
a fabricated rotation-run receipt or plaintext removal.

Synthetic local proof: `node --test scripts/two-host-contact-census-invocation.test.cjs`.
The protected unsharded CI keyring proof step runs this test. No production
adapter, live call, new environment wiring or permissions is added.
