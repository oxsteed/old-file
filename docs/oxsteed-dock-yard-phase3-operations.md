# Dock & Yard Phase 3: staff-attested door execution and departure

This source-only increment follows the frozen gate arrival ledger. A recorded arrival alone is not physical door assignment, and a scheduled window is not actual service or departure. All new SQL is staged outside the migration runner. No production mount, entitlement, runtime grants, provider, stock movement, PO release, shipment action, billing or payment is introduced.

## Authorization and exact assignment

The staged router factory only composes these endpoints when explicitly called with **both** `{includeGate:true,includeOperations:true}`; each defaults false. Operational access requires the existing Logistics operator capability, country and non-impersonation checks, current Dock operator/WMS custody assignment, active gate entitlement and a separate `dock_gate_grants.can_operate` flag (default false). Gate arrival permission alone is insufficient. Revocation denies new actions, reads and retries.

`POST /api/logistics/dock-scheduling/operator/:grantId/operation` takes exactly `{requestId,appointmentId,arrivalId,expected,stage,door}`. The appointment must still have the exact immutable observed arrival and booked placement in this custody and physical warehouse. The operator explicitly attests the assigned physical door code; it must equal the existing booked door. **Do not infer actual door assignment from the appointment** or assign a substitute yard spot/door. A different physical door requires a separate reviewed reassignment flow. No client timestamp, vehicle, driver, signature, address, contact, personal notes or payment fields are accepted.

The first command uses the arrival event ID as `expected`; each successor uses the actual previous operation event ID. The immutable chain is:

| Stage | What the operator attests | Effect on actual door claim |
| --- | --- | --- |
| `door_assigned` | The booked physical door has explicitly been assigned to this arrived load | Claims that exact door at this warehouse |
| `at_door` | Staff observes the arrived load at that assigned door | Retains claim |
| `in_progress` | Staff observes service begin | Retains claim |
| `completed` | Staff observes service completion | Retains claim: completion is not departure |
| `departed` | Staff observes departure from that actual door | Releases only this arrival's claim |

An action cannot skip, repeat or reverse a stage; an identical currently authorized request replay returns the original acknowledgement. Changed payloads, stale expectations, duplicate stages/alternate actors and missing claims fail closed. The active schedule and immutable booking placement are unchanged. An operator must observe every transition; these are staff attestations, not independent sensors, identity verification or proof that inventory was received/released. Subsequent observations may occur after the booking window or after the same-day arrival, including across midnight. No implicit expiry or departure is permitted. Physical observations following an immutable arrival are not new carrier commercial authorization; they do not depend on the carrier's app account remaining active or extend carrier access.

## Immutable ledger and actual door exclusion

Operational events reference the exact actor/grant, warehouse/custody, arrival, appointment, booked placement, actual door and previous event. Composite foreign keys and a unique per-arrival stage plus unique successor enforce identity and history. The database samples its own clock after authorization/lock acquisition, rejects backdated events or clock regression, and preserves UTC observation time. A request is deduplicated per grant, with exact command comparison and no second staff actor substituted.

The single-claim projection `dock_door_claims` has an independent unique physical door key across every tenant and custody. Assignment/transition/departure, ledger and projection updates occur in the same READ COMMITTED transaction under the same warehouse advisory lock used by scheduling and gate arrival. The guard also verifies the authoritative assigned-but-not-departed ledger, so a missing projection cannot permit a second actual door assignment. It verifies the claim points to the actual assignment event, not another stage. Missing/inconsistent projections refuse reads and transitions rather than showing an empty or released door. Scheduled nonoverlap is not sufficient to allow overlapping actual use.

**Runtime ACL and readiness:** the opt-in composition requires two separately verified restricted database LOGIN pools, neither the primary scheduling/gate pool. Future writer access is EXECUTE only on `public.dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)`; future reader access is EXECUTE only on `public.dock_operation_summary(uuid,text,text,uuid,uuid)`. Neither receives the other's routine, gate/scheduling/WMS callable routines, table/view/column access, sequence privileges, grant options, schema/database CREATE, broad role capabilities, inherited memberships or ownership/membership of domain routine owners. The actual connecting session must equal its effective restricted LOGIN identity.

The staged service `verifyOperationPools(readPool,writePool)` independently checks both actual SQL connections, their effective privileges, distinct non-owner roles and matching database identity/OID/postmaster epoch. Router composition refuses absent or mismatched readiness proof; each actual operation transaction pins the search path and rechecks its role, database and effective ACL before executing the qualified routine. Any credential/privilege drift or server-epoch change invalidates readiness. Proofs are local to pool objects, not caller-provided booleans. The native harness uses real separate restricted LOGINs in a temporary local socket-only database, and explicitly verifies denied cross-role SQL operations. The existing gate/scheduling synthetic role gets neither operation routine.

