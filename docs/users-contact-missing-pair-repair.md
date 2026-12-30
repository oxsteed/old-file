# Users contact continuity-only missing-pair repair (source OFF)

No production data, keys, provider requests, activation or sweep were used.
This is not a blind-index rotation. The maintained explicit-wrapped keyring
must preserve the effective old BI root (fallback or dedicated), all contact
DEK IDs and bytes, legacy v1 and independent TIN material. A new dedicated key
or new generation is **not** an input to this repair.

The existing broad encryption sweep rewrites both contact pairs whenever
one component is NULL, and CAS fences only the plaintext+deleted state. It
also sweeps unrelated data, payout fingerprints, bearer secrets and expired
exports. The narrow source-off helper does not run that operation, alter it
or issue a synthetic sweep audit row. Existing strict read readiness stays
unchanged: the dedicated-key requirement, actual persisted successful recent
approved sweep, classification, full census and distinct activation release
still apply. The separate index-only provenance guard must also be reviewed
before any operational reindex.

The bounded proof requires exact owner-authenticated current explicit keyring
mode/contact DEK ID and effective-root public probe. It intentionally accepts
a preserved wrapped bootstrap ID and either historical root source for a
continuity-only operation; this does not override the stricter successor
candidate proof requiring a non-bootstrap active contact DEK ID. All successor
and leg2/3 gates remain off. Only a separate trusted operator adapter can bind
the proof to actual owner package, fleet, database identity and approved plan;
the public production entrypoint unconditionally refuses. The test-only seam
is for isolated fixtures with explicit synthetic environment and injected pool.

A read-only repeatable-read snapshot counts every active/deleted record, and
counts retained deleted contact material without decrypting or repairing it.
The first narrow maintenance slice is limited to at most 1,000 active users;
an oversized, inconsistent or empty apply refuses. All active rows are scanned
by bounded UUID keyset order. Active erased, pseudonymized, finalized or
scheduled-deletion rows, invalid canonical contacts, stale/unclassified internal
contact domains and inconsistent optional phones block apply. A given field is
repairable only if both encrypted and BI columns are genuinely SQL NULL, or
the existing present ciphertext authenticates to the actual row/column contact
AAD under the current active DEK, exactly matches normalized plaintext, and
its index is SQL NULL. Every present companion must independently authenticate
and agree with the old root. A non-null HMAC is never overwritten, even if
matched by a supplied historical generation or its counterpart is missing.
No partial repair occurs on a row containing a blocker. Missing-cipher-only,
wrong AAD, mismatched source and noncurrent DEK remain explicit owner
reconciliation items, not guessed plaintext repair.

A later approved maintenance apply requires unchanged proof and complete
matching count plan, one serializable transaction, exact CAS of both prior
contact pairs, both canonical plaintext fields, erasure/scheduling states,
recovery hash and classification. The canonical writer derives only missing
pieces with existing crypto; the SQL assigns only encrypted/index columns
and preserves all present values. Concurrent changes, uniqueness errors,
or incomplete post-write census roll back the whole bounded operation.
The report is count-only, explicitly not strict readiness; it never emits row
IDs, stored HMACs, plaintext, ciphertext or secrets. A separate operational
adapter must additionally bind approval and actual writer exclusivity,
authenticated recovery and transaction/audit receipt before any real write.

## Clinic dependency

The unmerged clinic source introduces two legacy-root columns:
`clinics.phone_blind_index` (currently nullable, no writer or reader, no
encrypted facility-phone source; a non-null historic HMAC would not be
reconstructable) and `clinic_patients.phone_blind_index` (primary phone
inside authenticated row-bound encrypted contact JSON, exact clinic-scoped
lookup, nonunique shared phone). If clinic schema lands, the registry grows
from 18 to 20 blind-index columns: 11 legacy-root columns across 9 tables,
8 existing successor columns and one separate support cache. Keep clinic
operations off, conservatively require unused facility column NULL or review
removal before first schema deployment, and inventory patient register,
update, merge/delete/restore and lookup for generation-aware locking,
invalidation, tenant scope and retention. Staff email resolution depends on
the legacy users email index. Never replace the old root while any such
reader or surviving HMAC-only evidence requires it.

## Operational barriers

