# Dock & Yard Phase 3: staff-attested yard spot staging

This source-only slice extends the immutable gate arrival and door operation contracts in the protected source. It provides an explicitly assigned, occupied and cleared **single-capacity physical yard spot** for an existing arrived load. It does **not** authenticate a driver/trailer, approve trailer unhook, record a driver leaving the gate, release a dropped trailer, create inventory custody or imply a BOL signature. These are separate workflows that require their own evidence. No staging SQL enters the production migration runner, and no runtime login, grant, entitlement, route mount, notification/provider or production operation is introduced.

## Spot registry, permission and actual observations

The provisioner creates `dock_yard_spots` under a configured physical warehouse, with an immutable warehouse/code identity and explicit active flag defaulting false. The warehouse may have multiple spots, each single-capacity. Codes describe physical resources, never private trailer/driver identifiers. There is no public spot provisioning or operator grant-management endpoint.

A gate operator must have the existing authenticated Logistics capability, country, non-impersonation, currently active Dock/WMS assignment and an explicit active gate entitlement. A separate `dock_gate_grants.can_stage_yard` flag defaults false; neither arrival nor door-operation permission implies it. Revocation denies reads, new actions and retries. Provisioning and role confirmation remain separate from this staged work.

`POST /api/logistics/dock-scheduling/operator/:grantId/yard-operation` takes exactly `{requestId,appointmentId,arrivalId,expected,stage,spot}`. Composite identity references preserve the exact original gate receipt, immutable booked placement, appointment, custody, warehouse, current actor and configured spot. A staff member explicitly attests the named physical spot; no scheduling field automatically creates yard allocation. The first `expected` token is the arrival event, then the exact previous yard event:

| Stage | Actual evidence | Claim |
| --- | --- | --- |
| `spot_assigned` | An active physical spot was explicitly assigned to this arrived load | Holds that spot across all warehouse custodies |
| `parked` | Staff observes the load physically parked at that same spot | Retains claim |
| `spot_cleared` | Staff observes that spot physically cleared | Releases that arrival's spot claim |

Assignment alone is not observed parking. A claimed spot subsequently deactivated may be observed parked/cleared to record physical truth; no new assignment can enter an inactive spot. Commands cannot skip, reverse, change spot, or repeat stages; currently authorized identical requests replay the original actor/event/time. One yard visit per arrival is supported; no transfer, alternate-spot reassignment, correction or automated expiry is inferred.

## Physical capacity and independent door handoff

The append-only `dock_yard_events` ledger has one stage and unique successor per arrival, composite identity FKs and grant/request uniqueness. It records the database observation clock, rejects regression relative to arrival or previous stage, and cannot be modified or deleted. The `dock_yard_claims` projection independently enforces unique physical spot and arrival claims, including competing operator tenants sharing one warehouse. A booked interval, schedule end, inactive spot or staff gate record cannot release a claim.

Yard, booking, gate arrival and door operations serialize under the same warehouse advisory transaction lock. Actual spot assignment checks the authoritative assigned-but-not-cleared yard ledger as well as its unique projection. Missing, wrong-stage or inconsistent claims fail closed rather than incorrectly freeing capacity. Every subsequent event and summary verifies its exact assignment projection. The event and projection update roll back together.

A direct-to-door workflow can continue without yard observations. Once spot assignment has occurred, the operation-side internal clearance hook refuses door execution until the yard is **observed cleared**, even if its claim projection is missing; it also guards door reads from inconsistent simultaneous yard claims. A load that entered actual door execution cannot acquire a yard claim afterward in this contract. The original door-stage hook is a no-op when the yard package is not installed; the yard package replaces it atomically when its staged schema is applied. The original gate receipt, booking and scheduled-capacity projection are unchanged. No door allocation, PO release, receiving, stock movement, shipment, ledger/posting or merchant settlement is authorized by parking or clearing a yard spot.

