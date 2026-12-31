# Restaurant staff-session private label fields — offline proof, source OFF

Exact existing schema: migration 948_restaurant_staff_sessions_approvals_timeclock.sql.
The metadata JSONB writer is restaurantStaffIdentityService.createStaffSession
(sole identified INSERT); it stores idleMinutes, maxHours, staffLabel, roleLabel
from policy and staff PIN snapshot. The display labels can carry staff identity
and employer-defined role names. Protect only these two private leaves.
No other session, device, PIN, token, order or payment field is reclassified.
The direct input schema is closed; canonical labels are string or JSON null,
with bounded source-column lengths. Historical absent/extra/scalar shapes are
quarantined, not reconstructed. Existing PIN labels elsewhere remain debt.

The runtime resolver reads idleMinutes/maxHours to enforce inactivity and
absolute lifetime, not display privacy. Those numbers stay exactly as stored
and directly queryable; never encrypt session policy or alter clocks, expiry,
membership, token hash, device binding or logout. The single display reader
restaurantAppFlowController.getStaffSession resolves restaurant access and
staff session first, then returns label and roleLabel. A future strict reader
must authenticate after that existing authorization, not expose a marker
or interfere with ordinary account-auth POS paths.

The test-only encoder uses strict JSONB typed envelopes bound to the exact
table/column, BIGINT row, restaurant, PIN, nullable device, nullable staff
subject and exact leaf identity. Each independently encrypted typed value
preserves JSON null vs empty string. No arbitrary nested paths or metadata
rewrite. The restricted fixture's compare-and-swap tests exact source metadata
and identity, refuses ended rows, and updates only metadata. This is an
offline seam, **not a live maintenance command**, not permission granted
to production roles, and not a claim of any encrypted live record.

Native check:
`PG16_BIN_DIR=/absolute/path/to/pg16/bin node server/scripts/restaurant-staff-session-metadata-private-native-check.cjs`
uses the exact table definition from migration 948 with synthetic minimal
parents, newly generated keys and restricted actual PG16 LOGINs, synthetic
restaurant-scoped RLS and explicit column grants. It proves wrong restaurant
cannot mutate the row; row/PIN/device/user/path/wrong-key substitutions fail;
nullable labels, policy/expiry preservation, unknown/nested shape rejection,
transaction rollback and ended-session CAS pass. No production credentials,
external provider, real token, real user or existing database is used.

Activation explicitly blocked: source is not integrated into any runtime
writer/reader. Need verified actual reader/writer census including POS,
exports, audit and backups; owner/tenant and profile lifecycle review;
source-literal OFF compatibility reader first (legacy accepts original
shape only), with no mixed old binaries before in-place markers; one atomic
creation insert using actual preallocated ID or row-bound transaction;
read-only census for current/retired/expired/missing/unknown shapes;
bounded owner maintenance with exact identity/metadata and live-expiry
fencing; native concurrency against revoke, old writer and sliding updates;
dedicated key recovery proof; retention/erasure and FK SET NULL/device/user
deletion semantics (a changed binding must not authorize decrypting old
identity, and historical labels require explicit cleanup). Fixture RLS is
illustrative and not production ACL evidence. Never alter live metadata to
satisfy a test. No active migration, runtime flags or registry changes.
