# Phase 2 identity-tax: business EIN coverage proof (read-only checkpoint)

Base protected default: `0dbad36d3a6bb7bfa0c53bf89a7b3fd4536b8327`.
Scope is exactly `public.businesses.ein`, encrypted counterpart,
blind index, and display last-4. No change to classification, debt,
runtime read behavior, writers, or production state.

## Inventory and blockers

- Business create and update in `businessController.js` use
  `security/businessEin.js::encryptEin`, v2 purpose tax, AAD
  `businesses/ein_encrypted/business primary key`, exact existing
  normalized identifier blind index purpose identity-tax and display
  last-4. New writes keep legacy null. Blank submitted on update
  preserves the existing tax ID rather than clearing it; this is
  unchanged.
- Explicit legacy presence predicates in businessController list/editor
  projections and `einOnFile`/`einDisplayLast4` in the shared helper
  still support historical legacy rows. `withBusinessCapabilities`
  and business setup readiness call those helpers. A full inventory of
  broad business row projections/snapshots and owner/UI contracts is
  still necessary before removing plaintext access. Serializers retain
  existing masking, never add full tax IDs to output or audits.
- Existing generic field rotation has the correct tax context and
  business ID binding. The current plaintext sweep in
  `encryptionRotationSweeper.js` predates this checkpoint and selects
  nonempty legacy EINs; its legacy-only comparison does not authenticate
  stored counterparts or check current index generation. Do not treat
  a zero remaining-plaintext count from that sweep as cutover proof.
  No changes to the old general sweep or other product paths are made
  here. Avoid invoking it on production for this batch until its
  evidence-preserving replacement has been separately reviewed.
- The other identity-tax encrypted families (vehicle plate, W9 and
  agreement signatures/change orders, Verify birth year) remain separate
  debt. Some existing AAD bindings identify a user/signer/agreement
  rather than a unique row; their exact binding/format/rotation and
  legal or workflow integrity need separate review. No blanket
  encryption, migration or protection claim.

## Owner proof and inert migration plan

`security/businessEinCoverage.js` is not imported by application
  startup or workers. Runtime read and automatic mutation activation
  constants are literal false and cannot be enabled by environment.
  The apply export always refuses. The CLI offers only explicit
  `--verify` and `--plan`, both read-only; no write mode, endpoint, or
  background execution is added.

A proof requires the existing validated explicit-wrapped keyring,
  dedicated distinct OXSTEED_KEK and non-bootstrap active tax DEK, and
  a dedicated OXSTEED_BLIND_INDEX_KEY distinct from the KEK and legacy
  encryption key. Missing/invalid/derived/shared configuration refuses
  before database lookup, even an empty table. Owner retains custody
  of actual keys and proof execution.

After separate owner review, run the bounded read-only proof from
  the authorized environment (no keys in command line):
  `node server/scripts/businessEinCoverage.js --verify --batch-size 100 --max-batches 100`
  or use `--plan` instead. The exact SERIAL keyset begins at the lowest
  ID and includes all rows, including historical non-positive IDs
  and soft-deleted records still retained. No external continuation
  IDs, tax IDs, ciphertext, blind indexes, keys or row data are printed.
  A full bound hit without confirming exhaustion is incomplete; if the
  table exceeds 50,000 rows, commission a reviewed resumable/snapshot
  proof. Bounds are 1–500 rows and 1–100 batches.

Proof authenticates v2 under the original row AAD; verifies current
  or readable retired generation; confirms the exact current dedicated
  blind index and last-4 from the authenticated value; compares any
  retained legacy value using the existing trim normalization. Counts
  distinguish SQL NULL, empty, whitespace-only and nonempty legacy,
  absent counterparts, missing cipher, orphan metadata, malformed/
  invalid legacy or cipher, conflicting legacy, index/last4 missing
  or mismatch, current/retired generation, and manual review.
  Counts for verified metadata refer only to authenticated inspected
  rows, not quarantined evidence. A clean all-null record is counted
  as absent under the existing schema; this is not authenticated
  evidence of historical non-existence. A global proof requires a
  separate complete writer/reader inventory, reconciliation with
  retention and concurrent writes, and operator confirmation. Do not
  claim protection based on a zero missing count alone.

The planner reports categories/counts only. A test-only pure CAS
  builder illustrates a future reviewed migration: it plans legacy-only
  validated rows, blank-only rows, redundant identical legacy,
  authenticated metadata repair, and retired key rewrap. It preserves
  a valid current cipher, uses existing encryptEin for a missing/retired
  generation, and compares all four original storage forms plus exact
  business ID before the hypothetical update. Contradictory,
  malformed, unbound or orphan metadata evidence never yields a plan;
  distinguish it for manual review. The planner has no runtime
  execution path. Stale blind indexes are counted, not blindly claimed
  current; only authenticated exact source permits a metadata repair
  plan. No automatic overwrite or plaintext clearing is authorized.

Zero coverage requires complete scan, every legacy field SQL NULL,
  no manual review/future plan, and each row either absent or
  authenticated on the current generation with matching metadata.
  A changed active DEK or blind index configuration invalidates prior
  proof. Uncontrolled concurrent writes invalidate full-scan
  coverage; quiesce/drain old writers and repeat under approved
  environment. This is preparation, not production proof or activation.
  No debt removal or registry change until verified production evidence
  and separately reviewed read/write/drop migration.

## Synthetic verification only

- 31/31 focused Jest tests: businessEinCoverage, encryptionBusinessEin,
  encryptionPhase2UsableSecrets and dataClassificationRegistry.
- `server/scripts/business-ein-coverage-sql-check.cjs` uses a disposable
  local PGlite module supplied by an absolute fixture path. Actual
  canonical business schema plus historical EIN migration, signed
  current/retired/legacy variants, stale dedicated index and last-4,
  wrong-row authentication, bounded proof, CAS race, retained
  manual-review rows and a separate fresh clean full-table proof.
  The test-only hypothetical CAS is exercised exclusively on the
  synthetic database. No production connection, key, sweep or data.
