# Customer 360 summary private profile key paths — staged only

Reviewed exact base `2c0cf7c51639de90b5096458f78b733798ddb71a`. The prior offline count-only aggregate (schema 1648) reported 12 meaningful `public.customer360_summaries.summary` values, **not** 12 verified non-null health/lifecycle values or encrypted customers. The profile is a derived customer-specific risk/lifecycle assessment, not public operational reference data.

## Scope and integration

`services/customer360Summaries.js:derived` produces the exact `summary.health` (churn/payment/support bands, compute moment) and `summary.lifecycle` (stage, stage moment, 90-day transaction count, compute moment) paths. Their shapes come from migrations 20261103120100 and 20261103120500. Both can be explicit JSON null when derived source is absent. Rest of summary (source counts, events, anomalies, queues), source tables (`customer_health_scores.factors`, risk columns, lifecycle rows), and all audit/export data retain their existing protection/debt. No blanket JSONB reclassification.

The existing real `computeOne` upsert uses a single transaction. An explicit source-literal false switch places the optional capture directly after that upsert, before COMMIT. No new live route, scheduler, owner tool, runtime migration, role grant or environment flag. Capture locks the exact canonical row, authoritatively reads the two source paths as PostgreSQL JSONB text, validates exact finite shape/closed bands/stages/typed timestamps/whole bounded integer, encrypts each path using existing wrapped JSONB purpose and typed-path AEAD. It binds customer UUID, exact model version, native bigint watermark and PostgreSQL microsecond compute revision; explicit JSON null is encrypted and never conflated with absent SQL NULL. Unknown/missing paths or pending/wrong model quarantine by throwing; only current exact model is supported. Verification authenticates each independent path and demands byte-for-byte source-text parity before derived ciphertext writes. The actual producer currently casts its watermark through JS Number; the stage preserves exact persisted bigint, but does not claim to correct producer precision. Future activation also needs that upstream correction/review.

Rehearsal SQL outside migrations adds a private FK sidecar. A fixed-search-path owner-definer invalidation trigger deletes it if canonical summary/model/watermark/compute time/customer changes; dirty/lease-only updates do not invalidate. Existing source deletion (including customer360Privacy DSR and customer FK cascade) removes the sidecar; restricted caller cannot directly read/write or invoke definer. No actual runtime ACL grants; owner-definer role/execute boundaries and bounded real writer permission still need deployment review before activation. No plaintext deletion.

## Existing authorized reads remain untouched

Actual summary/recompute routes (`controllers/customer360UpgradesController.js:394-419`) call `workspace.target(req)`, load existing canonical summary, project `summaryScope` (source-grant predicate, anomaly kinds, queue topics) through `present`, then await admin read/recompute audit. This stage is write-only optional capture with test-only open, never a direct endpoint or new role. The original read, staleness behavior, permissions and output DTO remain unchanged. Future strict-read integration must preserve target and authorization under exact current role, capture a same-snapshot revision/read, authenticate both paths on the exact requested row, then pass only intended data to the original authorizer/projection and await audit. Do not leak risk profile data to a general reader merely because decryption succeeds, or silently return null/legacy plaintext when ciphertext is absent/corrupt. No actual policy change.

Old writers, recompute races, pending-model placeholders created by markFromEvents, forced reads, stale and dirty leases, and downstream cache/export/DSR paths require independent parity and bounded coverage proof before activation or plaintext retirement. Trigger invalidates rather than fabricates shadow coverage. Current protection status remains explicitly false/off; no registry debt removed and no claim of encrypting the actual 12 snapshots.

## Synthetic checks

- `server/scripts/customer360ProfileJsonbStage.test.cjs` uses actual compute upsert SQL, migration 20261103121000, staged SQL, in-process PGlite, synthetic wrapped key only (explicit `C360_PROFILE_PGLITE_MODULE`). Two tests prove source-off no DB access; >53-bit persisted watermark, microsecond binding, exact typed null, cross-customer/cross-path/revision denial, key failure, old writer invalidation, actual transactional rollback on malformed/pending/unknown source, dirty/lease retention and DSR cascade.
- `server/staging/customer360-profile-jsonb/native-acl.sh`: disposable native PG16, socket-only, separate restricted LOGINs. Direct sidecar SELECT/INSERT and trigger EXECUTE denied 42501; normal dirty update preserves, exact canonical row lock prevents simultaneous revision mutation (55P03), and legitimate later update invalidates through narrow definer. Uses dummy v2 strings for ACL/lock test; PGlite exercises real authenticated envelopes separately.

No actual private data, runtime credentials, provider or production accesses.

## Separate in-place candidate — no runtime schema change, literal OFF

The prior sidecar proof stays intact and OFF. For this exact cache the two
source-known S3 private profile leaves can instead use the existing JSONB
column, because no direct SQL predicates consume either leaf; worker
freshness, reporting and all other operational data use separate columns/
summary paths. Health is business churn/payment/support profiling, not a
medical record. Lifecycle is customer activity stage, stage time, 90-day
transaction count and compute time; neither is public operational metadata.
No classification debt is retired by this source proof.

