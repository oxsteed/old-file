# Consulting document reservation and retention evidence, source-only

## Verified existing gap

At d127eb410d777b72ad2925a43e6719427fca8164, the actual
`server/controllers/consultantDeliverableController.js` attachment handler
checks session and actor, uploads bytes, then inserts the metadata. Its catch
directly invokes `deleteFile(storageKey)` without distinguishing a failed
insert from a committed insert whose acknowledgement was lost. The latter can
destroy a committed private attachment. The session/assignment check also
precedes the provider call. Current download authorization permits a 900-second
bearer URL; session revocation after URL creation cannot retract that URL.
The shared storage cleanup service has no dedicated consulting document queue
or exact retained-reference check. The canonical document table cascades on
deliverable/uploader deletion; disappearance of a row is not proof that an
object is eligible for deletion.

This stage addresses the durable evidence precursor for that failure only.
**Every runtime gate remains false**, including deletion. The existing route,
cleanup worker, and download contracts are unchanged. It is not a production
fix or proof of encrypted provider bytes.

## Disposable protocol

1. Reserve the exact generated source key, session, deliverable, current actor,
   document UUID, visibility, byte count, and SHA-256 metadata in an independent
   transaction, before any potential put. Collision fails closed. The stage
   accepts only canonical ordinary consulting source keys and does not support
   practice-world or caller URL keys.
2. A later isolated metadata transaction locks the reserved row; rechecks
   active/nondeleted current user role, exact session assignment and archive
   state, deliverable/session association, and same actor/visibility; then
   writes the canonical document and marks the reservation committed atomically.
   Scope checks lock current parents and actor. An acknowledgement loss must
   never trigger provider deletion. Repeat or changed intent is refused and
   requires exact independent reconciliation, not a second document.
3. Reservation survives parent/document/uploader cascade. Even a reserved
   (not committed) row is not deletion evidence: object put may have had an
   uncertain result, or older writers may bypass the stage. There is no delete
   function, no exposed restricted runtime grant, no age-based sweep, and
   no provider client. Existing bytes remain intact.

The metadata hash and size are not trusted byte-readback evidence. The stage
does not authenticate a person from a UUID; the native proof uses synthetic
owner-only calls, with all public privileges revoked. A real integrated
adapter must bind a current authenticated session and trusted gateway actor
to exact reservation context, institute a bounded provider put and
authenticated readback, establish all old-writer fencing, and never infer
trust from caller-supplied metadata. Use the existing wrapped uploads-purpose
v2 keyring and authenticated immutable document/session/object tuple;
retain original bytes until independently reviewed retention and recovery
proof. For future authenticated content reads, recheck live assignment,
participant/share, visibility, expiry and tombstone after bounded verified
decryption and immediately before release, with no bearer URL or plaintext
fallback. Mixed-version old writer protection and owner-approved retention
policies precede any activation. No generic purge or baseline migration.

## Synthetic verification

```sh
node --test server/staging/consulting-document-retention/contract.test.cjs
CONSULTING_DOCUMENT_NATIVE_PG_BIN=/usr/lib/postgresql/16/bin \
  bash server/staging/consulting-document-retention/native-lock-acl.sh
```

Node tests assert source-hard-off and exact existing unsafe seam.
The native test uses a fresh socket-only PostgreSQL 16 cluster, synthetic
parent/user fixture, and canonical document-table DDL extracted directly from
the immutable archived migration. It verifies cross-session/cross-actor/key
denial, restricted login denial, unique reservation and replay, a committed
metadata row despite simulated lost acknowledgement, archive/assignment
denial, native parent lock conflict, and retained reservation after the
canonical cascade. It does not touch a provider, application database,
actual credentials or object bytes. Register both in protected hosted CI
with the same isolated environment as existing staged upload proves before
integration; no production schema or activation change.

## Bounded encrypted-byte and authenticated-download proof

The detached `bytes.cjs` extension uses only synthetic fixture adapters.
It extends the committed reservation contract, not the live uploader. The
existing explicit wrapped uploads-purpose v2 keyring encrypts exact binary
bytes; AAD binds document/session/deliverable/uploader, exact canonical source
and new reserved shadow key, size/hash and immutable filename/type. It
deliberately accepts a conservative document MIME subset and refuses unsafe
filenames, practice keys and legacy/bootstrap keys. Malware/content sniffing
and support for any additional authorized file type remain existing route
and future integration obligations.

