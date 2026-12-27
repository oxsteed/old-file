# Operator-only backup evidence integrity repair

`scripts/repair-backup-log-integrity.sql` is a targeted, one-shot PostgreSQL
repair tool. It is **not** an application migration, scheduler task, startup
hook, or general duplicate cleaner. Do not run it as part of a deployment or
against a production database on the basis of a code merge.

## Before considering a live repair

- Confirm the intended database identity, trusted independent encrypted backup
  and tested recovery, a short maintenance window with backup writers paused,
  and owner authorization for this exact database operation. The tool is not a
  replacement for recovery proof, and cannot verify the operator chose the right
  database.
- Collect a read-only, forced-sequential heap census of `public.backup_log`:
  total rows, number of duplicated `backup_id` groups, and count of rows beyond
  the single canonical row in each group. Compare catalog constraints and the
  index to migration `205_backup_log.sql`. Inspect integrity, possible
  dependencies, outcomes, evidence types, archive-key collisions and marker
  conflicts without exposing backup IDs or details in chat/logs.
- After agreeing the exact counts and procedure, use an operator-owned
  trusted `psql` connection environment. Do not pass credentials on the command
  line or record them in output.

Example with **placeholders** for the independently inspected counts:

```sh
psql -X -q -v apply=repair-backup-log \
  -v expected_rows=ACTUAL_ROW_COUNT \
  -v expected_duplicate_groups=ACTUAL_DUPLICATE_GROUP_COUNT \
  -v expected_archived_rows=ACTUAL_OLDER_COPY_COUNT \
  -f scripts/repair-backup-log-integrity.sql
```

The explicit apply token and all expected counts are required even for a
healthy index reindex (zero duplicate groups and zero older rows). The script
aborts if they differ under its exclusive table lock. Do not increase timeouts,
ignore a guard, or retry against a changing live table without reviewing the
cause and obtaining a new maintenance decision.

## Contract

The transaction uses a five-second lock timeout, per-statement two-minute
timeout, exclusive table lock, and a sequential scan (index/index-only/bitmap
index scans disabled) so the suspected index is not trusted for the census.
Only the ordinary non-inherited public table without row-level security, with the expected ID primary key
and exact catalog-valid, ready, live, unique B-tree constraint/index on
`backup_id VARCHAR(255)` is accepted. Missing/noncanonical constraints and inbound foreign
keys fail closed. The tool does not create a missing index or alter constraints;
an offline pre-index restore is a different procedure.

It chooses the newest row by `created_at DESC NULLS LAST, id DESC`, the same
convention as `backupMonitor._upsert`, retaining that row unchanged. Older
copies are archived in place as `original:legacy:id` and existing object
metadata is extended with `legacyBackupId`. No rows are deleted. A non-object
or null archived detail, pre-existing marker, nested archive ID, oversized ID,
candidate collision, or conflicting non-null outcome fails closed. All rows and
all nonarchival fields are snapshotted and compared in PostgreSQL; backup details
never leave it. The exact constraint index is rebuilt inside the same
transaction, with zero duplicates and the expected valid/ready unique index
verified before committing. Any guard, unexpected write, reindex, lock, timeout,
or validation failure rolls back. The success report is count-only and emitted
only after a successful commit.

Do not treat a successful repair as proof that other indexes or the database
are healthy. Verify the approved table/constraint census independently, health
and backup monitor behavior, and an actual future encrypted backup/restore. No
backup files, recovery credentials, encryption keys, or provider data are
accessed by this SQL tool.

## Backup monitor follow-up

The existing `backupMonitor._upsert` also creates these archived records,
but `_readHistory` and `getComplianceStats` currently include archived backup
and restoration detail rows in their status/recent/compliance queries if the
original event type matches. That can double-count duplicate executions, skew
rates/averages, exhaust history limits, or select a stale duplicate restoration
as the latest readiness signal. The approved repair preserves the audit
records and does not change runtime monitoring policy. A separate reviewed
monitor change should exclude **only** consistently archived rows (an
object-valued historical marker matching
`backup_id = details->>'legacyBackupId' || ':legacy:' || id::text`) before sorting
and limiting canonical history, restoration status and compliance counts.
Retain historical evidence separately, and explicitly test partial/mismatched
markers, ties, canonical latest success/failure states and offsite/source
freshness. Do not blanket-filter a substring in a normal backup ID.

## Synthetic native verification

```sh
./scripts/verify-backup-log-integrity-repair.sh
```

This needs an already-local `postgres:15-alpine` image and a Unix-socket Docker
context (defaults to Colima). It launches its own removable, network-isolated
synthetic DB container with no host mounts or production DB URL. Native tests
exercise fail-closed pre-index restore shape and explicit authorization/count
guards, colliding archive keys, invalid metadata/conflicting outcomes, rollback
of an injected evidence mutation, repair of a synthetic duplicate heap/index
mismatch, preservation of all rows and correctly ranked canonical evidence,
and healthy reindex. Only the disposable fixture manipulates system-catalog
flags to simulate a catalog-valid broken uniqueness invariant; the production
tool never updates system catalogs directly.