1. Fresh authenticated restore, actual current key continuity and complete
   count-only census, including classification. Missing classification
   requires separately reviewed repair; do not bypass or infer it.
2. Protected source review/native disposable tests; separately approve any
   owner operational repair, exact writer fence, count-bound complete
   pre/post census and recovery proof. Do not fabricate a full sweep audit.
3. Complete generation-aware successor writers/readers and independent key
   separation across all families, including clinic if deployed; separately
   approve provisioning candidate generation while retaining old root/TIN.
4. Enable complete approved successor dual-write before final backfill and
   post-fence census (or fence all writers until that cutover); then separately
   authorize reader cutover. Keep historical old root for retained HMAC-only
   evidence. No leg3 plaintext drop based on this stage.

Synthetic native fixture: `PGLITE_TEST_MODULE=/absolute/isolated/module node
server/scripts/rehearseUserContactMissingPairRepairPglite.cjs`. Do not run
against a live database; it creates its own in-memory instance. Protected
unsharded CI now runs the same fixture with the existing PostgreSQL 16 binaries
in a private socket-only cluster (`bash server/scripts/test-user-contact-missing-pair-repair.sh`).
Native mode verifies the exact temporary data directory, private Unix socket,
synthetic database/user, PostgreSQL version and disabled TCP listener before
creating fixture tables. It additionally exercises an actual second-session
concurrent lifecycle write, which must win while the repair rolls back. The
isolated count/crypto proof also runs in the existing keyring test step.

## Read-only operational census adapter (separate from any apply)

A separately reviewed trusted local adapter may call
`censusConfiguredUserContacts(pool,{env,expectedKeyProof,expectedScope,batchSize})`.
No standalone CLI or DB connections are created by the module, and no actual
operator invocation, production credential or write is authorized by this
source. `repairMissingUserContacts` still unconditionally refuses. The
read-only entrypoint accepts no apply option, DSN, SQL, arbitrary table/schema,
or environment enable flag.

Before invoking on a real target, the owner/operator must independently:
- authenticate the existing encrypted owner recovery package and exact
  current authoritative app.env, compare old/new continuity and derive
  expected key proof from the authenticated candidate (current wrapped mode,
  contact DEK ID, retained BI source, fixed-public-text legacy root probe);
  do not use the caller's current env to self-approve the expected proof;
- pin actual protected serving release/image/authoritative database endpoint
  and immutable connection scope, owner-approved local transport, exact DB
  name/session role, current migration snapshot already verified against the
  release catalog, and active contact/successor gates OFF across both origins
  and sole worker; do not trust a user-supplied address or a shallow equality
  check on a clone's database name;
- supply `expectedScope` containing exactly `databaseName,roleName,
  schemaMigrationCount,migrationCatalogSha256`. The latter is SHA-256 of
  canonical JSON array of `[filename,status,checksum]` tuples, sorted by
  filename in ordinal order, from that independent verified migration
  snapshot. It contains no user data, and is not emitted in the count report.
  Null legacy checksums are permitted only when in the exact authenticated
  snapshot; no checksum baseline is written. Do not fabricate scope proof
  based on the census target's own returned metadata.
- separately approve reading the actual user-contact census and keep keys,
  row values, stored HMACs and encrypted material inside the authorized
  execution environment. Report counts only; all errors use stable codes.

The adapter verifies exact database/session role, not a replica, an ordinary
public.users table, transaction isolation/read-only state and row security
before selecting user rows. In the repeatable-read **READ ONLY** transaction,
statement/lock/idle bounds are local, and row_security=off causes an error
where RLS would otherwise filter rows (it does not bypass policy for a
restricted reader). It verifies the migration count and exact fingerprint
before and after the bounded complete census. The census retains no repair
plan for later use. Any scope, key proof, catalog, row projection or complete
count disagreement fails closed. As with the repair fixture, an active
population above 1,000 refuses, not a partial success.

Additional diagnostics distinguish malformed ciphertext/index, legacy v1
(unbound; never decrypt), unknown generation, wrong-purpose active
generation, current AAD/authentication failure, known retired labels and
retired contact ciphertext actually authenticated to the row/column. A retired
label alone does not prove purpose; unverified retired values stay blocked.
Active tombstones and lifecycle/classification exclusions are counted; deleted
rows remain aggregate-only and their contact payloads are not decrypted.
Even fully matching counts are not a real production sweep, writer
authorization, strict readiness, or permission to change any key. Every
report includes fixed false authorization/activation/strict-readiness flags.

