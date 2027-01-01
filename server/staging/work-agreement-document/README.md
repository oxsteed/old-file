# Work agreement document PDF byte rehearsal (all gates OFF)

Exact source base 5010937209cacc7f88a4934fed34886cc51be683. No actual data, credentials, provider or production access. First bounded route selected is uploaded PDF work-agreement documents; evidence photos, non-PDF files, external links and signatures are separate. Identity verification service explicitly prohibits retaining raw identity document images/numbers/biometric data in the credit rail; the driver document endpoint records type/title/expiry/notes, not an uploaded binary. Neither is evidence of external identity-provider at-rest protection.

## Actual route and blockers

- server/routes/workAgreements.js POST /:id/documents uses authenticate, agreement helper capability, user upload limiter, multipart and file-content validation. server/middleware/upload.js imposes 10 MiB and allows PDF plus other document/image/video/audio types.
- server/controllers/workAgreementController.js loadAgreement/isParty require stored helper/customer, not an arbitrary admin override; addDocument uses private/work-agreements/documents with generated random key, no agreement/owner in folder. work_agreement_documents canonical migration 697 and additive 776 record id, agreement_id, uploaded_by, content_type, file_name, storage_key or vetted external file_url. No stored digest, byte count, durable original-object reservation or immutable upload generation in those source columns. Existing presentVaultRow returns a 900-second bearer URL and strips storage_key; listDocuments reads all records scoped to agreement. The current provider upload and DB insert are separate, with direct best-effort object cleanup on error. Ambiguous commit and shared-key histories cannot be repaired by guessing.
- A fresh synthetic upload receipt establishes exact document, agreement, uploader, source locator, byte length and SHA-256. This is NOT a claim that any historical source was correctly owned. Any actual backfill must establish those facts with a separate authenticated provenance policy; cannot infer from folder. The fixture uses existing explicit-wrapped uploads-purpose keyring and exact v2 authenticated byte envelope, binds document+agreement+uploader+both parties+source locator+MIME/display name+digest/length+unique shadow locator. Test-only open requires current party and active, nondeleted actor; identity/cipher/key substitution fails closed. No external URL, generalized upload or alternate MIME accepted.
- The original proof identified that the shadow prefix could mint a bearer URL. The separately reviewed exact prefix guard now denies generic signing and signed local verification for the unused encrypted shadow namespace, even with a valid legacy HMAC and normalized path aliases. Public serving remains default-deny and the original source signing is unchanged. Strict authenticated streaming, provider/retention integration and all activation gates remain unimplemented.
- Parent, uploader, helper/customer delete can cascade canonical DB references. Native fixture proves parent cascade removes authorized row but leaves both local source and shadow bytes. No work_agreement_documents-specific cleanup appears in storageCleanupService or scheduledDeletionJob at this base. No actual retention schedule or legal-hold rule inferred. Future durable object inventory/deletion queue must link owner/source generation, handle parent cascades/concurrent upload, retention/legal hold and ambiguous ACK, not blindly delete from an unbound key. Synthetic test deletes only its own shadow then its own source using actual local storage utility. No provider deletion or plaintext retirement is authorized.

## Evidence

Run with an empty environment, existing local dependencies and PostgreSQL 16:
env -i PATH="$PATH" HOME="$HOME" PG16_BIN_DIR=/absolute/path/to/pg16/bin node --test server/staging/work-agreement-document/bytes.native.test.cjs

Actual native disposable socket-only DB using canonical migrations 697 + 776, distinct non-superuser read login and actual private local filesystem storage.uploadFile/getObjectStream for original compatibility and conditional local adapter for ciphertext publication and exact same-FD readback. Source upload exact folder, local ciphertext reread and authenticated recovery for both parties; foreign actor, wrong document/parent/uploader/purpose/MIME/name/key, missing explicit key and tamper denied; actual shadow bearer mint/verification denial, original signing compatibility and parent-cascade orphan blocker demonstrated; both original and shadow retained until fixture teardown, with public delete denied. Fixture never initializes remote storage and refuses inherited remote credentials. No runtime import or active migration; public stage/read/delete methods unconditionally refuse and test-only proof exports are unavailable outside test mode. All stored bytes and metadata remain synthetic.

Result is a preparatory byte/identity/retention-boundary proof, NOT complete encrypted-at-rest coverage or deployable retention.

## Durable source-upload reservation extension (source-only)

