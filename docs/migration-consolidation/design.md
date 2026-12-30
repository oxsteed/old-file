# OxSteed PostgreSQL migration consolidation: design only

Reference: protected default 2c44de09ce9ed4d49badb0d20fd84199bde87da7,
expected actual schema ledger 1,640. No production read, dump, SQL, source
rewrite or deletion was performed. Inventory JSON from exact Git blob bytes
in numeric-prefix then full-filename runner order:
SHA256 af0c5851bf9e63770b21fcadfd2c5684a579e9837ef152b26e04de4e1e3e71bc.
Stable cutoff: 20261229125300_practice_account_sandbox.sql. The manifest pins
exact historical filenames, Git blobs, sizes and SHA256. Run the read-only test
with node --test scripts/historical-migration-inventory.test.cjs. It verifies
all exact Git objects and rejects malformed history; no SQL or runtime action.
This is a source inventory, not proof that every historical byte was applied.
Existing legacy NULL-checksum markers remain historically unverified.

## Goal and boundaries

1,640 SQL files, 6,061,254 bytes, 001_initial_schema.sql through
20261229125300_practice_account_sandbox.sql; plus separate runOnce.js.
1,014 frozen legacy names (973 three-digit, 41 five-digit), 626 timestamp
files, 33 historical duplicate-prefix groups. Seven ClickHouse migrations
keep their own ledger and are not part of this PG consolidation.

Achieve <100 active executable migration units for newly provisioned databases;
do not erase, rewrite or pretend to have executed old history. A protected
immutable, byte-for-byte archive remains available to historical upgrades,
audits, recovery and classification checks. Existing production continues with
its genuine 1,640-marker ledger unchanged. Do not run squash DDL against an
existing populated database.

Lexical review candidates: 11 files CREATE EXTENSION; 5 CREATE ROLE/USER;
79 GRANT/REVOKE; 285 CREATE TRIGGER; 1 CREATE POLICY/RLS; 599 DML;
163 explicit transactions; 3 CONCURRENTLY. These are text scan counts, not
semantic catalog counts. Concatenation or schema-only snapshot without seeds
and role semantics is insufficient.

## Implementation sequence (each independently reviewable)

1. **Doc/manifest-only commit first** after useful pending PRs land.
   Re-inventory actual final protected default; ordered filename, Git blob,
   raw UTF-8 SHA256, byte count and exact boundary SHA. Strict tests compare
   archived manifest against actual Git source; reject missing/changed/
   duplicate/unordered object, permit exact appended names. No relaxation
   of check-migration-history.cjs and no runtime gate change. Never grant
   blanket migration deletion permission. Keep byte history in tracked
   versioned immutable archive with reproducible hash.

2. **Common catalog/ledger abstraction, default legacy behavior only.**
   Current migrate.js reads _migrations under advisory lock 88421931,
   verifies checksums, aborts applying markers, retries clean failures,
   fills historical NULL checksums but labels prior bytes unverified.
   Preserve all. readinessService and webSchemaPreflight assume filesystem
   SQL list; latter verifies status/checksum/pending/unexpected/duplicate.
   Unify strict evidence model, not filename counts. Update apply-reviewed-
   web-schema, promote-prebuilt-web, schema preflight, backup restore,
   migration-rehearsal, compatibility, practice native CI, operational
   checks, direct fixtures and dataClassification schemaInventory. Keep
   archive paths or exact alias resolver; retain classification history.

3. **Generate reference schema using hosted disposable exact PG/PostGIS**
   with no egress/user data; run exact historical chain and rerun for
   idempotency/marker proof. Snapshot *synthetic* catalog (ownership, ACL,
   roles, extensions, triggers, views, policies, search_path, default
   privileges, indexes, constraint validation). Never export production
   rows or passwords. Allowlist canonical seed data per migration review:
   permissions, role mappings, currency/country packs, feature defaults
   and reference types. Never seed tenant/user/wallet/payment/encryption
   keys/history. Compare effective seed semantics, not incidental generated
   IDs. Review DML to separate required seed from historical cleanup/backfill.

