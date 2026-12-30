# Source-derived initial Direct catalog lifecycle cohort (synthetic only)

Pinned source `71bf50bb65499fbc973728596ff32303d1b32224`; source-only compiler hash-pins 15 historical SQL files and checks the exact lexical reference/DML census for catalog history, catalog natural keys and legacy profile tools. It reconstructs the fresh historical seed, not deployed audit data. No actual user/actor IDs, raw audit rows, real clocks, secret, provider, database connection, production action or migration approval is included. The original histories/ledger bytes remain untouched.

| Source phase | Initial rows | Exact scope |
|---|---:|---|
| 414 | 10 | 390 seed five categories and five services, live; no tool rows because 375 sole legacy profile has empty tools array |
| 415 | 21 | Four categories, seventeen services, planned |
| 523 | 15 | Service filter matches the exact seeded cohort |
| 524 | 15 | Tool filter matches exact source upsert cohort |
| 525 | 1,000 | Newly inserted services only, source CTE RETURNING |
| 526 | 25 | Newly inserted tools only, source CTE RETURNING |
| 611 | 48 | Eight categories, forty services |
| 612 | 80 | Thirty-two tools first (source CTE RETURNING), then eight categories and forty services |

Total **1,214**: 25 categories, 1,117 services, 72 tools; exactly one initial history row per final natural key, with 21 planned and 1,193 live. Each source statement's exact reason is parsed from its SQL; initial from-status and actor must be NULL. Source 528/589/610b modify operational flags/service-area metadata without changing natural key or initial history. 589 legacy tool import is empty for the pinned fresh profile, not asserted for an existing deployment. Source 584 explicitly omits a polymorphic item FK; there is no inbound FK referring to the history relation in the pinned migration lexical search or reviewed candidate schema SQL. Live/external/dynamic callers are not proven absent; final disposable native catalog evidence must independently verify no inbound FK.

Run from shared Git object cache/checkout containing the exact protected SOURCE commit:

- `python3 scripts/migration-baseline-catalog-history.py --verify` validates pinned source objects and counts; exits nonzero on changed/missing source or unreviewed lexical dependencies.
- `--emit` emits one source-derived INSERT inside a DO block for the independently authorized **disposable fresh candidate** database after exact catalog seed load. Explicit empty history, fresh sequence and exact unique natural-key catalog counts required, and all 1,214 expected items must resolve; no ON CONFLICT/setval/guessed ID. Generated sequence IDs follow reviewed source statement ordinal then slug; historical unordered intra-statement SELECT does not guarantee equal numeric IDs. Native generated changed_at is not a historical action timestamp. No source actor or actual row imported.
- `--reference-projection-sql` and `--candidate-projection-sql` emit equivalent read-only count/digest proof SQL for separately isolated replay/reference and baseline candidate **after post-data schema**. Caller supplies actual UTC fixture_start/end timestamps, validates exact SHA equality, expectedSha256 and matchesExpected, generated clock bounds, source statement ordering by disjoint ID blocks (within-block ID order not asserted), null actor/from-status, no inbound FK via pg_constraint, sequence ownership/lastValue/isCalled and exact contiguous IDs. Any mismatch refuses acceptance; the compiler does not establish that either database was actually run. No row/ID or timestamp exported, only aggregate digest, counts and booleans. Compare raw sequence facts independently; no nextval against reference/production. Real DB or nonempty preexisting audit migration is not authorized here.

The canonical proof omits generated numeric history ID and item UUID by mapping item_type+slug and proves the exact source fields with multiset EXCEPT ALL. It does not silently omit orphan/foreign actor rows, duplicates, source-phase order or sequence state. Candidate timestamps may be equal inside the fresh seed transaction; only actual replay bound, not fictitious historical chronology, is asserted. This is a candidate part of the complete catalog/ACL/sequence/materialized-view/seed parity and does not activate a schema baseline.

Pure regression: `python3 scripts/migration-baseline-catalog-history.test.py` (from repo containing pinned source). Actual native fixture must still execute and compare both independent proof outputs. Do not publish a dump of audit rows.