Fresh PDF-only upload rehearsal now records unique document and operation
UUID/version, agreement and exact bilateral parties, uploader, generated
source key, size, SHA-256 and filename in an independent reservation.
No existing row or storage key can be adopted. The current actor must
be active, nondeleted and one of the actual current agreement parties
(no administrative override); locks protect the actor and agreement while
reserving or committing exact metadata. An independent native backend
verifies a committed reservation before the detached adapter can put source
bytes. An open/uncommitted transaction fails this visibility gate.

The adapter uses only a synthetic conditional create-if-absent provider and
bounded exact byte readback. Both received bytes and digest must match before
the owner-only SQL commit; SQL verifies the reserved scope and exact
operation/metadata tuple, rechecks parties, inserts the canonical document
and changes reservation state atomically. The independent backend then
verifies the exact committed reservation and document. Lost put or database
commit acknowledgement returns failure, not a new pointer or direct deletion;
retry of the same request/document UUID fails before a second put.
Pending or committed reservation survives actual parent cascade. No
deletion authority exists, and no evidence/other MIME, external link,
signature, retention rule or monetary/legal outcome is changed.

This is a detached trusted fixture, not production access. Legacy
`uploadFile` does not enforce conditional create and has no durable actor
or receipt fence; legacy writers could still link a key after a staged
commit. Actual integration requires old-writer drain/fencing, separately
approved uniqueness and storage create-if-absent semantics, current
authenticated actor proof, existing content/malware validation, durable
provider readback, encrypted shadow receipt and approved retention/legal hold.
No active SQL or current route is modified.

Run the native reservation proof in protected CI with existing server deps:
```sh
env -i PATH="$PATH" HOME="$HOME" PG16_BIN_DIR=/usr/lib/postgresql/16/bin \
 node --test server/staging/work-agreement-document/reservation.native.test.cjs
```
The test uses fresh socket-only PG16, exact 697/776, actual active/foreign
actor, two backend visibility, restricted LOGIN, lost database/provider ACK,
uncommitted outer transaction, exact scope, old row refusal, and parent
cascade. Provider storage is synthetic memory only.

## Conditional local encrypted-shadow storage proof

`conditional-shadow-storage.cjs` is a detached and literal hard-off
adapter for exactly
`private/encrypted-work-agreement-documents/<64 lowercase hex>.enc`.
It is not an alteration of shared `uploadFile`, its S3/R2 client, or any
runtime upload. Current generic local write and remote PutObject overwrite
existing keys. The deployed R2/S3-compatible conditional-create and
lost-acknowledgement semantics have not been established in this task:
the fixture refuses any remote storage configuration and never invokes
a provider. A separately verified documented remote conditional operation
and independent proof is needed before integration. Never substitute an
unsafe GET-then-PUT or delete/retry.

The test-only local adapter resolves its canonical target through the
actual storage utility under an explicitly disposable 0700 root, rejects
noncanonical aliases, traversal, symlinks and non-private directories.
It creates a mode-0600 exclusive scratch file, writes and fsyncs the
complete bounded canonical v2 envelope, then publishes by same-directory
atomic hard link (EEXIST is a collision, not success). It fsyncs the
directory, removes only its exact inode-owned scratch link and syncs
again. Failures or aborted acknowledgements after link preserve the
canonical object. No target deletion, overwrite, automatic retry or
source retirement. A separate nofollow file-open, inode/size checks and
bounded SHA-256 readback confirm exact bytes; collision cannot be quietly
promoted to successful write. The existing v2 byte proof performs actual
purpose-bound AEAD authentication (storage syntax validation is not that
authentication). Generic bearer/public access stays denied by the prior
exact reserved-prefix guard.

The native filesystem race test uses actual local storage path resolution
and reads, synthetic authenticated envelopes and a disposable root. Two
racing puts with different envelopes yield one winner, one collision; the
winner is exact and decrypts, the loser does not match. A lost post-fsync
acknowledgement leaves exact bytes available for separate reconciliation.
Path/symlink/directory/remote mode, non-v2 and abort attempts fail closed;
generic signer and even valid synthetic local HMAC deny. No external calls,
no real credentials. Native directory fsync support is mandatory: unsupported
platform or filesystem errors refuse success and retain any published
target. Local hostile same-UID directory mutation cannot be fully fenced by
pathname checks alone; operational use requires immutable owner-only trusted
directory custody or dirfd-relative fencing and old generic writer drain,
plus full retention/identity/security review. Existing generic storage
write bypass remains deliberately unchanged and is an activation blocker.

Protected CI (local fixture only, existing server dependencies):
```sh
env -i PATH="$PATH" HOME="$HOME" \
  node --test server/staging/work-agreement-document/conditional-shadow-storage.test.cjs
```