Read source with exact byte bound (10MiB maximum) and timeout; verify the
stored SHA-256 and exact size. Conditionally put only ciphertext to a fresh
canonical shadow key; independently fetch, compare the exact stored envelope,
authenticate/decrypt and compare original bytes before returning a synthetic
receipt with ciphertext hash/key ID. Collision, malformed/missing object,
mismatch, corrupt readback, timeout or unknown provider acknowledgement
refuse the receipt and retain any possible bytes. The fixture adapter has
no deletion method. There is no durable shadow ownership or provider
attestation in this proof, and no real storage namespace changes.

The fixture authenticated content path requires a committed exact reservation,
the synthetic receipt, active/nondeleted authenticated actor and current
session authorization. It mirrors current admin/client/assigned-consultant
and active named participant/limited-share visibility. Expiry uses the
trusted fixture database clock and denies equality; current tombstone
and receipt are rechecked after full bounded authenticated byte read and
immediately before binary response. Revocation or context/ciphertext drift
refuses; no bearer URL or plaintext fallback. Response is a fixture
Readable, not an actual HTTP handler. Production needs a trusted loader
bound to authenticated identity, transactional reauthorization/revocation,
safe Content-Disposition, independently verified shadow ownership,
provider conditional-create/readback guarantees, completed old-writer
fences, client compatibility, recovery and owner-approved retention.
The fixture uses bounded provider calls; a production loader needs
separate query/transaction deadlines and authorization. No actual state
is written and none of this authorizes source-object retirement.

Run `node --test server/staging/consulting-document-retention/bytes.test.cjs`
in protected CI in addition to the prior reservation/native proofs. The
in-memory provider test exercises genuine v2 encryption, conditional
write/readback and exact binary roundtrip, cross-row/context and wrong key,
uncommitted/mismatched/tombstoned source, collision, corrupt readback,
lost acknowledgement, missing object, stale share/actor/expiry after read,
and oversize/delayed provider operations. All activation gates remain off.

## Durable shadow commit/readback fixture

The staged `shadow-schema.sql` adds an owner-only intent table independent
of document cascade, with unique original committed reservation, document,
shadow key and nonce plus fixed version 1. Before any provider put, the
fixture reserves exact source metadata and AAD hash under locks on the
current reservation, actor, session and canonical document. A separate
native backend verifies durable intent visibility (same DB/cluster, distinct
PID). A caller's open transaction cannot masquerade as committed intent.

The encrypted-byte context additionally binds the exact durable shadow
nonce and version. The trusted fixture adapter generates the AAD hash,
ciphertext hash, size and key ID from actual conditional put and independent
authenticated ciphertext readback; it accepts no caller proof values.
SQL commit rechecks current scope, source tuple, shadow identity and AAD
and transitions exactly once. Independent committed-state readback must
match the entire fixture receipt. A lost provider acknowledgement or corrupt
readback leaves durable uncommitted intent and preserves possible objects.
A lost metadata-commit acknowledgement fails the original call; no automatic
retry or destructive compensation. A later separately authorized read
uses the exact stored receipt and authenticates the ciphertext again.

The native gateway loader obtains current document, original reservation,
actor, session, active participant/share and database clock, and committed
shadow receipt from the local fixture DB. The byte reader rechecks after
full authentication; no fallback to originals or bearer URLs. A tombstone,
expired/changed source or reassignment before commit denies; revoked
download actor during provider read denies. SQL ACLs deny restricted login;
no runtime grants, no actual provider/tenant authority. In particular SQL
cannot validate AES-GCM, and the only trusted verifier exists in the synthetic
adapter. A real independently installed identity/role, storage conditional
write proof, durable ownership/retention policy and old-writer drain remain
mandatory, including storage metadata versioning and post-read revocation
boundaries. No delete authority or source retirement is implemented.

Protected CI command (isolated socket-only PG16):
```sh
CONSULTING_DOCUMENT_NATIVE_PG_BIN=/usr/lib/postgresql/16/bin \
  node --test server/staging/consulting-document-retention/durable.native.test.cjs
```
