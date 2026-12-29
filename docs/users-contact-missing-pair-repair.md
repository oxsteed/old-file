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