## Integrated exact readback and bilateral download proof (07ea base)
The native PDF-only work agreement proof now publishes ciphertext solely
through the exclusive local conditional fixture. Strict synthetic download
uses the exact nofollow open file descriptor and bounded SHA-256 verification
to return bytes to the purpose-bound AEAD verifier; no generic getObjectStream
fallback or second pathname open is used for the authorized shadow read.
A restricted native reader joins the current document, agreement parties and
active/nondeleted account before reading, then rechecks the exact projection
before releasing plaintext. Foreign, revoked/deleted and parent-cascade
identities fail; missing or wrong shadow/digest never falls back to source.
The source remains untouched and both objects survive native cascade, which
is still an explicit retention blocker, not deletion authority. No active
migration or runtime route is introduced. The two runtime storage changes
reserve only the new shadow namespace against generic bearer URL minting and
legacy local HMAC verification even while all activation gates are OFF; all
other namespaces are unchanged. Generic uploadFile/getObjectStream/deleteFile
remain legacy paths and must be fenced before integration; the reserve-and-put
fixture is not wired into those routes.

The exact same-FD read is a local synthetic proof, not protection against
hostile same-UID directory replacement or an in-flight authorization revocation
after the final read. Prior to operational rollout, prove transactional
actor/document lifecycle fencing, enforce content/malware validation and
unambiguous durable source and shadow receipts, verify a nonbootstrap dedicated
uploads key with retained prior keys and recovery evidence, review existing
historical object ownership (no adoption), and design legal-hold/retention/
cascade reconciliation. Remote S3/R2 remains refused; no unverified provider
conditional-write semantics are assumed.

The protected CI job executes all four cases from the three fixture suites
with PostgreSQL 16 explicitly available and a non-root, kernel-isolated
disposable runner. The runner supplies temporary HOME/TMPDIR and denies
external IPv4/IPv6; no production environment or provider credentials
are inherited. Missing binaries or failed isolation abort CI instead of
skipping tests. At exact base 07ea800e, a full tracked-tree literal search
found no occurrence of the new encrypted work-agreement shadow namespace;
the runtime diff therefore introduces two reserved-prefix deny guards
without removing or changing existing namespace behavior.

### Fresh encrypted-only PDF path (exact 525cf57cd4e78a54445a8fc405fc535429a11961)

The preexisting conditional local adapter and its mandatory native suite
were reverified on this exact base. New detached encrypted-only.sql and
encrypted-only.cjs demonstrate a narrower, **new** uploaded PDF without
ever creating a plaintext object: receipt commits the exact current
bilateral agreement/actor, nonce-selected reserved ciphertext pointer,
file name and encrypted envelope digest/size. No plaintext hash or
body is persisted by the new receipt. The canonical document stores
only that ciphertext pointer, with null file_url; the old plaintext
source namespace is unchanged. A separate restricted LOGIN/connection
on the exact same backend observes the committed reservation before
the exclusive nofollow/fsync local publish. Same-FD readback verifies
envelope hash and current dedicated uploads-purpose AEAD plus exact
original bytes before canonical commit; current bilateral scope/actor
is rechecked at commit and exact committed receipt is reread through
the reader LOGIN. A concurrent membership/lifecycle change, foreign
actor, retired generation, missing shadow, invalid scope or lost PUT
acknowledgement cannot release plaintext or forge a committed document.
An unconfirmed publish preserves its reserved receipt/object, never
automatically retries/deletes. Current reader rechecks scope and exact
receipt after decryption, with no raw or legacy URL fallback.

Native tests demonstrate actual restricted roles cannot select canonical
tables or receipts directly, both current registered parties can read,
foreign/deleted users cannot, inactive uploader during write leaves
only an uncommitted receipt, missing ciphertext/old generation deny,
no new plaintext source file appears, generic signer remains blocked,
and agreement cascade denies reads without deleting the ciphertext or
its durable receipt. Four mandatory local/native tests passed, including
the prior source/conditional race and retention proof. Content was
synthetic only; PDF magic here is not malware validation.

All gates are literal OFF. No active DDL, route mount, provider call,
key access or write to actual storage. The existing addDocument routes
still accept a private upload or external HTTPS link, and list/detail
use generic signer (reserved ciphertext denied); strict authenticated
download must be mounted before adopting the encrypted-only writer.
Real role separation, validated content/malware scan, upload quota,
robust outbox/reconciliation on lost ack, storage-root owner custody,
active dedicated key/recovery attestation and legal-hold/cascade/receipt
retention are still required. Never activate the local adapter against
configured S3/R2 or reinterpret the two unrelated historical support
attachment URLs. The #1665 support legacy passthrough correction is
outside this exact source-only change.