## Exact restricted runtime and activation blockers

The staged factory needs **all three explicit opt-ins**: `{includeGate:true,includeOperations:true,includeYard:true}`, plus independently verified restricted reader/writer pools for door and yard. The primary scheduling/gate pool and the four operation pools must be distinct objects. Yard writer EXECUTE is restricted to `public.dock_record_yard(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)`; yard reader to `public.dock_yard_summary(uuid,text,text,uuid,uuid)`. Neither receives the other's routine, door/gate/scheduling/WMS callable routines, direct table/view/column/sequence privileges, grant options, broad role flags or domain owner memberships.

Door and yard share the same reusable role-proof verifier, but use separate proof caches and routine allowlists. Actual effective LOGIN must equal session identity, and runtime connections are checked for non-owner status, role/membership/ACL restrictions, same database identity/OID/postmaster epoch and pinned trusted search path. Combined staged composition pins that common database identity, refuses unverified or stale/mismatched pair proofs and passes the pinned DB identity into both actual domain transactions; privilege drift invalidates readiness. Coordinated restart/remount and a single authoritative database remain production requirements. Native tests use four separate actual synthetic LOGINs in a fresh disposable socket-only cluster, not owner sessions impersonating them.

The pre-existing source-derived prerequisite remains `wms_destinations(uuid,uuid,text,boolean)` PUBLIC EXECUTE. Both verifier pairs refuse this unrelated callable privilege in the disposable fixture. The existing intended `oxsteed_wms_operator` role is provisioned only in that fixture; a scoped destination call executes before and after a narrow explicit EXECUTE grant and PUBLIC revoke. This is **not** a verified live production ACL finding. A separate read-only exact ACL/caller audit, intended operator grant parity, full WMS floor acceptance and approved repair if applicable are required before runtime activation. No WMS migration, actual role, ACL, key or live data changes here.

## Scoped reporting and remaining gaps

`POST /api/logistics/dock-scheduling/operator/:grantId/yard-summary` describes one authorized appointment and its exact observed arrival, assigned spot, assignment/parked/cleared timestamps and current yard state. All recorded evidence is labeled `staff_attested`, never sensor/driver verified. Exact elapsed **parking** seconds are returned as a decimal string only when both parked and cleared were observed. No scheduled-end estimates, unverified dwell, on-time classification, detention billing or vehicle-release authority. Neither summary nor command returns driver/trailer/carrier identities. Phase 2 remains reservation-only until an actual observed-state display and staff permissions/UI are independently accepted.

Remaining: operator yard configuration/work queue and correction/exception UI; secure scoped short-lived driver self-check-in QR/kiosk credential design; separate trailer identification/seal/driver handoff and drop-trailer custody, collection and release evidence; full yard/door transfer/reassignment, driver departure, BOL signing and incident proof; consent/idempotent notification outbox and integration contracts; approved owner/ACL provisioning, restore and ledger reconciliation, audit retention/erasure, protected integration and live activation. A parked load is not independently verified trailer identity or permission to collect/release goods. This bounded staging slice adds no real provider operation, notification, payment or autonomous physical execution.

## Acceptance

The native runner loads the staged scheduling/gate/operations/yard packages in independent disposable socket-only PostgreSQL, never a supplied database:

```sh
scripts/test-wms-foundation.sh --dock-yard
scripts/test-wms-foundation.sh --dock-operations
scripts/test-wms-foundation.sh --dock-gate
scripts/test-wms-foundation.sh --dock
```

The new protected synthetic CI step runs the yard fixture. Tests cover exact gate lineage, explicit spot entitlement and facility identity, distinct role proof and ACL drift, no PII/client clock fields, native duplicate and competing physical claims, yard-vs-door race, no absent/corrupt-claim release, observed park/clear and inactive spot behavior, rollback, route opt-ins and zero WMS/money effects. These are source/isolated acceptance results, not approval to activate on production.
