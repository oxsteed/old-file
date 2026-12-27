# Direct quote reference index: operator-only integrity repair

A strict PostgreSQL 16 restore failed on the exact archive DDL:

```sql
CREATE INDEX idx_quote_requests_public_reference_created
  ON public.quote_requests USING btree (public_reference, created_at timestamp_ops DESC);
```

The failure is SQLSTATE 42804: `timestamp_ops` expects timestamp without time zone, whereas `quote_requests.created_at` is now timestamp with time zone. Migration 374 originally declared timestamp; 376 created the composite index without an explicit opclass, and 717 converts the column to timestamptz. Native isolated PostgreSQL 15 and 16 fixtures confirm the ordinary implicit-opclass conversion automatically creates a valid `timestamptz_ops` index. Consequently those migrations alone do **not** establish why the observed incompatible metadata persists. The observed index also lacks its normal two automatic column dependency records. This is a catalog anomaly, not evidence of a quote-row conflict or permission to rewrite other indexes.

## Scope and operator prerequisites

This is a standalone, operator-approved repair, not an application migration or deploy hook. It does not edit historical migrations, write application rows, or alter any other index. It requires a fresh dedicated PostgreSQL 15 or 16 `psql -X` connection selected and independently verified by the operator, a reviewed current encrypted recovery artifact, verified target database/schema, a maintenance window with writers quiescent, current read-only catalog and heap count preflight, and explicit recovery authorization. Use only after the exact target above is verified. Never use a connection URL supplied by this repository or paste credentials into command arguments. Confirm PostgreSQL server major 15 or 16 (application production is 16.4), ordinary permanent non-RLS/non-inherited table, correct NOT NULL column types, bigint primary key, default collation, no event triggers, no constraints or dependents on this index, expected storage/options/comments, and count from a sequential heap scan. A different result requires review, not weakening the guards.

```sh
# Example invocation, where connection identity and expected count are supplied
# and verified by the authorized operator. Do not use a historical count.
psql -X -v ON_ERROR_STOP=1 -v apply=repair-quote-reference-created-index \
  -v expected_rows=REVIEWED_CURRENT_COUNT \
  -f scripts/repair-quote-reference-created-index.sql
```

The SQL acquires an ACCESS EXCLUSIVE table lock with a two-second lock timeout and a thirty-second statement timeout; it rejects count changes, unexpected shape or dependencies, active event triggers, and an existing replacement-name collision. It accepts only the exact wrong timestamp opclass and either the observed absent outgoing edges or the normal two automatic column dependencies. A healthy index is deliberately refused. A temporary baseline records exact primary keys, physical tuple IDs, xmin and SHA-256 over the full row representation; no row data is printed or copied into the report. The script builds and validates the replacement index using implicit default `timestamptz_ops`, same btree column order, DESC/NULLS FIRST and collation, then drops only the old standalone index with RESTRICT and renames the new index. It verifies the final catalog, both restored dependencies, unchanged row count, full row fingerprints and physical tuples in the same transaction. Any failure rolls back. It reports only aggregate success after COMMIT. Ordinary REINDEX is not a substitute, because it preserves the catalog opclass.

After the repair, obtain a fresh encrypted backup and perform a strict restore to a separate isolated PostgreSQL instance. Verify restored rows, catalog/index definitions and intended backup scope; only an independent successful restore can establish recovered backup integrity. A fixed old archive in isolation does not alone demonstrate a fresh production backup will restore. Do not use the repaired index alone as proof of wider catalog health; other anomalies need independent assessment.

## Synthetic validation

`scripts/verify-quote-reference-index-repair.sh` creates a disposable locally isolated, networkless PG15 container by default, or an explicitly selected local PG15/16 binary cluster with a private Unix socket and no TCP listener. No production data or credentials are accessed. The full suite was run on PostgreSQL 15.20 and native 16.16 (Homebrew). To select the local binary path, run `QUOTE_INDEX_TEST_NATIVE_BIN=/opt/homebrew/opt/postgresql@16/bin scripts/verify-quote-reference-index-repair.sh`. It proves normal ALTER TYPE yields correct opclass, synthesizes the old wrong operator class and absent dependencies solely in that fixture, reproduces exact archive DDL and strict restore failure, verifies bad approval/count/ordering/comment refusal, forces rollback after the DDL change and verifies original OID, dependencies and all tuples preserved, confirms successful target-only replacement and dependencies, refuses a healthy repeat, and proves a new native archive restores strictly with identical row fingerprints. A deliberately damaged fixture catalog is never a live remediation technique.