Exact typed envelopes replace only summary.health and summary.lifecycle,
including explicit JSON null. AAD binds customer UUID, current model,
exact native BIGINT event watermark, PostgreSQL microsecond compute epoch
and distinct leaf identity. The actual compute transaction captures the
already-persisted canonical source text, authenticates both new envelopes,
updates only the two JSONB paths with exact row/model/watermark/revision/
original-JSONB CAS, reads back both authenticated values and verifies
unchanged operational JSON text, revision, failed sources, compute time,
dirty/lease values. The existing 16 KiB summary CHECK is untouched; any
oversized candidate fails and rolls back, not truncates. No new DDL.

A separate precision correction passes MAX(event id) as SQL text before
JSON serialization and compares watermarks as validated exact BigInt
strings. The old Number conversion and comparison lost distinct IDs
above 2^53 and could cause an incorrect freshness state. Native actual
computeOne/load-source proof exercises >2^53; the caller's operational
watermark is preserved and the adjacent larger ID properly marks dirty.

Compatibility read recognizes both typed markers and authenticates the
pair, refusing mixtures, malformed or wrong-bound data; old plaintext
output remains unchanged while source gates are OFF. It reads microsecond
revision from the actual selected row, not the JS Date. Existing
customer360UpgradesController workspace.target/audit authorization is not
changed. A new typed profile projection mirrors the dedicated health
route's existing per-grant payment/support band visibility (churn band
and lifecycle are shown only inside the already-authorized target
workspace). The legacy summary currently returns payment/support bands
regardless of those source grants: that is a separate legacy projection
gap, not permission to broaden access. Typed compatibility and strict
paths omit disallowed bands. Other source/anomaly/queue scopes remain
exact. No new route/API or reporting consumer.

PROFILE_CENSUS_SQL is a count-only shape query: total, current-model,
paired-path, object/null shape for both leaves, typed pairs and near-size
limit count, no user IDs or profile values. The exact 12-row proof is
separately hard OFF: dedicated transaction pool, full visibility,
bounded timeouts, summary table fence and existing nonerased customer
row locks. All 12 need exact current model and both leaves, including
explicit null; missing/unknown shape, corrupt/mixed/retired envelope or
unavailable owner refuses the whole transaction. Dry-run has no persisted
coverage claim; apply returns current authenticated pair count only plus
nonsecret key ID, and validates all 12 typed pairs under the same fence.
If any conversion or capacity check fails, roll back everything. No
production data, key or provider was accessed.

Native PG16 fixture uses exact existing summary migration with synthetic
source projections and actual computeOne SQL/production presentation
functions (only the local fixture DB connection injected), actual
restricted LOGINs / fixture-only RLS and separate full-visibility
maintenance role. It verifies exact >2^53 watermark, role masks,
row/revision/path/key substitution denial, mixed-shape refusal, both
private path parity, 12 rows including 4 nullable lifecycle values,
atomic rollback when the last row is malformed, idempotence, retired
generation refusal, unchanged operational metadata and user cascade.
The mandatory new protected CI step uses the existing kernel no-egress
runner with synthetic credentials. Local native proof is not an
assertion that actual role grants or source shapes pass.

Before actual activation: review count-only source shapes, actual
entitlement semantics/owner scope, backup/key and current runtime role;
drain old recompute workers and summary readers; deploy verified
typed-compatible reader before any in-place maintenance. Old source
binaries would expose typed marker objects and could overwrite them
with plaintext, so never rollback to a pre-compatibility application.
Keep a verified compatible writer/reader fallback or remain in
maintenance after a failure. Separate current-key authenticated
exact-scope receipt and all protected CI are required before strict
runtime start; both maintenance and old sidecar gates remain OFF in
runtime. Independent source-table health scores/lifecycle/history and
export debt remain outside this pair.

## Strict producer successor (source OFF, no data changes)

The staged active writer now prepares the owner/revision-bound typed health
and lifecycle pair before binding the summary to the existing INSERT/UPDATE.
An intermediate plaintext private tuple, even if overwritten within the same
transaction, is not acceptable because it may remain in database WAL, page
images or audit triggers. The new branch holds a current nonerased customer
row lock before derived reads, locks any existing summary row, takes the exact
native bigint maximum watermark and PostgreSQL transaction microsecond epoch,
seals new producer JSON text, and passes only the typed private pair plus
unchanged operational fields to the existing upsert. Authenticated current-key
readback, exact binding and structural payload parity must pass before commit;
a trigger-modified or wrong-revision result rolls back. Literal OFF keeps the
original producer behavior, no extra locks or query.

The disposable native PG16 fixture executes the actual producer SQL under
a restricted fixture LOGIN, via a test-only in-memory stage adapter and an
actual database trigger that refuses any private plaintext tuple on INSERT
or UPDATE. New and recomputed typed writes, watermark beyond JS safe integer,
owner lifecycle refusal, role-masked presentation, drift rollback and the
original exact12 owner-maintenance proof pass. No active gate was changed.
PGlite sidecar/legacy source-off checks also pass. Actual app role must be
attested for customer FOR UPDATE and summary row locks before separate
activation, old writers drained, current key verified and exact owner
receipts authenticated. Historic plaintext WAL/backups, source health/
lifecycle records, JSON outside these precise paths and other copies are not
retired by this successor.
