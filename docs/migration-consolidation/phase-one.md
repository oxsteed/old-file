# Phase 1: logical catalog and hosted reference capture

Source-only preparation. The default deployed migration runner, readiness,
schema preflight, rollback manifests, practice runtime and classification
inventory remain byte-for-byte unchanged. No baseline execution flag,
SQL relocation, historical marker fabrication, or production schema change.

## Shared logical legacy catalog

server/services/logicalMigrationCatalog.js loads the exact pinned historical
manifest (digest verified), reads SQL as UTF-8 bytes and verifies all 1,640
historical files in original numeric runner order. It permits only new valid
strictly ascending unique timestamp-prefix SQL after the cutoff. Any missing,
changed, duplicated or inserted historical file is refused. File inventory
can be built from actual directory or from exact Git objects.

Read-only ledger assessment distinguishes no history, complete actual
history, contiguous partial history and a terminal verified failed marker.
NULL historical checksums are explicitly unverified, never silently filled
or trusted; a post-cutoff NULL, changed hash, unexpected or duplicate file,
noncontiguous history or applying/unknown commit is refused. The result is a
review disposition, not a changed runtime migration plan; existing runtime
behavior (including controlled forward legacy checksum baselining and
reviewed future compatibility for rollback images) remains intact until a
separate reviewed integration. No caller can enable baseline mode, even on
an empty database. The branded catalog prevents forged/incomplete inventory
objects entering this new preflight.

## First actual hosted reference generation (not run on Mac)

The optional provision-migration-baseline-reference-ci.sh is source-only
and must run on a disposable hosted Linux runner with PG16/PostGIS, Node22
and installed server dependencies. Reuse the existing reviewed kernel
no-egress namespace wrapper. Start from a clean full-history checkout
containing the pinned source commit; no .env or inherited DSN/provider
credentials. Run as the pre-existing nonroot hosted runner UID:

    out="$RUNNER_TEMP/migration-baseline-reference-1640"
    sudo bash scripts/run-practice-acceptance-no-egress.sh --run-disposable \
      --uid "$(id -u)" --gid "$(id -g)" -- \
      bash "$PWD/scripts/provision-migration-baseline-reference-ci.sh" \
      --capture-reference-only "$PWD" "$(command -v node)" "$out"

The output parent must already exist and belong to the nonroot runner; the
output directory must not yet exist. The namespace wrapper clears env,
isolates mount/net/PID namespaces, hides standard host sockets and resolver,
drops capabilities, and denies IPv4/IPv6 external connections. The child
checks that namespace and kernel denial again. Its PostgreSQL cluster is
newly created at a unique disposable root, loopback-only, synthetic auth,
no existing DB URL, PG16/PostGIS binaries only. It uses actual server/migrate.js
through exact cutoff twice, verifies exact 1,640 checksum-bearing historical
markers and no additional marker, then captures:

- schema.sql: schema-only synthetic pg_dump with owners, privileges, routines,
  triggers, constraints, indexes, views, policies and extensions; no data rows.
- catalog.json: exact PG version/locale/encoding, extension versions, synthetic
  role attributes, role membership and grantor, database/default ACL metadata
  (never password/credential fields).
- seed-candidates.ndjson: nonempty *synthetic* physical table counts and
  deterministic ordered full-row SHA256, no raw row export, review candidates
  only. Extension reference data and generated timestamp/random-ID seed
  differences must be consciously reviewed, not overwritten.
- ledger.json: actual executed filename/status/checksum evidence only.
- reference-evidence.json: hashes, cutoff, exact historical proof. Explicit
  seedReviewComplete:false, candidateBootstrapVerified:false and
  baselineActivationAuthorized:false.

No existing database connection, data copy, user rows, provider/test-account
traffic, app runtime, or migration changes. Failed capture cleans only its
fresh output directory and disposable cluster. This script has not yet run
in hosted CI; local verification covered pure catalog/evidence tests and
shell syntax. The dedicated .github/workflows/migration-baseline-reference.yml job
provides a path-filtered protected PR check and manual dispatch; never a
release/deployment trigger. It checks all exact historical Git objects, runs
the pure catalog tests, uses the existing kernel-isolated native runner,
and uploads exactly five reviewed files only after successful receipt
validation. Artifact name: migration-baseline-reference-1640-<workflow SHA>,
14-day retention. It omits migration logs, all temporary SQL data, password
files, and entire working directory. Native packages are obtained from
the runner's signed apt distribution; catalog.json records the actual
server/extension tuple and exact hashes. Compare reference and fresh
candidate under the same tuple; a patch/minor change is not silently
accepted as parity. No hosted result is claimed until the actual job passes.
Do not use production data.

The pure artifact comparator can compare a later independently captured
candidate schema/catalog/seed fingerprint to the reference:

    node scripts/migration-baseline-reference-evidence.cjs \
      --compare-artifacts-only "$reference" "$candidate"

This is deliberately exact artifact comparison, not operational acceptance.
Only matching generated pg_dump backslash nonce pairs are normalized; no
schema/ACL or seed differences are silently ignored. Future reviewed
normalization of legitimate generated seed values and separate baseline
journal objects must be explicit. An artifact match alone never proves a
candidate runner executed correctly or authorizes baseline activation.

## Next concrete phase

Run the hosted reference capture with exact PG version/PostGIS tuple, review
seed candidate tables from historical migration source, independently
replay a second reference to identify nondeterministic but semantically
equivalent seeds, then create dependency-ordered 12–20 additive fresh-only
baseline units in a separate directory. Build actual no-egress native
candidate execution and catalog/ACL/seed parity proof. Preserve historical
archive and actual existing ledger; no baseline for production. Only after
both modes pass full server/practice/browser/restore checks and reviewed
compatibility wiring should any old file relocation or runner change be
considered.
