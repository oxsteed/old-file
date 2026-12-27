# Staged saved-search name and query, source OFF

Scope: migration 20261227043400 and existing authenticated message-search
saved-search endpoints only. Both original name and query remain plaintext;
no production work, no plaintext debt retirement and no E2EE claim.

* Existing exact (user_id,name) uniqueness, trim/slice validation, allowed
  metadata filters, same-name overwrite, stable original id/created_at, own
  list and own deletion remain. Empty query is valid only with existing valid
  filters; SQL name/query are NOT NULL, so null is not substituted for empty.
* Two explicit wrapped messaging-DEK authenticated v2 fields bind the exact
  row ID, owner ID and field. Separate dependent side table prevents legacy
  DTO/wildcard leakage. Original and shadow are written in one transaction;
  an old binary's name/query/owner update invalidates stale shadows. Existing
  row/user deletion cascades to the shadow. Strict list reads only explicit
  metadata plus authenticated shadows and fails whole response if either is
  missing, corrupt or not bound to the owner; no plaintext fallback.
* The legacy unique name constraint still depends on plaintext. A future
  independently reviewed exact per-user name lookup/unique index must prove
  equivalent PostgreSQL matching and collision handling before removing or
  changing it. No new blind index, plaintext index or partial-search change.
  Primary body/FTS/quote marker and other message-mirror blockers remain.
* No new erasure or retention policy. Existing owned DELETE and FK cascade
  continue. Historical pseudonymized owners are blocked before owner batch
  reads/stages terms, pending an approved retention/erasure decision.
* Owner tool is source-disabled before loading the DB; later separately
  approved staging would require explicit --owner-approved-bounded-run,
  --after-id START or exact UUID, --limit 1..100 and one of --backfill,
  --verify, --rotate. UUID cursor, row locks, exact authenticated source
  equality and both active key IDs, bounded counters only. Complete proof
  requires verification from START across all rows and zero missing,
  failed, mismatched or blocked rows, not just the backfill cursor.
  No actual execution or owner key custody here.

All three source gates are literal false. The owner tool cannot run and
production endpoints retain legacy behavior until a reviewed cutover.

Synthetic evidence: 46/46 Jest tests in five suites, including actual
disposable PGlite schema and concurrently submitted same-name requests
(serialized by the single PGlite engine, not proof of multi-connection
production scheduling). PostgreSQL unique conflict and transaction rollback,
exact per-owner/case distinction, empty field, wrong owner/row/field/key,
legacy old-write invalidation path, corruption/whole-list failure,
rotation, owned deletion and FK cascade verified. Existing route validation
and legacy DTO tests passed. Registry gate: 20,790 columns, 1,686 tables,
551 JSONB, 57 encrypted, 5,613 unchanged named plaintext debt, 263 hashed.
Contact candidate inventory includes only new owner metadata join, no contact
fields. Migration history checked against exact stacked parent 08f02a758.
No production DB, provider, keys, searches or runtime change.
