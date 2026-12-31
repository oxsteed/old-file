# User home addresses — staged encryption, not activated

## Scope and current debt

Migration 058 creates `user_homes` with BIGSERIAL primary key, non-null owner UUID with ON DELETE CASCADE, non-null VARCHAR(300) address, optional VARCHAR(20) zip, numeric lat/lng, coarse city/state, nickname, notes, and home metadata. This stage covers **address** (S2 phase2-address) and **zip** (S3 phase2-personal). It does not protect coordinates, nickname, notes, flood zone, or other fields; all existing debt remains classified unchanged.

The only observed direct SQL callers are the authenticated house CRUD, Life dashboard snapshot (calls the same list), home task reference guard/list, and planned needs list. No database geospatial predicate or address/ZIP lookup uses this table. Public `/house/lookup` is separate: it sends address to Census and coordinates to OSM/FEMA, and caches normalized lookup inputs/results in process for seven days (bounded entries); this stage neither invokes nor changes those providers, lookup behavior, cache policy, or retention. Coordinates/city/state and derived home details remain untouched.

The separately tested prerequisite ownership commit scopes the task/need joins by both IDs and owners (including vehicle names), preserves historical mismatched references without exposing their private labels, validates new explicit references, and preserves exact decimal BIGINT rather than JS numeric rounding. Planned nullable/zero clear and home-task COALESCE semantics are preserved. No financial behavior changes.

## Additive stage

Migration 20261227044000 adds `user_home_address_private`, with the unique BIGINT FK and authenticated typed address/ZIP envelopes. The row is removed on parent delete; existing task/planned foreign keys remain ON DELETE SET NULL. An AFTER UPDATE trigger invalidates only the derived sidecar when owner/address/ZIP changes. Existing source address is not normalized or scrubbed during maintenance; use exact canonical DB value including empty, whitespace and NULL ZIP. Existing POST trim/truncation remains unchanged.

The existing authenticated create route is the only address/ZIP application writer. When dual write is enabled, its current insert and the sidecar insert are one transaction, with explicit wrapped dedicated address keyring, exact legacy equality, canonical v2 ciphertext, and composite row ID + owner AAD per field. Failed keyring/auth/sidecar work rolls back creation. Metadata PATCH doesn't change address/ZIP; when strict reads are enabled, it returns the same owner-scoped DTO through ciphertext-only projection and rolls back if hydration fails. Owner list and Life snapshot use the same strict projection. Task/planned list retains nickname if non-null (including empty); only null nickname triggers address decrypt, after owner-qualified join. Unlinked or historical foreign reference yields null. No ZIP or ciphertext metadata escapes the linked label response. Strict readers never fetch legacy address or ZIP and never fall back on corrupt/missing ciphertext. Add route returns authenticated newly inserted value; no new plaintext copy beyond existing authoritative row.

## Source release gates

`userHomeAddressActivation.js` freezes dualWrite, strictRead and ownerMaintenance all false. No environment switch can enable them. Existing legacy queries and DTOs remain available until separately reviewed activation. Dedicated keyring requires explicit wrapped KEK, address DEK, canonical wrappers, and a non-bootstrap active key distinct from KEK/legacy/other purposes. Owner operations take the same explicit keys before SQL; errors contain no customer values.

After owner-reviewed writers, separate source release can enable dualWrite and owner maintenance. Owner-only CLI `node server/scripts/userHomeAddressMaintenance.js verify|apply|rotate` is disabled in this release. Later verify uses one read-only repeatable-read snapshot with RLS off, validates actual PK/FK shape, exact typed keyset traversal, limits and completeness, authenticates and compares both fields against legacy, counts current/retired/missing/malformed/mismatch and orphan rows with no values or IDs. Apply inserts only missing sidecars under parent row lock and CAS against exact ID/owner/address/ZIP/created/updated microsecond timestamps. Rotate accepts only authenticated matching retired values; corrupt/mismatched rows are quarantined, not overwritten. No parent update and no legacy removal. Bounded incomplete counts are not readiness evidence. Separate strict read activation requires complete current-generation proof and writer coverage under owner-controlled environment. No production execution, credentials or keys are part of this change.

## Validation

