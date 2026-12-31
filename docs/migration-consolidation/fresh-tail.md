# Fresh database migration groups

Combining #1672, #1673 and #1674 brought the synthetic fresh database plan
to 27 baseline units and 84 subsequent SQL files. Executing each file
separately would exceed the limit of 99 units. The reviewed plan runs those
84 files in 55 units for a total of 82. The production migration runner,
1,640 historical files, baseline manifest and activation controls are unchanged.

Only the synthetic fresh database runner groups files. It executes ten
reviewed groups of related Mail, printed Credit and Hub migrations. The
remaining 45 files run individually. Each group pins the ordered list of
filenames and SHA-256 checksums in `migrationBaselineRuntimePlan.js`.
New files outside these ranges run individually. A change inside a reviewed
range invalidates its digest.

The runner commits one intent per file together, then locks those exact
records and applies all SQL and completion records in a single transaction.
An interrupted transaction leaves the intents visible. Partial groups and
uncertain outcomes block replay. Readiness checks every original checksum.

## Verification for the combined branch

- `node scripts/historical-migration-inventory.cjs` and the native journal
  workflow's static tests passed. The tests cover altered files, incomplete
  groups, duplicate records, lost acknowledgments and refusal at 100 units.
- In disposable PostgreSQL databases prepared with
  `node migrate.js --through 20261231171310_guest_inquiry_digest_batches.sql`,
  the 40 new files ran both individually and in 11 fresh units. Schema dumps
  excluding the synthetic control schema matched byte for byte, as did all
  1,724 filename, status and checksum records.
- An injected failure in the first group rolled back its DDL and retained
  four pending intents. Duplicate intents and a changed checksum were refused.
  This rehearsal used test databases only.
