# W15 private downloadable movement audit — detached stage

Exact review source f90f810f81af3fa006a9712cc747bd9daf034416 (#1683).
No changes to app routes, current warehouse portal, runtime grants, active
migrations, production configuration, financial/inventory state or provider.

## Existing gap and scope

`server/routes/warehouseClient.js` currently authenticates, rejects
impersonation, requires warehouse.view and country; `warehouseClient.js`
provides paged inventory, orders, inbound and optional charges. No downloadable
movement audit. Do not reuse operator snapshot or grant merchants unrestricted
`wms_inventory_ledger` access: the actual view includes actor IDs, free-form
reason, receipt ref, exact bins, lot/serial, global sequence and task IDs.

Detached routine requires existing exact active merchant custody membership:
canonical `wms_merchant_scopes` binds tenant/client/physical warehouse,
active merchant and operator businesses, current site/warehouse, current
business owner and current active user's country; exact existing
`wms_portal_grants` is required, plus separate explicit new audit export
grant (default false, cascading with portal grant removal). No role
inheritance from admin, floor operator or a user at another site. Actor and
country are to come from mounted authenticated context, not request JSON;
only custody ID and exact closed UTC day period selected. No client supplied
tenant/facility filters, free-form search or broad exports.

Native proof is a separate execute-only LOGIN, no table/view/sequence access,
fixed SECURITY DEFINER search path, public revoke. It refuses if not isolated
socket database/name/login and fresh REPEATABLE READ READ ONLY transaction.
Future schema owner/roles/privileges, runtime capability and revocation
revalidation must be separately reviewed; current portal role not expanded.

One bounded 31 closed UTC days ([start,end), no current partial day), <=2000
movement headers and <=2000 event-line records; oversized refuses rather than
truncates. Canonical retained movement/operation/receipt-line composite
custody, tenant, client and physical warehouse binding; verifies exact
event-line projection and quantity formula against current source, refuses
missing/duplicate/foreign lineage. No hidden malformed records counted as
successful export. Physical movements only, not every operational command,
staffing event, billing/settlement, non-retained historical audit or legal
accounting artifact. Each row is one movement×receipt-line with
event/line/SKU opaque IDs, kind, UTC timestamp and signed numeric book/
reservation deltas; no on-hand totals, no aggregation across SKU/UOM, no
global sequence, user/party IDs, names, contact, location/lot/serial,
document, private notes, raw references or task IDs. Base units remain
per-SKU; a future wider audit should explicitly define UOM/label policy.

Source-only JS emits fixed grammar CSV, no arbitrary strings/CSV formula
injection, exact private no-store attachment headers. Data remains in memory,
no blob, presigned URL, exported file archive or cached authorization. Second
fresh dedicated read-only snapshot rechecks exact current grant immediately
before releasing bytes; null/missing/revoked fails with no file. Already
downloaded bytes cannot be retroactively revoked; future mounted route should
apply user capability/impersonation/rate/output/retention policy and avoid
persisting private audit copies. Snapshot labels query timing only; no claim
of offline retained access after revocation. Scope proof does not add
ownership transfer or restore/deletion policy.

Native proof loads **actual original merchant scope and current retained
ledger view SQL** from migrations 20261229031300 and 20261231194030 into
projected synthetic canonical tables (not whole application migration).
Restricted socket-only PG16 LOGIN cannot read raw source or grant directly;
foreign actor/custody, same-client other facility without explicit grant,
country, ownership change, disabled warehouse/user, portal grant removal,
revocation between export and second snapshot, invalid period, wrong
receipt facility/missing line and actual 2,001-record cohort all deny.
Ordinary exact retained export succeeds without PII; no live data accessed.
Native 1/1 and pure source tests 2/2 passed, no skips.

From repository root, sanitized synthetic env:
`PG16_BIN_DIR=/usr/lib/postgresql/16/bin NODE_ENV=test node --test server/staging/wms-client-audit/proof.test.cjs server/staging/wms-client-audit/proof.native.test.cjs`.
No AWS_, S3_, DATABASE_URL or OXSTEED_ env. Native fixture no network.

## D15 Station quality drilldown — precise blocker, no fake SLA

Current `logistics_shipments` has created/arrived_dest/delivered timestamps
and current destination/origin, no immutable accepted promised delivery
deadline or explicit agreed grace/time-zone policy. `logistics_custody_events`
contains station-scoped intake/dispatch/arrival/delivery/etc with actor and
free-form note, and `logistics_parcel_claims` contains loss/damage/delay
allegations with decision state, creation and decision time. A delay claim is
not proof of late delivery, a scheduled booking is not observed arrival, a
closed claim isn't necessarily remedied. Restaurant food order promised_at
is a separate product, not a parcel deadline.

Safe next observed cohort after explicit authorization: current exact active
destination site owner or separately evidenced authorized site duty; closed
bounded UTC window by immutable observed event/claim creation. Validate
canonical shipment destination and custody event lineage (exact actual site
and actor role; no foreign station/depositor/admin broad scope), then return
aggregate *reported* delay/loss/damage counts by allowed state and aggregate
observed time between recorded claim creation and actual decision, sample
count and unresolved observations; no user/driver/recipient identifiers,
tracking values, names, addresses, location/notes, evidence, amounts, claim
IDs or raw timestamps. Small-cohort privacy threshold and corrections,
deduplication/retention and approved staff duty are prerequisites. No
promise/late percentage, service guarantee, late fee, financial settlement,
or fault ranking until accepted immutable promise, exact denominator,
grace/correction policy and real quality workflow exist. D15 remains open.