Synthetic PGlite runs actual migrations 031/041/042/045/047/057/058/069/070/156 and this additive migration. Test-only fixture keys and actual controller calls exercise legacy/staged/strict paths, full and bounded proof, transaction rollback, owner-qualified fallback, nickname null/empty and cascade semantics. Registry reports added ciphertext columns only, no decrease in plaintext debt. This is code readiness, not production encryption or deletion evidence.

## Current-source readiness hardening (07ea800e)

The exact legacy OFF route behavior and source gates are unchanged. Strict
owner list and single-home metadata update now require both address and ZIP
to authenticate under the current dedicated address generation. Task/need
nickname-null fallback also requires current-generation address; an explicit
nickname (including empty) still does not decrypt address. That projection
never exposes ZIP, owner binding or ciphertext. A stale retired-generation
value can be rewrapped only by owner maintenance, not treated as strict-read
readiness. No active migration is added. Owner maintenance additionally
checks exact PostgreSQL column types/nullability, validated owner UUID
cascade FK, sidecar BIGINT FK, ordinary-table/no-inheritance contract and
the actual source-change trigger's enabled mode, identity and precise
watched columns. Compare the live migration checksum and function body
before activation; catalog identity alone is not body integrity proof.

The native fixture uses actual house CRUD, Life home-task and dashboard
snapshot (other snapshot sections stubbed), planned-need list, and the real
household delegation resolver for the separate saved-location address book.
No household membership or delegate grant authorizes a foreign
`user_homes` row. The ordinary authenticated routes exclusively scope
`req.user.id`; task and need links additionally qualify reference owner in
SQL. The fixture verifies an accepted manage_addresses delegate can read the
owner's separate shared address book but cannot list, update or delete that
owner's home profile; wrong-owner historical task/need references disclose
no address. It uses injected synthetic authenticated actors and isolated
provider boundaries, not mounted HTTP/session/browser acceptance.

**What remains unprotected:** this stage does not encrypt exact
latitude/longitude (NUMERIC(10,7), sufficient to infer an address), city/state,
flood zone, free-text notes or nickname. ZIP can reveal geographic area and
the two protected fields remain retained plaintext until separate retirement.
The runtime inventory is confined to the owner-qualified list/create/
metadata update/delete, Life snapshot, home-task and planned-needs fallback,
and ID/reference checks; no SQL geography search requires these two raw
columns in the reviewed table. Nevertheless the broad home-profile privacy
claim remains blocked by precise coordinates and other classified debt.

Separate privacy/retention boundaries: public GET /house/lookup carries
raw address in a query string, uses raw lowercased address as a process cache
key, keeps enriched results for seven days (up to 300 entries), sends address
to the US Census service and geographic coordinates to OSM/FEMA. No calls
were made in this review. The GET/cache/providers/logging and retention
policy is **not** protected by this DB sidecar. The Life snapshot
returns authorized cleartext and the browser seeds a user-keyed short-lived
cache; that cache and sign-out/eviction are distinct boundaries. The
planned-needs UI can copy `home_name` (including address fallback) into
post-job navigation and prefill/drafts; those downstream job/booking
location fields and retention need their own classification/workflow proof.
Do not remove these values from existing UX or claim they are encrypted here.

Separate read-only DB verify role, actual live catalog/constraint/trigger
function body/ACL review, wrapped nonbootstrap dedicated address key with
all old generations recoverable, old writer drain, scoped dual-write release,
bounded missing-only repair, complete current-generation census and
mounted acceptance remain required. The native repair role has a test-only
UPDATE(id) privilege on the parent for FOR UPDATE OF l; not a proposed live
grant. Prefer an audited narrow lock method, as this privilege can mutate
the parent ID in principle. No raw user data, external provider, production
keyring, live DB, migration, deployment or activation was accessed.

Local required native PostgreSQL 16 + focused Jest proof: 8/8 passed,
no skips. It exercises current/retired generation refusal in all
authorized fallback paths, missing-key/sidecar failure rollback, two actual
adjacent BIGINT records beyond JS safe integer, cross-owner ciphertext
transplant denial, exact full/partial proof and native restricted role/RLS/
temp-shadow/disabled-trigger/wrong-nullability refusal. Protected CI runs
the mandatory native fixture with a private socket-only cluster.