The existing isolated Node and native PostgreSQL fixture suites exercise
the scope/census gate, malformed/retired/unknown generations, missing pairs,
strict count-only output, refusal before user SQL on unexpected target and
failure without writes. Actual owner invocation remains a distinct approval
and trusted adapter review; the source does not implement production writes.

## Scoped operator transaction fixture, not an installed operator

The exact-source prototype adds an unmounted synthetic transaction fixture
inside the same canonical census/CAS service. The public production
repairMissingUserContacts entrypoint still refuses unconditionally. Do not
load NODE_ENV=test or its test-only fixture against a real database. The
fixture does not authenticate actual owner evidence, provide a durable
journal, install a private operator, provision a role, or establish a fleet
fence. No source activation gate changes.

The future private Mac operator must independently authenticate and bind
one-use owner approval to exact serving source and reviewed tool digests,
authoritative local DB identity and session role, exact migration ledger
fingerprint, current authenticated owner package/config/key continuity,
fresh encrypted recovery proof, stopped old application/worker and all
writer exclusion, and the exact complete approved count plan. The source
fixture binds equivalent synthetic digests to one nonce and rejects
unclassified/lifecycle-invalid users or any other census blocker. A
classification-only repair is distinct and not implemented here; do not
skip classification or infer its result. Require zero successor rows and
preserve present contact pairs. All other BI families and actual key
provisioning/rotation remain separate approvals.

The transaction uses SERIALIZABLE READ WRITE, local bounded statement,
lock and idle timeouts, fixed search path and RLS-fail-closed scope,
exact role/catalog before and after, NOWAIT users and successor table lock,
and the existing canonical ciphertext/index derivation and complete CAS.
It will not write against a count mismatch, incorrect identity, or any
existing successor rows. It commits only after a complete zero-missing-pair
post-census in the same transaction. The private real adapter must retain
its external writer fence across commit and independent readback; the SQL
lock alone is not a substitute.

Durably record exclusive one-use intent, fsynced commit-pending before
COMMIT, acknowledged commit and final independent readback receipt in a
private owner-controlled journal. Never automatically retry after uncertain
COMMIT, readback, journal or rollback. A lost ACK may mean the write
committed. Use a distinct read-only database backend (writer remains checked
out, reader PID must differ; pool capacity at least two), prove the scope
twice, independently verify complete resulting counts and fresh encrypted
backup, then separately approve reopening the fleet. A reconciliation
state never makes it safe to replay or activate readers. Synthetic fixture
callbacks do not constitute actual durable journal or operator authority.

Focused Node fixtures reproduce 16 synthetic active users with 16 missing
email pairs and 9 missing phone pairs, exact 25 total; scope/classification/
count/successor mismatch before DML, CAS rollback, lost commit ACK and
failed independent readback. These are mocked transaction tests with actual
canonical crypto, not native DB proof; next required work is native PG
fault injection with true backend PIDs and real durable journal rehearsal,
then independent protected review and explicit owner-approved local
adapter commissioning. No live data, keys, commands or production writes.

### Durable local journal rehearsal

The source-only \`server/scripts/contactRepairDurableJournal.cjs\` filesystem
primitive creates a nonce directory exclusively in a pre-created, canonical,
owner-only local directory, fsyncs its parent, and writes each allowed state
as a new exclusive 0600 file, fsyncing file and directory before acknowledgment.
The directory is never removed or reclaimed by the primitive, including after
an interrupted or rolled-back transaction. A new process cannot take over the
same nonce. Truncated or incomplete claims remain consumed. Mismatched counts,
state, intent or additional payloads fail closed; the independent readback
must match the commit-pending counts. This module accepts synthetic evidence
only. It does not authorize DB or key operations or prove hardware durability
on remote storage. The native fixture now uses it in the disposable socket
cluster, including the lost-acknowledgment/readback cases; separate tests prove
filesystem crash/restart behavior and another process cannot claim a held nonce.
The future installed operator still requires independently authenticated owner
intent, private local durable storage and actual externally fenced writer proof.
