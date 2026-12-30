# Unmounted 15-unit schema-only baseline candidate (not active)

This is concrete source material, not a replacement for the historical runner.
The exact verified synthetic GitHub reference artifact (run 52754212859,
artifact 18241682865) captured all 1,640 original migrations, PG16.16 and
PostGIS 3.4.2. No production data or actual runtime credentials are used.

- Five pre-data units and ten post-data units preserve the original pg_dump
  dependency order and exactly reassemble the normalized reference schema (15,918 objects).
- The boundary before the first constraint is exact: pre-data has schemas,
  extensions, types/functions, tables/views, sequences, defaults, and attachment
  definitions; post-data has constraints, indexes, triggers, rules and ACLs.
- Fixture-only owner and authenticated_user role are recreated from catalog
  metadata. The entire sequence is executed in one isolated session and a new
  catalog/ACL/schema dump compared with exact parser-form proof. It is **not** a standalone
  production-role provisioning script. No production role grants are inferred.
- The historical _migrations table schema is present; its row count must be
  **zero**. No backdated applied-history records or fake runner markers.

The separate 77-table seed plan has candidate DML provenance from exact original
Git blobs, with row counts/fingerprints only. It is deliberately not executable:
direct DML matches are not complete dependency/trigger/correction evidence.
PostGIS extension-owned spatial_ref_sys rows may be independently verified
without copying; 76 other tables require semantic seed review, including
synthetic users from original migrations. Do not copy user rows, even from
this artifact, and do not treat original seed fingerprints as portable when
timestamps or generated IDs differ. Determine explicitly curated source DML,
final dependency order (pre-data -> seed -> post-data), sequence last values/
is_called, materialized view population and refresh state, exact ownership/
roles/ACLs and fresh-only journal/proof. Repeated legacy reference captures
should distinguish legitimate generated-value variance without broad normalization.

The isolated hosted schema-only proof checks exact schema/ACL parity.
The actual independent dump had 1,037 PostgreSQL parse/deparse array casts
and two named AND grouping changes (709 object bodies); the comparator
permits only this observed exact transformation of the pinned reference to
the pinned restored SHA, with identical ordered object identities, all other
bytes unchanged, full raw hashes retained, and native three-valued SQL truth
proof for every 1,037 literal arrays plus edge cases and 81 AND combinations.
No generic expression normalization or ignored definition is accepted. It
strictly verifies its empty historical ledger, and confirms only the known
extension seed table exists. It must report seedReviewComplete=false,
sequenceStateVerified=false, materializedViewPopulationVerified=false,
candidateBootstrapVerified=false and baselineActivationAuthorized=false.
Any schema/ACL mismatch fails closed; seed readiness remains a separate required
gate. Existing runtime, migration directory, history/readiness code and archive
remain byte-identical; no baseline activation or active count reduction claimed.

## Full source-seed candidate (unmounted)

The proposed fresh path now consists of the 15 immutable schema units, four
reviewed static seed layers, source-only reserved identity, historical
configuration/policy and source metadata layers, and exact synthetic sequence
state / materialized view population. All sources are the pinned historic
archive or reviewed static nonpersonal values captured from its independent,
no-egress synthetic replay. There is no existing/production database export.

The full hosted proof expects 76 source tables (6,104 rows) plus the PostGIS
extension reference table (8,500 rows), 77 nonempty tables total. It separately
checks exact source/clock projections for each reviewed cohort. Public catalog
UUIDs map deterministically by natural key and parent relationship; the one
illustrative mailbox description is constructed solely from exact archived
source in the fixture, absent from graph export. Source history cohorts retain
initial state/reason, null actor and statement order with natural key proof
(no inbound history-ID FK). Reserved disabled identities retain source
identity and historical dependent keys, never copy the old credential/hash;
fresh unretained random passwords and genuine public-ID generation are an
explicit semantic security treatment, not evidence of deployed auth denial.
Source runbook and schema audit metadata are historical source defaults, not
proof old remediation or actual operational incidents occurred.

Owner decision: preserve the exact active legacy **static** funding
instructions default for a newly provisioned database after source review.
That archived row has no account/credential/QR or actor field, and active
instructions only enable the legacy matching display/fallback path; actual
financial publication/change remains subject to maker-checker authorization.
The synthetic proof does not make banking/provider calls, transfers, approve
a payment rail, or change any production funding settings. Provider-specific
source plan references remain source-only, metadata hash checked and not
authorization to connect a provider.

The exact 813-sequence counter state was independently reproduced twice;
it is restored only in a fresh disposable candidate after all seeds and
compared byte-for-byte. The two materialized views are actually refreshed
before initial source-derived schedule rows are inserted; no historical
operational refresh is claimed. The separate original-runner proof applies
1,600 prefix migrations, then resumes to 1,640 and repeats, preserving every
previously applied row (including its original markers and timestamps).

Even full synthetic source/schema parity is not an operational baseline
activation. Existing 1,640 archive bytes, genuine deployed ledger,
readiness/runner and runtime remain unchanged. Production-role/auth and
provider readiness, a separately reviewed fresh/legacy path and baseline
journal contract, owner activation and protected native/application acceptance
remain required. No historical marker is fabricated in the fresh candidate.