4. **Build fresh baseline units separately**: e.g. 12–20 dependency-ordered
   files for extensions/role contract, schemas/types, tables/sequences,
   defaults/constraints/FKs, indexes, functions, triggers/rules, views,
   RLS/policies/ACL/default privileges, reference seed and assertions.
   Choose from dependency graph, not arbitrary concatenation. Explicit
   transaction plans for nontransactional objects. No destructive upgrade.
   Fixed baseline digest plus timestamp tail after boundary. Count active
   units <100; old archive still 1640+, not deleted. Future epochs as needed.

5. **Fresh-only opt-in runner** separate protected PR, disabled in
   production. Explicit provisioner identity, empty app catalog and no
   historical application ledger, infrastructure allowlist only, exact
   version/roles, advisory lock, exact manifest/segment hashes, durable
   applying/failed/complete baseline journal. Unknown commit refuses replay.
   Separate baseline receipt binds boundary SHA, inventory digest, segment
   digest, catalog/seed proof and role/extension tuple. Do NOT insert 1640
   fake historical applied rows. _migrations records actual executed tail
   SQL only; baseline evidence separate. Existing fully upgraded DB retains
   genuine ledger and only executes pending tail. Partial/historical restore
   resumes exact archive runner with strict markers/checksums, never infers
   readiness from counts. Legacy uncertainty not converted to trust.

6. **Dual-mode parity gates:** separately replayed reference vs fresh
   baseline exact normalized object/dependency/effective ACL comparison,
   not counts alone. No extra/missing columns/types, defaults, identity/
   generated, sequence state/ownership, enum order/collation/timezone,
   FK validation, constraints, indexes/predicates/validity, trigger order/
   enabled state, function body/security/search_path, RLS restrictive/
   permissive policies, role memberships, grants, schema ownership/default
   ACL, extensions, encrypted/JSONB classification, canonical seed semantics
   and materialized-view populate behavior. Negative tampered manifest,
   partial/failed/concurrent bootstrap, unknown commit, drift, altered/
   missing checksum, unsupported role/version, rollback/worker tests fail
   closed. Existing actual ledger remains compatible with old app images
   (new tail still requires exact reviewed compatibility). Pre-baseline
   application images cannot run baseline-only fresh DB absent explicit
   proof support. Never fake old markers or rollback schema DDL.

7. **Practice-native and full acceptance:** current provision-practice-
   native-ci.sh executes prepare-runtime-schema twice and compares actual
   _migrations checksum count to disk files. Update to verify either genuine
   legacy ledger or strict baseline attestation+actual tail, not weaken
   counts. Real restricted practice LOGIN separated from owner, no egress,
   no standard-db CONNECT, all per-table restrictive RLS and FK guards,
   views/routines not owner bypass. ensurePracticeWorldIsolation currently
   excludes _migrations; any baseline journal needs explicit read-only
   non-world/no-bypass contract and protected cleanup inventory. Run native
   multi-world cleanup and mounted persona/switch/reset/browser tests in
   both modes plus full server/client CI, encryption classification/contact/
   blind-index, clinic/WMS/Dock/money, restore/backup/transport. Include fresh
   historical replay, baseline and partially upgraded archival restore.
   No real accounts/orders/provider traffic.

8. **Deployment after separately approved rehearsal:** first support
   dual-mode checker with legacy default; verify production catalog and
   genuine existing ledger and new encrypted recovery proof separately.
   Do not convert existing production ledger to baseline. Use fresh-only
   baseline only on newly provisioned isolated database after proof. If
   desired relocate exact old SQL to tracked archive after all path
   consumers migrated and append-only guard proves one exact transfer and
   permanent archive immutability. Preserve historical replay/recovery.

## Recommendation

A source-only protected doc/manifest/strict guard PR is useful first, with
no runtime/schema change. Actual baseline generation should be hosted
isolated work, not a Mac deployment or production data dump. Under 100 is
only the active fresh-bootstrap/tail count; not a claim that the historical
files, actual marker rows or past applied-byte evidence vanished.
