# Phase 2 identity-tax: delivery vehicle plate proof checkpoint

Protected default inspected:
`43c990907e3de3e77dd469a78e713851b499ee08`.
No production database, keys, real plates, users, migration, deployment,
or sweep was accessed or executed. No registry debt changes.

## Existing runtime contract and gaps

- Migration 570 defines `delivery_vehicles.id BIGSERIAL`, label,
  active flag and fleet/vehicle properties. Migration
  `20261120103300_group9_driver_enroll.sql` adds nullable
  `owner_user_id UUID` (FK CASCADE), nullable plate VARCHAR(32),
  make/model/year. Ownerless fleet rows without a plate are legitimate.
  The D-2507 migration `20261222201146_encryption_remainder_identity_fields.sql`
  adds plate_encrypted TEXT, plate_blind_index TEXT (partial index,
  lower-case hex check), plate_last4 VARCHAR(4) alphanumeric check.
- Existing `phase2IdentityFields.encryptPlate` writes v2 under purpose
  background, table delivery_vehicles, column plate_encrypted,
  AAD owner_user_id. Preserve exact trimmed display value, not a
  different case-folded string. Blind index uses existing
  vehicle-plate/identifier normalizer (uppercase ASCII alphanumeric);
  last4 preserves source case. A nonempty punctuation-only plate has
  authenticated ciphertext but writer-compatible NULL blind index and
  last4; no new format policy is invented.
- `localDeliveryController.createDriverVehicle` and
  `updateDriverVehicle` are the actual plate writers, scoped by admitted
  driver/owner; new writes do not populate legacy plate. Updating an
  omitted plate currently decrypts/dual-reads it then writes the new
  forms. Owner list/profile/activation surfaces serialize with
  includePlate; ops fleet lists use serializer without full plate or
  storage forms. Dispatch/readiness and telematics use IDs, owner,
  availability, capacity, equipment, etc.; no observed app plate
  blind-index lookup consumer. Owner identity and delivery authorization
  are untouched. No new search or reader activation.
- The deployed generic plaintext sweeper uses id+legacy plate CAS only,
  overwrites existing ciphertext/metadata, and mechanically strips
  exact legacy plate text from label. It can overwrite conflicting
  mirrors or a concurrent label/owner edit; do not use its remaining
  nonempty-plate count as authenticated proof. Existing driver update
  also does not establish an owner/field CAS at its final UPDATE;
  this checkpoint leaves runtime behavior unchanged. No production
  sweeper or runtime mutation is added.
- Pre-D-2507 labels could include a plate. Explicit new user-supplied
  labels can still repeat it. The census detects potential exact and
  identifier-normalized substring copies when a known plate exists;
  short values can produce false positives and must remain manual.
  Labels with no associated known plate cannot be certified by this
  scan. No label is rewritten.
- **AAD is owner-bound, not unique vehicle-row bound.** A valid
  ciphertext transplanted between rows with the same owner can
  authenticate; a matching blind-index/last4 transplant may also
  appear consistent. This existing binding contract must not be
  described as unique-row authenticity. No new context or format.

## Owner proof behavior and future review

Literal source flags `OWNER_PLATE_PROOF_ENABLED`,
`PLATE_READ_MIGRATION_ACTIVE`, and
`PLATE_AUTOMATIC_MUTATION_ACTIVE` are all false. Owner CLI
`node server/scripts/vehiclePlateCoverage.js --verify` or `--plan`
refuses before DB access in this release. An apply function always
refuses. No app imports the proof module.

A later reviewed source release and owner-run read-only proof requires
explicit wrapped dedicated KEK, known current nonbootstrap background
DEK, valid full canonical wrappers, distinct DEK generations, and a
separate dedicated OXSTEED_BLIND_INDEX_KEY. Invalid configuration
fails before SQL even with zero rows. The keyring and BI configuration
are pinned for a single bounded repeatable-read read-only snapshot.
RLS filtering is disallowed; DB schema verifies the actual BIGINT PK
and ordinary table contract. Exact typed SQL keyset includes inactive,
ownerless, zero/negative and >JS-safe-integer IDs. Bounds, statement
timeout, time ceiling, and one-row exhaustion witness prevent claiming
complete coverage of a truncated scan. Oversized malformed ciphertext
is counted without reading it. No values, row IDs, raw exceptions,
cursor, SQL or plan parameters appear in output.

Counts distinguish NULL/empty/whitespace/nonempty legacy, absent,
missing ciphertext/owner, orphan metadata, malformed/unknown generation,
wrong purpose, failed owner AAD, invalid decrypted value, exact legacy
disagreement, stale/missing current BI and last4, current/retired
authenticated key generations, non-indexable values and possible label
mirrors. Some malformed rows cannot be meaningfully compared and are
quarantined. The narrow zeroCoverageDebt condition requires completion,
all legacy NULL, no manual/plan rows, and every row either absent or
authenticated current with correct metadata. It is **only** known
plate-mirror evidence, not a guarantee for arbitrary labels, same-owner
transplants, other columns, downstream audit records/backups, future
writes, or key retirement. Non-indexable current values remain
explicitly counted; they are not lookup-ready.

The synthetic-only CAS planner can model safe repair of blank-only
rows, missing cipher with unambiguous legacy, exact retained legacy,
current-generation metadata repair, or known retired generation.
Preserve current ciphertext for metadata-only repair; never erase a
disagreeing mirror, orphan evidence, unknown owner, bad envelope or
possible label copy. CAS checks exact bigint ID, owner, active state,
label and all four plate storage forms using IS NOT DISTINCT FROM.
No plan modifies label, owner, active state or timestamps. There is no
production apply path; even a count-only plan is not authorization to
run the old sweeper or activate strict reads/drop legacy storage.

## Synthetic verification

```sh
VEHICLE_PLATE_PGLITE_MODULE=/path/to/@electric-sql/pglite \
  node server/scripts/vehicle-plate-coverage-sql-check.cjs
cd server
NODE_ENV=test ./node_modules/.bin/jest --runInBand --no-coverage \
  __tests__/vehiclePlateCoverage.test.js \
  __tests__/encryptionRemainder20261222.test.js
```

Embedded PostgreSQL fixture applies actual 570, 452 and D-2507 migrations
to a disposable prerequisite schema; tests complete/capped census,
current/retired/malformed/wrong-purpose/wrong-owner/label/mirror and
index evidence, exact bigint ordering, synthetic CAS race rejection,
actual read-only SQL rejection, and clean separate proof. The
fixture's data is synthetic; no live queries.
