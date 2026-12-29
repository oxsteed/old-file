# Warehouse operator configuration read — no activation

Reviewed protected default `29fe50863ab9e5aec77bfcae675a1501de35644a`
and independent WMS/Station checkout evidence `a52fe5130`. This is a narrow
read-only operator UI improvement to existing mounted paths. It is not proof
of a production tenant, credential, assignment, physical warehouse, or goods
and does not expand the WMS operating authority.

## Mounted source and authority boundary

* `/logistics/operations/warehouse-ops` mounts the actual WarehouseOpsDashboard
  behind LogisticsOperatorGuard and then WarehouseCustody only after the
  server capability `warehouse.manage` is explicitly true. The operator
  list and narrow `GET /api/logistics/warehouse-custody/:id/receiving/setup`
  use existing Logistics authentication, no impersonation, warehouse.manage
  and country-on-file middleware. All actual writes remain independently
  checked by the existing exact assignment/role/function/stock/policy locks.
* The receiving setup reader authorizes the exact active user, active
  assignment/custody, client, tenant, owner, warehouse and country. It returns
  only current policy, receiving bins, and open inbound notices in a
  repeatable-read read-only transaction. It is not a stock snapshot, qualified
  dispatch grant, client payment/tender record, physical receipt or integration
  status. No extra endpoint, DB query shape, grants or code-side permissions
  were added.
* `/logistics/warehousing` also mounts an authenticated client's warehouse
  tab: `/api/logistics/warehouse-clients` requires warehouse.view, country,
  no impersonation and exact scoped portal grants. Its existing client
  search projection, inbound window request and unbilled charge display
  remain unchanged. An actual WMS order state is distinct from customer
  Station receipt, release, tender or delivery. No new customer tracking
  surface is fabricated from client stock/dispatch rows.
* Both WMS route groups use `createWarehouseRuntime`; explicit
  `WMS_RUNTIME_ENABLED=true`, dedicated operator/client URL to the same
  primary DB and exact dedicated login, role ACL upper bounds and schema-owner
  definer posture are checked before any warehouse SQL. Closed, unavailable,
  role-denied or missing schema returns private no-store `503 wms_pending`.
  The source and prior reviewed schema readiness report record dedicated-role
  proof in disposable databases. Owner approval of restricted login setup is
  not evidence that a particular live grant, runtime environment, tenant or
  assignment is active now. No production environment or DB was queried here.
* Phase 1–5 tables/migrations and guarded routes exist in protected default.
  The newer capacity/manufacturing/QA/commerce evidence in staging, the
  separate source-only checkout/Station binding branch and D02 local-pickup
  proof are not real runtime authority. W09 named Station/free-form local
  delivery, guest proof, actual accepted order/rail capture, shelf and custody
  handover, billing and external integrations still need approved canonical
  implementations and evidence. This view does not activate them.

## Actual UI behavior

Opening the operator warehouse shows a localized unavailable/pending message
only for the exact structured server 503, distinct from a successful empty
assignment list or other read failure. A real empty list has an explicit
retry; a malformed list or any row from another viewer produces an error
without exposing choices. The existing authenticated viewer ID is taken
from the containing scoped dashboard. Each assignment is validated for
unique exact custody ID, tenant, client, warehouse, owner, country, viewer,
permission booleans and known policy version. Before mounting the existing
Desk, the selected assignment must return a matching current receiving setup
read; scope mismatch, invalid policy/bin/notice shape, unauthorized, pending
or failed read never mounts the Desk. Stale requests from another selection
or viewer cannot replace the current data. No new operational scope is
granted by a positive screen.

The status panel describes **configuration at last authorized read**, not
operational readiness. It shows policy version (or not configured), number
of receiving bins, and number of open inbound notices; these values come
from the actual narrow scoped API projection. A successfully verified
incomplete configuration remains incomplete; the existing authorized
configuration controls are not disabled solely because a policy or receiving
bin is missing. The interface does not invent quantities, pretend that
inventory was received, or claim payment/pickup/shipping is permitted.

## Protected local evidence

The existing native WMS Foundation script runs against a private disposable
socket-only PostgreSQL cluster, with actual mounted routes and real warehouse
operator page, authenticated synthetic users, actual canonical WMS records,
and no real provider/payment/customer/warehouse effects. Extended mounted
browser assertions cover structured pending vs genuine no assigned scopes,
cross-viewer and malformed assignment response, wrong-tenant and malformed
receiving setup, pending setup, stale previously selected merchant response,
and verified current scope. The existing 31-test suite passed, including
real native restricted runtime-role tests, existing scanner/command/retry/
isolation and responsive desktop/390px/360px/320px RTL views in English,
French, Haitian Creole, Spanish and Arabic, no overflow/unnamed controls.
This is a targeted native/browser run rather than a full client build or
field pilot. Original navbar/footer, server runtime, grants, activation
flags, schema, pricing and stock logic are unchanged.

Before physical acceptance: verify current deliberate production role and
scope configuration through a separately approved operation, create only
authorized facility/client/role assignments through an audited process,
complete actual receiving/inspection/QA/scanner/label workflows, exact
order/Station/custody/settlement integration and reconciliation. Metadata
visibility is not an authorization to operate a warehouse.
