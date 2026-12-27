# Incident integrity: exact compatibility and operator-only repair

This change prepares a nondeleting duplicate-key repair for the specifically
reviewed case where PostgreSQL's incident partial unique index is catalog-valid
but a sequential heap scan finds duplicate **open** incident keys. It is not a
migration, startup operation, scheduler task, permission to silence an incident,
or general-purpose incident-deduplication policy. A code merge does not execute
any repair.

## Data and lifecycle contract

Migration 412's partial unique index is
`public.idx_incident_log_open_dedupe ON incident_log(dedupe_key)`
with predicate `resolved_at IS NULL AND dedupe_key IS NOT NULL`.
`incidentStore.recordIncident` normally upserts the open original key, keeping
one row and increasing its occurrence count. Historical duplicate rows may have
different messages/details or distinct acknowledged/commander/verification,
dispatch, and investigation state. Combining counts, deleting records, copying
notes onto a different incident, or marking them closed would invent or destroy
evidence. Do **none** of those things.

Choose the newest open row by `last_seen_at DESC, id DESC` as canonical; leave
that row unchanged. Archive only the older duplicate *key* under a reserved
`integrity-duplicate:<id>` alias (decimal BIGINT ID). Preserve its unresolved
status, dates, all existing details, occurrence count, notification count,
acknowledgement/verification/commander, message/type/severity, lease state and
all other fields. The repair adds the **exact** object below to the row's
existing object-valued `details` under `integrityDuplicate`; it never
overwrites an existing marker:

```json
{
  "version": 1,
  "originalDedupeKey": "exact-original-key",
  "canonicalIncidentId": "9007199254740993",
  "aliasIncidentId": "9007199254740994"
}
```

IDs are **strings** to preserve all BIGINT precision. No reference or note is
moved: `incident_notes.incident_id` still refers to the original row and is
verified unchanged. A known conflicting content group requires an explicit
owner-approved count and is preserved, not harmonized; an unexpected differing
type or severity in any duplicate group aborts.

## Runtime compatibility (deploy before operator repair)

Ordinary incident producers cannot write the reserved alias prefix or the
reserved marker. They continue to upsert exact original keys, so future
occurrences accrue to the ordinary canonical row (or to a new ordinary row
if the original incident has already closed). Alias entries are not normal
automatic recovery inputs, even when submitted alongside a valid key. Recovery
via `resolveOpenIncidentsByDedupeKeys` still requires its existing truthful
nonempty recovery note and exact original key; it also resolves a preserved
alias only if all the following match:

- The alias key exactly equals the reserved prefix and its own decimal row ID.
- Its full versioned metadata object equals the expected original key,
  canonical ID and alias ID. No extra fields, numeric ID conversions, partial
  comparisons, or trusting caller-supplied metadata.
- A distinct canonical row still exists with the exact original key in the
  ordinary requested-key set and the same immutable incident type (its current
  severity and resolved status need not match).

Thus a real later recovery by the original key still reaches all valid matching
open duplicate aliases, including when an operator already resolved the
canonical row. A marker alone, invalid/transplanted marker, mismatched type,
unknown original key, or direct alias key does not close the row. Recovery
does not change acknowledgement or notification counters or move notes. Manual
closure/reopen still uses existing row-specific IDs and policies.

**Reader/writer map:** All live occurrence producers go through
`incidentStore.recordIncident`; the existing historical payment-index
migration inserts a normal fixed key. Automatic recovery callers include
safety acknowledgement, growth ClickHouse, scheduled worker health, restaurant
screen/wallet and credit worker watchdogs. All use the central exact-key recovery
function. Admin monitoring/list/count, queue closure and incident notes use
row IDs and/or resolved status; keep all existing rows visible and counted.
Pending notifications use unresolved status, severity, claim/lease and the
row ID, not the alias key; preserve those conditions and counters unchanged.
This repair intentionally does not suppress duplicate notification attempts,
relabel acknowledgements or hide unresolved evidence. Any later consolidation
or view change is a separate reviewed incident-policy decision.