**Source/staged ACL prerequisite, not a confirmed live-production finding:** the existing WMS floor-flow definition of `wms_destinations(uuid,uuid,text,boolean)` is SECURITY INVOKER and inherits PUBLIC EXECUTE in the disposable source-derived schema. The staged WMS floor service directly calls it, while the existing restricted operator-role provisioning candidate does not explicitly grant it. The new readiness proof intentionally refuses that inherited *callable* domain privilege, even though a role without table SELECTs cannot use it to read bins. In the disposable operations test only, the existing WMS role provisioning candidate creates the exact `oxsteed_wms_operator` NOLOGIN role; a scoped destination call executes before and after explicitly granting the routine to that role and revoking PUBLIC. The operations roles then have only their separate routine. No WMS migration, shipped provisioning file or real permission is changed. A read-only audit of the exact live ACL and legitimate callers, explicit WMS operator grant parity, full isolated WMS floor acceptance, reviewed PUBLIC revoke if applicable, and proof of the restricted roles are required before any activation. No login creation or ACL repair on production is authorized here.

New staged helpers revoke PUBLIC execution and pin trusted search paths. The future schema owner must be separately reviewed, inaccessible and appropriately restricted; the router proof checks non-owner runtime identities, but never provisions an owner. Future schema ownership, database role provisioning, recovery/restore, audit retention/erasure and secure connectivity remain separate activation gates.

## Honest scoped reporting

`POST /api/logistics/dock-scheduling/operator/:grantId/operation-summary` takes exactly `{appointmentId}` and returns one authorized appointment, its current observed state, expected event ID, exact scheduled interval, explicitly assigned door (null until assignment), recorded arrival, assignment, at-door, service start/completion and departure times. Evidence is labeled `staff_attested` once recorded, not driver verified. No direct driver, carrier or staff identity is returned.

- Signed arrival offset seconds are the actual recorded arrival minus the scheduled start, and remain null before arrival. No early/late grace window or policy has been agreed.
- Service duration is exact elapsed observation seconds from service start to completion, null before completion.
- **Dwell is exact elapsed observation seconds from arrival to departure, null until actual departure.** Never substitute scheduled end, window expiry or service completion.
- `onTime` is always null. There is no invented threshold, on-time percentage, detention charge or aggregate KPI. Elapsed/offset seconds are decimal strings from PostgreSQL to avoid floating-point rounding.

This read model can later feed the scoped Phase 2 TV display and operator screens after the approved permission and UI behavior are defined. Phase 2 presently remains its independent reservation-only screen; no false occupancy labels or automatic receiving actions have been added.

## Remaining operational and business acceptance gates

Before any pilot, provide a scoped gate/door staff UI, show actual placement and immutable observations alongside booking state, remove or disable inappropriate schedule controls, and independently verify accessibility and permission denial. Define a separate append-only operational correction and exception process for mistaken assignment or nondeparture; **do not** bypass the claim or silently release a door. Yard/drop-trailer spots, actual alternative-door reassignment after arrival, gate/yard handoff, driver self check-in with short-lived credentials, driver identity or trailer/seal handling, BOL signing, no-show/detention policy, consent/outbox notifications, WMS/TMS integrations and reporting denominators are intentionally deferred.

No driver QR or BOL evidence has been invented. No PO release, pickup, inventory receipt, shipping, money release or communication is authorized by any stage, including completion or departure. Those remain independent audited workflows.

## Acceptance

Protected CI includes the new native operation suite. The test script creates its own disposable local socket-only PostgreSQL cluster and synthetic fixture; it never accepts a production database.

```sh
scripts/test-wms-foundation.sh --dock-operations
scripts/test-wms-foundation.sh --dock-gate
scripts/test-wms-foundation.sh --dock
```

Assertions cover explicit separate entitlement, wrong facility/custody/role/arrival/door, native concurrent replay and competing physical assignment across scopes, exact actor and timestamp, monotonic transitions, clock regression, immutable evidence, completion retaining actual claim, departure releasing it, measured dwell and unconfigured on-time policy, rollback of the ledger and claim, missing/corrupt projection, stale booking projection, direct runtime refusal/PUBLIC denial, deliberate router composition, and unchanged WMS/financial data. No activation, provider or production acceptance is claimed.