## Operator prerequisites and explicit invocation

1. Independently confirm the intended DB and release, deploy and verify
   compatible code across **all** writers/readers, pause writers during an
   approved maintenance window, verify a trusted encrypted recovery archive
   and an actual recovery rehearsal, secure owner authorization for the exact
   reviewed counts/content conflict and repair. Do not pass secrets on the
   command line or export incident data.
2. Read-only sequential census: total incident rows and notes, grouped
   duplicate **open non-null key** count, older-copy count and the number of
   duplicate groups containing distinct `(message,details)` evidence. Verify
   exact index predicate/shape, note dependency, absence of conflicting
   type/severity or any pre-existing reserved alias/marker, and all evidence
   details for older rows are objects. Use only sanitized counts.
3. In the already-established trusted `psql` connection environment, invoke
   explicitly with the independently reviewed counts. The following uses
   **placeholders**, not production values:

```sh
psql -X -q -v apply=repair-incident-integrity \
  -v expected_rows=ACTUAL_INCIDENT_ROW_COUNT \
  -v expected_duplicate_groups=ACTUAL_OPEN_DUPLICATE_GROUPS \
  -v expected_alias_rows=ACTUAL_OLDER_OPEN_ROWS \
  -v expected_conflict_groups=ACTUAL_CONTENT_CONFLICT_GROUPS \
  -v expected_notes=ACTUAL_INCIDENT_NOTE_COUNT \
  -f scripts/repair-incident-log-integrity.sql
```

The tool requires a positive duplicate population, exact reviewed counts,
ordinary non-inherited tables without row-level security, both ID primary
keys, the exact catalog-valid/ready/live unique B-tree partial index, and the
migration 713 note FK as the only inbound incident FK. Unexpected schema,
counts, collisions, invalid/reserved marker or alias, conflicting type/severity,
lock or evidence observations abort. It takes five-second-bounded
`ACCESS EXCLUSIVE` locks on both exact tables and uses sequential
scans (index/index-only/bitmap index scans disabled), with per-statement
two-minute timeouts. It snapshots every column of every incident and note
within the database. Alias updates and the exact index's nonconcurrent
`REINDEX` are one transaction; full-row comparisons, zero remaining open
duplicate-group counts, retained canonical references and index validity
are checked before commit. No row deletion, status change or note move is
permitted. Successful report is count-only after commit. Failed validation
rolls back the entire operation including index rebuild.

The tool is one-shot and fails on a pre-existing alias namespace/marker; do not
run again after success or use it to manufacture future aliases. Pre-index
offline restore rehearsal is a separate procedure, not an authorization to
weaken the catalog guard. Do not proceed if wider database integrity diagnostics
or recovery still fail. Verify the healthy index, unresolved status, all notes,
actual monitor behavior and a full subsequent independent backup/restore.

## Synthetic checks

```sh
./scripts/verify-incident-log-integrity-repair.sh
npm --prefix server test -- --runTestsByPath \
  __tests__/incidentStore.test.js \
  __tests__/incidentIntegrityAliasCompatibility.test.js \
  __tests__/incidentClosureGate.test.js
```

The native operator rehearsal creates a new network-isolated PG15 fixture
container with no host mounts or production DB URL, using an already-local
image. To simulate a broken uniqueness invariant, only its synthetic fixture
temporarily alters the uniqueness catalog flag; the repair itself never does.
It checks authorization/expected counts, FK/collision/marker/type/severity
guards, incorrect content conflict counts, whole-transaction rollback on injected
incident/note mutation, BIGINT preservation, newest/tie ordering, conflicting
message/details, all evidence and notes, exact index rebuild and ordinary
partial index uniqueness behavior. The compatibility suite's actual SQL test
uses PGlite when `PGLITE_MODULE` is explicitly provided; set
`NODE_OPTIONS=--experimental-vm-modules` for the supported local module.
No production activity or real incident data is needed.
